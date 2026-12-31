// One editor context, one verified topology. A clock edge replaces components,
// while an edit may mutate a wire in place, so object identity alone is unsafe.
import { definitionMap, getDefinition } from './definition-source.js';
import { buildNets } from './nets.js';

function visitEnd(end, field) {
  field(end?.kind);
  field(end?.componentId);
  field(end?.pinId);
  field(end?.wireId);
  field(end?.point?.x);
  field(end?.point?.y);
}

function visitPoints(points, field) {
  field(points?.length);
  if (!points) return;
  for (const point of points) {
    field(point.x);
    field(point.y);
  }
}

// Capture and comparison use the same ordered stream. Array lengths delimit
// variable-sized sections. No drawing, evaluation or ROM contents are copied.
function visitTopology(state, definitions, field) {
  const componentIds = Object.keys(state.components);
  field(componentIds.length);
  for (const id of componentIds) {
    const component = state.components[id];
    field(id);
    field(component.id);
    field(component.type);
    field(component.cx);
    field(component.cy);
    field(component.rotation);
    if (component.type !== 'CUSTOM') continue;
    field(component.definitionId);
    const definition = getDefinition(definitions, component.definitionId);
    field(definition);
    field(definition?.size?.rows);
    field(definition?.size?.cols);
    const ports = definition?.ports;
    field(ports?.length);
    if (!ports) continue;
    for (const port of ports) {
      field(port.id);
      field(port.direction);
      field(port.width);
      field(port.side);
      field(port.slot);
      field(port.offset?.x);
      field(port.offset?.y);
    }
  }

  const wireIds = Object.keys(state.wires);
  field(wireIds.length);
  for (const id of wireIds) {
    const wire = state.wires[id];
    field(id);
    field(wire.id);
    field(wire.width);
    field(wire.laneSide);
    visitEnd(wire.endA, field);
    visitEnd(wire.endB, field);
    visitPoints(wire.points, field);
    visitPoints(wire.twists, field);
  }
}

function matches(state, definitions, snapshot) {
  let index = 0;
  let equal = true;
  visitTopology(state, definitions, value => {
    if (snapshot[index++] !== value) equal = false;
  });
  return equal && index === snapshot.length;
}

// The returned net tables and set are shared read-only by evaluator and view.
export function createTopologyCache() {
  let last = null;
  return {
    get(state, definitions, includeBarePins = false) {
      const library = definitionMap(definitions);
      if (last && last.definitions === definitions && last.library === library &&
          last.includeBarePins === includeBarePins && matches(state, definitions, last.snapshot)) {
        return last.value;
      }
      const snapshot = [];
      visitTopology(state, definitions, value => snapshot.push(value));
      const insertedPlugIds = new Set();
      const built = buildNets(state, { definitions, includeBarePins, insertedPlugIds });
      const value = { built, insertedPlugIds };
      last = { definitions, library, includeBarePins, snapshot, value };
      return value;
    },
    clear() {
      last = null;
    }
  };
}
