import { sampleKeyboard, deviceData } from './device-transition.js';
import { isDisplayType } from './display.js';
import { createDisplaySampler } from './display-sampling.js';
import { applyControlState, controlsEqual, validateControlState } from './control-state.js';
import {
  compileDefinitionTopology,
  computeHasFeedback,
  getDefinitionCompactSchema,
  getDefinitionStaticTables,
  readPortSpecValue
} from './definition-topology.js';
import { netConnectionSignature } from './topology-signature.js';
import { freezeTrustedNode, isSealedEvaluation, sealEvaluation } from './readonly-evaluation.js';
export { getDefinitionCompactSchema, getDefinitionStaticTables };
// Breadth-first digital simulation. All pending components read one boundary
// snapshot, then commit together; static fixed-point analysis never participates.
//
// CUSTOM instances are atomic outer components: one frontier entry counts as
// one gate evaluation, while their internal circuit runs through the same
// evaluateDynamic loop with its own independent budgets and inherited history.
import { COMPONENT_PINS, PLUG4_TYPE, componentPins, isPassivePin } from './geometry.js';
import { romByteAt } from './rom.js';
import { buildNets } from './nets.js';
import {
  bindingNetId,
  definitionBuilt,
  externalInputsForInstance,
  getDefinition,
  inputPorts,
  outputPorts,
  portValue
} from './ports.js';

export const DEFAULT_DYNAMIC_LIMITS = Object.freeze({
  gateEvalBudget: 200000,
  roundBudget: 10000,
  historyBudget: 8 * 1024 * 1024
});
const GATES = new Set(['NOT', 'AND', 'OR', 'DELAY', 'ROM', 'KEYBOARD8']);
const EMPTY_OBJECT = sealEvaluation({});
const EMPTY_ARRAY = sealEvaluation([]);
const ZERO_EVAL_PROFILE = freezeTrustedNode({ gateEvals: 0, timeMs: 0, transitions: 0 });
const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const bit = value => value === 1 ? 1 : 0;

function isCustom(component) {
  return Boolean(component && component.type === 'CUSTOM');
}

function isGate(component) {
  return Boolean(component) && (GATES.has(component.type) || isCustom(component));
}

function romAddressFromPins(pinValue, id) {
  return bit(pinValue[id + ':a0']) |
    (bit(pinValue[id + ':a1']) << 1) |
    (bit(pinValue[id + ':a2']) << 2) |
    (bit(pinValue[id + ':a3']) << 3) |
    (bit(pinValue[id + ':a4']) << 4) |
    (bit(pinValue[id + ':a5']) << 5) |
    (bit(pinValue[id + ':a6']) << 6) |
    (bit(pinValue[id + ':a7']) << 7);
}

function romOutputByteFromPins(pinValue, id) {
  return bit(pinValue[id + ':d0']) |
    (bit(pinValue[id + ':d1']) << 1) |
    (bit(pinValue[id + ':d2']) << 2) |
    (bit(pinValue[id + ':d3']) << 3) |
    (bit(pinValue[id + ':d4']) << 4) |
    (bit(pinValue[id + ':d5']) << 5) |
    (bit(pinValue[id + ':d6']) << 6) |
    (bit(pinValue[id + ':d7']) << 7);
}

function clone(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function compactFailure(result) {
  if (!result) {
    return null;
  }
  // A runtime failure is a frozen diagnostic boundary, distinct from the
  // instance's last committed `internal` state. Keep its full attempted
  // evaluation so the UI can inspect each real layer without replaying it.
  // The evaluation already contains exactly one nested failure chain and no
  // circuit copy; do not wrap it in a second evaluation/failure tree.
  if (result.ok === true && (result.status === 'oscillating' || result.status === 'budget')) {
    return { ...result };
  }
  const compact = {
    status: result.status,
    reason: result.reason,
    pending: result.pending,
    stats: result.stats
  };
  if (result.failure) {
    compact.failure = result.failure;
  }
  return compact;
}

const childSignatureCache = new WeakMap();

function outputVectorSignature(evaluation, definition, definitions, compiled) {
  if (compiled) {
    let out = '';
    const specs = compiled.outputPortSpecs;
    for (let i = 0; i < specs.length; i += 1) {
      out += readPortSpecValue(evaluation, specs[i]);
    }
    return out;
  }
  const built = definitionBuilt(definition, definitions);
  return outputPorts(definition).map(function (port) {
    return portValue(evaluation, definition, port, built);
  }).join('');
}

// Semantic signature contains only logic state: outputs, pending frontier and
// nested instance state. Stats, traces, call counts and timing are excluded.
function semanticSignatureWithCycle(evaluation, state, definitions, stack, compiled) {
  const seen = stack || new Set();
  const ids = compiled ? compiled.ids : Object.keys(state.components).sort();
  let hitCycle = false;
  let head = '';
  const pendingArr = evaluation.pending || [];
  const pendingLen = pendingArr.length;
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    const component = state.components[id];
    if (isCustom(component)) {
      const entry = evaluation.internal && evaluation.internal[id];
      if (!entry || seen.has(entry.definitionId)) {
        if (entry && seen.has(entry.definitionId)) hitCycle = true;
        head += 'C';
      } else {
        const definition = getDefinition(definitions, entry.definitionId);
        if (!definition) {
          head += '?';
        } else {
          const sub = customEntrySignature(entry, definition, definitions, seen);
          if (sub.hitCycle) hitCycle = true;
          head += 'C' + sub.signature;
        }
      }
    } else if (component.type === 'GAMEPAD8' || component.type === 'KEYBOARD8') {
      head += JSON.stringify(evaluation.devices[id]);
    } else if (component.type === 'TOGGLE4') {
      const pv = evaluation.pinValue;
      head += '' + pv[id + ':out0'] + pv[id + ':out1'] + pv[id + ':out2'] + pv[id + ':out3'];
    } else if (component.type === 'ROM') {
      const pv = evaluation.pinValue;
      head += '' + pv[id + ':d0'] + pv[id + ':d1'] + pv[id + ':d2'] + pv[id + ':d3'] +
        pv[id + ':d4'] + pv[id + ':d5'] + pv[id + ':d6'] + pv[id + ':d7'];
    } else {
      head += own(evaluation.componentOutput, id) ? evaluation.componentOutput[id] : '-';
    }
  }
  let tail = '|';
  if (pendingLen === 0) {
    tail += '0'.repeat(ids.length);
  } else {
    for (let i = 0; i < ids.length; i += 1) {
      tail += pendingArr.indexOf(ids[i]) !== -1 ? '1' : '0';
    }
  }
  return { signature: head + tail, hitCycle };
}

function customEntrySignature(entry, definition, definitions, seen) {
  let byDef = childSignatureCache.get(entry.evaluation);
  if (byDef && byDef.has(definition)) {
    return { signature: byDef.get(definition), hitCycle: false };
  }
  const nextSeen = new Set(seen);
  nextSeen.add(entry.definitionId);
  const compiled = compileDefinitionTopology(definition, definitions);
  const inner = semanticSignatureWithCycle(entry.evaluation, definition.circuit, definitions, nextSeen, compiled);
  const signature = outputVectorSignature(entry.evaluation, definition, definitions, compiled) + '/' + inner.signature;
  if (!inner.hitCycle && entry.evaluation && typeof entry.evaluation === 'object') {
    if (!byDef) {
      byDef = new Map();
      childSignatureCache.set(entry.evaluation, byDef);
    }
    byDef.set(definition, signature);
  }
  return { signature, hitCycle: inner.hitCycle };
}

function initialInnerEvaluation(definition, shareStaticTables) {
  if (!definition || !definition.initialEvaluation) {
    return null;
  }
  if (shareStaticTables && isSealedEvaluation(definition.initialEvaluation)) {
    return definition.initialEvaluation;
  }
  return clone(definition.initialEvaluation);
}

// Diagnostic-only graph: a feedback connection is active only when its actual
// driver pin changed during the repeated period. Iterative Kosaraju avoids a
// call-stack limit on large circuits. Neither this graph nor its result is read
// by the simulator, state signature, or budget accounting.
function oscillatingFeedback(built, lastChangedRound, startRound) {
  const adjacency = new Map(), reverse = new Map();
  const activeNets = [];
  function node(id) {
    if (!adjacency.has(id)) {
      adjacency.set(id, new Set());
      reverse.set(id, new Set());
    }
  }
  for (const net of built.nets) {
    const driver = net.driverPins[0];
    if (!driver || !(lastChangedRound.get(driver.componentId + ':' + driver.pinId) > startRound)) continue;
    const from = driver.componentId;
    node(from);
    const targets = net.pins.filter(pin => pin.dir === 'in').map(pin => pin.componentId);
    for (const to of targets) {
      node(to);
      adjacency.get(from).add(to);
      reverse.get(to).add(from);
    }
    activeNets.push({ id: net.id, from, targets });
  }
  const seen = new Set(), order = [];
  for (const root of adjacency.keys()) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack = [{ id: root, next: adjacency.get(root).values() }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = top.next.next();
      if (next.done) {
        order.push(top.id);
        stack.pop();
      } else if (!seen.has(next.value)) {
        seen.add(next.value);
        stack.push({ id: next.value, next: adjacency.get(next.value).values() });
      }
    }
  }
  const groups = new Map(), cyclic = new Set(), componentIds = [];
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const root = order[i];
    if (groups.has(root)) continue;
    const members = [], stack = [root];
    groups.set(root, root);
    while (stack.length) {
      const id = stack.pop();
      members.push(id);
      for (const predecessor of reverse.get(id)) {
        if (!groups.has(predecessor)) {
          groups.set(predecessor, root);
          stack.push(predecessor);
        }
      }
    }
    if (members.length > 1 || adjacency.get(root).has(root)) {
      cyclic.add(root);
      for (const id of members) componentIds.push(id);
    }
  }
  const netIds = activeNets.filter(net => cyclic.has(groups.get(net.from)) &&
    net.targets.some(to => groups.get(to) === groups.get(net.from))).map(net => net.id);
  return { componentIds: componentIds.sort(), netIds: netIds.sort() };
}

// Short feedback runs often have large nested signatures but different local
// outputs or frontiers. Avoid hashing the whole subtree for these few rounds.
// Bound linear lookup, then index the entire history for longer cycles.
const SHORT_HISTORY_LIMIT = 8;

function findShortCycle(history, current) {
  for (let i = 0; i < history.length; i += 1) {
    const previous = history[i];
    // Only equally long prefixes can rule out equality. Always confirm a
    // match with the full signature, including children, devices and events.
    if (previous.prefix.length === current.prefix.length && previous.prefix !== current.prefix) continue;
    if (previous.signature === current.signature) return i;
  }
  return undefined;
}

function buildRoundSignature(
  ids, state, componentOutput, pinValue, pending, hasToggle4, hasRom,
  hasCustom, customIds, internal, compiled, definitions, emptySeen
) {
  let sigHead = '';
  if (!hasToggle4 && !hasRom) {
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      sigHead += own(componentOutput, id) ? componentOutput[id] : '-';
    }
  } else {
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const type = state.components[id].type;
      if (type === 'TOGGLE4') {
        sigHead += '' + pinValue[id + ':out0'] + pinValue[id + ':out1'] +
          pinValue[id + ':out2'] + pinValue[id + ':out3'];
      } else if (type === 'ROM') {
        sigHead += '' + pinValue[id + ':d0'] + pinValue[id + ':d1'] +
          pinValue[id + ':d2'] + pinValue[id + ':d3'] +
          pinValue[id + ':d4'] + pinValue[id + ':d5'] +
          pinValue[id + ':d6'] + pinValue[id + ':d7'];
      } else {
        sigHead += own(componentOutput, id) ? componentOutput[id] : '-';
      }
    }
  }
  let sigPending = '|';
  for (let i = 0; i < ids.length; i += 1) {
    sigPending += pending.has(ids[i]) ? '1' : '0';
  }
  const prefix = sigHead + sigPending;
  let signature = prefix;
  if (hasCustom) {
    let sigCustom = '|';
    for (let i = 0; i < customIds.length; i += 1) {
      if (i > 0) sigCustom += '|';
      const id = customIds[i];
      const entry = internal[id];
      if (!entry) {
        sigCustom += '-';
        continue;
      }
      const definition = compiled
        ? compiled.customSpecById.get(id).definition
        : getDefinition(definitions, entry.definitionId);
      if (!definition) {
        sigCustom += '?';
        continue;
      }
      sigCustom += customEntrySignature(entry, definition, definitions, emptySeen).signature;
    }
    signature += sigCustom;
  }
  return { prefix, signature };
}

function mergeEvalProfileNode(target, source) {
  if (!target) return source;
  const gateEvals = target.gateEvals + source.gateEvals;
  const timeMs = target.timeMs + source.timeMs;
  const transitions = target.transitions + source.transitions;
  const tChildren = target.children;
  const sChildren = source.children;
  if (!tChildren && !sChildren) return { gateEvals, timeMs, transitions };
  const children = {};
  if (tChildren) {
    for (const id of Object.keys(tChildren)) children[id] = tChildren[id];
  }
  if (sChildren) {
    for (const id of Object.keys(sChildren)) {
      children[id] = mergeEvalProfileNode(children[id], sChildren[id]);
    }
  }
  return { gateEvals, timeMs, transitions, children };
}

function freezeEvalProfile(node) {
  if (!node || isSealedEvaluation(node)) return node;
  if (node.children) {
    for (const id of Object.keys(node.children)) {
      freezeEvalProfile(node.children[id]);
    }
    freezeTrustedNode(node.children);
  }
  return freezeTrustedNode(node);
}

export function getEvalProfile(evaluation, path) {
  let node = evaluation && evaluation.evalProfile;
  if (!node || typeof node.gateEvals !== 'number' || typeof node.timeMs !== 'number') return null;
  if (Array.isArray(path)) {
    for (let i = 0; i < path.length; i += 1) {
      const children = node.children;
      if (!children || !own(children, path[i])) return ZERO_EVAL_PROFILE;
      node = children[path[i]];
      if (!node || typeof node.gateEvals !== 'number' || typeof node.timeMs !== 'number') {
        return ZERO_EVAL_PROFILE;
      }
    }
  }
  return node;
}

export function getGateEvalCount(evaluation, path) {
  const profile = getEvalProfile(evaluation, path);
  return profile ? profile.gateEvals : 0;
}

export function getEvalTimeCost(evaluation, path) {
  const profile = getEvalProfile(evaluation, path);
  return profile ? profile.timeMs : 0;
}

export function getTransitionCount(evaluation, path) {
  return getEvalProfile(evaluation, path)?.transitions ?? 0;
}

// Caller-supplied sealed entries may have extra fields. Only reuse wrappers
// created and sealed here; a later frontier commit replaces the whole entry.
const reusableCustomEntries = new WeakSet();

function initialCustomEntry(definitionId, evaluation, previous, canReuse) {
  if (canReuse && reusableCustomEntries.has(previous)) return previous;
  const entry = { definitionId, evaluation };
  if (previous?.controlState !== undefined) entry.controlState = previous.controlState;
  return entry;
}

// Only stable engine-created tables from the same compiled topology enter
// these bounded caches. Never use a caller-provided previous object as a source.
const sealedTables = new WeakMap();

function sealStats(stats, slots) {
  // The index only selects a candidate. Compare every field before sharing.
  const slot = (stats.rounds * 17 + stats.gateEvals * 7 + stats.outputChanges * 3 +
    stats.peakPending + stats.historyBytes) & 63;
  const old = slots[slot];
  if (old && old.rounds === stats.rounds && old.gateEvals === stats.gateEvals &&
      old.outputChanges === stats.outputChanges && old.events === stats.events &&
      old.historyBytes === stats.historyBytes && old.peakPending === stats.peakPending &&
      old.hasFeedback === stats.hasFeedback) return old;
  slots[slot] = freezeTrustedNode(stats);
  return slots[slot];
}

const SMALL_TABLE_MAX_KEYS = 8;
const MEDIUM_TABLE_MAX_KEYS = 16;
const MEDIUM_TABLE_MAX_ENTRIES = 256;

function createTableStore(ids) {
  if (ids.length <= SMALL_TABLE_MAX_KEYS) return [];
  if (ids.length <= MEDIUM_TABLE_MAX_KEYS) return new Map();
  return null;
}

// Private order from the first engine-created dictionary, never a public
// schema. Check the exact key sequence even on later calls with this topology.
// A mismatch or a non-bit input falls back without touching the cache.
function sealSmallTable(table, ids, store) {
  if (!store) return freezeTrustedNode(table);
  let index = 0, count = 0;
  for (const key in table) {
    if (key !== ids[count++] || !own(table, key)) return freezeTrustedNode(table);
    const value = table[key];
    if (value !== 0 && value !== 1) return freezeTrustedNode(table);
    index = (index << 1) | value;
  }
  if (count !== ids.length) return freezeTrustedNode(table);
  if (ids.length <= SMALL_TABLE_MAX_KEYS) {
    return store[index] ??= freezeTrustedNode(table);
  }
  const cached = store.get(index);
  if (cached) return cached;
  const frozen = freezeTrustedNode(table);
  if (store.size >= MEDIUM_TABLE_MAX_ENTRIES) {
    store.delete(store.keys().next().value);
  }
  store.set(index, frozen);
  return frozen;
}

function sealStableEvaluationResult(result, hasCustom, compiled, fixedBindings) {
  if (compiled) {
    let cache = sealedTables.get(compiled);
    if (!cache) {
      const outputIds = Object.keys(result.componentOutput);
      cache = {
        stats: [],
        outputIds,
        outputs: createTableStore(outputIds),
        pinIds: null,
        pins: null,
        netIds: null,
        nets: null
      };
      sealedTables.set(compiled, cache);
    }
    result.componentOutput = sealSmallTable(result.componentOutput, cache.outputIds, cache.outputs);
    result.stats = sealStats(result.stats, cache.stats);
    if (fixedBindings && !result.devices) {
      if (!cache.pinIds) {
        cache.pinIds = Object.keys(result.pinValue);
        cache.pins = createTableStore(cache.pinIds);
      }
      result.pinValue = sealSmallTable(result.pinValue, cache.pinIds, cache.pins);

      if (!cache.netIds) {
        cache.netIds = Object.keys(result.netValue);
        cache.nets = createTableStore(cache.netIds);
      }
      result.netValue = sealSmallTable(result.netValue, cache.netIds, cache.nets);
    } else {
      freezeTrustedNode(result.pinValue);
      freezeTrustedNode(result.netValue);
    }
  } else {
    freezeTrustedNode(result.componentOutput);
    freezeTrustedNode(result.stats);
    freezeTrustedNode(result.pinValue);
    freezeTrustedNode(result.netValue);
  }
  freezeTrustedNode(result.componentTypes);
  freezeTrustedNode(result.lampOn);
  freezeTrustedNode(result.inputDrivers);
  freezeTrustedNode(result.inputConnections);
  freezeTrustedNode(result.pending);
  if (result.evalProfile) freezeEvalProfile(result.evalProfile);
  if (result.devices) sealEvaluation(result.devices);
  if (result.displays) sealEvaluation(result.displays);
  if (hasCustom) {
    const internal = result.internal;
    for (const id of Object.keys(internal)) {
      const entry = internal[id];
      if (isSealedEvaluation(entry)) continue;
      if (isSealedEvaluation(entry.evaluation) && entry.controlState === undefined) {
        freezeTrustedNode(entry);
      } else {
        sealEvaluation(entry);
      }
      reusableCustomEntries.add(entry);
    }
    freezeTrustedNode(internal);
  }
  return freezeTrustedNode(result);
}

export function evaluateDynamic(state, previous, limits, options) {
  const opts = options || {};
  const profiling = opts.profile === true;
  const profileStart = profiling ? nowMs() : 0;
  const definitions = opts.definitions;
  if (!opts._controlStateValidated && !validateControlState(opts.controlState, state, definitions)) {
    return {ok:false,reason:"INVALID_INSTANCE_CONTROL"};
  }
  const shareStaticTables = opts.shareStaticTables === true;
  const sealResult = opts.sealResult === true;
  const compiled = opts._compiledDefinition && opts.includeBarePins === true
    ? compileDefinitionTopology(opts._compiledDefinition, definitions)
    : null;
  state = applyControlState(state, opts.controlState);
  const includeBarePins = opts.includeBarePins === true;
  let bounds = DEFAULT_DYNAMIC_LIMITS;
  if (limits) {
    bounds = Object.assign({}, DEFAULT_DYNAMIC_LIMITS, limits);
    for (const key of Object.keys(DEFAULT_DYNAMIC_LIMITS)) {
      if (!Number.isFinite(bounds[key]) || bounds[key] < 0) throw new Error('Invalid dynamic budget: ' + key);
    }
  }
  // 顶层只复用连接，动态值仍来自本轮 state 和上一轮求值。
  const built = compiled?.built ??
    opts.topologyCache?.get(state, definitions, includeBarePins).built ??
    buildNets(state, { definitions, includeBarePins });
  if (!compiled && built.nets.some(net => net.driverPins.length > 1)) return { ok: false, reason: 'SECOND_DRIVER' };
  const netsById = compiled ? compiled.netsById : new Map(built.nets.map(net => [net.id, net]));
  const ids = compiled ? compiled.ids : Object.keys(state.components).sort();
  const gates = compiled ? compiled.gates : ids.filter(id => isGate(state.components[id]));
  const hasCustom = compiled ? compiled.hasCustom : ids.some(id => isCustom(state.components[id]));
  const componentOutput = (sealResult && compiled && compiled.outIds.length === 0) ? EMPTY_OBJECT : {};
  const pinValue = {};
  const netValue = {};
  const lampOn = (sealResult && compiled && compiled.lampIds.length === 0) ? EMPTY_OBJECT : {};
  const componentTypes = compiled
    ? (shareStaticTables ? compiled.staticComponentTypes : { ...compiled.staticComponentTypes })
    : {};
  const inputDrivers = compiled
    ? (shareStaticTables ? compiled.staticInputDrivers : { ...compiled.staticInputDrivers })
    : {};
  const inputConnections = compiled
    ? (shareStaticTables ? compiled.staticInputConnections : { ...compiled.staticInputConnections })
    : {};
  const internal = {};
  let displayIds = compiled?.displayIds;
  const old = previous || {};
  const oldInternal = old.internal && typeof old.internal === 'object' ? old.internal : {};
  const pending = new Set();
  if (old.pending && old.pending.length > 0) {
    for (let i = 0; i < old.pending.length; i += 1) {
      const pid = old.pending[i];
      if (state.components[pid] && isGate(state.components[pid])) pending.add(pid);
    }
  }
  let devices;
  let events;
  if (opts.deviceEvents !== undefined) {
    const invalid = { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
    if (!Array.isArray(opts.deviceEvents)) return invalid;
    for (const event of opts.deviceEvents) {
      if (!Array.isArray(event?.path) || !event.path.length) return invalid;
      let circuit = state;
      for (let i = 0; i < event.path.length; i++) {
        const id = event.path[i];
        if (typeof id !== 'string' || !circuit || !own(circuit.components, id)) return invalid;
        const target = circuit.components[id];
        if (i < event.path.length - 1) {
          if (!isCustom(target)) return invalid;
          circuit = getDefinition(definitions, target.definitionId)?.circuit;
        } else if (target.type === 'GAMEPAD8') {
          if (!Number.isInteger(event.mask) || event.mask < 0 || event.mask > 255) return invalid;
        } else if (target.type !== 'KEYBOARD8' || !Number.isInteger(event.byte) ||
                   event.byte < 0 || event.byte > 127) return invalid;
      }
      const [id, ...path] = event.path;
      events ??= new Map();
      if (!events.has(id)) events.set(id, []);
      events.get(id).push({ path, byte: event.byte, mask: event.mask });
      if (isGate(state.components[id])) pending.add(id);
    }
  }
  function initializeDevice(id, type) {
    const previousDevice = old.componentTypes?.[id] === type && old.devices?.[id];
    let device;
    if (type === 'GAMEPAD8') {
      device = { mask: events?.get(id)?.at(-1)?.mask ?? previousDevice?.mask ?? 0 };
      events?.delete(id);
    } else {
      device = previousDevice
        ? (sealResult && isSealedEvaluation(previousDevice)
          ? previousDevice
          : { queue: previousDevice.queue.slice(), prevAck: previousDevice.prevAck })
        : { queue: [], prevAck: 0 };
      pinValue[id + ':ready'] = Number(device.queue.length > 0);
      for (const key of [id + ':ack', id + ':clr']) {
        pinValue[key] = 0;
        if (!compiled) {
          inputDrivers[key] = null;
          inputConnections[key] = null;
        }
      }
    }
    (devices ??= {})[id] = device;
    const data = deviceData(device);
    for (let i = 0; i < 8; i++) pinValue[id + ':d' + i] = (data >>> i) & 1;
  }
  const consumers = compiled ? compiled.consumers : new Map();
  const netsByDriver = compiled ? compiled.netsByDriver : new Map();
  const stats = { rounds: 0, gateEvals: 0, events: 0, outputChanges: 0, peakPending: 0, historyBytes: 0 };
  let totalGateEvals = 0;
  let transitions = 0;
  let childProfiles = null;
  const tracing = opts.trace === true;
  const trace = tracing ? [] : undefined;
  const defStack = opts._sharedDefStack || (opts.definitionStack ? opts.definitionStack.slice() : []);

  if (compiled) {
    const specs = compiled.componentSpecs;
    const oldTypes = old.componentTypes;
    const oldOut = old.componentOutput;
    const sameTypes = oldTypes === componentTypes;
    for (let i = 0; i < specs.length; i += 1) {
      const spec = specs[i];
      const id = spec.id;
      const component = state.components[id];
      if (spec.kind === 'keyboard' || spec.kind === 'gamepad') {
        initializeDevice(id, component.type);
        continue;
      }
      if (spec.kind === 'custom') {
        const definition = spec.definition;
        const inheritedEntry = oldInternal[id];
        const inherited = Boolean(
          inheritedEntry &&
          inheritedEntry.definitionId === spec.definitionId &&
          inheritedEntry.evaluation &&
          inheritedEntry.evaluation.ok === true &&
          inheritedEntry.evaluation.status === 'stable' &&
          Array.isArray(inheritedEntry.evaluation.pending) &&
          inheritedEntry.evaluation.pending.length === 0
        );
        const innerEvaluation = inherited
          ? inheritedEntry.evaluation
          : initialInnerEvaluation(definition, shareStaticTables);
        if (!innerEvaluation) {
          return { ok: false, reason: 'INVALID_DEFINITION', detail: spec.definitionId + ':initialEvaluation' };
        }
        if (component.controlState !== undefined &&
            !validateControlState(component.controlState, definition.circuit, definitions)) {
          return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
        }
        const sameControls = controlsEqual(component.controlState, inheritedEntry && inheritedEntry.controlState);
        internal[id] = initialCustomEntry(spec.definitionId, innerEvaluation, inheritedEntry,
          sealResult && inherited && sameControls);
        if (!sameControls) pending.add(id);
        const outSpecs = spec.outPortSpecs;
        for (let j = 0; j < outSpecs.length; j += 1) {
          const op = outSpecs[j];
          pinValue[op.key] = readPortSpecValue(innerEvaluation, op);
        }
        const inSpecs = spec.inPortSpecs;
        for (let j = 0; j < inSpecs.length; j += 1) {
          pinValue[inSpecs[j].key] = 0;
        }
        if (!inherited) pending.add(id);
        continue;
      }
      if (spec.kind === 'toggle4') {
        const outKeys = spec.outKeys;
        const bits = component.bits;
        pinValue[outKeys[0]] = bits[0] ? 1 : 0;
        pinValue[outKeys[1]] = bits[1] ? 1 : 0;
        pinValue[outKeys[2]] = bits[2] ? 1 : 0;
        pinValue[outKeys[3]] = bits[3] ? 1 : 0;
        continue;
      }
      if (spec.kind === 'rom') {
        const oldPv = old.pinValue;
        const outKeys = spec.outKeys;
        const inKeys = spec.inKeys;
        const inherited = Boolean(
          (sameTypes || (oldTypes && oldTypes[id] === 'ROM')) &&
          oldPv &&
          own(oldPv, outKeys[0]) && own(oldPv, outKeys[1]) &&
          own(oldPv, outKeys[2]) && own(oldPv, outKeys[3]) &&
          own(oldPv, outKeys[4]) && own(oldPv, outKeys[5]) &&
          own(oldPv, outKeys[6]) && own(oldPv, outKeys[7])
        );
        for (let j = 0; j < 8; j += 1) {
          pinValue[inKeys[j]] = 0;
          pinValue[outKeys[j]] = inherited ? bit(oldPv[outKeys[j]]) : 0;
        }
        if (!inherited) pending.add(id);
        continue;
      }
      if (spec.kind === 'lamp') {
        pinValue[spec.inKey] = 0;
        continue;
      }
      if (spec.kind === 'observer') {
        const inKeys = spec.inKeys;
        for (let j = 0; j < inKeys.length; j += 1) {
          pinValue[inKeys[j]] = 0;
        }
        continue;
      }
      if (spec.kind === 'gate') {
        const inherited = Boolean((sameTypes || (oldTypes && oldTypes[id] === spec.type)) && oldOut && own(oldOut, id));
        const val = inherited ? bit(oldOut[id]) : 0;
        componentOutput[id] = val;
        if (!inherited) pending.add(id);
        const inKeys = spec.inKeys;
        for (let j = 0; j < inKeys.length; j += 1) {
          pinValue[inKeys[j]] = 0;
        }
        pinValue[spec.outKey] = val;
        continue;
      }
      // source: CONST1 / TOGGLE / BUTTON / CLOCK
      const val = spec.type === 'CONST1' ? 1 : (component.on ? 1 : 0);
      componentOutput[id] = val;
      pinValue[spec.outKey] = val;
    }

    const netEntries = compiled.netEntries;
    for (let i = 0; i < netEntries.length; i += 1) {
      const ne = netEntries[i];
      const value = ne.driverKey !== null ? bit(pinValue[ne.driverKey]) : 0;
      netValue[ne.id] = value;
      const pks = ne.pinKeys;
      for (let j = 0; j < pks.length; j += 1) {
        pinValue[pks[j]] = value;
      }
    }
  } else {
    for (const id of ids) {
      const component = state.components[id];
      const pins = componentPins(component, definitions);
      if (!pins) {
        return {
          ok: false,
          reason: isCustom(component) ? 'INVALID_DEFINITION' : 'ILLEGAL_GEOMETRY',
          detail: isCustom(component) ? component.definitionId : component.type
        };
      }
      componentTypes[id] = component.type;
      if (isDisplayType(component.type)) (displayIds ??= []).push(id);

      if (isCustom(component)) {
        const definition = getDefinition(definitions, component.definitionId);
        if (!definition) {
          return { ok: false, reason: 'INVALID_DEFINITION', detail: component.definitionId };
        }
        const inheritedEntry = oldInternal[id];
        const inherited = Boolean(
          inheritedEntry &&
          inheritedEntry.definitionId === component.definitionId &&
          inheritedEntry.evaluation &&
          inheritedEntry.evaluation.ok === true &&
          inheritedEntry.evaluation.status === 'stable' &&
          Array.isArray(inheritedEntry.evaluation.pending) &&
          inheritedEntry.evaluation.pending.length === 0
        );
        const innerEvaluation = inherited
          ? inheritedEntry.evaluation
          : initialInnerEvaluation(definition, shareStaticTables);
        if (!innerEvaluation) {
          return { ok: false, reason: 'INVALID_DEFINITION', detail: component.definitionId + ':initialEvaluation' };
        }
        if (!validateControlState(component.controlState, definition.circuit, definitions)) return {ok:false,reason:"INVALID_INSTANCE_CONTROL"};
        const sameControls = controlsEqual(component.controlState, inheritedEntry?.controlState);
        internal[id] = initialCustomEntry(component.definitionId, innerEvaluation, inheritedEntry,
          sealResult && inherited && sameControls);
        if (!sameControls) pending.add(id);
        const definitionNets = definitionBuilt(definition, definitions);
        for (const port of outputPorts(definition)) {
          pinValue[id + ':' + port.id] = portValue(innerEvaluation, definition, port, definitionNets);
        }
        for (const port of inputPorts(definition)) {
          const key = id + ':' + port.id;
          pinValue[key] = 0;
          inputDrivers[key] = null;
          inputConnections[key] = null;
        }
        if (!inherited) {
          pending.add(id);
        }
        continue;
      }

      if (component.type === 'GAMEPAD8' || component.type === 'KEYBOARD8') {
        initializeDevice(id, component.type);
        continue;
      }
      if (component.type === 'TOGGLE4') {
        for (let index = 0; index < 4; index += 1) {
          pinValue[id + ':out' + index] = component.bits[index] ? 1 : 0;
        }
        continue;
      }

      if (component.type === 'ROM') {
        const oldPv = old.pinValue;
        const inherited = Boolean(
          old.componentTypes && old.componentTypes[id] === 'ROM' &&
          oldPv &&
          own(oldPv, id + ':d0') && own(oldPv, id + ':d1') &&
          own(oldPv, id + ':d2') && own(oldPv, id + ':d3') &&
          own(oldPv, id + ':d4') && own(oldPv, id + ':d5') &&
          own(oldPv, id + ':d6') && own(oldPv, id + ':d7')
        );
        for (let bitIndex = 0; bitIndex < 8; bitIndex += 1) {
          const inKey = id + ':a' + bitIndex;
          pinValue[inKey] = 0;
          inputDrivers[inKey] = null;
          inputConnections[inKey] = null;
          const outKey = id + ':d' + bitIndex;
          pinValue[outKey] = inherited ? bit(oldPv[outKey]) : 0;
        }
        if (!inherited) pending.add(id);
        continue;
      }

      if (component.type === PLUG4_TYPE) {
        continue;
      }
      const inherited = old.componentTypes && old.componentTypes[id] === component.type &&
        old.componentOutput && own(old.componentOutput, id);
      if (component.type === 'CONST1') componentOutput[id] = 1;
      else if (component.type === 'TOGGLE' || component.type === 'BUTTON' ||
               component.type === 'CLOCK') {
        componentOutput[id] = component.on ? 1 : 0;
      } else if (GATES.has(component.type)) {
        componentOutput[id] = inherited ? bit(old.componentOutput[id]) : 0;
        if (!inherited) pending.add(id);
      }
      for (const pin of pins) {
        if (isPassivePin(pin)) continue;
        const key = id + ':' + pin.id;
        pinValue[key] = pin.dir === 'out' ? componentOutput[id] : 0;
        if (pin.dir === 'in') {
          inputDrivers[key] = null;
          inputConnections[key] = null;
        }
      }
    }

    for (const net of built.nets) {
      const driver = net.driverPins[0];
      const driverKey = driver ? driver.componentId + ':' + driver.pinId : null;
      const value = driver ? bit(pinValue[driverKey]) : 0;
      netValue[net.id] = value;
      if (driver) {
        if (!netsByDriver.has(driverKey)) netsByDriver.set(driverKey, []);
        netsByDriver.get(driverKey).push(net);
      }
      // Endpoints, rather than geometry/net representative id, identify topology edits.
      const connection = netConnectionSignature(state, net);
      for (const pin of net.pins) {
        const key = pin.componentId + ':' + pin.pinId;
        pinValue[key] = value;
        if (pin.dir === 'in') {
          inputDrivers[key] = driverKey;
          inputConnections[key] = connection;
          if (driver) {
            if (!consumers.has(driverKey)) consumers.set(driverKey, []);
            consumers.get(driverKey).push({ key, id: pin.componentId });
          }
        }
      }
    }
  }

  // External boundary inputs for an inner definition are applied after normal
  // nets. They may only drive nets with no internal driver.
  let fixedBindings = true;
  const extInputs = opts.externalInputs;
  if (extInputs && extInputs.length > 0) {
    for (let i = 0; i < extInputs.length; i += 1) {
      const entry = extInputs[i];
      const value = bit(entry.value);
      if (compiled) {
        const pre = compiled.externalBindings.get(entry.portId);
        if (pre) {
          if (pre.pinKey !== null) pinValue[pre.pinKey] = value;
          if (pre.netId !== undefined) {
            netValue[pre.netId] = value;
            const pks = pre.pinKeys;
            for (let j = 0; j < pks.length; j += 1) {
              pinValue[pks[j]] = value;
            }
          }
          continue;
        }
        fixedBindings = false;
      }
      const netId = bindingNetId(built, entry.binding);
      const net = netId === undefined ? null : netsById.get(netId);
      if (entry.binding && entry.binding.kind === 'pin') {
        const key = entry.binding.componentId + ':' + entry.binding.pinId;
        if (Object.prototype.hasOwnProperty.call(pinValue, key)) {
          pinValue[key] = value;
        }
        const pin = net && net.pins.find(function (candidate) {
          return candidate.componentId === entry.binding.componentId &&
            candidate.pinId === entry.binding.pinId;
        });
        if (pin && pin.dir === 'in') {
          inputDrivers[key] = 'external:' + entry.portId;
          inputConnections[key] = 'external:' + entry.portId;
        }
      }
      if (netId === undefined) {
        continue;
      }
      if (net && net.driverPins.length > 0) {
        return {
          ok: false,
          reason: 'INVALID_DEFINITION',
          detail: 'external input port drives a net with an internal driver: ' + entry.portId
        };
      }
      netValue[netId] = value;
      if (net) {
        for (const pin of net.pins) {
          const key = pin.componentId + ':' + pin.pinId;
          pinValue[key] = value;
          if (pin.dir === 'in') {
            inputDrivers[key] = 'external:' + entry.portId;
            inputConnections[key] = 'external:' + entry.portId;
          }
        }
      }
    }
  }

  // Rewiring to an already-high ACK establishes a baseline without a read.
  if (devices) {
    for (const id of Object.keys(devices)) {
      const key = id + ':ack';
      if (devices[id].queue && (!old.devices?.[id] || old.inputDrivers?.[key] !== inputDrivers[key])) {
        devices[id] = { ...devices[id], prevAck: pinValue[key] };
      }
    }
  }
  const sampler = displayIds?.length
    ? createDisplaySampler(displayIds, componentTypes, pinValue, inputDrivers, old, opts.displayObserver)
    : null;
  const oldPinValue = old.pinValue;
  const oldInputDrivers = old.inputDrivers;
  const oldInputConnections = old.inputConnections;
  const sameStaticTables = Boolean(
    oldPinValue &&
    oldInputDrivers === inputDrivers &&
    oldInputConnections === inputConnections
  );
  if (compiled) {
    for (let i = 0; i < gates.length; i += 1) {
      const id = gates[i];
      if (pending.has(id)) continue;
      const cSpec = compiled.customSpecById.get(id);
      if (cSpec) {
        if (!internal[id]) {
          pending.add(id);
          continue;
        }
        const inSpecs = cSpec.inPortSpecs;
        for (let j = 0; j < inSpecs.length; j += 1) {
          const key = inSpecs[j].key;
          if (sameStaticTables) {
            if (pinValue[key] !== oldPinValue[key]) {
              pending.add(id);
              break;
            }
          } else if (!oldPinValue || pinValue[key] !== oldPinValue[key] ||
                     !oldInputDrivers || inputDrivers[key] !== oldInputDrivers[key] ||
                     !oldInputConnections || inputConnections[key] !== oldInputConnections[key]) {
            pending.add(id);
            break;
          }
        }
        continue;
      }
      const gSpec = compiled.gateSpecById.get(id);
      const inKeys = gSpec.inKeys;
      for (let j = 0; j < inKeys.length; j += 1) {
        const key = inKeys[j];
        if (sameStaticTables) {
          if (pinValue[key] !== oldPinValue[key]) {
            pending.add(id);
            break;
          }
        } else if (!oldPinValue || pinValue[key] !== oldPinValue[key] ||
                   !oldInputDrivers || inputDrivers[key] !== oldInputDrivers[key] ||
                   !oldInputConnections || inputConnections[key] !== oldInputConnections[key]) {
          pending.add(id);
          break;
        }
      }
      if (!pending.has(id) && gSpec.kind === 'rom') {
        const addr = romAddressFromPins(pinValue, id);
        if (romByteAt(state.components[id].data, addr) !== romOutputByteFromPins(pinValue, id)) {
          pending.add(id);
        }
      }
    }
  } else {
    for (const id of gates) {
      const component = state.components[id];
      if (isCustom(component)) {
        const definition = getDefinition(definitions, component.definitionId);
        if (!definition || !internal[id]) {
          pending.add(id);
          continue;
        }
        for (const port of inputPorts(definition)) {
          const key = id + ':' + port.id;
          if (!oldPinValue || pinValue[key] !== oldPinValue[key] ||
              !oldInputDrivers || inputDrivers[key] !== oldInputDrivers[key] ||
              !oldInputConnections || inputConnections[key] !== oldInputConnections[key]) {
            pending.add(id);
            break;
          }
        }
        continue;
      }
      for (const pin of COMPONENT_PINS[component.type]) {
        if (pin.dir !== 'in') continue;
        const key = id + ':' + pin.id;
        if (!oldPinValue || pinValue[key] !== oldPinValue[key] ||
            !oldInputDrivers || inputDrivers[key] !== oldInputDrivers[key] ||
            !oldInputConnections || inputConnections[key] !== oldInputConnections[key]) pending.add(id);
      }
      if (!pending.has(id) && component.type === 'ROM') {
        const addr = romAddressFromPins(pinValue, id);
        if (romByteAt(component.data, addr) !== romOutputByteFromPins(pinValue, id)) {
          pending.add(id);
        }
      }
    }
  }

  const hasRom = compiled ? compiled.hasRom : ids.some(id => state.components[id].type === 'ROM');

  function snapshot(round, processed, changed) {
    if (tracing) {
      const entry = { round, pending: processed.slice(), changed: changed.slice(), componentOutput: Object.assign({}, componentOutput) };
      if (devices) entry.devices = { ...devices };
      if (hasCustom || hasRom || devices) entry.pinValue = Object.assign({}, pinValue);
      trace.push(entry);
    }
  }
  if (tracing) snapshot(0, Array.from(pending).sort(), []);

  // Acyclic circuits cannot repeat an event-driven state. Kahn only decides
  // whether history is necessary; it never changes round ordering or delay.
  const hasFeedback = compiled ? compiled.hasFeedback : computeHasFeedback(gates, consumers);
  // One entry per changing output, rather than a per-round trace/history.
  const lastChangedRound = hasFeedback ? new Map() : null;
  stats.hasFeedback = hasFeedback;
  let shortHistory = null;
  let seen = null;
  const emptySeen = hasFeedback && hasCustom ? new Set() : null;
  const customIds = hasFeedback && hasCustom
    ? (compiled ? compiled.customIds : ids.filter(id => isCustom(state.components[id])))
    : null;
  const hasToggle4 = compiled ? compiled.hasToggle4 : ids.some(id => state.components[id].type === 'TOGGLE4');
  let status = 'stable', cycle = null, failure = null;

  function publish(driverKey, value) {
    const nets = netsByDriver.get(driverKey);
    if (nets) {
      for (let i = 0; i < nets.length; i += 1) netValue[nets[i].id] = value;
    }
    const targets = consumers.get(driverKey);
    if (targets) {
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        pinValue[target.key] = value;
        if (isGate(state.components[target.id])) pending.add(target.id);
        else if (sampler) sampler.mark(target.id);
      }
    }
  }

  while (pending.size) {
    stats.peakPending = Math.max(stats.peakPending, pending.size);
    const frontier = pending.size === 1
      ? [pending.values().next().value]
      : Array.from(pending).sort();
    // Fixed-width bit frontier avoids ID spelling/length affecting budget decisions.
    // historyBytes counts UTF-16 signature payload, excluding JS Map overhead.
    let current, startRound;
    if (hasFeedback) {
      current = buildRoundSignature(
        ids, state, componentOutput, pinValue, pending, hasToggle4, hasRom,
        hasCustom, customIds, internal, compiled, definitions, emptySeen
      );
      if (devices) current.signature += JSON.stringify(Object.values(devices));
      if (events?.size) current.signature += '!';
      startRound = shortHistory ? findShortCycle(shortHistory, current) : seen?.get(current.signature);
    }
    if (startRound !== undefined) {
      status = 'oscillating';
      cycle = { startRound, period: stats.rounds - startRound };
      break;
    }
    if (stats.rounds >= bounds.roundBudget || stats.gateEvals + pending.size > bounds.gateEvalBudget ||
        (hasFeedback && stats.historyBytes + current.signature.length * 2 > bounds.historyBudget)) {
      status = 'budget';
      break;
    }
    if (hasFeedback) {
      if (seen) {
        seen.set(current.signature, stats.rounds);
      } else {
        shortHistory ??= [];
        shortHistory.push(current);
        if (shortHistory.length === SHORT_HISTORY_LIMIT) {
          seen = new Map();
          for (let i = 0; i < shortHistory.length; i += 1) seen.set(shortHistory[i].signature, i);
          shortHistory = null;
        }
      }
      stats.historyBytes += current.signature.length * 2;
    }

    const changed = [];
    let nextMetaIds = null;
    let nextMetaVals = null;
    let nextMetaOutKeys = null;
    let nextMultiOutKeys = null;
    let nextMultiOutVals = null;
    let nextDevices;
    let nextCustomList = null;
    // All reads happen before any writes. No identity, position, or queue priority.
    for (let f = 0; f < frontier.length; f += 1) {
      const id = frontier[f];
      const component = state.components[id];
      if (isCustom(component)) {
        const cSpec = compiled ? compiled.customSpecById.get(id) : null;
        const definition = cSpec ? cSpec.definition : getDefinition(definitions, component.definitionId);
        const entry = internal[id];
        if (!definition || !entry) {
          failure = { kind: 'definition', reason: 'INVALID_DEFINITION', path: (opts.instancePath || []).concat(id) };
          break;
        }
        if (defStack.indexOf(component.definitionId) !== -1) {
          failure = { kind: 'recursive', reason: 'RECURSIVE_DEFINITION', path: (opts.instancePath || []).concat(id) };
          break;
        }
        let extList;
        if (cSpec) {
          const inSpecs = cSpec.inPortSpecs;
          extList = new Array(inSpecs.length);
          for (let j = 0; j < inSpecs.length; j += 1) {
            const ip = inSpecs[j];
            extList[j] = { portId: ip.portId, binding: ip.binding, value: bit(pinValue[ip.key]) };
          }
        } else {
          extList = externalInputsForInstance({ pinValue }, id, definition);
        }
        defStack.push(component.definitionId);
        const innerResult = evaluateDynamic(definition.circuit, entry.evaluation, limits, {
          definitions,
          deviceEvents: events?.get(id),
          controlState: component.controlState,
          includeBarePins: true,
          shareStaticTables,
          sealResult,
          profile: profiling,
          _compiledDefinition: definition,
          _controlStateValidated: true,
          externalInputs: extList,
          // Each level reports its own relative path; the caller prepends its
          // instance id. This keeps flattened diagnostics free of duplicates.
          instancePath: [],
          displayObserver: opts.displayObserver,
          _sharedDefStack: defStack
        });
        defStack.pop();
        const nestedPath = innerResult.failure && Array.isArray(innerResult.failure.path)
          ? innerResult.failure.path
          : [];
        if (!innerResult.ok) {
          failure = {
            kind: 'definition',
            reason: innerResult.reason,
            detail: innerResult.detail,
            path: (opts.instancePath || []).concat(id, nestedPath),
            inner: compactFailure(innerResult)
          };
          break;
        }
        if (innerResult.status !== 'stable') {
          failure = {
            kind: 'runtime',
            status: innerResult.status,
            reason: innerResult.reason,
            path: (opts.instancePath || []).concat(id, nestedPath),
            inner: compactFailure(innerResult)
          };
          break;
        }
        const outKeys = [];
        const outVals = [];
        const changedKeys = [];
        const changedVals = [];
        if (cSpec) {
          const outSpecs = cSpec.outPortSpecs;
          for (let j = 0; j < outSpecs.length; j += 1) {
            const op = outSpecs[j];
            const val = readPortSpecValue(innerResult, op);
            outKeys.push(op.key);
            outVals.push(val);
            if (pinValue[op.key] !== val) {
              changedKeys.push(op.key);
              changedVals.push(val);
            }
          }
        } else {
          const definitionNets = definitionBuilt(definition, definitions);
          for (const port of outputPorts(definition)) {
            const key = id + ':' + port.id;
            const val = portValue(innerResult, definition, port, definitionNets);
            outKeys.push(key);
            outVals.push(val);
            if (pinValue[key] !== val) {
              changedKeys.push(key);
              changedVals.push(val);
            }
          }
        }
        if (changedKeys.length > 0) changed.push(id);
        if (!nextCustomList) nextCustomList = [];
        nextCustomList.push({
          id,
          definitionId: component.definitionId,
          evaluation: innerResult,
          controlState: component.controlState,
          outKeys,
          outVals,
          changedKeys,
          changedVals
        });
        continue;
      }

      if (component.type === 'ROM' || component.type === 'KEYBOARD8') {
        const keyboard = component.type === 'KEYBOARD8';
        let byte;
        if (keyboard) {
          const next = sampleKeyboard(devices[id], pinValue[id + ':ack'], pinValue[id + ':clr'],
            events?.get(id)?.map(event => event.byte));
          (nextDevices ??= {})[id] = next;
          byte = deviceData(next) | (next.queue.length ? 256 : 0);
        } else {
          byte = romByteAt(component.data, romAddressFromPins(pinValue, id));
        }
        let anyChanged = false;
        for (let bitIndex = 0; bitIndex < (keyboard ? 9 : 8); bitIndex += 1) {
          const outKey = bitIndex === 8 ? id + ':ready' : id + ':d' + bitIndex;
          const nextBit = (byte >>> bitIndex) & 1;
          if (nextBit !== pinValue[outKey]) {
            if (!nextMultiOutKeys) {
              nextMultiOutKeys = [];
              nextMultiOutVals = [];
            }
            nextMultiOutKeys.push(outKey);
            nextMultiOutVals.push(nextBit);
            anyChanged = true;
          }
        }
        if (anyChanged) changed.push(id);
        continue;
      }

      const gSpec = compiled ? compiled.gateSpecById.get(id) : null;
      let value;
      if (gSpec) {
        switch (gSpec.type) {
          case 'NOT': value = 1 - bit(pinValue[gSpec.inA]); break;
          case 'DELAY': value = bit(pinValue[gSpec.inA]); break;
          case 'AND': value = bit(pinValue[gSpec.inA]) & bit(pinValue[gSpec.inB]); break;
          case 'OR': value = bit(pinValue[gSpec.inA]) | bit(pinValue[gSpec.inB]); break;
        }
      } else {
        switch (component.type) {
          case 'NOT': value = 1 - bit(pinValue[id + ':in']); break;
          case 'DELAY': value = bit(pinValue[id + ':in']); break;
          case 'AND': value = bit(pinValue[id + ':a']) & bit(pinValue[id + ':b']); break;
          case 'OR': value = bit(pinValue[id + ':a']) | bit(pinValue[id + ':b']); break;
        }
      }
      if (value !== componentOutput[id]) {
        if (!nextMetaIds) {
          nextMetaIds = [];
          nextMetaVals = [];
          nextMetaOutKeys = [];
        }
        nextMetaIds.push(id);
        nextMetaVals.push(value);
        nextMetaOutKeys.push(gSpec ? gSpec.outKey : (id + ':out'));
        changed.push(id);
      }
    }

    // A failed instance invalidates the whole attempted round: no sibling
    // output or internal state from this frontier is published.
    if (failure) {
      status = failure.kind === 'runtime' ? failure.status : 'budget';
      break;
    }

    // All event targets were scheduled in the first frontier.
    events = undefined;
    if (nextDevices) Object.assign(devices, nextDevices);
    pending.clear();
    stats.rounds += 1;
    stats.gateEvals += frontier.length;
    stats.events += frontier.length;
    stats.outputChanges += changed.length;
    if (profiling) {
      const customCount = nextCustomList ? nextCustomList.length : 0;
      totalGateEvals += frontier.length - customCount;
      // Count committed output bits, including intermediate pulses. Instance
      // ports only mirror their children's outputs and must not count again.
      transitions += (nextMetaIds?.length ?? 0) + (nextMultiOutKeys?.length ?? 0);
      if (nextCustomList) {
        if (!childProfiles) childProfiles = {};
        for (let i = 0; i < nextCustomList.length; i += 1) {
          const entry = nextCustomList[i];
          const innerProfile = entry.evaluation.evalProfile;
          if (!innerProfile) continue;
          totalGateEvals += innerProfile.gateEvals;
          transitions += innerProfile.transitions;
          childProfiles[entry.id] = mergeEvalProfileNode(childProfiles[entry.id], innerProfile);
        }
      }
    }

    if (nextMetaIds) {
      for (let i = 0; i < nextMetaIds.length; i += 1) {
        componentOutput[nextMetaIds[i]] = nextMetaVals[i];
        pinValue[nextMetaOutKeys[i]] = nextMetaVals[i];
      }
    }
    if (nextMultiOutKeys) {
      for (let i = 0; i < nextMultiOutKeys.length; i += 1) {
        pinValue[nextMultiOutKeys[i]] = nextMultiOutVals[i];
      }
    }
    if (nextCustomList) {
      for (let i = 0; i < nextCustomList.length; i += 1) {
        const entry = nextCustomList[i];
        internal[entry.id] = { definitionId: entry.definitionId, evaluation: entry.evaluation };
        if (entry.controlState !== undefined) internal[entry.id].controlState = clone(entry.controlState);
        const oKeys = entry.outKeys;
        const oVals = entry.outVals;
        for (let j = 0; j < oKeys.length; j += 1) {
          pinValue[oKeys[j]] = oVals[j];
        }
      }
    }
    if (nextMetaIds) {
      for (let i = 0; i < nextMetaIds.length; i += 1) {
        const outKey = nextMetaOutKeys[i];
        if (lastChangedRound) lastChangedRound.set(outKey, stats.rounds);
        publish(outKey, nextMetaVals[i]);
      }
    }
    if (nextMultiOutKeys) {
      for (let i = 0; i < nextMultiOutKeys.length; i += 1) {
        const outKey = nextMultiOutKeys[i];
        if (lastChangedRound) lastChangedRound.set(outKey, stats.rounds);
        publish(outKey, nextMultiOutVals[i]);
      }
    }
    if (nextCustomList) {
      for (let i = 0; i < nextCustomList.length; i += 1) {
        const entry = nextCustomList[i];
        const cKeys = entry.changedKeys;
        const cVals = entry.changedVals;
        for (let j = 0; j < cKeys.length; j += 1) {
          if (lastChangedRound) lastChangedRound.set(cKeys[j], stats.rounds);
          publish(cKeys[j], cVals[j]);
        }
      }
    }
    if (sampler) sampler.flush();
    if (tracing) snapshot(stats.rounds, frontier, changed);
  }

  if (failure && failure.kind !== 'runtime') {
    return {
      ok: false,
      reason: failure.reason || 'INVALID_DEFINITION',
      detail: failure.detail,
      failure
    };
  }
  if (!compiled) {
    for (const id of ids) if (state.components[id].type === 'LAMP') lampOn[id] = pinValue[id + ':in'] === 1;
  } else if (compiled.lampIds.length > 0) {
    for (const id of compiled.lampIds) lampOn[id] = pinValue[id + ':in'] === 1;
  }
  const finalComponentOutput = (sealResult && componentOutput !== EMPTY_OBJECT && Object.keys(componentOutput).length === 0)
    ? EMPTY_OBJECT
    : componentOutput;
  const finalLampOn = (sealResult && lampOn !== EMPTY_OBJECT && Object.keys(lampOn).length === 0)
    ? EMPTY_OBJECT
    : lampOn;
  const finalPending = (sealResult && pending.size === 0)
    ? EMPTY_ARRAY
    : Array.from(pending).sort();
  const result = {
    ok: true,
    status,
    componentOutput: finalComponentOutput,
    componentTypes,
    pinValue,
    netValue,
    lampOn: finalLampOn,
    inputDrivers,
    inputConnections,
    pending: finalPending,
    stats
  };
  if (profiling) {
    const timeMs = Math.max(0, nowMs() - profileStart);
    result.evalProfile = childProfiles
      ? { gateEvals: totalGateEvals, timeMs, transitions, children: childProfiles }
      : (sealResult && totalGateEvals === 0 && timeMs === 0
        ? ZERO_EVAL_PROFILE
        : { gateEvals: totalGateEvals, timeMs, transitions });
  }
  if (devices) result.devices = devices;
  if (hasCustom) result.internal = internal;
  if (sampler) {
    result.displays = sampler.displays;
    sampler.finish(result);
  }
  if (failure) result.failure = failure;
  if (cycle) result.cycle = cycle;
  if (status === 'oscillating') {
    result.oscillation = cycle
      ? oscillatingFeedback(built, lastChangedRound, cycle.startRound)
      : { componentIds: failure && failure.path.length ? [failure.path[0]] : [], netIds: [] };
  }
  if (tracing) result.trace = trace;
  if (sealResult) {
    if (status !== 'stable' || failure || cycle || tracing || pending.size !== 0) {
      return sealEvaluation(result);
    }
    // Do not intern tables exposed to a display observer before sealing.
    return sealStableEvaluationResult(result, hasCustom, sampler ? null : compiled, fixedBindings);
  }
  return result;
}
