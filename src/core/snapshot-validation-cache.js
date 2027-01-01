// Opt-in cache for editor-owned, deeply sealed evaluation subtrees. It never
// caches root state or failures, and mutable/non-JSON contexts take the full path.
import { isInternalReadonlyKey, isSealedEvaluation } from './readonly-evaluation.js';

const records = new WeakMap();
const sealedDefinitionFingerprints = new WeakMap();
const INVALID = Symbol('not a plain JSON tree');

function plain(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Fast structural guard equivalent to encode(value) !== INVALID without string allocation.
function isPlainJsonTree(value, ancestors = new Set()) {
  if (value === null) return true;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return true;
  if (type === 'number') return Number.isFinite(value) && !Object.is(value, -0);
  const array = Array.isArray(value);
  if (!array && !plain(value)) return false;
  if (array && Object.getPrototypeOf(value) !== Array.prototype) return false;
  if (ancestors.has(value)) return false;
  ancestors.add(value);
  const keys = Reflect.ownKeys(value);
  if (array) {
    const len = value.length;
    const hasInternalTag = keys.length === len + 2 && isInternalReadonlyKey(keys[len + 1]);
    if ((keys.length !== len + 1 && !hasInternalTag) || keys[len] !== 'length') {
      ancestors.delete(value);
      return false;
    }
    for (let i = 0; i < len; i += 1) {
      const key = keys[i];
      if (key !== String(i)) {
        ancestors.delete(value);
        return false;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value') ||
          !isPlainJsonTree(descriptor.value, ancestors)) {
        ancestors.delete(value);
        return false;
      }
    }
  } else {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (isInternalReadonlyKey(key)) continue;
      if (typeof key !== 'string') {
        ancestors.delete(value);
        return false;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value') ||
          !isPlainJsonTree(descriptor.value, ancestors)) {
        ancestors.delete(value);
        return false;
      }
    }
  }
  ancestors.delete(value);
  return true;
}

// Do not let JSON.stringify erase holes, undefined, nonfinite numbers or special
// properties into a key that could also describe valid input. Preserve array order.
function encode(value, ancestors = new Set(), omitInitialEvaluation = false) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return JSON.stringify(value);
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? '' + value : INVALID;
  const array = Array.isArray(value);
  if (!array && !plain(value)) return INVALID;
  if (array && Object.getPrototypeOf(value) !== Array.prototype) return INVALID;
  if (ancestors.has(value)) return INVALID;
  ancestors.add(value);
  const keys = Reflect.ownKeys(value);
  const entries = [];
  if (array) {
    const len = value.length;
    const hasInternalTag = keys.length === len + 2 && isInternalReadonlyKey(keys[len + 1]);
    if ((keys.length !== len + 1 && !hasInternalTag) || keys[len] !== 'length') {
      ancestors.delete(value);
      return INVALID;
    }
    for (let i = 0; i < len; i += 1) {
      const key = keys[i];
      if (key !== String(i)) {
        ancestors.delete(value);
        return INVALID;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        ancestors.delete(value);
        return INVALID;
      }
      const content = encode(descriptor.value, ancestors);
      if (content === INVALID) {
        ancestors.delete(value);
        return INVALID;
      }
      entries.push(content);
    }
  } else {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (isInternalReadonlyKey(key)) continue;
      if (omitInitialEvaluation && key === 'initialEvaluation') continue;
      if (typeof key !== 'string') {
        ancestors.delete(value);
        return INVALID;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        ancestors.delete(value);
        return INVALID;
      }
      const content = encode(descriptor.value, ancestors);
      if (content === INVALID) {
        ancestors.delete(value);
        return INVALID;
      }
      entries.push(JSON.stringify(key) + ':' + content);
    }
  }
  ancestors.delete(value);
  return (array ? '[' : '{') + entries.join(',') + (array ? ']' : '}');
}

function definitionsFingerprint(source) {
  if (source === undefined || source === null) return '{}';
  if (!plain(source)) return INVALID;
  const descriptor = Object.getOwnPropertyDescriptor(source, 'definitions');
  if (descriptor && !Object.hasOwn(descriptor, 'value')) return INVALID;
  const definitions = descriptor?.value || source;
  if (!plain(definitions)) return INVALID;
  const entries = [];
  for (const key of Reflect.ownKeys(definitions)) {
    if (isInternalReadonlyKey(key)) continue;
    if (typeof key !== 'string') return INVALID;
    const item = Object.getOwnPropertyDescriptor(definitions, key);
    if (!item.enumerable || !Object.hasOwn(item, 'value') || !plain(item.value)) return INVALID;
    let content;
    if (isSealedEvaluation(item.value)) {
      if (sealedDefinitionFingerprints.has(item.value)) {
        content = sealedDefinitionFingerprints.get(item.value);
      } else {
        content = encode(item.value, new Set(), true);
        sealedDefinitionFingerprints.set(item.value, content);
      }
    } else {
      content = encode(item.value, new Set(), true);
    }
    if (content === INVALID) return INVALID;
    entries.push(JSON.stringify(key) + ':' + content);
  }
  return '{' + entries.join(',') + '}';
}

function visitRootTopology(state, includeBarePins, visit) {
  if (!visit(Boolean(includeBarePins))) return false;
  const compIds = Object.keys(state.components);
  if (!visit(compIds.length)) return false;
  for (let i = 0; i < compIds.length; i += 1) {
    const id = compIds[i];
    const c = state.components[id];
    if (!visit(id) || !visit(c.id) || !visit(c.type) ||
        !visit(c.cx) || !visit(c.cy) || !visit(c.rotation)) return false;
    if (c.type === 'CUSTOM' && !visit(c.definitionId)) return false;
  }
  const wireIds = Object.keys(state.wires);
  if (!visit(wireIds.length)) return false;
  for (let i = 0; i < wireIds.length; i += 1) {
    const id = wireIds[i];
    const w = state.wires[id];
    if (!visit(id) || !visit(w.id) || !visit(w.width) || !visit(w.laneSide)) return false;
    const ends = [w.endA, w.endB];
    for (let e = 0; e < 2; e += 1) {
      const end = ends[e];
      if (end === null || end === undefined) {
        if (!visit(end)) return false;
      } else {
        if (!visit(end.kind) || !visit(end.componentId) ||
            !visit(end.pinId) || !visit(end.wireId)) return false;
        if (end.point && typeof end.point === 'object') {
          if (!visit(true) || !visit(end.point.x) || !visit(end.point.y)) return false;
        } else {
          if (!visit(false) || !visit(end.point)) return false;
        }
      }
    }
    if (!visit(w.points.length)) return false;
    for (let j = 0; j < w.points.length; j += 1) {
      if (!visit(w.points[j].x) || !visit(w.points[j].y)) return false;
    }
    if (w.twists === undefined) {
      if (!visit(-1)) return false;
    } else if (!Array.isArray(w.twists)) {
      return false;
    } else {
      if (!visit(w.twists.length)) return false;
      for (let j = 0; j < w.twists.length; j += 1) {
        const t = w.twists[j];
        if (!t || typeof t !== 'object') return false;
        if (!visit(t.x) || !visit(t.y)) return false;
      }
    }
  }
  return true;
}

function captureRootTopology(state, includeBarePins) {
  const tokens = [];
  const ok = visitRootTopology(state, includeBarePins, value => {
    tokens.push(value);
    return true;
  });
  return ok ? tokens : null;
}

function matchesRootTopology(state, includeBarePins, tokens) {
  let index = 0;
  const ok = visitRootTopology(state, includeBarePins, value =>
    index < tokens.length && Object.is(tokens[index++], value));
  return ok && index === tokens.length;
}

function resetRecord(record, fingerprint) {
  record.fingerprint = fingerprint;
  record.evaluations = new WeakMap();
  record.states = new WeakMap();
  record.rootTopologies = [];
  record.packedMeta = new Map();
}

export function createSnapshotValidationCache() {
  const record = {
    fingerprint: null,
    evaluations: new WeakMap(),
    states: new WeakMap(),
    rootTopologies: [],
    packedMeta: new Map()
  };
  const cache = {
    clear() {
      resetRecord(record, null);
    }
  };
  records.set(cache, record);
  return cache;
}

// Internal validation adapter; foreign handles cannot supply trusted successes.
export function prepareSnapshotValidationCache(cache, definitions, rootState) {
  const record = records.get(cache);
  if (!record) return null;
  let fingerprint;
  try {
    // Mutable root state is fully checked later. Accessors/special objects must
    // not change the definition context after its fingerprint was captured.
    fingerprint = rootState !== undefined && !isPlainJsonTree(rootState)
      ? INVALID : definitionsFingerprint(definitions);
  }
  catch { fingerprint = INVALID; }
  if (fingerprint === INVALID) {
    cache.clear();
    return null;
  }
  if (record.fingerprint !== fingerprint) {
    resetRecord(record, fingerprint);
  }
  return {
    key(evaluation, options) {
      if (!isSealedEvaluation(evaluation)) return null;
      try {
        const external = encode(options?.externalInputs || []);
        const controls = options?.controlState === undefined ? 'absent' : encode(options.controlState);
        if (external === INVALID || controls === INVALID) return null;
        return JSON.stringify([Boolean(options?.includeBarePins), external, controls]);
      } catch { return null; }
    },
    has(evaluation, circuit, key) {
      return key !== null && Boolean(record.evaluations.get(evaluation)?.some(entry =>
        entry.circuit === circuit && entry.key === key));
    },
    remember(evaluation, circuit, key) {
      if (key === null) return;
      let entries = record.evaluations.get(evaluation);
      if (!entries) record.evaluations.set(evaluation, entries = []);
      if (entries.some(entry => entry.circuit === circuit && entry.key === key)) return;
      entries.push({ circuit, key });
      if (entries.length > 4) entries.shift();
    },
    getState(circuit, includeBarePins) {
      if (!circuit || typeof circuit !== 'object') return undefined;
      return record.states.get(circuit)?.get(Boolean(includeBarePins));
    },
    rememberState(circuit, includeBarePins, stateResult) {
      if (!circuit || typeof circuit !== 'object' || !stateResult || stateResult.ok !== true) return;
      let modes = record.states.get(circuit);
      if (!modes) record.states.set(circuit, modes = new Map());
      modes.set(Boolean(includeBarePins), stateResult);
    },
    getRootTopology(state, includeBarePins) {
      for (let i = 0; i < record.rootTopologies.length; i += 1) {
        const entry = record.rootTopologies[i];
        if (matchesRootTopology(state, includeBarePins, entry.tokens)) {
          return entry.built;
        }
      }
      return null;
    },
    rememberRootTopology(state, includeBarePins, built) {
      if (!built) return;
      const tokens = captureRootTopology(state, includeBarePins);
      if (!tokens) return;
      for (let i = 0; i < record.rootTopologies.length; i += 1) {
        const existing = record.rootTopologies[i].tokens;
        if (existing.length === tokens.length && existing.every((v, idx) => Object.is(v, tokens[idx]))) {
          record.rootTopologies[i].built = built;
          return;
        }
      }
      record.rootTopologies.push({ tokens, built });
      if (record.rootTopologies.length > 2) record.rootTopologies.shift();
    },
    getPackedMetaMap() {
      return record.packedMeta;
    }
  };
}
