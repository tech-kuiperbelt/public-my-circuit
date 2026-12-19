// Presentation-only lookup of existing evaluated values; connectivity stays explicit.
import { componentPins } from '../core/geometry.js';
import { buildNets } from '../core/nets.js';

const connectionCache = new WeakMap();
function connections(state, definitions) {
  let cached = connectionCache.get(state.wires);
  if (!cached || cached.components !== state.components || cached.definitions !== definitions) {
    const connectedPins = new Set();
    for (const wire of Object.values(state.wires)) {
      for (const end of [wire.endA, wire.endB]) {
        if (end?.kind === 'pin') connectedPins.add(end.componentId + ':' + end.pinId);
      }
    }
    cached = { components: state.components, definitions, connectedPins, built: null };
    connectionCache.set(state.wires, cached);
  }
  return cached;
}

export function floatingSignalValues(state, evaluation, definitions, level = 1) {
  const cached = connections(state, definitions);
  return {
    pinHigh(componentId, pinId, dir) {
      const key = componentId + ':' + pinId;
      const visible = level === 3 || level === 4 || (level === 2 && dir === 'out') ||
        (level >= 1 && level <= 3 && !cached.connectedPins.has(key));
      if (!visible) return false;
      if (dir === 'passive') {
        if (!cached.built) cached.built = buildNets(state, { definitions });
        const netId = cached.built.netIdOfPin[key];
        return netId !== undefined && evaluation?.netValue?.[netId] === 1;
      }
      return evaluation?.pinValue?.[key] === 1;
    },
    wireHigh(wireId) {
      if (!cached.built) cached.built = buildNets(state, { definitions });
      const ids = cached.built.netIdsOfWire?.[wireId] || [cached.built.netIdOfWire[wireId]];
      return ids.some(id => id !== undefined && evaluation?.netValue?.[id] === 1);
    },
    portHigh(annotation) {
      if (!annotation) return false;
      if (annotation.componentId && annotation.pinId) {
        const component = state.components?.[annotation.componentId];
        const pin = component && componentPins(component, definitions)?.find(p => p.id === annotation.pinId);
        return pin ? this.pinHigh(annotation.componentId, annotation.pinId, pin.dir) : false;
      }
      if (annotation.wireId) return this.wireHigh(annotation.wireId);
      return false;
    }
  };
}
