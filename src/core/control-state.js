import { validMapping } from './devices.js';
// Instance-owned source overrides. This module never evaluates a circuit.
import { getDefinition } from './definition-source.js';
import { isValidToggle4Bits } from './entities.js';
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const object = x => x && typeof x === 'object' && !Array.isArray(x);
export const emptyControls = () => ({ sources: {}, children: {} });
export function mergeControls(base, extra) {
  if (!base && !extra) return undefined;
  const result = { sources: { ...base?.sources, ...extra?.sources }, children: { ...base?.children } };
  for (const [id, child] of Object.entries(extra?.children || {})) result.children[id] = mergeControls(result.children[id], child);
  return result;
}
export function sourceControlValue(component, controls) {
  const value = own(controls?.sources, component.id) ? controls.sources[component.id] : component.type === 'TOGGLE4' ? component.bits : component.type === 'GAMEPAD8' ? component.mapping : component.on;
  return Array.isArray(value) ? value.slice() : value;
}
export function applyControlState(state, controls) {
  if (!controls) return state;
  const components = { ...state.components };
  for (const [id, value] of Object.entries(controls.sources || {})) {
    const c = components[id];
    if (c?.type === 'GAMEPAD8') components[id] = { ...c, mapping: value };
    else if (c) components[id] = c.type === 'TOGGLE4' ? { ...c, bits: value } : { ...c, on: value };
  }
  for (const [id, value] of Object.entries(controls.children || {})) {
    if (components[id]) components[id] = { ...components[id], controlState: mergeControls(components[id].controlState, value) };
  }
  return { ...state, components };
}
const EMPTY_CONTROLS = Object.freeze({ sources: Object.freeze({}), children: Object.freeze({}) });
function deepEqual(x, y) {
  if (x === y) return true;
  if (Array.isArray(x)) {
    if (!Array.isArray(y) || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) {
      if (!deepEqual(x[i], y[i])) return false;
    }
    return true;
  }
  if (object(x) && object(y)) {
    let countX = 0;
    for (const k in x) {
      if (!own(x, k)) continue;
      countX += 1;
      if (!own(y, k) || !deepEqual(x[k], y[k])) return false;
    }
    let countY = 0;
    for (const k in y) {
      if (own(y, k)) countY += 1;
    }
    return countX === countY;
  }
  return false;
}
export function controlsEqual(a, b) {
  if (a === b) return true;
  return deepEqual(a || EMPTY_CONTROLS, b || EMPTY_CONTROLS);
}
export function validateControlState(controls, state, definitions, stack = []) {
  if (controls === undefined) return true;
  if (!object(controls) || !object(controls.sources) || !object(controls.children) || Object.keys(controls).some(k => k !== 'sources' && k !== 'children')) return false;
  for (const [id, value] of Object.entries(controls.sources)) {
    const c = state?.components?.[id];
    if (!c || !['TOGGLE', 'BUTTON', 'TOGGLE4', 'GAMEPAD8'].includes(c.type)) return false;
    if (c.type === 'GAMEPAD8' ? !validMapping(value) : c.type === 'TOGGLE4' ? !isValidToggle4Bits(value) : typeof value !== 'boolean') return false;
  }
  for (const [id, child] of Object.entries(controls.children)) {
    const c = state?.components?.[id];
    if (!c || c.type !== 'CUSTOM' || stack.includes(c.definitionId)) return false;
    const d = getDefinition(definitions, c.definitionId);
    if (!d || !validateControlState(child, d.circuit, definitions, stack.concat(c.definitionId))) return false;
  }
  return true;
}
