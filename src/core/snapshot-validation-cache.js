// Opt-in cache for editor-owned, deeply sealed evaluation subtrees. It never
// caches root state or failures, and mutable/non-JSON contexts take the full path.
import { isSealedEvaluation } from './readonly-evaluation.js';

const records = new WeakMap();
const INVALID = Symbol('not a plain JSON tree');

function plain(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Do not let JSON.stringify erase holes, undefined, nonfinite numbers or special
// properties into a key that could also describe valid input. Preserve array order.
function encode(value, ancestors = new Set(), omitInitialEvaluation = false) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? JSON.stringify(value) : INVALID;
  if (!Array.isArray(value) && !plain(value)) return INVALID;
  if (Array.isArray(value) && Object.getPrototypeOf(value) !== Array.prototype) return INVALID;
  if (ancestors.has(value)) return INVALID;
  ancestors.add(value);
  const array = Array.isArray(value);
  const keys = Reflect.ownKeys(value);
  if (array && (keys.length !== value.length + 1 || keys.some(key => key !== 'length' &&
      (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)))) return INVALID;
  const entries = [];
  for (const key of keys) {
    if (array && key === 'length') continue;
    if (omitInitialEvaluation && key === 'initialEvaluation') continue;
    if (typeof key !== 'string') return INVALID;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return INVALID;
    const content = encode(descriptor.value, ancestors);
    if (content === INVALID) return INVALID;
    entries.push(array ? content : JSON.stringify(key) + ':' + content);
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
    if (typeof key !== 'string') return INVALID;
    const item = Object.getOwnPropertyDescriptor(definitions, key);
    if (!item.enumerable || !Object.hasOwn(item, 'value') || !plain(item.value)) return INVALID;
    const content = encode(item.value, new Set(), true);
    if (content === INVALID) return INVALID;
    entries.push(JSON.stringify(key) + ':' + content);
  }
  return '{' + entries.join(',') + '}';
}

export function createSnapshotValidationCache() {
  const record = { fingerprint: null, evaluations: new WeakMap() };
  const cache = {
    clear() {
      record.fingerprint = null;
      record.evaluations = new WeakMap();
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
    fingerprint = rootState !== undefined && encode(rootState) === INVALID
      ? INVALID : definitionsFingerprint(definitions);
  }
  catch { fingerprint = INVALID; }
  if (fingerprint === INVALID) {
    cache.clear();
    return null;
  }
  if (record.fingerprint !== fingerprint) {
    record.fingerprint = fingerprint;
    record.evaluations = new WeakMap();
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
    }
  };
}
