// 单 Session IndexedDB 存储：记录、写入版本和编辑所有权。
// 所有权记录使用租约；Web Locks / BroadcastChannel 由 session-controller 负责，
// 真正的旧写入防护由这里的 readwrite 事务检查 owner + revision 完成。
import { PACKED_INTERNAL_FORMAT, dehydrateInternalEntry } from './compact-evaluation.js';

export const SESSION_SCHEMA_VERSION = 4;
export const LIBRARY_SCHEMA_VERSION = 2;
export const LEGACY_SESSION_SCHEMA_VERSIONS = Object.freeze([3]);
export const LEGACY_LIBRARY_SCHEMA_VERSIONS = Object.freeze([1]);
export function isSupportedSessionSchemaVersion(value) {
  return value === SESSION_SCHEMA_VERSION || LEGACY_SESSION_SCHEMA_VERSIONS.includes(value);
}
export function isSupportedLibrarySchemaVersion(value) {
  return value === LIBRARY_SCHEMA_VERSION || LEGACY_LIBRARY_SCHEMA_VERSIONS.includes(value);
}
export const SESSION_DB_NAME = 'my-circuit-session';
export const SESSION_STORE = 'session';
export const OWNER_LEASE_MS = 6000;

const SESSION_KEY = 'session';
const SESSION_STATE_KEY = 'session_state';
const SESSION_EVAL_ROOT_KEY = 'session_eval_root';
const SESSION_EVAL_INTERNAL_PREFIX = 'session_eval_internal:';
const SPLIT_LAYOUT = 'split-v1';
const LIBRARY_KEY = 'library';
const OWNER_KEY = 'owner';

function errorInfo(error) {
  if (!error) {
    return { name: 'Error', message: 'unknown IndexedDB error' };
  }
  return {
    name: error.name || 'Error',
    message: error.message || String(error)
  };
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value) {
  return Number.isInteger(value);
}

export function createSessionStore(options = {}) {
  const factory = options.indexedDB || (typeof indexedDB !== 'undefined' ? indexedDB : null);
  const dbName = options.dbName || SESSION_DB_NAME;
  const now = options.now || Date.now;
  const leaseMs = options.leaseMs || OWNER_LEASE_MS;
  let db = null;
  let opening = null;

  function open() {
    if (db) {
      return Promise.resolve({ ok: true });
    }
    if (opening) {
      return opening;
    }
    if (!factory || typeof factory.open !== 'function') {
      opening = Promise.resolve({ ok: false, error: { name: 'IDB_UNAVAILABLE', message: 'IndexedDB is unavailable' } });
      return opening;
    }
    opening = new Promise(function (resolve) {
      let request;
      try {
        request = factory.open(dbName, 1);
      } catch (error) {
        opening = null;
        resolve({ ok: false, error: errorInfo(error) });
        return;
      }
      request.onupgradeneeded = function () {
        const database = request.result;
        if (!database.objectStoreNames.contains(SESSION_STORE)) {
          database.createObjectStore(SESSION_STORE);
        }
      };
      request.onsuccess = function () {
        db = request.result;
        db.onversionchange = function () {
          try {
            db.close();
          } catch (error) {
            // Ignore close errors.
          }
          db = null;
          opening = null;
        };
        resolve({ ok: true });
      };
      request.onerror = function () {
        opening = null;
        resolve({ ok: false, error: errorInfo(request.error) });
      };
    });
    return opening;
  }

  function readKey(key) {
    return open().then(function (opened) {
      if (!opened.ok) {
        return opened;
      }
      return new Promise(function (resolve) {
        let transaction;
        try {
          transaction = db.transaction(SESSION_STORE, 'readonly');
        } catch (error) {
          resolve({ ok: false, error: errorInfo(error) });
          return;
        }
        let value;
        let failure = null;
        const request = transaction.objectStore(SESSION_STORE).get(key);
        request.onsuccess = function () {
          value = request.result;
        };
        request.onerror = function () {
          failure = request.error;
        };
        transaction.oncomplete = function () {
          if (failure) {
            resolve({ ok: false, error: errorInfo(failure) });
          } else {
            resolve({ ok: true, value });
          }
        };
        transaction.onerror = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
        transaction.onabort = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
      });
    });
  }

  function write(mutator) {
    return open().then(function (opened) {
      if (!opened.ok) {
        return opened;
      }
      return new Promise(function (resolve) {
        let transaction;
        try {
          transaction = db.transaction(SESSION_STORE, 'readwrite');
        } catch (error) {
          resolve({ ok: false, error: errorInfo(error) });
          return;
        }
        let result = null;
        function settle(value) {
          if (result === null) {
            result = value;
          }
        }
        transaction.oncomplete = function () {
          resolve(result || { ok: true });
        };
        function abortResult() {
          if (result && result.ok === false) {
            resolve(result);
          } else {
            resolve({ ok: false, error: errorInfo(transaction.error) });
          }
        }
        transaction.onerror = abortResult;
        transaction.onabort = abortResult;
        try {
          mutator(transaction.objectStore(SESSION_STORE), transaction, settle);
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try {
            transaction.abort();
          } catch (abortError) {
            // Ignore abort errors after a failed mutation.
          }
        }
      });
    });
  }

  function splitEvaluation(evaluation) {
    if (!isObject(evaluation) || !isObject(evaluation.internal)) {
      return { evalRoot: evaluation, internalEntries: null, internalIds: [] };
    }
    const { internal, ...evalRoot } = evaluation;
    const internalIds = Object.keys(internal).sort();
    return { evalRoot, internalEntries: internal, internalIds };
  }

  function deleteAllSessionKeys(store, meta) {
    store.delete(SESSION_KEY);
    store.delete(SESSION_STATE_KEY);
    store.delete(SESSION_EVAL_ROOT_KEY);
    if (typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function') {
      store.delete(IDBKeyRange.bound(
        SESSION_EVAL_INTERNAL_PREFIX,
        SESSION_EVAL_INTERNAL_PREFIX + '\uffff'
      ));
    } else if (meta && Array.isArray(meta.internalIds)) {
      for (const id of meta.internalIds) {
        store.delete(SESSION_EVAL_INTERNAL_PREFIX + id);
      }
    }
  }

  function isSplitRecord(record) {
    return isObject(record) && record.storageLayout === SPLIT_LAYOUT;
  }

  function readMetaOrLegacyInTx(store, onDone, onError) {
    const req = store.get(SESSION_KEY);
    req.onsuccess = function () {
      const record = req.result;
      if (record === undefined) {
        onDone({ meta: undefined, isLegacy: false });
        return;
      }
      onDone({ meta: record, isLegacy: !isSplitRecord(record) });
    };
    req.onerror = function () { onError(req.error); };
  }

  function readMetaAndStateOrLegacyInTx(store, onDone, onError) {
    const req = store.get(SESSION_KEY);
    req.onsuccess = function () {
      const record = req.result;
      if (!isSplitRecord(record)) {
        onDone({ session: record, meta: record, isLegacy: record !== undefined });
        return;
      }
      const stateReq = store.get(SESSION_STATE_KEY);
      stateReq.onsuccess = function () {
        onDone({
          session: Object.assign({}, record, { state: stateReq.result }),
          meta: record,
          isLegacy: false
        });
      };
      stateReq.onerror = function () { onError(stateReq.error); };
    };
    req.onerror = function () { onError(req.error); };
  }

  function readFullSessionInTx(store, onDone, onError) {
    const req = store.get(SESSION_KEY);
    req.onsuccess = function () {
      const record = req.result;
      if (!isSplitRecord(record)) {
        onDone(record);
        return;
      }
      const internalIds = Array.isArray(record.internalIds) ? record.internalIds : [];
      let state;
      let evalRoot;
      const internal = {};
      let remaining = 2 + internalIds.length;
      let failed = false;

      function finish() {
        remaining -= 1;
        if (remaining > 0 || failed) return;
        let evaluation = evalRoot;
        if (isObject(evalRoot) && internalIds.length > 0) {
          evaluation = Object.assign({}, evalRoot, { internal });
        }
        onDone(Object.assign({}, record, { state, evaluation }));
      }
      function failReq(err) {
        if (failed) return;
        failed = true;
        onError(err);
      }

      const stateReq = store.get(SESSION_STATE_KEY);
      stateReq.onsuccess = function () { state = stateReq.result; finish(); };
      stateReq.onerror = function () { failReq(stateReq.error); };

      const rootReq = store.get(SESSION_EVAL_ROOT_KEY);
      rootReq.onsuccess = function () { evalRoot = rootReq.result; finish(); };
      rootReq.onerror = function () { failReq(rootReq.error); };

      for (const id of internalIds) {
        const entryReq = store.get(SESSION_EVAL_INTERNAL_PREFIX + id);
        entryReq.onsuccess = function () {
          if (entryReq.result !== undefined) {
            internal[id] = entryReq.result;
          }
          finish();
        };
        entryReq.onerror = function () { failReq(entryReq.error); };
      }
    };
    req.onerror = function () { onError(req.error); };
  }

  function writeSplitSessionInTx(store, {
    meta, state, evaluation, prevMeta, isLegacy, evaluationUnchanged, changedInternalIds,
    encodeInternalEntry
  }) {
    const canIncremental = !isLegacy && isSplitRecord(prevMeta);
    const prevIds = canIncremental && Array.isArray(prevMeta.internalIds) ? prevMeta.internalIds : [];
    const prevDehydrated = canIncremental && prevMeta.staticTablesDehydrated === true;
    const prevInternalEncoding = canIncremental ? prevMeta.internalEncoding : undefined;
    if (canIncremental && evaluationUnchanged === true) {
      const nextMeta = Object.assign({}, meta, {
        storageLayout: SPLIT_LAYOUT,
        internalIds: prevIds.slice()
      });
      if (prevDehydrated) nextMeta.staticTablesDehydrated = true;
      if (prevInternalEncoding) nextMeta.internalEncoding = prevInternalEncoding;
      store.put(nextMeta, SESSION_KEY);
      store.put(state, SESSION_STATE_KEY);
      return nextMeta;
    }
    const useEncoder = typeof encodeInternalEntry === 'function';
    const { evalRoot, internalEntries, internalIds } = splitEvaluation(evaluation);
    const nextMeta = Object.assign({}, meta, {
      storageLayout: SPLIT_LAYOUT,
      internalIds,
      staticTablesDehydrated: true
    });
    if (useEncoder) {
      nextMeta.internalEncoding = PACKED_INTERNAL_FORMAT;
    }
    store.put(nextMeta, SESSION_KEY);
    store.put(state, SESSION_STATE_KEY);
    store.put(evalRoot, SESSION_EVAL_ROOT_KEY);
    const prevIdSet = new Set(prevIds);
    const nextIdSet = new Set(internalIds);
    const formatReady = prevDehydrated && (!useEncoder || prevInternalEncoding === PACKED_INTERNAL_FORMAT);
    const selective = canIncremental && formatReady && changedInternalIds instanceof Set;
    for (const id of internalIds) {
      if (!selective || !prevIdSet.has(id) || changedInternalIds.has(id)) {
        const encoded = useEncoder ? encodeInternalEntry(internalEntries[id]) : null;
        store.put(
          encoded || dehydrateInternalEntry(internalEntries[id]),
          SESSION_EVAL_INTERNAL_PREFIX + id
        );
      }
    }
    for (const oldId of prevIds) {
      if (!nextIdSet.has(oldId)) {
        store.delete(SESSION_EVAL_INTERNAL_PREFIX + oldId);
      }
    }
    return nextMeta;
  }

  function readSession() {
    return open().then(function (opened) {
      if (!opened.ok) {
        return opened;
      }
      return new Promise(function (resolve) {
        let transaction;
        try {
          transaction = db.transaction(SESSION_STORE, 'readonly');
        } catch (error) {
          resolve({ ok: false, error: errorInfo(error) });
          return;
        }
        const store = transaction.objectStore(SESSION_STORE);
        let value;
        let failure = null;
        readFullSessionInTx(
          store,
          function (session) { value = session; },
          function (err) { failure = err; }
        );
        transaction.oncomplete = function () {
          if (failure) {
            resolve({ ok: false, error: errorInfo(failure) });
          } else {
            resolve({ ok: true, value });
          }
        };
        transaction.onerror = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
        transaction.onabort = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
      });
    });
  }

  function readLibrary() {
    return readKey(LIBRARY_KEY);
  }

  // 同一 readonly 事务读取库与 Session，避免两次读取跨越库写入。
  function readWorkspaceBundle() {
    return open().then(function (opened) {
      if (!opened.ok) {
        return opened;
      }
      return new Promise(function (resolve) {
        let transaction;
        try {
          transaction = db.transaction(SESSION_STORE, 'readonly');
        } catch (error) {
          resolve({ ok: false, error: errorInfo(error) });
          return;
        }
        const store = transaction.objectStore(SESSION_STORE);
        let library;
        let session;
        let failure = null;
        const libraryRequest = store.get(LIBRARY_KEY);
        libraryRequest.onsuccess = function () { library = libraryRequest.result; };
        libraryRequest.onerror = function () { failure = libraryRequest.error; };
        readFullSessionInTx(
          store,
          function (loaded) { session = loaded; },
          function (err) { failure = err; }
        );
        transaction.oncomplete = function () {
          if (failure) {
            resolve({ ok: false, error: errorInfo(failure) });
          } else {
            resolve({ ok: true, library, session });
          }
        };
        transaction.onerror = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
        transaction.onabort = function () {
          resolve({ ok: false, error: errorInfo(transaction.error || failure) });
        };
      });
    });
  }

  function readOwner() {
    return readKey(OWNER_KEY);
  }

  function claimOwnership(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const takeover = Boolean(input && input.takeover);
    if (typeof tabId !== 'string' || !tabId || typeof instanceId !== 'string' || !instanceId) {
      return Promise.resolve({ ok: false, reason: 'INVALID_OWNER' });
    }
    return write(function (store, transaction, settle) {
      const request = store.get(OWNER_KEY);
      request.onsuccess = function () {
        const owner = request.result;
        const currentTime = now();
        const active = Boolean(owner) && isInteger(owner.expiresAt) && owner.expiresAt > currentTime;
        const sameTab = Boolean(owner) && owner.tabId === tabId;
        if (active && !sameTab && !takeover) {
          settle({ ok: false, reason: 'OWNED', owner });
          transaction.abort();
          return;
        }
        const next = {
          tabId,
          instanceId,
          expiresAt: currentTime + leaseMs,
          epoch: owner && isInteger(owner.epoch) ? owner.epoch + 1 : 1
        };
        try {
          store.put(next, OWNER_KEY);
          settle({ ok: true, owner: next, previousOwner: owner || null });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      };
      request.onerror = function () {
        settle({ ok: false, error: errorInfo(request.error) });
        transaction.abort();
      };
    });
  }

  function renewOwnership(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    return write(function (store, transaction, settle) {
      const request = store.get(OWNER_KEY);
      request.onsuccess = function () {
        const owner = request.result;
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          settle({ ok: false, reason: 'NOT_OWNER', owner: owner || null });
          transaction.abort();
          return;
        }
        const next = Object.assign({}, owner, { expiresAt: now() + leaseMs });
        try {
          store.put(next, OWNER_KEY);
          settle({ ok: true, owner: next });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      };
      request.onerror = function () {
        settle({ ok: false, error: errorInfo(request.error) });
        transaction.abort();
      };
    });
  }

  function releaseOwnership(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    return write(function (store, transaction, settle) {
      const request = store.get(OWNER_KEY);
      request.onsuccess = function () {
        const owner = request.result;
        if (owner && owner.tabId === tabId && owner.instanceId === instanceId) {
          try {
            store.delete(OWNER_KEY);
            settle({ ok: true, released: true });
          } catch (error) {
            settle({ ok: false, error: errorInfo(error) });
            try { transaction.abort(); } catch (abortError) { /* ignore */ }
          }
        } else {
          settle({ ok: true, released: false });
        }
      };
      request.onerror = function () {
        settle({ ok: false, error: errorInfo(request.error) });
        transaction.abort();
      };
    });
  }

  function saveSession(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const expectedRevision = input && input.expectedRevision;
    const clearDefinitions = input && input.clearDefinitions === true;
    if (!isObject(input) || !isInteger(expectedRevision) || expectedRevision < 0) {
      return Promise.resolve({ ok: false, reason: 'INVALID_REVISION' });
    }
    if (clearDefinitions && (!isInteger(input.expectedLibraryRevision) || input.expectedLibraryRevision < 0)) {
      return Promise.resolve({ ok: false, reason: 'INVALID_REVISION', detail: 'library' });
    }
    return write(function (store, transaction, settle) {
      let prevMeta;
      let isLegacy = false;
      let owner;
      let library;
      let sessionReady = false;
      let ownerReady = false;
      let libraryReady = !clearDefinitions;
      function check() {
        if (!sessionReady || !ownerReady || !libraryReady) {
          return;
        }
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          settle({ ok: false, reason: 'NOT_OWNER', owner: owner || null });
          transaction.abort();
          return;
        }
        const currentRevision = prevMeta && isInteger(prevMeta.revision) ? prevMeta.revision : 0;
        if (currentRevision !== expectedRevision) {
          settle({ ok: false, reason: 'REVISION', latestRevision: currentRevision });
          transaction.abort();
          return;
        }
        if (clearDefinitions) {
          if (library && !isSupportedLibrarySchemaVersion(library.schemaVersion)) {
            settle({ ok: false, reason: 'INCOMPATIBLE_LIBRARY' });
            transaction.abort();
            return;
          }
          if (library && (!isObject(library.definitions) || !isInteger(library.revision) || library.revision < 0)) {
            settle({ ok: false, reason: 'CORRUPT_LIBRARY' });
            transaction.abort();
            return;
          }
          const currentLibraryRevision = library ? library.revision : 0;
          if (currentLibraryRevision !== input.expectedLibraryRevision) {
            settle({ ok: false, reason: 'REVISION', detail: 'library', latestRevision: currentLibraryRevision });
            transaction.abort();
            return;
          }
        }
        const savedAt = now();
        const nextMetaBase = {
          schemaVersion: SESSION_SCHEMA_VERSION,
          revision: currentRevision + 1,
          writerId: tabId,
          writerInstance: instanceId,
          savedAt,
          view: input.view
        };
        try {
          const nextLibrary = clearDefinitions ? {
            schemaVersion: LIBRARY_SCHEMA_VERSION,
            revision: (library ? library.revision : 0) + 1,
            definitions: {},
            savedAt
          } : null;
          writeSplitSessionInTx(store, {
            meta: nextMetaBase,
            state: input.state,
            evaluation: input.evaluation,
            prevMeta,
            isLegacy,
            evaluationUnchanged: input.evaluationUnchanged === true,
            changedInternalIds: input.changedInternalIds,
            encodeInternalEntry: input.encodeInternalEntry
          });
          if (nextLibrary) store.put(nextLibrary, LIBRARY_KEY);
          store.put(Object.assign({}, owner, { expiresAt: now() + leaseMs }), OWNER_KEY);
          settle({ ok: true, revision: nextMetaBase.revision, savedAt,
            ...(nextLibrary ? { library: nextLibrary, libraryRevision: nextLibrary.revision } : {}) });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }
      readMetaOrLegacyInTx(
        store,
        function (loaded) {
          prevMeta = loaded.meta;
          isLegacy = loaded.isLegacy;
          sessionReady = true;
          check();
        },
        function (err) {
          settle({ ok: false, error: errorInfo(err) });
          transaction.abort();
        }
      );
      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () {
        owner = ownerRequest.result;
        ownerReady = true;
        check();
      };
      ownerRequest.onerror = function () {
        settle({ ok: false, error: errorInfo(ownerRequest.error) });
        transaction.abort();
      };
      if (clearDefinitions) {
        const libraryRequest = store.get(LIBRARY_KEY);
        libraryRequest.onsuccess = function () {
          library = libraryRequest.result;
          libraryReady = true;
          check();
        };
        libraryRequest.onerror = function () {
          settle({ ok: false, error: errorInfo(libraryRequest.error) });
          transaction.abort();
        };
      }
    });
  }

  function saveView(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const expectedRevision = input && input.expectedRevision;
    if (!isObject(input) || !isInteger(expectedRevision) || expectedRevision < 0 || !isObject(input.view)) {
      return Promise.resolve({ ok: false, reason: 'INVALID_REVISION' });
    }
    return write(function (store, transaction, settle) {
      let meta;
      let owner;
      let metaReady = false;
      let ownerReady = false;
      function check() {
        if (!metaReady || !ownerReady) return;
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          settle({ ok: false, reason: 'NOT_OWNER', owner: owner || null });
          transaction.abort();
          return;
        }
        if (!isObject(meta) || meta.storageLayout !== SPLIT_LAYOUT) {
          settle({ ok: false, reason: 'NO_SPLIT_SESSION' });
          transaction.abort();
          return;
        }
        const currentRevision = isInteger(meta.revision) ? meta.revision : 0;
        if (currentRevision !== expectedRevision) {
          settle({ ok: false, reason: 'REVISION', latestRevision: currentRevision });
          transaction.abort();
          return;
        }
        const savedAt = now();
        const nextMeta = Object.assign({}, meta, {
          revision: currentRevision + 1,
          writerId: tabId,
          writerInstance: instanceId,
          savedAt,
          view: input.view
        });
        try {
          store.put(nextMeta, SESSION_KEY);
          store.put(Object.assign({}, owner, { expiresAt: now() + leaseMs }), OWNER_KEY);
          settle({ ok: true, revision: nextMeta.revision, savedAt });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }
      const metaRequest = store.get(SESSION_KEY);
      metaRequest.onsuccess = function () { meta = metaRequest.result; metaReady = true; check(); };
      metaRequest.onerror = function () { settle({ ok: false, error: errorInfo(metaRequest.error) }); transaction.abort(); };
      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () { owner = ownerRequest.result; ownerReady = true; check(); };
      ownerRequest.onerror = function () { settle({ ok: false, error: errorInfo(ownerRequest.error) }); transaction.abort(); };
    });
  }

  function clearSession(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    return write(function (store, transaction, settle) {
      let owner;
      let meta;
      let ownerReady = false;
      let metaReady = false;
      function check() {
        if (!ownerReady || !metaReady) return;
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          settle({ ok: false, reason: 'NOT_OWNER', owner: owner || null });
          transaction.abort();
          return;
        }
        try {
          deleteAllSessionKeys(store, meta);
          settle({ ok: true });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }
      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () { owner = ownerRequest.result; ownerReady = true; check(); };
      ownerRequest.onerror = function () { settle({ ok: false, error: errorInfo(ownerRequest.error) }); transaction.abort(); };
      const metaRequest = store.get(SESSION_KEY);
      metaRequest.onsuccess = function () { meta = metaRequest.result; metaReady = true; check(); };
      metaRequest.onerror = function () { settle({ ok: false, error: errorInfo(metaRequest.error) }); transaction.abort(); };
    });
  }

  // 元件库写入：同一 readwrite 事务读取 owner/library/session，检查 owner 与
  // library revision 后执行同步 mutator。mutator 失败或抛错时 abort，旧记录不变。
  function mutateLibrary(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const expectedRevision = input && input.expectedRevision;
    const mutate = input && input.mutate;
    if (!isObject(input) || !isInteger(expectedRevision) || expectedRevision < 0 ||
        typeof mutate !== 'function') {
      return Promise.resolve({ ok: false, reason: 'INVALID_LIBRARY_INPUT' });
    }
    return write(function (store, transaction, settle) {
      let owner;
      let library;
      let session;
      let ownerReady = false;
      let libraryReady = false;
      let sessionReady = false;

      function fail(reason, detail) {
        settle({ ok: false, reason, detail });
        transaction.abort();
      }

      function check() {
        if (!ownerReady || !libraryReady || !sessionReady) return;
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          fail('NOT_OWNER', owner || null);
          return;
        }
        if (library && !isSupportedLibrarySchemaVersion(library.schemaVersion)) {
          fail('INCOMPATIBLE_LIBRARY');
          return;
        }
        if (library && !isObject(library.definitions)) {
          fail('CORRUPT_LIBRARY');
          return;
        }
        if (library && (!isInteger(library.revision) || library.revision < 0)) {
          fail('CORRUPT_LIBRARY');
          return;
        }
        if (session && !isSupportedSessionSchemaVersion(session.schemaVersion)) {
          fail('INCOMPATIBLE_SESSION');
          return;
        }
        if (session && !isObject(session.state)) {
          fail('CORRUPT_SESSION');
          return;
        }
        const currentRevision = library && isInteger(library.revision) ? library.revision : 0;
        if (currentRevision !== expectedRevision) {
          settle({ ok: false, reason: 'REVISION', latestRevision: currentRevision });
          transaction.abort();
          return;
        }
        const currentDefinitions = library && isObject(library.definitions)
          ? library.definitions
          : {};
        let mutation;
        try {
          mutation = mutate({ library: { definitions: currentDefinitions }, session: session || null });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
          return;
        }
        if (!mutation || mutation.ok !== true || !isObject(mutation.definitions)) {
          settle({
            ok: false,
            reason: mutation && mutation.reason || 'LIBRARY_REJECTED',
            detail: mutation && mutation.detail,
            references: mutation && mutation.references
          });
          transaction.abort();
          return;
        }
        const next = {
          schemaVersion: LIBRARY_SCHEMA_VERSION,
          revision: currentRevision + 1,
          definitions: mutation.definitions,
          savedAt: now()
        };
        try {
          store.put(next, LIBRARY_KEY);
          store.put(Object.assign({}, owner, { expiresAt: now() + leaseMs }), OWNER_KEY);
          settle({ ok: true, revision: next.revision, library: next });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }

      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () {
        owner = ownerRequest.result;
        ownerReady = true;
        check();
      };
      ownerRequest.onerror = function () {
        settle({ ok: false, error: errorInfo(ownerRequest.error) });
        transaction.abort();
      };
      const libraryRequest = store.get(LIBRARY_KEY);
      libraryRequest.onsuccess = function () {
        library = libraryRequest.result;
        libraryReady = true;
        check();
      };
      libraryRequest.onerror = function () {
        settle({ ok: false, error: errorInfo(libraryRequest.error) });
        transaction.abort();
      };
      readMetaAndStateOrLegacyInTx(
        store,
        function (loaded) {
          session = loaded.session;
          sessionReady = true;
          check();
        },
        function (err) {
          settle({ ok: false, error: errorInfo(err) });
          transaction.abort();
        }
      );
    });
  }

  // 导入的工作区快照与元件库必须在同一事务写入，避免定义已写入而主图纸失败。
  // 只写实际变化的部分：libraryDefinitions 为 null 时不写库，sessionState 为 null 时不写 Session。
  function importWorkspace(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const expectedSessionRevision = input && input.expectedSessionRevision;
    const expectedLibraryRevision = input && input.expectedLibraryRevision;
    const writeLibrary = Boolean(input) && input.libraryDefinitions !== null &&
      input.libraryDefinitions !== undefined;
    const writeSession = Boolean(input) && input.sessionState !== null &&
      input.sessionState !== undefined;
    if (!isObject(input) || !isInteger(expectedSessionRevision) || expectedSessionRevision < 0 ||
        !isInteger(expectedLibraryRevision) || expectedLibraryRevision < 0 ||
        (!writeLibrary && !writeSession)) {
      return Promise.resolve({ ok: false, reason: 'INVALID_IMPORT_INPUT' });
    }
    if (writeLibrary && !isObject(input.libraryDefinitions)) {
      return Promise.resolve({ ok: false, reason: 'INVALID_IMPORT_INPUT', detail: 'libraryDefinitions' });
    }
    if (writeSession && (!isObject(input.sessionState) ||
        !isObject(input.sessionEvaluation) || !isObject(input.sessionView))) {
      return Promise.resolve({ ok: false, reason: 'INVALID_IMPORT_INPUT', detail: 'sessionState' });
    }
    return write(function (store, transaction, settle) {
      let owner;
      let session;
      let prevMeta;
      let isLegacy = false;
      let library;
      let ownerReady = false;
      let sessionReady = false;
      let libraryReady = false;

      function fail(reason, detail) {
        settle({ ok: false, reason, detail });
        transaction.abort();
      }

      function check() {
        if (!ownerReady || !sessionReady || !libraryReady) {
          return;
        }
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          fail('NOT_OWNER', owner || null);
          return;
        }
        if (library && !isSupportedLibrarySchemaVersion(library.schemaVersion)) {
          fail('INCOMPATIBLE_LIBRARY');
          return;
        }
        if (library && (!isObject(library.definitions) ||
            !isInteger(library.revision) || library.revision < 0)) {
          fail('CORRUPT_LIBRARY');
          return;
        }
        if (session && !isSupportedSessionSchemaVersion(session.schemaVersion)) {
          fail('INCOMPATIBLE_SESSION');
          return;
        }
        if (session && (!isObject(session.state) || !isInteger(session.revision) || session.revision < 0)) {
          fail('CORRUPT_SESSION');
          return;
        }
        const currentLibraryRevision = library && isInteger(library.revision) ? library.revision : 0;
        if (currentLibraryRevision !== expectedLibraryRevision) {
          settle({ ok: false, reason: 'REVISION', detail: 'library', latestRevision: currentLibraryRevision });
          transaction.abort();
          return;
        }
        const currentSessionRevision = session && isInteger(session.revision) ? session.revision : 0;
        if (currentSessionRevision !== expectedSessionRevision) {
          settle({ ok: false, reason: 'REVISION', detail: 'session', latestRevision: currentSessionRevision });
          transaction.abort();
          return;
        }

        let nextLibrary = null;
        let nextSession = null;
        try {
          if (writeLibrary) {
            nextLibrary = {
              schemaVersion: LIBRARY_SCHEMA_VERSION,
              revision: currentLibraryRevision + 1,
              definitions: input.libraryDefinitions,
              savedAt: now()
            };
            store.put(nextLibrary, LIBRARY_KEY);
          }
          if (writeSession) {
            const savedAt = now();
            const nextMetaBase = {
              schemaVersion: SESSION_SCHEMA_VERSION,
              revision: currentSessionRevision + 1,
              writerId: tabId,
              writerInstance: instanceId,
              savedAt,
              view: input.sessionView
            };
            writeSplitSessionInTx(store, {
              meta: nextMetaBase,
              state: input.sessionState,
              evaluation: input.sessionEvaluation,
              prevMeta,
              isLegacy,
              encodeInternalEntry: input.encodeInternalEntry
            });
            nextSession = Object.assign({}, nextMetaBase, {
              state: input.sessionState,
              evaluation: input.sessionEvaluation
            });
          }
          store.put(Object.assign({}, owner, { expiresAt: now() + leaseMs }), OWNER_KEY);
          settle({
            ok: true,
            libraryRevision: nextLibrary ? nextLibrary.revision : currentLibraryRevision,
            sessionRevision: nextSession ? nextSession.revision : currentSessionRevision,
            library: nextLibrary,
            session: nextSession
          });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }

      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () {
        owner = ownerRequest.result;
        ownerReady = true;
        check();
      };
      ownerRequest.onerror = function () {
        settle({ ok: false, error: errorInfo(ownerRequest.error) });
        transaction.abort();
      };
      const libraryRequest = store.get(LIBRARY_KEY);
      libraryRequest.onsuccess = function () {
        library = libraryRequest.result;
        libraryReady = true;
        check();
      };
      libraryRequest.onerror = function () {
        settle({ ok: false, error: errorInfo(libraryRequest.error) });
        transaction.abort();
      };
      readMetaAndStateOrLegacyInTx(
        store,
        function (loaded) {
          session = loaded.session;
          prevMeta = loaded.meta;
          isLegacy = loaded.isLegacy;
          sessionReady = true;
          check();
        },
        function (err) {
          settle({ ok: false, error: errorInfo(err) });
          transaction.abort();
        }
      );
    });
  }

  // 仅用于显式放弃不兼容/损坏的本地开发数据。普通读取失败、abort 或所有权
  // 冲突不会调用本函数。
  function clearWorkspace(input) {
    const tabId = input && input.tabId;
    const instanceId = input && input.instanceId;
    const clearLibrary = Boolean(input && input.library);
    const clearSessionKey = Boolean(input && input.session);
    return write(function (store, transaction, settle) {
      let owner;
      let meta;
      let ownerReady = false;
      let metaReady = !clearSessionKey;
      function check() {
        if (!ownerReady || !metaReady) return;
        if (!owner || owner.tabId !== tabId || owner.instanceId !== instanceId) {
          settle({ ok: false, reason: 'NOT_OWNER', owner: owner || null });
          transaction.abort();
          return;
        }
        try {
          if (clearLibrary) store.delete(LIBRARY_KEY);
          if (clearSessionKey) deleteAllSessionKeys(store, meta);
          settle({ ok: true });
        } catch (error) {
          settle({ ok: false, error: errorInfo(error) });
          try { transaction.abort(); } catch (abortError) { /* ignore */ }
        }
      }
      const ownerRequest = store.get(OWNER_KEY);
      ownerRequest.onsuccess = function () { owner = ownerRequest.result; ownerReady = true; check(); };
      ownerRequest.onerror = function () { settle({ ok: false, error: errorInfo(ownerRequest.error) }); transaction.abort(); };
      if (clearSessionKey) {
        const metaRequest = store.get(SESSION_KEY);
        metaRequest.onsuccess = function () { meta = metaRequest.result; metaReady = true; check(); };
        metaRequest.onerror = function () { settle({ ok: false, error: errorInfo(metaRequest.error) }); transaction.abort(); };
      }
    });
  }

  function close() {
    if (db) {
      try {
        db.close();
      } catch (error) {
        // Ignore.
      }
    }
    db = null;
    opening = null;
  }

  return {
    dbName,
    leaseMs,
    open,
    close,
    readSession,
    readLibrary,
    readWorkspaceBundle,
    readOwner,
    claimOwnership,
    renewOwnership,
    releaseOwnership,
    saveSession,
    saveView,
    clearSession,
    mutateLibrary,
    importWorkspace,
    clearWorkspace
  };
}
