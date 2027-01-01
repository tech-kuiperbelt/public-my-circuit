// L3 IndexedDB 嵌套 CUSTOM 运行态持久化编解码器（统一收口脱水、注水与 bit-dfs-v1 位打包）。
// 不改变 L1/L2 求值语义或运行期 stats；异常非 stable 子树自动回退普通脱水对象存储。
import { getDefinitionCompactSchema, getDefinitionStaticTables } from '../core/definition-topology.js';
import { getDefinition } from '../core/ports.js';
import { sealEvaluation } from '../core/readonly-evaluation.js';

export const PACKED_INTERNAL_FORMAT = 'bit-dfs-v1';
const DEHYDRATE_OMIT_KEYS = new Set(['componentTypes', 'inputDrivers', 'inputConnections', 'evalProfile']);

export const DEFAULT_STABLE_STATS = sealEvaluation({
  rounds: 0,
  gateEvals: 0,
  events: 0,
  outputChanges: 0,
  peakPending: 0,
  historyBytes: 0,
  hasFeedback: false
});

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBit(value) {
  return value === 0 || value === 1;
}

export function isPackedInternalEntry(value) {
  return isObject(value) && value.packed === PACKED_INTERNAL_FORMAT;
}

export function dehydrateInternalEvaluation(evaluation) {
  if (!isObject(evaluation)) return evaluation;
  const next = {};
  for (const key of Object.keys(evaluation)) {
    if (DEHYDRATE_OMIT_KEYS.has(key)) continue;
    if (key === 'internal' && isObject(evaluation.internal)) {
      const nextInternal = {};
      for (const childId of Object.keys(evaluation.internal)) {
        nextInternal[childId] = dehydrateInternalEntry(evaluation.internal[childId]);
      }
      next.internal = nextInternal;
    } else {
      next[key] = evaluation[key];
    }
  }
  return next;
}

export function dehydrateInternalEntry(entry) {
  if (isPackedInternalEntry(entry)) return entry;
  if (!isObject(entry) || !isObject(entry.evaluation)) return entry;
  return Object.assign({}, entry, {
    evaluation: dehydrateInternalEvaluation(entry.evaluation)
  });
}

function rehydrateInternalEntry(entry, definitions) {
  if (isPackedInternalEntry(entry)) {
    const unpacked = unpackInternalEntry(entry, definitions);
    return unpacked || entry;
  }
  if (!isObject(entry) || !isObject(entry.evaluation)) {
    return entry;
  }
  const ev = entry.evaluation;
  const def = getDefinition(definitions, entry.definitionId);
  const tables = def ? getDefinitionStaticTables(def, definitions) : null;
  let nextEv = ev;
  if (tables) {
    const needTypes = !own(ev, 'componentTypes');
    const needDrivers = !own(ev, 'inputDrivers');
    const needConns = !own(ev, 'inputConnections');
    if (needTypes || needDrivers || needConns) {
      nextEv = Object.assign({}, ev);
      if (needTypes) nextEv.componentTypes = tables.componentTypes;
      if (needDrivers) nextEv.inputDrivers = tables.inputDrivers;
      if (needConns) nextEv.inputConnections = tables.inputConnections;
    }
  }
  if (isObject(nextEv.internal)) {
    const withChildren = rehydrateEvaluation(nextEv, definitions);
    if (withChildren !== nextEv) {
      nextEv = withChildren;
    }
  }
  return nextEv === ev ? entry : Object.assign({}, entry, { evaluation: nextEv });
}

export function rehydrateEvaluation(evaluation, definitions) {
  if (!isObject(evaluation) || !isObject(evaluation.internal)) {
    return evaluation;
  }
  let changed = false;
  const nextInternal = {};
  for (const id of Object.keys(evaluation.internal)) {
    const entry = evaluation.internal[id];
    const nextEntry = rehydrateInternalEntry(entry, definitions);
    nextInternal[id] = nextEntry;
    if (nextEntry !== entry) {
      changed = true;
    }
  }
  return changed ? Object.assign({}, evaluation, { internal: nextInternal }) : evaluation;
}

export function packInternalEntry(entry, definitions) {
  if (isPackedInternalEntry(entry)) return entry;
  if (!isObject(entry) || typeof entry.definitionId !== 'string' || !entry.definitionId) {
    return null;
  }
  let buf = new Uint8Array(64);
  let bitPos = 0;
  let nodeCount = 0;
  const controls = [];

  function writeBit(bit) {
    const byteIdx = bitPos >> 3;
    if (byteIdx >= buf.length) {
      const next = new Uint8Array(buf.length * 2);
      next.set(buf);
      buf = next;
    }
    if (bit === 1) {
      buf[byteIdx] |= (1 << (bitPos & 7));
    }
    bitPos += 1;
  }

  function walk(current, expectedDefId, stack) {
    if (!isObject(current) || current.definitionId !== expectedDefId || !isObject(current.evaluation)) {
      return false;
    }
    const ev = current.evaluation;
    if (ev.ok !== true || ev.status !== 'stable' ||
        ev.failure !== undefined || ev.cycle !== undefined ||
        ev.oscillation !== undefined || ev.trace !== undefined ||
        !Array.isArray(ev.pending) || ev.pending.length !== 0 ||
        !isObject(ev.componentOutput) || !isObject(ev.pinValue) || !isObject(ev.netValue)) {
      return false;
    }
    if (stack.has(expectedDefId)) {
      return false;
    }
    const def = getDefinition(definitions, expectedDefId);
    const schema = def ? getDefinitionCompactSchema(def, definitions) : null;
    // bit-dfs-v1 无显存和寄存器字段，任一后代有屏幕则整个实例回退普通脱水。
    if (!schema || schema.displayIds.length || schema.deviceIds.length) {
      return false;
    }
    const outKeys = Object.keys(ev.componentOutput);
    const pinKeys = Object.keys(ev.pinValue);
    const netKeys = Object.keys(ev.netValue);
    if (outKeys.length !== schema.outIds.length ||
        pinKeys.length !== schema.pinKeys.length ||
        netKeys.length !== schema.netIds.length) {
      return false;
    }
    const nodeIdx = nodeCount;
    nodeCount += 1;
    if (current.controlState !== undefined) {
      controls.push([nodeIdx, current.controlState]);
    }
    for (let i = 0; i < schema.outIds.length; i += 1) {
      const id = schema.outIds[i];
      if (!own(ev.componentOutput, id)) return false;
      const v = ev.componentOutput[id];
      if (!isBit(v)) return false;
      writeBit(v);
    }
    for (let i = 0; i < schema.pinKeys.length; i += 1) {
      const key = schema.pinKeys[i];
      if (!own(ev.pinValue, key)) return false;
      const v = ev.pinValue[key];
      if (!isBit(v)) return false;
      writeBit(v);
    }
    for (let i = 0; i < schema.netIds.length; i += 1) {
      const id = schema.netIds[i];
      if (!own(ev.netValue, id)) return false;
      const v = ev.netValue[id];
      if (!isBit(v)) return false;
      writeBit(v);
    }
    const children = schema.customChildren;
    if (children.length === 0) {
      if (ev.internal !== undefined) return false;
      return true;
    }
    if (!isObject(ev.internal) || Object.keys(ev.internal).length !== children.length) {
      return false;
    }
    stack.add(expectedDefId);
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (!own(ev.internal, child.id)) {
        stack.delete(expectedDefId);
        return false;
      }
      if (!walk(ev.internal[child.id], child.definitionId, stack)) {
        stack.delete(expectedDefId);
        return false;
      }
    }
    stack.delete(expectedDefId);
    return true;
  }

  if (!walk(entry, entry.definitionId, new Set())) {
    return null;
  }
  const byteLength = Math.ceil(bitPos / 8);
  const result = {
    packed: PACKED_INTERNAL_FORMAT,
    definitionId: entry.definitionId,
    nodeCount,
    bitCount: bitPos,
    bits: buf.slice(0, byteLength)
  };
  if (controls.length > 0) {
    result.controls = controls;
  }
  return result;
}

export function unpackInternalEntry(packed, definitions) {
  if (!isPackedInternalEntry(packed) ||
      typeof packed.definitionId !== 'string' || !packed.definitionId ||
      !Number.isInteger(packed.nodeCount) || packed.nodeCount < 1 ||
      !Number.isInteger(packed.bitCount) || packed.bitCount < 0) {
    return null;
  }
  const bits = packed.bits;
  if (!(bits instanceof Uint8Array) || bits.byteLength < Math.ceil(packed.bitCount / 8)) {
    return null;
  }
  let controlMap = null;
  if (packed.controls !== undefined) {
    if (!Array.isArray(packed.controls)) return null;
    controlMap = new Map();
    for (let i = 0; i < packed.controls.length; i += 1) {
      const pair = packed.controls[i];
      if (!Array.isArray(pair) || pair.length !== 2 ||
          !Number.isInteger(pair[0]) || pair[0] < 0 || pair[0] >= packed.nodeCount ||
          controlMap.has(pair[0])) {
        return null;
      }
      controlMap.set(pair[0], pair[1]);
    }
  }

  let bitPos = 0;
  let nodeIndex = 0;

  function readBit() {
    if (bitPos >= packed.bitCount) return -1;
    const v = (bits[bitPos >> 3] >> (bitPos & 7)) & 1;
    bitPos += 1;
    return v;
  }

  function walk(defId, stack) {
    if (nodeIndex >= packed.nodeCount || stack.has(defId)) {
      return null;
    }
    const def = getDefinition(definitions, defId);
    const schema = def ? getDefinitionCompactSchema(def, definitions) : null;
    if (!schema || schema.displayIds.length || schema.deviceIds.length) {
      return null;
    }
    const currentIdx = nodeIndex;
    nodeIndex += 1;

    const componentOutput = {};
    for (let i = 0; i < schema.outIds.length; i += 1) {
      const v = readBit();
      if (v === -1) return null;
      componentOutput[schema.outIds[i]] = v;
    }
    const pinValue = {};
    for (let i = 0; i < schema.pinKeys.length; i += 1) {
      const v = readBit();
      if (v === -1) return null;
      pinValue[schema.pinKeys[i]] = v;
    }
    const netValue = {};
    for (let i = 0; i < schema.netIds.length; i += 1) {
      const v = readBit();
      if (v === -1) return null;
      netValue[schema.netIds[i]] = v;
    }
    const lampOn = {};
    for (let i = 0; i < schema.lampIds.length; i += 1) {
      const id = schema.lampIds[i];
      lampOn[id] = pinValue[id + ':in'] === 1;
    }
    const ev = {
      ok: true,
      status: 'stable',
      componentOutput,
      componentTypes: schema.componentTypes,
      pinValue,
      netValue,
      lampOn,
      inputDrivers: schema.inputDrivers,
      inputConnections: schema.inputConnections,
      pending: [],
      stats: DEFAULT_STABLE_STATS
    };
    const children = schema.customChildren;
    if (children.length > 0) {
      const internal = {};
      stack.add(defId);
      for (let i = 0; i < children.length; i += 1) {
        const child = children[i];
        const unpacked = walk(child.definitionId, stack);
        if (!unpacked) {
          stack.delete(defId);
          return null;
        }
        internal[child.id] = unpacked;
      }
      stack.delete(defId);
      ev.internal = internal;
    }
    const entry = { definitionId: defId, evaluation: ev };
    if (controlMap && controlMap.has(currentIdx)) {
      entry.controlState = controlMap.get(currentIdx);
    }
    return entry;
  }

  const root = walk(packed.definitionId, new Set());
  if (!root || bitPos !== packed.bitCount || nodeIndex !== packed.nodeCount) {
    return null;
  }
  return root;
}
