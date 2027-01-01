// Immutable definition static topology compiler and WeakMap cache.
// Pure L2 module: no DOM, no L3 imports, no runtime simulation state.
import { PLUG4_TYPE, componentPins, isPassivePin } from './geometry.js';
import { buildNets } from './nets.js';
import { isDisplayType } from './display.js';
import {
  bindingNetId,
  definitionBuilt,
  getDefinition,
  inputPorts,
  outputPorts
} from './ports.js';
import { sealEvaluation } from './readonly-evaluation.js';
import { netConnectionSignature } from './topology-signature.js';

const GATES = new Set(['NOT', 'AND', 'OR', 'DELAY', 'ROM', 'KEYBOARD8']);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const bit = value => value === 1 ? 1 : 0;

export const GATE_KIND = Object.freeze({
  NOT: 0,
  DELAY: 1,
  AND: 2,
  OR: 3,
  ROM: 4,
  KEYBOARD8: 5,
  CUSTOM: 6
});

export const SOURCE_KIND = Object.freeze({
  CONST1: 0,
  TOGGLE: 1,
  BUTTON: 2,
  CLOCK: 3,
  TOGGLE4: 4,
  GAMEPAD8: 5
});

function isCustom(component) {
  return Boolean(component && component.type === 'CUSTOM');
}

function isGate(component) {
  return Boolean(component) && (GATES.has(component.type) || isCustom(component));
}

const compiledDefinitionCache = new WeakMap();
const flatTopologyCache = new WeakMap();

export function computeHasFeedback(gates, consumers) {
  const indegree = new Map(gates.map(id => [id, 0]));
  const adjacency = new Map(gates.map(id => [id, new Set()]));
  for (const [driverKey, targets] of consumers) {
    const split = driverKey.lastIndexOf(':');
    const driverId = split === -1 ? driverKey : driverKey.slice(0, split);
    if (!adjacency.has(driverId)) continue;
    for (const target of targets) {
      if (!indegree.has(target.id) || adjacency.get(driverId).has(target.id)) continue;
      adjacency.get(driverId).add(target.id);
      indegree.set(target.id, indegree.get(target.id) + 1);
    }
  }
  const ready = gates.filter(id => indegree.get(id) === 0);
  for (let index = 0; index < ready.length; index += 1) {
    for (const target of adjacency.get(ready[index])) {
      indegree.set(target, indegree.get(target) - 1);
      if (indegree.get(target) === 0) ready.push(target);
    }
  }
  return ready.length !== gates.length;
}

export function readPortSpecValue(evaluation, portSpec) {
  if (portSpec.pinKey !== null && evaluation && evaluation.pinValue && own(evaluation.pinValue, portSpec.pinKey)) {
    return bit(evaluation.pinValue[portSpec.pinKey]);
  }
  if (portSpec.netId !== undefined && evaluation && evaluation.netValue && own(evaluation.netValue, portSpec.netId)) {
    return bit(evaluation.netValue[portSpec.netId]);
  }
  return 0;
}

function compileTopologyCore(circuit, ports, definitions, includeBarePins, prebuilt) {
  if (!circuit || !circuit.components || !circuit.wires) return null;
  const built = prebuilt || buildNets(circuit, { definitions, includeBarePins });
  if (built.nets.some(net => net.driverPins.length > 1)) return null;
  const netsById = new Map(built.nets.map(net => [net.id, net]));
  const ids = Object.keys(circuit.components).sort();
  const gates = ids.filter(id => isGate(circuit.components[id]));
  const hasCustom = ids.some(id => isCustom(circuit.components[id]));
  const staticComponentTypes = {};
  const staticInputDrivers = {};
  const staticInputConnections = {};
  const outIds = [];
  const lampIds = [];
  const displayIds = [];
  const deviceIds = [];
  const pinKeys = [];
  const customChildren = [];
  const customIds = [];
  const componentSpecs = [];
  const gateSpecById = new Map();
  const customSpecById = new Map();
  const consumers = new Map();
  const netsByDriver = new Map();
  let hasToggle4 = false;
  let hasRom = false;

  for (const id of ids) {
    const component = circuit.components[id];
    const pins = componentPins(component, definitions);
    if (!pins) return null;
    staticComponentTypes[id] = component.type;
    const logicalPins = pins.filter(pin => !isPassivePin(pin));
    for (const pin of logicalPins) {
      pinKeys.push(id + ':' + pin.id);
    }
    if (component.type === PLUG4_TYPE) {
      continue;
    }
    if (isCustom(component)) {
      const childDef = getDefinition(definitions, component.definitionId);
      if (!childDef) return null;
      customChildren.push({ id, definitionId: component.definitionId });
      customIds.push(id);
      const childInPorts = inputPorts(childDef);
      const childOutPorts = outputPorts(childDef);
      const childBuilt = definitionBuilt(childDef, definitions);
      const inPortSpecs = [];
      for (const port of childInPorts) {
        const key = id + ':' + port.id;
        staticInputDrivers[key] = null;
        staticInputConnections[key] = null;
        inPortSpecs.push({ portId: port.id, key, binding: port.binding });
      }
      const outPortSpecs = [];
      for (const port of childOutPorts) {
        const key = id + ':' + port.id;
        const binding = port.binding;
        const pinKey = binding && binding.kind === 'pin'
          ? binding.componentId + ':' + binding.pinId
          : null;
        const netId = bindingNetId(childBuilt, binding);
        outPortSpecs.push({ portId: port.id, key, pinKey, netId });
      }
      const spec = {
        id,
        kind: 'custom',
        type: 'CUSTOM',
        definitionId: component.definitionId,
        definition: childDef,
        inPortSpecs,
        outPortSpecs
      };
      componentSpecs.push(spec);
      customSpecById.set(id, spec);
      continue;
    }
    if (component.type === 'GAMEPAD8' || component.type === 'KEYBOARD8') {
      deviceIds.push(id);
      const keyboard = component.type === 'KEYBOARD8';
      const inKeys = keyboard ? [id + ':ack', id + ':clr'] : [];
      for (const key of inKeys) {
        staticInputDrivers[key] = null;
        staticInputConnections[key] = null;
      }
      const outKeys = Array.from({ length: 8 }, (_, i) => id + ':d' + i);
      if (keyboard) outKeys.push(id + ':ready');
      const spec = { id, type: component.type, kind: keyboard ? 'keyboard' : 'gamepad', inKeys, outKeys };
      componentSpecs.push(spec);
      if (keyboard) gateSpecById.set(id, spec);
      continue;
    }
    if (component.type === 'TOGGLE4') {
      hasToggle4 = true;
      componentSpecs.push({
        id,
        kind: 'toggle4',
        type: 'TOGGLE4',
        outKeys: [id + ':out0', id + ':out1', id + ':out2', id + ':out3']
      });
      continue;
    }
    if (component.type === 'ROM') {
      hasRom = true;
      const inKeys = [];
      const outKeys = [];
      for (let bitIndex = 0; bitIndex < 8; bitIndex += 1) {
        const inKey = id + ':a' + bitIndex;
        staticInputDrivers[inKey] = null;
        staticInputConnections[inKey] = null;
        inKeys.push(inKey);
        outKeys.push(id + ':d' + bitIndex);
      }
      const spec = {
        id,
        kind: 'rom',
        type: 'ROM',
        inKeys,
        outKeys
      };
      componentSpecs.push(spec);
      gateSpecById.set(id, spec);
      continue;
    }
    const inKeys = [];
    let outKey = null;
    for (const pin of logicalPins) {
      const key = id + ':' + pin.id;
      if (pin.dir === 'in') {
        staticInputDrivers[key] = null;
        staticInputConnections[key] = null;
        inKeys.push(key);
      } else {
        outKey = key;
      }
    }
    if (component.type === 'LAMP') {
      lampIds.push(id);
      componentSpecs.push({ id, kind: 'lamp', type: 'LAMP', inKey: id + ':in' });
    } else if (component.type === 'LAMP4' || component.type === '7SEG_DISPLAY' ||
               component.type === 'HEX_DISPLAY' || component.type === 'TONE_GENERATOR' ||
               component.type === 'BUZZER' || isDisplayType(component.type)) {
      if (isDisplayType(component.type)) displayIds.push(id);
      componentSpecs.push({ id, kind: 'observer', type: component.type, inKeys });
    } else if (GATES.has(component.type)) {
      outIds.push(id);
      const spec = {
        id,
        kind: 'gate',
        type: component.type,
        outKey: outKey || (id + ':out'),
        inKeys,
        inA: component.type === 'NOT' || component.type === 'DELAY' ? (id + ':in') : (id + ':a'),
        inB: component.type === 'AND' || component.type === 'OR' ? (id + ':b') : null
      };
      componentSpecs.push(spec);
      gateSpecById.set(id, spec);
    } else {
      outIds.push(id);
      componentSpecs.push({
        id,
        kind: 'source',
        type: component.type,
        outKey: outKey || (id + ':out')
      });
    }
  }

  const netEntries = [];
  for (const net of built.nets) {
    const driver = net.driverPins[0];
    const driverKey = driver ? driver.componentId + ':' + driver.pinId : null;
    if (driver) {
      if (!netsByDriver.has(driverKey)) netsByDriver.set(driverKey, []);
      netsByDriver.get(driverKey).push(net);
    }
    const connection = netConnectionSignature(circuit, net);
    const netPinKeys = [];
    for (const pin of net.pins) {
      const key = pin.componentId + ':' + pin.pinId;
      netPinKeys.push(key);
      if (pin.dir === 'in') {
        staticInputDrivers[key] = driverKey;
        staticInputConnections[key] = connection;
        if (driver) {
          if (!consumers.has(driverKey)) consumers.set(driverKey, []);
          consumers.get(driverKey).push({ key, id: pin.componentId });
        }
      }
    }
    netEntries.push({ id: net.id, driverKey, pinKeys: netPinKeys });
  }

  const logicalPinKeySet = new Set(pinKeys);
  const portSource = { ports: Array.isArray(ports) ? ports : [] };
  const externalPorts = inputPorts(portSource);
  const externalBindings = new Map();
  for (const port of externalPorts) {
    const netId = bindingNetId(built, port.binding);
    const net = netId === undefined ? null : netsById.get(netId);
    if (net && net.driverPins.length > 0) return null;
    const rawPinKey = port.binding && port.binding.kind === 'pin'
      ? port.binding.componentId + ':' + port.binding.pinId
      : null;
    const pinKey = rawPinKey && logicalPinKeySet.has(rawPinKey) ? rawPinKey : null;
    if (pinKey) {
      const pin = net && net.pins.find(candidate =>
        candidate.componentId === port.binding.componentId &&
        candidate.pinId === port.binding.pinId);
      if (pin && pin.dir === 'in') {
        staticInputDrivers[pinKey] = 'external:' + port.id;
        staticInputConnections[pinKey] = 'external:' + port.id;
      }
    }
    const netPinKeys = [];
    if (net) {
      for (const pin of net.pins) {
        const key = pin.componentId + ':' + pin.pinId;
        netPinKeys.push(key);
        if (pin.dir === 'in') {
          staticInputDrivers[key] = 'external:' + port.id;
          staticInputConnections[key] = 'external:' + port.id;
        }
      }
    }
    externalBindings.set(port.id, { pinKey, netId, net, pinKeys: netPinKeys });
  }

  const outputPortSpecs = [];
  for (const port of outputPorts(portSource)) {
    const binding = port.binding;
    const rawPinKey = binding && binding.kind === 'pin'
      ? binding.componentId + ':' + binding.pinId
      : null;
    const pinKey = rawPinKey && logicalPinKeySet.has(rawPinKey) ? rawPinKey : null;
    const netId = bindingNetId(built, binding);
    outputPortSpecs.push({ portId: port.id, pinKey, netId });
  }

  const hasFeedback = computeHasFeedback(gates, consumers);
  sealEvaluation(staticComponentTypes);
  sealEvaluation(staticInputDrivers);
  sealEvaluation(staticInputConnections);
  const netIds = built.nets.map(net => net.id);

  return {
    circuit,
    wires: circuit.wires,
    components: circuit.components,
    ports,
    definitions,
    includeBarePins,
    built,
    netsById,
    ids,
    gates,
    hasCustom,
    hasToggle4,
    hasRom,
    outIds,
    lampIds,
    displayIds,
    deviceIds,
    pinKeys,
    netIds,
    customChildren,
    customIds,
    componentSpecs,
    gateSpecById,
    customSpecById,
    netEntries,
    outputPortSpecs,
    consumers,
    netsByDriver,
    hasFeedback,
    externalBindings,
    staticComponentTypes,
    staticInputDrivers,
    staticInputConnections
  };
}

export function compileDefinitionTopology(definition, definitions) {
  if (!definition || !definition.circuit) return null;
  const circuit = definition.circuit;
  const cached = compiledDefinitionCache.get(definition);
  if (cached &&
      cached.circuit === circuit &&
      cached.wires === circuit.wires &&
      cached.components === circuit.components &&
      cached.ports === definition.ports &&
      cached.definitions === definitions) {
    return cached;
  }
  const compiled = compileTopologyCore(circuit, definition.ports, definitions, true, null);
  if (!compiled) return null;
  compiledDefinitionCache.set(definition, compiled);
  return compiled;
}

export function compileCircuitTopology(circuit, definitions, options) {
  const opts = options || {};
  return compileTopologyCore(
    circuit,
    Array.isArray(opts.ports) ? opts.ports : [],
    definitions,
    Boolean(opts.includeBarePins),
    opts.built || null
  );
}

function packCsr(lists) {
  const count = lists.length;
  const start = new Int32Array(count + 1);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    start[i] = total;
    total += lists[i].length;
  }
  start[count] = total;
  const list = new Int32Array(total);
  let offset = 0;
  for (let i = 0; i < count; i += 1) {
    const bucket = lists[i];
    for (let j = 0; j < bucket.length; j += 1) {
      list[offset++] = bucket[j];
    }
  }
  return { start, list };
}

function buildFlatSelf(compiled) {
  const {
    circuit,
    ids,
    gates,
    outIds,
    lampIds,
    displayIds,
    deviceIds,
    pinKeys,
    netIds,
    customIds,
    componentSpecs,
    netEntries,
    outputPortSpecs,
    externalBindings,
    consumers,
    netsByDriver,
    hasFeedback
  } = compiled;

  const pinCount = pinKeys.length;
  const pinKeyToIdx = new Map();
  for (let i = 0; i < pinCount; i += 1) pinKeyToIdx.set(pinKeys[i], i);

  const netCount = netIds.length;
  const netIdToIdx = new Map();
  for (let i = 0; i < netCount; i += 1) netIdToIdx.set(netIds[i], i);

  const gateCount = gates.length;
  const gateIdToIdx = new Map();
  for (let i = 0; i < gateCount; i += 1) gateIdToIdx.set(gates[i], i);

  const outCount = outIds.length;
  const outIdToIdx = new Map();
  for (let i = 0; i < outCount; i += 1) outIdToIdx.set(outIds[i], i);

  const lampCount = lampIds.length;
  const lampInPin = new Int32Array(lampCount);
  for (let i = 0; i < lampCount; i += 1) {
    lampInPin[i] = pinKeyToIdx.get(lampIds[i] + ':in');
  }

  const displayCount = displayIds.length;
  const displayIdToIdx = new Map();
  const displayTypes = new Array(displayCount);
  for (let i = 0; i < displayCount; i += 1) {
    displayIdToIdx.set(displayIds[i], i);
    displayTypes[i] = circuit.components[displayIds[i]].type;
  }

  const deviceCount = deviceIds.length;
  const deviceIdToIdx = new Map();
  const deviceIsKeyboard = new Uint8Array(deviceCount);
  const deviceGateIdx = new Int32Array(deviceCount).fill(-1);
  const deviceAckPin = new Int32Array(deviceCount).fill(-1);
  const deviceClrPin = new Int32Array(deviceCount).fill(-1);
  const deviceReadyPin = new Int32Array(deviceCount).fill(-1);
  const deviceDataPins = new Int32Array(deviceCount * 8);
  for (let i = 0; i < deviceCount; i += 1) {
    const id = deviceIds[i];
    deviceIdToIdx.set(id, i);
    const kb = circuit.components[id].type === 'KEYBOARD8';
    deviceIsKeyboard[i] = kb ? 1 : 0;
    if (kb) {
      deviceGateIdx[i] = gateIdToIdx.get(id);
      deviceAckPin[i] = pinKeyToIdx.get(id + ':ack');
      deviceClrPin[i] = pinKeyToIdx.get(id + ':clr');
      deviceReadyPin[i] = pinKeyToIdx.get(id + ':ready');
    }
    for (let b = 0; b < 8; b += 1) {
      deviceDataPins[i * 8 + b] = pinKeyToIdx.get(id + ':d' + b);
    }
  }

  const customCount = customIds.length;
  const customIdToIdx = new Map();
  for (let i = 0; i < customCount; i += 1) customIdToIdx.set(customIds[i], i);

  const outPinIdx = new Int32Array(outCount);
  const gateKind = new Uint8Array(gateCount);
  const gateInA = new Int32Array(gateCount).fill(-1);
  const gateInB = new Int32Array(gateCount).fill(-1);
  const gateOutPin = new Int32Array(gateCount).fill(-1);
  const gateStateBitOffset = new Int32Array(gateCount).fill(-1);
  const gateCustomIdx = new Int32Array(gateCount).fill(-1);
  const gateRomIdx = new Int32Array(gateCount).fill(-1);
  const gateDeviceIdx = new Int32Array(gateCount).fill(-1);
  const gateInPinLists = Array.from({ length: gateCount }, () => []);

  const customGateIdx = new Int32Array(customCount);
  const customDefs = new Array(customCount);
  const customDefIds = new Array(customCount);
  const customInPinLists = Array.from({ length: customCount }, () => []);
  const customOutPinLists = Array.from({ length: customCount }, () => []);

  const romIds = [];
  const romGateIdxArr = [];
  const romInPinsArr = [];
  const romOutPinsArr = [];
  const romStateBitOffsetArr = [];

  const sourceIds = [];
  const sourceKindArr = [];
  const sourceOutPinLists = [];
  const sourceDefaultValArr = [];
  const sourceIdToIdx = new Map();

  let localOutBits = 0;
  let localSigHeadChars = 0;

  for (let i = 0; i < ids.length; i += 1) {
    const type = circuit.components[ids[i]].type;
    if (type === 'TOGGLE4') localSigHeadChars += 4;
    else if (type === 'ROM') localSigHeadChars += 8;
    else localSigHeadChars += 1;
  }

  for (let i = 0; i < componentSpecs.length; i += 1) {
    const spec = componentSpecs[i];
    const id = spec.id;
    const comp = circuit.components[id];
    if (spec.kind === 'gate') {
      const g = gateIdToIdx.get(id);
      gateKind[g] = GATE_KIND[spec.type];
      gateInA[g] = pinKeyToIdx.get(spec.inA);
      gateInB[g] = spec.inB !== null ? pinKeyToIdx.get(spec.inB) : -1;
      const op = pinKeyToIdx.get(spec.outKey);
      gateOutPin[g] = op;
      outPinIdx[outIdToIdx.get(id)] = op;
      gateStateBitOffset[g] = localOutBits;
      localOutBits += 1;
      for (let j = 0; j < spec.inKeys.length; j += 1) {
        gateInPinLists[g].push(pinKeyToIdx.get(spec.inKeys[j]));
      }
    } else if (spec.kind === 'rom') {
      const g = gateIdToIdx.get(id);
      const r = romIds.length;
      romIds.push(id);
      romGateIdxArr.push(g);
      gateKind[g] = GATE_KIND.ROM;
      gateRomIdx[g] = r;
      gateStateBitOffset[g] = localOutBits;
      romStateBitOffsetArr.push(localOutBits);
      localOutBits += 8;
      for (let b = 0; b < 8; b += 1) {
        const inP = pinKeyToIdx.get(spec.inKeys[b]);
        romInPinsArr.push(inP);
        gateInPinLists[g].push(inP);
        romOutPinsArr.push(pinKeyToIdx.get(spec.outKeys[b]));
      }
    } else if (spec.kind === 'keyboard') {
      const g = gateIdToIdx.get(id);
      gateKind[g] = GATE_KIND.KEYBOARD8;
      gateDeviceIdx[g] = deviceIdToIdx.get(id);
      for (let j = 0; j < spec.inKeys.length; j += 1) {
        gateInPinLists[g].push(pinKeyToIdx.get(spec.inKeys[j]));
      }
    } else if (spec.kind === 'custom') {
      const g = gateIdToIdx.get(id);
      const c = customIdToIdx.get(id);
      gateKind[g] = GATE_KIND.CUSTOM;
      gateCustomIdx[g] = c;
      customGateIdx[c] = g;
      customDefs[c] = spec.definition;
      customDefIds[c] = spec.definitionId;
      for (let j = 0; j < spec.inPortSpecs.length; j += 1) {
        const inP = pinKeyToIdx.get(spec.inPortSpecs[j].key);
        customInPinLists[c].push(inP);
        gateInPinLists[g].push(inP);
      }
      for (let j = 0; j < spec.outPortSpecs.length; j += 1) {
        customOutPinLists[c].push(pinKeyToIdx.get(spec.outPortSpecs[j].key));
      }
    } else if (spec.kind === 'source') {
      const s = sourceIds.length;
      sourceIdToIdx.set(id, s);
      sourceIds.push(id);
      sourceKindArr.push(SOURCE_KIND[spec.type]);
      const op = pinKeyToIdx.get(spec.outKey);
      outPinIdx[outIdToIdx.get(id)] = op;
      sourceOutPinLists.push([op]);
      sourceDefaultValArr.push(spec.type === 'CONST1' ? 1 : (comp.on ? 1 : 0));
    } else if (spec.kind === 'toggle4') {
      const s = sourceIds.length;
      sourceIdToIdx.set(id, s);
      sourceIds.push(id);
      sourceKindArr.push(SOURCE_KIND.TOGGLE4);
      sourceOutPinLists.push(spec.outKeys.map(k => pinKeyToIdx.get(k)));
      const bits = comp.bits || [false, false, false, false];
      sourceDefaultValArr.push(
        (bits[0] ? 1 : 0) | (bits[1] ? 2 : 0) | (bits[2] ? 4 : 0) | (bits[3] ? 8 : 0)
      );
    } else if (spec.kind === 'gamepad') {
      const s = sourceIds.length;
      sourceIdToIdx.set(id, s);
      sourceIds.push(id);
      sourceKindArr.push(SOURCE_KIND.GAMEPAD8);
      sourceOutPinLists.push(spec.outKeys.map(k => pinKeyToIdx.get(k)));
      sourceDefaultValArr.push(0);
    }
  }

  const netDriverPin = new Int32Array(netCount).fill(-1);
  const netPinLists = Array.from({ length: netCount }, () => []);
  for (let i = 0; i < netEntries.length; i += 1) {
    const ne = netEntries[i];
    const nIdx = netIdToIdx.get(ne.id);
    netDriverPin[nIdx] = ne.driverKey !== null ? pinKeyToIdx.get(ne.driverKey) : -1;
    const pks = ne.pinKeys;
    for (let j = 0; j < pks.length; j += 1) {
      netPinLists[nIdx].push(pinKeyToIdx.get(pks[j]));
    }
  }

  const pinNetLists = Array.from({ length: pinCount }, () => []);
  for (const [driverKey, nets] of netsByDriver.entries()) {
    const dPin = pinKeyToIdx.get(driverKey);
    if (dPin === undefined) continue;
    for (let i = 0; i < nets.length; i += 1) {
      pinNetLists[dPin].push(netIdToIdx.get(nets[i].id));
    }
  }

  const pinConsumerPinLists = Array.from({ length: pinCount }, () => []);
  const pinConsumerGateLists = Array.from({ length: pinCount }, () => []);
  const pinConsumerDisplayLists = Array.from({ length: pinCount }, () => []);
  for (const [driverKey, targets] of consumers.entries()) {
    const dPin = pinKeyToIdx.get(driverKey);
    if (dPin === undefined) continue;
    const seenGates = new Set();
    const seenDisplays = new Set();
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      pinConsumerPinLists[dPin].push(pinKeyToIdx.get(target.key));
      const g = gateIdToIdx.get(target.id);
      if (g !== undefined) {
        if (!seenGates.has(g)) {
          seenGates.add(g);
          pinConsumerGateLists[dPin].push(g);
        }
      } else {
        const d = displayIdToIdx.get(target.id);
        if (d !== undefined && !seenDisplays.has(d)) {
          seenDisplays.add(d);
          pinConsumerDisplayLists[dPin].push(d);
        }
      }
    }
  }

  const extInPortIds = [];
  const extInNetIdxArr = [];
  const extInTargetPinLists = [];
  const extInTargetGateLists = [];
  const extInTargetDisplayLists = [];
  for (const [portId, pre] of externalBindings.entries()) {
    extInPortIds.push(portId);
    extInNetIdxArr.push(pre.netId !== undefined ? netIdToIdx.get(pre.netId) : -1);
    const pinSet = new Set();
    const targetPins = [];
    const seenGates = new Set();
    const targetGates = [];
    const seenDisplays = new Set();
    const targetDisplays = [];
    const addPinKey = (key, isIn) => {
      const pIdx = pinKeyToIdx.get(key);
      if (pIdx !== undefined && !pinSet.has(pIdx)) {
        pinSet.add(pIdx);
        targetPins.push(pIdx);
      }
      if (!isIn) return;
      const split = key.lastIndexOf(':');
      const compId = split === -1 ? key : key.slice(0, split);
      const g = gateIdToIdx.get(compId);
      if (g !== undefined) {
        if (!seenGates.has(g)) {
          seenGates.add(g);
          targetGates.push(g);
        }
      } else {
        const d = displayIdToIdx.get(compId);
        if (d !== undefined && !seenDisplays.has(d)) {
          seenDisplays.add(d);
          targetDisplays.push(d);
        }
      }
    };
    if (pre.pinKey !== null) {
      const pinObj = pre.net && pre.net.pins.find(p => (p.componentId + ':' + p.pinId) === pre.pinKey);
      addPinKey(pre.pinKey, Boolean(pinObj && pinObj.dir === 'in'));
    }
    if (pre.net) {
      for (let j = 0; j < pre.net.pins.length; j += 1) {
        const pinObj = pre.net.pins[j];
        addPinKey(pinObj.componentId + ':' + pinObj.pinId, pinObj.dir === 'in');
      }
    }
    extInTargetPinLists.push(targetPins);
    extInTargetGateLists.push(targetGates);
    extInTargetDisplayLists.push(targetDisplays);
  }

  const outPortCount = outputPortSpecs.length;
  const outPortPinIdx = new Int32Array(outPortCount).fill(-1);
  const outPortNetIdx = new Int32Array(outPortCount).fill(-1);
  for (let i = 0; i < outPortCount; i += 1) {
    const op = outputPortSpecs[i];
    if (op.pinKey !== null && pinKeyToIdx.has(op.pinKey)) {
      outPortPinIdx[i] = pinKeyToIdx.get(op.pinKey);
    }
    if (op.netId !== undefined && netIdToIdx.has(op.netId)) {
      outPortNetIdx[i] = netIdToIdx.get(op.netId);
    }
  }

  const netPinsCsr = packCsr(netPinLists);
  const gateInPinsCsr = packCsr(gateInPinLists);
  const sourceOutPinsCsr = packCsr(sourceOutPinLists);
  const customInPinsCsr = packCsr(customInPinLists);
  const customOutPinsCsr = packCsr(customOutPinLists);
  const pinNetsCsr = packCsr(pinNetLists);
  const pinConsumerPinsCsr = packCsr(pinConsumerPinLists);
  const pinConsumerGatesCsr = packCsr(pinConsumerGateLists);
  const pinConsumerDisplaysCsr = packCsr(pinConsumerDisplayLists);
  const extInPinsCsr = packCsr(extInTargetPinLists);
  const extInGatesCsr = packCsr(extInTargetGateLists);
  const extInDisplaysCsr = packCsr(extInTargetDisplayLists);

  return {
    compiled,
    hasFeedback,
    hasCustom: compiled.hasCustom,
    hasRom: compiled.hasRom,
    hasToggle4: compiled.hasToggle4,
    pinCount,
    pinKeys,
    pinKeyToIdx,
    netCount,
    netIds,
    netIdToIdx,
    netDriverPin,
    netPinStart: netPinsCsr.start,
    netPinList: netPinsCsr.list,
    outCount,
    outIds,
    outPinIdx,
    lampCount,
    lampIds,
    lampInPin,
    gateCount,
    gateIds: gates,
    gateIdToIdx,
    gateKind,
    gateInA,
    gateInB,
    gateOutPin,
    gateStateBitOffset,
    gateCustomIdx,
    gateRomIdx,
    gateDeviceIdx,
    gateInPinStart: gateInPinsCsr.start,
    gateInPinList: gateInPinsCsr.list,
    sourceCount: sourceIds.length,
    sourceIds,
    sourceKind: new Uint8Array(sourceKindArr),
    sourceIdToIdx,
    sourceOutPinStart: sourceOutPinsCsr.start,
    sourceOutPinList: sourceOutPinsCsr.list,
    sourceDefaultVal: new Uint8Array(sourceDefaultValArr),
    romCount: romIds.length,
    romIds,
    romGateIdx: new Int32Array(romGateIdxArr),
    romInPins: new Int32Array(romInPinsArr),
    romOutPins: new Int32Array(romOutPinsArr),
    romStateBitOffset: new Int32Array(romStateBitOffsetArr),
    deviceCount,
    deviceIds,
    deviceIdToIdx,
    deviceIsKeyboard,
    deviceGateIdx,
    deviceAckPin,
    deviceClrPin,
    deviceReadyPin,
    deviceDataPins,
    displayCount,
    displayIds,
    displayTypes,
    displayIdToIdx,
    customCount,
    customIds,
    customIdToIdx,
    customGateIdx,
    customDefs,
    customDefIds,
    customFlats: new Array(customCount).fill(null),
    customInPinStart: customInPinsCsr.start,
    customInPinList: customInPinsCsr.list,
    customOutPinStart: customOutPinsCsr.start,
    customOutPinList: customOutPinsCsr.list,
    extInCount: extInPortIds.length,
    extInPortIds,
    extInNetIdx: new Int32Array(extInNetIdxArr),
    extInTargetPinStart: extInPinsCsr.start,
    extInTargetPinList: extInPinsCsr.list,
    extInTargetGateStart: extInGatesCsr.start,
    extInTargetGateList: extInGatesCsr.list,
    extInTargetDisplayStart: extInDisplaysCsr.start,
    extInTargetDisplayList: extInDisplaysCsr.list,
    outPortCount,
    outPortPinIdx,
    outPortNetIdx,
    pinNetStart: pinNetsCsr.start,
    pinNetList: pinNetsCsr.list,
    pinConsumerPinStart: pinConsumerPinsCsr.start,
    pinConsumerPinList: pinConsumerPinsCsr.list,
    pinConsumerGateStart: pinConsumerGatesCsr.start,
    pinConsumerGateList: pinConsumerGatesCsr.list,
    pinConsumerDisplayStart: pinConsumerDisplaysCsr.start,
    pinConsumerDisplayList: pinConsumerDisplaysCsr.list,
    localOutBits,
    localSigHeadChars,
    hasRecursiveSubtree: false,
    hasDeviceInSubtree: deviceCount > 0,
    hasDisplayInSubtree: displayCount > 0,
    hasRomInSubtree: romIds.length > 0,
    semanticSigChars: -1,
    roundSignatureBaseBytes: -1,
    subtreeDynamicBits: -1,
    feedbackTotalBits: -1,
    subtreeInstances: 1,
    subtreePins: pinCount,
    subtreeNets: netCount,
    subtreeExtIns: extInPortIds.length,
    subtreePackBits: outCount + pinCount + netCount,
    subtreeMaxDepth: 0
  };
}

function resolveFlatSubtreeMetrics(flat, definitions, visiting) {
  let hasRecursive = false;
  let hasDevice = flat.deviceCount > 0;
  let hasDisplay = flat.displayCount > 0;
  let hasRom = flat.romCount > 0;
  let subtreeDynamicBits = flat.localOutBits;
  let subtreeInstances = 1;
  let subtreePins = flat.pinCount;
  let subtreeNets = flat.netCount;
  let subtreeExtIns = flat.extInCount;
  let subtreePackBits = flat.outCount + flat.pinCount + flat.netCount;
  let subtreeMaxDepth = 0;

  // For semanticSignatureWithCycle (when this layer is embedded as a child):
  // Each CUSTOM contributes 'C' + outPortCount + '/' + child.semanticSigChars
  // instead of the 1 char counted in localSigHeadChars.
  let semanticHeadChars = flat.localSigHeadChars;
  // For buildRoundSignature (when this layer itself runs feedback):
  // Starts with localSigHeadChars + '|' + ids.length, then if hasCustom:
  // '|' + (customCount - 1) + sum(child.outPortCount + 1 + child.semanticSigChars).
  let roundCustomChars = flat.customCount > 0 ? (1 + Math.max(0, flat.customCount - 1)) : 0;

  for (let c = 0; c < flat.customCount; c += 1) {
    const defId = flat.customDefIds[c];
    const childDef = flat.customDefs[c];
    if (visiting.has(defId)) {
      hasRecursive = true;
      continue;
    }
    const childCompiled = compileDefinitionTopology(childDef, definitions);
    if (!childCompiled) {
      hasRecursive = true;
      continue;
    }
    visiting.add(defId);
    const childFlat = compileFlatTopologyInternal(childCompiled, definitions, visiting);
    visiting.delete(defId);
    flat.customFlats[c] = childFlat;
    if (childFlat.hasRecursiveSubtree) hasRecursive = true;
    if (childFlat.hasDeviceInSubtree) hasDevice = true;
    if (childFlat.hasDisplayInSubtree) hasDisplay = true;
    if (childFlat.hasRomInSubtree) hasRom = true;
    if (!childFlat.hasRecursiveSubtree) {
      subtreeDynamicBits += childFlat.outPortCount + childFlat.subtreeDynamicBits;
      subtreeInstances += childFlat.subtreeInstances;
      subtreePins += childFlat.subtreePins;
      subtreeNets += childFlat.subtreeNets;
      subtreeExtIns += childFlat.subtreeExtIns;
      if (childFlat.subtreePackBits >= 0 && subtreePackBits >= 0) {
        subtreePackBits += childFlat.subtreePackBits;
      } else {
        subtreePackBits = -1;
      }
      if (childFlat.subtreeMaxDepth + 1 > subtreeMaxDepth) {
        subtreeMaxDepth = childFlat.subtreeMaxDepth + 1;
      }
      if (!childFlat.hasDeviceInSubtree && childFlat.semanticSigChars >= 0) {
        const entryChars = childFlat.outPortCount + 1 + childFlat.semanticSigChars;
        // Replace the 1 placeholder char in localSigHeadChars with 'C' + entryChars
        semanticHeadChars += entryChars;
        roundCustomChars += entryChars;
      }
    }
  }

  flat.hasRecursiveSubtree = hasRecursive;
  flat.hasDeviceInSubtree = hasDevice;
  flat.hasDisplayInSubtree = hasDisplay;
  flat.hasRomInSubtree = hasRom;
  flat.subtreeInstances = subtreeInstances;
  flat.subtreePins = subtreePins;
  flat.subtreeNets = subtreeNets;
  flat.subtreeExtIns = subtreeExtIns;
  flat.subtreePackBits = (hasRecursive || hasDisplay || hasDevice) ? -1 : subtreePackBits;
  flat.subtreeMaxDepth = subtreeMaxDepth;

  if (hasRecursive) {
    flat.subtreeDynamicBits = -1;
    flat.feedbackTotalBits = -1;
    flat.semanticSigChars = -1;
    flat.roundSignatureBaseBytes = -1;
  } else {
    flat.subtreeDynamicBits = subtreeDynamicBits;
    flat.feedbackTotalBits = flat.hasFeedback ? (subtreeDynamicBits + flat.gateCount) : 0;
    if (hasDevice) {
      flat.semanticSigChars = -1;
      flat.roundSignatureBaseBytes = -1;
    } else {
      const pendingTailChars = 1 + flat.compiled.ids.length;
      flat.semanticSigChars = semanticHeadChars + pendingTailChars;
      const roundChars = flat.localSigHeadChars + pendingTailChars + roundCustomChars;
      flat.roundSignatureBaseBytes = roundChars * 2;
    }
  }
}

function compileFlatTopologyInternal(compiled, definitions, visiting) {
  const cached = flatTopologyCache.get(compiled);
  if (cached) return cached;
  const flat = buildFlatSelf(compiled);
  resolveFlatSubtreeMetrics(flat, definitions, visiting);
  // Only cache complete non-cyclic results (visiting cycles depend on entry stack).
  if (!flat.hasRecursiveSubtree) {
    flatTopologyCache.set(compiled, flat);
  }
  return flat;
}

export function compileFlatTopology(compiled, definitions) {
  if (!compiled) return null;
  const cached = flatTopologyCache.get(compiled);
  if (cached) return cached;
  const visiting = new Set();
  return compileFlatTopologyInternal(compiled, definitions !== undefined ? definitions : compiled.definitions, visiting);
}

export function getDefinitionStaticTables(definition, definitions) {
  const compiled = compileDefinitionTopology(definition, definitions);
  if (!compiled) return null;
  return {
    componentTypes: compiled.staticComponentTypes,
    inputDrivers: compiled.staticInputDrivers,
    inputConnections: compiled.staticInputConnections
  };
}

export function getDefinitionCompactSchema(definition, definitions) {
  const compiled = compileDefinitionTopology(definition, definitions);
  if (!compiled) return null;
  return {
    outIds: compiled.outIds,
    lampIds: compiled.lampIds,
    displayIds: compiled.displayIds,
    deviceIds: compiled.deviceIds,
    pinKeys: compiled.pinKeys,
    netIds: compiled.netIds,
    customChildren: compiled.customChildren,
    componentTypes: compiled.staticComponentTypes,
    inputDrivers: compiled.staticInputDrivers,
    inputConnections: compiled.staticInputConnections
  };
}
