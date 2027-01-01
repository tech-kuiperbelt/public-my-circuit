import { validMapping } from './devices.js';
import { applyControlState, controlsEqual, validateControlState } from './control-state.js';
import { getDefinitionCompactSchema } from './definition-topology.js';
import { isValidLabel } from './labels.js';
import { isValidNetColor } from './net-colors.js';
import { netConnectionSignature } from './topology-signature.js';
import { prepareSnapshotValidationCache } from './snapshot-validation-cache.js';
export { createSnapshotValidationCache } from './snapshot-validation-cache.js';
// L2 运行状态快照：完整 state + evaluation 的构造与只读验证。
// M6 后续持久化记录（schemaVersion/view）由 L3 负责；这里不引入第二个版本号，
// 也不调用 evaluateDynamic，避免验证本身推进引擎或产生额外时钟边沿。
import {
  CLOCK_MAX_PERIOD, CLOCK_MIN_PERIOD, isValidClockDisplayMode, isValidClockFrequencyHz, isValidClockMode, isValidClockRunCycles, isValidToggle4Bits
} from './entities.js';
import { isValidRomData, isValidRomNotes } from './rom.js';
import { isValidToneConfig } from './tone.js';
import { isValidBuzzerConfig } from './buzzer.js';
import { isDisplayType, isValidDisplayState } from './display.js';
import { COMPONENT_PINS, componentPins, isPassivePin, isWireGridPoint } from './geometry.js';
import {
  isBandLatticePoint,
  isValidWireWidthValue,
  pinWidth,
  validateBandGeometry,
  wireWidth
} from './band.js';
import { buildNets } from './nets.js';
import {
  bindingNetId,
  externalInputsForInstance,
  getDefinition,
  inputPorts,
  outputPorts,
  portValue
} from './ports.js';

const GATES = new Set(['NOT', 'AND', 'OR', 'DELAY', 'ROM', 'KEYBOARD8', 'CUSTOM']);
const OUTPUT_TYPES = new Set(['CONST1', 'TOGGLE', 'BUTTON', 'CLOCK', 'NOT', 'AND', 'OR', 'DELAY']);
const STATUSES = new Set(['stable', 'oscillating', 'budget']);
const GENERATED_ID = /^[cwf](\d+)$/;
const PACKED_INTERNAL_FORMAT = 'bit-dfs-v1';

export const SNAPSHOT_REASONS = Object.freeze({
  INVALID_SNAPSHOT: 'INVALID_SNAPSHOT',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_EVALUATION: 'INVALID_EVALUATION',
  INCONSISTENT: 'INCONSISTENT'
});

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && value.length > 0;
}

function isBit(value) {
  return value === 0 || value === 1;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPoint(value) {
  return isObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

function fail(reason, detail) {
  return { ok: false, reason, detail };
}

function clone(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function sameKeys(object, expected) {
  if (!isObject(object)) {
    return false;
  }
  if (Object.keys(object).length !== expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (!hasOwn(object, expected[i])) {
      return false;
    }
  }
  return true;
}

function pinDefinition(component, pinId, definitions) {
  const pins = componentPins(component, definitions) || [];
  for (const pin of pins) {
    if (pin.id === pinId) {
      return pin;
    }
  }
  return null;
}

function validateEnd(state, end, path, definitions, width = 1) {
  if (end === null || end === undefined) {
    return { ok: true };
  }
  if (!isObject(end)) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, path);
  }
  if (Object.hasOwn(end, 'label') && (end.kind !== 'free' || !isValidLabel(end.label))) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, path + '.label');
  }
  if (end.kind === 'free') {
    return { ok: true };
  }
  if (end.kind === 'pin') {
    if (!isId(end.componentId) || !isId(end.pinId)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, path);
    }
    const component = state.components[end.componentId];
    const pin = component ? pinDefinition(component, end.pinId, definitions) : null;
    if (!pin || pinWidth(pin) !== width) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, path);
    }
    return { ok: true };
  }
  if (end.kind === 'junction') {
    const host = isId(end.wireId) ? state.wires[end.wireId] : null;
    const pointValid = width === 4 ? isBandLatticePoint(end.point) : isWireGridPoint(end.point);
    if (!host || wireWidth(host) !== width ||
        !isPoint(end.point) || !pointValid) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, path);
    }
    return { ok: true };
  }
  return fail(SNAPSHOT_REASONS.INVALID_STATE, path);
}

function validateState(state, options, validation, cacheable = false) {
  if (!isObject(state)) return validateStateShape(state, options, validation, false);
  const mode = Boolean(options && options.includeBarePins);
  let modes = validation.states.get(state);
  if (modes && modes.has(mode)) return modes.get(mode);
  if (cacheable && validation.evaluations) {
    const cached = validation.evaluations.getState(state, mode);
    if (cached) {
      if (!modes) {
        modes = new Map();
        validation.states.set(state, modes);
      }
      modes.set(mode, cached);
      return cached;
    }
  }
  const result = validateStateShape(state, options, validation, cacheable);
  if (!modes) {
    modes = new Map();
    validation.states.set(state, modes);
  }
  modes.set(mode, result);
  if (cacheable && result.ok && validation.evaluations) {
    validation.evaluations.rememberState(state, mode, result);
  }
  return result;
}

function validateStateShape(state, options, validation, cacheable = false) {
  const definitions = options && options.definitions;
  const includeBarePins = Boolean(options && options.includeBarePins);
  if (!isObject(state)) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, 'state');
  }
  if (!isObject(state.components) || !isObject(state.wires) || !isObject(state.frames)) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, 'state.collections');
  }
  if (!Number.isSafeInteger(state.nextId) || state.nextId < 1) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, 'state.nextId');
  }

  let maxGeneratedSuffix = 0;
  for (const [id, component] of Object.entries(state.components)) {
    if (!isId(id) || !isObject(component) || component.id !== id) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id);
    }
    if (Object.hasOwn(component, 'label') && !isValidLabel(component.label)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.label');
    }
    if (component.type === 'CUSTOM') {
      if (!isId(component.definitionId) || !getDefinition(definitions, component.definitionId)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.definitionId');
      }
      if (!validateControlState(component.controlState, getDefinition(definitions, component.definitionId).circuit, definitions)) return fail(SNAPSHOT_REASONS.INVALID_STATE, 'controlState');
      if (!componentPins(component, definitions)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.pins');
      }
    } else if (!hasOwn(COMPONENT_PINS, component.type)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.type');
    }
    if (!Number.isInteger(component.cx) || !Number.isInteger(component.cy)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.position');
    }
    if (!Number.isInteger(component.rotation) || component.rotation < 0 || component.rotation > 3) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.rotation');
    }
    if ((component.type === 'TOGGLE' || component.type === 'BUTTON') &&
        typeof component.on !== 'boolean') {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.on');
    }
    if (component.type === 'GAMEPAD8' && !validMapping(component.mapping)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.mapping');
    }
    if (component.type === 'TOGGLE4' && !isValidToggle4Bits(component.bits)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.bits');
    }
    if (component.type === 'ROM') {
      if (!isValidRomData(component.data)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.data');
      }
      if (hasOwn(component, 'notes') && !isValidRomNotes(component.notes)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.notes');
      }
    }
    if (component.type === 'TONE_GENERATOR' && !isValidToneConfig(component)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.toneConfig');
    }
    if (component.type === 'BUZZER' && !isValidBuzzerConfig(component)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.buzzerConfig');
    }
    if (component.type === 'CLOCK') {
      if (typeof component.on !== 'boolean') {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.on');
      }
      if (!Number.isInteger(component.period) ||
          component.period < CLOCK_MIN_PERIOD || component.period > CLOCK_MAX_PERIOD) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.period');
      }
      if (hasOwn(component, 'frequencyHz') && !isValidClockFrequencyHz(component.frequencyHz)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.frequencyHz');
      }
      if (hasOwn(component, 'displayMode') && !isValidClockDisplayMode(component.displayMode)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.displayMode');
      }
      if (hasOwn(component, 'mode') && !isValidClockMode(component.mode)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.mode');
      }
      if (hasOwn(component, 'runCycles') && !isValidClockRunCycles(component.runCycles)) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'components.' + id + '.runCycles');
      }
    }
    const match = GENERATED_ID.exec(id);
    if (match) {
      maxGeneratedSuffix = Math.max(maxGeneratedSuffix, Number(match[1]));
    }
  }
  const pinsSeen = new Set();
  for (const [id, wire] of Object.entries(state.wires)) {
    if (!isId(id) || !isObject(wire) || wire.id !== id) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id);
    }
    if (Object.hasOwn(wire, 'label') && !isValidLabel(wire.label)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id + '.label');
    }
    if (Object.hasOwn(wire, 'netColor') && !isValidNetColor(wire.netColor)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id + '.netColor');
    }
    if (!isValidWireWidthValue(wire.width)) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id + '.width');
    }
    const width = wireWidth(wire);
    const wireMatch = GENERATED_ID.exec(id);
    if (wireMatch) {
      maxGeneratedSuffix = Math.max(maxGeneratedSuffix, Number(wireMatch[1]));
    }
    if (!Array.isArray(wire.points) || wire.points.length < 2) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id + '.points');
    }
    for (let i = 0; i < wire.points.length; i += 1) {
      const point = wire.points[i];
      const latticeOk = width === 4 ? isBandLatticePoint(point) : isWireGridPoint(point);
      if (!isPoint(point) || !latticeOk) {
        return fail(SNAPSHOT_REASONS.INVALID_STATE, 'wires.' + id + '.points.' + i);
      }
    }
    const ends = [
      { end: wire.endA, path: 'wires.' + id + '.endA' },
      { end: wire.endB, path: 'wires.' + id + '.endB' }
    ];
    for (const item of ends) {
      const checked = validateEnd(state, item.end, item.path, definitions, width);
      if (!checked.ok) {
        return checked;
      }
      if (item.end && item.end.kind === 'pin') {
        const key = item.end.componentId + ':' + item.end.pinId;
        if (pinsSeen.has(key)) {
          return fail(SNAPSHOT_REASONS.INVALID_STATE, item.path + '.duplicate-pin');
        }
        pinsSeen.add(key);
      }
    }
  }

  for (const [id, frame] of Object.entries(state.frames)) {
    if (!isId(id) || !isObject(frame) || frame.id !== id) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'frames.' + id);
    }
    const frameMatch = GENERATED_ID.exec(id);
    if (frameMatch) {
      maxGeneratedSuffix = Math.max(maxGeneratedSuffix, Number(frameMatch[1]));
    }
    if (!isFiniteNumber(frame.x) || !isFiniteNumber(frame.y) ||
        !isFiniteNumber(frame.w) || !isFiniteNumber(frame.h) ||
        frame.w < 0 || frame.h < 0) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'frames.' + id + '.rect');
    }
    if (typeof frame.color !== 'string' || typeof frame.label !== 'string') {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'frames.' + id + '.style');
    }
  }

  if (state.nextId <= maxGeneratedSuffix) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, 'state.nextId.collision');
  }

  if (!cacheable && validation && validation.evaluations) {
    const cachedBuilt = validation.evaluations.getRootTopology(state, includeBarePins);
    if (cachedBuilt) {
      return { ok: true, built: cachedBuilt };
    }
  }

  const built = buildNets(state, { definitions, includeBarePins });
  for (const net of built.nets) {
    if (net.driverPins.length > 1) {
      return fail(SNAPSHOT_REASONS.INVALID_STATE, 'nets.second-driver');
    }
  }
  const band = validateBandGeometry(state, { definitions });
  if (!band.ok) {
    return fail(SNAPSHOT_REASONS.INVALID_STATE, 'band.' + band.reason);
  }
  if (!cacheable && validation && validation.evaluations) {
    validation.evaluations.rememberRootTopology(state, includeBarePins, built);
  }
  return { ok: true, built };
}

function expectedPinKeys(state, definitions) {
  const keys = [];
  for (const [id, component] of Object.entries(state.components)) {
    for (const pin of componentPins(component, definitions) || []) {
      if (isPassivePin(pin)) continue;
      keys.push(id + ':' + pin.id);
    }
  }
  return keys;
}

function expectedInputKeys(state, definitions) {
  const keys = [];
  for (const [id, component] of Object.entries(state.components)) {
    for (const pin of componentPins(component, definitions) || []) {
      if (!isPassivePin(pin) && pin.dir === 'in') {
        keys.push(id + ':' + pin.id);
      }
    }
  }
  return keys;
}


function validateDriver(state, driver, key, definitions) {
  if (driver === null) {
    return { ok: true };
  }
  if (typeof driver !== 'string') {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputDrivers.' + key);
  }
  const split = driver.lastIndexOf(':');
  if (split <= 0 || split === driver.length - 1) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputDrivers.' + key);
  }
  const componentId = driver.slice(0, split);
  const pinId = driver.slice(split + 1);
  const component = state.components[componentId];
  if (!component) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputDrivers.' + key);
  }
  const pin = pinDefinition(component, pinId, definitions);
  if (!pin || pin.dir !== 'out') {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputDrivers.' + key);
  }
  return { ok: true };
}

function validateCycle(cycle) {
  if (!isObject(cycle) ||
      !Number.isInteger(cycle.startRound) || cycle.startRound < 0 ||
      !Number.isInteger(cycle.period) || cycle.period < 1) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'cycle');
  }
  return { ok: true };
}

// A nested runtime failure has no local cycle: its full attempted child
// evaluation supplies the next boundary, ending at a real cycle (or budget).
// This is read-only validation, never a replay of the simulator.
function validateRuntimeFailure(evaluation, state, options, validation) {
  const failure = evaluation.failure;
  if (failure === undefined) return { ok: true };
  if (!isObject(failure) || failure.kind !== 'runtime' ||
      evaluation.status === 'stable' || failure.status !== evaluation.status ||
      !Array.isArray(failure.path) || failure.path.length === 0 ||
      !failure.path.every(isId)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'failure');
  }
  const id = failure.path[0];
  const component = state.components[id];
  if (!component || component.type !== 'CUSTOM' || !evaluation.pending.includes(id)) {
    return fail(SNAPSHOT_REASONS.INCONSISTENT, 'failure.path');
  }
  if (evaluation.cycle !== undefined && evaluation.cycle !== null) {
    return fail(SNAPSHOT_REASONS.INCONSISTENT, 'failure.cycle');
  }
  const inner = failure.inner;
  if (!isObject(inner) || inner.status !== failure.status) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'failure.inner.status');
  }
  // Earlier compact summaries omitted the leaf cycle and actual pin values.
  // They were never restorable as nested oscillation snapshots; reject them
  // explicitly rather than inventing a cycle or evaluating during validation.
  if (!isObject(inner.pinValue)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION,
      failure.status === 'oscillating' ? 'failure.inner.legacy-missing-cycle' : 'failure.inner.legacy-incomplete');
  }
  const rest = failure.path.slice(1);
  if (rest.length) {
    if (!isObject(inner.failure) || inner.failure.kind !== 'runtime' ||
        !Array.isArray(inner.failure.path) || inner.failure.path.length !== rest.length ||
        !rest.every((part, index) => inner.failure.path[index] === part)) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'failure.path');
    }
  } else if (inner.failure !== undefined) {
    return fail(SNAPSHOT_REASONS.INCONSISTENT, 'failure.path');
  }
  const definitions = options && options.definitions;
  const definition = getDefinition(definitions, component.definitionId);
  const innerState = validateState(definition.circuit, { definitions, includeBarePins: true }, validation, true);
  if (!innerState.ok) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'failure.inner.state');
  }
  const checked = validateEvaluation(inner, definition.circuit, innerState.built, {
    definitions,
    includeBarePins: true,
    controlState: component.controlState,
    externalInputs: externalInputsForInstance(evaluation, id, definition)
  }, validation, true, false);
  if (!checked.ok) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'failure.inner.' + checked.detail);
  }
  return { ok: true };
}

function readPackedBit(bits, bitPos) {
  return (bits[bitPos >> 3] >> (bitPos & 7)) & 1;
}

function resolvePackedMeta(definitionId, definitions, cacheMap, visiting) {
  if (cacheMap.has(definitionId)) return cacheMap.get(definitionId);
  if (visiting.has(definitionId)) return null;
  const definition = getDefinition(definitions, definitionId);
  if (!definition) return null;
  const schema = getDefinitionCompactSchema(definition, definitions);
  if (!schema || schema.displayIds.length > 0 || schema.deviceIds.length > 0) {
    return null;
  }
  visiting.add(definitionId);
  let nodeCount = 1;
  let bitCount = schema.outIds.length + schema.pinKeys.length + schema.netIds.length;
  const children = [];
  for (let i = 0; i < schema.customChildren.length; i += 1) {
    const child = schema.customChildren[i];
    const childMeta = resolvePackedMeta(child.definitionId, definitions, cacheMap, visiting);
    if (!childMeta) {
      visiting.delete(definitionId);
      return null;
    }
    const startNodeOffset = nodeCount;
    nodeCount += childMeta.nodeCount;
    bitCount += childMeta.bitCount;
    children.push({
      id: child.id,
      definitionId: child.definitionId,
      meta: childMeta,
      startNodeOffset,
      endNodeOffset: nodeCount
    });
  }
  visiting.delete(definitionId);
  const outIdToIdx = new Map();
  for (let i = 0; i < schema.outIds.length; i += 1) {
    outIdToIdx.set(schema.outIds[i], i);
  }
  const pinKeyToIdx = new Map();
  for (let i = 0; i < schema.pinKeys.length; i += 1) {
    pinKeyToIdx.set(schema.pinKeys[i], i);
  }
  const netIdToIdx = new Map();
  for (let i = 0; i < schema.netIds.length; i += 1) {
    netIdToIdx.set(schema.netIds[i], i);
  }
  const meta = {
    definitionId,
    definition,
    schema,
    outIdToIdx,
    pinKeyToIdx,
    netIdToIdx,
    nodeCount,
    bitCount,
    children
  };
  cacheMap.set(definitionId, meta);
  return meta;
}

function findPackedNodeMeta(meta, nodeIdx) {
  let current = meta;
  let idx = nodeIdx;
  while (idx > 0) {
    const children = current.children;
    let lo = 0;
    let hi = children.length - 1;
    let found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const child = children[mid];
      if (idx < child.startNodeOffset) {
        hi = mid - 1;
      } else if (idx >= child.endNodeOffset) {
        lo = mid + 1;
      } else {
        found = child;
        break;
      }
    }
    if (!found) return null;
    idx -= found.startNodeOffset;
    current = found.meta;
  }
  return current;
}

function packedPortValue(bits, meta, port, innerBuilt) {
  const binding = port && port.binding;
  if (!binding) return 0;
  const outLen = meta.schema.outIds.length;
  if (binding.kind === 'pin') {
    const key = binding.componentId + ':' + binding.pinId;
    const pinIdx = meta.pinKeyToIdx.get(key);
    if (pinIdx !== undefined) {
      return readPackedBit(bits, outLen + pinIdx);
    }
  }
  const netId = bindingNetId(innerBuilt, binding);
  if (netId !== undefined) {
    const netIdx = meta.netIdToIdx.get(netId);
    if (netIdx !== undefined) {
      return readPackedBit(bits, outLen + meta.schema.pinKeys.length + netIdx);
    }
  }
  return 0;
}

function validatePackedInternalEntry(evaluation, id, component, entry, pendingSeen, definitions, validation) {
  if (evaluation.status !== 'stable' || pendingSeen.has(id)) {
    return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.status');
  }
  if (entry.definitionId !== component.definitionId) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id);
  }
  const definition = getDefinition(definitions, entry.definitionId);
  if (!definition) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.definitionId');
  }
  const innerState = validateState(definition.circuit, {
    definitions,
    includeBarePins: true
  }, validation, true);
  if (!innerState.ok) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.state');
  }
  const packedMetaCache = validation.evaluations
    ? validation.evaluations.getPackedMetaMap()
    : (validation.packedMeta || (validation.packedMeta = new Map()));
  const expected = resolvePackedMeta(entry.definitionId, definitions, packedMetaCache, new Set());
  if (!expected) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.packed-schema');
  }
  if (!Number.isInteger(entry.nodeCount) || entry.nodeCount !== expected.nodeCount ||
      !Number.isInteger(entry.bitCount) || entry.bitCount !== expected.bitCount) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.packed-layout');
  }
  if (!(entry.bits instanceof Uint8Array) ||
      entry.bits.byteLength !== Math.ceil(expected.bitCount / 8)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.packed-bits');
  }

  let rootCtrl = undefined;
  if (entry.controls !== undefined) {
    if (!Array.isArray(entry.controls)) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.controls');
    }
    const seenNodeIdx = new Set();
    for (let i = 0; i < entry.controls.length; i += 1) {
      const pair = entry.controls[i];
      if (!Array.isArray(pair) || pair.length !== 2 ||
          !Number.isInteger(pair[0]) || pair[0] < 0 || pair[0] >= expected.nodeCount ||
          seenNodeIdx.has(pair[0])) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.controls');
      }
      seenNodeIdx.add(pair[0]);
      const nodeMeta = findPackedNodeMeta(expected, pair[0]);
      if (!nodeMeta || !validateControlState(pair[1], nodeMeta.definition.circuit, definitions)) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.controlState');
      }
      if (pair[0] === 0) {
        rootCtrl = pair[1];
      }
    }
  }
  if (!validateControlState(rootCtrl, definition.circuit, definitions) ||
      !controlsEqual(rootCtrl, component.controlState)) {
    return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.controlState');
  }

  // Verify root node's fixed/controlled sources in packed bits match definition + root controlState.
  const effectiveCircuit = applyControlState(definition.circuit, rootCtrl);
  const outLen = expected.schema.outIds.length;
  for (const [compId, comp] of Object.entries(effectiveCircuit.components)) {
    if (comp.type === 'CONST1' || comp.type === 'TOGGLE' ||
        comp.type === 'BUTTON' || comp.type === 'CLOCK') {
      const want = comp.type === 'CONST1' ? 1 : (comp.on ? 1 : 0);
      const outIdx = expected.outIdToIdx.get(compId);
      const pinIdx = expected.pinKeyToIdx.get(compId + ':out');
      if (outIdx === undefined || readPackedBit(entry.bits, outIdx) !== want ||
          pinIdx === undefined || readPackedBit(entry.bits, outLen + pinIdx) !== want) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.source.' + compId);
      }
    } else if (comp.type === 'TOGGLE4') {
      for (let bitIdx = 0; bitIdx < 4; bitIdx += 1) {
        const want = comp.bits[bitIdx] ? 1 : 0;
        const pinIdx = expected.pinKeyToIdx.get(compId + ':out' + bitIdx);
        if (pinIdx === undefined || readPackedBit(entry.bits, outLen + pinIdx) !== want) {
          return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.source.' + compId);
        }
      }
    }
  }

  // Verify top-level boundary pins match the packed root node's bits in O(ports).
  const innerBuilt = innerState.built;
  for (const port of outputPorts(definition)) {
    const expectedBit = packedPortValue(entry.bits, expected, port, innerBuilt);
    if (evaluation.pinValue[id + ':' + port.id] !== expectedBit) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.output.' + port.id);
    }
  }
  for (const port of inputPorts(definition)) {
    const expectedBit = packedPortValue(entry.bits, expected, port, innerBuilt);
    if (evaluation.pinValue[id + ':' + port.id] !== expectedBit) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.input.' + port.id);
    }
  }
  return { ok: true };
}

function validateEvaluation(evaluation, state, built, options, validation, cacheable = false, allowPacked = false) {
  if (!validateControlState(options?.controlState, state, options?.definitions)) return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, "controlState");
  const circuit = state;
  const cache = cacheable ? validation.evaluations : null;
  const cacheKey = cache ? cache.key(evaluation, options) : null;
  if (cache && cache.has(evaluation, circuit, cacheKey)) return { ok: true };
  state = applyControlState(state, options?.controlState);
  const definitions = options && options.definitions;
  const externalInputs = (options && options.externalInputs) || [];
  if (!isObject(evaluation)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'evaluation');
  }
  if (evaluation.ok !== true) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'evaluation.ok');
  }
  if (!STATUSES.has(evaluation.status)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'evaluation.status');
  }

  const componentIds = Object.keys(state.components);
  if (!sameKeys(evaluation.componentTypes, componentIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'componentTypes');
  }

  const outputIds = [];
  const lampIds = [];
  const displayIds = [];
  const deviceIds = [];
  const customIds = [];
  for (const id of componentIds) {
    const type = state.components[id].type;
    if (OUTPUT_TYPES.has(type)) {
      outputIds.push(id);
    } else if (type === 'LAMP') {
      lampIds.push(id);
    } else if (type === 'GAMEPAD8' || type === 'KEYBOARD8') {
      deviceIds.push(id);
    } else if (isDisplayType(type)) {
      displayIds.push(id);
    } else if (type === 'CUSTOM') {
      customIds.push(id);
    }
  }

  if (!sameKeys(evaluation.componentOutput, outputIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'componentOutput');
  }
  for (const id of componentIds) {
    const component = state.components[id];
    if (evaluation.componentTypes[id] !== component.type) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'componentTypes.' + id);
    }
    if (OUTPUT_TYPES.has(component.type) && !isBit(evaluation.componentOutput[id])) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'componentOutput.' + id);
    }
    if (component.type === 'CUSTOM') {
      for (const pin of componentPins(component, definitions) || []) {
        if (pin.dir === 'out' && !isBit(evaluation.pinValue[id + ':' + pin.id])) {
          return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pinValue.' + id + ':' + pin.id);
        }
      }
    }
    if (component.type === 'CONST1' && evaluation.componentOutput[id] !== 1) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'componentOutput.' + id);
    }
    if (component.type === 'TOGGLE4') {
      for (let index = 0; index < 4; index += 1) {
        const key = id + ':out' + index;
        if (evaluation.pinValue[key] !== (component.bits[index] ? 1 : 0)) {
          return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pinValue.' + key);
        }
      }
    }
    if ((component.type === 'TOGGLE' || component.type === 'BUTTON' ||
         component.type === 'CLOCK') &&
        evaluation.componentOutput[id] !== (component.on ? 1 : 0)) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'componentOutput.' + id);
    }
  }

  const pinKeys = expectedPinKeys(state, definitions);
  if (!sameKeys(evaluation.pinValue, pinKeys)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pinValue');
  }
  for (const key of pinKeys) {
    if (!isBit(evaluation.pinValue[key])) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pinValue.' + key);
    }
  }
  for (const id of outputIds) {
    if (evaluation.pinValue[id + ':out'] !== evaluation.componentOutput[id]) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pinValue.' + id + ':out');
    }
  }

  const inputKeys = expectedInputKeys(state, definitions);
  if (!sameKeys(evaluation.inputDrivers, inputKeys)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputDrivers');
  }
  if (!sameKeys(evaluation.inputConnections, inputKeys)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'inputConnections');
  }
  const netsById = new Map(built.nets.map(net => [net.id, net]));
  const connectionByNet = new Map(built.nets.map(net => [net.id, netConnectionSignature(state, net)]));
  const externalByNet = new Map();
  for (const entry of externalInputs) {
    const netId = bindingNetId(built, entry.binding);
    if (netId !== undefined) {
      externalByNet.set(netId, entry);
    }
  }
  for (const key of inputKeys) {
    const driver = evaluation.inputDrivers[key];
    const netId = built.netIdOfPin[key];
    const external = netId === undefined ? null : externalByNet.get(netId);
    if (external) {
      const expectedExternal = 'external:' + external.portId;
      if (driver !== expectedExternal ||
          evaluation.inputConnections[key] !== expectedExternal ||
          evaluation.pinValue[key] !== (external.value === 1 ? 1 : 0)) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'inputDrivers.' + key);
      }
      continue;
    }
    const checked = validateDriver(state, driver, key, definitions);
    if (!checked.ok) {
      return checked;
    }
    const net = netId === undefined ? null : netsById.get(netId);
    const expectedDriver = net && net.driverPins.length === 1
      ? net.driverPins[0].componentId + ':' + net.driverPins[0].pinId
      : null;
    if (driver !== expectedDriver) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'inputDrivers.' + key);
    }
    const expectedConnection = net ? connectionByNet.get(net.id) : null;
    if (evaluation.inputConnections[key] !== expectedConnection) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'inputConnections.' + key);
    }
    if (driver === null) {
      if (evaluation.pinValue[key] !== 0) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pinValue.' + key);
      }
    } else if (evaluation.pinValue[key] !== evaluation.pinValue[driver]) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pinValue.' + key);
    }
  }

  const netIds = built.nets.map(net => net.id);
  if (!sameKeys(evaluation.netValue, netIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'netValue');
  }
  for (const net of built.nets) {
    if (!isBit(evaluation.netValue[net.id])) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'netValue.' + net.id);
    }
    const driver = net.driverPins[0];
    const external = externalByNet.get(net.id);
    const expected = external
      ? (external.value === 1 ? 1 : 0)
      : driver
        ? evaluation.pinValue[driver.componentId + ':' + driver.pinId]
        : 0;
    if (evaluation.netValue[net.id] !== expected) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'netValue.' + net.id);
    }
  }

  if ((deviceIds.length || evaluation.devices !== undefined) && !sameKeys(evaluation.devices, deviceIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'devices');
  }
  for (const id of deviceIds) {
    const entry = evaluation.devices[id];
    const pins = evaluation.pinValue;
    let data;
    if (state.components[id].type === 'GAMEPAD8') {
      if (!sameKeys(entry, ['mask']) || !Number.isInteger(entry.mask) || entry.mask < 0 || entry.mask > 255) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'devices.' + id);
      }
      data = entry.mask;
    } else {
      if (!sameKeys(entry, ['queue', 'prevAck']) || !isBit(entry.prevAck) ||
          !Array.isArray(entry.queue) || entry.queue.length > 16 ||
          !Array.from(entry.queue).every(value => Number.isInteger(value) && value >= 0 && value <= 127)) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'devices.' + id);
      }
      data = entry.queue[0] ?? 0;
      if (pins[id + ':ready'] !== Number(entry.queue.length > 0) ||
          (evaluation.status === 'stable' &&
           (pins[id + ':ack'] !== entry.prevAck || (pins[id + ':clr'] && entry.queue.length)))) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'devices.' + id);
      }
    }
    for (let bit = 0; bit < 8; bit++) {
      if (pins[id + ':d' + bit] !== ((data >> bit) & 1)) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'devices.' + id);
      }
    }
  }

  if ((displayIds.length || evaluation.displays !== undefined) &&
      !sameKeys(evaluation.displays, displayIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'displays');
  }
  for (const id of displayIds) {
    const type = state.components[id].type;
    const entry = evaluation.displays[id];
    if (!isValidDisplayState(type, entry)) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'displays.' + id);
    }
    const pins = evaluation.pinValue;
    const consistent = type === 'DISPLAY_64x32'
      ? entry.prevClk === pins[id + ':clk'] &&
        (!pins[id + ':clr'] || entry.rows.every(row => row === '0000000000000000'))
      : entry.prevSclk === pins[id + ':sclk'] && entry.prevLat === pins[id + ':lat'];
    if (!consistent) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'displays.' + id);
    }
  }

  if (!sameKeys(evaluation.lampOn, lampIds)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'lampOn');
  }
  for (const id of lampIds) {
    if (typeof evaluation.lampOn[id] !== 'boolean') {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'lampOn.' + id);
    }
    if (evaluation.lampOn[id] !== (evaluation.pinValue[id + ':in'] === 1)) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'lampOn.' + id);
    }
  }

  if (!Array.isArray(evaluation.pending)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pending');
  }
  const pendingSeen = new Set();
  for (const id of evaluation.pending) {
    if (!isId(id) || !hasOwn(state.components, id) || !GATES.has(state.components[id].type)) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pending.' + id);
    }
    if (pendingSeen.has(id)) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'pending.duplicate');
    }
    pendingSeen.add(id);
  }

  if (customIds.length === 0) {
    if (evaluation.internal !== undefined) {
      if (!isObject(evaluation.internal) || Object.keys(evaluation.internal).length !== 0) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal');
      }
    }
  } else {
    if (!sameKeys(evaluation.internal, customIds)) {
      return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal');
    }
    for (const id of customIds) {
      const entry = evaluation.internal[id];
      const component = state.components[id];
      if (allowPacked && isObject(entry) && entry.packed === PACKED_INTERNAL_FORMAT) {
        const packedResult = validatePackedInternalEntry(
          evaluation, id, component, entry, pendingSeen, definitions, validation
        );
        if (!packedResult.ok) {
          return packedResult;
        }
        continue;
      }
      if (!isObject(entry) || entry.definitionId !== component.definitionId ||
          !isObject(entry.evaluation)) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id);
      }
      const definition = getDefinition(definitions, entry.definitionId);
      if (!definition) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.definitionId');
      }
      if (!validateControlState(entry.controlState, definition.circuit, definitions) ||
          (!pendingSeen.has(id) && !controlsEqual(entry.controlState, component.controlState))) return fail(SNAPSHOT_REASONS.INCONSISTENT, "internal." + id + ".controlState");
      const innerState = validateState(definition.circuit, {
        definitions,
        includeBarePins: true
      }, validation, true);
      if (!innerState.ok) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.state');
      }
      // A pending instance has not yet committed its new parent inputs.
      // Validate its stored stable state against its own committed IN values;
      // a nonpending instance must still match the current parent boundary.
      const innerExternal = pendingSeen.has(id)
        ? inputPorts(definition).map(port => ({
          portId: port.id,
          binding: port.binding,
          value: portValue(entry.evaluation, definition, port, innerState.built)
        }))
        : externalInputsForInstance(evaluation, id, definition);
      const innerResult = validateEvaluation(entry.evaluation, definition.circuit, innerState.built, {
        definitions,
        includeBarePins: true,
        controlState: entry.controlState,
        externalInputs: innerExternal
      }, validation, true, false);
      if (!innerResult.ok) {
        return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'internal.' + id + '.' + innerResult.detail);
      }
      if (entry.evaluation.status !== 'stable' || entry.evaluation.pending.length !== 0) {
        return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.status');
      }
      const innerBuilt = innerState.built;
      for (const port of outputPorts(definition)) {
        const expected = portValue(entry.evaluation, definition, port, innerBuilt);
        if (evaluation.pinValue[id + ':' + port.id] !== expected) {
          return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.output.' + port.id);
        }
      }
      for (const port of inputPorts(definition)) {
        const expected = portValue(entry.evaluation, definition, port, innerBuilt);
        if (!pendingSeen.has(id) && evaluation.pinValue[id + ':' + port.id] !== expected) {
          return fail(SNAPSHOT_REASONS.INCONSISTENT, 'internal.' + id + '.input.' + port.id);
        }
      }
    }
  }

  const failureResult = validateRuntimeFailure(evaluation, state, options, validation);
  if (!failureResult.ok) return failureResult;

  if (evaluation.status === 'stable') {
    if (evaluation.pending.length !== 0) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pending.stable');
    }
    if (evaluation.cycle !== undefined && evaluation.cycle !== null) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'cycle.stable');
    }
  } else if (evaluation.status === 'oscillating') {
    if (evaluation.pending.length === 0) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pending.oscillating');
    }
    if (evaluation.failure === undefined) {
      const cycle = validateCycle(evaluation.cycle);
      if (!cycle.ok) {
        return cycle;
      }
    }
  } else {
    if (evaluation.pending.length === 0) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'pending.budget');
    }
    if (evaluation.cycle !== undefined && evaluation.cycle !== null) {
      return fail(SNAPSHOT_REASONS.INCONSISTENT, 'cycle.budget');
    }
  }

  if (evaluation.trace !== undefined && !Array.isArray(evaluation.trace)) {
    return fail(SNAPSHOT_REASONS.INVALID_EVALUATION, 'trace');
  }
  if (cache) cache.remember(evaluation, circuit, cacheKey);
  return { ok: true };
}

// 构造独立快照；版本号和 view 留给 M6-S2 的 Session 记录。
// 本函数只负责构造，不验证；写入持久化前必须调用 validateSnapshot 或
// prepareSnapshotRestore。
export function createSnapshot(state, evaluation) {
  return clone({ state, evaluation });
}

// 只读验证，不调用 evaluateDynamic，不修改 snapshot。
export function validateSnapshot(snapshot, options) {
  if (!isObject(snapshot) ||
      !hasOwn(snapshot, 'state') ||
      !hasOwn(snapshot, 'evaluation')) {
    return fail(SNAPSHOT_REASONS.INVALID_SNAPSHOT, 'snapshot');
  }
  // Definition circuits repeat across independent instances. Only their read-only
  // shape/net results are shared; every instance evaluation is still checked.
  // This context belongs to one call, so later edits cannot reuse stale results.
  const validation = {
    states: new WeakMap(),
    evaluations: prepareSnapshotValidationCache(options?.validationCache, options?.definitions, snapshot.state)
  };
  const stateResult = validateState(snapshot.state, options, validation);
  if (!stateResult.ok) {
    return stateResult;
  }
  const evaluationResult = validateEvaluation(
    snapshot.evaluation, snapshot.state, stateResult.built, options, validation, false, false
  );
  if (!evaluationResult.ok) {
    return evaluationResult;
  }
  return { ok: true, state: snapshot.state, evaluation: snapshot.evaluation };
}

// 纯 L2 压缩保存快照验证：接受顶层 evaluation.internal[id] 为标准结构或 bit-dfs-v1 压缩包，
// 在不解包全部子实例对象的前提下校验根状态、顶层求值字段、打包布局、控制态与边界引脚一致性。
export function validatePackedSaveSnapshot(snapshot, options) {
  if (!isObject(snapshot) ||
      !hasOwn(snapshot, 'state') ||
      !hasOwn(snapshot, 'evaluation')) {
    return fail(SNAPSHOT_REASONS.INVALID_SNAPSHOT, 'snapshot');
  }
  const validation = {
    states: new WeakMap(),
    evaluations: prepareSnapshotValidationCache(options?.validationCache, options?.definitions, snapshot.state)
  };
  const stateResult = validateState(snapshot.state, options, validation);
  if (!stateResult.ok) {
    return stateResult;
  }
  const evaluationResult = validateEvaluation(
    snapshot.evaluation, snapshot.state, stateResult.built, options, validation, false, true
  );
  if (!evaluationResult.ok) {
    return evaluationResult;
  }
  return { ok: true, state: snapshot.state, evaluation: snapshot.evaluation };
}

// 供应用层在验证后直接恢复；返回引用来自调用方提供的 snapshot。
// 调用方获得这些引用的所有权，不应在同一快照上继续原地编辑。
export function prepareSnapshotRestore(snapshot, options) {
  return validateSnapshot(snapshot, options);
}
