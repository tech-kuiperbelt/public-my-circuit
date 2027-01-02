// 职责：编辑命令管线（命令 → 校验 → 应用 → 重算 → 渲染）。
// 每个命令先深拷贝 state，在副本上修改并校验；失败只返回原因，绝不触碰入参。
import { DEFAULT_WIRE_LABEL_OFFSET } from './labels.js';
import { validMapping } from './devices.js';
import { addComponent, removeComponent, addWire, addFrame } from './state.js';
import {
  FRAME_DEFAULT_COLOR, FRAME_DEFAULT_LABEL, isValidClockDisplayMode, isValidClockFrequencyHz, isValidClockMode, isValidClockRunCycles, isValidToggle4Bits
} from './entities.js';
import { isValidRomData, isValidRomNotes } from './rom.js';
import { isValidToneIndex, isValidToneVolume } from './tone.js';
import {
  isValidBuzzerFrequency,
  isValidBuzzerVolume,
  isValidBuzzerWaveform
} from './buzzer.js';
import { normalizeClockPeriod, resetClockValues } from './clock.js';
import { REASONS } from './reasons.js';
import { copyGrid, copySourceOrigin } from './copy-layout.js';
import {
  CELL,
  PLUG4_BUS_PIN_ID,
  PLUG4_TYPE,
  WIRE_GRID,
  boundsOverlap,
  componentBounds,
  componentPinPoints,
  componentPins,
  directPlugMateings,
  isWireGridPoint,
  pinWorld,
  plugMatingPointKeys,
  pointInBounds,
  polylineOverlapsComponentEdge,
  segmentOverlapsBoundsEdge,
  segmentOverlapsComponentEdge,
  snapToWireGrid
} from './geometry.js';
import { buildNets } from './nets.js';
import {
  DATA_LINE_WIDTH,
  arrivalLaneSide,
  bandCellRect,
  bandCellsForPoints,
  bandSocketAllowances,
  closedRectsConflict,
  departureLaneSide,
  flipLaneSide,
  isBandLatticePoint,
  isBandWire,
  isWireLatticePoint,
  laneSideOf,
  mergeLaneOrientation,
  pinWidth,
  pointInClosedRect,
  pointStrictlyInsideStraightSegment,
  polylineProgressAtPoint,
  translateTwists,
  validTwistCells,
  validateBandGeometry,
  wireTwists,
  wireWidth
} from './band.js';
import { preferredNetColor, remapCopiedNetColors, isValidNetColor, netColorOfWire } from './net-colors.js';
import {
  extendsWireEnd,
  planStretchFreeEndPolylines,
  pointOnPolylineInterior,
  pointOnSegmentInterior,
  polylinePoints,
  segmentDirection,
  segmentDragAxis,
  simplify,
  translateSegment
} from './wire.js';
import { route, routeBand, buildWireMeta } from './router.js';
import {
  checkPlacement,
  checkComponentPlacement,
  checkConnect,
  isPinConnected
} from './validate.js';

function clone(state) {
  return JSON.parse(JSON.stringify(state));
}

function reject(reason, conflict) {
  if (conflict?.conflictWireId !== undefined) {
    const { conflictWireId, conflictReason } = conflict;
    return { ok: false, reason, conflictWireId, conflictReason };
  }
  return { ok: false, reason };
}

function requestedWireWidth(options) {
  return options && options.width === DATA_LINE_WIDTH ? DATA_LINE_WIDTH : 1;
}

function pointFitsWireWidth(point, width) {
  return isWireLatticePoint(point, width);
}

function routeForWidth(state, start, goal, options, width) {
  return width === DATA_LINE_WIDTH
    ? routeBand(state, start, goal, options)
    : route(state, start, goal, options);
}

function pinEndWidth(state, end, definitionOptions = {}) {
  const component = state.components[end.componentId];
  const pins = component ? componentPins(component, definitionOptions.definitions) : null;
  const pin = pins ? pins.find(candidate => candidate.id === end.pinId) : null;
  return pin ? pinWidth(pin) : 0;
}

function anchorWireWidth(state, anchor, definitionOptions = {}) {
  if (!anchor) return 1;
  if (anchor.kind === 'junction') {
    const host = state.wires[anchor.wireId];
    return host ? wireWidth(host) : 1;
  }
  if (anchor.kind === 'pin') {
    const width = pinEndWidth(state, anchor, definitionOptions);
    return width === DATA_LINE_WIDTH ? DATA_LINE_WIDTH : 1;
  }
  return 1;
}

function validateBandCandidate(state, points, endA, endB, width, definitionOptions, laneData) {
  const id = '__candidate__';
  const wire = { id, points, endA: endA || { kind: 'free' }, endB: endB || { kind: 'free' } };
  if (width === DATA_LINE_WIDTH) {
    wire.width = DATA_LINE_WIDTH;
    wire.laneSide = laneSideOf(laneData);
    if (laneData) setWireTwists(wire, copyLaneTwists(laneData));
  }
  const candidate = { ...state, wires: { ...state.wires, [id]: wire } };
  const check = validateBandGeometry(candidate, { definitions: definitionOptions.definitions });
  return check.ok ? { ok: true } : reject(check.reason);
}

function previewRoutedConnection(state, points, endA, endB, width, options) {
  const laneData = connectionLaneData(width, options);
  const band = validateBandCandidate(state, points, endA, endB, width, options, laneData);
  return band.ok ? { ok: true, points, ...laneData } : band;
}

function bandCellCenterKeys(wire) {
  const keys = new Set();
  for (const cell of bandCellsForPoints(wire && wire.points) || []) {
    keys.add((cell.x + WIRE_GRID / 2) + ',' + (cell.y + WIRE_GRID / 2));
  }
  return keys;
}

// 为异侧端接在连接新增的直线格中选一个交叉过渡格：不能落在原两线占用格内。
function pickConnectionTwistCell(points, sourceWire, targetWire, targetPoint, existingTwists) {
  const occupied = bandCellCenterKeys(sourceWire);
  for (const key of bandCellCenterKeys(targetWire)) occupied.add(key);
  for (const twist of existingTwists || []) occupied.add(twist.x + ',' + twist.y);
  const targetOrder = polylineProgressAtPoint(points, targetPoint);
  if (targetOrder === null) return null;
  let chosen = null;
  let chosenOrder = -1;
  for (const cell of validTwistCells(points)) {
    const key = cell.x + ',' + cell.y;
    if (occupied.has(key)) continue;
    const order = polylineProgressAtPoint(points, cell);
    if (order === null || order >= targetOrder) continue;
    if (order > chosenOrder) {
      chosen = cell;
      chosenOrder = order;
    }
  }
  return chosen;
}

function translateWireGeometry(wire, dx, dy) {
  wire.points = translateWirePoints(wire.points, dx, dy);
  if (wireWidth(wire) === DATA_LINE_WIDTH && wireTwists(wire).length > 0) {
    wire.twists = translateTwists(wire.twists, dx, dy);
  }
}

function copyLaneTwists(wire) {
  return wireTwists(wire).map(function (point) {
    return { x: point.x, y: point.y };
  });
}

// 仅写入新建的坐标数组，空数组沿用省略 twists 的存储格式。
function setWireTwists(wire, twists) {
  if (twists.length > 0) wire.twists = twists;
  else delete wire.twists;
}

// 插头跟随接入线的有效 0 位侧，不因插头角度插入交叉。
function connectionLaneData(width, current) {
  if (width !== DATA_LINE_WIDTH) return null;
  return {
    laneSide: laneSideOf(current),
    twists: copyLaneTwists(current),
    crossing: false,
    twist: null
  };
}

function applyMergedLaneData(wire, points, sourceWire, targetWire, targetPoint, lanePlan) {
  const sourceTwists = copyLaneTwists(sourceWire);
  const targetTwists = copyLaneTwists(targetWire);
  let connectorTwist = null;
  if (lanePlan.twistRequired) {
    connectorTwist = pickConnectionTwistCell(
      points, sourceWire, targetWire, targetPoint, sourceTwists.concat(targetTwists)
    );
    if (!connectorTwist) return reject(REASONS.LANE_CROSSING_NO_ROOM);
  }
  const twists = sourceTwists.concat(connectorTwist ? [connectorTwist] : [], targetTwists);
  wire.laneSide = lanePlan.laneSide;
  setWireTwists(wire, twists);
  return { ok: true, twist: connectorTwist };
}

function normalizeRotation(value) {
  return ((value % 4) + 4) % 4;
}

export function placeComponent(state, type, cx, cy, options) {
  const opts = options || {};
  const draft = clone(state);
  if (type === 'GAMEPAD8' && opts.mapping !== undefined && !validMapping(opts.mapping)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const check = checkPlacement(draft, type, cx, cy, opts);
  if (!check.ok) {
    return reject(check.reason);
  }
  const id = addComponent(draft, type, cx, cy, opts);
  if (type === 'CUSTOM') {
    draft.components[id].definitionId = opts.definitionId;
  }

  // 从元件栏放置时，新引脚若正好落在其它导线的 free 端点上，自动接上。
  // 与移动元件共用同一接管规则；接管属于拓扑变化，不能再用 skipA 跳过求值。
  const autoAttached = autoAttachFreeEnds(draft, [id], { definitions: opts.definitions });
  const failure = attachmentFailure(draft, autoAttached, { definitions: opts.definitions }, REASONS.ILLEGAL_GEOMETRY);
  if (failure) return failure;

  // 新引脚仍压在线身/多个 free 端点上时保持歧义：与移动元件一致，拒绝放置。
  for (const def of componentPins(draft.components[id], { definitions: opts.definitions }) || []) {
    const point = pinWorld(draft.components[id], def.id, opts.definitions);
    if (pinHitsForeignWire(draft, id, def.id, point)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }

  return autoAttached.size > 0
    ? { ok: true, state: draft, id }
    : { ok: true, state: draft, id, skipA: true };
}

export function removeComponentCommand(state, id) {
  const draft = clone(state);
  if (!draft.components[id]) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  removeComponent(draft, id);
  return { ok: true, state: draft };
}

export function removeComponentsCommand(state, ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  let removed = 0;
  for (const id of ids) {
    if (removeComponent(draft, id)) {
      removed += 1;
    }
  }
  if (removed === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  return { ok: true, state: draft };
}

function detachJunctionFromSet(end, deletedWireIds) {
  if (end && end.kind === 'junction' && deletedWireIds.has(end.wireId)) {
    return { kind: 'free' };
  }
  return end;
}

function normalizeFrameColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
    : FRAME_DEFAULT_COLOR;
}

function normalizeFrameLabel(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || FRAME_DEFAULT_LABEL;
}

// 分组框创建：世界坐标矩形，不参与元件/导线碰撞。
export function addFrameCommand(state, rect, opts) {
  const box = rect || {};
  const x = box.x;
  const y = box.y;
  const w = box.w;
  const h = box.h;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w <= 0 ||
    h <= 0
  ) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const options = opts || {};
  const draft = clone(state);
  const id = addFrame(draft, x, y, w, h, {
    color: normalizeFrameColor(options.color),
    label: normalizeFrameLabel(options.label)
  });
  return { ok: true, state: draft, id, geometryOnly: true };
}

export function updateFrameCommand(state, id, values) {
  const draft = clone(state);
  const frame = draft.frames[id];
  if (!frame) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const patch = values || {};
  if (patch.color !== undefined) {
    frame.color = normalizeFrameColor(patch.color);
  }
  if (patch.label !== undefined) {
    frame.label = normalizeFrameLabel(patch.label);
  }
  return { ok: true, state: draft, geometryOnly: true };
}

export function moveFrameCommand(state, id, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  const frame = draft.frames[id];
  if (!frame) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  frame.x += dx;
  frame.y += dy;
  return { ok: true, state: draft, geometryOnly: true };
}

export function removeFrameCommand(state, id) {
  const draft = clone(state);
  if (!draft.frames[id]) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  delete draft.frames[id];
  return { ok: true, state: draft, geometryOnly: true };
}

// 框选批量删除：元件、导线与分组框可同时删除；未选中的导线保留并拆开连接。
export function removeSelectionCommand(state, componentIds, wireIds, frameIds) {
  const components = Array.isArray(componentIds) ? componentIds : [];
  const wires = Array.isArray(wireIds) ? wireIds : [];
  const frames = Array.isArray(frameIds) ? frameIds : [];
  if (components.length === 0 && wires.length === 0 && frames.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  const deletedWireIds = new Set();
  for (const id of wires) {
    if (draft.wires[id]) {
      delete draft.wires[id];
      deletedWireIds.add(id);
    }
  }
  for (const id of Object.keys(draft.wires)) {
    const wire = draft.wires[id];
    wire.endA = detachJunctionFromSet(wire.endA, deletedWireIds);
    wire.endB = detachJunctionFromSet(wire.endB, deletedWireIds);
  }
  let removedComponents = 0;
  for (const id of components) {
    if (removeComponent(draft, id)) {
      removedComponents += 1;
    }
  }
  let removedFrames = 0;
  for (const id of frames) {
    if (draft.frames[id]) {
      delete draft.frames[id];
      removedFrames += 1;
    }
  }
  if (deletedWireIds.size === 0 && removedComponents === 0 && removedFrames === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  return { ok: true, state: draft };
}

// 复制选中的元件布局：只复制元件（不复制导线），目标块必须完全放得下。
// 旧接口仅做几何预检；自动接线后的校验由命令执行，预检通过不保证提交成功。
// snapshot: [{ type, definitionId?, cx, cy, rotation, on }]
// 复制实例只继承手柄配置，开关和按钮等运行控制仍按既有规则冷启。
function copiedMappings(controls) {
  if (!controls) return undefined;
  const sources = {}, children = {};
  for (const [id, value] of Object.entries(controls.sources)) {
    if (validMapping(value)) sources[id] = value.slice();
  }
  for (const [id, child] of Object.entries(controls.children)) {
    const nested = copiedMappings(child);
    if (nested) children[id] = nested;
  }
  return Object.keys(sources).length || Object.keys(children).length ? {sources, children} : undefined;
}

export function previewCopyComponents(state, snapshot, anchorCx, anchorCy, definitionOptions = {}) {
  if (
    !Array.isArray(snapshot) ||
    snapshot.length === 0 ||
    !Number.isInteger(anchorCx) ||
    !Number.isInteger(anchorCy)
  ) {
    return reject(REASONS.COPY_BLOCKED);
  }
  for (const item of snapshot) {
    if (!componentPins(item, definitionOptions.definitions) || !Number.isInteger(item.cx) || !Number.isInteger(item.cy)) {
      return reject(REASONS.COPY_BLOCKED);
    }
  }
  const origin = copySourceOrigin({ components: snapshot });
  const dx = anchorCx - origin.x / CELL;
  const dy = anchorCy - origin.y / CELL;
  const targets = snapshot.map(function (item) {
    return {
      type: item.type,
      definitionId: item.definitionId,
      cx: item.cx + dx,
      cy: item.cy + dy,
      rotation: item.rotation || 0,
      on: item.on,
      mapping: item.mapping?.slice(),
      deviceOverrides: copiedMappings(item.controlState),
      bits: item.bits && item.bits.slice(),
      data: item.data,
      notes: item.notes && clone(item.notes),
      label: item.label && clone(item.label),
      period: item.period,
      frequencyHz: item.frequencyHz,
      displayMode: item.displayMode,
      mode: item.mode,
      runCycles: item.runCycles,
      tone: item.tone,
      volume: item.volume,
      muted: item.muted,
      externalTone: item.externalTone,
      externalVolume: item.externalVolume,
      frequency: item.frequency,
      waveform: item.waveform
    };
  });

  const existingPins = componentPinKeys(state, definitionOptions);
  const existingBounds = componentBoundsList(state, definitionOptions);
  const existingWires = Object.values(state.wires).map(function (wire) {
    return { wire, bounds: polylineBounds(wire?.points || []) };
  });
  const bandCellRects = [];
  for (const wire of Object.values(state.wires)) {
    if (!isBandWire(wire)) continue;
    const cells = bandCellsForPoints(wire.points);
    if (!cells) return reject(REASONS.ILLEGAL_GEOMETRY);
    for (const cell of cells) bandCellRects.push(bandCellRect(cell));
  }
  const targetPins = new Set();
  let duplicateTargetPin = false;
  const probes = targets.map(function (target) {
    return {
      type: target.type,
      definitionId: target.definitionId,
      cx: target.cx,
      cy: target.cy,
      rotation: target.rotation
    };
  });
  const allowedExistingPinKeys = new Set();
  for (const probe of probes) {
    for (const existing of Object.values(state.components)) {
      const keys = plugMatingPointKeys(probe, existing, definitionOptions.definitions);
      if (keys) for (const key of keys) allowedExistingPinKeys.add(key);
    }
  }
  const allowedTargetPinKeys = new Set();
  for (let i = 0; i < probes.length; i += 1) {
    for (let j = i + 1; j < probes.length; j += 1) {
      const keys = plugMatingPointKeys(probes[i], probes[j], definitionOptions.definitions);
      if (keys) for (const key of keys) allowedTargetPinKeys.add(key);
    }
  }
  for (let targetIndex = 0; targetIndex < targets.length; targetIndex += 1) {
    const target = targets[targetIndex];
    const probe = probes[targetIndex];
    const targetBounds = componentBounds(probe, definitionOptions.definitions);
    for (const bounds of existingBounds) {
      if (boundsOverlap(bounds, targetBounds)) {
        return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
      }
    }
    for (const rect of bandCellRects) {
      if (closedRectsConflict(rect, targetBounds)) {
        return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
      }
    }
    for (const def of componentPins(probe, definitionOptions.definitions) || []) {
      const point = pinWorld(probe, def.id, definitionOptions.definitions);
      if (bandCellRects.some(rect => pointInClosedRect(point, rect))) {
        return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
      }
      const key = pointKeyOf(point);
      if (existingPins.has(key) && !allowedExistingPinKeys.has(key)) {
        return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
      }
      // 目标引脚落在导线上：只有“唯一一个 free 端点正好与该引脚重合”时才放行，
      // 后续由 autoAttachFreeEnds 接上；线身、多个端点仍拒绝。
      if (!freeEndpointTargetAt(state, point)) {
        for (const { wire } of existingWires) {
          if (isBandWire(wire)) continue;
          if (wirePassesThroughPoint(wire, point)) {
            return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
          }
        }
      }
      if (targetPins.has(key) && !allowedTargetPinKeys.has(key)) duplicateTargetPin = true;
      targetPins.add(key);
    }
    for (const { wire, bounds } of existingWires) {
      if (isBandWire(wire)) continue;
      if (boundsOverlap(bounds, targetBounds) && wirePassesThroughBounds(wire, targetBounds)) {
        return { ok: false, reason: REASONS.COPY_BLOCKED, targets };
      }
    }
  }
  return duplicateTargetPin
    ? { ok: false, reason: REASONS.COPY_BLOCKED, targets }
    : { ok: true, targets, dx, dy };
}

// 按数组顺序返回新 ID，兼容旧元件快照没有源 ID 的情况。
function addCopiedComponents(draft, targets) {
  const ids = [];
  for (const target of targets) {
    const id = addComponent(draft, target.type, target.cx, target.cy, {
      rotation: target.rotation,
      on: target.on,
      mapping: target.mapping?.slice(),
      bits: target.bits,
      data: target.data,
      notes: target.notes,
      label: target.label,
      period: target.period,
      frequencyHz: target.frequencyHz,
      displayMode: target.displayMode,
      mode: target.mode,
      runCycles: target.runCycles,
      tone: target.tone,
      volume: target.volume,
      muted: target.muted,
      externalTone: target.externalTone,
      externalVolume: target.externalVolume,
      frequency: target.frequency,
      waveform: target.waveform
    });
    if (target.type === 'CUSTOM') {
      draft.components[id].definitionId = target.definitionId;
      if (target.deviceOverrides) draft.components[id].controlState = target.deviceOverrides;
    }
    ids.push(id);
  }
  return ids;
}

// 接管后整条导线都会复检。保留各命令原有的拒绝原因，并指出首条几何冲突导线。
function attachmentFailure(draft, autoAttached, definitionOptions, geometryReason, validation) {
  if (autoAttached.size === 0) return null;
  for (const wireId of autoAttached) {
    const check = checkMovedWire(draft, wireId, draft.wires[wireId].points, definitionOptions, validation);
    if (!check.ok) {
      return reject(geometryReason, { conflictWireId: wireId, conflictReason: check.reason });
    }
  }
  return hasSecondDriver(draft, definitionOptions, validation?.built) ? reject(REASONS.SECOND_DRIVER) : null;
}

export function copyComponentsCommand(state, snapshot, anchorCx, anchorCy, definitionOptions = {}) {
  const preview = previewCopyComponents(state, snapshot, anchorCx, anchorCy, { definitions: definitionOptions.definitions });
  if (!preview.ok) {
    return reject(preview.reason);
  }
  const draft = clone(state);
  const ids = addCopiedComponents(draft, preview.targets);
  const autoAttached = autoAttachFreeEnds(draft, ids, { definitions: definitionOptions.definitions });
  const validation = autoAttached.size > 0 ? wireValidation(draft, definitionOptions) : null;
  const failure = attachmentFailure(draft, autoAttached, definitionOptions, REASONS.COPY_BLOCKED, validation);
  if (failure) return failure;
  return { ok: true, state: draft, ids };
}

// 复制选中元件 + 选中导线的完整布局。含元件时，导线端点若接未选中对象则拒绝；
// 纯导线复制（没有元件）时，外部 pin/junction 端点脱开为 free，副本成为独立悬空线。
function mapCopyEnd(end, componentMap, wireMap, dx, dy, detachExternal) {
  if (!end) {
    return { kind: 'free' };
  }
  if (end.kind === 'pin') {
    const componentId = componentMap.get(end.componentId);
    if (componentId) {
      return { kind: 'pin', componentId, pinId: end.pinId };
    }
    return detachExternal ? { kind: 'free' } : null;
  }
  if (end.kind === 'junction') {
    const wireId = wireMap.get(end.wireId);
    if (wireId) {
      return {
        kind: 'junction',
        wireId,
        point: { x: end.point.x + dx, y: end.point.y + dy }
      };
    }
    return detachExternal ? { kind: 'free' } : null;
  }
  return end.kind === 'free' ? clone(end) : { kind: 'free' };
}

export function previewCopySelection(state, snapshot, anchorCx, anchorCy, definitionOptions = {}) {
  const hasSnapshot = Boolean(snapshot);
  const components = hasSnapshot && Array.isArray(snapshot.components) ? snapshot.components : [];
  const wires = hasSnapshot && Array.isArray(snapshot.wires) ? snapshot.wires : [];
  const frames = hasSnapshot && Array.isArray(snapshot.frames) ? snapshot.frames : [];
  if (
    !hasSnapshot ||
    (components.length === 0 && wires.length === 0 && frames.length === 0) ||
    !Number.isInteger(anchorCx) ||
    !Number.isInteger(anchorCy)
  ) {
    return reject(REASONS.COPY_BLOCKED);
  }
  const detachExternal = components.length === 0;
  for (const frame of frames) {
    if (
      !Number.isFinite(frame.x) ||
      !Number.isFinite(frame.y) ||
      !Number.isFinite(frame.w) ||
      !Number.isFinite(frame.h) ||
      frame.w <= 0 ||
      frame.h <= 0
    ) {
      return reject(REASONS.COPY_BLOCKED);
    }
  }

  let componentPreview = { ok: true, targets: [], dx: 0, dy: 0 };
  let dxCells = 0;
  let dyCells = 0;
  if (components.length > 0) {
    componentPreview = previewCopyComponents(state, components, anchorCx, anchorCy, { definitions: definitionOptions.definitions });
    if (!componentPreview.ok) {
      return {
        ok: false,
        reason: componentPreview.reason,
        components: componentPreview.targets || [],
        wires: [],
        frames: []
      };
    }
    dxCells = componentPreview.dx;
    dyCells = componentPreview.dy;
  }

  let dx = dxCells * CELL;
  let dy = dyCells * CELL;
  if (components.length === 0) {
    const origin = copySourceOrigin(snapshot);
    if (!origin) {
      return reject(REASONS.COPY_BLOCKED);
    }
    const grid = copyGrid(snapshot);
    dx = Math.round((anchorCx * grid - origin.x) / WIRE_GRID) * WIRE_GRID;
    dy = Math.round((anchorCy * grid - origin.y) / WIRE_GRID) * WIRE_GRID;
  }


  const shiftedFrames = frames.map(function (frame) {
    return {
      x: frame.x + dx,
      y: frame.y + dy,
      w: frame.w,
      h: frame.h,
      color: frame.color,
      label: frame.label
    };
  });
  const fail = function (reason, componentTargets, wirePoints, conflict) {
    return {
      ...reject(reason, conflict),
      components: componentTargets || componentPreview.targets || [],
      wires: wirePoints || [],
      frames: shiftedFrames
    };
  };

  const sourceComponentIds = new Set(components.map(function (component) {
    return component.id;
  }));
  const sourceWireIds = new Set(wires.map(function (wire) {
    return wire.id;
  }));
  if (!detachExternal) {
    for (const wire of wires) {
      for (const end of [wire.endA, wire.endB]) {
        if (!end) {
          continue;
        }
        if (end.kind === 'pin' && !sourceComponentIds.has(end.componentId)) {
          return fail(REASONS.COPY_BLOCKED, componentPreview.targets, []);
        }
        if (end.kind === 'junction' && !sourceWireIds.has(end.wireId)) {
          return fail(REASONS.COPY_BLOCKED, componentPreview.targets, []);
        }
      }
    }
  }

  const shiftedWires = wires.map(function (wire) {
    const shifted = {
      id: wire.id,
      points: (wire.points || []).map(function (point) {
        return { x: point.x + dx, y: point.y + dy };
      })
    };
    if (wire.width === 4) {
      shifted.width = 4;
      shifted.laneSide = wire.laneSide === 'right' ? 'right' : 'left';
      const twists = translateTwists(wireTwists(wire), dx, dy);
      if (twists.length > 0) shifted.twists = twists;
    }
    return shifted;
  });
  const shiftedById = new Map();
  for (const wire of shiftedWires) {
    shiftedById.set(wire.id, wire);
  }

  const draft = clone(state);
  const componentMap = new Map();
  const copiedComponentIds = addCopiedComponents(draft, componentPreview.targets);
  components.forEach(function (component, index) {
    componentMap.set(component.id, copiedComponentIds[index]);
  });
  const frameIds = [];
  for (const frame of frames) {
    const id = addFrame(draft, frame.x + dx, frame.y + dy, frame.w, frame.h, {
      color: frame.color,
      label: frame.label
    });
    frameIds.push(id);
  }
  const wireMap = new Map();
  const colorOrders = remapCopiedNetColors(state, wires);
  if (!colorOrders) return reject(REASONS.COPY_BLOCKED);
  for (const wire of wires) {
    const shiftedWire = shiftedById.get(wire.id);
    const id = addWire(
      draft,
      shiftedWire.points,
      { kind: 'free' },
      { kind: 'free' },
      {
        width: wire.width,
        laneSide: shiftedWire.laneSide,
        twists: shiftedWire.twists
      }
    );
    wireMap.set(wire.id, id);
    if (isValidNetColor(wire.netColor)) {
      draft.wires[id].netColor = { color: netColorOfWire({ wires: { [wire.id]: wire } }, wire.id), order: colorOrders.get(wire.netColor.order) };
    }
  }
  for (const wire of wires) {
    const newId = wireMap.get(wire.id);
    const newWire = draft.wires[newId];
    const endA = mapCopyEnd(wire.endA, componentMap, wireMap, dx, dy, detachExternal);
    const endB = mapCopyEnd(wire.endB, componentMap, wireMap, dx, dy, detachExternal);
    if (!endA || !endB) {
      return fail(
        REASONS.COPY_BLOCKED,
        componentPreview.targets,
        shiftedWires.map(function (item) { return item.points; })
      );
    }
    newWire.endA = endA;
    newWire.endB = endB;
    if (wire.label) newWire.label = clone(wire.label);
  }

  const bounds = componentBoundsList(draft, definitionOptions);
  if (!junctionsValid(draft) || !wireCellsValid(draft, definitionOptions, bounds)) {
    return fail(
      REASONS.COPY_BLOCKED,
      componentPreview.targets,
      shiftedWires.map(function (item) { return item.points; })
    );
  }

  // 复制后的新引脚若正好落在已有/复制导线的 free 端点上，自动接上。
  // 预览与提交共用这份 draft，保证虚线框有效性与最终结果一致。
  const autoAttached = autoAttachFreeEnds(draft, Array.from(componentMap.values()), {
    definitions: definitionOptions.definitions
  });
  // 自动接线可能改变 net，整批校验共享接管后的拓扑和几何索引。
  const validation = wires.length > 0 || autoAttached.size > 0
    ? wireValidation(draft, definitionOptions, bounds)
    : null;

  for (const wire of wires) {
    const newId = wireMap.get(wire.id);
    const newWire = draft.wires[newId];
    if (!checkMovedWire(draft, newId, newWire.points, definitionOptions, validation).ok) {
      return fail(
        REASONS.COPY_BLOCKED,
        componentPreview.targets,
        shiftedWires.map(function (item) { return item.points; })
      );
    }
    const ends = [
      { end: newWire.endA, point: newWire.points[0] },
      { end: newWire.endB, point: newWire.points[newWire.points.length - 1] }
    ];
    for (const item of ends) {
      if (item.end && item.end.kind === 'free') {
        if (!movedEndpointValid(draft, newId, item.end, item.point, definitionOptions, validation)) {
          return fail(
            REASONS.COPY_BLOCKED,
            componentPreview.targets,
            shiftedWires.map(function (entry) { return entry.points; })
          );
        }
      }
    }
  }
  const failure = attachmentFailure(draft, autoAttached, definitionOptions, REASONS.COPY_BLOCKED, validation);
  if (failure) {
    return fail(
      failure.reason,
      componentPreview.targets,
      shiftedWires.map(function (item) { return item.points; }),
      failure
    );
  }

  for (const id of componentMap.values()) {
    const component = draft.components[id];
    for (const def of componentPins(component, definitionOptions.definitions) || []) {
      const point = pinWorld(component, def.id, definitionOptions.definitions);
      if (pinHitsForeignWire(draft, id, def.id, point)) {
        return fail(
          REASONS.COPY_BLOCKED,
          componentPreview.targets,
          shiftedWires.map(function (wire) { return wire.points; })
        );
      }
    }
  }

  const copiedBand = validateBandGeometry(draft, { definitions: definitionOptions.definitions });
  if (!copiedBand.ok) {
    return fail(
      copiedBand.reason,
      componentPreview.targets,
      shiftedWires.map(function (wire) { return wire.points; })
    );
  }

  return {
    ok: true,
    state: draft,
    components: componentPreview.targets,
    wires: shiftedWires.map(function (wire) { return wire.points; }),
    frames: shiftedFrames,
    componentIds: Array.from(componentMap.values()),
    wireIds: Array.from(wireMap.values()),
    frameIds,
    dx: dxCells,
    dy: dyCells
  };
}

export function copySelectionCommand(state, snapshot, anchorCx, anchorCy, definitionOptions = {}) {
  const preview = previewCopySelection(state, snapshot, anchorCx, anchorCy, { definitions: definitionOptions.definitions });
  if (!preview.ok) {
    return reject(preview.reason, preview);
  }
  return {
    ok: true,
    state: preview.state,
    componentIds: preview.componentIds,
    wireIds: preview.wireIds,
    frameIds: preview.frameIds
  };
}

export function toggleComponent(state, id) {
  const draft = clone(state);
  const component = draft.components[id];
  if (!component || component.type !== 'TOGGLE') {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  component.on = !component.on;
  return { ok: true, state: draft, inputOnly: true };
}

export function toggleComponentBit(state, id, index) {
  const component = state.components[id];
  if (!component || component.type !== 'TOGGLE4' ||
      !Number.isInteger(index) || index < 0 || index >= 4 ||
      !isValidToggle4Bits(component.bits)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  draft.components[id].bits[index] = !draft.components[id].bits[index];
  return { ok: true, state: draft, inputOnly: true };
}

export function setButtonPressed(state, id, pressed) {
  const draft = clone(state);
  const component = draft.components[id];
  if (!component || component.type !== 'BUTTON') {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  component.on = Boolean(pressed);
  return { ok: true, state: draft, inputOnly: true };
}

export function setClockPeriodCommand(state, id, period, frequencyHz) {
  const normalized = normalizeClockPeriod(period);
  const component = state.components[id];
  if (normalized === null || !component || component.type !== 'CLOCK') {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (frequencyHz !== undefined && !isValidClockFrequencyHz(frequencyHz)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  draft.components[id].period = normalized;
  if (frequencyHz !== undefined) {
    draft.components[id].frequencyHz = frequencyHz;
  } else {
    delete draft.components[id].frequencyHz;
  }
  return { ok: true, state: draft };
}

export function setClockConfigCommand(state, id, config) {
  const component = state.components[id];
  if (component?.type !== 'CLOCK' || !isValidClockMode(config?.mode) ||
      !isValidClockRunCycles(config.runCycles)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  draft.components[id].mode = config.mode;
  draft.components[id].runCycles = config.runCycles;
  // 只改调度配置，当前输出和求值现场保持不变。
  return { ok: true, state: draft, geometryOnly: true };
}

export function setClockDisplayModeCommand(state, id, displayMode) {
  const component = state.components[id];
  if (component?.type !== 'CLOCK' || !isValidClockDisplayMode(displayMode)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  if (displayMode === 'frequency') {
    draft.components[id].displayMode = 'frequency';
  } else {
    delete draft.components[id].displayMode;
  }
  // 只改显示偏好，当前输出、求值现场与脉冲计数保持不变。
  return { ok: true, state: draft, geometryOnly: true };
}

export function resetClocksCommand(state) {
  const reset = resetClockValues(state);
  return { ok: true, state: reset.state };
}

export function setRomContentCommand(state, id, patch) {
  const component = state && state.components && state.components[id];
  if (!component || component.type !== 'ROM' || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const hasData = Object.prototype.hasOwnProperty.call(patch, 'data');
  const hasNotes = Object.prototype.hasOwnProperty.call(patch, 'notes');
  if (!hasData && !hasNotes) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (hasData && !isValidRomData(patch.data)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  let nextNotes;
  if (hasNotes) {
    if (patch.notes === null || patch.notes === undefined) {
      nextNotes = undefined;
    } else if (typeof patch.notes === 'object' && !Array.isArray(patch.notes) && Object.keys(patch.notes).length === 0) {
      nextNotes = undefined;
    } else if (isValidRomNotes(patch.notes)) {
      nextNotes = { ...patch.notes };
    } else {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }
  const draft = clone(state);
  const target = draft.components[id];
  const dataChanged = hasData && patch.data !== target.data;
  if (hasData) {
    target.data = patch.data;
  }
  if (hasNotes) {
    if (nextNotes) {
      target.notes = nextNotes;
    } else {
      delete target.notes;
    }
  }
  if (!dataChanged) {
    return { ok: true, state: draft, geometryOnly: true };
  }
  return { ok: true, state: draft };
}

const isBoolean = value => typeof value === 'boolean';

const TONE_CONFIG_VALIDATORS = {
  tone: isValidToneIndex,
  volume: isValidToneVolume,
  muted: isBoolean,
  externalTone: isBoolean,
  externalVolume: isBoolean
};

const BUZZER_CONFIG_VALIDATORS = {
  frequency: isValidBuzzerFrequency,
  volume: isValidBuzzerVolume,
  waveform: isValidBuzzerWaveform,
  muted: isBoolean
};

function setAudioConfig(state, id, patch, type, validators) {
  const component = state && state.components && state.components[id];
  if (!component || component.type !== type ||
      !patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(key => !Object.hasOwn(validators, key))) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  // 仅写入白名单内通过校验的自有字段，包括不可枚举的配置项。
  const changes = {};
  for (const [key, validate] of Object.entries(validators)) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    if (!validate(value)) return reject(REASONS.ILLEGAL_GEOMETRY);
    changes[key] = value;
  }
  const draft = clone(state);
  Object.assign(draft.components[id], changes);
  // 纯配置修改不改变拓扑与管脚，不影响 L2 求值结果，仅由 L3 同步音频与重绘。
  return { ok: true, state: draft, geometryOnly: true };
}

export function setToneConfigCommand(state, id, patch) {
  return setAudioConfig(state, id, patch, 'TONE_GENERATOR', TONE_CONFIG_VALIDATORS);
}

export function setBuzzerConfigCommand(state, id, patch) {
  return setAudioConfig(state, id, patch, 'BUZZER', BUZZER_CONFIG_VALIDATORS);
}

function wirePassesThroughPoint(wire, point) {
  const points = (wire && wire.points) || [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if ((a.x === point.x && a.y === point.y) || (b.x === point.x && b.y === point.y)) {
      return true;
    }
    if (pointOnSegmentInterior(point, a, b)) {
      return true;
    }
  }
  return false;
}

function wirePassesThroughBounds(wire, bounds) {
  for (const point of polylinePoints((wire && wire.points) || [])) {
    if (pointInBounds(point, bounds, false)) {
      return true;
    }
  }
  return false;
}

function pinHitsForeignWire(state, componentId, pinId, point) {
  for (const wire of Object.values(state.wires)) {
    const attachedHere = [wire.endA, wire.endB].some(function (end) {
      return Boolean(end) && end.kind === 'pin' &&
        end.componentId === componentId && end.pinId === pinId;
    });
    if (attachedHere) {
      continue;
    }
    if (isBandWire(wire)) {
      const cells = bandCellsForPoints(wire.points);
      if (!cells) return true;
      if (cells.some(cell => pointInClosedRect(point, bandCellRect(cell)))) {
        return true;
      }
      continue;
    }
    if (wirePassesThroughPoint(wire, point)) {
      return true;
    }
  }
  return false;
}

function componentPinContactsValid(state, ids, definitionOptions) {
  for (const id of ids) {
    const component = state.components[id];
    const points = componentPinPoints(component, definitionOptions.definitions);
    if (!points) continue;
    for (let i = 0; i < points.pins.length; i += 1) {
      if (pinHitsForeignWire(state, id, points.pins[i].id, points.points[i])) return false;
    }
  }
  return true;
}

function touchedWiresValid(state, ids, definitionOptions) {
  // 最终候选已固定；所有受影响导线共用同一套几何、管脚与 net 索引。
  const validation = ids.length ? wireValidation(state, definitionOptions) : null;
  for (const id of ids) {
    if (!checkMovedWire(state, id, state.wires[id].points, definitionOptions, validation).ok) return false;
  }
  return true;
}

function freeWireEndsAt(state, point) {
  const hits = [];
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    const points = wire && wire.points;
    if (!points || points.length < 2) {
      continue;
    }
    const ends = [
      { end: wire.endA, side: 'A', point: points[0] },
      { end: wire.endB, side: 'B', point: points[points.length - 1] }
    ];
    for (const item of ends) {
      if (item.end && item.end.kind === 'free' && samePoint(item.point, point)) {
        hits.push({ wireId, side: item.side });
      }
    }
  }
  return hits;
}

// 元件移动后，若某个未接线引脚正好落在其它导线的 free 端点上，就把该端接上。
// 一个点上有多个 free 端时保持歧义并交给后续 pinHitsForeignWire 拒绝。
function freeEndpointTargetAt(state, point) {
  if (freeWireEndsAt(state, point).length !== 1) {
    return false;
  }
  let touching = 0;
  for (const wire of Object.values(state.wires)) {
    if (wirePassesThroughPoint(wire, point)) {
      touching += 1;
    }
  }
  return touching === 1;
}

function detachBandPlugEnd(wire, side, component) {
  if (wireWidth(wire) !== DATA_LINE_WIDTH || !component || component.type !== PLUG4_TYPE) return false;
  const endpoint = side === 'A' ? wire.endA : wire.endB;
  if (!endpoint || endpoint.pinId !== PLUG4_BUS_PIN_ID) return false;
  const bounds = componentBounds(component);
  const center = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  const points = wire.points.map(point => ({ x: point.x, y: point.y }));
  const oldPoint = side === 'A' ? points[0] : points[points.length - 1];
  const dx = Math.sign(oldPoint.x - center.x);
  const dy = Math.sign(oldPoint.y - center.y);
  if ((dx === 0 && dy === 0) || (dx !== 0 && dy !== 0)) return false;
  const step = { x: dx * WIRE_GRID, y: dy * WIRE_GRID };
  const newPoint = { x: oldPoint.x + step.x, y: oldPoint.y + step.y };
  const rest = side === 'A' ? points.slice(1) : points.slice(0, -1);
  if (rest.length === 0) return false;
  const adjacent = side === 'A' ? rest[0] : rest[rest.length - 1];
  let nextPoints;
  if (samePoint(adjacent, newPoint)) {
    if (rest.length >= 2) {
      nextPoints = rest;
    } else {
      const far = { x: newPoint.x + step.x, y: newPoint.y + step.y };
      nextPoints = side === 'A' ? [far, rest[0]] : [rest[0], far];
    }
  } else {
    nextPoints = side === 'A' ? [newPoint].concat(rest) : rest.concat([newPoint]);
  }
  if (nextPoints.length < 2) return false;
  wire.points = simplify(nextPoints.map(point => ({ x: point.x, y: point.y })));
  if (Array.isArray(wire.twists)) {
    const kept = wire.twists.filter(twist => pointStrictlyInsideStraightSegment(wire.points, twist));
    if (kept.length > 0) wire.twists = kept.map(point => ({ x: point.x, y: point.y }));
    else delete wire.twists;
  }
  return true;
}

function detachComponentPinEnds(state, componentIds) {
  const ids = new Set(componentIds);
  const detached = new Set();
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    for (const side of ['A', 'B']) {
      const end = side === 'A' ? wire.endA : wire.endB;
      if (end && end.kind === 'pin' && ids.has(end.componentId)) {
        detachBandPlugEnd(wire, side, state.components[end.componentId]);
        if (side === 'A') {
          wire.endA = { kind: 'free' };
        } else {
          wire.endB = { kind: 'free' };
        }
        detached.add(wireId);
      }
    }
  }
  return detached;
}

function autoAttachFreeEnds(state, componentIds, definitionOptions = {}) {
  const attached = new Set();
  for (const componentId of componentIds) {
    const component = state.components[componentId];
    if (!component) {
      continue;
    }
    for (const def of componentPins(component, definitionOptions.definitions) || []) {
      if (isPinConnected(state, componentId, def.id)) {
        continue;
      }
      const point = pinWorld(component, def.id, definitionOptions.definitions);
      const hits = freeWireEndsAt(state, point);
      if (hits.length !== 1) {
        continue;
      }
      const hit = hits[0];
      const wire = state.wires[hit.wireId];
      if (!wire || (def.width === 4 ? 4 : 1) !== wireWidth(wire)) {
        continue;
      }
      const pinEnd = { kind: 'pin', componentId, pinId: def.id };
      inheritWireLabel(wire, hit.side);
      if (hit.side === 'A') {
        wire.endA = pinEnd;
      } else {
        wire.endB = pinEnd;
      }
      attached.add(hit.wireId);
    }
  }
  return attached;
}

function hasSecondDriver(state, definitionOptions = {}, netIndex) {
  const { nets } = netIndex || buildNets(state, { definitions: definitionOptions.definitions });
  return nets.some(function (net) {
    return net.driverPins.length >= 2;
  });
}

function junctionsValid(state) {
  for (const wire of Object.values(state.wires)) {
    for (const end of [wire.endA, wire.endB]) {
      if (!end || end.kind !== 'junction') {
        continue;
      }
      const host = state.wires[end.wireId];
      if (!host) {
        return false;
      }
      if (!pointOnPolylineInterior(host.points, end.point).on) {
        return false;
      }
    }
  }
  return true;
}

function componentBoundsList(state, definitionOptions) {
  return Object.values(state.components).map(function (component) {
    return componentBounds(component, definitionOptions.definitions);
  });
}

function componentPinKeys(state, definitionOptions) {
  const pins = new Set();
  for (const component of Object.values(state.components)) {
    const points = componentPinPoints(component, definitionOptions.definitions);
    if (!points) continue;
    for (let i = 0; i < points.points.length; i += 1) {
      pins.add(pointKeyOf(points.points[i]));
    }
  }
  return pins;
}

function polylineBounds(points) {
  if (points.length === 0) return null;
  let minX = points[0].x;
  let maxX = minX;
  let minY = points[0].y;
  let maxY = minY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function wireEntersBounds(expanded, envelope, boundsList) {
  for (const bounds of boundsList) {
    if (!boundsOverlap(envelope, bounds)) continue;
    for (const point of expanded) {
      if (pointInBounds(point, bounds, false)) return true;
    }
  }
  return false;
}

function wireCellsValid(state, definitionOptions = {}, boundsList = componentBoundsList(state, definitionOptions)) {
  const components = [];
  let componentsReady = false;
  for (const wire of Object.values(state.wires)) {
    const points = wire?.points || [];
    if (isBandWire(wire)) {
      if (!componentsReady) {
        const ids = Object.keys(state.components || {});
        for (let i = 0; i < ids.length; i += 1) {
          components.push({ componentId: ids[i], bounds: boundsList[i] });
        }
        componentsReady = true;
      }
      const cells = bandCellsForPoints(points);
      if (!cells) return false;
      const sockets = bandSocketAllowances(state, wire, cells, definitionOptions.definitions);
      for (const cell of cells) {
        const rect = bandCellRect(cell);
        for (let ci = 0; ci < components.length; ci += 1) {
          const item = components[ci];
          if (!item.bounds || !closedRectsConflict(rect, item.bounds)) continue;
          const allowed = sockets.some(socket =>
            socket.componentId === item.componentId && socket.cellKey === cell.key);
          if (!allowed) return false;
        }
      }
      continue;
    }
    if (wireEntersBounds(polylinePoints(points), polylineBounds(points), boundsList)) return false;
  }
  return true;
}

function endPointOf(state, end, wire, side, definitionOptions = {}) {
  if (!end) {
    return null;
  }
  if (end.kind === 'pin') {
    const component = state.components[end.componentId];
    if (!component) {
      return null;
    }
    try {
      return pinWorld(component, end.pinId, definitionOptions.definitions);
    } catch (err) {
      return null;
    }
  }
  if (end.kind === 'junction') {
    return { x: end.point.x, y: end.point.y };
  }
  if (end.kind === 'free') {
    const points = (wire && wire.points) || [];
    if (points.length === 0) {
      return null;
    }
    const point = side === 'A' ? points[0] : points[points.length - 1];
    return { x: point.x, y: point.y };
  }
  return null;
}

// 引脚所在元件边的外法线；引脚在角点或不在边上时返回 null。
function pinEdgeNormal(component, pinId, definitionOptions = {}) {
  const pin = pinWorld(component, pinId, definitionOptions.definitions);
  const bounds = componentBounds(component, definitionOptions.definitions);
  const x0 = bounds.x;
  const x1 = bounds.x + bounds.w;
  const y0 = bounds.y;
  const y1 = bounds.y + bounds.h;
  if (pin.x === x0) {
    return { x: -1, y: 0 };
  }
  if (pin.x === x1) {
    return { x: 1, y: 0 };
  }
  if (pin.y === y0) {
    return { x: 0, y: -1 };
  }
  if (pin.y === y1) {
    return { x: 0, y: 1 };
  }
  return null;
}

// 若固定引脚后的第一/末段贴着元件边，先沿法线离开一个网格步再转折。
function escapePinEdge(component, pinId, points, atStart, definitionOptions = {}) {
  if (!component || !Array.isArray(points) || points.length < 2) {
    return points;
  }
  const pin = pinWorld(component, pinId, definitionOptions.definitions);
  const adjacentIndex = atStart ? 1 : points.length - 2;
  if (!segmentOverlapsComponentEdge(pin, points[adjacentIndex], component, { definitions: definitionOptions.definitions })) {
    return points;
  }
  const normal = pinEdgeNormal(component, pinId, { definitions: definitionOptions.definitions });
  if (!normal) {
    return points;
  }
  const step = { x: normal.x * WIRE_GRID, y: normal.y * WIRE_GRID };
  const outward = { x: pin.x + step.x, y: pin.y + step.y };
  const shiftedAdjacent = {
    x: points[adjacentIndex].x + step.x,
    y: points[adjacentIndex].y + step.y
  };
  if (atStart) {
    return simplify([pin, outward, shiftedAdjacent].concat(points.slice(2).map(function (point) {
      return { x: point.x, y: point.y };
    })));
  }
  return simplify(points.slice(0, points.length - 2).map(function (point) {
    return { x: point.x, y: point.y };
  }).concat([shiftedAdjacent, outward, pin]));
}

// 移动元件时保留原导线的候选折线：先试投影（少拐点），再试保留旧端点的 L 连接。
// 目的：不要因为端点移动就把整根线重布，从而丢掉线上的 T 点。
function stretchWireCandidates(points, atStart, newPoint) {
  if (!Array.isArray(points) || points.length < 2) {
    return [];
  }
  const oldPoint = atStart ? points[0] : points[points.length - 1];
  const adjacent = atStart ? points[1] : points[points.length - 2];
  if (samePoint(oldPoint, newPoint)) {
    return [points.map(function (point) {
      return { x: point.x, y: point.y };
    })];
  }
  const horizontal = oldPoint.y === adjacent.y;
  const clone = function (point) {
    return { x: point.x, y: point.y };
  };
  const head = points.slice(0, atStart ? 0 : points.length - 1).map(clone);
  const tail = points.slice(atStart ? 1 : points.length).map(clone);
  const out = [];
  const seen = new Set();

  function push(candidate) {
    const simple = simplify(candidate);
    const key = simple.map(function (point) {
      return point.x + ',' + point.y;
    }).join(';');
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(simple);
  }

  // 1) 把旧首/末段沿原轴延长或缩短，端点投影到旧线上。
  const projection = horizontal
    ? { x: newPoint.x, y: oldPoint.y }
    : { x: oldPoint.x, y: newPoint.y };
  push(atStart
    ? [clone(newPoint), projection].concat(tail)
    : head.concat([projection, clone(newPoint)]));

  // 2) 保留旧端点，用 L 形连接器接到新端点。
  const corner = horizontal
    ? { x: oldPoint.x, y: newPoint.y }
    : { x: newPoint.x, y: oldPoint.y };
  push(atStart
    ? [clone(newPoint), corner, clone(oldPoint)].concat(tail)
    : head.concat([clone(oldPoint), corner, clone(newPoint)]));

  return out;
}

// 插头重布线时保留仍在直段上的换位点，其余优先跟随插头位移。
// 只调整草稿，不能容纳全部换位点时拒绝整次移动，避免改变两端位序。
function relocatePlugTwists(wire, points, pinIsA) {
  if (!isBandWire(wire) || !wireTwists(wire).length) return true;
  const cells = validTwistCells(points);
  if (cells.length < wire.twists.length) return false;
  const available = new Map(cells.map(cell => [pointKeyOf(cell), cell]));
  const shifted = wire.twists.map(twist => available.delete(pointKeyOf(twist)) ? twist : null);
  const from = endpointPoint(wire.points, pinIsA);
  const to = endpointPoint(points, pinIsA);
  for (const [index, twist] of wire.twists.entries()) {
    if (shifted[index]) continue;
    const x = twist.x + to.x - from.x;
    const y = twist.y + to.y - from.y;
    let best = Infinity;
    for (const cell of available.values()) {
      const distance = Math.abs(cell.x - x) + Math.abs(cell.y - y);
      if (distance < best) {
        best = distance;
        shifted[index] = cell;
      }
    }
    available.delete(pointKeyOf(shifted[index]));
  }
  wire.twists = shifted;
  return true;
}

export function moveComponent(state, id, cx, cy, definitionOptions = {}) {
  const draft = clone(state);
  const component = draft.components[id];
  if (!component) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const directBefore = plugDirectMatingSignature(draft, definitionOptions);

  const check = checkComponentPlacement(
    draft,
    component,
    cx,
    cy,
    component.rotation || 0,
    id
  , { definitions: definitionOptions.definitions });
  if (!check.ok) {
    return reject(check.reason);
  }

  // 记录受影响的导线：一端接在该元件引脚上，另一端保持原位。
  // 两端都接在同一元件引脚上的“自环导线”不参与拉伸，随元件世界位移整体平移。
  const oldCx = component.cx;
  const oldCy = component.cy;
  const affected = [];
  const selfLoops = [];
  for (const wireId of Object.keys(draft.wires).sort()) {
    const wire = draft.wires[wireId];
    const aIsPin = Boolean(wire.endA) && wire.endA.kind === 'pin' && wire.endA.componentId === id;
    const bIsPin = Boolean(wire.endB) && wire.endB.kind === 'pin' && wire.endB.componentId === id;
    if (aIsPin && bIsPin) {
      selfLoops.push({ wireId });
      continue;
    }
    if (!aIsPin && !bIsPin) {
      continue;
    }
    const pinEnd = aIsPin ? wire.endA : wire.endB;
    const otherEnd = aIsPin ? wire.endB : wire.endA;
    const otherPoint = endPointOf(draft, otherEnd, wire, aIsPin ? 'B' : 'A', { definitions: definitionOptions.definitions });
    if (!otherPoint) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    affected.push({ wireId, pinEnd, otherEnd, otherPoint, pinIsA: aIsPin });
  }

  component.cx = cx;
  component.cy = cy;

  // 自环导线：保留 endA/endB 的 pin 身份，所有折点按元件世界位移整体平移。
  const moveDx = (cx - oldCx) * CELL;
  const moveDy = (cy - oldCy) * CELL;
  for (const item of selfLoops) {
    const wire = draft.wires[item.wireId];
    translateWireGeometry(wire, moveDx, moveDy);
  }

  // 受影响的线优先“保持拐点只拉伸”；拉伸都不合法时，无 T 锚点才重新布线。
  const moveValidation = affected.length > 0 ? wireValidation(draft, definitionOptions) : null;
  for (const item of affected) {
    const start = pinWorld(component, item.pinEnd.pinId, definitionOptions.definitions);
    const oldPoints = draft.wires[item.wireId].points;
    const candidates = stretchWireCandidates(oldPoints, item.pinIsA, start).map(function (candidate) {
      return escapePinEdge(component, item.pinEnd.pinId, candidate, item.pinIsA, { definitions: definitionOptions.definitions });
    });
    let chosen = null;
    for (const candidate of candidates) {
      if (checkMovedWire(draft, item.wireId, candidate, { definitions: definitionOptions.definitions }, moveValidation).ok) {
        chosen = candidate;
        break;
      }
    }

    if (!chosen) {
      // 有 T 锚点时，整根重布会拆掉锚点；直接拒绝，不静默拆线。
      if (wireHasIncomingJunction(draft, item.wireId)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
      const ignoreNetOf = collectNetWireIds(draft, [item.pinEnd, item.otherEnd], { definitions: definitionOptions.definitions });
      // 被重布线的线本身不能作为障碍，否则旧走线会把自己逼出绕行。
      const routingState = {
        nextId: draft.nextId,
        components: draft.components,
        wires: Object.assign({}, draft.wires)
      };
      delete routingState.wires[item.wireId];
      const routed = routeForWidth(routingState, start, item.otherPoint, Object.assign({}, {
        allowTouching: [start, item.otherPoint],
        ignoreNetOf
      }, { definitions: definitionOptions.definitions }), wireWidth(draft.wires[item.wireId]));
      if (!routed.ok) {
        return reject(routed.reason);
      }
      if (item.otherEnd.kind === 'junction') {
        const host = draft.wires[item.otherEnd.wireId];
        if (!host) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
        const hit = pointOnPolylineInterior(host.points, item.otherEnd.point);
        if (!hit.on) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
        if (!isValidJunctionDirection(routed.points, false, { points: host.points, index: hit.index })) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
      }
      // route 从被移动的引脚出发；折线顺序必须保持 endA→endB，否则 free 端点会错位。
      chosen = item.pinIsA ? routed.points : routed.points.slice().reverse();
      if (!relocatePlugTwists(draft.wires[item.wireId], chosen, item.pinIsA)) {
        return reject(REASONS.LANE_CROSSING_NO_ROOM);
      }
    }

    const nextPoints = chosen.map(p => ({ x: p.x, y: p.y }));
    draft.wires[item.wireId].points = nextPoints;
    updateValidationWireMeta(moveValidation, item.wireId, oldPoints, nextPoints);
  }

  // 受影响导线已更新到新引脚位置后，再判断新引脚是否压在其它导线上。
  // 顺序很重要：向右移动 NOT 时，旧线起点会短暂落在新输入引脚位置，
  // 若提前检查会误判为“引脚压线”。
  const autoAttached = autoAttachFreeEnds(draft, [id], { definitions: definitionOptions.definitions });
  if (!componentPinContactsValid(draft, [id], definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 最终校验：junction 仍锚定、导线不穿格、重布线后不与其它线产生非法接触。
  if (!junctionsValid(draft) || !wireCellsValid(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const touched = affected.concat(selfLoops).map((item) => item.wireId).concat(Array.from(autoAttached));
  if (!touchedWiresValid(draft, touched, definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (autoAttached.size > 0 && hasSecondDriver(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.SECOND_DRIVER);
  }

  const moved = autoAttached.size > 0
    ? { ok: true, state: draft }
    : { ok: true, state: draft, geometryOnly: true };
  return keepDirectTopologyChange(moved, directBefore, definitionOptions);
}

function translateWirePoints(points, dx, dy) {
  return (points || []).map(function (point) {
    return { x: point.x + dx, y: point.y + dy };
  });
}

// 插头与四脚元件直接插接形成的拓扑签名；直接插接变化时移动/旋转不能按纯几何提交。
function plugDirectMatingSignature(state, definitionOptions = {}) {
  if (!state || !state.components) return '';
  const parts = [];
  const mateings = directPlugMateings(state, definitionOptions.definitions);
  for (let i = 0; i < mateings.length; i += 1) {
    const { plugId, otherId, pairs } = mateings[i];
    for (let j = 0; j < pairs.length; j += 1) {
      const pair = pairs[j];
      parts.push(plugId + ':' + pair.plugPinId + '>' + otherId + ':' + pair.otherPinId);
    }
  }
  return parts.sort().join('|');
}

function keepDirectTopologyChange(result, beforeSignature, definitionOptions) {
  if (!result || !result.ok || !result.state || result.geometryOnly !== true) return result;
  if (beforeSignature === plugDirectMatingSignature(result.state, definitionOptions)) return result;
  const { geometryOnly: _geometryOnly, ...rest } = result;
  return rest;
}

// 组移动的元件放置校验：只和未移动的元件比较；移动元件之间相对位置不变。
function groupPlacementCheck(state, movedIds, dxCells, dyCells, definitionOptions = {}) {
  const unmovedIds = Object.keys(state.components).filter(function (id) {
    return !movedIds.has(id);
  });
  const movedPinsByKey = new Map();
  for (const id of movedIds) {
    const component = state.components[id];
    const cx = component.cx + dxCells;
    const cy = component.cy + dyCells;
    const probe = {
      type: component.type,
      definitionId: component.definitionId,
      cx,
      cy,
      rotation: component.rotation || 0
    };
    const targetBounds = componentBounds(probe, definitionOptions.definitions);
    for (const otherId of unmovedIds) {
      const other = state.components[otherId];
      if (boundsOverlap(componentBounds(other, definitionOptions.definitions), targetBounds)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
    const movedPoints = componentPinPoints(probe, definitionOptions.definitions);
    if (!movedPoints) continue;
    for (let i = 0; i < movedPoints.points.length; i += 1) {
      const point = movedPoints.points[i];
      const key = point.x + ',' + point.y;
      let list = movedPinsByKey.get(key);
      if (!list) movedPinsByKey.set(key, list = []);
      list.push({ probe, point });
    }
  }
  for (const otherId of unmovedIds) {
    const other = state.components[otherId];
    const otherPoints = componentPinPoints(other, definitionOptions.definitions);
    if (!otherPoints) continue;
    for (let i = 0; i < otherPoints.points.length; i += 1) {
      const world = otherPoints.points[i];
      const key = world.x + ',' + world.y;
      const matches = movedPinsByKey.get(key);
      if (!matches) continue;
      for (let mi = 0; mi < matches.length; mi += 1) {
        const item = matches[mi];
        const matedPoints = plugMatingPointKeys(item.probe, other, definitionOptions.definitions);
        if (matedPoints && matedPoints.has(key)) continue;
        return reject(REASONS.PIN_COINCIDENT);
      }
    }
  }
  return { ok: true };
}

// 多选整体拖动：元件按整格移动，选中导线/分组框一起平移；未选中的受影响导线拉伸/重布。
export function moveSelectionCommand(state, componentIds, wireIds, dx, dy, frameIds, definitionOptions = {}) {
  const componentList = Array.isArray(componentIds) ? componentIds : [];
  const wireList = Array.isArray(wireIds) ? wireIds : [];
  const frameList = Array.isArray(frameIds) ? frameIds : [];
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  const directBefore = plugDirectMatingSignature(draft, definitionOptions);
  const movedComponents = new Set();
  for (const id of componentList) {
    if (draft.components[id]) {
      movedComponents.add(id);
    }
  }
  const movedWires = new Set();
  for (const id of wireList) {
    if (draft.wires[id]) {
      movedWires.add(id);
    }
  }
  const movedFrames = new Set();
  for (const id of frameList) {
    if (draft.frames[id]) {
      movedFrames.add(id);
    }
  }
  if (movedComponents.size === 0 && movedWires.size === 0 && movedFrames.size === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (dx === 0 && dy === 0) {
    return { ok: true, state: draft, geometryOnly: true };
  }
  if ((movedComponents.size > 0 || movedFrames.size > 0) &&
      (dx % CELL !== 0 || dy % CELL !== 0)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (movedComponents.size === 0 && movedFrames.size === 0 &&
      (dx % WIRE_GRID !== 0 || dy % WIRE_GRID !== 0)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const dxCells = dx / CELL;
  const dyCells = dy / CELL;

  // 选中导线整体平移：pin 端必须在被移动元件上；
  // T 网络必须整组选中：junction 的宿主线和所有支线都要在选中集合里。
  for (const wireId of movedWires) {
    const wire = draft.wires[wireId];
    for (const end of [wire.endA, wire.endB]) {
      if (!end) {
        continue;
      }
      if (end.kind === 'pin' && !movedComponents.has(end.componentId)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
      if (end.kind === 'junction' && !movedWires.has(end.wireId)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
    for (const otherId of Object.keys(draft.wires)) {
      if (otherId === wireId) {
        continue;
      }
      const other = draft.wires[otherId];
      for (const end of [other.endA, other.endB]) {
        if (
          end &&
          end.kind === 'junction' &&
          end.wireId === wireId &&
          !movedWires.has(otherId)
        ) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
      }
    }
  }

  const placement = groupPlacementCheck(draft, movedComponents, dxCells, dyCells, { definitions: definitionOptions.definitions });
  if (!placement.ok) {
    return placement;
  }

  for (const id of movedComponents) {
    const component = draft.components[id];
    component.cx += dxCells;
    component.cy += dyCells;
  }

  for (const wireId of movedWires) {
    const wire = draft.wires[wireId];
    translateWireGeometry(wire, dx, dy);
    if (wire.endA && wire.endA.kind === 'junction') {
      wire.endA.point = { x: wire.endA.point.x + dx, y: wire.endA.point.y + dy };
    }
    if (wire.endB && wire.endB.kind === 'junction') {
      wire.endB.point = { x: wire.endB.point.x + dx, y: wire.endB.point.y + dy };
    }
  }

  for (const id of movedFrames) {
    const frame = draft.frames[id];
    frame.x += dx;
    frame.y += dy;
  }

  // 未选中的导线：两端都接被移动元件就整体平移；只接一端就拉伸/重布。
  const affected = new Set();
  let selectionValidation = null;
  for (const wireId of Object.keys(draft.wires)) {
    if (movedWires.has(wireId)) {
      continue;
    }
    const wire = draft.wires[wireId];
    const aMoved = Boolean(wire.endA) && wire.endA.kind === 'pin' &&
      movedComponents.has(wire.endA.componentId);
    const bMoved = Boolean(wire.endB) && wire.endB.kind === 'pin' &&
      movedComponents.has(wire.endB.componentId);
    if (!aMoved && !bMoved) {
      continue;
    }
    affected.add(wireId);
    if (aMoved && bMoved) {
      const oldPoints = wire.points;
      translateWireGeometry(wire, dx, dy);
      if (selectionValidation) {
        updateValidationWireMeta(selectionValidation, wireId, oldPoints, wire.points, wireWidth(wire));
      }
      continue;
    }

    const pinIsA = aMoved;
    const pinEnd = pinIsA ? wire.endA : wire.endB;
    const component = draft.components[pinEnd.componentId];
    const start = pinWorld(component, pinEnd.pinId, definitionOptions.definitions);
    const oldPoints = wire.points;
    const candidates = stretchWireCandidates(oldPoints, pinIsA, start).map(function (candidate) {
      return escapePinEdge(component, pinEnd.pinId, candidate, pinIsA, { definitions: definitionOptions.definitions });
    });
    if (!selectionValidation) {
      selectionValidation = wireValidation(draft, definitionOptions);
    }
    let chosen = null;
    for (const candidate of candidates) {
      if (checkMovedWire(draft, wireId, candidate, { definitions: definitionOptions.definitions }, selectionValidation).ok) {
        chosen = candidate;
        break;
      }
    }
    if (!chosen) {
      if (wireHasIncomingJunction(draft, wireId)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
      const otherEnd = pinIsA ? wire.endB : wire.endA;
      const otherPoint = endPointOf(draft, otherEnd, wire, pinIsA ? 'B' : 'A', { definitions: definitionOptions.definitions });
      const onGrid = isBandWire(wire) ? isBandLatticePoint : isWireGridPoint;
      if (!otherPoint || !onGrid(otherPoint)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
      const ignoreNetOf = collectNetWireIds(draft, [pinEnd, otherEnd], { definitions: definitionOptions.definitions });
      const routingState = {
        nextId: draft.nextId,
        components: draft.components,
        wires: Object.assign({}, draft.wires)
      };
      delete routingState.wires[wireId];
      const routed = routeForWidth(routingState, start, otherPoint, {
        allowTouching: [start, otherPoint],
        ignoreNetOf,
        definitions: definitionOptions.definitions
      }, wireWidth(wire));
      if (!routed.ok) {
        return reject(routed.reason);
      }
      if (otherEnd.kind === 'junction') {
        const host = draft.wires[otherEnd.wireId];
        if (!host) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
        const hit = pointOnPolylineInterior(host.points, otherEnd.point);
        if (!hit.on) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
        if (!isValidJunctionDirection(routed.points, false, { points: host.points, index: hit.index })) {
          return reject(REASONS.ILLEGAL_GEOMETRY);
        }
      }
      chosen = pinIsA ? routed.points : routed.points.slice().reverse();
      if (!relocatePlugTwists(wire, chosen, pinIsA)) {
        return reject(REASONS.LANE_CROSSING_NO_ROOM);
      }
    }
    const nextPoints = chosen.map(p => ({ x: p.x, y: p.y }));
    wire.points = nextPoints;
    updateValidationWireMeta(selectionValidation, wireId, oldPoints, nextPoints);
  }

  // 移动后的引脚若正好落在未选中导线的 free 端点上，自动接上。
  const autoAttached = autoAttachFreeEnds(draft, movedComponents, { definitions: definitionOptions.definitions });

  // 移动后的引脚不得压到其它导线。
  if (!componentPinContactsValid(draft, movedComponents, definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  if (!junctionsValid(draft) || !wireCellsValid(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const toCheck = new Set();
  for (const id of movedWires) {
    toCheck.add(id);
  }
  for (const id of affected) {
    toCheck.add(id);
  }
  for (const id of autoAttached) {
    toCheck.add(id);
  }
  const finalValidation = toCheck.size > 0 ? wireValidation(draft, definitionOptions) : null;
  for (const wireId of toCheck) {
    const wire = draft.wires[wireId];
    const checkWire = checkMovedWire(draft, wireId, wire.points, { definitions: definitionOptions.definitions }, finalValidation);
    if (!checkWire.ok) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    if (movedWires.has(wireId)) {
      const ends = [
        { end: wire.endA, point: wire.points[0] },
        { end: wire.endB, point: wire.points[wire.points.length - 1] }
      ];
      for (const item of ends) {
        if (item.end && item.end.kind === 'free') {
          if (!movedEndpointValid(draft, wireId, item.end, item.point, { definitions: definitionOptions.definitions }, finalValidation)) {
            return reject(REASONS.ILLEGAL_GEOMETRY);
          }
        }
      }
    }
  }

  if (autoAttached.size > 0 && hasSecondDriver(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.SECOND_DRIVER);
  }

  const moved = autoAttached.size > 0
    ? { ok: true, state: draft }
    : { ok: true, state: draft, geometryOnly: true };
  return keepDirectTopologyChange(moved, directBefore, definitionOptions);
}

function routeHostedGap(state, wireId, prefix, suffix, definitionOptions, validation) {
  const width = wireWidth(state.wires[wireId]);
  const start = prefix[prefix.length - 1];
  const goal = suffix[0];
  // 本线其余部分也占用线路空间，避免新路段与它们重叠或自交。
  const wires = { ...state.wires };
  delete wires[wireId];
  let suffixId = wireId + ':';
  while (suffixId in wires) suffixId += ':';
  if (prefix.length > 1) wires[wireId] = { points: prefix };
  if (suffix.length > 1) wires[suffixId] = { points: suffix };

  const netId = validation.built.netIdOfWire[wireId];
  const net = validation.built.nets.find(candidate => candidate.id === netId);
  const options = { ...definitionOptions, ignoreNetOf: [...net.wireIds, suffixId] };
  const routingState = { ...state, wires };
  const occupied = new Set(
    polylinePoints(prefix).slice(0, -1).concat(polylinePoints(suffix).slice(1)).map(pointKeyOf)
  );

  function validate(gap) {
    if (polylinePoints(gap).some(point => occupied.has(pointKeyOf(point)))) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const points = simplify(prefix.concat(gap.slice(1), suffix.slice(1)));
    const checked = validateWirePath(state, wireId, points, definitionOptions, validation);
    return checked.ok ? { ok: true, points: gap } : checked;
  }

  const forward = routeAndCheckWire(routingState, start, goal, options, validate, width);
  if (forward.ok) return forward;
  return routeAndCheckWire(routingState, goal, start, options, function (gap) {
    return validate(gap.slice().reverse());
  }, width);
}

function autoRouteHostedWire(state, wireId, junctions, definitionOptions) {
  const wire = state.wires[wireId];
  const width = wireWidth(wire);
  const expanded = simpleOrthogonalPoints(wire.points, width);
  if (!expanded) return reject(REASONS.ILLEGAL_GEOMETRY);
  const offsetOf = new Map(expanded.map((point, offset) => [pointKeyOf(point), offset]));
  const last = expanded.length - 1;
  const fixed = [[last, last]];
  // T 点两侧各保留一格直线；本线的 junction 端点也保留接入方向。
  for (const junction of junctions) {
    const offset = offsetOf.get(pointKeyOf(junction));
    if (offset === undefined || offset < WIRE_GRID || offset > last - WIRE_GRID) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    fixed.push([offset - WIRE_GRID, offset + WIRE_GRID]);
  }
  if (wire.endA?.kind === 'junction') fixed.push([0, WIRE_GRID]);
  if (wire.endB?.kind === 'junction') fixed.push([last - WIRE_GRID, last]);
  fixed.sort((a, b) => a[0] - b[0]);

  const validation = wireValidation(state, definitionOptions);
  let points = [expanded[0]];
  let position = 0;
  for (const [from, to] of fixed) {
    if (from > position) {
      const original = simplify(expanded.slice(position, from + 1));
      let gap = original;
      if (original.length > 2) {
        const suffix = simplify(expanded.slice(from));
        const routed = routeHostedGap(state, wireId, points, suffix, definitionOptions, validation);
        if (routed.ok) gap = routed.points;
      }
      points = simplify(points.concat(gap.slice(1)));
      position = from;
    }
    if (to > position) {
      points = simplify(points.concat(expanded.slice(position + 1, to + 1)));
      position = to;
    }
  }
  return validateWirePath(state, wireId, points, definitionOptions, validation);
}

// 对选中的导线重新自动布线，保持端点及 T 接点锚定，只重排折线几何。
// 多选时逐根按 id 排序重布；任一失败整体拒绝，已重布的候选不落盘。
export function autoRouteWires(state, wireIds, definitionOptions = {}) {
  const ids = Array.isArray(wireIds) ? wireIds.slice() : [];
  const seen = new Set();
  const ordered = ids.filter(function (id) {
    if (typeof id !== 'string' || seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  }).sort();
  if (ordered.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const draft = clone(state);
  const junctionsByHost = new Map(ordered.map(id => [id, []]));
  for (const wire of Object.values(draft.wires)) {
    for (const end of [wire.endA, wire.endB]) {
      if (end?.kind === 'junction') junctionsByHost.get(end.wireId)?.push(end.point);
    }
  }
  const routedIds = [];
  for (const wireId of ordered) {
    const wire = draft.wires[wireId];
    if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const start = endPointOf(draft, wire.endA, wire, 'A', { definitions: definitionOptions.definitions });
    const goal = endPointOf(draft, wire.endB, wire, 'B', { definitions: definitionOptions.definitions });
    if (!start || !goal || (start.x === goal.x && start.y === goal.y)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }

    const junctions = junctionsByHost.get(wireId);
    if (junctions.length > 0) {
      const routed = autoRouteHostedWire(draft, wireId, junctions, definitionOptions);
      if (!routed.ok) return routed;
      wire.points = routed.points;
      routedIds.push(wireId);
      continue;
    }

    // 被重布的线本身不能作为障碍；同 net 其它线保留精确接触限制，只放宽 1 格间距。
    const routingState = {
      nextId: draft.nextId,
      components: draft.components,
      wires: Object.assign({}, draft.wires)
    };
    delete routingState.wires[wireId];
    const ignoreNetOf = collectNetWireIds(draft, [wire.endA, wire.endB], {
      definitions: definitionOptions.definitions
    });
    const routeOptions = Object.assign({}, {
      allowTouching: [start, goal],
      ignoreNetOf
    }, { definitions: definitionOptions.definitions });

    const validation = wireValidation(draft, definitionOptions);
    const width = wireWidth(wire);
    let chosen = null;
    let reason = REASONS.NO_ROUTE;
    const forward = routeForWidth(routingState, start, goal, routeOptions, width);
    if (forward.ok) {
      const check = validateWirePath(draft, wireId, forward.points, definitionOptions, validation);
      if (check.ok) {
        chosen = forward.points;
      } else {
        reason = check.reason;
      }
    } else {
      reason = forward.reason;
    }

    // 反向再试一次：改变 Dijkstra 的 tie-break，提高 junction 端点垂直落线的成功率。
    if (!chosen) {
      const backward = routeForWidth(routingState, goal, start, routeOptions, width);
      if (backward.ok) {
        const candidate = backward.points.slice().reverse();
        const check = validateWirePath(draft, wireId, candidate, definitionOptions, validation);
        if (check.ok) {
          chosen = candidate;
        } else {
          reason = check.reason;
        }
      } else if (reason === REASONS.NO_ROUTE) {
        reason = backward.reason;
      }
    }

    if (!chosen) {
      return reject(reason);
    }
    draft.wires[wireId].points = JSON.parse(JSON.stringify(chosen));
    routedIds.push(wireId);
  }

  // 多选逐根重布后，后面的线可能改变与前面线的接触关系；对全部已重布线再验一次。
  const originals = routedIds.map(id => [id, state.wires[id].points]);
  const checked = validateWireChanges(draft, originals, definitionOptions);
  if (!checked.ok) return checked;

  return { ok: true, state: draft, wireIds: routedIds, geometryOnly: true };
}

// 两个旋转入口保留各自的放置校验，后续接线顺序完全一致。
function finishComponentRotation(draft, ids, definitionOptions) {
  const detached = detachComponentPinEnds(draft, ids);
  const autoAttached = autoAttachFreeEnds(draft, ids, { definitions: definitionOptions.definitions });
  if (!componentPinContactsValid(draft, ids, definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  if (!junctionsValid(draft) || !wireCellsValid(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const touched = new Set(Array.from(detached).concat(Array.from(autoAttached)));
  if (!touchedWiresValid(draft, touched, definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (autoAttached.size > 0 && hasSecondDriver(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.SECOND_DRIVER);
  }

  return touched.size > 0
    ? { ok: true, state: draft }
    : { ok: true, state: draft, geometryOnly: true };
}

export function rotateComponent(state, id, deltaSteps, definitionOptions = {}) {
  const draft = clone(state);
  const component = draft.components[id];
  if (!component) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const directBefore = plugDirectMatingSignature(draft, definitionOptions);
  const rotation = normalizeRotation((component.rotation || 0) + (deltaSteps || 0));
  const check = checkComponentPlacement(
    draft,
    component,
    component.cx,
    component.cy,
    rotation,
    id
  , { definitions: definitionOptions.definitions });
  if (!check.ok) {
    return reject(check.reason);
  }
  component.rotation = rotation;

  // 旋转会改变引脚位置：先解除本元件引脚上的导线端点，再按新位置自动接管
  // 仍与引脚重合的 free 端点。旋转 180° 时同一位置的线会接到对面的引脚。
  return keepDirectTopologyChange(
    finishComponentRotation(draft, [id], definitionOptions),
    directBefore,
    definitionOptions
  );
}

// 多选整体旋转：所有选中元件一起转；已接线端点先脱开，再按新引脚位置自动接管。
export function rotateSelectionCommand(state, componentIds, deltaSteps, definitionOptions = {}) {
  const ids = Array.isArray(componentIds) ? componentIds : [];
  if (ids.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const draft = clone(state);
  const directBefore = plugDirectMatingSignature(draft, definitionOptions);
  const steps = normalizeRotation(deltaSteps || 0);
  for (const id of ids) {
    const component = draft.components[id];
    if (!component) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }
  for (const id of ids) {
    const component = draft.components[id];
    component.rotation = normalizeRotation((component.rotation || 0) + steps);
  }
  for (const id of ids) {
    const component = draft.components[id];
    const check = checkComponentPlacement(
      draft,
      component,
      component.cx,
      component.cy,
      component.rotation,
      id
    , { definitions: definitionOptions.definitions });
    if (!check.ok) {
      return reject(check.reason);
    }
  }

  return keepDirectTopologyChange(
    finishComponentRotation(draft, ids, definitionOptions),
    directBefore,
    definitionOptions
  );
}

export function deleteWire(state, wireId) {
  const draft = clone(state);
  if (!draft.wires[wireId]) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  delete draft.wires[wireId];
  const wireIds = Object.keys(draft.wires);
  for (const id of wireIds) {
    const wire = draft.wires[id];
    wire.endA = detachJunction(wire.endA, wireId);
    wire.endB = detachJunction(wire.endB, wireId);
  }
  return { ok: true, state: draft };
}

function expandWireLattice(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const out = [{ x: points[0].x, y: points[0].y }];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    if ((dx === 0 && dy === 0) || (dx !== 0 && dy !== 0) ||
        Math.abs(b.x - a.x) % WIRE_GRID !== 0 || Math.abs(b.y - a.y) % WIRE_GRID !== 0) {
      return null;
    }
    let x = a.x;
    let y = a.y;
    while (x !== b.x || y !== b.y) {
      x += dx * WIRE_GRID;
      y += dy * WIRE_GRID;
      out.push({ x, y });
    }
  }
  return out;
}

function distanceToLineSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

// 被剪掉的 twist 不再存储，但仍影响右段起点的 0 位侧。
function splitLaneData(wire, leftPoints, rightPoints, removeIndex) {
  const leftTwists = [];
  const rightTwists = [];
  let rightLaneSide;
  if (wireWidth(wire) === DATA_LINE_WIDTH) {
    const baseSide = laneSideOf(wire);
    const rightStartProgress = (removeIndex + 1) * WIRE_GRID;
    let parity = 0;
    for (const twist of wireTwists(wire)) {
      const progress = polylineProgressAtPoint(wire.points, twist);
      if (progress === null) continue;
      if (pointStrictlyInsideStraightSegment(leftPoints, twist)) {
        leftTwists.push({ x: twist.x, y: twist.y });
      }
      if (pointStrictlyInsideStraightSegment(rightPoints, twist)) {
        rightTwists.push({ x: twist.x, y: twist.y });
      }
      if (progress <= rightStartProgress + 1e-9) parity ^= 1;
    }
    rightLaneSide = parity ? flipLaneSide(baseSide) : baseSide;
  }
  return { leftTwists, rightTwists, rightLaneSide };
}

// 剪刀剪断一根导线：在选中位置留出一段空隙，生成两段各自合法的导线。
// 普通线移除一个布线网格间隔；4 位线移除一个格心格（两段各留至少一格）。
export function cutWire(state, wireId, point, definitionOptions = {}) {
  const wire = state && state.wires ? state.wires[wireId] : null;
  if (!wire || !Array.isArray(wire.points) || wire.points.length < 2 ||
      !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const width = wireWidth(wire);
  const expanded = expandWireLattice(wire.points);
  if (!expanded || expanded.length < 5) return reject(REASONS.ILLEGAL_GEOMETRY);

  let leftExpanded;
  let rightExpanded;
  let removeIndex;
  if (width === DATA_LINE_WIDTH) {
    let bestIndex = -1;
    let bestDist = Infinity;
    for (let i = 2; i <= expanded.length - 3; i += 1) {
      const dist = (expanded[i].x - point.x) ** 2 + (expanded[i].y - point.y) ** 2;
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) return reject(REASONS.ILLEGAL_GEOMETRY);
    removeIndex = bestIndex;
    leftExpanded = expanded.slice(0, bestIndex);
    rightExpanded = expanded.slice(bestIndex + 1);
  } else {
    let bestIndex = -1;
    let bestDist = Infinity;
    for (let i = 1; i <= expanded.length - 3; i += 1) {
      const dist = distanceToLineSegment(point, expanded[i], expanded[i + 1]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) return reject(REASONS.ILLEGAL_GEOMETRY);
    removeIndex = bestIndex;
    leftExpanded = expanded.slice(0, bestIndex + 1);
    rightExpanded = expanded.slice(bestIndex + 1);
  }
  const leftPoints = simplify(leftExpanded);
  const rightPoints = simplify(rightExpanded);
  if (leftPoints.length < 2 || rightPoints.length < 2) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const { leftTwists, rightTwists, rightLaneSide } = splitLaneData(wire, leftPoints, rightPoints, removeIndex);
  const draft = clone(state);
  const source = draft.wires[wireId];
  const endA = source.endA ? clone(source.endA) : { kind: 'free' };
  const endB = source.endB ? clone(source.endB) : { kind: 'free' };
  const netColor = source.netColor ? clone(source.netColor) : undefined;

  source.points = leftPoints.map(p => ({ x: p.x, y: p.y }));
  source.endA = endA;
  source.endB = { kind: 'free' };
  if (width === DATA_LINE_WIDTH) {
    source.width = DATA_LINE_WIDTH;
    source.laneSide = laneSideOf(wire);
    setWireTwists(source, leftTwists);
  }
  const newId = addWire(
    draft,
    rightPoints.map(p => ({ x: p.x, y: p.y })),
    { kind: 'free' },
    endB,
    {
      width: width === DATA_LINE_WIDTH ? DATA_LINE_WIDTH : undefined,
      laneSide: rightLaneSide,
      twists: rightTwists
    }
  );
  if (netColor !== undefined) draft.wires[newId].netColor = netColor;

  // 重新绑定其它导线上的 T 接点：留在左段保持原宿主，落在右段改挂新线，
  // 被剪掉的空隙内接点脱开为 free。
  for (const other of Object.values(draft.wires)) {
    if (other.id === wireId || other.id === newId) continue;
    for (const side of ['endA', 'endB']) {
      const end = other[side];
      if (!end || end.kind !== 'junction' || end.wireId !== wireId) continue;
      if (pointOnPolylineInterior(leftPoints, end.point).on) {
        end.wireId = wireId;
      } else if (pointOnPolylineInterior(rightPoints, end.point).on) {
        end.wireId = newId;
      } else {
        const replacement = { kind: 'free' };
        if (end.label !== undefined) replacement.label = clone(end.label);
        other[side] = replacement;
      }
    }
  }

  if (!junctionsValid(draft)) return reject(REASONS.ILLEGAL_GEOMETRY);
  const band = validateBandGeometry(draft, { definitions: definitionOptions.definitions });
  if (!band.ok) return reject(band.reason);
  if (width !== DATA_LINE_WIDTH) {
    const freeEnds = [
      { wireId, point: { x: leftPoints[leftPoints.length - 1].x, y: leftPoints[leftPoints.length - 1].y } },
      { wireId: newId, point: { x: rightPoints[0].x, y: rightPoints[0].y } }
    ];
    for (const item of freeEnds) {
      if (!movedEndpointValid(draft, item.wireId, { kind: 'free' }, item.point,
        { definitions: definitionOptions.definitions })) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
  }
  if (hasSecondDriver(draft, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.SECOND_DRIVER);
  }
  return {
    ok: true,
    state: draft,
    id: wireId,
    newId,
    leftPoints: source.points,
    rightPoints: draft.wires[newId].points,
    removedIndex: removeIndex,
    laneSide: rightLaneSide,
    twists: width === DATA_LINE_WIDTH ? rightTwists : undefined
  };
}

function detachJunction(end, wireId) {
  if (end && end.kind === 'junction' && end.wireId === wireId) {
    return { kind: 'free' };
  }
  return end;
}

function endPoint(state, end, definitionOptions = {}) {
  if (!end) {
    return null;
  }
  if (end.kind === 'pin') {
    const component = state.components[end.componentId];
    if (!component) {
      return null;
    }
    try {
      const world = pinWorld(component, end.pinId, definitionOptions.definitions);
      return { x: world.x, y: world.y };
    } catch (err) {
      return null;
    }
  }
  if (end.kind === 'junction') {
    if (!end.point) {
      return null;
    }
    return { x: end.point.x, y: end.point.y };
  }
  return null;
}

function junctionHost(state, end) {
  if (!end || end.kind !== 'junction') {
    return { ok: true, host: null };
  }
  const wire = state.wires[end.wireId];
  if (!wire || !end.point) {
    return { ok: false };
  }
  const hit = pointOnPolylineInterior(wire.points, end.point);
  if (!hit.on || typeof hit.index !== 'number') {
    return { ok: false };
  }
  return {
    ok: true,
    host: { wireId: end.wireId, index: hit.index, points: wire.points }
  };
}

function collectNetWireIds(state, ends, definitionOptions = {}) {
  const built = buildNets(state, { definitions: definitionOptions.definitions });
  const seen = new Set();
  for (const end of ends) {
    if (!end) {
      continue;
    }
    let netId;
    if (end.kind === 'pin') {
      netId = built.netIdOfPin[end.componentId + ':' + end.pinId];
    } else if (end.kind === 'junction') {
      netId = built.netIdOfWire[end.wireId];
    }
    if (netId === undefined) {
      continue;
    }
    const net = built.nets.find(function (candidate) {
      return candidate.id === netId;
    });
    if (!net) {
      continue;
    }
    for (const wireId of net.wireIds) {
      seen.add(wireId);
    }
  }
  return Array.from(seen);
}

function junctionAdjacentDirection(points, atStart) {
  if (!points || points.length < 2) {
    return null;
  }
  if (atStart) {
    return segmentDirection(points[0], points[1]);
  }
  return segmentDirection(points[points.length - 2], points[points.length - 1]);
}

function isValidJunctionDirection(points, atStart, host) {
  const adjacent = junctionAdjacentDirection(points, atStart);
  if (!adjacent) return false;
  const point = endpointPoint(points, atStart);
  // 从接点向支线看：直段两侧或折点两个方向已被宿主占用，不能沿它们重叠。
  const outgoing = atStart ? adjacent : { x: -adjacent.x, y: -adjacent.y };
  const occupied = [];
  for (let i = 0; i < host.points.length - 1; i += 1) {
    const a = host.points[i], b = host.points[i + 1];
    if (pointOnSegmentInterior(point, a, b)) {
      occupied.push(segmentDirection(point, a), segmentDirection(point, b));
    } else if (samePoint(point, a)) {
      occupied.push(segmentDirection(point, b));
    } else if (samePoint(point, b)) {
      occupied.push(segmentDirection(point, a));
    }
  }
  return occupied.length === 2 && !occupied.some(dir => dir.x === outgoing.x && dir.y === outgoing.y);
}

export function previewConnect(state, endA, endB, definitionOptions = {}) {
  const width = requestedWireWidth(definitionOptions);
  const check = checkConnect(state, endA, endB, {
    definitions: definitionOptions.definitions,
    wireWidth: width
  });
  if (!check.ok) {
    return reject(check.reason);
  }

  const startPoint = endPoint(state, endA, { definitions: definitionOptions.definitions });
  const goalPoint = endPoint(state, endB, { definitions: definitionOptions.definitions });
  if (!startPoint || !goalPoint) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (!isWireLatticePoint(startPoint, width) || !isWireLatticePoint(goalPoint, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  for (const end of [endA, endB]) {
    if (end && end.kind === 'junction' && !isWireLatticePoint(end.point, width)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }

  const hostA = junctionHost(state, endA);
  if (!hostA.ok) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const hostB = junctionHost(state, endB);
  if (!hostB.ok) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 端点不得落在别人的导线上：几何重合不等于导通，落上去只会产生歧义。
  for (const item of [
    { end: endA, point: startPoint, host: hostA.host },
    { end: endB, point: goalPoint, host: hostB.host }
  ]) {
    const allowedWireId = item.end.kind === 'junction' && item.host ? item.end.wireId : null;
    if (touchesForeignWire(state, item.point, allowedWireId)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }

  const allowTouching = [startPoint, goalPoint];
  const ignoreNetOf = collectNetWireIds(state, [endA, endB], { definitions: definitionOptions.definitions });
  const routed = routeForWidth(state, startPoint, goalPoint, Object.assign({}, {
    allowTouching,
    ignoreNetOf
  }, { definitions: definitionOptions.definitions }), width);
  if (!routed.ok) {
    return reject(routed.reason);
  }
  if (polylineOverlapsComponentEdge(routed.points, Object.values(state.components), { definitions: definitionOptions.definitions })) {
    return reject(REASONS.WIRE_ON_COMPONENT_EDGE);
  }

  if (hostA.host && !isValidJunctionDirection(routed.points, true, hostA.host)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (hostB.host && !isValidJunctionDirection(routed.points, false, hostB.host)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  return previewRoutedConnection(state, routed.points, endA, endB, width, definitionOptions);
}


function touchesForeignWire(state, point, allowedWireId) {
  for (const wireId of Object.keys(state.wires)) {
    if (wireId === allowedWireId) {
      continue;
    }
    const wire = state.wires[wireId];
    const points = wire.points || [];
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if ((a.x === point.x && a.y === point.y) || (b.x === point.x && b.y === point.y)) {
        return true;
      }
      if (pointOnSegmentInterior(point, a, b)) {
        return true;
      }
    }
  }
  return false;
}

export function connect(state, endA, endB, definitionOptions = {}) {
  const width = requestedWireWidth(definitionOptions);
  const preview = previewConnect(state, endA, endB, {
    definitions: definitionOptions.definitions,
    width,
    laneSide: definitionOptions.laneSide,
    twists: definitionOptions.twists
  });
  if (!preview.ok) {
    return reject(preview.reason);
  }

  const draft = clone(state);
  const points = JSON.parse(JSON.stringify(preview.points));
  const id = addWire(draft, points, clone(endA), clone(endB), {
    width,
    laneSide: preview.laneSide !== undefined ? preview.laneSide : definitionOptions.laneSide,
    twists: preview.twists !== undefined ? preview.twists : definitionOptions.twists
  });
  return { ok: true, state: draft, id, points, laneSide: preview.laneSide, twists: preview.twists, crossing: preview.crossing, twist: preview.twist };
}

// ── 线段拖动 ────────────────────────────────────────────────────────────────
// 契约：端点不动；只把被拖的那一段沿垂直方向按 4 单位平移；相邻段可缩短到 0
// 并在简化中合并（可把凹陷段拖成直线），也可反向形成新的折线；两侧都有拐角时
// 只移动该段端点，触及导线端点时补 1 个拐点，整根线只有一段时两端各补 1 个。
// 最终按布线不变量重新校验。

function pointKeyOf(point) {
  return point.x + ',' + point.y;
}

function samePoint(a, b) {
  return a.x === b.x && a.y === b.y;
}

function simpleOrthogonalPoints(points, width = 1) {
  if (!Array.isArray(points) || points.length < 2) {
    return null;
  }
  for (const point of points) {
    if (!isWireLatticePoint(point, width)) {
      return null;
    }
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const horizontal = a.y === b.y && a.x !== b.x;
    const vertical = a.x === b.x && a.y !== b.y;
    if (!horizontal && !vertical) {
      return null;
    }
  }
  // 有共线中间点或重复点说明折线没有规范化；自身交叉/重叠会让同一单位点出现两次。
  if (simplify(points).length !== points.length) {
    return null;
  }
  const seen = new Set();
  const expanded = polylinePoints(points);
  for (const point of expanded) {
    const key = pointKeyOf(point);
    if (seen.has(key)) {
      return null;
    }
    seen.add(key);
  }
  return expanded;
}

function endpointPoint(points, atStart) {
  return atStart ? points[0] : points[points.length - 1];
}

// 端点规则：
// - pin 端点必须仍在引脚世界坐标上（不能移动）；
// - junction 端点必须仍在宿主折线内部，且支线不占用宿主方向；
// - free 端点没有额外锚定。
// 同时检查其它线锚在本线内部的 T 点仍落在新折线内部且接入方向有效。
function endpointsPreserved(state, wireId, points, definitionOptions = {}) {
  const wire = state.wires[wireId];
  for (const otherId of Object.keys(state.wires)) {
    if (otherId === wireId) {
      continue;
    }
    const other = state.wires[otherId];
    const ends = [
      { end: other.endA, atStart: true },
      { end: other.endB, atStart: false }
    ];
    for (const item of ends) {
      const end = item.end;
      if (!end || end.kind !== 'junction' || end.wireId !== wireId) {
        continue;
      }
      const hit = pointOnPolylineInterior(points, end.point);
      if (!hit.on) {
        return false;
      }
      if (!isValidJunctionDirection(other.points, item.atStart, { points, index: hit.index })) {
        return false;
      }
    }
  }

  const ends = [
    { end: wire.endA, atStart: true },
    { end: wire.endB, atStart: false }
  ];
  for (const item of ends) {
    const end = item.end;
    if (!end) {
      continue;
    }
    const point = endpointPoint(points, item.atStart);
    if (end.kind === 'pin') {
      const component = state.components[end.componentId];
      if (!component) {
        return false;
      }
      let world;
      try {
        world = pinWorld(component, end.pinId, definitionOptions.definitions);
      } catch (err) {
        return false;
      }
      if (!samePoint(point, world)) {
        return false;
      }
    } else if (end.kind === 'junction') {
      const host = state.wires[end.wireId];
      if (!host) {
        return false;
      }
      const hit = pointOnPolylineInterior(host.points, point);
      if (!hit.on) {
        return false;
      }
      if (!isValidJunctionDirection(points, item.atStart, { points: host.points, index: hit.index })) {
        return false;
      }
    }
  }
  return true;
}

function wireContactIndex(state, definitionOptions, ignoredWireId) {
  const wires = {};
  for (const id of Object.keys(state.wires || {})) {
    if (id === ignoredWireId) continue;
    const wire = state.wires[id];
    if (wireWidth(wire) === DATA_LINE_WIDTH) continue;
    wires[id] = wire;
  }
  return {
    built: buildNets(state, { definitions: definitionOptions.definitions }),
    meta: buildWireMeta({ wires }, { includeGates: false }).meta
  };
}

function wireValidation(state, definitionOptions, bounds = componentBoundsList(state, definitionOptions)) {
  return {
    ...wireContactIndex(state, definitionOptions),
    bounds,
    pins: componentPinKeys(state, definitionOptions)
  };
}

function updateValidationWireMeta(validation, wireId, oldPoints, newPoints, width = 1) {
  if (!validation || !validation.meta || width === DATA_LINE_WIDTH) return;
  const meta = validation.meta;
  if (oldPoints && oldPoints.length >= 2) {
    for (const point of polylinePoints(oldPoints)) {
      const key = pointKeyOf(point);
      const entries = meta.get(key);
      if (!entries) continue;
      let write = 0;
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i].wireId !== wireId) {
          entries[write] = entries[i];
          write += 1;
        }
      }
      if (write === 0) meta.delete(key);
      else entries.length = write;
    }
  }
  if (newPoints && newPoints.length >= 2) {
    const added = buildWireMeta({ wires: { [wireId]: { points: newPoints } } }, { includeGates: false }).meta;
    for (const [key, list] of added) {
      const existing = meta.get(key);
      if (existing) {
        for (const entry of list) existing.push(entry);
      } else {
        meta.set(key, list);
      }
    }
  }
}

function foreignWireTooClose(meta, netIds, netId, point, allowedWireId) {
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const entries = meta.get((point.x + dx) + ',' + (point.y + dy));
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.wireId !== allowedWireId && netIds[entry.wireId] !== netId) return true;
      }
    }
  }
  return false;
}

// 移动后的 free / junction 端点不能压在别的导线或引脚上；junction 豁免自己的宿主。
function movedEndpointValid(state, wireId, end, point, definitionOptions = {}, validation) {
  const { built, meta } = validation || wireContactIndex(state, definitionOptions, wireId);
  const allowedWireId = end.kind === 'junction' ? end.wireId : null;
  const key = pointKeyOf(point);
  const entries = meta.get(key);
  if (entries?.some(entry => entry.wireId !== wireId && entry.wireId !== allowedWireId)) {
    return false;
  }
  const netIds = built.netIdOfWire;
  if (foreignWireTooClose(meta, netIds, netIds[wireId], point, allowedWireId)) return false;
  const pins = validation?.pins || componentPinKeys(state, definitionOptions);
  return !pins.has(key);
}

function isDeclaredBranchContact(branch, hostId, point) {
  return [branch.endA, branch.endB].some(function (end, index) {
    return end?.kind === 'junction' && end.wireId === hostId &&
      samePoint(end.point, point) && samePoint(endpointPoint(branch.points, index === 0), point);
  });
}

// 与其它导线的接触规则与 router.validateCrossings / clearance 保持一致：
// 只允许“双方内部直穿 + 垂直 + 单线”的交叉及交叉点前后 1 格；
// 同 net 导线豁免 1 格间隙，但仍不允许共线重叠或端点/顶点接触。
function foreignContactsValid(state, wireId, expanded, definitionOptions, validation) {
  const { built, meta } = validation || wireContactIndex(state, definitionOptions, wireId);
  if (meta.size === 0) return true;
  const netIds = built.netIdOfWire;
  const netId = netIds[wireId];
  const gates = new Set();
  const requireDeclaredContacts = validation?.requireDeclaredContacts;

  for (let i = 1; i < expanded.length - 1; i += 1) {
    const point = expanded[i];
    const key = pointKeyOf(point);
    const entries = meta.get(key);
    if (!entries) continue;
    let crossing = null;
    let junction = false;
    for (const entry of entries) {
      if (entry.wireId === wireId) continue;
      if (entry.isVertex || entry.isEndpoint) {
        if (!requireDeclaredContacts) continue;
        if (!entry.isEndpoint || !isDeclaredBranchContact(state.wires[entry.wireId], wireId, point)) return false;
        junction = true;
        continue;
      }
      if (crossing) return false;
      crossing = entry;
    }
    if (!crossing) continue;
    if (junction) return false;

    const before = {
      x: Math.sign(point.x - expanded[i - 1].x),
      y: Math.sign(point.y - expanded[i - 1].y)
    };
    const after = {
      x: Math.sign(expanded[i + 1].x - point.x),
      y: Math.sign(expanded[i + 1].y - point.y)
    };

    // 与外来导线接触的这一点必须是本线的直穿点。
    if (before.x !== after.x || before.y !== after.y) {
      return false;
    }
    if (before.x * crossing.dir.x + before.y * crossing.dir.y !== 0) {
      return false;
    }
    gates.add(key);
    gates.add(pointKeyOf({ x: point.x + before.x, y: point.y + before.y }));
    gates.add(pointKeyOf({ x: point.x - before.x, y: point.y - before.y }));
  }

  for (let i = 1; i < expanded.length - 1; i += 1) {
    const point = expanded[i];
    if (gates.has(pointKeyOf(point))) continue;
    if (foreignWireTooClose(meta, netIds, netId, point)) return false;
  }
  return true;
}

function checkMovedWire(state, wireId, points, definitionOptions = {}, validation) {
  const sourceWire = state.wires[wireId];
  const width = wireWidth(sourceWire);
  const expanded = simpleOrthogonalPoints(points, width);
  if (!expanded) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (width !== DATA_LINE_WIDTH) {
    const envelope = polylineBounds(points);
    const boundsList = validation?.bounds || componentBoundsList(state, definitionOptions);
    const nearby = boundsList.filter(bounds => bounds &&
      envelope.x <= bounds.x + bounds.w && envelope.x + envelope.w >= bounds.x &&
      envelope.y <= bounds.y + bounds.h && envelope.y + envelope.h >= bounds.y);
    const edgePoints = validation?.edgePoints || points;
    for (let i = 1; i < edgePoints.length; i += 1) {
      for (const bounds of nearby) {
        if (segmentOverlapsBoundsEdge(edgePoints[i - 1], edgePoints[i], bounds)) {
          return reject(REASONS.WIRE_ON_COMPONENT_EDGE);
        }
      }
    }
    if (wireEntersBounds(expanded, envelope, nearby)) {
      return reject(REASONS.BLOCKED_BY_COMPONENT);
    }
    const pinSet = validation?.pins || componentPinKeys(state, definitionOptions);
    for (let i = 1; i < expanded.length - 1; i += 1) {
      if (pinSet.has(pointKeyOf(expanded[i]))) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
  }

  if (!endpointsPreserved(state, wireId, points, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const wire = sourceWire;
  const originalPoints = validation?.originalPoints || wire.points;
  const ends = [
    { end: wire.endA, atStart: true },
    { end: wire.endB, atStart: false }
  ];
  for (const item of ends) {
    const end = item.end;
    if (!end || end.kind === 'pin') {
      continue;
    }
    const point = endpointPoint(points, item.atStart);
    if (!samePoint(point, endpointPoint(originalPoints, item.atStart))) {
      if (!movedEndpointValid(state, wireId, end, point, definitionOptions, validation)) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
  }
  if (width !== DATA_LINE_WIDTH &&
      !foreignContactsValid(state, wireId, expanded, definitionOptions, validation)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const candidateState = {
    ...state,
    wires: {
      ...state.wires,
      [wireId]: { ...wire, points }
    }
  };
  const band = validateBandGeometry(candidateState, { definitions: definitionOptions.definitions });
  if (!band.ok) {
    return reject(band.reason);
  }
  return { ok: true };
}

function branchesAlongDraggedSegment(state, wireId, a, b, axis, delta) {
  const branches = [];
  for (const [id, branch] of Object.entries(state.wires)) {
    if (id === wireId) continue;
    let points;
    for (const [end, index] of [[branch.endA, 0], [branch.endB, branch.points.length - 1]]) {
      if (end?.kind !== 'junction' || end.wireId !== wireId || !pointOnSegmentInterior(end.point, a, b)) continue;
      points ??= branch.points.slice();
      points[index] = { ...end.point, [axis]: end.point[axis] + delta };
    }
    if (points) branches.push({ id, points: simplify(points) });
  }
  return branches;
}

function draggedWire(wire, points, twists) {
  const next = {
    ...wire,
    points,
    endA: junctionAt(wire.endA, points[0]),
    endB: junctionAt(wire.endB, points[points.length - 1])
  };
  if (wireWidth(wire) === DATA_LINE_WIDTH && twists !== undefined) {
    setWireTwists(next, copyLaneTwists({ twists }));
  }
  return next;
}

function translateTwistsOnSegment(twists, points, segmentIndex, axis, delta) {
  if (!Array.isArray(twists) || twists.length === 0) return twists;
  const a = points[segmentIndex];
  const b = points[segmentIndex + 1];
  const translated = twists.map(twist => {
    const next = { x: twist.x, y: twist.y };
    if (pointStrictlyInsideStraightSegment([a, b], twist)) next[axis] += delta;
    return next;
  });

  // 拖动横段也会改变相邻竖段的长度和方向（反之亦然）。
  // 从未移动的一端量距离，翻转时镜像；缩短时给后续交叉格留出空间。
  for (const [anchor, bend] of [[points[segmentIndex - 1], a], [points[segmentIndex + 2], b]]) {
    if (!anchor) continue;
    const adjacent = translated.filter(t => pointStrictlyInsideStraightSegment([anchor, bend], t));
    if (!adjacent.length) continue;
    const span = bend[axis] + delta - anchor[axis];
    if (Math.abs(span) < (adjacent.length + 1) * WIRE_GRID) continue;
    const distance = t => Math.abs(t[axis] - anchor[axis]);
    adjacent.sort((x, y) => distance(x) - distance(y));
    adjacent.forEach((t, i) => {
      const limit = Math.abs(span) - (adjacent.length - i) * WIRE_GRID;
      t[axis] = anchor[axis] + Math.sign(span) * Math.min(distance(t), limit);
    });
  }
  return translated;
}

function junctionAt(end, point) {
  return end?.kind === 'junction'
    ? { ...end, point: { x: point.x, y: point.y } }
    : end;
}

function validateDraggedWires(state, wires, definitionOptions) {
  // 同时替换候选后再校验，避免支线的旧折线或旧锚点参与碰撞检查。
  const candidate = { ...state, wires: { ...state.wires } };
  for (const { id, points, twists } of wires) {
    if (points.length < 2) return reject(REASONS.ILLEGAL_GEOMETRY);
    candidate.wires[id] = draggedWire(state.wires[id], points, twists);
  }
  const originals = wires.map(({ id }) => [id, state.wires[id].points]);
  return validateWireChanges(candidate, originals, definitionOptions);
}

function validateWireChanges(candidate, originals, definitionOptions, validation = wireValidation(candidate, definitionOptions)) {
  for (const [id, originalPoints] of originals) {
    const check = checkMovedWire(candidate, id, candidate.wires[id].points, definitionOptions, {
      ...validation,
      requireDeclaredContacts: true,
      originalPoints
    });
    if (!check.ok) return check;
  }
  return { ok: true };
}

// 单根线试布不同路径时，拓扑和其余导线不变，可以复用碰撞索引。
function validateWirePath(state, wireId, points, definitionOptions, validation, originalPoints = state.wires[wireId].points, wirePatch = null) {
  const wire = { ...state.wires[wireId], ...(wirePatch || {}), points };
  const candidate = { ...state, wires: { ...state.wires, [wireId]: wire } };
  const checked = validateWireChanges(candidate, [[wireId, originalPoints]], definitionOptions, validation);
  return checked.ok ? { ok: true, points } : checked;
}

// 只解析支线端点与宿主的关系，拼接几何由候选规划校验。
export function wireJunctionEnd(state, wireId, side, hostId) {
  const wire = state.wires[wireId];
  if (!wire || (side !== 'A' && side !== 'B')) return null;
  const end = wireEnd(wire, side);
  return end?.kind === 'junction' && (hostId === undefined || end.wireId === hostId) ? end : null;
}

// 同一根宿主上，只有 T 点所在末段的 free 端可以和该 T 点合并。
function freeEndOfJunctionSegment(state, end, point) {
  const host = end && state.wires[end.wireId];
  if (!end || !host || !isWireLatticePoint(end.point, wireWidth(host))) return null;
  for (const side of ['A', 'B']) {
    const target = freeSideInfo(state, end.wireId, side);
    if (!target || !samePoint(target.point, point)) continue;
    const points = target.wire.points;
    const adjacent = side === 'A' ? points[1] : points[points.length - 2];
    if (pointOnSegmentInterior(end.point, target.point, adjacent)) return side;
  }
  return null;
}

// 在候选图中拼接已重合的两端，保留 wireId 和原方向。
function joinWireCorner(draft, wireId, side, otherId, otherSide) {
  const wire = draft.wires[wireId];
  const other = draft.wires[otherId];
  if (wireId === otherId || wireWidth(wire) !== wireWidth(other) ||
      wire.points.length < 2 || other.points.length < 2) return false;
  const atStart = side === 'A';
  const otherAtStart = otherSide === 'A';
  const corner = endpointPoint(wire.points, atStart);
  const outgoing = endpointPoint(other.points, otherAtStart);
  const near = atStart ? wire.points[1] : wire.points[wire.points.length - 2];
  const otherNear = otherAtStart ? other.points[1] : other.points[other.points.length - 2];
  const axis = segmentDragAxis([corner, near], 0);
  const otherAxis = segmentDragAxis([outgoing, otherNear], 0);
  if (!samePoint(corner, outgoing) || !axis || !otherAxis || axis === otherAxis) return false;

  const remainingEnd = wireEnd(other, otherAtStart ? 'B' : 'A');
  if (!remainingEnd || (remainingEnd.kind === 'junction' && remainingEnd.wireId === wireId)) return false;
  let laneSide;
  let twists;
  if (wireWidth(wire) === DATA_LINE_WIDTH) {
    const sourceWire = atStart ? other : wire;
    const sourceJoinSide = atStart ? otherSide : side;
    const targetWire = atStart ? wire : other;
    const targetJoinSide = atStart ? side : otherSide;
    const lanePlan = mergeLaneOrientation(sourceWire, sourceJoinSide, targetWire, targetJoinSide);
    if (lanePlan.twistRequired) return false;
    laneSide = lanePlan.laneSide;
    twists = copyLaneTwists(sourceWire).concat(copyLaneTwists(targetWire));
  }
  const otherPoints = atStart === otherAtStart ? other.points.slice().reverse() : other.points;
  inheritWireLabel(wire, side, other, otherSide);
  wire[atStart ? 'endA' : 'endB'] = remainingEnd;
  wire.points = atStart
    ? otherPoints.slice(0, -1).concat(wire.points)
    : wire.points.concat(otherPoints.slice(1));
  if (laneSide !== undefined) {
    wire.laneSide = laneSide;
    setWireTwists(wire, twists);
  }
  const color = preferredNetColor(wire.netColor, other.netColor);
  if (color) wire.netColor = { ...color };
  delete draft.wires[otherId];

  for (const candidate of Object.values(draft.wires)) {
    for (const end of [candidate.endA, candidate.endB]) {
      if (end?.kind === 'junction' && end.wireId === otherId) end.wireId = wireId;
    }
  }
  return true;
}

function collapseJunctionsAfterSegmentDrag(state, wireId, moved, branches, definitionOptions, hostTwists) {
  const wire = state.wires[wireId];
  const originalEnds = [wire.points[0], wire.points[wire.points.length - 1]];
  const collapses = [];
  for (const side of ['A', 'B']) {
    const end = wireJunctionEnd(state, wireId, side);
    const point = endpointPoint(moved.points, side === 'A');
    const hostSide = freeEndOfJunctionSegment(state, end, point);
    if (hostSide) collapses.push({ side, hostId: end.wireId, hostSide });
  }
  if (!collapses.length) return null;

  const draft = clone(state);
  const retainedEnds = { A: 'A', B: 'B' };
  const wireEndpointRemaps = [{ wireId, ends: retainedEnds }];
  for (const { id, points } of [{ id: wireId, points: moved.points }, ...branches]) {
    if (points.length < 2) return reject(REASONS.ILLEGAL_GEOMETRY);
    draft.wires[id] = draggedWire(draft.wires[id], points, id === wireId ? hostTwists : undefined);
  }
  // 两端同时折成直角时，第二根宿主的线标也优先于第一根的端点标注。
  if (collapses.length === 2 && !draft.wires[wireId].label) {
    const label = collapses.map(({ hostId }) => draft.wires[hostId].label).find(Boolean);
    if (label) draft.wires[wireId].label = label;
  }
  for (const { side, hostId, hostSide } of collapses) {
    const host = draft.wires[hostId];
    if (!host || !joinWireCorner(draft, wireId, side, hostId, hostSide)) return reject(REASONS.ILLEGAL_GEOMETRY);
    retainedEnds[side] = null;
    wireEndpointRemaps.push(splicedWireEnds(hostId, hostSide, side));
    originalEnds[side === 'A' ? 0 : 1] = endpointPoint(host.points, hostSide === 'B');
  }
  const originals = [[wireId, originalEnds], ...branches.map(({ id }) => [id, state.wires[id].points])];
  const check = validateWireChanges(draft, originals, definitionOptions);
  if (!check.ok) return check;
  return {
    ok: true, state: draft, points: draft.wires[wireId].points, delta: moved.delta, branches,
    collapsedWireIds: collapses.map(({ hostId }) => hostId), wireEndpointRemaps
  };
}

// 预览：返回候选折线（失败时也尽量带回，便于 UI 画红色虚线）。
function planDragWireSegment(state, wireId, segmentIndex, offset, definitionOptions) {
  const wire = state.wires[wireId];
  if (!wire || !Array.isArray(wire.points)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const axis = segmentDragAxis(wire.points, segmentIndex);
  if (!axis) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const raw = axis === 'y' ? (offset && offset.y) : (offset && offset.x);
  if (!Number.isFinite(raw)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 只有接引脚的端点不允许移动；free / junction 端点可随线段平移。
  const fixStart = Boolean(wire.endA) && wire.endA.kind === 'pin';
  const fixEnd = Boolean(wire.endB) && wire.endB.kind === 'pin';
  const moved = translateSegment(wire.points, segmentIndex, snapToWireGrid(raw), {
    fixStart,
    fixEnd
  });
  if (!moved) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (fixStart && wire.endA && wire.endA.kind === 'pin') {
    moved.points = escapePinEdge(
      state.components[wire.endA.componentId],
      wire.endA.pinId,
      moved.points,
      true
    , { definitions: definitionOptions.definitions });
  }
  if (fixEnd && wire.endB && wire.endB.kind === 'pin') {
    moved.points = escapePinEdge(
      state.components[wire.endB.componentId],
      wire.endB.pinId,
      moved.points,
      false
    , { definitions: definitionOptions.definitions });
  }
  const original = wire.points;
  if (
    (fixStart && !samePoint(moved.points[0], original[0])) ||
    (fixEnd && !samePoint(moved.points[moved.points.length - 1], original[original.length - 1]))
  ) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (moved.delta === 0) {
    return { ok: true, points: moved.points, delta: 0 };
  }
  const hostTwists = wireWidth(wire) === DATA_LINE_WIDTH
    ? translateTwistsOnSegment(wire.twists, original, segmentIndex, axis, moved.delta)
    : undefined;

  const branches = branchesAlongDraggedSegment(
    state, wireId, original[segmentIndex], original[segmentIndex + 1], axis, moved.delta
  );
  const collapse = collapseJunctionsAfterSegmentDrag(state, wireId, moved, branches, definitionOptions, hostTwists);
  if (collapse) return collapse.ok ? collapse : { ...collapse, points: moved.points, delta: moved.delta, branches, twists: hostTwists };

  const candidates = [{ id: wireId, points: moved.points, twists: hostTwists }, ...branches];
  const check = validateDraggedWires(state, candidates, definitionOptions);
  if (branches.length) {
    return { ...check, points: moved.points, delta: moved.delta, branches, twists: hostTwists };
  }

  if (!check.ok) {
    return { ok: false, reason: check.reason, points: moved.points, twists: hostTwists };
  }
  return { ok: true, points: moved.points, delta: moved.delta, twists: hostTwists };
}

export function previewDragWireSegment(state, wireId, segmentIndex, offset, definitionOptions = {}) {
  return wirePlanPreview(planDragWireSegment(state, wireId, segmentIndex, offset, definitionOptions));
}

// 提交：成功才替换线段折线；失败零副作用。
export function dragWireSegment(state, wireId, segmentIndex, offset, definitionOptions = {}) {
  const preview = planDragWireSegment(state, wireId, segmentIndex, offset, definitionOptions);
  if (!preview.ok) {
    return reject(preview.reason);
  }
  if (preview.state) {
    return {
      ok: true, state: preview.state, id: wireId, points: preview.points, delta: preview.delta,
      branches: preview.branches, collapsedWireIds: preview.collapsedWireIds,
      wireEndpointRemaps: preview.wireEndpointRemaps
    };
  }
  const draft = clone(state);
  draft.wires[wireId] = draggedWire(draft.wires[wireId], preview.points, preview.twists);
  for (const { id, points } of preview.branches || []) {
    draft.wires[id] = draggedWire(draft.wires[id], points);
  }
  return { ok: true, state: draft, delta: preview.delta, geometryOnly: true };
}

// ── 悬空端点接空闲引脚 ──────────────────────────────────────────────────────
// 悬空端点移到空白位置或接脚时，固定端和已有 T 点保持锚定。

function wireEnd(wire, side) {
  return side === 'A' ? wire.endA : wire.endB;
}

// 修改草稿时先保留已有线标，再从消失的悬空端点继承文字。端点偏移不适用于线中点。
function inheritWireLabel(wire, side, other, otherSide) {
  if (wire.label) return;
  if (other?.label) {
    wire.label = other.label;
    return;
  }
  const label = wireEnd(wire, side)?.label ?? (other && wireEnd(other, otherSide)?.label);
  if (label) wire.label = { text: label.text, offset: { ...DEFAULT_WIRE_LABEL_OFFSET } };
}

// 拼接消耗本端，另一端接替新导线的指定端点。
function splicedWireEnds(wireId, consumedEnd, survivingEnd) {
  return { wireId, ends: {
    A: consumedEnd === 'A' ? null : survivingEnd,
    B: consumedEnd === 'B' ? null : survivingEnd
  } };
}

function wirePlanPreview(plan) {
  const { state: _draft, collapsedWireIds: _collapsedWireIds, wireEndpointRemaps: _remaps, ...preview } = plan;
  return preview;
}

function planWireCorner(state, wireId, side, otherId, otherSide, points, definitionOptions) {
  const draft = clone(state);
  draft.wires[wireId] = draggedWire(draft.wires[wireId], clone(points));
  if (!joinWireCorner(draft, wireId, side, otherId, otherSide)) return reject(REASONS.ILLEGAL_GEOMETRY);
  const joined = draft.wires[wireId].points;
  const checked = validateWireChanges(draft, [[wireId, joined]], definitionOptions);
  return checked.ok
    ? {
      ok: true, state: draft, id: wireId, removedId: otherId, points: joined, collapsedWireIds: [otherId],
      wireEndpointRemaps: [
        splicedWireEnds(wireId, side, side === 'A' ? 'B' : 'A'),
        splicedWireEnds(otherId, otherSide, side)
      ]
    }
    : checked;
}

function planCollapseMovedFreeEnd(state, wireId, side, point, definitionOptions) {
  const source = freeSideInfo(state, wireId, side);
  const width = source ? wireWidth(source.wire) : 1;
  if (!source || !isWireLatticePoint(point, width)) return null;
  const points = source.wire.points;
  const atStart = side === 'A';
  const adjacent = atStart ? points[1] : points[points.length - 2];
  if (!pointOnSegmentInterior(point, source.point, adjacent)) return null;
  for (const branchId of Object.keys(state.wires)) {
    if (branchId === wireId) continue;
    for (const branchSide of ['A', 'B']) {
      const end = wireJunctionEnd(state, branchId, branchSide, wireId);
      if (!end || !samePoint(end.point, point)) continue;
      const shortened = atStart ? [point, ...points.slice(1)] : [...points.slice(0, -1), point];
      return planWireCorner(state, wireId, side, branchId, branchSide, shortened, definitionOptions);
    }
  }
  return null;
}

function planCollapseMovedJunction(state, wireId, side, point, definitionOptions) {
  const wire = state.wires[wireId];
  if (!wire || !Array.isArray(wire.points) || (side !== 'A' && side !== 'B') ||
      !isWireLatticePoint(point, wireWidth(wire))) return null;
  const end = wireJunctionEnd(state, wireId, side);
  const hostSide = freeEndOfJunctionSegment(state, end, point);
  if (!hostSide) return null;
  const atStart = side === 'A';
  const points = wire.points;
  const segment = atStart ? 0 : points.length - 2;
  const axis = segmentDragAxis(points, segment);
  if (!axis) return reject(REASONS.ILLEGAL_GEOMETRY);
  const validate = candidate => planWireCorner(state, wireId, side, end.wireId, hostSide, candidate, definitionOptions);
  const shifted = translateSegment(points, segment, point[axis] - end.point[axis], {
    fixStart: !atStart,
    fixEnd: atStart
  });
  if (shifted) {
    const checked = validate(shifted.points);
    if (checked.ok) return checked;
  }

  // 仅移动接点时，给原支线留一格垂直出线，优先沿用远端及既有支线路径。
  const ordered = atStart ? points : points.slice().reverse();
  const direction = segmentDirection(ordered[0], ordered[1]);
  const step = vertex => ({ x: vertex.x + direction.x * WIRE_GRID, y: vertex.y + direction.y * WIRE_GRID });
  const approach = step(point);
  const orient = candidate => atStart ? candidate : candidate.slice().reverse();
  const jog = validate(orient(simplify([point, approach, step(ordered[0]), ...ordered.slice(1)])));
  if (jog.ok) return jog;

  const ignoreNetOf = collectNetWireIds(state, [end], definitionOptions);
  const finishRoute = candidate => validate(orient(simplify([point, ...candidate.slice().reverse()])));
  const width = wireWidth(state.wires[wireId]);
  if (wireHasIncomingJunction(state, wireId)) {
    return routeHostedWireEnd(state, wireId, side, approach, ignoreNetOf, definitionOptions, finishRoute, width);
  }
  const routingState = { ...state, wires: { ...state.wires } };
  delete routingState.wires[wireId];
  return routeAndCheckWire(routingState, ordered[ordered.length - 1], approach,
    { ...definitionOptions, ignoreNetOf }, finishRoute, width);
}

function wireHasIncomingJunction(state, wireId) {
  for (const id of Object.keys(state.wires)) {
    if (id === wireId) {
      continue;
    }
    const wire = state.wires[id];
    for (const end of [wire.endA, wire.endB]) {
      if (end && end.kind === 'junction' && end.wireId === wireId) {
        return true;
      }
    }
  }
  return false;
}

// points 从固定端指向被拖端。保留到最后一个 T 点之后的第一个布线网格点。
function protectedWirePrefix(state, wireId, points) {
  let lastSegment = -1;
  let lastOffset = 0;
  for (const [id, wire] of Object.entries(state.wires)) {
    if (id === wireId) continue;
    for (const end of [wire.endA, wire.endB]) {
      if (end?.kind !== 'junction' || end.wireId !== wireId) continue;
      const hit = pointOnPolylineInterior(points, end.point);
      if (!hit.on) return null;
      const from = points[hit.index];
      const offset = Math.abs(end.point.x - from.x) + Math.abs(end.point.y - from.y);
      if (hit.index > lastSegment || (hit.index === lastSegment && offset > lastOffset)) {
        lastSegment = hit.index;
        lastOffset = offset;
      }
    }
  }
  if (lastSegment < 0) return null;
  const from = points[lastSegment];
  const to = points[lastSegment + 1];
  const dir = segmentDirection(from, to);
  const step = (Math.floor(lastOffset / WIRE_GRID) + 1) * WIRE_GRID;
  const cut = { x: from.x + dir.x * step, y: from.y + dir.y * step };
  if (!samePoint(cut, to) && !pointOnSegmentInterior(cut, from, to)) return null;
  return points.slice(0, lastSegment + 1).concat(cut);
}

function routeAndCheckWire(routingState, start, targetPoint, options, validate, width = 1) {
  const routed = routeForWidth(routingState, start, targetPoint, options, width);
  if (!routed.ok) return routed;
  const checked = validate(routed.points);
  if (checked.ok) return checked;
  // 首选走线可能合法穿越待合入同一条线的路段，但拼接后会自交。
  const detour = routeForWidth(routingState, start, targetPoint, { ...options, allowCrossing: false }, width);
  return detour.ok ? validate(detour.points) : checked;
}

function routeHostedWireEnd(state, wireId, side, targetPoint, ignoreNetOf, definitionOptions, validate, width = 1) {
  const source = state.wires[wireId];
  const ordered = side === 'A' ? source.points.slice().reverse() : source.points;
  for (const candidate of stretchWireCandidates(ordered, false, targetPoint)) {
    const checked = validate(candidate);
    if (checked.ok) return checked;
  }

  const prefix = protectedWirePrefix(state, wireId, ordered);
  if (!prefix) return reject(REASONS.ILLEGAL_GEOMETRY);
  const start = prefix[prefix.length - 1];
  if (samePoint(start, targetPoint)) return validate(prefix);

  const routingState = {
    ...state,
    wires: { ...state.wires, [wireId]: { ...source, points: prefix } }
  };
  return routeAndCheckWire(routingState, start, targetPoint, { ...definitionOptions, ignoreNetOf }, function (tail) {
    return validate(simplify(prefix.concat(tail.slice(1))));
  }, width);
}

function pinEndFromAnchor(state, anchor, definitionOptions = {}) {
  if (!anchor || anchor.kind !== 'pin') {
    return null;
  }
  const component = state.components[anchor.componentId];
  if (!component) {
    return null;
  }
  try {
    const point = pinWorld(component, anchor.pinId, definitionOptions.definitions);
    return {
      end: { kind: 'pin', componentId: anchor.componentId, pinId: anchor.pinId },
      point
    };
  } catch (err) {
    return null;
  }
}

// 统一的端点移动计划：targetEnd 为 pin/junction 时接线，为 null 时移动到空白点。
// 含 T 点时只重布拖动端一侧，自有 T 点仍保留在直线内部。
function planWireEndMove(state, wireId, side, targetPoint, targetEnd, definitionOptions = {}, sourceKind = 'free') {
  if (side !== 'A' && side !== 'B') {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const wire = state.wires[wireId];
  if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const end = wireEnd(wire, side);
  if (end?.kind !== sourceKind) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const width = wireWidth(wire);
  if (!isWireLatticePoint(targetPoint, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const endKey = side === 'A' ? 'endA' : 'endB';
  const hasBranches = wireHasIncomingJunction(state, wireId);

  const nextEnd = targetEnd || { kind: 'free' };
  if (targetEnd && targetEnd.kind === 'junction') {
    const hostWire = state.wires[targetEnd.wireId];
    if (!hostWire || wireWidth(hostWire) !== width) {
      return reject(REASONS.WIRE_WIDTH_MISMATCH);
    }
    const host = junctionHost(state, targetEnd);
    if (targetEnd.wireId === wireId || !host.ok ||
        (end.kind === 'junction' && targetEnd.wireId === end.wireId) ||
        !movedEndpointValid(state, wireId, targetEnd, targetPoint, definitionOptions)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    // 换接时先去掉旧 T 路径。目标在原 net 内，只有此时仍与支线相连才成环。
    const disconnected = end.kind === 'junction'
      ? { ...state, wires: { ...state.wires, [wireId]: { ...wire, [endKey]: { kind: 'free' } } } }
      : state;
    const current = buildNets(disconnected, definitionOptions);
    if (current.netIdOfWire[wireId] === current.netIdOfWire[targetEnd.wireId]) {
      return reject(REASONS.PURE_WIRE_LOOP);
    }
  } else if (targetEnd) {
    if (targetEnd.kind === 'pin' && pinEndWidth(state, targetEnd, definitionOptions) !== width) {
      return reject(REASONS.WIRE_WIDTH_MISMATCH);
    }
    if (isPinConnected(state, targetEnd.componentId, targetEnd.pinId)) {
      return reject(REASONS.PIN_ALREADY_CONNECTED);
    }
  } else {
    // 移到空白点：端点不能压在别的导线或引脚上。
    if (!movedEndpointValid(state, wireId, { kind: 'free' }, targetPoint, { definitions: definitionOptions.definitions })) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const currentPoint = side === 'A' ? wire.points[0] : wire.points[wire.points.length - 1];
    if (samePoint(currentPoint, targetPoint)) {
      // free 端点原地释放是幂等操作；已接端点仍需移开才可悬空。
      if (end.kind !== 'free') {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
      return { ok: true, points: wire.points.map(function (point) {
        return { x: point.x, y: point.y };
      }) };
    }
  }

  // 拓扑预检（多驱动 / 反馈环），避免为必然失败的连接跑布线。
  const topologyDraft = clone(state);
  topologyDraft.wires[wireId][endKey] = clone(nextEnd);
  const built = buildNets(topologyDraft, { definitions: definitionOptions.definitions });
  const net = built.nets.find(function (candidate) {
    return candidate.wireIds.indexOf(wireId) !== -1;
  });
  if (net && net.driverPins.length >= 2) {
    return reject(REASONS.SECOND_DRIVER);
  }
  if (end.kind === 'junction' && !movedEndpointValid(topologyDraft, wireId, nextEnd, targetPoint, definitionOptions)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const otherSide = side === 'A' ? 'B' : 'A';
  const otherEnd = wireEnd(wire, otherSide);
  const otherPoint = endPointOf(state, otherEnd, wire, otherSide, { definitions: definitionOptions.definitions });
  if (!otherPoint || !isWireLatticePoint(otherPoint, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (samePoint(otherPoint, targetPoint)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  function validateEndCandidate(points, validation) {
    const laneData = connectionLaneData(width, wire);
    const checked = validateWirePath(topologyDraft, wireId, points, definitionOptions, validation, undefined, laneData);
    return checked.ok ? { ...checked, ...laneData } : checked;
  }

  if (hasBranches) {
    const validation = wireValidation(topologyDraft, definitionOptions);
    return routeHostedWireEnd(state, wireId, side, targetPoint, net?.wireIds || [], definitionOptions, function (ordered) {
      const points = side === 'A' ? ordered.slice().reverse() : ordered;
      return validateEndCandidate(points, validation);
    }, width);
  }

  const ignoreNetOf = end.kind === 'junction'
    ? (net?.wireIds || [])
    : collectNetWireIds(state, [otherEnd, targetEnd], { definitions: definitionOptions.definitions });
  const routingState = {
    nextId: state.nextId,
    components: state.components,
    wires: Object.assign({}, state.wires)
  };
  delete routingState.wires[wireId];

  const routed = routeForWidth(routingState, otherPoint, targetPoint, Object.assign({}, {
    allowTouching: [otherPoint, targetPoint],
    ignoreNetOf
  }, { definitions: definitionOptions.definitions }), width);
  if (!routed.ok) {
    return reject(routed.reason);
  }

  // route 总是从固定端出发到目标点；折线顺序必须与 endA→endB 一致。
  const points = side === 'A' ? routed.points.slice().reverse() : routed.points;
  return validateEndCandidate(points, undefined);
}

export function previewAttachFreeEnd(state, wireId, side, anchor, definitionOptions = {}) {
  const target = anchor && anchor.kind === 'junction'
    ? { point: anchor.point, end: { kind: 'junction', wireId: anchor.wireId, point: anchor.point } }
    : pinEndFromAnchor(state, anchor, { definitions: definitionOptions.definitions });
  if (!target) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  return planWireEndMove(state, wireId, side, target.point, target.end, { definitions: definitionOptions.definitions });
}

function applyWireEndPlan(state, wireId, points, side, nextEnd, laneData) {
  const draft = clone(state);
  const wire = draft.wires[wireId];
  wire.points = clone(points);
  if (nextEnd && nextEnd.kind !== 'free') inheritWireLabel(wire, side);
  if (nextEnd) wire[side === 'A' ? 'endA' : 'endB'] = clone(nextEnd);
  if (laneData && wireWidth(wire) === DATA_LINE_WIDTH) {
    if (laneData.laneSide === 'left' || laneData.laneSide === 'right') wire.laneSide = laneData.laneSide;
    setWireTwists(wire, copyLaneTwists(laneData));
  }
  return draft;
}

export function attachFreeEnd(state, wireId, side, anchor, definitionOptions = {}) {
  const preview = previewAttachFreeEnd(state, wireId, side, anchor, { definitions: definitionOptions.definitions });
  if (!preview.ok) {
    return reject(preview.reason);
  }
  const nextEnd = anchor.kind === 'junction'
    ? { kind: 'junction', wireId: anchor.wireId, point: anchor.point }
    : { kind: 'pin', componentId: anchor.componentId, pinId: anchor.pinId };
  const draft = applyWireEndPlan(state, wireId, preview.points, side, nextEnd, preview);
  return { ok: true, state: draft, laneSide: preview.laneSide, twists: preview.twists, crossing: preview.crossing, twist: preview.twist };
}

function planMoveFreeEnd(state, wireId, side, point, definitionOptions) {
  const collapse = planCollapseMovedFreeEnd(state, wireId, side, point, definitionOptions);
  if (collapse) return collapse;
  const source = freeSideInfo(state, wireId, side);
  const width = source ? wireWidth(source.wire) : 1;
  if (source && isWireLatticePoint(point, width) && extendsWireEnd(source.wire.points, side, point)) {
    // 只替换末点。旧路径可能已贴着元件边缘，禁止新增贴边，其余约束仍校验整线。
    const points = source.wire.points.slice();
    points[side === 'A' ? 0 : points.length - 1] = point;
    const checked = validateWirePath(state, wireId, points, definitionOptions, {
      ...wireValidation(state, definitionOptions), edgePoints: [source.point, point]
    });
    if (checked.ok) return checked;
  }
  return planWireEndMove(state, wireId, side, point, null, definitionOptions);
}

export function previewMoveFreeEnd(state, wireId, side, point, definitionOptions = {}) {
  return wirePlanPreview(planMoveFreeEnd(state, wireId, side, point, definitionOptions));
}

export function moveFreeEnd(state, wireId, side, point, definitionOptions = {}) {
  const preview = planMoveFreeEnd(state, wireId, side, point, definitionOptions);
  if (!preview.ok || preview.state) return preview;
  const draft = applyWireEndPlan(state, wireId, preview.points);
  return { ok: true, state: draft, geometryOnly: true };
}

function stretchPreviewWire(wire, points) {
  const band = isBandWire(wire);
  return {
    id: wire.id,
    points: clone(points),
    band,
    laneSide: band ? laneSideOf(wire) : undefined,
    twists: band ? copyLaneTwists(wire) : []
  };
}

function planStretchFreeEnds(state, targets, axis, delta, definitionOptions = {}) {
  if (!state || !state.wires || (axis !== 'x' && axis !== 'y')) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (!Number.isInteger(delta) || delta % WIRE_GRID !== 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (!Array.isArray(targets) || targets.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const seenByWire = new Map();
  const normalized = [];
  for (const target of targets) {
    if (!target || typeof target.wireId !== 'string' || (target.side !== 'A' && target.side !== 'B')) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const existingSide = seenByWire.get(target.wireId);
    if (existingSide !== undefined) {
      if (existingSide === target.side) continue;
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const info = freeSideInfo(state, target.wireId, target.side);
    if (!info) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    seenByWire.set(target.wireId, target.side);
    normalized.push({ wireId: target.wireId, side: target.side, wire: info.wire });
  }
  if (normalized.length === 0) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  if (delta === 0) {
    return {
      ok: true,
      noop: true,
      wires: normalized.map(({ wire }) => stretchPreviewWire(wire, wire.points))
    };
  }

  // 普通 1 位线步进 WIRE_GRID（4），4 位带线相邻格会占用冲突，步进 2 * WIRE_GRID（8）。
  // 两类线坐标分别为 4k 与 4k+2，在 otherAxis 上永不共线，分批规划后按原顺序合并等价。
  const ordinaryBatch = [];
  const bandBatch = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const entry = normalized[i];
    const item = { wireId: entry.wireId, side: entry.side, points: entry.wire.points };
    if (isBandWire(entry.wire)) {
      bandBatch.push({ index: i, item });
    } else {
      ordinaryBatch.push({ index: i, item });
    }
  }

  const planned = new Array(normalized.length);
  for (const [batch, step] of [[ordinaryBatch, WIRE_GRID], [bandBatch, WIRE_GRID * 2]]) {
    if (!batch.length) continue;
    const res = planStretchFreeEndPolylines(batch.map(entry => entry.item), axis, delta, step);
    if (!res.ok) return reject(REASONS.ILLEGAL_GEOMETRY);
    for (let i = 0; i < batch.length; i += 1) {
      planned[batch[i].index] = res.items[i];
    }
  }

  const wires = planned.map(item => stretchPreviewWire(state.wires[item.wireId], item.points));
  const candidate = { ...state, wires: { ...state.wires } };
  for (const item of planned) {
    candidate.wires[item.wireId] = {
      ...state.wires[item.wireId],
      points: item.points
    };
  }
  const validation = wireValidation(candidate, definitionOptions);
  for (const item of planned) {
    const check = checkMovedWire(candidate, item.wireId, item.points, definitionOptions, {
      ...validation,
      requireDeclaredContacts: true,
      originalPoints: state.wires[item.wireId].points,
      edgePoints: item.edgePoints
    });
    if (!check.ok) {
      return { ok: false, reason: check.reason, wires };
    }
  }

  return { ok: true, planned, wires };
}

export function previewStretchFreeEnds(state, targets, axis, delta, definitionOptions = {}) {
  const plan = planStretchFreeEnds(state, targets, axis, delta, definitionOptions);
  if (!plan.ok) {
    return plan.wires
      ? { ok: false, reason: plan.reason, wires: plan.wires }
      : reject(plan.reason);
  }
  return { ok: true, wires: plan.wires };
}

export function stretchFreeEnds(state, targets, axis, delta, definitionOptions = {}) {
  const plan = planStretchFreeEnds(state, targets, axis, delta, definitionOptions);
  if (!plan.ok) {
    return reject(plan.reason);
  }
  const draft = clone(state);
  if (!plan.noop) {
    for (const item of plan.planned) {
      draft.wires[item.wireId].points = clone(item.points);
    }
  }
  return { ok: true, state: draft, geometryOnly: true };
}

// ── 把接在引脚上的端点拖开 ──────────────────────────────────────────────────
// 与 free 端点移动共用重布逻辑，带支线时保留 T 接点。目标为空白点时端点变 free；
// 目标为另一个空闲 pin 时直接重接过去。目标/几何失败时零副作用。

export function previewDetachPinEnd(state, wireId, side, point, targetEnd, definitionOptions = {}) {
  return planWireEndMove(state, wireId, side, point, targetEnd || null, {
    definitions: definitionOptions.definitions
  }, 'pin');
}

export function detachPinEnd(state, wireId, side, point, targetEnd, definitionOptions = {}) {
  const preview = previewDetachPinEnd(state, wireId, side, point, targetEnd, {
    definitions: definitionOptions.definitions
  });
  if (!preview.ok) {
    return reject(preview.reason);
  }
  const nextEnd = targetEnd || { kind: 'free' };
  const draft = applyWireEndPlan(state, wireId, preview.points, side, nextEnd, preview);
  return { ok: true, state: draft, id: wireId, points: preview.points };
}

function planDetachJunctionEnd(state, wireId, side, point, definitionOptions) {
  return planCollapseMovedJunction(state, wireId, side, point, definitionOptions) ??
    planWireEndMove(state, wireId, side, point, null, definitionOptions, 'junction');
}

export function previewDetachJunctionEnd(state, wireId, side, point, definitionOptions = {}) {
  return wirePlanPreview(planDetachJunctionEnd(state, wireId, side, point, definitionOptions));
}

export function detachJunctionEnd(state, wireId, side, point, definitionOptions = {}) {
  const preview = planDetachJunctionEnd(state, wireId, side, point, definitionOptions);
  if (!preview.ok || preview.state) return preview;
  const draft = applyWireEndPlan(state, wireId, preview.points, side, { kind: 'free' });
  return { ok: true, state: draft, id: wireId, points: preview.points };
}

export function previewReconnectJunctionEnd(state, wireId, side, anchor, definitionOptions = {}) {
  if (anchor?.kind !== 'junction') return reject(REASONS.ILLEGAL_GEOMETRY);
  return planWireEndMove(state, wireId, side, anchor.point, anchor, definitionOptions, 'junction');
}

export function reconnectJunctionEnd(state, wireId, side, anchor, definitionOptions = {}) {
  const preview = previewReconnectJunctionEnd(state, wireId, side, anchor, definitionOptions);
  if (!preview.ok) return preview;
  const nextEnd = { kind: 'junction', wireId: anchor.wireId, point: anchor.point };
  const draft = applyWireEndPlan(state, wireId, preview.points, side, nextEnd);
  return { ok: true, state: draft, id: wireId, points: preview.points };
}


// ── 空白处自由画线 ──────────────────────────────────────────────────────────
// 只接受水平/垂直的直线；两个端点都是 free。几何规则与其它导线一致：
// 不穿元件格、不压引脚、不与其他导线重叠/过近；允许垂直穿越。

const FREE_WIRE_ID = '__free_wire__';

function checkFreeWire(state, points, definitionOptions = {}, width = 1) {
  const expanded = simpleOrthogonalPoints(points, width);
  if (!expanded) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (width !== DATA_LINE_WIDTH) {
    if (polylineOverlapsComponentEdge(points, Object.values(state.components), { definitions: definitionOptions.definitions })) {
      return reject(REASONS.WIRE_ON_COMPONENT_EDGE);
    }

    for (const point of expanded) {
      for (const component of Object.values(state.components)) {
        if (pointInBounds(point, componentBounds(component, definitionOptions.definitions), false)) {
          return reject(REASONS.BLOCKED_BY_COMPONENT);
        }
      }
    }
  }

  const pinSet = new Set();
  for (const component of Object.values(state.components)) {
    for (const def of componentPins(component, definitionOptions.definitions) || []) {
      pinSet.add(pointKeyOf(pinWorld(component, def.id, definitionOptions.definitions)));
    }
  }
  if (width !== DATA_LINE_WIDTH) {
    for (const point of expanded) {
      if (pinSet.has(pointKeyOf(point))) {
        return reject(REASONS.ILLEGAL_GEOMETRY);
      }
    }
    if (!foreignContactsValid(state, FREE_WIRE_ID, expanded, definitionOptions)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }
  if (!movedEndpointValid(state, FREE_WIRE_ID, { kind: 'free' }, points[0], { definitions: definitionOptions.definitions }) ||
      !movedEndpointValid(state, FREE_WIRE_ID, { kind: 'free' }, points[points.length - 1], { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const band = validateBandCandidate(state, points, { kind: 'free' }, { kind: 'free' }, width, definitionOptions);
  if (!band.ok) {
    return band;
  }
  return { ok: true };
}

export function previewCreateFreeWire(state, start, end, definitionOptions = {}) {
  const width = requestedWireWidth(definitionOptions);
  if (!pointFitsWireWidth(start, width) || !pointFitsWireWidth(end, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (start.x !== end.x && start.y !== end.y) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (samePoint(start, end)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const points = [
    { x: start.x, y: start.y },
    { x: end.x, y: end.y }
  ];
  const check = checkFreeWire(state, points, { definitions: definitionOptions.definitions }, width);
  if (!check.ok) {
    return reject(check.reason);
  }
  return { ok: true, points };
}

export function createFreeWire(state, start, end, definitionOptions = {}) {
  const width = requestedWireWidth(definitionOptions);
  const preview = previewCreateFreeWire(state, start, end, { definitions: definitionOptions.definitions, width });
  if (!preview.ok) {
    return reject(preview.reason);
  }
  const draft = clone(state);
  const id = addWire(
    draft,
    JSON.parse(JSON.stringify(preview.points)),
    { kind: 'free' },
    { kind: 'free' },
    {
      width,
      laneSide: definitionOptions.laneSide,
      twists: definitionOptions.twists
    }
  );
  return { ok: true, state: draft, id, points: preview.points };
}

// ── 从管脚/线身起笔画悬空线 ─────────────────────────────────────────────────
// 起点必须是有稳定拓扑锚点的 pin 或 junction；终点是空白网格点并保持 free。
// 与“空白处自由画线”不同，本流程复用自动布线，因此允许 L 形或绕障折线。
// 终点不会自动接管附近的元件或导线，仍由用户后续拖动端点接线。

function planAnchoredFreeWire(state, anchor, point, definitionOptions = {}) {
  if (!anchor || (anchor.kind !== 'pin' && anchor.kind !== 'junction')) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const width = anchorWireWidth(state, anchor, definitionOptions);
  if (definitionOptions.width !== undefined && requestedWireWidth(definitionOptions) !== width) {
    return reject(REASONS.WIRE_WIDTH_MISMATCH);
  }
  const startPoint = endPoint(state, anchor, { definitions: definitionOptions.definitions });
  if (!startPoint || !pointFitsWireWidth(startPoint, width) || !pointFitsWireWidth(point, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (anchor.kind === 'junction' && !isWireLatticePoint(anchor.point, width)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  if (samePoint(startPoint, point)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 拓扑预检：已接线引脚、多驱动等与普通接线保持同一拒绝顺序。
  const topology = checkConnect(state, anchor, { kind: 'free' }, {
    definitions: definitionOptions.definitions,
    wireWidth: width
  });
  if (!topology.ok) {
    return reject(topology.reason);
  }
  if (anchor.kind === 'junction' && touchesForeignWire(state, startPoint, anchor.wireId)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 临时把新线挂到拓扑上，让 free 端点与“本线所属 net”比较净距；
  // 若直接用不存在的 wireId，junction 起点会把宿主当成外来导线而误拒。
  const probe = clone(state);
  const probeId = addWire(probe, [], clone(anchor), { kind: 'free' }, { width });
  if (!movedEndpointValid(probe, probeId, { kind: 'free' }, point, { definitions: definitionOptions.definitions })) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  const ignoreNetOf = collectNetWireIds(state, [anchor], { definitions: definitionOptions.definitions });
  const routed = routeForWidth(state, startPoint, point, Object.assign({}, {
    allowTouching: [startPoint, point],
    ignoreNetOf
  }, { definitions: definitionOptions.definitions }), width);
  if (!routed.ok) {
    return reject(routed.reason);
  }
  if (polylineOverlapsComponentEdge(routed.points, Object.values(state.components), { definitions: definitionOptions.definitions })) {
    return reject(REASONS.WIRE_ON_COMPONENT_EDGE);
  }

  if (anchor.kind === 'junction') {
    const host = state.wires[anchor.wireId];
    if (!host) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const hit = pointOnPolylineInterior(host.points, anchor.point);
    if (!hit.on || typeof hit.index !== 'number') {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    // 新线从宿主内部引出时只能使用空闲方向，避免与直段或折点的任一臂重叠。
    if (!isValidJunctionDirection(routed.points, true, { points: host.points, index: hit.index })) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }
  return previewRoutedConnection(state, routed.points, clone(anchor), { kind: 'free' }, width, definitionOptions);
}

export function previewCreateAnchoredFreeWire(state, anchor, point, definitionOptions = {}) {
  return planAnchoredFreeWire(state, anchor, point, {
    definitions: definitionOptions.definitions,
    width: definitionOptions.width,
    laneSide: definitionOptions.laneSide,
    twists: definitionOptions.twists
  });
}

export function createAnchoredFreeWire(state, anchor, point, definitionOptions = {}) {
  const width = anchorWireWidth(state, anchor, definitionOptions);
  if (definitionOptions.width !== undefined && requestedWireWidth(definitionOptions) !== width) {
    return reject(REASONS.WIRE_WIDTH_MISMATCH);
  }
  const preview = previewCreateAnchoredFreeWire(state, anchor, point, {
    definitions: definitionOptions.definitions,
    width,
    laneSide: definitionOptions.laneSide,
    twists: definitionOptions.twists
  });
  if (!preview.ok) {
    return reject(preview.reason);
  }
  const draft = clone(state);
  const id = addWire(
    draft,
    JSON.parse(JSON.stringify(preview.points)),
    clone(anchor),
    { kind: 'free' },
    {
      width,
      laneSide: preview.laneSide !== undefined ? preview.laneSide : definitionOptions.laneSide,
      twists: preview.twists !== undefined ? preview.twists : definitionOptions.twists
    }
  );
  return { ok: true, state: draft, id, points: preview.points, laneSide: preview.laneSide, twists: preview.twists, crossing: preview.crossing, twist: preview.twist };
}

// ── 两个悬空端点合并 ────────────────────────────────────────────────────────
// 拖动一条线的 free 端落到另一条线的 free 端时，把两条线拼成一条：
// 保留拖动线另一端作为合并后 endA，目标线另一端作为 endB，目标线被删除。
// 目标线上的 T 点改为锚在合并后的宿主线，坐标保留。

function freeSideInfo(state, wireId, side) {
  if (side !== 'A' && side !== 'B') {
    return null;
  }
  const wire = state.wires[wireId];
  if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) {
    return null;
  }
  const end = side === 'A' ? wire.endA : wire.endB;
  if (!end || end.kind !== 'free') {
    return null;
  }
  const width = wireWidth(wire);
  const point = side === 'A' ? wire.points[0] : wire.points[wire.points.length - 1];
  if (!isWireLatticePoint(point, width)) {
    return null;
  }
  return {
    wire,
    end,
    point: { x: point.x, y: point.y },
    otherSide: side === 'A' ? 'B' : 'A'
  };
}

// 只在原 free 端拼入新增段；禁止折返/自交后用 simplify 擦掉原路径。
function joinFreeExtension(target, side, extension, entriesAt) {
  const expanded = polylinePoints(extension);
  if (expanded.slice(0, -1).some(vertex => entriesAt(vertex)?.some(entry => entry.wireId === target.wire.id))) return null;
  const original = target.wire.points;
  return simplify(side === 'A'
    ? extension.concat(original.slice(1))
    : original.concat(extension.slice(0, -1).reverse()));
}

// 起笔接已有 free 端：保持原线，只规划 anchor→旧 free 点。
function planConnectFreeEnd(state, wireId, side, anchor, definitionOptions) {
  const target = freeSideInfo(state, wireId, side);
  if (!target || !anchor || !['pin', 'junction'].includes(anchor.kind)) return reject(REASONS.ILLEGAL_GEOMETRY);
  const width = wireWidth(state.wires[wireId]);
  if (anchor.kind === 'pin') {
    if (pinEndWidth(state, anchor, definitionOptions) !== width) {
      return reject(REASONS.WIRE_WIDTH_MISMATCH);
    }
  } else {
    const hostWire = state.wires[anchor.wireId];
    if (!hostWire || wireWidth(hostWire) !== width) {
      return reject(REASONS.WIRE_WIDTH_MISMATCH);
    }
    if (!isWireLatticePoint(anchor.point, width)) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
  }
  const host = junctionHost(state, anchor);
  if (!host.ok) return reject(REASONS.ILLEGAL_GEOMETRY);
  const resolved = anchor.kind === 'pin' ? pinEndFromAnchor(state, anchor, definitionOptions) : { point: anchor.point, end: { kind: 'junction', wireId: anchor.wireId, point: anchor.point } };
  if (!resolved || !isWireLatticePoint(resolved.point, width) || samePoint(resolved.point, target.point)) return reject(REASONS.ILLEGAL_GEOMETRY);
  if (anchor.kind === 'pin' && isPinConnected(state, anchor.componentId, anchor.pinId)) return reject(REASONS.PIN_ALREADY_CONNECTED);
  const current = buildNets(state, definitionOptions);
  if (anchor.kind === 'junction' && current.netIdOfWire[wireId] === current.netIdOfWire[anchor.wireId]) return reject(REASONS.PURE_WIRE_LOOP);
  if (touchesForeignWire(state, resolved.point, anchor.kind === 'junction' ? anchor.wireId : null) ||
      touchesForeignWire({ ...state, wires: Object.fromEntries(Object.entries(state.wires).filter(([id]) => id !== wireId)) }, target.point)) return reject(REASONS.ILLEGAL_GEOMETRY);
  const draft = clone(state);
  draft.wires[wireId][side === 'A' ? 'endA' : 'endB'] = clone(resolved.end);
  const validation = { ...wireValidation(draft, definitionOptions), requireDeclaredContacts: true };
  const net = validation.built.nets.find(net => net.wireIds.includes(wireId));
  if (net?.driverPins.length >= 2) return reject(REASONS.SECOND_DRIVER);
  const entriesAt = vertex => validation.meta.get(pointKeyOf(vertex));
  return routeAndCheckWire(state, resolved.point, target.point,
    { ...definitionOptions, ignoreNetOf: net?.wireIds || [] }, extension => {
      const fullPoints = joinFreeExtension(target, side, extension, entriesAt);
      if (!fullPoints) return reject(REASONS.ILLEGAL_GEOMETRY);
      const laneData = connectionLaneData(width, draft.wires[wireId]);
      const checked = validateWirePath(draft, wireId, fullPoints, definitionOptions, validation, undefined, laneData);
      return checked.ok ? { ok: true, points: extension, fullPoints, end: resolved.end, ...laneData } : checked;
    }, width);
}

export function previewConnectFreeEnd(state, wireId, side, anchor, definitionOptions = {}) {
  const plan = planConnectFreeEnd(state, wireId, side, anchor, definitionOptions);
  return plan.ok ? {
    ok: true,
    points: plan.points,
    laneSide: plan.laneSide,
    twists: plan.twists,
    crossing: plan.crossing,
    twist: plan.twist
  } : plan;
}

export function connectFreeEnd(state, wireId, side, anchor, definitionOptions = {}) {
  const plan = planConnectFreeEnd(state, wireId, side, anchor, definitionOptions);
  if (!plan.ok) return plan;
  return {
    ok: true,
    state: applyWireEndPlan(state, wireId, plan.fullPoints, side, plan.end, plan),
    id: wireId,
    points: plan.points,
    laneSide: plan.laneSide,
    twists: plan.twists,
    crossing: plan.crossing,
    twist: plan.twist
  };
}

// 空白处画线接到 free 端时，只追加新路径。原导线及其 T 接点不重布。
function planExtendFreeWire(state, wireId, side, point, definitionOptions) {
  const target = freeSideInfo(state, wireId, side);
  const width = target ? wireWidth(target.wire) : 1;
  if (!target || !isWireLatticePoint(point, width) || samePoint(point, target.point)) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const validation = { ...wireValidation(state, definitionOptions), requireDeclaredContacts: true };
  const entriesAt = vertex => validation.meta.get(pointKeyOf(vertex));
  if (
    entriesAt(point)?.some(entry => entry.wireId === wireId) ||
    entriesAt(target.point)?.some(entry => entry.wireId !== wireId) ||
    !movedEndpointValid(state, wireId, target.end, point, definitionOptions, validation)
  ) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const netId = validation.built.netIdOfWire[wireId];
  const net = validation.built.nets.find(candidate => candidate.id === netId);
  const routeOptions = { definitions: definitionOptions.definitions, ignoreNetOf: net?.wireIds || [] };
  return routeAndCheckWire(state, point, target.point, routeOptions, function (extension) {
    const fullPoints = joinFreeExtension(target, side, extension, entriesAt);
    if (!fullPoints) return reject(REASONS.ILLEGAL_GEOMETRY);
    const checked = checkMovedWire(state, wireId, fullPoints, definitionOptions, validation);
    return checked.ok ? { ok: true, points: extension, fullPoints } : checked;
  }, width);
}

export function previewExtendFreeWire(state, wireId, side, point, definitionOptions = {}) {
  const plan = planExtendFreeWire(state, wireId, side, point, definitionOptions);
  return plan.ok ? { ok: true, points: plan.points } : plan;
}

export function extendFreeWire(state, wireId, side, point, definitionOptions = {}) {
  const plan = planExtendFreeWire(state, wireId, side, point, definitionOptions);
  if (!plan.ok) return plan;
  const draft = applyWireEndPlan(state, wireId, plan.fullPoints);
  return { ok: true, state: draft, id: wireId, points: plan.points, geometryOnly: true };
}

function planMergeFreeEnds(state, wireId, side, targetWireId, targetSide, definitionOptions = {}) {
  const defs = { definitions: definitionOptions.definitions };
  if (!wireId || !targetWireId || wireId === targetWireId) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const source = freeSideInfo(state, wireId, side);
  const target = freeSideInfo(state, targetWireId, targetSide);
  if (!source || !target) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }
  const width = wireWidth(source.wire);
  if (width !== wireWidth(target.wire)) {
    return reject(REASONS.WIRE_WIDTH_MISMATCH);
  }
  const lanePlan = width === DATA_LINE_WIDTH
    ? mergeLaneOrientation(source.wire, side, target.wire, targetSide)
    : null;
  if (lanePlan && lanePlan.twistRequired && definitionOptions.allowTwist !== true) {
    return reject(REASONS.LANE_SIDE_MISMATCH);
  }
  const sourceHasBranches = wireHasIncomingJunction(state, wireId);
  const hasBranches = sourceHasBranches || wireHasIncomingJunction(state, targetWireId);

  const built = buildNets(state, defs);
  if (built.netIdOfWire[wireId] === built.netIdOfWire[targetWireId]) {
    return reject(REASONS.PURE_WIRE_LOOP);
  }

  const sourceOtherEnd = source.otherSide === 'A' ? source.wire.endA : source.wire.endB;
  const targetOtherEnd = target.otherSide === 'A' ? target.wire.endA : target.wire.endB;
  const sourceOtherPoint = endPointOf(state, sourceOtherEnd, source.wire, source.otherSide, defs);
  const targetOtherPoint = endPointOf(state, targetOtherEnd, target.wire, target.otherSide, defs);
  if (
    !sourceOtherPoint ||
    !targetOtherPoint ||
    !isWireLatticePoint(sourceOtherPoint, width) ||
    !isWireLatticePoint(targetOtherPoint, width)
  ) {
    return reject(REASONS.ILLEGAL_GEOMETRY);
  }

  // 拓扑先于布线：合并两条线可能把两个驱动 net 接在一起。
  const draft = clone(state);
  inheritWireLabel(draft.wires[wireId], side, draft.wires[targetWireId], targetSide);
  draft.wires[wireId].endA = clone(sourceOtherEnd);
  draft.wires[wireId].endB = clone(targetOtherEnd);
  const color = preferredNetColor(draft.wires[wireId].netColor, draft.wires[targetWireId].netColor);
  if (color) draft.wires[wireId].netColor = { ...color };
  delete draft.wires[targetWireId];
  for (const wire of Object.values(draft.wires)) {
    for (const end of [wire.endA, wire.endB]) {
      if (end?.kind === 'junction' && end.wireId === targetWireId) end.wireId = wireId;
    }
  }
  const next = buildNets(draft, defs);
  const mergedNet = next.nets.find(function (net) {
    return net.wireIds.indexOf(wireId) !== -1;
  });
  if (mergedNet && mergedNet.driverPins.length >= 2) {
    return reject(REASONS.SECOND_DRIVER);
  }

  // 目标线从 free 端朝向另一端拼到拖动线后面；中间重复点交给 simplify。
  const targetPoints = targetSide === 'B'
    ? target.wire.points.slice().reverse()
    : target.wire.points;
  const suffix = targetPoints.slice(1);
  const validation = wireValidation(draft, defs);
  const ignoreNetOf = Array.from(new Set(
    (hasBranches && mergedNet
      ? mergedNet.wireIds.concat(targetWireId)
      : collectNetWireIds(state, [sourceOtherEnd], defs))
      .concat(targetWireId)
  ));
  const expandedTarget = simpleOrthogonalPoints(targetPoints, width);
  if (!expandedTarget) return reject(REASONS.ILLEGAL_GEOMETRY);
  const targetFootprint = new Set(expandedTarget.slice(1).map(pointKeyOf));
  const originalEnds = [sourceOtherPoint, targetOtherPoint];
  const validateJoin = function (prefix) {
    // 两段只能在 free 合并点相接。先检验再简化，避免共线折返被消掉。
    if (polylinePoints(prefix).some(point => targetFootprint.has(pointKeyOf(point)))) {
      return reject(REASONS.ILLEGAL_GEOMETRY);
    }
    const points = simplify(prefix.concat(suffix));
    // 验证在同一草稿上进行，成功候选已经写入最终位序。
    let laneApplied = null;
    if (lanePlan) {
      laneApplied = applyMergedLaneData(draft.wires[wireId], points, source.wire, target.wire, target.point, lanePlan);
      if (!laneApplied.ok) return laneApplied;
    }
    const checked = validateWirePath(draft, wireId, points, defs, validation, originalEnds);
    return checked.ok ? { ...checked, points, lane: laneApplied } : checked;
  };

  let selected;
  if (sourceHasBranches) {
    selected = routeHostedWireEnd(state, wireId, side, target.point, ignoreNetOf, defs, validateJoin, width);
  } else {
    const routingState = { ...state, wires: { ...state.wires } };
    delete routingState.wires[wireId];
    const routeOptions = { ...defs, allowTouching: [sourceOtherPoint, target.point], ignoreNetOf };
    if (hasBranches) {
      selected = routeAndCheckWire(routingState, sourceOtherPoint, target.point, routeOptions, validateJoin, width);
    } else {
      const routed = routeForWidth(routingState, sourceOtherPoint, target.point, routeOptions, width);
      selected = routed.ok ? validateJoin(routed.points) : routed;
    }
  }
  if (!selected.ok) return reject(selected.reason);
  const points = selected.points;
  draft.wires[wireId].points = clone(points);

  return {
    ok: true,
    points,
    endA: sourceOtherEnd,
    endB: targetOtherEnd,
    removeWireId: targetWireId,
    state: draft,
    laneSide: lanePlan ? lanePlan.laneSide : undefined,
    twists: lanePlan ? copyLaneTwists(draft.wires[wireId]) : undefined,
    crossing: Boolean(lanePlan && lanePlan.twistRequired),
    twist: selected.lane && selected.lane.twist ? { ...selected.lane.twist } : null
  };
}

export function previewMergeFreeEnds(state, wireId, side, targetWireId, targetSide, definitionOptions = {}) {
  const plan = planMergeFreeEnds(state, wireId, side, targetWireId, targetSide, {
    definitions: definitionOptions.definitions,
    allowTwist: definitionOptions.allowTwist
  });
  if (!plan.ok) return plan;
  const { state: _draft, ...preview } = plan;
  return preview;
}

export function mergeFreeEnds(state, wireId, side, targetWireId, targetSide, definitionOptions = {}) {
  const plan = planMergeFreeEnds(state, wireId, side, targetWireId, targetSide, {
    definitions: definitionOptions.definitions,
    allowTwist: definitionOptions.allowTwist
  });
  if (!plan.ok) return plan;
  return {
    ok: true,
    state: plan.state,
    id: wireId,
    removedId: plan.removeWireId,
    points: plan.points,
    laneSide: plan.laneSide,
    twists: plan.twists,
    crossing: plan.crossing,
    twist: plan.twist,
    wireEndpointRemaps: [
      splicedWireEnds(wireId, side, 'A'),
      splicedWireEnds(targetWireId, targetSide, 'B')
    ]
  };
}
