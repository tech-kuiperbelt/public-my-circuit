// 主图纸 / 自定义元件文件导入导出的纯数据层。
// 本模块不依赖 DOM、Canvas、Session 或元件箱；主图纸求值仍复用 L2 evaluateDynamic。
import { CELL, boundsOverlap, componentBounds, wireObstructsBounds } from './geometry.js';
import { zeroExternalInputs } from './ports.js';
import { evaluateDynamic } from './dynamic.js';
import { validateDefinitionSave } from './definition.js';
import { validateSnapshot } from './snapshot.js';
import { previewCopySelection } from './commands.js';
import { copyAnchorAt, copyGrid, copySourceOrigin } from './copy-layout.js';

export const BUNDLE_FORMAT = 'my-circuit.bundle';
export const BUNDLE_VERSION = 3;
export function isSupportedBundleVersion(version) {
  return version === 1 || version === 2 || version === BUNDLE_VERSION;
}
export const MAX_BUNDLE_BYTES = 100 * 1024 * 1024;

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PLACEMENT_GAP = CELL * 2;
const PLACEMENT_TRIES = 8;

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneValue(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function isId(value) {
  return typeof value === 'string' && value.length > 0 && !RESERVED_KEYS.has(value);
}

function fail(reason, detail, extra) {
  return Object.assign({ ok: false, reason, detail }, extra || {});
}

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (isObject(value)) {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      result[key] = stableValue(value[key]);
    }
    return result;
  }
  return value;
}

function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}

function circuitStructure(circuit) {
  if (!isObject(circuit)) {
    return circuit;
  }
  // nextId 是编辑历史产物，不属于可观察逻辑结构；相同逻辑定义不应因此冲突。
  return {
    components: circuit.components,
    wires: circuit.wires,
    frames: circuit.frames
  };
}

function definitionStructure(definition) {
  return {
    id: definition && definition.id,
    name: definition && definition.name,
    circuit: circuitStructure(definition && definition.circuit),
    ports: definition && definition.ports,
    size: definition && (definition.size || { rows: 1, cols: 1 })
  };
}

export function definitionSemanticEqual(left, right) {
  if (!isObject(left) || !isObject(right)) {
    return false;
  }
  return stableStringify(definitionStructure(left)) === stableStringify(definitionStructure(right));
}

export function definitionDependencies(definition) {
  const ids = new Set();
  const components = definition && definition.circuit && definition.circuit.components;
  if (!isObject(components)) {
    return [];
  }
  for (const component of Object.values(components)) {
    if (component && component.type === 'CUSTOM' && isId(component.definitionId)) {
      ids.add(component.definitionId);
    }
  }
  return Array.from(ids).sort();
}

function componentsOf(state) {
  return state && isObject(state.components) ? state.components : {};
}

function wiresOf(state) {
  return state && isObject(state.wires) ? state.wires : {};
}

function framesOf(state) {
  return state && isObject(state.frames) ? state.frames : {};
}

function stateHasContent(state) {
  return Object.keys(componentsOf(state)).length > 0 ||
    Object.keys(wiresOf(state)).length > 0 ||
    Object.keys(framesOf(state)).length > 0;
}

export function countState(state) {
  return {
    components: Object.keys(componentsOf(state)).length,
    wires: Object.keys(wiresOf(state)).length,
    frames: Object.keys(framesOf(state)).length
  };
}

function resolveExportDefinitionScope(state, definitions, definitionIds) {
  const source = definitions && definitions.definitions ? definitions.definitions : (definitions || {});
  const scope = new Set();
  const required = new Set();
  const stack = definitionIds.map(id => ({ id, referrer: null }));

  for (const component of Object.values(componentsOf(state))) {
    if (component && component.type === 'CUSTOM') {
      stack.push({ id: component.definitionId, referrer: null, fromDrawing: true });
    }
  }

  while (stack.length > 0) {
    const item = stack.pop();
    const id = item && item.id;
    if (!isId(id)) {
      return fail('MISSING_DEFINITION', 'invalid-definition-id', { referrer: item && item.referrer });
    }
    if (item.fromDrawing || item.referrer) required.add(id);
    if (scope.has(id)) {
      continue;
    }
    const definition = Object.hasOwn(source, id) ? source[id] : null;
    if (!definition) {
      return fail('MISSING_DEFINITION', id, { referrer: item.referrer });
    }
    scope.add(id);
    for (const dependency of definitionDependencies(definition)) {
      stack.push({ id: dependency, referrer: { kind: 'definition', id, name: definition.name || id } });
    }
  }

  return { ok: true, scope, required };
}

export function collectDefinitionClosure(state, definitions, definitionIds = []) {
  const resolved = resolveExportDefinitionScope(state, definitions, definitionIds);
  return resolved.ok ? { ok: true, ids: Array.from(resolved.scope).sort() } : resolved;
}

export function previewExportDefinitionScope(state, library, definitionIds = []) {
  const resolved = resolveExportDefinitionScope(state, library, definitionIds);
  if (resolved.ok) return { scope: resolved.scope, required: resolved.required };

  // Keep explicit selections editable when the closure cannot be exported.
  const scope = new Set(definitionIds);
  const drawing = state ? resolveExportDefinitionScope(state, library, []) : null;
  const required = new Set(drawing?.ok ? drawing.scope : []);
  for (const id of scope) {
    for (const dependency of definitionDependencies(library?.definitions?.[id])) {
      required.add(dependency);
    }
  }
  return { scope, required };
}

function coldStart(definition, definitions) {
  return evaluateDynamic(definition.circuit, undefined, undefined, {
    definitions: { definitions },
    includeBarePins: true,
    externalInputs: zeroExternalInputs(definition)
  });
}

// 只忽略求值器的诊断计数。名为 stats 的元件、net 等仍参与比较。
function initialStateText(evaluation) {
  return JSON.stringify(evaluation, function (key, value) {
    if (key === 'stats' && this.ok === true && this.status === 'stable') return undefined;
    return value;
  });
}

const encoder = new TextEncoder();

function exportDefinition(definition, definitions, savedState) {
  const { initialEvaluation, ...fields } = definition;
  if (initialEvaluation?.status === 'stable') {
    try {
      const cold = coldStart(definition, definitions);
      if (cold.ok && cold.status === 'stable' &&
          initialStateText(cold) === savedState) {
        return { ...cloneValue(fields), initialMode: 'zero' };
      }
    } catch {
      // 无法证明可以重建时保留原快照。
    }
  }
  return cloneValue(definition);
}

export function buildExportBundle(options) {
  const opts = options || {};
  const library = opts.library || { definitions: {} };
  const definitions = library.definitions && typeof library.definitions === 'object'
    ? library.definitions
    : {};
  const includeDrawing = Boolean(opts.includeDrawing);
  const allIds = Object.keys(definitions);
  const hasExplicitSelection = Array.isArray(opts.definitionIds);
  const legacyExportAll = !hasExplicitSelection && Boolean(opts.includeDefinitions);
  const requestedIds = hasExplicitSelection ? opts.definitionIds : (legacyExportAll ? allIds : []);
  if (!includeDrawing && !legacyExportAll && requestedIds.length === 0) {
    return fail('NOTHING_SELECTED');
  }
  if (includeDrawing && (!isObject(opts.state) ||
      !isObject(opts.state.components) || !isObject(opts.state.wires) || !isObject(opts.state.frames))) {
    return fail('INVALID_DRAWING', 'state');
  }

  const closure = collectDefinitionClosure(includeDrawing ? opts.state : null, { definitions }, requestedIds);
  if (!closure.ok) {
    return closure;
  }

  const exportedDefinitions = {};
  let remaining = MAX_BUNDLE_BYTES;
  for (const id of closure.ids) {
    const savedState = initialStateText(definitions[id].initialEvaluation);
    remaining -= encoder.encode(savedState).length;
    if (remaining < 0) return fail('INITIAL_TOO_LARGE');
    exportedDefinitions[id] = exportDefinition(definitions[id], definitions, savedState);
  }
  const exportAll = legacyExportAll || (requestedIds.length > 0 && new Set(requestedIds).size === allIds.length);

  const now = typeof opts.now === 'function' ? opts.now() : (opts.now || new Date().toISOString());
  const bundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: now,
    includes: {
      drawing: includeDrawing,
      definitions: exportAll ? 'all' : 'used'
    },
    drawing: includeDrawing ? { state: cloneValue(opts.state) } : null,
    definitions: exportedDefinitions
  };
  if (isObject(opts.schema)) {
    bundle.schema = {
      session: opts.schema.session,
      library: opts.schema.library
    };
  }
  return { ok: true, bundle };
}

function inspectDrawing(drawing) {
  if (drawing === null || drawing === undefined) {
    return { ok: true, present: false };
  }
  if (!isObject(drawing) || !isObject(drawing.state)) {
    return fail('INVALID_DRAWING', 'drawing.state');
  }
  const state = drawing.state;
  if (!isObject(state.components) || !isObject(state.wires) || !isObject(state.frames)) {
    return fail('INVALID_DRAWING', 'collections');
  }
  if (!Number.isSafeInteger(state.nextId) || state.nextId < 1) {
    return fail('INVALID_DRAWING', 'nextId');
  }
  return { ok: true, present: true };
}

function inspectDefinitions(definitions) {
  if (definitions === null || definitions === undefined) {
    return { ok: true, present: false, definitions: {} };
  }
  if (!isObject(definitions)) {
    return fail('INVALID_DEFINITIONS', 'definitions');
  }
  const names = new Set();
  for (const [id, definition] of Object.entries(definitions)) {
    if (!isId(id)) {
      return fail('INVALID_DEFINITIONS', id);
    }
    if (!isObject(definition) || definition.id !== id) {
      return fail('INVALID_DEFINITIONS', id + '.id');
    }
    if (typeof definition.name !== 'string' || definition.name.length === 0) {
      return fail('INVALID_DEFINITIONS', id + '.name');
    }
    if (names.has(definition.name)) {
      return fail('INVALID_DEFINITIONS', 'duplicate-name:' + definition.name);
    }
    names.add(definition.name);
  }
  return { ok: true, present: true, definitions };
}

export function inspectBundle(value) {
  if (!isObject(value)) {
    return fail('INVALID_BUNDLE', 'root');
  }
  if (value.format !== BUNDLE_FORMAT) {
    return fail('INVALID_FORMAT', value.format);
  }
  if (!isSupportedBundleVersion(value.version)) {
    return fail('UNSUPPORTED_VERSION', value.version);
  }
  const drawing = inspectDrawing(value.drawing);
  if (!drawing.ok) {
    return drawing;
  }
  const definitions = inspectDefinitions(value.definitions);
  if (!definitions.ok) {
    return definitions;
  }
  return {
    ok: true,
    bundle: {
      format: value.format,
      version: value.version,
      exportedAt: value.exportedAt,
      schema: value.schema,
      includes: value.includes || {},
      drawing: value.drawing === undefined ? null : value.drawing,
      definitions: definitions.definitions
    },
    hasDrawing: drawing.present,
    hasDefinitions: definitions.present && Object.keys(definitions.definitions).length > 0
  };
}

export function parseBundle(text) {
  if (typeof text !== 'string') {
    return inspectBundle(text);
  }
  let parsed;
  try {
    const source = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
    parsed = JSON.parse(source);
  } catch (error) {
    return fail('INVALID_JSON', String(error && error.message || error));
  }
  return inspectBundle(parsed);
}

function normalizeSelection(selection) {
  const input = selection || {};
  return {
    drawing: input.drawing === true,
    definitions: input.definitions === true,
    definitionIds: Array.isArray(input.definitionIds) ? input.definitionIds : null
  };
}

function targetDefinitions(library) {
  return library && isObject(library.definitions) ? library.definitions : {};
}

function statusFor(bundleDefinitions, targetDefs, nameToId, id) {
  const definition = bundleDefinitions[id];
  const existing = Object.hasOwn(targetDefs, id) ? targetDefs[id] : null;
  if (existing) {
    return {
      status: definitionSemanticEqual(existing, definition) ? 'identical' : 'conflict',
      reason: 'ID',
      existingId: id
    };
  }
  if (definition && nameToId.has(definition.name)) {
    return {
      status: 'conflict',
      reason: 'NAME',
      existingId: nameToId.get(definition.name)
    };
  }
  return { status: 'new' };
}

function referrerText(referrer) {
  if (!referrer) {
    return '导入内容';
  }
  if (referrer.kind === 'drawing') {
    return '主图纸';
  }
  if (referrer.kind === 'definition') {
    return '定义「' + (referrer.name || referrer.id || '?') + '」';
  }
  return '导入内容';
}

function conflictError(id, definition, referrer, status) {
  return fail('CONFLICT_REQUIRED', {
    id,
    name: definition && definition.name || id,
    existingId: status && status.existingId || id,
    reason: status && status.reason || 'ID'
  }, { conflict: {
    id,
    name: definition && definition.name || id,
    existingId: status && status.existingId || id,
    conflictKind: status && status.reason || 'ID'
  }, referrer });
}

function missingError(id, referrer) {
  return fail('MISSING_DEFINITION', id, { referrer });
}

function pairwiseOverlap(state, definitions) {
  const entries = Object.entries(componentsOf(state));
  const bounds = entries.map(function (entry) {
    return { id: entry[0], bounds: componentBounds(entry[1], definitions) };
  });
  for (let i = 0; i < bounds.length; i += 1) {
    for (let j = i + 1; j < bounds.length; j += 1) {
      if (boundsOverlap(bounds[i].bounds, bounds[j].bounds)) {
        return { ok: false, first: bounds[i].id, second: bounds[j].id };
      }
    }
  }
  return { ok: true };
}

function extentsOfState(state, definitions) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  function add(rect) {
    if (!rect) return;
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.w);
    maxY = Math.max(maxY, rect.y + rect.h);
  }
  for (const component of Object.values(componentsOf(state))) {
    add(componentBounds(component, definitions));
  }
  for (const wire of Object.values(wiresOf(state))) {
    for (const point of wire.points || []) {
      add({ x: point.x, y: point.y, w: 0, h: 0 });
    }
  }
  for (const frame of Object.values(framesOf(state))) {
    add({ x: frame.x, y: frame.y, w: frame.w, h: frame.h });
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

function extentsOfSnapshot(snapshot, definitions) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  function addRect(rect) {
    if (!rect) return;
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.w);
    maxY = Math.max(maxY, rect.y + rect.h);
  }
  for (const component of snapshot.components || []) {
    addRect(componentBounds(component, definitions));
  }
  for (const wire of snapshot.wires || []) {
    for (const point of wire.points || []) {
      addRect({ x: point.x, y: point.y, w: 0, h: 0 });
    }
  }
  for (const frame of snapshot.frames || []) {
    addRect({ x: frame.x, y: frame.y, w: frame.w, h: frame.h });
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

function snapshotFromState(state) {
  return {
    components: Object.values(componentsOf(state)),
    wires: Object.values(wiresOf(state)),
    frames: Object.values(framesOf(state))
  };
}

function sourceWireConflict(snapshot, definitions) {
  for (const component of snapshot.components) {
    const bounds = componentBounds(component, definitions);
    const conflicts = snapshot.wires.filter(wire => wireObstructsBounds(wire, bounds));
    if (!conflicts.length) continue;
    const wireIds = conflicts.slice(0, 3).map(wire => wire.id);
    const ids = wireIds.join('、');
    const wires = conflicts.length > 3 ? ids + ' 等 ' + conflicts.length + ' 条' : ids;
    return fail('DRAWING_INVALID',
      `文件中的元件 ${component.id}（${component.type}，格坐标 ${component.cx}, ${component.cy}）与导线 ${wires} 重叠，请移开元件或调整导线后重新导出。`,
      {
        errorCode: 'SOURCE_WIRE_CONFLICT',
        errorParams: {
          componentId: component.id,
          componentType: component.type,
          cx: component.cx,
          cy: component.cy,
          wireIds,
          wireCount: conflicts.length
        }
      });
  }
  return null;
}

function planDrawingPlacement(options) {
  const currentState = options.currentState;
  const importedSnapshot = options.importedSnapshot;
  const definitions = options.definitions;
  const limits = options.limits;
  const importedExtents = extentsOfSnapshot(importedSnapshot, definitions);
  if (!importedExtents) {
    return { ok: true, empty: true };
  }

  const currentExtents = extentsOfState(currentState, definitions);
  const anchors = [];
  if (!currentExtents) {
    const origin = copySourceOrigin(importedSnapshot);
    if (!origin) {
      return { ok: true, empty: true };
    }
    anchors.push(copyAnchorAt(importedSnapshot, origin));
  } else {
    const grid = copyGrid(importedSnapshot);
    const baseX = Math.ceil((currentExtents.maxX + PLACEMENT_GAP) / grid) * grid;
    const baseY = Math.floor(currentExtents.minY / grid) * grid;
    const width = Math.max(grid, Math.ceil((importedExtents.maxX - importedExtents.minX) / grid) * grid);
    const height = Math.max(grid, Math.ceil((importedExtents.maxY - importedExtents.minY) / grid) * grid);
    const stepX = width + PLACEMENT_GAP;
    const stepY = height + PLACEMENT_GAP;
    for (let row = 0; row < PLACEMENT_TRIES; row += 1) {
      for (let column = 0; column < PLACEMENT_TRIES; column += 1) {
        anchors.push(copyAnchorAt(importedSnapshot, {
          x: baseX + column * stepX,
          y: baseY + row * stepY
        }));
      }
    }
  }

  for (const anchor of anchors) {
    const preview = previewCopySelection(currentState, importedSnapshot, anchor.cx, anchor.cy, {
      definitions
    });
    if (!preview.ok) {
      // 平移整图无法消除源图内部冲突。只在首次预览失败时诊断，正常导入不重复扫描。
      if (anchor === anchors[0]) {
        const conflict = sourceWireConflict(importedSnapshot, definitions);
        if (conflict) return conflict;
      }
      continue;
    }
    let evaluation;
    try {
      evaluation = evaluateDynamic(preview.state, options.currentEvaluation, limits, { definitions });
    } catch (error) {
      continue;
    }
    if (!evaluation || evaluation.ok !== true) {
      continue;
    }
    const checked = validateSnapshot({ state: preview.state, evaluation }, { definitions });
    if (!checked.ok) {
      continue;
    }
    const bounds = extentsOfSnapshot({
      components: preview.components || [],
      wires: (preview.wires || []).map(function (points) { return { points }; }),
      frames: preview.frames || []
    }, definitions);
    return {
      ok: true,
      state: preview.state,
      evaluation,
      bounds,
      anchor
    };
  }
  return fail('NO_FREE_AREA');
}

// 本机同结构定义可能保存了另一种锁存初态。重算父定义时优先取文件内
// 的依赖，最终合并仍沿用本机定义。只展开实际需要的子树。
function createInitialResolver(source, local) {
  const restored = new Map();
  const sizes = new Map();
  const active = new Set();
  let remaining = MAX_BUNDLE_BYTES;

  function restore(id) {
    if (restored.has(id)) return restored.get(id);
    if (active.has(id)) throw new Error('RECURSIVE_DEFINITION');
    active.add(id);
    let definition = Object.hasOwn(source, id) ? source[id] : local[id];
    if (Object.hasOwn(source, id) && Object.hasOwn(definition, 'initialMode')) {
      const { initialMode, ...fields } = definition;
      if (initialMode !== 'zero' || Object.hasOwn(fields, 'initialEvaluation')) {
        throw new Error('INVALID_INITIAL_MODE');
      }
      // 在求值器复制嵌套快照前限制展开量，防止层层扇出耗尽内存。
      let nestedBytes = 0;
      for (const component of Object.values(fields.circuit.components)) {
        if (component.type !== 'CUSTOM') continue;
        const child = component.definitionId;
        restore(child);
        nestedBytes += sizes.get(child);
        if (nestedBytes > remaining) throw new Error('INITIAL_TOO_LARGE');
      }
      definition = { ...fields, initialEvaluation: coldStart(fields, restored) };
    }
    const bytes = encoder.encode(initialStateText(definition.initialEvaluation)).length;
    remaining -= bytes;
    if (remaining < 0) throw new Error('INITIAL_TOO_LARGE');
    sizes.set(id, bytes);
    restored.set(id, definition);
    active.delete(id);
    return definition;
  }
  return restore;
}

function validateDefinitionsInOrder(options) {
  const bundleDefinitions = options.bundleDefinitions;
  const targetDefs = options.targetDefs;
  const toAdd = options.toAdd;
  const statusById = options.statusById;
  const validated = Object.assign({}, targetDefs);
  const restore = createInitialResolver(bundleDefinitions, targetDefs);
  const visiting = new Set();
  const visited = new Set();

  function conflictFor(id, referrer) {
    return conflictError(id, bundleDefinitions[id], referrer, statusById[id]);
  }

  function validate(id) {
    if (visited.has(id)) {
      return null;
    }
    if (visiting.has(id)) {
      return fail('RECURSIVE_DEFINITION', id);
    }
    let definition = bundleDefinitions[id];
    if (!definition) {
      return missingError(id, { kind: 'definition', id });
    }
    visiting.add(id);
    for (const dependency of definitionDependencies(definition)) {
      const referrer = { kind: 'definition', id, name: definition.name || id };
      const dependencyStatus = statusById[dependency];
      if (dependencyStatus && dependencyStatus.status === 'conflict') {
        visiting.delete(id);
        return conflictFor(dependency, referrer);
      }
      if (toAdd.has(dependency)) {
        const nested = validate(dependency);
        if (nested) {
          visiting.delete(id);
          return nested;
        }
      } else if (!validated[dependency]) {
        visiting.delete(id);
        return missingError(dependency, referrer);
      }
    }

    let checked;
    try {
      if (options.version >= 2) definition = restore(id);
      checked = validateDefinitionSave(definition, { definitions: validated }, options.limits);
    } catch (error) {
      if (error?.message === 'INITIAL_TOO_LARGE') return fail('INITIAL_TOO_LARGE');
      checked = { ok: false, reason: 'INVALID_DEFINITION', detail: String(error && error.message || error) };
    }
    visiting.delete(id);
    if (!checked.ok) {
      return fail('DEFINITION_INVALID', checked.reason, {
        definition: { id, name: definition.name || id },
        validation: checked
      });
    }
    validated[id] = definition;
    visited.add(id);
    return null;
  }

  for (const id of Array.from(toAdd).sort()) {
    const error = validate(id);
    if (error) {
      return error;
    }
  }
  return { ok: true, definitions: validated };
}

function resolveImportDefinitions(bundle, library, rawSelection) {
  const scope = new Set();
  const required = new Set();
  const reject = error => ({ ok: false, scope, required, error });
  if (!bundle || bundle.format !== BUNDLE_FORMAT || !isSupportedBundleVersion(bundle.version)) {
    return reject(fail('INVALID_BUNDLE'));
  }
  const selection = normalizeSelection(rawSelection);
  const bundleDefinitions = isObject(bundle.definitions) ? bundle.definitions : {};
  const roots = selection.definitionIds ?? (selection.definitions ? Object.keys(bundleDefinitions) : []);
  const hasDefinitions = selection.definitionIds ? roots.length > 0 : selection.definitions;
  if (!selection.drawing && !hasDefinitions) {
    return reject(fail('NOTHING_SELECTED'));
  }
  for (const id of roots) scope.add(id);

  const targetDefs = targetDefinitions(library);
  const nameToId = new Map();
  for (const [id, definition] of Object.entries(targetDefs)) {
    if (definition && typeof definition.name === 'string') {
      nameToId.set(definition.name, id);
    }
  }

  const statusById = Object.create(null);
  function getStatus(id) {
    if (!Object.hasOwn(statusById, id) && Object.hasOwn(bundleDefinitions, id)) {
      statusById[id] = statusFor(bundleDefinitions, targetDefs, nameToId, id);
    }
    return statusById[id];
  }

  const toAdd = new Set();
  const pending = roots.map(id => ({ id, referrer: null })).reverse();
  if (selection.drawing) {
    const drawingState = bundle.drawing && bundle.drawing.state;
    const components = Object.values(componentsOf(drawingState)).reverse();
    for (const component of components) {
      if (component?.type === 'CUSTOM') {
        pending.push({ id: component.definitionId, referrer: { kind: 'drawing' } });
      }
    }
  }

  function expandNew(id) {
    if (toAdd.has(id)) return;
    toAdd.add(id);
    const definition = bundleDefinitions[id];
    const referrer = { kind: 'definition', id, name: definition?.name || id };
    for (const dependency of definitionDependencies(definition).reverse()) {
      pending.push({ id: dependency, referrer });
    }
  }

  function requireDependency(id, referrer) {
    if (!isId(id)) {
      return missingError(String(id), referrer);
    }
    scope.add(id);
    required.add(id);
    const status = getStatus(id);
    if (status?.status === 'conflict') {
      return conflictError(id, bundleDefinitions[id], referrer, status);
    }
    if (status?.status === 'new' && bundleDefinitions[id]) {
      expandNew(id);
      return null;
    }
    if (Object.hasOwn(targetDefs, id) && targetDefs[id]) return null;
    return missingError(id, referrer);
  }

  function visitRoot(id) {
    const status = isId(id) ? getStatus(id) : null;
    if (!status) return missingError(String(id), null);
    if (status.status === 'new') expandNew(id);
    return null;
  }

  let firstError = null;
  while (pending.length) {
    const { id, referrer } = pending.pop();
    const error = referrer ? requireDependency(id, referrer) : visitRoot(id);
    firstError ??= error;
  }
  if (firstError) return reject(firstError);

  return { ok: true, scope, required, bundleDefinitions, targetDefs, toAdd, statusById, drawing: selection.drawing };
}

export function collectImportDefinitionScope(bundle, library, selection) {
  const { ok, scope, required, error } = resolveImportDefinitions(bundle, library, selection);
  return ok ? { ok, scope, required } : { ok, scope, required, error };
}

export function planImport(options) {
  const opts = options || {};
  const bundle = opts.bundle;
  const resolved = resolveImportDefinitions(bundle, opts.library, opts.selection);
  if (!resolved.ok) return resolved.error;
  const { bundleDefinitions, targetDefs, toAdd, statusById, scope, drawing } = resolved;

  const validated = validateDefinitionsInOrder({
    version: bundle.version,
    bundleDefinitions,
    targetDefs,
    toAdd,
    statusById,
    limits: opts.limits
  });
  if (!validated.ok) {
    return validated;
  }
  const mergedDefinitions = validated.definitions;

  let drawingPlan = null;
  let drawingEmpty = false;
  let focusBounds = null;
  if (drawing) {
    const rawState = bundle.drawing && bundle.drawing.state;
    if (!rawState) {
      drawingEmpty = true;
    } else {
      let importedEvaluation;
      try {
        importedEvaluation = evaluateDynamic(rawState, undefined, opts.limits, {
          definitions: mergedDefinitions
        });
      } catch (error) {
        return fail('DRAWING_INVALID', String(error && error.message || error));
      }
      if (!importedEvaluation || importedEvaluation.ok !== true) {
        return fail('DRAWING_INVALID', importedEvaluation && importedEvaluation.reason || 'evaluation');
      }
      const checked = validateSnapshot({ state: rawState, evaluation: importedEvaluation }, {
        definitions: mergedDefinitions
      });
      if (!checked.ok) {
        return fail('DRAWING_INVALID', checked.reason + (checked.detail ? ':' + checked.detail : ''));
      }
      const overlap = pairwiseOverlap(rawState, mergedDefinitions);
      if (!overlap.ok) {
        return fail('DRAWING_COMPONENTS_OVERLAP', overlap.first + '/' + overlap.second);
      }
      if (!stateHasContent(rawState)) {
        drawingEmpty = true;
      } else {
        const snapshot = snapshotFromState(rawState);
        const placement = planDrawingPlacement({
          currentState: opts.state,
          currentEvaluation: opts.evaluation,
          importedSnapshot: snapshot,
          definitions: mergedDefinitions,
          limits: opts.limits
        });
        if (!placement.ok) {
          return placement;
        }
        if (!placement.empty) {
          drawingPlan = {
            state: placement.state,
            evaluation: placement.evaluation,
            view: cloneValue(opts.view || { scale: 2, pan: { x: 0, y: 0 } }),
            bounds: placement.bounds,
            anchor: placement.anchor
          };
          focusBounds = placement.bounds;
        } else {
          drawingEmpty = true;
        }
      }
    }
  }

  const addedDefinitionIds = Array.from(toAdd).sort();
  const skippedDefinitions = Array.from(scope)
    .filter(function (id) {
      return statusById[id] && statusById[id].status === 'conflict';
    })
    .sort()
    .map(function (id) {
      return {
        id,
        name: bundleDefinitions[id] && bundleDefinitions[id].name || id,
        existingId: statusById[id].existingId || id,
        reason: 'CONFLICT_UNUSED'
      };
    });
  const identicalDefinitionIds = Array.from(scope)
    .filter(function (id) {
      return statusById[id] && statusById[id].status === 'identical';
    })
    .sort();

  return {
    ok: true,
    plan: {
      definitions: addedDefinitionIds.length > 0 ? mergedDefinitions : null,
      addedDefinitionIds,
      skippedDefinitions,
      identicalDefinitionIds,
      drawing: drawingPlan,
      drawingEmpty,
      focusBounds,
      noop: addedDefinitionIds.length === 0 && !drawingPlan
    }
  };
}

export function describeReferrer(referrer) {
  return referrerText(referrer);
}
