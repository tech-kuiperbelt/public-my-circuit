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

function isCustom(component) {
  return Boolean(component && component.type === 'CUSTOM');
}

function isGate(component) {
  return Boolean(component) && (GATES.has(component.type) || isCustom(component));
}

const compiledDefinitionCache = new WeakMap();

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
  const built = buildNets(circuit, { definitions, includeBarePins: true });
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
  const externalPorts = inputPorts(definition);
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
  for (const port of outputPorts(definition)) {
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

  const compiled = {
    circuit,
    wires: circuit.wires,
    components: circuit.components,
    ports: definition.ports,
    definitions,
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
  compiledDefinitionCache.set(definition, compiled);
  return compiled;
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
