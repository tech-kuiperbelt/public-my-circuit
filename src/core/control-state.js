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
  const value = own(controls?.sources, component.id) ? controls.sources[component.id] : component.type === 'TOGGLE4' ? component.bits : component.on;
  return Array.isArray(value) ? value.slice() : value;
}
export function applyControlState(state, controls) {
  if (!controls) return state;
  const components = { ...state.components };
  for (const [id, value] of Object.entries(controls.sources || {})) {
    const c = components[id];
    if (c) components[id] = c.type === 'TOGGLE4' ? { ...c, bits: value } : { ...c, on: value };
  }
  for (const [id, value] of Object.entries(controls.children || {})) {
    if (components[id]) components[id] = { ...components[id], controlState: mergeControls(components[id].controlState, value) };
  }
  return { ...state, components };
}
export function controlsEqual(a, b) {
  if (a === undefined && b === undefined) return true;
  function canonical(v) {
    if (Array.isArray(v)) return v.map(canonical);
    if (object(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
    return v;
  }
  return JSON.stringify(canonical(a || emptyControls())) === JSON.stringify(canonical(b || emptyControls()));
}
export function validateControlState(controls, state, definitions, stack = []) {
  if (controls === undefined) return true;
  if (!object(controls) || !object(controls.sources) || !object(controls.children) || Object.keys(controls).some(k => k !== 'sources' && k !== 'children')) return false;
  for (const [id, value] of Object.entries(controls.sources)) {
    const c = state?.components?.[id];
    if (!c || !['TOGGLE', 'BUTTON', 'TOGGLE4'].includes(c.type)) return false;
    if (c.type === 'TOGGLE4' ? !isValidToggle4Bits(value) : typeof value !== 'boolean') return false;
  }
  for (const [id, child] of Object.entries(controls.children)) {
    const c = state?.components?.[id];
    if (!c || c.type !== 'CUSTOM' || stack.includes(c.definitionId)) return false;
    const d = getDefinition(definitions, c.definitionId);
    if (!d || !validateControlState(child, d.circuit, definitions, stack.concat(c.definitionId))) return false;
  }
  return true;
}
