// L3 Session 编排：启动恢复、自动保存、New、编辑所有权和旧写入防护。
// 真正的写入一致性由 session-store 的 IndexedDB 事务（owner + revision）保证；
// Web Locks 用于当前页面的存活状态，BroadcastChannel 仅用于尽快通知 UI。
import { createSnapshot, prepareSnapshotRestore, validateSnapshot } from '../core/snapshot.js';
import { planImport } from '../core/bundle.js';
import {
  PACKED_INTERNAL_FORMAT,
  isPackedInternalEntry,
  packInternalEntry,
  rehydrateEvaluation
} from './compact-evaluation.js';
import { MAX_SCALE, MIN_SCALE } from './view.js';
import {
  LIBRARY_SCHEMA_VERSION,
  OWNER_LEASE_MS,
  SESSION_SCHEMA_VERSION,
  isSupportedLibrarySchemaVersion,
  isSupportedSessionSchemaVersion
} from './session-store.js';
import {
  applyLibraryMutation,
  precheckLibraryMutation,
  emptyLibrary,
  validateLibraryRecord
} from './library.js';
import { t } from './i18n.js';

const LOCK_NAME = 'my-circuit-session-editor';
const CHANNEL_NAME = 'my-circuit-session';

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorInfo(error) {
  if (!error) {
    return { name: 'Error', message: 'unknown error' };
  }
  return {
    name: error.name || 'Error',
    message: error.message || String(error)
  };
}

function reasonText(result) {
  if (!result) {
    return t('未知错误');
  }
  if (result.error) {
    return result.error.name + ': ' + result.error.message;
  }
  return result.reason || t('未知错误');
}

function normalizeView(view) {
  if (!isObject(view) || !Number.isFinite(view.scale) ||
      !isObject(view.pan) || !Number.isFinite(view.pan.x) || !Number.isFinite(view.pan.y)) {
    return null;
  }
  return {
    scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale)),
    pan: { x: view.pan.x, y: view.pan.y }
  };
}

function copyView(view) {
  return { scale: view.scale, pan: { x: view.pan.x, y: view.pan.y } };
}

function randomId(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return prefix + '-' + crypto.randomUUID();
  }
  return prefix + '-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

function acquireLock(locks, name, steal) {
  if (!locks || typeof locks.request !== 'function') {
    return Promise.resolve({ ok: true, fallback: true, release: function () {} });
  }
  return new Promise(function (resolve) {
    let settled = false;
    let releaseHeld = null;
    function finish(value) {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    }
    let request;
    try {
      const options = steal
        ? { mode: 'exclusive', steal: true }
        : { mode: 'exclusive', ifAvailable: true };
      request = locks.request(name, options, function (lock) {
        if (!lock) {
          finish({ ok: false, reason: 'LOCKED' });
          return undefined;
        }
        let release;
        const held = new Promise(function (resolveHeld) {
          release = resolveHeld;
        });
        releaseHeld = function () {
          if (release) {
            release();
          }
        };
        finish({
          ok: true,
          release: function () {
            if (releaseHeld) {
              releaseHeld();
              releaseHeld = null;
            }
          }
        });
        return held;
      });
      if (request && typeof request.catch === 'function') {
        request.catch(function (error) {
          finish({ ok: false, reason: 'LOCK_ERROR', error: errorInfo(error) });
        });
      }
    } catch (error) {
      finish({ ok: false, reason: 'LOCK_ERROR', error: errorInfo(error) });
    }
  });
}

export function createSessionController(options = {}) {
  const store = options.store;
  const ui = options.ui;
  const getWorkspace = options.getWorkspace;
  const applyWorkspace = options.applyWorkspace;
  const createBlankWorkspace = options.createBlankWorkspace;
  // 仅自动保存可替换内部快照策略；恢复、导入和 New 仍走完整快照校验。
  const captureSaveSnapshot = typeof options.captureSaveSnapshot === 'function'
    ? options.captureSaveSnapshot : createSnapshot;
  const validateSaveSnapshot = typeof options.validateSaveSnapshot === 'function'
    ? options.validateSaveSnapshot : validateSnapshot;
  const applyLibrary = typeof options.applyLibrary === 'function'
    ? options.applyLibrary
    : function () {};
  const libraryLimits = options.libraryLimits;
  const confirmAction = typeof options.confirm === 'function'
    ? options.confirm
    : function () {
      return Promise.resolve(false);
    };
  const reload = typeof options.reload === 'function'
    ? options.reload
    : function () {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload();
      }
    };
  const tabId = options.tabId || randomId('tab');
  const instanceId = options.instanceId || randomId('instance');
  const now = options.now || Date.now;
  const leaseMs = options.leaseMs || OWNER_LEASE_MS;
  const heartbeatMs = options.heartbeatMs || Math.max(500, Math.floor(leaseMs / 2));
  const pollMs = options.pollMs || 750;
  const viewDebounceMs = options.viewDebounceMs === undefined ? 200 : options.viewDebounceMs;
  const locks = options.locks === undefined
    ? (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null)
    : options.locks;
  const lockName = options.lockName || LOCK_NAME;
  const channelName = options.channelName || CHANNEL_NAME;
  const createChannel = options.createChannel === undefined
    ? (typeof BroadcastChannel !== 'undefined'
      ? function () { return new BroadcastChannel(channelName); }
      : null)
    : options.createChannel;
  const setIntervalFn = options.setInterval || setInterval;
  const clearIntervalFn = options.clearInterval || clearInterval;
  const setTimeoutFn = options.setTimeout || setTimeout;
  const clearTimeoutFn = options.clearTimeout || clearTimeout;
  const onStatusChange = typeof options.onStatusChange === 'function'
    ? options.onStatusChange
    : null;

  let owner = false;
  let ownerRecord = null;
  let library = emptyLibrary();
  let libraryRevision = 0;
  let libraryReady = false;
  let ready = false;
  let blocked = false;
  let busy = false;
  let disposed = false;
  let started = false;
  let lastRevision = 0;
  let lastSavedRevision = null;
  let lastSavedEvaluation = null;
  let pending = null;
  let generation = 0;
  let writing = null;
  let saveError = null;
  let saveErrorEntry = null;
  let notice = '';
  let noticeKey = '';
  let blockerState = null;
  let viewDirty = false;
  let viewTimer = null;
  let heartbeatTimer = null;
  let pollTimer = null;
  let channel = null;
  let lockRelease = null;
  let releasePending = null;
  let lastNotifiedStatus = { ready: false, owner: false, busy: false, blocked: false };

  function notifyStatusChange() {
    if (!onStatusChange) {
      return;
    }
    if (lastNotifiedStatus.ready === ready &&
        lastNotifiedStatus.owner === owner &&
        lastNotifiedStatus.busy === busy &&
        lastNotifiedStatus.blocked === blocked) {
      return;
    }
    lastNotifiedStatus = { ready, owner, busy, blocked };
    onStatusChange(getStatus());
  }

  function canEdit() {
    return ready && owner && !blocked && !busy && !disposed;
  }

  function getStatus() {
    return {
      tabId,
      instanceId,
      owner,
      canEdit: canEdit(),
      blocked,
      busy,
      ready,
      revision: lastRevision,
      libraryRevision,
      libraryReady,
      definitionCount: Object.keys(library.definitions).length,
      saveError,
      notice,
      ownerTabId: ownerRecord ? ownerRecord.tabId : null
    };
  }

  function applyLibraryState(definitions, revision, change) {
    library = { definitions: definitions && typeof definitions === 'object' ? definitions : {} };
    libraryRevision = Number.isInteger(revision) && revision >= 0 ? revision : 0;
    libraryReady = true;
    applyLibrary(library, change);
  }

  function prepareLibrary(record) {
    if (record === undefined || record === null) {
      applyLibraryState({}, 0);
      return { ok: true, empty: true };
    }
    if (!isObject(record) || !Number.isInteger(record.schemaVersion)) {
      return { ok: false, reason: 'LIBRARY_CORRUPT' };
    }
    if (!isSupportedLibrarySchemaVersion(record.schemaVersion)) {
      return { ok: false, reason: 'LIBRARY_INCOMPATIBLE' };
    }
    if (!Number.isInteger(record.revision) || record.revision < 0) {
      return { ok: false, reason: 'LIBRARY_CORRUPT' };
    }
    let checked;
    try {
      checked = validateLibraryRecord(record, libraryLimits);
    } catch (error) {
      return { ok: false, reason: 'LIBRARY_INVALID', detail: errorInfo(error).message };
    }
    if (!checked.ok) {
      return {
        ok: false,
        reason: 'LIBRARY_INVALID',
        detail: checked.reason + (checked.detail ? ':' + checked.detail : '')
      };
    }
    applyLibraryState(record.definitions, record.revision);
    return { ok: true };
  }

  function cloneValue(value) {
    if (typeof structuredClone === 'function') {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }

  function cancelViewTimer() {
    if (viewTimer !== null) {
      clearTimeoutFn(viewTimer);
      viewTimer = null;
    }
  }

  function cancelPending() {
    generation += 1;
    pending = null;
    cancelViewTimer();
  }

  function stopTimers() {
    if (heartbeatTimer !== null) {
      clearIntervalFn(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (pollTimer !== null) {
      clearIntervalFn(pollTimer);
      pollTimer = null;
    }
  }

  function startTimers() {
    stopTimers();
    if (disposed || blocked) {
      return;
    }
    if (owner) {
      heartbeatTimer = setIntervalFn(function () {
        void heartbeat();
      }, heartbeatMs);
    }
    pollTimer = setIntervalFn(function () {
      void checkOwner();
    }, pollMs);
  }

  function releaseLock() {
    if (lockRelease) {
      const release = lockRelease;
      lockRelease = null;
      try {
        release();
      } catch (error) {
        // Ignore release errors.
      }
    }
  }

  function setupChannel() {
    if (channel || !createChannel) {
      return;
    }
    try {
      channel = createChannel();
      channel.onmessage = function (event) {
        const data = event && event.data;
        if (data && (data.type === 'owner-changed' || data.type === 'session-updated')) {
          void checkOwner();
        }
      };
    } catch (error) {
      channel = null;
    }
  }

  function broadcast(type) {
    if (!channel) {
      return;
    }
    try {
      channel.postMessage({
        type,
        tabId,
        instanceId,
        at: now()
      });
    } catch (error) {
      // Notifications are best effort; IndexedDB remains the authority.
    }
  }

  function setNotice(key) {
    noticeKey = key || '';
    notice = noticeKey ? t(noticeKey) : '';
  }

  function setSaveError(entry) {
    saveErrorEntry = entry || null;
    if (!entry) {
      saveError = null;
    } else if (typeof entry === 'string') {
      saveError = entry;
    } else {
      saveError = t(entry.key, entry.params);
    }
  }

  function renderBlocker() {
    if (!ui || !blockerState) return;
    const { titleKey, messageKey, messageParams, rawMessage, clearAll } = blockerState;
    const message = messageKey ? t(messageKey, messageParams) : rawMessage;
    ui.showBlocker(t(titleKey), message, [
      {
        label: t('重试'),
        primary: true,
        onClick: reload
      },
      {
        label: clearAll ? t('放弃并清空全部数据') : t('放弃并清空'),
        onClick: function () { return abandonWorkspace(clearAll); }
      }
    ]);
  }

  function refreshLocale() {
    if (noticeKey) notice = t(noticeKey);
    if (saveErrorEntry && typeof saveErrorEntry !== 'string') {
      saveError = t(saveErrorEntry.key, saveErrorEntry.params);
    }
    if (blocked && blockerState) {
      renderBlocker();
    }
    updateBanner();
  }

  function updateBanner() {
    if (ui) {
      if (blocked) {
        ui.hideBanner();
      } else if (!ready) {
        ui.hideBanner();
      } else if (busy) {
        ui.showBanner(t('正在准备 Session…'), null, null);
      } else if (!owner) {
        const text = notice || (ownerRecord
          ? t('另一个页面正在编辑，本页面暂时不可编辑。')
          : t('当前没有编辑者。'));
        ui.showBanner(text, t('接管编辑'), takeover);
      } else if (saveError) {
        ui.showBanner(t('修改尚未持久化：{error}', { error: saveError }), t('重试保存'), retrySave);
      } else {
        ui.hideBanner();
      }
    }
    notifyStatusChange();
  }

  function enterBlocked(titleKey, messageSpec, discardMode) {
    const clearAll = discardMode === 'all';
    blocked = true;
    ready = true;
    busy = false;
    owner = false;
    ownerRecord = null;
    setNotice('');
    setSaveError(null);
    cancelPending();
    stopTimers();
    releaseLock();
    blockerState = typeof messageSpec === 'string'
      ? { titleKey, messageKey: messageSpec, messageParams: null, rawMessage: messageSpec, clearAll }
      : { titleKey, messageKey: messageSpec.key || '', messageParams: messageSpec.params || null, rawMessage: messageSpec.raw || '', clearAll };
    renderBlocker();
    ui.hideBanner();
    notifyStatusChange();
    broadcast('owner-changed');
    if (store) {
      try {
        releasePending = Promise.resolve(store.releaseOwnership({ tabId, instanceId }))
          .catch(function () {
            return { ok: false };
          });
      } catch (error) {
        releasePending = Promise.resolve({ ok: false });
      }
    }
  }

  // 阻塞错误下显式放弃本地数据：重新取得编辑权后删除记录并回到空白工作区。
  // 普通读取失败/abort/所有权冲突不会走到这里；只有用户点击确认才清空。
  async function abandonWorkspace(includeLibrary) {
    if (disposed || !store) {
      return { ok: false, reason: 'UNAVAILABLE' };
    }
    if (busy) {
      return { ok: false, reason: 'BUSY' };
    }
    const message = includeLibrary
      ? t('放弃并清空本地元件库与 Session？此操作无法撤销。')
      : t('放弃并清空本地 Session？此操作无法撤销。');
    const confirmed = await confirmAction(message, {
      title: t('放弃本地数据？'),
      confirmLabel: t('放弃并清空'),
      danger: true
    });
    if (!confirmed) {
      return { ok: false, reason: 'CANCELLED' };
    }
    busy = true;
    notifyStatusChange();

    // enterBlocked 的所有权释放可能是异步的；先等它结束，避免它删掉刚重新取得的所有权。
    const pendingRelease = releasePending;
    releasePending = null;
    if (pendingRelease) {
      try {
        await pendingRelease;
      } catch (error) {
        // Release is best effort; a failed release does not block a takeover.
      }
    }

    const lock = await acquireLock(locks, lockName, true);
    if (!lock.ok && lock.reason !== 'LOCK_ERROR') {
      busy = false;
      enterBlocked('无法取得编辑权', '清空失败：编辑锁仍被占用。请关闭其它编辑页面后重试。', includeLibrary ? 'all' : 'session');
      return { ok: false, reason: lock.reason || 'LOCK_FAILED' };
    }
    if (lock.ok && !lock.fallback) {
      lockRelease = lock.release;
    }

    const claimed = await store.claimOwnership({ tabId, instanceId, takeover: true });
    if (!claimed.ok) {
      releaseLock();
      busy = false;
      enterBlocked('无法取得编辑权', { key: '清空失败：{reason}', params: { reason: reasonText(claimed) } }, includeLibrary ? 'all' : 'session');
      return { ok: false, reason: claimed.reason || 'CLAIM_FAILED' };
    }
    owner = true;
    ownerRecord = claimed.owner;

    const cleared = includeLibrary
      ? await store.clearWorkspace({ tabId, instanceId, library: true, session: true })
      : await store.clearSession({ tabId, instanceId });
    if (!cleared.ok) {
      busy = false;
      enterBlocked('清空本地数据失败', { key: '原数据已保留：{reason}', params: { reason: reasonText(cleared) } }, includeLibrary ? 'all' : 'session');
      return { ok: false, reason: cleared.reason || 'CLEAR_FAILED' };
    }
    if (includeLibrary) {
      applyLibraryState({}, 0);
    }

    try {
      applyBlank('clear');
    } catch (error) {
      busy = false;
      enterBlocked('应用空白工作区失败', { raw: errorInfo(error).message }, includeLibrary ? 'all' : 'session');
      return { ok: false, blocked: true, reason: 'BLANK_FAILED' };
    }

    blocked = false;
    blockerState = null;
    ready = true;
    busy = false;
    setNotice('');
    setSaveError(null);
    if (!channel) {
      setupChannel();
    }
    startTimers();
    ui.hideBlocker();
    updateBanner();
    broadcast('owner-changed');
    broadcast('session-updated');
    return { ok: true, cleared: true, blank: true };
  }

  function applyBlank(reason = 'blank') {
    const blank = createBlankWorkspace();
    viewDirty = false;
    const view = normalizeView(blank.view);
    if (!view) {
      throw new Error('blank workspace has invalid view');
    }
    const snapshot = createSnapshot(blank.state, blank.evaluation);
    const checked = validateSnapshot(snapshot, { definitions: library });
    if (!checked.ok) {
      throw new Error('blank workspace snapshot is invalid: ' + checked.reason);
    }
    applyWorkspace({
      state: snapshot.state,
      evaluation: snapshot.evaluation,
      view
    }, { reason });
    lastRevision = 0;
    lastSavedRevision = null;
    lastSavedEvaluation = null;
    setNotice('');
    setSaveError(null);
  }

  async function applyRecord(record) {
    if (record === undefined || record === null) {
      applyBlank('blank');
      return { ok: true, blank: true };
    }
    if (!isObject(record) || !Object.prototype.hasOwnProperty.call(record, 'schemaVersion')) {
      enterBlocked('本地 Session 数据损坏', '记录缺少版本信息，原数据已保留。');
      return { ok: false, blocked: true, reason: 'CORRUPT' };
    }
    if (!Number.isInteger(record.schemaVersion)) {
      enterBlocked('本地 Session 数据损坏', '记录版本字段无效，原数据已保留。');
      return { ok: false, blocked: true, reason: 'CORRUPT' };
    }
    if (!isSupportedSessionSchemaVersion(record.schemaVersion)) {
      if (!owner) {
        setNotice('本地 Session 版本不兼容；接管编辑后可处理。');
        return { ok: false, blocked: false, reason: 'INCOMPATIBLE_READONLY' };
      }
      const confirmed = await confirmAction(t('本地 Session 版本不兼容。清空本地 Session 并重新开始？'), {
        title: t('Session 版本不兼容'),
        confirmLabel: t('清空并开始')
      });
      if (!confirmed) {
        enterBlocked('本地 Session 版本不兼容', '未清空本地数据。请重试，或使用“放弃并清空”重新开始。');
        return { ok: false, blocked: true, reason: 'INCOMPATIBLE_CANCELLED' };
      }
      const cleared = await store.clearSession({ tabId, instanceId });
      if (!cleared.ok) {
        enterBlocked('清空本地 Session 失败', { key: '原数据已保留：{reason}', params: { reason: reasonText(cleared) } });
        return { ok: false, blocked: true, reason: 'CLEAR_FAILED' };
      }
      applyBlank('clear');
      broadcast('session-updated');
      return { ok: true, cleared: true, blank: true };
    }
    if (!Number.isInteger(record.revision) || record.revision < 0) {
      enterBlocked('本地 Session 数据损坏', '记录写入版本无效，原数据已保留。');
      return { ok: false, blocked: true, reason: 'CORRUPT' };
    }
    const shouldHydrate = (record.staticTablesDehydrated === true ||
      record.internalEncoding === PACKED_INTERNAL_FORMAT) && isObject(record.evaluation);
    const recordForRestore = shouldHydrate
      ? Object.assign({}, record, {
        evaluation: rehydrateEvaluation(record.evaluation, library)
      })
      : record;
    const prepared = prepareSnapshotRestore(recordForRestore, { definitions: library });
    if (!prepared.ok) {
      enterBlocked('本地 Session 数据损坏', {
        key: '快照校验失败，原数据已保留：{detail}',
        params: { detail: prepared.reason + (prepared.detail ? ' / ' + prepared.detail : '') }
      });
      return { ok: false, blocked: true, reason: 'CORRUPT' };
    }
    const view = normalizeView(record.view);
    if (!view) {
      enterBlocked('本地 Session 数据损坏', '画布视图无效，原数据已保留。');
      return { ok: false, blocked: true, reason: 'CORRUPT' };
    }
    applyWorkspace({
      state: prepared.state,
      evaluation: prepared.evaluation,
      view
    }, { reason: 'restore' });
    viewDirty = false;
    lastRevision = record.revision;
    lastSavedRevision = record.revision;
    lastSavedEvaluation = getWorkspace()?.evaluation || null;
    setNotice('');
    setSaveError(null);
    return { ok: true, restored: true };
  }

  async function initialize() {
    if (started) {
      return { ok: !blocked, status: getStatus() };
    }
    started = true;
    const opened = await store.open();
    if (!opened.ok) {
      enterBlocked('无法读取本地 Session', { key: 'IndexedDB 不可用或打开失败：{reason}', params: { reason: reasonText(opened) } });
      return { ok: false, blocked: true };
    }

    const ownerRead = await store.readOwner();
    const previousOwner = ownerRead.ok ? ownerRead.value : null;
    const sameTab = previousOwner && previousOwner.tabId === tabId;
    const lock = await acquireLock(locks, lockName, Boolean(sameTab));
    if (lock.ok && !lock.fallback) {
      lockRelease = lock.release;
    }

    const lockUsable = lock.ok || lock.reason === 'LOCK_ERROR';
    if (lockUsable) {
      const claimed = await store.claimOwnership({
        tabId,
        instanceId,
        takeover: Boolean((lock.ok && !lock.fallback) || (lock.reason === 'LOCK_ERROR' && sameTab))
      });
      if (!claimed.ok) {
        releaseLock();
        if (claimed.reason === 'OWNED') {
          owner = false;
          ownerRecord = claimed.owner || null;
        } else {
          enterBlocked('无法取得编辑权', { key: 'IndexedDB 写入失败：{reason}', params: { reason: reasonText(claimed) } });
          return { ok: false, blocked: true };
        }
      } else {
        owner = true;
        ownerRecord = claimed.owner;
      }
    } else {
      owner = false;
      ownerRecord = previousOwner || null;
    }

    const loaded = await store.readWorkspaceBundle();
    if (!loaded.ok) {
      enterBlocked('无法读取本地数据', { key: '读取失败，原数据已保留：{reason}', params: { reason: reasonText(loaded) } });
      return { ok: false, blocked: true };
    }

    const preparedLibrary = prepareLibrary(loaded.library);
    if (!preparedLibrary.ok) {
      if (!owner) {
        setNotice('本地元件库不可用；接管编辑后可处理。');
        ready = true;
        setupChannel();
        startTimers();
        updateBanner();
        return { ok: false, blocked: false, reason: preparedLibrary.reason };
      }
      const message = preparedLibrary.reason === 'LIBRARY_INCOMPATIBLE'
        ? '本地元件库版本不兼容，原数据已保留。'
        : {
          key: '本地元件库损坏或校验失败，原数据已保留：{detail}',
          params: { detail: preparedLibrary.detail || preparedLibrary.reason }
        };
      enterBlocked('本地元件库不可用', message, 'all');
      return { ok: false, blocked: true, reason: preparedLibrary.reason };
    }

    const applied = await applyRecord(loaded.session);
    if (blocked) {
      return { ok: false, blocked: true, reason: 'BLOCKED' };
    }
    ready = true;
    setupChannel();
    startTimers();
    updateBanner();
    if (owner) {
      broadcast('owner-changed');
    }
    return {
      ok: applied.ok,
      restored: Boolean(applied.restored),
      blank: Boolean(applied.blank),
      owner,
      status: getStatus()
    };
  }

  function loseOwnership(messageKey) {
    owner = false;
    ownerRecord = null;
    busy = false;
    setSaveError(null);
    setNotice(messageKey || '编辑权已被其他页面接管。');
    cancelPending();
    stopTimers();
    releaseLock();
    startTimers();
    updateBanner();
  }

  async function checkOwner() {
    if (disposed || blocked) {
      return;
    }
    const result = await store.readOwner();
    if (!result.ok) {
      return;
    }
    const current = result.value;
    const active = current && Number.isInteger(current.expiresAt) && current.expiresAt > now();
    if (owner) {
      if (!current || current.tabId !== tabId || current.instanceId !== instanceId) {
        loseOwnership('编辑权已被其他页面接管。');
      } else {
        ownerRecord = current;
      }
      return;
    }
    ownerRecord = active ? current : null;
    updateBanner();
  }

  async function heartbeat() {
    if (disposed || blocked || !owner) {
      return;
    }
    const result = await store.renewOwnership({ tabId, instanceId });
    if (!result.ok) {
      if (result.reason === 'NOT_OWNER') {
        loseOwnership('编辑权已被其他页面接管。');
      }
    }
  }

  async function takeover() {
    if (disposed || blocked) {
      return { ok: false, reason: 'BLOCKED' };
    }
    if (owner || busy) {
      return { ok: owner, reason: owner ? 'ALREADY_OWNER' : 'BUSY' };
    }
    busy = true;
    setNotice('');
    updateBanner();
    cancelPending();
    if (writing) {
      try {
        await writing;
      } catch (error) {
        // The write queue handles its own errors.
      }
    }
    const lock = await acquireLock(locks, lockName, true);
    if (!lock.ok && lock.reason !== 'LOCK_ERROR') {
      busy = false;
      setNotice('接管失败：编辑锁仍被占用。');
      updateBanner();
      return { ok: false, reason: lock.reason || 'LOCK_FAILED' };
    }
    if (lock.ok && !lock.fallback) {
      lockRelease = lock.release;
    }
    const claimed = await store.claimOwnership({ tabId, instanceId, takeover: true });
    if (!claimed.ok) {
      releaseLock();
      busy = false;
      setNotice('接管失败。');
      updateBanner();
      return { ok: false, reason: claimed.reason || 'CLAIM_FAILED' };
    }
    owner = true;
    ownerRecord = claimed.owner;
    broadcast('owner-changed');
    const loaded = await store.readWorkspaceBundle();
    if (!loaded.ok) {
      enterBlocked('无法读取最新数据', { key: '读取失败，原数据已保留：{reason}', params: { reason: reasonText(loaded) } });
      return { ok: false, blocked: true };
    }
    const preparedLibrary = prepareLibrary(loaded.library);
    if (!preparedLibrary.ok) {
      enterBlocked('本地元件库不可用', {
        key: '接管后校验失败，原数据已保留：{detail}',
        params: { detail: preparedLibrary.detail || preparedLibrary.reason }
      }, 'all');
      return { ok: false, blocked: true, reason: preparedLibrary.reason };
    }
    const applied = await applyRecord(loaded.session);
    if (blocked) {
      return { ok: false, blocked: true };
    }
    busy = false;
    ready = true;
    startTimers();
    updateBanner();
    return { ok: true, restored: Boolean(applied.restored), blank: Boolean(applied.blank) };
  }

  function computeChangedInternalIds(prevEval, nextEval) {
    const nextInternal = nextEval && typeof nextEval.internal === 'object' && nextEval.internal
      ? nextEval.internal
      : null;
    if (!nextInternal) return null;
    const prevInternal = prevEval && typeof prevEval.internal === 'object' && prevEval.internal
      ? prevEval.internal
      : null;
    const changed = new Set();
    for (const id of Object.keys(nextInternal)) {
      const nextEntry = nextInternal[id];
      const prevEntry = prevInternal ? prevInternal[id] : undefined;
      if (nextEntry === prevEntry) continue;
      if (!prevEntry || !nextEntry ||
          isPackedInternalEntry(nextEntry) ||
          isPackedInternalEntry(prevEntry) ||
          nextEntry.evaluation !== prevEntry.evaluation ||
          nextEntry.definitionId !== prevEntry.definitionId ||
          nextEntry.controlState !== prevEntry.controlState) {
        changed.add(id);
      }
    }
    return changed;
  }

  function scheduleViewSave() {
    if (!canEdit()) {
      return;
    }
    const workspace = getWorkspace();
    const view = normalizeView(workspace.view);
    if (!view) {
      setSaveError({ key: '画布视图无效' });
      updateBanner();
      return;
    }
    const copiedView = copyView(view);
    if (pending && pending.generation === generation && !pending.viewOnly) {
      pending.view = copiedView;
      viewDirty = false;
      void drain();
      return;
    }
    if (lastRevision === 0 || saveError || typeof store.saveView !== 'function') {
      scheduleSave();
      return;
    }
    pending = {
      generation,
      viewOnly: true,
      view: copiedView
    };
    viewDirty = false;
    void drain();
  }

  function scheduleSave() {
    if (!canEdit()) {
      return;
    }
    const workspace = getWorkspace();
    const snapshot = captureSaveSnapshot(workspace.state, workspace.evaluation);
    const checked = validateSaveSnapshot(snapshot, { definitions: library });
    if (!checked.ok) {
      setSaveError({ key: '快照校验失败：{reason}', params: { reason: checked.reason } });
      updateBanner();
      return;
    }
    const view = normalizeView(workspace.view);
    if (!view) {
      setSaveError({ key: '画布视图无效' });
      updateBanner();
      return;
    }
    pending = {
      generation,
      viewOnly: false,
      state: snapshot.state,
      evaluation: snapshot.evaluation,
      view: copyView(view)
    };
    viewDirty = false;
    void drain();
  }

  function drain() {
    if (writing) {
      return writing;
    }
    writing = (async function () {
      while (pending && pending.generation === generation && !disposed) {
        const item = pending;
        pending = null;
        const expectedRevision = lastRevision;
        let result;
        if (item.viewOnly && typeof store.saveView === 'function') {
          result = await store.saveView({
            tabId,
            instanceId,
            expectedRevision,
            view: item.view
          });
          if (!result.ok && result.reason === 'NO_SPLIT_SESSION') {
            if (item.generation === generation && canEdit()) {
              scheduleSave();
            }
            continue;
          }
        } else {
          const canDiff = lastSavedRevision === expectedRevision && lastSavedEvaluation !== null;
          const evaluationUnchanged = canDiff && item.evaluation === lastSavedEvaluation;
          const changedInternalIds = canDiff && !evaluationUnchanged
            ? computeChangedInternalIds(lastSavedEvaluation, item.evaluation)
            : undefined;
          const payload = {
            tabId,
            instanceId,
            expectedRevision,
            state: item.state,
            evaluation: item.evaluation,
            view: item.view,
            encodeInternalEntry: entry => packInternalEntry(entry, library)
          };
          if (evaluationUnchanged) payload.evaluationUnchanged = true;
          if (changedInternalIds) payload.changedInternalIds = changedInternalIds;
          result = await store.saveSession(payload);
        }
        if (result.ok) {
          lastRevision = result.revision;
          if (item.viewOnly) {
            if (lastSavedRevision === expectedRevision) {
              lastSavedRevision = result.revision;
            }
          } else {
            lastSavedRevision = result.revision;
            lastSavedEvaluation = item.evaluation;
          }
          if (item.generation === generation) {
            setSaveError(null);
            if (owner) {
              updateBanner();
            }
          }
          broadcast('session-updated');
          continue;
        }
        if (result.reason === 'NOT_OWNER') {
          lastSavedRevision = null;
          lastSavedEvaluation = null;
          loseOwnership('编辑权已被其他页面接管，修改未保存。');
          break;
        }
        if (item.generation === generation) {
          setSaveError(reasonText(result));
          pending = item;
          updateBanner();
        }
        break;
      }
    })().finally(function () {
      writing = null;
      if (pending && pending.generation === generation && !saveError && !disposed) {
        void drain();
      }
    });
    return writing;
  }

  async function flush() {
    cancelViewTimer();
    if (canEdit() && viewDirty) {
      scheduleViewSave();
    }
    if (writing) {
      try {
        await writing;
      } catch (error) {
        // Errors are represented by saveError.
      }
    }
    if (!writing && pending && !saveError && canEdit()) {
      await drain();
    }
    return {
      ok: Boolean(owner) && !saveError,
      revision: lastRevision,
      saveError,
      reason: owner ? undefined : 'NOT_OWNER'
    };
  }

  async function retrySave() {
    if (!canEdit()) {
      updateBanner();
      return { ok: false, reason: 'READ_ONLY' };
    }
    if (!pending) {
      scheduleSave();
    }
    if (!pending && !writing) {
      return { ok: !saveError, revision: lastRevision, saveError };
    }
    await drain();
    return { ok: !saveError, revision: lastRevision, saveError };
  }

  async function requestNew() {
    if (!canEdit()) {
      updateBanner();
      return { ok: false, reason: 'READ_ONLY' };
    }
    if (busy) {
      return { ok: false, reason: 'BUSY' };
    }
    const confirmationOptions = {
      title: t('新建工作现场？'),
      confirmLabel: t('新建')
    };
    const message = t('新建会清空当前工作现场，且无法撤销。继续？');
    const confirmation = typeof options.confirmNew === 'function'
      ? await options.confirmNew(message, confirmationOptions)
      : await confirmAction(message, confirmationOptions) ? { clearDefinitions: false } : null;
    if (!confirmation) {
      return { ok: false, reason: 'CANCELLED' };
    }
    if (!canEdit()) return { ok: false, reason: 'READ_ONLY' };
    const clearDefinitions = confirmation.clearDefinitions === true;
    busy = true;
    setNotice('');
    updateBanner();
    cancelPending();
    if (writing) {
      try {
        await writing;
      } catch (error) {
        // The write queue handles its own errors.
      }
    }
    if (!owner || blocked || disposed) {
      busy = false;
      updateBanner();
      return { ok: false, reason: 'READ_ONLY' };
    }
    let workspace;
    try {
      workspace = createBlankWorkspace();
    } catch (error) {
      busy = false;
      setSaveError(errorInfo(error).message);
      updateBanner();
      return { ok: false, reason: 'BLANK_FAILED' };
    }
    const snapshot = createSnapshot(workspace.state, workspace.evaluation);
    const checked = validateSnapshot(snapshot, { definitions: clearDefinitions ? emptyLibrary() : library });
    const view = normalizeView(workspace.view);
    if (!checked.ok || !view) {
      busy = false;
      setSaveError({ key: checked.ok ? '空白工作区视图无效' : '空白工作区快照无效' });
      updateBanner();
      return { ok: false, reason: 'INVALID_BLANK' };
    }
    const saved = await store.saveSession({
      tabId,
      instanceId,
      expectedRevision: lastRevision,
      ...(clearDefinitions ? { clearDefinitions: true, expectedLibraryRevision: libraryRevision } : {}),
      state: snapshot.state,
      evaluation: snapshot.evaluation,
      view: copyView(view)
    });
    if (!saved.ok) {
      busy = false;
      if (saved.reason === 'NOT_OWNER') {
        loseOwnership('编辑权已被其他页面接管，新建未保存。');
      } else {
        setSaveError(reasonText(saved));
        updateBanner();
      }
      return { ok: false, reason: saved.reason || 'SAVE_FAILED' };
    }
    lastRevision = saved.revision;
    try {
      if (clearDefinitions) applyLibraryState(saved.library.definitions, saved.libraryRevision, { mutationKind: 'clear' });
      applyWorkspace({
        state: snapshot.state,
        evaluation: snapshot.evaluation,
        view
      }, { reason: 'new' });
      lastSavedRevision = saved.revision;
      lastSavedEvaluation = getWorkspace()?.evaluation || null;
      viewDirty = false;
    } catch (error) {
      enterBlocked('应用新工作区失败', { raw: errorInfo(error).message });
      return { ok: false, blocked: true };
    }
    setSaveError(null);
    busy = false;
    updateBanner();
    broadcast('session-updated');
    return { ok: true, revision: saved.revision };
  }

  async function mutateLibraryOperation(kind, payload) {
    if (disposed || blocked) {
      return { ok: false, reason: 'BLOCKED' };
    }
    if (!canEdit()) {
      return { ok: false, reason: 'READ_ONLY' };
    }
    const flushed = await flush();
    if (!flushed.ok) {
      return {
        ok: false,
        reason: flushed.reason || 'SESSION_FLUSH_FAILED',
        detail: flushed.saveError
      };
    }
    if (disposed || blocked || !canEdit()) {
      return { ok: false, reason: 'READ_ONLY' };
    }

    let candidate = null;
    let precheck;
    try {
      if (kind === 'create' || kind === 'update' || kind === 'update-metadata') {
        candidate = cloneValue(payload);
      }
      precheck = precheckLibraryMutation(kind, kind === 'delete' ? payload : candidate,
        library, function () { return getWorkspace().state; }, libraryLimits);
    } catch (error) {
      return { ok: false, reason: 'INVALID_DEFINITION', detail: errorInfo(error).message };
    }
    if (!precheck.ok) return precheck;

    busy = true;
    updateBanner();
    try {
      const result = await store.mutateLibrary({
        tabId,
        instanceId,
        expectedRevision: libraryRevision,
        mutate: function (record) {
          return applyLibraryMutation(kind, kind === 'delete' ? payload : candidate,
            record.library, record.session && record.session.state);
        }
      });
      if (!result.ok) {
        if (result.reason === 'NOT_OWNER') {
          loseOwnership('编辑权已被其他页面接管，元件库修改未保存。');
        }
        return {
          ok: false,
          reason: result.reason,
          detail: result.detail,
          references: result.references,
          error: result.error
        };
      }
      applyLibraryState(result.library.definitions, result.revision, { mutationKind: kind });
      return {
        ok: true,
        revision: result.revision,
        definition: kind === 'delete'
          ? null
          : kind === 'update-metadata'
            ? library.definitions[candidate.id] || null
            : candidate,
        library
      };
    } finally {
      busy = false;
      updateBanner();
    }
  }

  function createDefinition(candidate) {
    return mutateLibraryOperation('create', candidate);
  }

  function updateDefinition(candidate) {
    return mutateLibraryOperation('update', candidate);
  }

  function updateDefinitionMetadata(definitionId, metadata) {
    const current = library.definitions[definitionId];
    if (!current) return { ok: false, reason: 'NOT_FOUND' };
    const payload = { id: definitionId };
    for (const key of ['name', 'icon', 'iconBadge', 'operationPanel', 'description', 'netColors']) {
      if (metadata && Object.hasOwn(metadata, key)) payload[key] = metadata[key];
    }
    return mutateLibraryOperation('update-metadata', payload);
  }

  function deleteDefinition(id) {
    return mutateLibraryOperation('delete', id);
  }

  function planCurrentImport(bundle, selection) {
    const workspace = getWorkspace({ fullEvaluation: true });
    return planImport({
      bundle,
      selection,
      library,
      state: workspace.state,
      evaluation: workspace.evaluation,
      view: workspace.view,
      limits: libraryLimits
    });
  }

  function previewImport(bundle, selection) {
    if (disposed || blocked) {
      return { ok: false, reason: 'BLOCKED' };
    }
    if (!ready) {
      return { ok: false, reason: 'NOT_READY' };
    }
    return planCurrentImport(bundle, selection);
  }

  async function importBundle(bundle, selection, { tabLabel } = {}) {
    if (disposed || blocked) {
      return { ok: false, reason: 'BLOCKED' };
    }
    if (!canEdit()) {
      return { ok: false, reason: 'READ_ONLY' };
    }
    const flushed = await flush();
    if (!flushed.ok) {
      return {
        ok: false,
        reason: flushed.reason || 'SESSION_FLUSH_FAILED',
        detail: flushed.saveError
      };
    }
    if (disposed || blocked || !canEdit()) {
      return { ok: false, reason: 'READ_ONLY' };
    }

    const planned = planCurrentImport(bundle, selection);
    if (!planned.ok) {
      return planned;
    }
    const plan = planned.plan;
    if (plan.noop) {
      return {
        ok: true,
        noop: true,
        addedDefinitionIds: [],
        skippedDefinitions: plan.skippedDefinitions,
        identicalDefinitionIds: plan.identicalDefinitionIds,
        drawing: null,
        drawingEmpty: plan.drawingEmpty,
        focusBounds: null,
        libraryRevision,
        sessionRevision: lastRevision
      };
    }

    busy = true;
    updateBanner();
    try {
      const targetDefinitions = plan.definitions ? { definitions: plan.definitions } : library;
      const result = await store.importWorkspace({
        tabId,
        instanceId,
        expectedSessionRevision: lastRevision,
        expectedLibraryRevision: libraryRevision,
        libraryDefinitions: plan.definitions,
        sessionState: plan.drawing ? plan.drawing.state : null,
        sessionEvaluation: plan.drawing ? plan.drawing.evaluation : null,
        sessionView: plan.drawing ? plan.drawing.view : null,
        encodeInternalEntry: plan.drawing ? (entry => packInternalEntry(entry, targetDefinitions)) : undefined
      });
      if (!result.ok) {
        if (result.reason === 'NOT_OWNER') {
          loseOwnership('编辑权已被其他页面接管，导入未保存。');
        }
        return {
          ok: false,
          reason: result.reason,
          detail: result.detail,
          error: result.error
        };
      }
      if (result.library) {
        applyLibraryState(result.library.definitions, result.library.revision, {
          importedDefinitionIds: plan.addedDefinitionIds,
          importTabLabel: tabLabel
        });
      }
      if (result.session) {
        lastRevision = result.session.revision;
        applyWorkspace({
          state: result.session.state,
          evaluation: result.session.evaluation,
          view: result.session.view
        }, { preserveClockRuntime: true, reason: 'import' });
        lastSavedRevision = result.session.revision;
        lastSavedEvaluation = getWorkspace()?.evaluation || null;
        viewDirty = false;
      }
      setSaveError(null);
      broadcast('session-updated');
      return {
        ok: true,
        addedDefinitionIds: plan.addedDefinitionIds,
        skippedDefinitions: plan.skippedDefinitions,
        identicalDefinitionIds: plan.identicalDefinitionIds,
        drawing: plan.drawing ? { bounds: plan.drawing.bounds, anchor: plan.drawing.anchor } : null,
        drawingEmpty: plan.drawingEmpty,
        focusBounds: plan.focusBounds,
        noop: false,
        libraryRevision: result.libraryRevision,
        sessionRevision: result.sessionRevision
      };
    } finally {
      busy = false;
      updateBanner();
    }
  }

  function getLibrary() {
    return library;
  }

  function getLibraryRevision() {
    return libraryRevision;
  }

  function notifyCommit() {
    if (!canEdit()) {
      return;
    }
    cancelViewTimer();
    scheduleSave();
  }

  function notifyView() {
    if (!canEdit()) {
      return;
    }
    viewDirty = true;
    cancelViewTimer();
    viewTimer = setTimeoutFn(function () {
      viewTimer = null;
      if (canEdit()) {
        scheduleViewSave();
      }
    }, viewDebounceMs);
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    options.onDispose?.();
    cancelPending();
    stopTimers();
    releaseLock();
    if (channel) {
      try {
        channel.close();
      } catch (error) {
        // Ignore.
      }
      channel = null;
    }
    if (owner) {
      void store.releaseOwnership({ tabId, instanceId });
      owner = false;
    }
  }

  function pagehide(event) {
    if (disposed) {
      return;
    }
    if (event && event.persisted) {
      stopTimers();
      void flush();
      return;
    }
    const finalize = function () {
      dispose();
    };
    if (owner && (pending || writing || viewTimer !== null || viewDirty)) {
      void flush().finally(finalize);
    } else {
      finalize();
    }
  }

  function resume() {
    if (disposed || blocked) {
      return;
    }
    startTimers();
    void checkOwner();
    updateBanner();
  }

  return {
    initialize,
    canEdit,
    isOwner: function () { return owner; },
    getStatus,
    notifyCommit,
    notifyView,
    requestNew,
    createDefinition,
    updateDefinition,
    updateDefinitionMetadata,
    deleteDefinition,
    previewImport,
    importBundle,
    getLibrary,
    getLibraryRevision,
    takeover,
    flush,
    retrySave,
    refreshLocale,
    pagehide,
    resume,
    dispose
  };
}
