import { lookupShortcut } from './shortcuts.js';
import { localizedNetColorLabel, t } from './i18n.js';
import {DEFAULT_MAPPING} from '../core/devices.js';
import {attachDevices} from './device-input.js';
import {isDevice} from './device-layout.js';
import { componentHelpItem } from './component-help.js';
import { isDisplayType } from '../core/display.js';
import { NET_COLORS, netColorOfWire } from '../core/net-colors.js';
import { setObjectLabelCommand } from '../core/labels.js';
import { objectLabel, hitObjectLabel, snapLabelOffset, suggestedEndpointLabel } from './object-labels.js';
import { hitToggle4Switch } from './toggle4-layout.js';
import { createComponentActions } from './component-actions.js';
// 职责：鼠标/键盘输入 -> 编辑意图；所有修改都通过 app.commit(命令结果) 提交。
import {
  CELL,
  componentBounds,
  componentPins,
  pointInBounds,
  snapToWireGrid
} from '../core/geometry.js';
import { copyAnchorAt } from '../core/copy-layout.js';
import { extendsWireEnd } from '../core/wire.js';
import {
  bandCellRect,
  bandCellsForPoints,
  isBandWire,
  pinWidth,
  snapPointByWidth,
  snapToWireGridByWidth,
  wireWidth
} from '../core/band.js';
import { isPinConnected, pinWireEnd } from '../core/validate.js';
import {
  canAutoRouteSelection,
  canCopySelection,
  canRotateSelection,
  resolveStretchFreeEnds,
  selectedFreeEnds,
  selectionCustomDefinitionId,
  selectionFromObjects,
  selectionObjects,
  toggleSelectionObject,
  unionSelection
} from './selection.js';
import { REASONS } from '../core/reasons.js';
import { FRAME_DEFAULT_COLOR, FRAME_DEFAULT_LABEL } from '../core/entities.js';
import {
  autoRouteWires,
  connect,
  placeComponent,
  previewConnect,
  moveComponent,
  removeComponentCommand,
  removeSelectionCommand,
  rotateSelectionCommand,
  previewCopySelection,
  copySelectionCommand,
  moveSelectionCommand,
  deleteWire,
  cutWire,
  toggleComponent,
  toggleComponentBit,
  setButtonPressed,
  rotateComponent,
  previewDragWireSegment,
  dragWireSegment,
  previewAttachFreeEnd,
  attachFreeEnd,
  previewMoveFreeEnd,
  moveFreeEnd,
  previewStretchFreeEnds,
  stretchFreeEnds,
  wireJunctionEnd,
  previewCreateFreeWire,
  createFreeWire,
  previewCreateAnchoredFreeWire,
  createAnchoredFreeWire,
  previewConnectFreeEnd,
  connectFreeEnd,
  previewExtendFreeWire,
  extendFreeWire,
  previewMergeFreeEnds,
  mergeFreeEnds,
  previewDetachPinEnd,
  detachPinEnd,
  previewDetachJunctionEnd,
  detachJunctionEnd,
  previewReconnectJunctionEnd,
  reconnectJunctionEnd,
  addFrameCommand,
  updateFrameCommand,
  moveFrameCommand,
  removeFrameCommand
} from '../core/commands.js';
import { screenToWorld, zoomAt } from './view.js';
import {
  collectConnectedPins,
  componentsInRect,
  freeEndsInRect,
  freeLineEnd,
  hitToggleSwitch,
  hitButtonSwitch,
  nearestAnnotatable,
  nearestFreeEnd,
  nearestJunctionEnd,
  nearestPin,
  nearestWirePoint,
  resolveAnchor,
  rubberPoints,
  wiresInRect,
  framesInRect,
  hitFrame
} from './hit.js';
import { normalizeFrameRect } from './frame.js';

const connectedPinsCache = new WeakMap();
function getConnectedPins(state) {
  if (!state || !state.wires) {
    return new Set();
  }
  let cached = connectedPinsCache.get(state.wires);
  if (!cached) {
    cached = collectConnectedPins(state.wires);
    connectedPinsCache.set(state.wires, cached);
  }
  return cached;
}

function eventScreenPoint(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  };
}

function distanceToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  let t = 0;
  if (lengthSq > 0) {
    t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
  }
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function hitComponent(state, world, definitionOptions = {}) {
  const ids = Object.keys(state.components);
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const component = state.components[ids[i]];
    if (pointInBounds(world, componentBounds(component, definitionOptions.definitions), true)) {
      return ids[i];
    }
  }
  return null;
}

function hitWire(state, view, screen) {
  const world = screenToWorld(screen, view);
  const tolerance = Math.max(1, 6 / view.scale);
  let best = null;
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    const points = wire.points;
    if (!points || points.length < 2) {
      continue;
    }
    let insideBand = false;
    if (isBandWire(wire)) {
      const cells = bandCellsForPoints(points) || [];
      insideBand = cells.some(cell => {
        const rect = bandCellRect(cell);
        return world.x >= rect.x && world.x <= rect.x + rect.w &&
          world.y >= rect.y && world.y <= rect.y + rect.h;
      });
    }
    let wireBest = null;
    for (let i = 0; i < points.length - 1; i += 1) {
      const dist = distanceToSegment(world, points[i], points[i + 1]);
      if ((insideBand || dist <= tolerance) && (!wireBest || dist < wireBest.dist)) {
        wireBest = { id: wireId, index: i, dist };
      }
    }
    if (wireBest && (!best || wireBest.dist < best.dist)) {
      best = wireBest;
    }
  }
  return best;
}

function nearestDraggableWireEnd(state, view, world) {
  const freeEnd = nearestFreeEnd(state, view, world);
  const junctionEnd = nearestJunctionEnd(state, view, world);
  if (junctionEnd && (!freeEnd || junctionEnd.dist <= freeEnd.dist)) {
    return { end: junctionEnd, sourceKind: 'junction' };
  }
  return freeEnd ? { end: freeEnd, sourceKind: 'free' } : null;
}

export function attachInput(options) {
  const canvas = options.canvas;
  const app = options.app;
  const toast = options.toast;
  const devices = attachDevices(app,canvas,toast,{onWindowStateChange:options.onWindowStateChange});
  const menu = options.menu;
  const frameForm = options.frameForm;
  const labelContext = canvas.getContext?.('2d');
  let labelDrag = null;
  const canEditLabels = () => !app.isDraftStructureLocked() && (!app.canEdit || app.canEdit());
  const componentActions = createComponentActions({
    app, toast, canEditLabels, editObjectLabel, startCopy, rotateSelection, deleteSelection
  });
  const labelHit = screen => labelContext && hitObjectLabel(labelContext, app.getState(), app.getView(), screen, app.getDefinitions());
  function cancelLabelDrag() {
    labelDrag = null;
    app.overlay.labelDrag = null;
  }
  async function editObjectLabel(target) {
    if (!canEditLabels() || !options.dialog) return;
    const state = app.getState(), draft = app.draft;
    const original = objectLabel(state, target);
    const text = await options.dialog.prompt({
      title: original ? t('编辑 label') : t('添加 label'),
      label: t('Label（单行，最多 64 字符；清空删除）'),
      value: original?.text ?? suggestedEndpointLabel(state, target, app.getDefinitions())
    });
    if (text === null || app.draft !== draft || JSON.stringify(objectLabel(app.getState(), target)) !== JSON.stringify(original) || !canEditLabels()) return;
    const offset = original?.offset ?? snapLabelOffset(app.getState(), target, app.getDefinitions());
    if (!offset) return;
    app.commit(setObjectLabelCommand(app.getState(), target, text, offset));
    app.render();
  }


  let spaceHeld = false;
  let panDrag = null;
  let componentDrag = null;
  let wireDrag = null;
  let endpointDrag = null;
  let multiEndpointDrag = null;
  let freeDraw = null;
  let marquee = null;
  let groupDrag = null;
  // 复制会话只有一种阶段；pending 只记录手势，placing 才持有独立源快照。
  let copySession = { phase: 'idle' };
  let armed = null;
  let hoverKey = '';
  let hoverEndpointKey = '';
  let hoverPinKey = '';
  let hoverPortKey = '';
  let hoverComponentKey = '';
  let lastScreen = null;
  let rubberFrame = null;
  let frameDraw = null;
  let frameDrag = null;
  let portDrag = null;
  let activeButton = null;
  let restoredButtons = new Set();

  // Ctrl/Cmd 按住时保持当前工具激活，便于连续创建（元件、导线、分组框一致）。
  function isKeepActive(event) {
    return Boolean(event && (event.ctrlKey || event.metaKey));
  }

  function setHover(point) {
    const key = point ? point.x + ',' + point.y : '';
    if (key === hoverKey) {
      return;
    }
    hoverKey = key;
    app.overlay.hoverAnchor = point ? { x: point.x, y: point.y } : null;
    app.render();
  }

  function setEndpointHover(endpoint) {
    const key = endpoint
      ? endpoint.wireId + ':' + endpoint.side + ':' + endpoint.point.x + ',' + endpoint.point.y
      : '';
    if (key === hoverEndpointKey) {
      return;
    }
    hoverEndpointKey = key;
    app.overlay.hoverEndpoint = endpoint
      ? {
        wireId: endpoint.wireId,
        side: endpoint.side,
        point: { x: endpoint.point.x, y: endpoint.point.y }
      }
      : null;
    app.render();
  }

  function setPinHover(pin, screen) {
    const key = pin ? pin.componentId + ':' + pin.pinId : '';
    if (key === hoverPinKey) {
      return;
    }
    hoverPinKey = key;
    if (app.setHoverPin) {
      app.setHoverPin(pin, screen);
    }
  }

  function setPortHover(portId) {
    const key = portId || '';
    if (key === hoverPortKey) {
      return;
    }
    hoverPortKey = key;
    if (app.setHoverPort) {
      app.setHoverPort(portId || null);
    }
  }

  function setComponentHover(componentId, screen) {
    const key = componentId || '';
    if (key === hoverComponentKey) {
      return;
    }
    hoverComponentKey = key;
    if (app.setHoverComponent) {
      app.setHoverComponent(componentId, screen);
    }
  }

  function clearOverlays() {
    app.overlay.preview = null;
    app.overlay.hoverAnchor = null;
    app.overlay.hoverEndpoint = null;
    app.overlay.dragGhost = null;
    app.overlay.wireStart = null;
    app.overlay.rubber = null;
    app.overlay.wireDrag = null;
    app.overlay.endpointDrag = null;
    app.overlay.multiEndpointDrag = null;
    app.overlay.marquee = null;
    app.overlay.groupDrag = null;
    marquee = null;
    groupDrag = null;
    frameDraw = null;
    frameDrag = null;
    app.overlay.frameDraw = null;
    app.overlay.frameDrag = null;
    resetCopySession();
    hoverKey = '';
    hoverEndpointKey = '';
    hoverPinKey = '';
    hoverPortKey = '';
    hoverComponentKey = '';
    if (app.setHoverPin) {
      app.setHoverPin(null);
    }
    if (app.setHoverPort) {
      app.setHoverPort(null);
    }
    if (app.setHoverComponent) {
      app.setHoverComponent(null);
    }
  }

  function cancelInputGestures(options) {
    devices.cancel(!!options?.discardButton);
    cancelLabelDrag();
    releaseActiveButton({ discard: Boolean(options && options.discardButton) });
    cancelRubberFrame();
    armed = null;
    lastScreen = null;
    componentDrag = null;
    wireDrag = null;
    endpointDrag = null;
    multiEndpointDrag = null;
    freeDraw = null;
    panDrag = null;
    cancelPortDrag();
    clearOverlays();
  }

  // 松开 BUTTON：删除/替换状态后也安全；已为 0 时不重复提交。
  function releaseActiveButton(options) {
    const restored = restoredButtons;
    restoredButtons = new Set();
    if (!(options && options.discard)) {
      for (const id of restored) {
        const component = app.getState().components[id];
        if (component && component.type === 'BUTTON' && component.on) {
          app.commit(setButtonPressed(app.getState(), id, false), { history: false });
        }
      }
    }
    const active = activeButton;
    activeButton = null;
    if (!active) {
      return;
    }
    try {
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(active.pointerId)) {
        canvas.releasePointerCapture(active.pointerId);
      }
    } catch (err) {
      // 忽略。
    }
    if (options && options.discard) return;
    const state = app.getState();
    const component = state.components[active.id];
    if (!component || component.type !== 'BUTTON' || component.on === false) {
      app.render();
      return;
    }
    const result = setButtonPressed(state, active.id, false);
    if (app.commit(result, { history: false })) {
      app.render();
    }
  }

  function commitSelection(kind, id) {
    app.setSelection({ kind, id });
    app.render();
  }

  function cancelRubberFrame() {
    if (rubberFrame !== null) {
      window.cancelAnimationFrame(rubberFrame);
      rubberFrame = null;
    }
  }

  function activeWireWidth() {
    return app.mode === 'wire' && app.tool === 'WIRE4' ? 4 : 1;
  }

  // 起笔接线宽度由起点类型决定：管脚跟随定义宽度，junction 跟随宿主线宽；
  // 选择模式下直接拖拽 4 位端口也能拉出 4 位线，而不是固定 1 位。
  function anchorWireWidth(state, anchor) {
    if (anchor && anchor.kind === 'pin') {
      const component = state.components[anchor.componentId];
      const pin = (componentPins(component, app.getDefinitions()) || [])
        .find(item => item.id === anchor.pinId);
      return pin ? pinWidth(pin) : 1;
    }
    if (anchor && anchor.kind === 'junction') {
      const host = state.wires && state.wires[anchor.wireId];
      return host ? wireWidth(host) : 1;
    }
    return activeWireWidth();
  }

  function hasIncompatibleWireTarget(state, view, world, width, definitions) {
    const other = width === 4 ? 1 : 4;
    if (nearestPin(state, view, world, { definitions, width: other })) return true;
    if (nearestWirePoint(state, view, world, { width: other })) return true;
    if (nearestFreeEnd(state, view, world, { width: other })) return true;
    if (nearestJunctionEnd(state, view, world, { width: other })) return true;
    return false;
  }

  // 起笔接线的目标与端点拖动对称：free 端须在邻近线身之前参与比较。
  function armedTarget(state, view, world, width) {
    const definitions = app.getDefinitions();
    if (width === undefined) width = activeWireWidth();
    const pin = nearestPin(state, view, world, { definitions, width });
    if (pin) return pin.anchor;
    const end = nearestFreeEnd(state, view, world, { width });
    const body = nearestWirePoint(state, view, world, { width });
    if (end && (!body || end.dist <= body.dist)) {
      return { kind: 'free', wireId: end.wireId, side: end.side, point: end.point };
    }
    return body ? body.anchor : null;
  }

  function armedConnect(state, start, target, preview, width) {
    const definitions = app.getDefinitions();
    if (width === undefined) width = activeWireWidth();
    if (target.kind === 'free') {
      const command = preview ? previewConnectFreeEnd : connectFreeEnd;
      const result = command(state, target.wireId, target.side, start, { definitions });
      return { ...result, id: target.wireId };
    }
    const command = preview ? previewConnect : connect;
    return command(state, start, target, { definitions, width });
  }

  function updateRubber(screen) {
    if (!armed) {
      return;
    }
    const state = app.getState();
    const view = app.getView();
    const cursor = screenToWorld(screen, view);
    const width = armed.width;
    const target = armedTarget(state, view, cursor, width);
    let rubber;
    if (target) {
      const preview = armedConnect(state, armed.start, target, true, width);
      if (preview.ok) {
        rubber = { points: preview.points, status: 'valid' };
      } else {
        rubber = { points: rubberPoints(armed.start.point, target.point), status: 'invalid' };
      }
      hoverKey = target.point.x + ',' + target.point.y;
      app.overlay.hoverAnchor = { x: target.point.x, y: target.point.y };
      setPinHover(target.kind === 'pin' ? target : null, screen);
    } else {
      // 从管脚/线身拖向空白处：按真实布线结果预览，松手后创建悬空线。
      const freePoint = snapToWireGridPoint(cursor, width);
      const preview = previewCreateAnchoredFreeWire(state, armed.start, freePoint, {
        definitions: app.getDefinitions(),
        width
      });
      rubber = preview.ok
        ? { points: preview.points, status: 'valid' }
        : { points: rubberPoints(armed.start.point, cursor), status: 'free' };
      hoverKey = '';
      app.overlay.hoverAnchor = null;
      setPinHover(null, screen);
    }
    app.overlay.rubber = rubber;
    app.render();
  }

  function requestRubber(screen) {
    lastScreen = screen;
    if (rubberFrame !== null) {
      return;
    }
    rubberFrame = window.requestAnimationFrame(function () {
      rubberFrame = null;
      if (!armed) {
        return;
      }
      updateRubber(lastScreen);
    });
  }

  function disarm() {
    armed = null;
    lastScreen = null;
    cancelRubberFrame();
    app.overlay.preview = null;
    app.overlay.wireStart = null;
    app.overlay.rubber = null;
    app.overlay.hoverAnchor = null;
    hoverKey = '';
  }

  function beginArm(screen, anchor, pointerId, width) {
    armed = {
      start: anchor,
      width: width !== undefined ? width : anchorWireWidth(app.getState(), anchor),
      downScreen: { x: screen.x, y: screen.y },
      pointerId
    };
    lastScreen = screen;
    app.overlay.preview = null;
    app.overlay.wireStart = { x: anchor.point.x, y: anchor.point.y };
    app.overlay.rubber = null;
    app.overlay.hoverAnchor = { x: anchor.point.x, y: anchor.point.y };
    hoverKey = anchor.point.x + ',' + anchor.point.y;
    app.render();
  }

  function commitConnect(start, end, keepActive, width) {
    const result = armedConnect(app.getState(), start, end, false, width);
    // 结构合法不等于运行策略接受（反馈环 A 校验在 commit 内），
    // 只有真正提交成功后才更新选择/模式，避免指向不存在的线。
    if (app.commit(result)) {
      app.setSelection({ kind: 'wire', id: result.id });
      // 默认创建一条新线后回到选择模式；按住 Ctrl/Cmd 时保持线工具激活。
      if (!keepActive) {
        app.setMode('select');
      }
    }
  }

  function snapToWireGridPoint(point, width = activeWireWidth()) {
    return snapPointByWidth(point, width);
  }

  function commitAnchoredFreeWire(start, screen, keepActive, armedWidth) {
    const width = armedWidth !== undefined ? armedWidth : activeWireWidth();
    const world = screenToWorld(screen, app.getView());
    const point = snapToWireGridPoint(world, width);
    const result = createAnchoredFreeWire(app.getState(), start, point, {
      definitions: app.getDefinitions(),
      width
    });
    if (app.commit(result)) {
      app.setSelection({ kind: 'wire', id: result.id });
      if (!keepActive) {
        app.setMode('select');
      }
    }
    app.render();
  }

  function handleWirePointerDown(event, screen) {
    const state = app.getState();
    const view = app.getView();
    const world = screenToWorld(screen, view);
    const width = activeWireWidth();
    const definitions = app.getDefinitions();

    if (armed) {
      const armedWidth = armed.width;
      const anchor = armedTarget(state, view, world, armedWidth);
      const start = armed.start;
      const keepActive = isKeepActive(event);
      disarm();
      if (!anchor) {
        commitAnchoredFreeWire(start, screen, keepActive, armedWidth);
        return;
      }
      commitConnect(start, anchor, keepActive, armedWidth);
      return;
    }

    const anchor = resolveAnchor(state, view, world, { definitions, width });
    if (!anchor) {
      if (hasIncompatibleWireTarget(state, view, world, width, definitions)) {
        toast.show(REASONS.WIRE_WIDTH_MISMATCH);
        setHover(null);
        return;
      }
      const start = snapToWireGridPoint(world, width);
      freeDraw = {
        start: { x: start.x, y: start.y },
        startScreen: { x: screen.x, y: screen.y },
        moved: false,
        signature: null
      };
      app.overlay.rubber = null;
      app.overlay.wireStart = { x: freeDraw.start.x, y: freeDraw.start.y };
      app.overlay.hoverAnchor = null;
      hoverKey = '';
      app.render();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 某些环境不支持 pointer capture，忽略即可。
      }
      return;
    }
    if (anchor.kind === 'pin' && isPinConnected(state, anchor.componentId, anchor.pinId)) {
      toast.show(REASONS.PIN_ALREADY_CONNECTED);
      setHover(null);
      return;
    }

    beginArm(screen, anchor, event.pointerId, width);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      // 某些环境不支持 pointer capture，忽略即可。
    }
  }

  function finishArmedPointer(event) {
    if (!armed) {
      return;
    }
    const screen = eventScreenPoint(event, canvas);
    if (armed.pointerId !== null && event.pointerId !== armed.pointerId) {
      return;
    }
    const moved = Math.hypot(
      screen.x - armed.downScreen.x,
      screen.y - armed.downScreen.y
    );
    if (moved <= 3) {
      if (app.getMode() === 'select') {
        disarm();
        app.render();
      }
      return;
    }

    const state = app.getState();
    const view = app.getView();
    const width = armed.width;
    const end = armedTarget(state, view, screenToWorld(screen, view), width);
    const start = armed.start;
    const keepActive = isKeepActive(event);
    disarm();
    if (!end) {
      // 松手在空白处：保留起点拓扑锚点，创建一条 free 端的悬空线。
      commitAnchoredFreeWire(start, screen, keepActive, width);
      return;
    }
    commitConnect(start, end, keepActive, width);
  }

  function freeDrawTarget(state, start, screen, definitions) {
    const view = app.getView();
    const world = screenToWorld(screen, view);
    const width = activeWireWidth();
    const pin = nearestPin(state, view, world, { definitions, width });
    const end = nearestFreeEnd(state, view, world, { width });
    const body = nearestWirePoint(state, view, world, { width });
    const hit = end && (!body || end.dist <= body.dist) ? end : body;
    if (pin && (!hit || pin.dist <= hit.dist)) {
      return { kind: 'pin', point: pin.anchor.point, anchor: pin.anchor };
    }
    if (hit) {
      if (hit === end) {
        return { kind: 'end', point: end.point, wireId: end.wireId, side: end.side };
      }
      return { kind: 'junction', point: body.anchor.point, wireId: body.anchor.wireId, anchor: body.anchor };
    }
    return { kind: 'free', point: freeLineEnd(start, world, width) };
  }

  function freeDrawCommand(state, start, target, definitions, preview) {
    const width = activeWireWidth();
    if (target.kind === 'pin' || target.kind === 'junction') {
      const command = preview ? previewCreateAnchoredFreeWire : createAnchoredFreeWire;
      // 锚定悬空线按 target→start 存储（与用户拖动方向相反），4 位线将 laneSide 设为 right，
      // 使 0 位侧保持在用户画线方向的左侧，与空白处自由画线一致。
      const options = width === 4
        ? { definitions, width, laneSide: 'right' }
        : { definitions, width };
      return command(state, target.anchor, start, options);
    }
    if (target.kind === 'end') {
      const command = preview ? previewExtendFreeWire : extendFreeWire;
      return command(state, target.wireId, target.side, start, { definitions });
    }
    const command = preview ? previewCreateFreeWire : createFreeWire;
    return command(state, start, target.point, { definitions, width });
  }

  function updateFreeDraw(screen) {
    if (!freeDraw) {
      return;
    }
    const dx = screen.x - freeDraw.startScreen.x;
    const dy = screen.y - freeDraw.startScreen.y;
    if (!freeDraw.moved && Math.hypot(dx, dy) < 3) {
      return;
    }
    freeDraw.moved = true;

    const state = app.getState();
    const definitions = app.getDefinitions();
    const target = freeDrawTarget(state, freeDraw.start, screen, definitions);
    const signature = [
      target.kind,
      target.anchor?.componentId,
      target.anchor?.pinId,
      target.wireId,
      target.side,
      target.point.x,
      target.point.y
    ].join(':');
    if (signature === freeDraw.signature) {
      return;
    }
    freeDraw.signature = signature;

    const result = freeDrawCommand(state, freeDraw.start, target, definitions, true);
    // 锚定悬空线按宿主→空白返回，画线预览按用户的拖动方向显示。
    const points = result.ok
      ? (target.kind === 'junction' || target.kind === 'pin' ? result.points.slice().reverse() : result.points)
      : rubberPoints(freeDraw.start, target.point);
    app.overlay.rubber = {
      points,
      status: result.ok ? 'valid' : 'invalid'
    };
    setHover(target.kind === 'free' ? null : target.point);
    setPinHover(target.kind === 'pin' ? target.anchor : null, screen);
    app.render();
  }

  function finishFreeDraw(event) {
    const draw = freeDraw;
    freeDraw = null;
    app.overlay.rubber = null;
    app.overlay.wireStart = null;
    setHover(null);
    setPinHover(null);
    if (!draw) {
      app.render();
      return;
    }
    const screen = eventScreenPoint(event, canvas);
    if (!draw.moved && Math.hypot(screen.x - draw.startScreen.x, screen.y - draw.startScreen.y) < 3) {
      app.render();
      return;
    }
    const state = app.getState();
    const definitions = app.getDefinitions();
    const target = freeDrawTarget(state, draw.start, screen, definitions);
    if (target.point.x === draw.start.x && target.point.y === draw.start.y) {
      app.render();
      return;
    }
    const result = freeDrawCommand(state, draw.start, target, definitions, false);
    if (app.commit(result)) {
      app.setSelection({ kind: 'wire', id: result.id });
      // 默认创建一条新线后回到选择模式；按住 Ctrl/Cmd 时保持线工具激活。
      if (!isKeepActive(event)) {
        app.setMode('select');
      }
    }
    app.render();
  }

  function translatePoints(points, dx, dy) {
    return (points || []).map(function (point) {
      return { x: point.x + dx, y: point.y + dy };
    });
  }

  function startGroupDrag(selection, screen) {
    if (app.isDraftStructureLocked()) return;
    groupDrag = {
      selection: {
        components: (selection.components || []).slice(),
        wires: (selection.wires || []).slice(),
        frames: (selection.frames || []).slice()
      },
      startScreen: { x: screen.x, y: screen.y },
      startWorld: screenToWorld(screen, app.getView()),
      hasComponents: (selection.components || []).length > 0 ||
        (selection.frames || []).length > 0,
      dx: 0,
      dy: 0,
      moved: false
    };
    app.overlay.hoverAnchor = null;
    hoverKey = '';
  }

  function updateGroupDrag(screen) {
    if (!groupDrag) {
      return;
    }
    const dxs = screen.x - groupDrag.startScreen.x;
    const dys = screen.y - groupDrag.startScreen.y;
    if (!groupDrag.moved && Math.hypot(dxs, dys) < 4) {
      return;
    }
    groupDrag.moved = true;
    const world = screenToWorld(screen, app.getView());
    const rawDx = world.x - groupDrag.startWorld.x;
    const rawDy = world.y - groupDrag.startWorld.y;
    let dx;
    let dy;
    if (groupDrag.hasComponents) {
      dx = Math.round(rawDx / CELL) * CELL;
      dy = Math.round(rawDy / CELL) * CELL;
    } else {
      dx = snapToWireGrid(rawDx);
      dy = snapToWireGrid(rawDy);
    }
    if (dx === groupDrag.dx && dy === groupDrag.dy) {
      return;
    }
    groupDrag.dx = dx;
    groupDrag.dy = dy;
    if (dx === 0 && dy === 0) {
      app.overlay.groupDrag = null;
      app.render();
      return;
    }

    const state = app.getState();
    const components = [];
    for (const id of groupDrag.selection.components) {
      const component = state.components[id];
      if (!component) {
        continue;
      }
      components.push({
        cx: component.cx + dx / CELL,
        cy: component.cy + dy / CELL,
        type: component.type,
        definitionId: component.definitionId,
        rotation: component.rotation || 0
      });
    }
    const wires = [];
    for (const id of groupDrag.selection.wires) {
      const wire = state.wires[id];
      if (!wire) {
        continue;
      }
      const copied = { points: translatePoints(wire.points, dx, dy) };
      if (wire.width === 4) {
        copied.width = 4;
        copied.laneSide = wire.laneSide === 'right' ? 'right' : 'left';
        if (Array.isArray(wire.twists) && wire.twists.length > 0) {
          copied.twists = wire.twists.map(point => ({ x: point.x + dx, y: point.y + dy }));
        }
      }
      wires.push(copied);
    }
    const frames = [];
    for (const id of groupDrag.selection.frames) {
      const frame = state.frames[id];
      if (!frame) {
        continue;
      }
      frames.push(Object.assign({}, frame, {
        x: frame.x + dx,
        y: frame.y + dy
      }));
    }
    app.overlay.groupDrag = { components, wires, frames };
    app.render();
  }

  function finishGroupDrag(event) {
    const drag = groupDrag;
    groupDrag = null;
    app.overlay.groupDrag = null;
    if (!drag || !drag.moved || (drag.dx === 0 && drag.dy === 0)) {
      app.render();
      return;
    }
    const result = moveSelectionCommand(
      app.getState(),
      drag.selection.components,
      drag.selection.wires,
      drag.dx,
      drag.dy,
      drag.selection.frames
    , { definitions: app.getDefinitions() });
    app.commit(result);
    app.render();
  }

  function buildCopySnapshot(selection) {
    const state = app.getState();
    const { components: componentIds, wires: wireIds, frames: frameIds } = selectionObjects(selection);
    const components = [];
    for (const id of componentIds) {
      const component = state.components[id];
      if (!component) {
        continue;
      }
      components.push({
        id,
        type: component.type,
        definitionId: component.definitionId,
        cx: component.cx,
        cy: component.cy,
        rotation: component.rotation || 0,
        on: component.on,
        period: component.period,
        frequencyHz: component.frequencyHz,
        displayMode: component.displayMode,
        mode: component.mode,
        runCycles: component.runCycles,
        data: component.data,
        notes: component.notes ? { ...component.notes } : undefined,
        label: component.label ? JSON.parse(JSON.stringify(component.label)) : undefined
      });
    }
    // 只在复制快照里断开选区外的连接。先收集全部宿主线，避免分支排在宿主前时误断。
    const copiedComponents = new Set(components.map(component => component.id));
    const copiedWires = new Set(wireIds.filter(id => state.wires[id]));
    function copyEnd(end) {
      if (end?.kind === 'pin' && !copiedComponents.has(end.componentId)) return { kind: 'free' };
      if (end?.kind === 'junction' && !copiedWires.has(end.wireId)) return { kind: 'free' };
      return end ? JSON.parse(JSON.stringify(end)) : null;
    }
    const wires = [];
    for (const id of copiedWires) {
      const wire = state.wires[id];
      const copiedWire = {
        id,
        points: (wire.points || []).map(function (point) {
          return { x: point.x, y: point.y };
        }),
        endA: copyEnd(wire.endA),
        endB: copyEnd(wire.endB)
      };
      if (wire.label) copiedWire.label = JSON.parse(JSON.stringify(wire.label));
      if (wire.width === 4) {
        copiedWire.width = 4;
        copiedWire.laneSide = wire.laneSide === 'right' ? 'right' : 'left';
        if (Array.isArray(wire.twists) && wire.twists.length > 0) {
          copiedWire.twists = wire.twists.map(point => ({ x: point.x, y: point.y }));
        }
      }
      wires.push(copiedWire);
    }
    const frames = [];
    for (const id of frameIds) {
      const frame = state.frames[id];
      if (!frame) {
        continue;
      }
      frames.push({
        id,
        x: frame.x,
        y: frame.y,
        w: frame.w,
        h: frame.h,
        color: frame.color,
        label: frame.label
      });
    }
    return { components, wires, frames };
  }

  function snapshotHasObjects(snapshot) {
    return Boolean(snapshot) &&
      (snapshot.components.length + snapshot.wires.length + snapshot.frames.length) > 0;
  }

  function captureCopySnapshot(selection) {
    if (app.isDraftStructureLocked()) {
      return null;
    }
    const snapshot = buildCopySnapshot(selection);
    return snapshotHasObjects(snapshot) ? snapshot : null;
  }

  function resetCopySession() {
    beginCopySession('idle');
  }

  function cancelPendingCopy() {
    if (copySession.phase === 'pending') resetCopySession();
  }

  function beginCopySession(phase, details = {}) {
    if (copySession.previewFrame !== undefined) {
      window.cancelAnimationFrame(copySession.previewFrame);
    }
    copySession = { phase, ...details };
    app.overlay.copyGhost = null;
  }

  function activateCopyTool(phase, details) {
    beginCopySession(phase, details);
    menu.close();
    app.tool = 'COPY';
    app.setMode('copy');
    app.render();
  }

  function startCopyWithSnapshot(snapshot) {
    if (app.isDraftStructureLocked() || !snapshotHasObjects(snapshot)) {
      return false;
    }
    cancelInputGestures();
    activateCopyTool('placing', { snapshot });
    return true;
  }

  function startCopy(selection, dragPointerId) {
    if (app.isDraftStructureLocked()) return;
    cancelInputGestures();
    const snapshot = buildCopySnapshot(selection);
    if (snapshotHasObjects(snapshot)) {
      activateCopyTool('placing', { snapshot, dragPointerId });
    }
  }

  // Ctrl/Cmd+拖动：达到阈值后复用复制预览，由发起拖动的指针在松手时放置。
  function canStartCtrlCopy(state, selection, target) {
    return !app.isDraftStructureLocked() &&
      selection &&
      selectionContains(selection, target) &&
      canCopySelection(state, selection);
  }

  function beginCtrlCopyDrag(selection, target, screen, event) {
    const objects = selectionObjects(selection);
    beginCopySession('pending', {
      selection: {
        kind: 'multi',
        components: objects.components,
        wires: objects.wires,
        frames: objects.frames
      },
      start: { x: screen.x, y: screen.y },
      target,
      pointerId: event.pointerId
    });
    app.overlay.hoverAnchor = null;
    hoverKey = '';
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      // 忽略。
    }
  }

  function ctrlCopyPointerId() {
    return copySession.phase === 'pending' ? copySession.pointerId : copySession.dragPointerId;
  }

  function startCopyDragIfMoved(screen) {
    const drag = copySession;
    if (Math.hypot(screen.x - drag.start.x, screen.y - drag.start.y) < 4) return false;
    resetCopySession();
    startCopy(drag.selection, drag.pointerId);
    return true;
  }

  function finishCtrlCopyDrag(screen) {
    if (copySession.phase === 'pending') {
      const { target } = copySession;
      if (!startCopyDragIfMoved(screen)) {
        resetCopySession();
        app.setSelection(toggleSelectionObject(app.getSelection(), target));
        app.render();
        return;
      }
    }
    if (app.getMode() !== 'copy' || app.isDraftStructureLocked()) {
      cancelCopy();
      return;
    }
    copySession.dragPointerId = undefined;
    placeCopyAt(screen);
    // 非法落点保留普通复制状态，预览以松手位置为准，可单击重试。
    if (copySession.phase === 'placing') requestCopyPreview(screen);
  }

  function cancelCtrlCopyDrag(pointerId) {
    const activePointerId = ctrlCopyPointerId();
    if (activePointerId === undefined || (pointerId !== undefined && pointerId !== activePointerId)) return;
    if (copySession.phase === 'pending') resetCopySession();
    else cancelCopy();
  }

  function copyAnchor(screen) {
    const world = screenToWorld(screen, app.getView());
    return copyAnchorAt(copySession.snapshot, world);
  }

  function updateCopyAt(screen) {
    const { cx, cy } = copyAnchor(screen);
    const state = app.getState();
    const definitions = app.getDefinitions();
    const previous = copySession.previewed;
    if (previous && previous.cx === cx && previous.cy === cy &&
        previous.state === state && previous.definitions === definitions) {
      return;
    }
    const preview = previewCopySelection(state, copySession.snapshot, cx, cy, { definitions });
    copySession.previewed = { cx, cy, state, definitions };
    app.overlay.copyGhost = {
      components: (preview.components || []).map(function (target) {
        return {
          cx: target.cx,
          cy: target.cy,
          type: target.type,
          definitionId: target.definitionId,
          rotation: target.rotation || 0
        };
      }),
      wires: preview.wires || [],
      frames: preview.frames || [],
      conflictWireId: preview.conflictWireId,
      status: preview.ok ? 'valid' : 'invalid'
    };
    app.render();
  }

  function requestCopyPreview(screen) {
    const session = copySession;
    session.previewScreen = screen;
    if (session.previewFrame !== undefined) {
      return;
    }
    session.previewFrame = window.requestAnimationFrame(function () {
      session.previewFrame = undefined;
      if (session !== copySession) {
        return;
      }
      if (app.getMode() !== 'copy') {
        resetCopySession();
        app.render();
        return;
      }
      updateCopyAt(session.previewScreen);
    });
  }

  function clearCopyInteraction() {
    const pickingBox = marquee?.mode === 'copy';
    const redraw = Boolean(app.overlay.copyGhost || (pickingBox && app.overlay.marquee));
    resetCopySession();
    if (pickingBox) {
      marquee = null;
      app.overlay.marquee = null;
    }
    return redraw;
  }

  function cancelCopyForModeChange(nextMode) {
    let redraw = false;
    if (nextMode !== 'select') {
      cancelLabelDrag();
      if (hoverEndpointKey || app.overlay.hoverEndpoint) {
        hoverEndpointKey = '';
        app.overlay.hoverEndpoint = null;
        redraw = true;
      }
    }
    const mode = app.getMode();
    if (nextMode === mode || copySession.phase === 'idle') return redraw;
    if (copySession.phase === 'pending' || mode === 'copy') return clearCopyInteraction() || redraw;
    return redraw;
  }

  function cancelCopy() {
    clearCopyInteraction();
    if (app.getMode() === 'copy') {
      app.setMode('select');
    }
    app.render();
  }

  function toggleCopyTool() {
    if (app.isDraftStructureLocked()) return;
    if (app.getMode() === 'copy') {
      cancelCopy();
      return;
    }
    const selection = app.getSelection();
    if (canCopySelection(app.getState(), selection)) {
      startCopy(selection);
      return;
    }
    cancelInputGestures();
    activateCopyTool('picking');
  }

  function handleCopyPick(screen, event) {
    const state = app.getState();
    const view = app.getView();
    const world = screenToWorld(screen, view);
    const componentId = hitComponent(state, world, { definitions: app.getDefinitions() });
    if (componentId) {
      app.setSelection({ kind: 'component', id: componentId });
      startCopy(app.getSelection());
      return;
    }
    const wireHit = hitWire(state, view, screen);
    if (wireHit) {
      app.setSelection({ kind: 'wire', id: wireHit.id });
      startCopy(app.getSelection());
      return;
    }
    const frameId = hitFrame(state, view, screen, true);
    if (frameId) {
      app.setSelection({ kind: 'frame', id: frameId });
      startCopy(app.getSelection());
      return;
    }
    startMarquee(screen, 'copy');
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      // 忽略。
    }
  }

  function placeCopyAt(screen) {
    if (copySession.phase !== 'placing') {
      return;
    }
    const anchor = copyAnchor(screen);
    const result = copySelectionCommand(
      app.getState(),
      copySession.snapshot,
      anchor.cx,
      anchor.cy
    , { definitions: app.getDefinitions() });
    if (!result.ok) {
      // 点击可能早于下一帧的预览，按实际落点更新冲突线。
      updateCopyAt(screen);
      app.commit(result);
      app.render();
      return;
    }
    if (!app.commit(result)) {
      app.render();
      return;
    }
    app.setSelection(selectionFromObjects(result.componentIds, result.wireIds, result.frameIds));
    resetCopySession();
    app.setMode('select');
    app.render();
  }

  function snapFramePoint(screen) {
    const world = screenToWorld(screen, app.getView());
    return {
      x: Math.round(world.x / CELL) * CELL,
      y: Math.round(world.y / CELL) * CELL
    };
  }

  function startFrameDraw(screen) {
    if (app.isDraftStructureLocked()) return;
    const point = snapFramePoint(screen);
    frameDraw = {
      start: point,
      startScreen: { x: screen.x, y: screen.y },
      current: point,
      moved: false
    };
    app.overlay.frameDraw = null;
    app.render();
  }

  function updateFrameDraw(screen) {
    if (!frameDraw) {
      return;
    }
    const current = snapFramePoint(screen);
    if (!frameDraw.moved) {
      const dx = screen.x - frameDraw.startScreen.x;
      const dy = screen.y - frameDraw.startScreen.y;
      if (Math.hypot(dx, dy) < 3) {
        return;
      }
    }
    frameDraw.current = current;
    frameDraw.moved = true;
    app.overlay.frameDraw = normalizeFrameRect(frameDraw.start, current);
    app.render();
  }

  function finishFrameDraw(event) {
    const draw = frameDraw;
    frameDraw = null;
    app.overlay.frameDraw = null;
    if (!draw || !draw.moved) {
      app.render();
      return;
    }
    const rect = normalizeFrameRect(draw.start, draw.current);
    if (rect.w < CELL || rect.h < CELL) {
      app.render();
      return;
    }
    const result = addFrameCommand(app.getState(), rect, {
      color: FRAME_DEFAULT_COLOR,
      label: FRAME_DEFAULT_LABEL
    });
    if (app.commit(result)) {
      app.setSelection({ kind: 'frame', id: result.id });
      // 默认创建分组框后回到选择模式；按住 Ctrl/Cmd 时保持画框工具激活。
      if (!isKeepActive(event)) {
        app.setMode('select');
      }
    }
    app.render();
  }

  function startFrameDrag(frameId, screen) {
    if (app.isDraftStructureLocked()) return;
    const frame = app.getState().frames[frameId];
    if (!frame) {
      return;
    }
    frameDrag = {
      id: frameId,
      startScreen: { x: screen.x, y: screen.y },
      startX: frame.x,
      startY: frame.y,
      dx: 0,
      dy: 0,
      moved: false
    };
    app.overlay.frameDrag = null;
  }

  function updateFrameDrag(screen) {
    if (!frameDrag) {
      return;
    }
    const dxScreen = screen.x - frameDrag.startScreen.x;
    const dyScreen = screen.y - frameDrag.startScreen.y;
    if (!frameDrag.moved && Math.hypot(dxScreen, dyScreen) < 3) {
      return;
    }
    const view = app.getView();
    const startWorld = screenToWorld(frameDrag.startScreen, view);
    const currentWorld = screenToWorld(screen, view);
    const dx = Math.round((currentWorld.x - startWorld.x) / CELL) * CELL;
    const dy = Math.round((currentWorld.y - startWorld.y) / CELL) * CELL;
    const frame = app.getState().frames[frameDrag.id];
    if (!frame) {
      return;
    }
    frameDrag.moved = true;
    frameDrag.dx = dx;
    frameDrag.dy = dy;
    app.overlay.frameDrag = Object.assign({}, frame, {
      x: frameDrag.startX + dx,
      y: frameDrag.startY + dy
    });
    app.render();
  }

  function finishFrameDrag() {
    const drag = frameDrag;
    frameDrag = null;
    app.overlay.frameDrag = null;
    if (!drag || !drag.moved || (drag.dx === 0 && drag.dy === 0)) {
      app.render();
      return;
    }
    const result = moveFrameCommand(app.getState(), drag.id, drag.dx, drag.dy);
    if (app.commit(result)) {
      app.setSelection({ kind: 'frame', id: drag.id });
    }
    app.render();
  }

  function openFrameForm(frameId) {
    if (!frameForm) {
      return;
    }
    const frame = app.getState().frames[frameId];
    if (!frame) {
      return;
    }
    frameForm.open({
      color: frame.color || FRAME_DEFAULT_COLOR,
      label: frame.label || FRAME_DEFAULT_LABEL,
      onSave: function (values) {
        const result = updateFrameCommand(app.getState(), frameId, values);
        if (app.commit(result)) {
          app.setSelection({ kind: 'frame', id: frameId });
          app.render();
        }
      }
    });
  }

  function startMarquee(screen, mode, additive) {
    if (app.isDraftStructureLocked() && mode !== 'select') return;
    const nextMode = mode || 'select';
    const add = Boolean(additive) && nextMode === 'select';
    marquee = {
      start: { x: screen.x, y: screen.y },
      current: { x: screen.x, y: screen.y },
      moved: false,
      mode: nextMode,
      additive: add,
      baseSelection: app.getSelection()
    };
    app.overlay.marquee = null;
    if (!add && nextMode !== 'delete') {
      app.setSelection({ kind: null, id: null });
    }
    app.render();
  }

  function updateMarquee(screen) {
    if (!marquee) {
      return;
    }
    const dx = screen.x - marquee.start.x;
    const dy = screen.y - marquee.start.y;
    if (!marquee.moved && Math.hypot(dx, dy) < 3) {
      return;
    }
    marquee.moved = true;
    marquee.current = { x: screen.x, y: screen.y };
    app.overlay.marquee = {
      x1: marquee.start.x,
      y1: marquee.start.y,
      x2: screen.x,
      y2: screen.y,
      status: marquee.mode === 'delete'
        ? 'delete'
        : marquee.mode === 'copy'
          ? 'copy'
          : 'select'
    };
    app.render();
  }

  function finishMarquee(event) {
    const box = marquee;
    marquee = null;
    app.overlay.marquee = null;
    if (!box) {
      return;
    }
    if (!box.moved) {
      if (!box.additive) {
        app.setSelection({ kind: null, id: null });
      }
      app.render();
      return;
    }
    const rect = {
      x1: box.start.x,
      y1: box.start.y,
      x2: box.current.x,
      y2: box.current.y
    };
    const components = componentsInRect(app.getState(), app.getView(), rect, { definitions: app.getDefinitions() });
    const wires = wiresInRect(app.getState(), app.getView(), rect);
    const frames = framesInRect(app.getState(), app.getView(), rect);
    const total = components.length + wires.length + frames.length;
    if (box.mode === 'copy') {
      if (!box.moved || total === 0) {
        app.render();
        return;
      }
      const selection = selectionFromObjects(components, wires, frames);
      app.setSelection(selection);
      startCopy(selection);
      return;
    }
    if (box.mode === 'delete') {
      if (!box.moved || total === 0) {
        app.render();
        return;
      }
      const result = removeSelectionCommand(app.getState(), components, wires, frames);
      if (app.commit(result)) {
        app.setSelection({ kind: null, id: null });
        app.setMode('select');
      }
      app.render();
      return;
    }
    const freeEnds = freeEndsInRect(app.getState(), app.getView(), rect);
    if (box.additive) {
      app.setSelection(unionSelection(box.baseSelection, components, wires, frames, freeEnds));
    } else {
      app.setSelection(selectionFromObjects(components, wires, frames, freeEnds));
    }
    app.render();
  }

  function endpointDragDistance(drag, screen) {
    return Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y);
  }

  function startMultiEndpointDrag(targets, anchor, screen) {
    setEndpointHover(null);
    multiEndpointDrag = {
      targets: targets.map(item => ({ wireId: item.wireId, side: item.side })),
      anchor: {
        wireId: anchor.wireId,
        side: anchor.side,
        point: { x: anchor.point.x, y: anchor.point.y }
      },
      startScreen: { x: screen.x, y: screen.y },
      startWorld: screenToWorld(screen, app.getView()),
      moved: false,
      axis: null,
      delta: 0,
      signature: null
    };
    app.overlay.multiEndpointDrag = null;
  }

  function fallbackMultiStretchWires(state, targets, axis, delta) {
    const wires = [];
    for (const target of targets) {
      const wire = state.wires[target.wireId];
      const points = wire && wire.points;
      if (!points || points.length < 2) continue;
      const tip = target.side === 'A' ? points[0] : points[points.length - 1];
      wires.push({
        id: target.wireId,
        points: [
          { x: tip.x, y: tip.y },
          {
            x: tip.x + (axis === 'x' ? delta : 0),
            y: tip.y + (axis === 'y' ? delta : 0)
          }
        ],
        band: isBandWire(wire),
        laneSide: wire.laneSide || 'left',
        twists: []
      });
    }
    return wires;
  }

  function updateMultiEndpointDrag(screen) {
    if (!multiEndpointDrag) return;
    if (!multiEndpointDrag.moved && endpointDragDistance(multiEndpointDrag, screen) <= 3) return;
    multiEndpointDrag.moved = true;

    const world = screenToWorld(screen, app.getView());
    const dxWorld = world.x - multiEndpointDrag.startWorld.x;
    const dyWorld = world.y - multiEndpointDrag.startWorld.y;
    const axis = Math.abs(dxWorld) >= Math.abs(dyWorld) ? 'x' : 'y';
    const delta = snapToWireGrid(axis === 'x' ? dxWorld : dyWorld);
    const signature = axis + ':' + delta;
    if (signature === multiEndpointDrag.signature) return;
    multiEndpointDrag.signature = signature;
    multiEndpointDrag.axis = axis;
    multiEndpointDrag.delta = delta;

    if (delta === 0) {
      app.overlay.multiEndpointDrag = null;
      app.render();
      return;
    }

    const state = app.getState();
    const preview = previewStretchFreeEnds(state, multiEndpointDrag.targets, axis, delta, {
      definitions: app.getDefinitions()
    });
    if (preview && preview.ok) {
      app.overlay.multiEndpointDrag = {
        status: 'valid',
        wires: preview.wires || []
      };
    } else {
      const previewWires = preview && Array.isArray(preview.wires) && preview.wires.length > 0
        ? preview.wires
        : fallbackMultiStretchWires(state, multiEndpointDrag.targets, axis, delta);
      app.overlay.multiEndpointDrag = {
        status: 'invalid',
        wires: previewWires
      };
    }
    app.render();
  }

  // 多端点按最后预览提交，单端点在松手时重新命中目标。
  function finishMultiEndpointDrag() {
    const drag = multiEndpointDrag;
    multiEndpointDrag = null;
    app.overlay.multiEndpointDrag = null;
    if (!drag) {
      app.render();
      return;
    }
    if (!drag.moved) {
      commitSelection('wire', drag.anchor.wireId);
      return;
    }
    if (drag.delta !== 0 && drag.axis) {
      const result = stretchFreeEnds(app.getState(), drag.targets, drag.axis, drag.delta, {
        definitions: app.getDefinitions()
      });
      app.commit(result);
    }
    app.render();
  }

  function startEndpointDrag(hit, screen, sourceKind = 'free') {
    setEndpointHover(null);
    endpointDrag = {
      wireId: hit.wireId,
      side: hit.side,
      startScreen: { x: screen.x, y: screen.y },
      moved: false,
      signature: null,
      sourceKind
    };
  }

  function otherEndPoint(state, wireId, side) {
    const wire = state.wires[wireId];
    if (!wire || !wire.points || wire.points.length < 2) {
      return null;
    }
    return side === 'A' ? wire.points[wire.points.length - 1] : wire.points[0];
  }

  // 每次按当前状态解析；预览只缓存显示签名，提交不复用旧命中结果。
  function endpointDragTarget(state, drag, screen) {
    const view = app.getView();
    const world = screenToWorld(screen, view);
    const detachPin = drag.sourceKind === 'pin';
    const detachJunction = drag.sourceKind === 'junction';
    const width = wireWidth(state.wires[drag.wireId]);
    const point = snapToWireGridPoint(world, width);
    if (!detachPin) {
      const hit = detachJunction
        ? nearestFreeEnd(state, view, point, { excludeWireId: drag.wireId, width })
        : nearestJunctionEnd(state, view, point, { width });
      if (hit && hit.point.x === point.x && hit.point.y === point.y) {
        const branchHit = detachJunction ? drag : hit;
        const hostHit = detachJunction ? hit : drag;
        if (wireJunctionEnd(state, branchHit.wireId, branchHit.side, hostHit.wireId)) {
          return {
            kind: 'collapse-t', point, hover: point, pinAnchor: null,
            signature: 'collapse-t:' + hit.wireId + ':' + hit.side,
            args: [point]
          };
        }
      }
    }
    // 沿末段延长时，缩小视图下相邻网格的锚点也可能落在 10px 吸附范围内。
    const extending = drag.sourceKind === 'free' && extendsWireEnd(state.wires[drag.wireId]?.points, drag.side, point);
    const accepts = anchor => !(extending || detachJunction) || (anchor.x === point.x && anchor.y === point.y);
    const pinHit = detachJunction ? null : nearestPin(state, view, world, {
      definitions: app.getDefinitions(),
      width
    });
    const freeHit = drag.sourceKind === 'free'
      ? nearestFreeEnd(state, view, world, { excludeWireId: drag.wireId, width })
      : null;
    // 只有悬空端拖动可以直接和另一悬空端合并。
    if (freeHit && accepts(freeHit.point)) {
      return {
        kind: 'merge', point: freeHit.point, hover: freeHit.point, pinAnchor: null,
        signature: 'freeend:' + freeHit.wireId + ':' + freeHit.side,
        args: [freeHit.wireId, freeHit.side]
      };
    }
    if (pinHit && accepts(pinHit.anchor.point)) {
      const anchor = pinHit.anchor;
      const kind = pinHit.connected ? 'used' : 'pin';
      return {
        kind, point: anchor.point, hover: anchor.point, pinAnchor: anchor,
        signature: (detachPin ? 'detach' : '') + kind + ':' + anchor.componentId + ':' + anchor.pinId,
        args: detachPin
          ? [anchor.point, { kind: 'pin', componentId: anchor.componentId, pinId: anchor.pinId }]
          : [anchor]
      };
    }
    if (!detachPin) {
      // 排除正在拖动的线，避免其旧线身遮蔽目标宿主。
      const wireHit = nearestWirePoint(state, view, world, { excludeWireId: drag.wireId, width });
      const anchor = wireHit?.anchor;
      // 已连接的 T 端只吸附实际落下的网格点，邻近空白点仍可断接。
      if (anchor && accepts(anchor.point)) {
        return {
          kind: 'junction', point: anchor.point, hover: anchor.point, pinAnchor: null,
          signature: 'junction:' + anchor.wireId + ':' + anchor.point.x + ',' + anchor.point.y,
          args: [anchor]
        };
      }
    }
    return {
      kind: 'free', point, hover: null, pinAnchor: null,
      signature: (detachPin ? 'detachfree:' : 'free:') + point.x + ',' + point.y,
      args: detachPin ? [point, null] : [point]
    };
  }

  function endpointDragCommand(state, drag, target, preview) {
    let command;
    if (drag.sourceKind === 'junction') {
      if (target.kind === 'junction') {
        command = preview ? previewReconnectJunctionEnd : reconnectJunctionEnd;
      } else {
        command = preview ? previewDetachJunctionEnd : detachJunctionEnd;
      }
    } else if (drag.sourceKind === 'pin') {
      command = preview ? previewDetachPinEnd : detachPinEnd;
    } else if (target.kind === 'collapse-t') {
      command = preview ? previewMoveFreeEnd : moveFreeEnd;
    } else if (target.kind === 'merge') {
      command = preview ? previewMergeFreeEnds : mergeFreeEnds;
    } else if (target.kind === 'pin' || target.kind === 'junction') {
      command = preview ? previewAttachFreeEnd : attachFreeEnd;
    } else {
      // free→空白的预览保留橡皮筋，只在提交时执行移动命令。
      command = moveFreeEnd;
    }
    return command(state, drag.wireId, drag.side, ...target.args, {
      definitions: app.getDefinitions(),
      allowTwist: true
    });
  }

  function updateEndpointDrag(screen) {
    if (!endpointDrag) return;
    if (!endpointDrag.moved && endpointDragDistance(endpointDrag, screen) < 3) return;
    endpointDrag.moved = true;

    const state = app.getState();
    const target = endpointDragTarget(state, endpointDrag, screen);
    if (target.signature === endpointDrag.signature) return;
    endpointDrag.signature = target.signature;
    const fixed = otherEndPoint(state, endpointDrag.wireId, endpointDrag.side);
    let overlay = null;
    if (target.kind !== 'used') {
      const points = fixed ? rubberPoints(fixed, target.point) : null;
      const sourceWire = state.wires[endpointDrag.wireId];
      const bandPreview = wireWidth(sourceWire) === 4 &&
        (target.kind === 'merge' || target.kind === 'pin');
      if (endpointDrag.sourceKind === 'free' && target.kind === 'free') {
        overlay = fixed ? { points, status: 'free' } : null;
      } else {
        const preview = endpointDragCommand(state, endpointDrag, target, true);
        overlay = preview.ok
          ? {
            points: preview.points,
            status: 'valid',
            ...(bandPreview ? {
              band: true,
              laneSide: preview.laneSide || (sourceWire && sourceWire.laneSide) || 'left',
              twists: preview.twists || [],
              crossing: preview.crossing === true,
              twist: preview.twist || null
            } : {})
          }
          : (fixed || target.kind !== 'free' ? {
            points,
            status: 'invalid',
            ...(bandPreview ? { band: true } : {})
          } : null);
      }
    }
    app.overlay.endpointDrag = overlay;
    app.overlay.hoverAnchor = target.hover;
    setPinHover(target.pinAnchor, screen);
    app.render();
  }

  function finishEndpointDrag(event) {
    const drag = endpointDrag;
    endpointDrag = null;
    app.overlay.endpointDrag = null;
    app.overlay.hoverAnchor = null;
    if (!drag || !drag.moved) {
      app.render();
      return;
    }

    const state = app.getState();
    const target = endpointDragTarget(state, drag, eventScreenPoint(event, canvas));
    const wire = state.wires[drag.wireId];
    const source = drag.side === 'A' ? wire?.endA : wire?.endB;
    if (source?.kind === 'junction' && target.point.x === source.point.x && target.point.y === source.point.y) {
      app.render();
      return;
    }
    if (target.kind === 'used') {
      const returnedToSource = drag.sourceKind === 'pin' && source?.kind === 'pin' &&
        source.componentId === target.pinAnchor.componentId && source.pinId === target.pinAnchor.pinId;
      if (!returnedToSource) app.commit({ ok: false, reason: REASONS.PIN_ALREADY_CONNECTED });
    } else {
      const result = endpointDragCommand(state, drag, target, false);
      if (app.commit(result)) {
        const id = target.kind === 'merge' ? result.id : drag.wireId;
        app.setSelection({ kind: 'wire', id });
      }
    }
    app.render();
  }

  function startWireDrag(hit, screen) {
    if (app.isDraftStructureLocked()) return;
    wireDrag = {
      wireId: hit.id,
      index: hit.index,
      startScreen: { x: screen.x, y: screen.y },
      startWorld: screenToWorld(screen, app.getView()),
      moved: false,
      signature: null
    };
  }

  // 只取垂直于线段的分量，预览宿主和随线移动的支线。
  function updateWireDrag(screen) {
    if (!wireDrag) {
      return;
    }
    const dx = screen.x - wireDrag.startScreen.x;
    const dy = screen.y - wireDrag.startScreen.y;
    if (!wireDrag.moved && Math.hypot(dx, dy) < 4) {
      return;
    }
    wireDrag.moved = true;

    const world = screenToWorld(screen, app.getView());
    const offset = {
      x: snapToWireGrid(world.x - wireDrag.startWorld.x),
      y: snapToWireGrid(world.y - wireDrag.startWorld.y)
    };
    const offsetKey = offset.x + ',' + offset.y;
    if (offsetKey === wireDrag.offsetKey) {
      return;
    }
    wireDrag.offsetKey = offsetKey;
    const result = previewDragWireSegment(
      app.getState(),
      wireDrag.wireId,
      wireDrag.index,
      offset
    , { definitions: app.getDefinitions() });
    const preview = result.points && (!result.ok || result.delta !== 0)
      ? { points: result.points, branches: result.branches, status: result.ok ? 'valid' : 'invalid' }
      : null;
    const source = app.getState().wires[wireDrag.wireId];
    if (preview && wireWidth(source) === 4) {
      preview.band = true;
      preview.laneSide = source.laneSide || 'left';
      preview.twists = result.twists || [];
    }
    const signature = JSON.stringify(preview);
    if (signature === wireDrag.signature) {
      return;
    }
    wireDrag.signature = signature;

    app.overlay.wireDrag = preview;
    app.render();
  }

  function finishWireDrag(event) {
    const drag = wireDrag;
    wireDrag = null;
    app.overlay.wireDrag = null;
    if (!drag || !drag.moved) {
      app.render();
      return;
    }
    const world = screenToWorld(eventScreenPoint(event, canvas), app.getView());
    const offset = {
      x: world.x - drag.startWorld.x,
      y: world.y - drag.startWorld.y
    };
    const result = dragWireSegment(app.getState(), drag.wireId, drag.index, offset, { definitions: app.getDefinitions() });
    if (app.commit(result)) {
      app.setSelection({ kind: 'wire', id: drag.wireId });
    }
    app.render();
  }

  function startComponentDrag(componentId, screen) {
    if (app.isDraftStructureLocked()) return;
    const state = app.getState();
    const component = state.components[componentId];
    if (!component) {
      return;
    }
    const world = screenToWorld(screen, app.getView());
    const bounds = componentBounds(component, app.getDefinitions());
    componentDrag = {
      id: componentId,
      startScreen: screen,
      origin: { cx: component.cx, cy: component.cy },
      target: { cx: component.cx, cy: component.cy },
      grabOffset: { x: world.x - bounds.x, y: world.y - bounds.y },
      moved: false
    };
  }

  function updateComponentDrag(screen) {
    if (!componentDrag) {
      return;
    }
    const dx = screen.x - componentDrag.startScreen.x;
    const dy = screen.y - componentDrag.startScreen.y;
    if (!componentDrag.moved && Math.hypot(dx, dy) < 4) {
      return;
    }
    componentDrag.moved = true;
    const world = screenToWorld(screen, app.getView());
    const cx = Math.floor((world.x - componentDrag.grabOffset.x) / CELL);
    const cy = Math.floor((world.y - componentDrag.grabOffset.y) / CELL);
    if (cx !== componentDrag.target.cx || cy !== componentDrag.target.cy) {
      componentDrag.target = { cx, cy };
      const component = app.getState().components[componentDrag.id];
      app.overlay.dragGhost = {
        cx,
        cy,
        type: component.type,
        definitionId: component.definitionId,
        rotation: component.rotation || 0
      };
      app.render();
    }
  }

  function finishComponentDrag(event) {
    const drag = componentDrag;
    componentDrag = null;
    app.overlay.dragGhost = null;
    if (!drag) {
      return;
    }
    if (drag.moved) {
      const world = screenToWorld(eventScreenPoint(event, canvas), app.getView());
      const cx = Math.floor((world.x - drag.grabOffset.x) / CELL);
      const cy = Math.floor((world.y - drag.grabOffset.y) / CELL);
      if (cx !== drag.origin.cx || cy !== drag.origin.cy) {
        const result = moveComponent(app.getState(), drag.id, cx, cy, { definitions: app.getDefinitions() });
        if (app.commit(result)) {
          app.setSelection({ kind: 'component', id: drag.id });
        }
      }
    }
    app.render();
  }

  function deleteSelection() {
    if (app.isDraftStructureLocked()) return;
    const selection = app.getSelection();
    if (!selection || !selection.kind) {
      return;
    }
    const state = app.getState();
    let result;
    if (selection.kind === 'multi') {
      if (
        (!Array.isArray(selection.components) || selection.components.length === 0) &&
        (!Array.isArray(selection.wires) || selection.wires.length === 0) &&
        (!Array.isArray(selection.frames) || selection.frames.length === 0)
      ) {
        return;
      }
      result = removeSelectionCommand(
        state,
        selection.components,
        selection.wires,
        selection.frames
      );
    } else if (selection.kind === 'component' && selection.id) {
      result = removeComponentCommand(state, selection.id);
    } else if (selection.kind === 'wire' && selection.id) {
      result = deleteWire(state, selection.id);
    } else if (selection.kind === 'frame' && selection.id) {
      result = removeFrameCommand(state, selection.id);
    } else {
      return;
    }
    if (app.commit(result)) {
      app.setSelection({ kind: null, id: null });
      app.render();
    }
  }

  function handlePointerDown(event) {
    if (ctrlCopyPointerId() !== undefined) return;
    setComponentHover(null, eventScreenPoint(event, canvas));
    if (event.button === 1 || (event.button === 0 && spaceHeld)) {
      event.preventDefault();
      const screen = eventScreenPoint(event, canvas);
      const view = app.getView();
      panDrag = {
        screen,
        pan: { x: view.pan.x, y: view.pan.y },
        pointerId: event.pointerId
      };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 某些环境不支持 pointer capture，忽略即可。
      }
      return;
    }

    if (event.button !== 0) {
      return;
    }

    const screen = eventScreenPoint(event, canvas);
    if (app.getMode() !== 'select' || event.ctrlKey || event.metaKey) devices.leave();
    if (app.isDraftStructureLocked() && app.getMode() !== 'select' && app.getMode() !== 'inspect') {
      app.setMode('select');
    }

    if (app.getMode() === 'inspect') {
      const state = app.getState();
      const hit = labelHit(screen);
      const compId = hit?.target.kind === 'component'
        ? hit.target.id
        : hitComponent(state, screenToWorld(screen, app.getView()), { definitions: app.getDefinitions() });
      const component = compId ? state.components[compId] : null;
      const open = componentActions.instanceCircuit(component, compId);
      if (open) {
        open();
      } else if (component) {
        toast.show(t('只能查看自定义封装元件的内部电路'));
      }
      return;
    }

    if (app.getMode() === 'select') {
      const hit = labelHit(screen);
      if (hit) {
        app.setSelection({kind:hit.target.kind === 'component' ? 'component' : 'wire',id:hit.target.id});
        if (canEditLabels()) {
          labelDrag = {target:hit.target, text:hit.label.text, offset:{...hit.label.offset}, start:screen, pointerId:event.pointerId, draft:app.draft};
          try { canvas.setPointerCapture(event.pointerId); } catch {}
        }
        app.render();
        return;
      }
    }

    if (!app.isDraftStructureLocked() && app.getMode() === 'erase-port') {
      const portHit = app.hitPort ? app.hitPort(screen, true) : null;
      if (portHit && app.removePort) {
        app.removePort(portHit.id);
        app.render();
      } else {
        toast.show(t('请点击要移除的管脚标注'));
      }
      return;
    }

    if (!app.isDraftStructureLocked() && app.getMode() === 'annotate') {
      const world = screenToWorld(screen, app.getView());
      const pick = nearestAnnotatable(app.getState(), app.getView(), world, { definitions: app.getDefinitions() });
      if (pick && app.onAnnotatePick) {
        app.onAnnotatePick(pick);
      } else {
        toast.show(t('请点击元件管脚或悬空导线端点'));
      }
      return;
    }

    if (app.getMode() === 'copy') {
      if (copySession.phase === 'placing') {
        placeCopyAt(screen);
      } else {
        handleCopyPick(screen, event);
      }
      return;
    }

    if (app.getMode() === 'place') {
      const type = app.placeType || app.tool;
      if (!type || type === 'WIRE' || type === 'WIRE4') {
        return;
      }
      const world = screenToWorld(screen, app.getView());
      const cx = Math.floor(world.x / CELL);
      const cy = Math.floor(world.y / CELL);
      const result = placeComponent(app.getState(), type, cx, cy, Object.assign({}, {
        definitionId: app.placeDefinitionId
      }, { definitions: app.getDefinitions() }));
      if (app.commit(result)) {
        app.setSelection({ kind: 'component', id: result.id });
        // Ctrl/Cmd 按住时保持 place 模式，便于连续放置同一类型。
        if (!(event.ctrlKey || event.metaKey)) {
          app.setMode('select');
        }
        app.render();
      }
      return;
    }

    if (app.getMode() === 'frame') {
      startFrameDraw(screen);
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      return;
    }

    if (app.getMode() === 'wire') {
      handleWirePointerDown(event, screen);
      return;
    }

    if (app.getMode() === 'delete') {
      const state = app.getState();
      const view = app.getView();
      const world = screenToWorld(screen, view);
      const componentId = hitComponent(state, world, { definitions: app.getDefinitions() });
      if (componentId) {
        const result = removeComponentCommand(state, componentId);
        if (app.commit(result)) {
          app.setSelection({ kind: null, id: null });
          app.setMode('select');
          app.render();
        }
        return;
      }
      const wireHit = hitWire(state, view, screen);
      if (wireHit) {
        const result = deleteWire(state, wireHit.id);
        if (app.commit(result)) {
          app.setSelection({ kind: null, id: null });
          app.setMode('select');
          app.render();
        }
        return;
      }
      startMarquee(screen, 'delete');
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      return;
    }

    if (app.getMode() === 'cut') {
      if (app.isDraftStructureLocked()) return;
      const state = app.getState();
      const view = app.getView();
      const wireHit = hitWire(state, view, screen);
      if (wireHit) {
        const world = screenToWorld(screen, view);
        const result = cutWire(state, wireHit.id, world, {
          definitions: app.getDefinitions()
        });
        if (app.commit(result)) {
          app.setSelection({ kind: null, id: null });
          app.setMode('select');
          app.render();
        }
      }
      return;
    }

    const state = app.getState();
    const view = app.getView();
    const world = screenToWorld(screen, view);

    // Ctrl（macOS 用 Cmd）：切换对象是否加入选择；多选中的对象拖动则复用复制；
    // 空白处进入追加框选。
    if (event.ctrlKey || event.metaKey) {
      const tryBeginCtrlCopy = function (target) {
        const selection = app.getSelection();
        if (!canStartCtrlCopy(state, selection, target)) {
          return false;
        }
        beginCtrlCopyDrag(selection, target, screen, event);
        return true;
      };
      const componentId = hitComponent(state, world, { definitions: app.getDefinitions() });
      if (componentId) {
        const target = { kind: 'component', id: componentId };
        if (tryBeginCtrlCopy(target)) {
          return;
        }
        app.setSelection(toggleSelectionObject(app.getSelection(), target));
        app.render();
        return;
      }
      const wireHit = hitWire(state, view, screen);
      if (wireHit) {
        const target = { kind: 'wire', id: wireHit.id };
        if (tryBeginCtrlCopy(target)) {
          return;
        }
        app.setSelection(toggleSelectionObject(app.getSelection(), target));
        app.render();
        return;
      }
      const pinHit = nearestPin(state, view, world, { definitions: app.getDefinitions() });
      if (pinHit) {
        const target = { kind: 'component', id: pinHit.anchor.componentId };
        if (tryBeginCtrlCopy(target)) {
          return;
        }
        app.setSelection(toggleSelectionObject(app.getSelection(), target));
        app.render();
        return;
      }
      const frameId = hitFrame(state, view, screen);
      if (frameId) {
        const target = { kind: 'frame', id: frameId };
        if (tryBeginCtrlCopy(target)) {
          return;
        }
        app.setSelection(toggleSelectionObject(app.getSelection(), target));
        app.render();
        return;
      }
      startMarquee(screen, 'select', true);
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      return;
    }

    const portHit = app.hitPort ? app.hitPort(screen) : null;
    if (portHit) {
      app.setSelection({ kind: 'port', id: portHit.id });
      if (!app.isDraftStructureLocked()) {
        portDrag = {
          portId: portHit.id,
          start: { x: screen.x, y: screen.y },
          moved: false,
          pointerId: event.pointerId
        };
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 忽略。
        }
      }
      app.render();
      return;
    }

    // Toggle 中心开关是操作区：优先于引脚/导线命中，保证任意缩放下单击都能翻转。
    // BUTTON 同样是操作区：按住为 1，松开由 pointerup/cancel/blur 释放。
    const switchId = hitComponent(state, world, { definitions: app.getDefinitions() });
    const switchComponent = state.components[switchId];
    if (isDevice(switchComponent) && !app.isDraftStructureLocked() &&
        !nearestPin(state, view, world, {definitions: app.getDefinitions()})) {
      devices.press([switchId], null, event);
    } else devices.leave();
    const switchBit = hitToggle4Switch(switchComponent, world);
    if (!app.isDraftStructureLocked() && switchBit !== null) {
      if (app.commit(toggleComponentBit(state, switchId, switchBit))) app.render();
      return;
    }
    if (
      !app.isDraftStructureLocked() &&
      hitToggleSwitch(switchComponent, world, { definitions: app.getDefinitions() })
    ) {
      if (app.commit(toggleComponent(state, switchId))) {
        app.render();
        return;
      }
    }
    if (
      !app.isDraftStructureLocked() &&
      hitButtonSwitch(switchComponent, world, { definitions: app.getDefinitions() })
    ) {
      if (app.commit(setButtonPressed(state, switchId, true), { history: false })) {
        activeButton = { id: switchId, pointerId: event.pointerId };
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 某些环境不支持 pointer capture，忽略即可。
        }
        app.render();
      }
      return;
    }

    // 先选端点所属导线；T 点属于支线，即使它落在宿主线身上。
    const draggableEnd = nearestDraggableWireEnd(state, view, world);
    if (draggableEnd) {
      if (draggableEnd.sourceKind === 'free' && !app.isDraftStructureLocked()) {
        const stretchTargets = resolveStretchFreeEnds(state, app.getSelection(), draggableEnd.end);
        if (stretchTargets && stretchTargets.length >= 2) {
          startMultiEndpointDrag(stretchTargets, draggableEnd.end, screen);
          try {
            canvas.setPointerCapture(event.pointerId);
          } catch (err) {
            // 忽略。
          }
          return;
        }
      }
      commitSelection('wire', draggableEnd.end.wireId);
      if (!app.isDraftStructureLocked()) {
        startEndpointDrag(draggableEnd.end, screen, draggableEnd.sourceKind);
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 忽略。
        }
      }
      return;
    }

    const pinHit = nearestPin(state, view, world, { definitions: app.getDefinitions() });
    if (pinHit) {
      if (pinHit.connected) {
        // 已接线管脚与线身都命中时，指针更靠近引脚才进入脱开流程；
        // 贴着引脚拖动线身仍保持原有“拖线段”手感。
        const wireBody = nearestWirePoint(state, view, world);
        if (!wireBody || pinHit.dist <= wireBody.dist) {
          const pinEnd = pinWireEnd(state, pinHit.anchor.componentId, pinHit.anchor.pinId);
          commitSelection('component', pinHit.anchor.componentId);
          if (pinEnd && !app.isDraftStructureLocked()) {
            startEndpointDrag(pinEnd, screen, 'pin');
            try {
              canvas.setPointerCapture(event.pointerId);
            } catch (err) {
              // 某些环境不支持 pointer capture，忽略即可。
            }
            return;
          }
          toast.show(REASONS.PIN_ALREADY_CONNECTED);
          return;
        }
      } else {
        commitSelection('component', pinHit.anchor.componentId);
        if (!app.isDraftStructureLocked()) {
          beginArm(screen, pinHit.anchor, event.pointerId);
          try {
            canvas.setPointerCapture(event.pointerId);
          } catch (err) {
            // 某些环境不支持 pointer capture，忽略即可。
          }
        }
        return;
      }
    }

    const componentId = hitComponent(state, world, { definitions: app.getDefinitions() });
    if (componentId) {
      const selection = app.getSelection();
      if (
        !app.isDraftStructureLocked() &&
        selection &&
        selection.kind === 'multi' &&
        Array.isArray(selection.components) &&
        selection.components.indexOf(componentId) !== -1
      ) {
        startGroupDrag(selection, screen);
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 忽略。
        }
        return;
      }
      commitSelection('component', componentId);
      if (!app.isDraftStructureLocked()) {
        startComponentDrag(componentId, screen);
      }
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      return;
    }

    const wireHit = hitWire(state, app.getView(), screen);
    if (wireHit) {
      const selection = app.getSelection();
      if (
        !app.isDraftStructureLocked() &&
        selection &&
        selection.kind === 'multi' &&
        Array.isArray(selection.wires) &&
        selection.wires.indexOf(wireHit.id) !== -1
      ) {
        startGroupDrag(selection, screen);
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 忽略。
        }
        return;
      }
      commitSelection('wire', wireHit.id);
      if (!app.isDraftStructureLocked()) {
        startWireDrag(wireHit, screen);
      }
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      return;
    }

    const frameId = hitFrame(state, app.getView(), screen);
    if (frameId) {
      const selection = app.getSelection();
      if (
        !app.isDraftStructureLocked() &&
        selection &&
        selection.kind === 'multi' &&
        Array.isArray(selection.frames) &&
        selection.frames.indexOf(frameId) !== -1
      ) {
        startGroupDrag(selection, screen);
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (err) {
          // 忽略。
        }
        return;
      }
      app.setSelection({ kind: 'frame', id: frameId });
      if (!app.isDraftStructureLocked()) {
        startFrameDrag(frameId, screen);
      }
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // 忽略。
      }
      app.render();
      return;
    }

    startMarquee(screen, 'select', event.ctrlKey || event.metaKey);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      // 忽略。
    }
  }

  function handlePointerMove(event) {
    if (labelDrag) {
      if (event.pointerId !== labelDrag.pointerId) return;
      const p = eventScreenPoint(event, canvas), scale = app.getView().scale;
      const { target, offset, start } = labelDrag;
      const snapped = snapLabelOffset(app.getState(), target, app.getDefinitions(), {
        x: offset.x + (p.x - start.x) / scale,
        y: offset.y + (p.y - start.y) / scale
      });
      app.overlay.labelDrag = snapped && (snapped.x !== offset.x || snapped.y !== offset.y)
        ? { target, offset: snapped } : null;
      app.render(); return;
    }

    const copyPointerId = ctrlCopyPointerId();
    if (copyPointerId !== undefined && event.pointerId !== copyPointerId) return;
    const screen = eventScreenPoint(event, canvas);
    if (copySession.phase === 'pending') {
      if (startCopyDragIfMoved(screen) && copySession.phase === 'placing') {
        requestCopyPreview(screen);
      }
      return;
    }
    const idle = !panDrag && copySession.phase !== 'placing' && !armed && !componentDrag &&
      !wireDrag && !endpointDrag && !multiEndpointDrag && !freeDraw && !marquee &&
      !frameDraw && !frameDrag && !groupDrag && !portDrag;
    let idleState = null;
    let idleView = null;
    let idleWorld = null;
    let idleDefinitions = null;
    let idleConnectedPins = null;
    let idlePinHit = null;
    if (idle) {
      idleState = app.getState();
      idleView = app.getView();
      idleWorld = screenToWorld(screen, idleView);
      idleDefinitions = app.getDefinitions();
      idleConnectedPins = getConnectedPins(idleState);
      let hoveredEndpoint = null;
      if (app.getMode() === 'select' && !app.isDraftStructureLocked()) {
        const draggableEnd = nearestDraggableWireEnd(idleState, idleView, idleWorld);
        if (draggableEnd) {
          const isBand = isBandWire(idleState.wires[draggableEnd.end.wireId]);
          const isSelectedFree = draggableEnd.sourceKind === 'free' &&
            selectedFreeEnds(idleState, app.getSelection()).some(item =>
              item.wireId === draggableEnd.end.wireId && item.side === draggableEnd.end.side
            );
          if (isBand || isSelectedFree) {
            hoveredEndpoint = draggableEnd.end;
          }
        }
      }
      setEndpointHover(hoveredEndpoint);
      if (hoveredEndpoint) {
        setPinHover(null, screen);
        setComponentHover(null, screen);
      } else {
        const hoverWidth = app.getMode() === 'wire' ? activeWireWidth() : undefined;
        idlePinHit = nearestPin(idleState, idleView, idleWorld, {
          definitions: idleDefinitions,
          connectedPins: idleConnectedPins,
          width: hoverWidth
        });
        if (idlePinHit) {
          setComponentHover(null, screen);
          setPinHover(idlePinHit.anchor, screen);
        } else {
          setPinHover(null, screen);
          setComponentHover(hitComponent(idleState, idleWorld, { definitions: idleDefinitions }), screen);
        }
      }
      const hoveredPort = app.hitPort ? app.hitPort(screen, true) : null;
      setPortHover(hoveredPort ? hoveredPort.id : null);
    } else if (!armed) {
      if (!freeDraw) {
        setPinHover(null, screen);
      }
      setPortHover(null);
      setComponentHover(null, screen);
      setEndpointHover(null);
    }

    if (portDrag) {
      if (event.pointerId !== portDrag.pointerId) return;
      const dx = screen.x - portDrag.start.x;
      const dy = screen.y - portDrag.start.y;
      if (!portDrag.moved && Math.hypot(dx, dy) >= 4) {
        portDrag.moved = true;
      }
      if (portDrag.moved) {
        const target = app.previewPortTarget
          ? app.previewPortTarget(event.clientX, event.clientY, portDrag.portId)
          : null;
        app.setPortDrag(portDrag.portId, target);
      }
      return;
    }

    if (panDrag) {
      const view = app.getView();
      app.setView({
        scale: view.scale,
        pan: {
          x: panDrag.pan.x + (screen.x - panDrag.screen.x),
          y: panDrag.pan.y + (screen.y - panDrag.screen.y)
        }
      });
      if (app.requestViewRender) app.requestViewRender();
      else if (app.requestRender) app.requestRender();
      else app.render();
      return;
    }

    if (copySession.phase === 'placing') {
      requestCopyPreview(screen);
      return;
    }

    if (armed) {
      requestRubber(screen);
      return;
    }

    if (componentDrag) {
      updateComponentDrag(screen);
      return;
    }

    if (wireDrag) {
      updateWireDrag(screen);
      return;
    }

    if (endpointDrag) {
      updateEndpointDrag(screen);
      return;
    }

    if (multiEndpointDrag) {
      updateMultiEndpointDrag(screen);
      return;
    }

    if (freeDraw) {
      updateFreeDraw(screen);
      return;
    }

    if (marquee) {
      updateMarquee(screen);
      return;
    }

    if (frameDraw) {
      updateFrameDraw(screen);
      return;
    }

    if (frameDrag) {
      updateFrameDrag(screen);
      return;
    }

    if (groupDrag) {
      updateGroupDrag(screen);
      return;
    }

    if (app.getMode() === 'wire') {
      const state = idleState || app.getState();
      const view = idleView || app.getView();
      const world = idleWorld || screenToWorld(screen, view);
      const width = activeWireWidth();
      let anchor = null;
      if (idle) {
        if (idlePinHit && !idlePinHit.connected) {
          anchor = idlePinHit.anchor;
        } else if (!idlePinHit) {
          const wireHit = nearestWirePoint(state, view, world, { width });
          anchor = wireHit ? wireHit.anchor : null;
        } else {
          anchor = resolveAnchor(state, view, world, {
            definitions: idleDefinitions,
            connectedPins: idleConnectedPins,
            width
          });
        }
      } else {
        anchor = resolveAnchor(state, view, world, {
          definitions: app.getDefinitions(),
          connectedPins: getConnectedPins(state),
          width
        });
      }
      setHover(anchor ? anchor.point : null);
    }
  }

  function releaseCapture(event) {
    try {
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    } catch (err) {
      // 忽略。
    }
  }

  function cancelPortDrag(pointerId) {
    if (!portDrag || (pointerId !== undefined && portDrag.pointerId !== pointerId)) return;
    const drag = portDrag;
    portDrag = null;
    app.setPortDrag(null);
    releaseCapture(drag);
  }

  function handlePointerUp(event) {
    if (labelDrag) {
      if (event.pointerId !== labelDrag.pointerId) return;
      const drag = labelDrag, preview = app.overlay.labelDrag;
      cancelLabelDrag();
      if (preview && app.draft === drag.draft && JSON.stringify(objectLabel(app.getState(),drag.target)) === JSON.stringify({text:drag.text,offset:drag.offset}) && canEditLabels()) app.commit(setObjectLabelCommand(app.getState(),drag.target,drag.text,preview.offset));
      releaseCapture(event); app.render(); return;
    }

    if (activeButton) {
      releaseActiveButton();
      releaseCapture(event);
      return;
    }
    const copyPointerId = ctrlCopyPointerId();
    if (copyPointerId !== undefined) {
      if (event.pointerId !== copyPointerId) return;
      finishCtrlCopyDrag(eventScreenPoint(event, canvas));
      releaseCapture(event);
      return;
    }
    if (portDrag) {
      if (event.pointerId !== portDrag.pointerId) return;
      const drag = portDrag;
      portDrag = null;
      if (drag.moved) {
        app.dropPortAt(event.clientX, event.clientY, drag.portId);
      } else {
        app.setPortDrag(null);
      }
      releaseCapture(event);
      app.render();
      return;
    }
    if (panDrag) {
      panDrag = null;
      releaseCapture(event);
      return;
    }
    if (armed) {
      finishArmedPointer(event);
      releaseCapture(event);
      return;
    }
    if (componentDrag) {
      finishComponentDrag(event);
      releaseCapture(event);
      return;
    }
    if (wireDrag) {
      finishWireDrag(event);
      releaseCapture(event);
      return;
    }
    if (endpointDrag) {
      finishEndpointDrag(event);
      releaseCapture(event);
      return;
    }
    if (multiEndpointDrag) {
      finishMultiEndpointDrag();
      releaseCapture(event);
      return;
    }
    if (freeDraw) {
      finishFreeDraw(event);
      releaseCapture(event);
      return;
    }
    if (marquee) {
      finishMarquee(event);
      releaseCapture(event);
      return;
    }
    if (frameDraw) {
      finishFrameDraw(event);
      releaseCapture(event);
      return;
    }
    if (frameDrag) {
      finishFrameDrag();
      releaseCapture(event);
      return;
    }
    if (groupDrag) {
      finishGroupDrag(event);
      releaseCapture(event);
    }
  }

  function handlePointerCancel(event) {
    cancelLabelDrag();
    releaseActiveButton();
    cancelCtrlCopyDrag(event.pointerId);
    cancelPortDrag(event.pointerId);
    if (armed) {
      disarm();
    }
    if (componentDrag) {
      componentDrag = null;
      app.overlay.dragGhost = null;
    }
    if (wireDrag) {
      wireDrag = null;
      app.overlay.wireDrag = null;
    }
    if (endpointDrag) {
      endpointDrag = null;
      app.overlay.endpointDrag = null;
    }
    if (multiEndpointDrag) {
      multiEndpointDrag = null;
      app.overlay.multiEndpointDrag = null;
    }
    if (freeDraw) {
      freeDraw = null;
      app.overlay.rubber = null;
      app.overlay.wireStart = null;
      setHover(null);
      setPinHover(null);
    }
    if (marquee) {
      marquee = null;
      app.overlay.marquee = null;
    }
    if (groupDrag) {
      groupDrag = null;
      app.overlay.groupDrag = null;
    }
    if (frameDraw) {
      frameDraw = null;
      app.overlay.frameDraw = null;
    }
    if (frameDrag) {
      frameDrag = null;
      app.overlay.frameDrag = null;
    }
    if (panDrag) {
      panDrag = null;
    }
    releaseCapture(event);
    app.render();
  }

  function handleWheel(event) {
    event.preventDefault();
    const screen = eventScreenPoint(event, canvas);
    const factor = Math.exp(-event.deltaY * 0.0015);
    hoverPinKey = '';
    hoverPortKey = '';
    setComponentHover(null, screen);
    app.setView(zoomAt(app.getView(), screen, factor));
    if (app.requestViewRender) app.requestViewRender();
    else if (app.requestRender) app.requestRender();
    else app.render();
  }

  function handleDoubleClick(event) {
    if (app.getMode() === 'inspect') {
      return;
    }
    const screen = eventScreenPoint(event, canvas);
    const label = app.getMode() === 'select' && labelHit(screen);
    if (label) { event.preventDefault(); void editObjectLabel(label.target); return; }

    const portLabelHit = app.hitPortLabel ? app.hitPortLabel(screen) : null;
    if (portLabelHit) {
      event.preventDefault();
      void app.editPortLabel(portLabelHit.id);
      return;
    }
    const state = app.getState();
    const world = screenToWorld(screen, app.getView());
    const componentId = hitComponent(state, world, { definitions: app.getDefinitions() });
    if (!componentId) {
      return;
    }
    if (isDevice(state.components[componentId]) && !app.isDraftStructureLocked()) {
      app.openDevice([componentId]);
      return;
    }
    componentActions.doubleClick(state, componentId, (selection, redraw) => {
      event.preventDefault();
      if (selection) app.setSelection(selection);
      if (redraw) app.render();
    });
  }

  function rotateSelection(selection, steps) {
    if (app.isDraftStructureLocked()) return;
    if (!selection) {
      return;
    }
    if (selection.kind === 'component') {
      app.commit(rotateComponent(app.getState(), selection.id, steps, { definitions: app.getDefinitions() }));
    } else if (selection.kind === 'multi') {
      app.commit(rotateSelectionCommand(app.getState(), selection.components, steps, { definitions: app.getDefinitions() }));
    }
    app.render();
  }

  function autoRouteSelection(selection) {
    if (app.isDraftStructureLocked()) return;
    const wires = selectionObjects(selection).wires;
    if (wires.length === 0) return;
    app.commit(autoRouteWires(app.getState(), wires, { definitions: app.getDefinitions() }));
    app.render();
  }

  function selectionContains(selection, target) {
    if (!selection || !target) {
      return false;
    }
    if (target.kind === 'component') {
      return (
        (selection.kind === 'component' && selection.id === target.id) ||
        (selection.kind === 'multi' &&
          Array.isArray(selection.components) &&
          selection.components.indexOf(target.id) !== -1)
      );
    }
    if (target.kind === 'frame') {
      return (
        (selection.kind === 'frame' && selection.id === target.id) ||
        (selection.kind === 'multi' &&
          Array.isArray(selection.frames) &&
          selection.frames.indexOf(target.id) !== -1)
      );
    }
    return (
      (selection.kind === 'wire' && selection.id === target.id) ||
      (selection.kind === 'multi' &&
        Array.isArray(selection.wires) &&
        selection.wires.indexOf(target.id) !== -1)
    );
  }

  function handleContextMenu(event) {
    event.preventDefault();
    // 右键打开菜单时放弃尚未开始的 Ctrl/Cmd+拖动复制。
    cancelPendingCopy();
    if (copySession.phase === 'placing' || copySession.phase === 'picking') {
      cancelCopy();
      menu.close();
      return;
    }
    const state = app.getState();
    const screen = eventScreenPoint(event, canvas);
    const world = screenToWorld(screen, app.getView());
    const annotation = labelHit(screen);
    const freeEnd = nearestFreeEnd(state, app.getView(), world);
    const labelTarget = annotation?.target || (freeEnd ? {kind:'endpoint',id:freeEnd.wireId,side:freeEnd.side} : null);
    const componentId = labelTarget
      ? (labelTarget.kind === 'component' ? labelTarget.id : null)
      : hitComponent(state, world, { definitions: app.getDefinitions() });
    const wireHit = componentId ? null : labelTarget
      ? {id:labelTarget.id} : hitWire(state, app.getView(), screen);
    const frameId = componentId || wireHit ? null : hitFrame(state, app.getView(), screen, true);
    if (!componentId && !wireHit && !frameId) {
      menu.close();
      if (app.getMode() !== 'select') {
        disarm();
        app.setMode('select');
        app.render();
      }
      return;
    }

    if (app.getMode() !== 'select') {
      disarm();
      app.setMode('select');
    }

    const target = componentId
      ? { kind: 'component', id: componentId }
      : wireHit
        ? { kind: 'wire', id: wireHit.id }
        : { kind: 'frame', id: frameId };
    const current = app.getSelection();
    if (!selectionContains(current, target)) {
      app.setSelection(target);
    }
    app.render();

    const selection = app.getSelection();
    if (selection && selection.kind === 'port') {
      menu.close();
      return;
    }
    const items = [];
    const customDefinitionId = selectionCustomDefinitionId(state, selection);
    if (customDefinitionId) {
      const component = state.components[selection.id];
      const details = componentActions.details(state, selection.id, customDefinitionId);
      const panel = componentActions.operationPanel(component, selection.id);
      const circuit = componentActions.instanceCircuit(component, selection.id);
      if (panel) items.push({ label: t('操作面板'), onSelect: panel });
      if (circuit) items.push({ label: t('内部电路'), onSelect: circuit });
      items.push({ label: t('详细'), onSelect: details });
    }
    const selectedDevice = selection && selection.kind === 'component'
      ? state.components[selection.id]
      : null;
    if (isDevice(selectedDevice) && !app.isDraftStructureLocked()) {
      items.push({label:t('放大操作…'),onSelect:()=>app.openDevice([selectedDevice.id])});
      if (selectedDevice.type==='GAMEPAD8') {
        items.push({label:t('按键映射…'),onSelect:()=>app.editMapping([selectedDevice.id])});
        items.push({label:t('恢复默认映射'),onSelect:()=>app.mapDevice([selectedDevice.id],DEFAULT_MAPPING)});
      }
    }
    if (isDisplayType(selectedDevice?.type) && app.openDisplayWindow) {
      items.push({ label: t('查看显示器…'), onSelect: () => app.openDisplayWindow(selectedDevice.id) });
    }
    if (selectedDevice && selectedDevice.type === 'ROM' && app.openRomWindow) {
      const editable = !app.isDraftStructureLocked() && (!app.canEdit || app.canEdit());
      items.push({
        label: editable ? t('编辑 ROM…') : t('查看 ROM…'),
        onSelect: () => app.openRomWindow(selectedDevice.id)
      });
    }
    if (selectedDevice && selectedDevice.type === 'TONE_GENERATOR' && app.openToneWindow) {
      items.push({
        label: t('声音设置…'),
        onSelect: () => app.openToneWindow(selectedDevice.id)
      });
    }
    if (selectedDevice && selectedDevice.type === 'BUZZER' && app.openBuzzerWindow) {
      items.push({
        label: t('蜂鸣器设置…'),
        onSelect: () => app.openBuzzerWindow(selectedDevice.id)
      });
    }
    let helpType = selectedDevice?.type;
    if (selection?.kind === 'wire') helpType = isBandWire(state.wires[selection.id]) ? 'WIRE4' : 'WIRE';
    if (selection?.kind === 'frame') helpType = 'FRAME';
    const help = componentHelpItem(app, helpType, customDefinitionId);
    if (help) items.push(help);
    const instanceIdTarget = componentId || (selection?.kind === 'wire' ? selection.id : null);
    if (instanceIdTarget && app.visibleInstanceIds) {
      const ids = app.visibleInstanceIds;
      const visible = ids.has(instanceIdTarget);
      items.push({
        label: visible ? t('隐藏实例 ID') : t('显示实例 ID'),
        onSelect() {
          if (visible) ids.delete(instanceIdTarget);
          else ids.add(instanceIdTarget);
          app.render();
        }
      });
    }
    if (wireHit && app.setNetColor && (!app.canEdit || app.canEdit())) {
      const wireId = wireHit.id;
      const currentColor = netColorOfWire(state, wireId);
      items.push({ label: t('Net 颜色'), onSelect: function () {
        menu.openAt(event.clientX, event.clientY, NET_COLORS.map(function (entry) {
          return { label: localizedNetColorLabel(entry.color, entry.label), color: entry.color, checked: currentColor === entry.color,
            onSelect: function () { app.setNetColor(wireId, entry.color); } };
        }).concat([{ label: t('清除该 net 染色'), onSelect: function () { app.setNetColor(wireId, null); } }]));
      } });
    }
    if (app.isDraftStructureLocked()) {
      if (items.length > 0) {
        menu.openAt(event.clientX, event.clientY, items);
      } else {
        menu.close();
      }
      return;
    }
    const editableLabelTarget = labelTarget || (selection?.kind === 'component' || selection?.kind === 'wire' ? target : null);
    if (editableLabelTarget && canEditLabels()) {
      const target = editableLabelTarget;
      const existing = objectLabel(state,target);
      items.push({label:existing ? t('编辑 label') : t('添加 label'),onSelect:()=>void editObjectLabel(target)});
      if (existing) items.push({label:t('删除 label'),onSelect:()=>{app.commit(setObjectLabelCommand(app.getState(),target,''));app.render();}});
    }
    if (selection && selection.kind === 'frame') {
      if (canCopySelection(state, selection)) {
        items.push({
          label: t('复制'),
          onSelect: function () {
            startCopy(selection);
          }
        });
      }
      if (frameForm) {
        items.push({
          label: t('编辑'),
          onSelect: function () {
            openFrameForm(selection.id);
          }
        });
      }
    } else {
      const single = selection && selection.kind === 'component'
        ? state.components[selection.id]
        : null;
      if (single?.type === 'CLOCK' && app.openClockWindow && (!app.canEdit || app.canEdit())) {
        items.push({ label: t('自动/手动'), onSelect: () => app.openClockWindow(single.id) });
      }
      if (single && single.type === 'CLOCK' && app.editClockPeriod) {
        items.push({
          label: t('设置周期…'),
          onSelect: function () {
            void app.editClockPeriod(single.id);
          }
        });
      }
      if (single?.type === 'CLOCK' && app.setClockDisplayMode && (!app.canEdit || app.canEdit())) {
        const displayMode = single.displayMode === 'frequency' ? 'frequency' : 'count';
        items.push({
          label: t('显示内容'),
          children: [
            {
              label: t('周期计数'),
              checked: displayMode === 'count',
              onSelect: () => app.setClockDisplayMode(single.id, 'count')
            },
            {
              label: t('实际频率'),
              checked: displayMode === 'frequency',
              onSelect: () => app.setClockDisplayMode(single.id, 'frequency')
            }
          ]
        });
      }
      if (canCopySelection(state, selection)) {
        items.push({
          label: t('复制'),
          onSelect: function () {
            startCopy(selection);
          }
        });
      }
      if (canRotateSelection(state, selection)) {
        items.push({
          label: t('左旋 90°'),
          data: { rotate: 'left' },
          keepOpen: true,
          onSelect: function () {
            rotateSelection(selection, 3);
          }
        });
        items.push({
          label: t('右旋 90°'),
          data: { rotate: 'right' },
          keepOpen: true,
          onSelect: function () {
            rotateSelection(selection, 1);
          }
        });
      }
    }
    if (canAutoRouteSelection(state, selection)) {
      items.push({
        label: t('自动布线'),
        onSelect: function () {
          autoRouteSelection(selection);
        }
      });
    }
    items.push({
      label: t('删除'),
      onSelect: function () {
        deleteSelection();
      }
    });
    menu.openAt(event.clientX, event.clientY, items);
  }

  function handleKeyDown(event) {
    if (devices.key(event)) return;
    const target = event.target;
    const isEditable =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);
    if (isEditable) {
      return;
    }
    if (frameForm && frameForm.isOpen()) {
      return;
    }

    if (event.code === 'Space') {
      if (target?.closest?.('#encap-inputs button[data-port-id]')) return;
      spaceHeld = true;
      event.preventDefault();
      return;
    }

    if (event.defaultPrevented || event.isComposing || options.dialog?.isOpen?.() || options.searchBar?.isOpen?.()) return;
    const tool = lookupShortcut(event, options.getShortcuts?.());
    if (tool) {
      if (tool === 'COPY' && (app.isDraftStructureLocked() || window.getSelection()?.toString())) return;
      event.preventDefault();
      if (tool === 'UNDO' || tool === 'REDO') {
        app.moveHistory?.(tool === 'UNDO' ? 'undo' : 'redo');
      } else if (!event.repeat) {
        if (tool === 'COPY') {
          if (app.getMode() !== 'copy') toggleCopyTool();
        } else {
          options.activateTool?.(tool);
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      cancelInputGestures();
      if (app.overlay && app.overlay.saveErrorHighlight) {
        app.overlay.saveErrorHighlight = null;
      }
      app.setMode('select');
      app.render();
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (!app.isDraftStructureLocked()) {
        deleteSelection();
      }
    }
  }

  function handleKeyUp(event) {
    devices.keyup(event);
    if (event.code === 'Space') {
      spaceHeld = false;
    }
  }

  function handleBlur() {
    cancelLabelDrag();
    releaseActiveButton();
    spaceHeld = false;
    cancelCtrlCopyDrag();
    if (multiEndpointDrag) {
      multiEndpointDrag = null;
      app.overlay.multiEndpointDrag = null;
      app.render();
    }
  }

  function handlePointerLeave() {
    // pointer capture 不可用且指针移出画布时，pointerup 可能收不到；在此兜底释放。
    releaseActiveButton();
    hoverPinKey = '';
    hoverPortKey = '';
    hoverComponentKey = '';
    setEndpointHover(null);
    if (app.setHoverPin) {
      app.setHoverPin(null);
    }
    if (app.setHoverPort) {
      app.setHoverPort(null);
    }
    if (app.setHoverComponent) {
      app.setHoverComponent(null);
    }
  }

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('pointercancel', handlePointerCancel);
  canvas.addEventListener('lostpointercapture', function (event) {
    cancelCtrlCopyDrag(event.pointerId);
    cancelPortDrag(event.pointerId);
    if (labelDrag?.pointerId === event.pointerId) { cancelLabelDrag(); app.render(); }
  });
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
  canvas.addEventListener('dblclick', handleDoubleClick);
  canvas.addEventListener('contextmenu', handleContextMenu);
  canvas.addEventListener('mousedown', function (event) {
    if (event.button === 1) {
      event.preventDefault();
    }
  });
  canvas.addEventListener('auxclick', function (event) {
    if (event.button === 1) {
      event.preventDefault();
    }
  });
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', handleBlur);
  // 历史恢复可带回按住状态，此时释放可能发生在工具栏而非画布。
  window.addEventListener('pointerup', function () {
    if (restoredButtons.size) releaseActiveButton();
  });
  window.addEventListener('pointercancel', function () {
    if (restoredButtons.size) releaseActiveButton();
  });

  return {
    cancel: cancelInputGestures,
    cancelPortDrag,
    cancelCopyForModeChange,
    trackRestoredButtons: function () {
      restoredButtons = new Set(Object.values(app.getState().components || {})
        .filter(component => component.type === 'BUTTON' && component.on)
        .map(component => component.id));
    },
    cancelWire: function () {
      disarm();
      freeDraw = null;
      marquee = null;
      resetCopySession();
      hoverEndpointKey = '';
      app.overlay.hoverEndpoint = null;
      app.overlay.rubber = null;
      app.overlay.wireStart = null;
      app.overlay.marquee = null;
    },
    captureCopySnapshot: captureCopySnapshot,
    deleteSelection: deleteSelection,
    startCopySnapshot: startCopyWithSnapshot,
    toggleCopyTool: toggleCopyTool
  };
}
