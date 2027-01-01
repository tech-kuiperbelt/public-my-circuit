import { validMapping } from './devices.js';
import { getDefinition } from './definition-source.js';
import { emptyControls, mergeControls, sourceControlValue, validateControlState } from './control-state.js';
import { getLiveLayerReader } from './resident-runtime.js';
export { sourceControlValue } from './control-state.js';
const clone = value => structuredClone(value);
function locate(state, path, definitions) {
  if (!Array.isArray(path) || !path.length) return null;
  let circuit = state, controls, definition;
  for (const id of path) {
    if (typeof id !== 'string') return null;
    const c = circuit?.components?.[id];
    if (!c || c.type !== 'CUSTOM') return null;
    definition = getDefinition(definitions, c.definitionId);
    if (!definition) return null;
    const inheritedControls = controls?.children?.[id];
    // Validate each original tree before merging: merging normalizes missing
    // maps and would otherwise hide a corrupt persisted value.
    if (!validateControlState(c.controlState, definition.circuit, definitions) ||
        !validateControlState(inheritedControls, definition.circuit, definitions)) return null;
    controls = mergeControls(c.controlState, inheritedControls);
    if (!validateControlState(controls, definition.circuit, definitions)) return null;
    circuit = definition.circuit;
  }
  return { state: circuit, controlState: controls, definition };
}
export function setInstanceControl(state, instancePath, componentId, action, options = {}) {
  const scene = locate(state, instancePath, options.definitions);
  const c = scene?.state.components[componentId];
  if (!c || !action) return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
  let value = sourceControlValue(c, scene.controlState);
  if (action.type === 'toggle' && c.type === 'TOGGLE') value = !value;
  else if (action.type === 'toggle-bit' && c.type === 'TOGGLE4' && Number.isInteger(action.bitIndex) && action.bitIndex >= 0 && action.bitIndex < 4) value[action.bitIndex] = !value[action.bitIndex];
  else if (action.type === 'set-mapping' && c.type === 'GAMEPAD8' && validMapping(action.mapping)) value = action.mapping.slice();
  else if (action.type === 'set-button' && c.type === 'BUTTON' && typeof action.pressed === 'boolean') value = action.pressed;
  else return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
  const next = clone(state);
  const root = next.components[instancePath[0]];
  root.controlState ||= emptyControls();
  let cursor = root.controlState;
  for (const id of instancePath.slice(1)) {
    cursor.children[id] ||= emptyControls();
    cursor = cursor.children[id];
  }
  cursor.sources[componentId] = value;
  if (!validateControlState(root.controlState, getDefinition(options.definitions, root.definitionId).circuit, options.definitions)) return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
  return { ok: true, state: next, inputOnly: true };
}
export function resolveControlScene(state, evaluation, instancePath, definitions, options) {
  const scene = locate(state, instancePath, definitions);
  if (!scene) return { ok: false, reason: 'INVALID_INSTANCE_PATH' };
  let current;
  const readLayer = typeof options?.readLayer === 'function'
    ? options.readLayer
    : getLiveLayerReader(evaluation);
  if (typeof readLayer === 'function') {
    const live = readLayer(instancePath);
    if (live !== undefined) {
      current = live;
    }
  }
  if (current === undefined) {
    current = evaluation;
    for (const id of instancePath) {
      current = current?.failure?.path?.[0] === id && current.failure.inner?.pinValue
        ? current.failure.inner : current?.internal?.[id]?.evaluation;
    }
  }
  if (!current?.pinValue) return { ok: false, reason: 'MISSING_INSTANCE_RUNTIME' };
  return { ok: true, ...scene, evaluation: current };
}

// Restored pointer presses have no live owner. Release them through ordinary
// input commands, preserving every other input and all committed gate history.
export function releaseInstanceButtons(state, options = {}) {
  let result = { ok: true, state, inputOnly: true, changed: false };
  function visit(circuit, prefix, stack) {
    for (const c of Object.values(circuit.components || {})) {
      if (c.type !== 'CUSTOM' || stack.includes(c.definitionId)) continue;
      const path = prefix.concat(c.id);
      const scene = locate(result.state, path, options.definitions);
      if (!scene) continue;
      for (const source of Object.values(scene.state.components)) {
        if (source.type === 'BUTTON' && sourceControlValue(source, scene.controlState)) {
          const next = setInstanceControl(result.state, path, source.id, { type: 'set-button', pressed: false }, options);
          if (!next.ok) return;
          result = { ...next, changed: true };
        }
      }
      visit(scene.state, path, stack.concat(c.definitionId));
    }
  }
  visit(state, [], []);
  return result;
}
