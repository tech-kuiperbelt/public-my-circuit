// Presentation-only lookup of existing evaluated values; connectivity stays explicit.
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
    cached = { components: state.components, definitions, connectedPins, netIdOfWire: null };
    connectionCache.set(state.wires, cached);
  }
  return cached;
}

export function floatingSignalValues(state, evaluation, definitions) {
  const cached = connections(state, definitions);
  return {
    pinHigh(componentId, pinId) {
      const key = componentId + ':' + pinId;
      return !cached.connectedPins.has(key) && evaluation?.pinValue?.[key] === 1;
    },
    wireHigh(wireId) {
      if (!cached.netIdOfWire) cached.netIdOfWire = buildNets(state, { definitions }).netIdOfWire;
      return evaluation?.netValue?.[cached.netIdOfWire[wireId]] === 1;
    }
  };
}
