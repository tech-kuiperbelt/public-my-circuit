import { displayObserver } from './display-observation.js';
// 封装草稿的纯数据操作；不依赖 DOM 或应用实例。
import { CELL, componentBounds, componentPins, pinOutwardSide, pinWorld, slotCount, slotOffset } from "../core/geometry.js";
import { evaluateDynamic } from "../core/dynamic.js";
import { buildNets } from "../core/nets.js";
import { bindingNetId, bindingValue } from "../core/ports.js";
import { synchronizeOperationPanel } from './operation-panel-layout.js';
import { currentLocale, t } from './i18n.js';

const draftRuntimes = new WeakMap();

export function canEditDraftMetadata(draft) {
  return Boolean(draft && !draft.readOnly && !draft.inspection);
}

export function canEditDraftStructure(draft) {
  return canEditDraftMetadata(draft) && !draft.metadataOnly;
}

// 只在进入编辑时初始化；查看旧定义不会暗中创建面板或触发迁移。
export function initializeDraftOperationPanel(draft, definitions = draft?.library) {
  if (!canEditDraftMetadata(draft)) return false;
  const panel = synchronizeOperationPanel(draft.operationPanel, draft.state, definitions);
  if (JSON.stringify(panel) === JSON.stringify(draft.operationPanel)) return false;
  draft.operationPanel = panel;
  return true;
}

export function invalidateDraftRuntime(state) {
  draftRuntimes.delete(state);
}

function cachedDraftRuntime(draft) {
  let runtime = draftRuntimes.get(draft.state);
  if (!runtime || runtime.library !== draft.library) {
    runtime = { library: draft.library };
    draftRuntimes.set(draft.state, runtime);
  }
  // 工作台的端口数组与字段可能原地修改。名称和槽位不影响求值。
  const bindings = JSON.stringify(draft.ports.map(({ id, direction, binding }) => [
    id, direction, binding?.kind, binding?.componentId, binding?.pinId, binding?.wireId
  ]));
  const locale = currentLocale();
  if (runtime.bindings !== bindings || runtime.locale !== locale) {
    runtime.bindings = bindings;
    runtime.locale = locale;
    runtime.pausedInputs = null;
    runtime.testValues = null;
  }
  return runtime;
}

function draftNets(draft, runtime) {
  if (!runtime.built) {
    runtime.built = buildNets(draft.state, { definitions: draft.library, includeBarePins: true });
    runtime.netsById = new Map(runtime.built.nets.map(net => [net.id, net]));
  }
  return runtime.built;
}

function pausedDraftInputs(draft, runtime, inputs) {
  if (runtime.pausedInputs) return runtime.pausedInputs;
  const reasons = Object.create(null);
  if (inputs.length) {
    const built = draftNets(draft, runtime);
    const inputsByNet = new Map();
    for (const port of inputs) {
      const net = runtime.netsById.get(bindingNetId(built, port.binding));
      if (!net) {
        reasons[port.id] = t('管脚绑定已失效');
      } else if (net.driverPins.length) {
        reasons[port.id] = t('内部 Net 已有驱动');
      } else {
        const netInputs = inputsByNet.get(net.id);
        if (netInputs) netInputs.push(port.id);
        else inputsByNet.set(net.id, [port.id]);
      }
    }
    for (const portIds of inputsByNet.values()) {
      if (portIds.length < 2) continue;
      for (const portId of portIds) reasons[portId] = t('多个测试输入绑定到同一个内部 Net');
    }
  }
  runtime.pausedInputs = Object.freeze(reasons);
  return runtime.pausedInputs;
}

function draftInputValue(draft, portId) {
  return draft.inputs && Object.prototype.hasOwnProperty.call(draft.inputs, portId) &&
    draft.inputs[portId] ? 1 : 0;
}

function draftOutputValues(draft, runtime) {
  const evaluation = draft.evaluation;
  const values = draft.ports.filter(port => port.direction === 'out').map(({ id, binding }) => {
    const pinKey = binding?.kind === 'pin'
      ? binding.componentId + ':' + binding.pinId
      : null;
    if (pinKey && evaluation?.pinValue &&
        Object.prototype.hasOwnProperty.call(evaluation.pinValue, pinKey)) {
      return [id, bindingValue(evaluation, null, binding)];
    }
    return [id, bindingValue(evaluation, draftNets(draft, runtime), binding)];
  });
  return Object.fromEntries(values);
}

export function draftTestValues(draft) {
  const runtime = cachedDraftRuntime(draft);
  const ports = draft.ports.filter(port => port.direction === 'in');
  const bits = ports.map(port => draftInputValue(draft, port.id));
  const inputBits = bits.join('');
  if (runtime.testValues && runtime.evaluation === draft.evaluation && runtime.inputBits === inputBits) {
    return runtime.testValues;
  }
  runtime.evaluation = draft.evaluation;
  runtime.inputBits = inputBits;
  runtime.testValues = Object.freeze({
    inputs: Object.freeze(Object.fromEntries(ports.map((port, index) => [port.id, bits[index]]))),
    outputs: Object.freeze(draftOutputValues(draft, runtime)),
    pausedInputs: pausedDraftInputs(draft, runtime, ports)
  });
  return runtime.testValues;
}

export function cloneValue(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

export function rootDraftOf(draft) {
  let root = draft;
  while (root && root.parent) root = root.parent;
  return root;
}

// 嵌套工作台的 previous 是父级草稿，只有最外层保留主图纸。
export function mainWorkspace(app) {
  if (app.draft) return rootDraftOf(app.draft).previous;
  return { state: app.state, evaluation: app.evaluation, view: app.view };
}

export function draftChainOf(draft) {
  const chain = [];
  let current = draft;
  while (current) {
    chain.push(current);
    current = current.parent;
  }
  return chain.reverse();
}

export function draftDisplayName(draft) {
  return draft.name || (draft.definitionId ? draft.definitionId : t('新元件'));
}

export function draftPathHasDefinition(draft, definitionId) {
  return draftChainOf(draft).some(function (item) {
    return item.definitionId === definitionId;
  });
}

export function draftRuntimeOptions(draft) {
  const inputs = draft.ports.filter(port => port.direction === 'in');
  const paused = pausedDraftInputs(draft, cachedDraftRuntime(draft), inputs);
  return {
    displayObserver,
    definitions: draft.library,
    includeBarePins: true,
    externalInputs: inputs.filter(port => !paused[port.id]).map(port => ({
      portId: port.id,
      binding: port.binding,
      value: draftInputValue(draft, port.id)
    }))
  };
}

export function evaluateDraft(draft, previous) {
  return evaluateDynamic(draft.state, previous, undefined, draftRuntimeOptions(draft));
}

function resolvePortNet(draft, binding) {
  const built = buildNets(draft.state, {
    definitions: draft.library,
    includeBarePins: true
  });
  const netId = bindingNetId(built, binding);
  return {
    built,
    netId,
    net: netId === undefined ? null : built.nets.find(function (net) { return net.id === netId; })
  };
}

function wireEndOutwardSide(point, neighbor) {
  if (!point || !neighbor) return 'top';
  const vx = point.x - neighbor.x;
  const vy = point.y - neighbor.y;
  if (vx === 0 && vy === 0) return 'top';
  if (Math.abs(vx) >= Math.abs(vy)) {
    return vx < 0 ? 'left' : 'right';
  }
  return vy < 0 ? 'top' : 'bottom';
}

function bindingAnchor(state, library, binding) {
  if (!binding) return null;
  if (binding.kind === 'pin') {
    const component = state.components[binding.componentId];
    if (!component) return null;
    try {
      const bounds = componentBounds(component, library);
      const point = pinWorld(component, binding.pinId, library);
      const pins = componentPins(component, library) || [];
      const pinDef = pins.find((p) => p.id === binding.pinId) || null;
      return {
        point,
        center: bounds ? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 } : null,
        side: pinOutwardSide(component, pinDef, point, bounds),
        targetName: pinDef?.label,
        pinLabel: component.type === 'CUSTOM' && pinDef?.label ? pinDef.label : '',
        componentId: binding.componentId,
        pinId: binding.pinId
      };
    } catch (error) {
      return null;
    }
  }
  if (binding.kind === 'wire') {
    const wire = state.wires[binding.wireId];
    const points = wire && wire.points;
    if (!points || points.length === 0) return null;
    const end = binding.end === 'A' || binding.end === 'B'
      ? binding.end
      : (wire.endA?.kind !== 'free' && wire.endB?.kind === 'free' ? 'B' : 'A');
    const point = end === 'B' ? points[points.length - 1] : points[0];
    const endpoint = end === 'B' ? wire.endB : wire.endA;
    const neighbor = points.length >= 2
      ? (end === 'B' ? points[points.length - 2] : points[1])
      : null;
    return {
      point,
      center: null,
      side: wireEndOutwardSide(point, neighbor),
      targetName: endpoint?.kind === 'free' ? endpoint.label?.text : undefined,
      pinLabel: ''
    };
  }
  return null;
}

function draftPortAnchor(draft, binding) {
  return bindingAnchor(draft.state, draft.library, binding);
}

// 结构删除后清理失去实体的管脚绑定；返回 null 表示没有需要移除的管脚。
export function pruneOrphanDraftPorts(ports, state, library) {
  const kept = [];
  const removedIds = [];
  for (const port of ports || []) {
    if (bindingAnchor(state, library, port.binding)) kept.push(port);
    else removedIds.push(port.id);
  }
  return removedIds.length ? { ports: kept, removedIds } : null;
}

// 准备候选电路的关联数据；调用方通过运行校验后才应用，失败保留原草稿。
export function prepareDraftCommit(draft, result, library) {
  let ports = draft.ports;
  if (result.wireEndpointRemaps?.length) {
    ports = remapDraftPortBindings(ports, result.id, result.wireEndpointRemaps);
  }
  const pruned = pruneOrphanDraftPorts(ports, result.state, library);
  const removedPortIds = pruned ? pruned.removedIds : [];
  if (pruned) ports = pruned.ports;
  let inputs = draft.inputs;
  if (removedPortIds.length) {
    inputs = { ...(inputs || {}) };
    for (const id of removedPortIds) delete inputs[id];
  }
  const operationPanel = synchronizeOperationPanel(draft.operationPanel, result.state, library);
  return { ports, inputs, removedPortIds, operationPanel };
}

export function draftPortAnnotations(draft) {
  if (!draft) return null;
  const annotations = [];
  for (const port of draft.ports || []) {
    const anchor = draftPortAnchor(draft, port.binding);
    if (!anchor) continue;
    annotations.push({
      id: port.id,
      name: port.name,
      direction: port.direction,
      point: anchor.point,
      center: anchor.center,
      side: anchor.side,
      pinLabel: anchor.pinLabel || '',
      componentId: anchor.componentId || null,
      pinId: anchor.pinId || null,
      wireId: port.binding?.kind === 'wire' ? port.binding.wireId : null
    });
  }
  return annotations;
}

export const PORT_NAME_MAX_LENGTH = 40;
export const DEFINITION_NAME_MAX_LENGTH = 60;

export function suggestCopiedDefinitionName(sourceName, library) {
  const existing = new Set();
  for (const definition of Object.values(library?.definitions || {})) {
    if (definition && typeof definition.name === 'string') {
      existing.add(definition.name);
    }
  }
  const trimmed = typeof sourceName === 'string' ? sourceName.trim() : '';
  const raw = trimmed || t('新元件');
  const match = /^(.+)\.(\d+)$/.exec(raw);
  const base = match ? match[1] : raw;
  let index = match ? Number(match[2]) + 1 : 1;
  if (!Number.isSafeInteger(index) || index < 1) index = 1;
  while (true) {
    const suffix = '.' + index;
    const maxBaseLen = Math.max(1, DEFINITION_NAME_MAX_LENGTH - suffix.length);
    const clippedBase = base.length > maxBaseLen
      ? base.slice(0, maxBaseLen).replace(/[\uD800-\uDBFF]$/, '').trimEnd() || base.slice(0, 1)
      : base;
    const candidate = clippedBase + suffix;
    if (!existing.has(candidate) && candidate !== raw) {
      return candidate;
    }
    index += 1;
  }
}

export function suggestPortName(ports, direction, targetName) {
  for (let index = ports.length - 1; index >= 0; index -= 1) {
    const port = ports[index];
    if (port.direction !== direction) continue;
    const previousName = port.name.trim();
    const suffix = /[0-9]+$/.exec(previousName);
    if (suffix) {
      const digits = suffix[0];
      const next = String(BigInt(digits) + 1n).padStart(digits.length, '0');
      const name = previousName.slice(0, suffix.index) + next;
      if (name.length <= PORT_NAME_MAX_LENGTH) return name;
    }
    break;
  }
  // 与输入框 maxLength 一致，截断时避免留下半个 Unicode 代理对。
  const name = targetName?.trim().slice(0, PORT_NAME_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return name || (direction === 'in' ? 'IN' : 'OUT') + (ports.length + 1);
}

export function checkPortPick(draft, binding) {
  const resolved = resolvePortNet(draft, binding);
  const { point, targetName } = draftPortAnchor(draft, binding) || {};
  if (!resolved.net || !point) {
    return { reason: t('无法解析该连接点的内部 Net') };
  }
  if (resolved.net.driverPins.length > 1) {
    return { reason: t('该 Net 有多个驱动，不能标注') };
  }
  const direction = resolved.net.driverPins.length === 0 ? 'in' : 'out';
  for (const port of draft.ports) {
    if (bindingNetId(resolved.built, port.binding) !== resolved.netId) continue;
    const existing = draftPortAnchor(draft, port.binding)?.point;
    if (existing?.x === point.x && existing.y === point.y) {
      return { reason: t('该位置已标注封装管脚') };
    }
    if (direction === 'in' && port.direction === 'in') {
      return { reason: t('同一个内部 Net 只能标注一个输入管脚') };
    }
  }
  return { direction, targetName };
}

export function addDraftPort(draft, binding, name, direction, slot) {
  let id = 'p' + draft.nextPortNumber;
  draft.nextPortNumber += 1;
  while (draft.ports.some(function (port) { return port.id === id; })) {
    id = 'p' + draft.nextPortNumber;
    draft.nextPortNumber += 1;
  }
  draft.ports.push({
    id,
    name,
    direction,
    binding: cloneValue(binding),
    side: slot.side,
    slot: slot.slot
  });
  if (draft.portPlacementCursors?.[direction]?.side === slot.side) {
    draft.portPlacementCursors[direction] = slot;
  }
  if (direction === 'in') draft.inputs[id] = 0;
}

export function remapDraftPortBindings(ports, wireId, remaps) {
  const byWire = new Map(remaps.map(({ wireId, ends }) => [wireId, ends]));
  return ports.map(port => {
    const binding = port.binding;
    const ends = binding?.kind === 'wire' ? byWire.get(binding.wireId) : null;
    if (!ends) return port;
    const { end, ...previous } = binding;
    const next = { ...previous, wireId };
    if ((end === 'A' || end === 'B') && ends[end]) next.end = ends[end];
    return { ...port, binding: next };
  });
}

const annotationSides = {
  in: ['left', 'top', 'bottom', 'right'],
  out: ['right', 'bottom', 'top', 'left']
};

function occupiedSlots(ports, excluded) {
  const used = new Set();
  for (const port of ports) {
    if (port !== excluded && port.side && Number.isInteger(port.slot)) {
      used.add(port.side + ':' + port.slot);
    }
  }
  return used;
}

function findFreeSlotOnSide(draft, side, used, byPosition, afterSlot) {
  const count = slotCount(draft.rows, draft.cols, side);
  const horizontal = side === 'top' || side === 'bottom';
  const edgeLength = (horizontal ? draft.cols : draft.rows) * CELL;
  const cursorPoint = slotOffset(draft.rows, draft.cols, side, afterSlot);
  const cursorPosition = cursorPoint && (horizontal ? cursorPoint.x : cursorPoint.y);
  let firstSlot = null;
  let firstPosition = Infinity;
  for (let slot = 0; slot < count; slot += 1) {
    if (used.has(side + ':' + slot)) continue;
    if (!byPosition) return slot;
    // 交界槽编号追加在末尾，标注按预览坐标排列。
    const { x, y } = slotOffset(draft.rows, draft.cols, side, slot);
    let position = horizontal ? x : y;
    if (cursorPoint && position <= cursorPosition) position += edgeLength;
    if (position < firstPosition) {
      firstPosition = position;
      firstSlot = slot;
    }
  }
  return firstSlot;
}

export function firstFreeSlotOnSide(draft, side, excluded) {
  return findFreeSlotOnSide(draft, side, occupiedSlots(draft.ports, excluded), false);
}

export function freeSlotFor(draft, direction, excluded) {
  const used = occupiedSlots(draft.ports, excluded);
  const defaultSides = annotationSides[direction] || ['top', 'bottom', 'left', 'right'];
  const cursor = draft.portPlacementCursors?.[direction];
  const sides = cursor
    ? [cursor.side, ...defaultSides.filter(side => side !== cursor.side)]
    : defaultSides;
  for (const side of sides) {
    const afterSlot = side === cursor?.side ? cursor.slot : undefined;
    const slot = findFreeSlotOnSide(draft, side, used, Boolean(direction), afterSlot);
    if (slot !== null) return { side, slot };
  }
  return null;
}

function planDraftPortMove(draft, portId, side, slot) {
  if (!canEditDraftStructure(draft)) return { status: 'invalid' };
  const port = draft.ports.find(item => item.id === portId);
  if (!port || !slotOffset(draft.rows, draft.cols, side, slot)) return { status: 'invalid' };
  if (draft.ports.some(item => item !== port && item.side === side && item.slot === slot)) {
    return { status: 'occupied' };
  }
  return { status: 'ok', port };
}

export function checkDraftPortPlacement(draft, portId, side, slot) {
  return planDraftPortMove(draft, portId, side, slot).status;
}

export function moveDraftPort(draft, portId, side, slot) {
  const { status, port } = planDraftPortMove(draft, portId, side, slot);
  if (status !== 'ok') return status;
  if (port.side !== side || port.slot !== slot) {
    draft.portPlacementCursors = { ...draft.portPlacementCursors, [port.direction]: { side, slot } };
  }
  port.side = side;
  port.slot = slot;
  return 'ok';
}

export function normalizeDraftPorts(draft) {
  const used = new Set();
  for (const port of draft.ports) {
    const valid = port.side && Number.isInteger(port.slot) &&
      slotOffset(draft.rows, draft.cols, port.side, port.slot) &&
      !used.has(port.side + ':' + port.slot);
    if (valid) {
      used.add(port.side + ':' + port.slot);
      continue;
    }
    const slot = freeSlotFor(draft, undefined, port);
    if (slot) {
      port.side = slot.side;
      port.slot = slot.slot;
      used.add(slot.side + ':' + slot.slot);
    } else {
      port.side = null;
      port.slot = null;
    }
  }
}

export function validateDraftPorts(draft) {
  const used = new Set();
  for (const port of draft.ports) {
    if (!port.name || !port.name.trim()) return { ok: false, reason: t('管脚名称不能为空'), portId: port.id };
    if (port.direction !== 'in' && port.direction !== 'out') return { ok: false, reason: t('管脚方向无效'), portId: port.id };
    if (!port.side || !Number.isInteger(port.slot) ||
        !slotOffset(draft.rows, draft.cols, port.side, port.slot)) {
      return { ok: false, reason: t('管脚槽位无效'), portId: port.id };
    }
    const key = port.side + ':' + port.slot;
    if (used.has(key)) return { ok: false, reason: t('槽位重复'), portId: port.id };
    used.add(key);
  }
  return { ok: true };
}

const PORT_DETAIL_REASONS = new Set([
  'OUTPUT_PORT_UNDRIVEN',
  'INPUT_PORT_DRIVEN',
  'DUPLICATE_PORT_NET',
  'PORT_UNBOUND'
]);

export function extractLibraryErrorPortId(result) {
  if (!result || typeof result.detail !== 'string' || !result.detail) return null;
  if (PORT_DETAIL_REASONS.has(result.reason)) {
    return result.detail;
  }
  if (result.reason === 'INVALID_PORTS') {
    const colon = result.detail.indexOf(':');
    if (colon > 0 && colon < result.detail.length - 1) {
      return result.detail.slice(colon + 1);
    }
  }
  return null;
}

function safePinWorld(state, library, componentId, pinId) {
  const component = state && state.components ? state.components[componentId] : null;
  if (!component) return null;
  try {
    return pinWorld(component, pinId, library);
  } catch (err) {
    return null;
  }
}

export function resolveDraftSaveErrorTarget(draft, result) {
  if (!draft || !draft.state || !result) return null;
  const ports = Array.isArray(draft.ports) ? draft.ports : [];
  const portId = extractLibraryErrorPortId(result);
  const port = portId ? ports.find(item => item.id === portId) || null : null;
  const portName = port ? (port.name || port.id) : portId;
  const wireIds = [];
  const pinPoints = [];

  if (port && port.binding) {
    if (result.reason === 'INVALID_PORTS' && port.binding.kind === 'wire') {
      if (draft.state.wires && draft.state.wires[port.binding.wireId]) {
        wireIds.push(port.binding.wireId);
      }
    } else {
      let built = null;
      try {
        built = buildNets(draft.state, { definitions: draft.library, includeBarePins: true });
      } catch (err) {
        built = null;
      }
      if (built) {
        const netId = bindingNetId(built, port.binding);
        const net = netId !== undefined ? built.nets.find(item => item.id === netId) : null;
        if (net) {
          for (const wireId of net.wireIds || []) {
            if (draft.state.wires && draft.state.wires[wireId]) wireIds.push(wireId);
          }
          if (wireIds.length === 0 && port.binding.kind === 'pin') {
            const point = safePinWorld(draft.state, draft.library, port.binding.componentId, port.binding.pinId);
            if (point) pinPoints.push(point);
          }
        }
      }
    }
    return { portId: port.id, portName, wireIds, pinPoints };
  }

  if (result.reason === 'SECOND_DRIVER' && typeof result.detail === 'string' && result.detail) {
    let built = null;
    try {
      built = buildNets(draft.state, { definitions: draft.library, includeBarePins: true });
    } catch (err) {
      built = null;
    }
    const net = built ? built.nets.find(item => item.id === result.detail) : null;
    if (net) {
      for (const wireId of net.wireIds || []) {
        if (draft.state.wires && draft.state.wires[wireId]) wireIds.push(wireId);
      }
      for (const driver of net.driverPins || []) {
        const point = safePinWorld(draft.state, draft.library, driver.componentId, driver.pinId);
        if (point) pinPoints.push(point);
      }
      if (wireIds.length > 0 || pinPoints.length > 0) {
        return { portId: null, portName: null, wireIds, pinPoints };
      }
    }
  }

  return portId ? { portId, portName, wireIds, pinPoints } : null;
}

export function captureDraftBaseline(draft) {
  return {
    name: draft.name,
    description: draft.description || '',
    icon: draft.icon || null,
    iconBadge: draft.iconBadge || null,
    rows: draft.rows,
    cols: draft.cols,
    state: cloneValue(draft.state),
    ports: cloneValue(draft.ports),
    operationPanel: cloneValue(draft.operationPanel)
  };
}

// 运行状态与工作区引用必须原样恢复；只有瞬态 overlay 捕获时复制。
const WORKSPACE_FIELDS = ['state', 'evaluation', 'view', 'selection', 'mode', 'placeType', 'tool', 'placeDefinitionId', 'overlay'];
export function captureEditorWorkspace(app) {
  const workspace = {};
  for (const key of WORKSPACE_FIELDS) workspace[key] = key === 'overlay' ? cloneValue(app[key]) : app[key];
  return workspace;
}
export function restoreEditorWorkspace(app, workspace) {
  for (const key of WORKSPACE_FIELDS) app[key] = workspace[key];
}
export function draftHasChanges(draft, currentName = draft && draft.name) {
  if (!canEditDraftMetadata(draft) || !draft.baseline) return false;
  const baseline = draft.baseline;
  return currentName !== baseline.name ||
    (draft.description || '') !== (baseline.description || '') ||
    (draft.icon || null) !== (baseline.icon || null) ||
    (draft.iconBadge || null) !== (baseline.iconBadge || null) ||
    draft.rows !== baseline.rows || draft.cols !== baseline.cols ||
    JSON.stringify(draft.state) !== JSON.stringify(baseline.state) ||
    JSON.stringify(draft.ports) !== JSON.stringify(baseline.ports) ||
    JSON.stringify(draft.operationPanel) !== JSON.stringify(baseline.operationPanel);
}


export function createDraftDefinitionCandidate(draft, id, name, initialEvaluation) {
  return {
    id,
    name,
    ...(draft.description ? { description: draft.description } : {}),
    icon: draft.icon || null,
    iconBadge: draft.icon ? (draft.iconBadge || null) : null,
    circuit: cloneValue(draft.state),
    ports: cloneValue(draft.ports),
    size: { rows: draft.rows, cols: draft.cols },
    ...(draft.operationPanel ? { operationPanel: cloneValue(draft.operationPanel) } : {}),
    initialEvaluation
  };
}
