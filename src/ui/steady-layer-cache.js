// 稳态静态底图离屏缓存与动态输出元件脏矩形调度（纯 L3 呈现层）。
// 按 Canvas 实例用 WeakMap 隔离，同时服务主画布（1×）与实例内部电路观察窗（1×/2× DPR）。
import { componentBounds } from '../core/geometry.js';
import { romByteAt } from '../core/rom.js';
import { decodeToneState } from '../core/tone.js';
import { decodeBuzzerState } from '../core/buzzer.js';
import { formatActualClockHz } from './clock-frequency.js';
import { active as activeDevice, isDevice } from './device-layout.js';
import { isLedDisplayType, readDisplayState } from './seven-segment-layout.js';
import { currentTheme } from './theme.js';

const canvasCaches = new WeakMap();

export function isDynamicOutputComponent(component) {
  if (!component || typeof component !== 'object') return false;
  switch (component.type) {
    case 'CLOCK':
    case 'ROM':
    case 'TONE_GENERATOR':
    case 'BUZZER':
    case 'LAMP':
    case 'LAMP4':
      return true;
    default:
      return isLedDisplayType(component.type) || isDevice(component);
  }
}

export function computeDynamicVisualSnapshot(component, evaluation, options = {}) {
  if (!component) return null;
  const type = component.type;
  if (type === 'CLOCK') {
    const onPart = Boolean(component.on) ? '1' : '0';
    const text = component.displayMode === 'frequency'
      ? formatActualClockHz(options.clockActualHz?.(component.id) ?? 0)
      : String(options.clockPulseCount?.(component.id) ?? 0);
    return onPart + '|' + text;
  }
  if (type === 'ROM') {
    const scale = Number.isFinite(options.scale)
      ? options.scale
      : (options.view && Number.isFinite(options.view.scale) ? options.view.scale : 1);
    let rectWidth = options.rect && Number.isFinite(options.rect.width)
      ? options.rect.width
      : (Number.isFinite(options.rectWidth) ? options.rectWidth : NaN);
    if (!Number.isFinite(rectWidth)) {
      const bounds = componentBounds(component, options.definitions);
      rectWidth = bounds ? bounds.w * scale : 0;
    }
    if (!(evaluation && evaluation.pinValue && rectWidth >= 26 && scale >= 0.65)) {
      return '-1';
    }
    let addr = 0;
    for (let i = 0; i < 8; i += 1) {
      if (evaluation.pinValue[component.id + ':a' + i] === 1) addr |= (1 << i);
    }
    const byte = typeof component.data === 'string' && component.data.length === 512
      ? romByteAt(component.data, addr)
      : 0;
    return (addr << 8) | byte;
  }
  if (type === 'TONE_GENERATOR') {
    const d = decodeToneState(component, evaluation && evaluation.pinValue, component.id);
    return ((d.enabled && d.gain > 0) ? 2 : 0) | (d.muted ? 1 : 0);
  }
  if (type === 'BUZZER') {
    const d = decodeBuzzerState(component, evaluation && evaluation.pinValue, component.id);
    const active = d.sounding && !Boolean(options.paused);
    if (active && !d.muted && Number.isFinite(options.animTime)) {
      return 'A:' + options.animTime;
    }
    return (active ? 2 : 0) | (d.muted ? 1 : 0);
  }
  if (type === 'LAMP') {
    return Boolean(evaluation && evaluation.lampOn && evaluation.lampOn[component.id]) ? 1 : 0;
  }
  if (type === 'LAMP4') {
    const pv = evaluation && evaluation.pinValue;
    let mask = 0;
    if (pv) {
      if (pv[component.id + ':in0'] === 1) mask |= 1;
      if (pv[component.id + ':in1'] === 1) mask |= 2;
      if (pv[component.id + ':in2'] === 1) mask |= 4;
      if (pv[component.id + ':in3'] === 1) mask |= 8;
    }
    return mask;
  }
  if (isLedDisplayType(type)) {
    const { segments } = readDisplayState(component, evaluation);
    return (segments.a ? 1 : 0)
      | (segments.b ? 2 : 0)
      | (segments.c ? 4 : 0)
      | (segments.d ? 8 : 0)
      | (segments.e ? 16 : 0)
      | (segments.f ? 32 : 0)
      | (segments.g ? 64 : 0)
      | (segments.dp ? 128 : 0);
  }
  if (isDevice(component)) {
    const st = evaluation && evaluation.devices && evaluation.devices[component.id];
    const lit = Boolean(st && (st.mask || (st.queue && st.queue.length)));
    const focused = activeDevice.component === component;
    return (lit ? 2 : 0) | (focused ? 1 : 0);
  }
  return null;
}

export function computeComponentDirtyRect(component, view, definitions, width, height) {
  if (!component || !view || !Number.isFinite(view.scale) || !(width > 0) || !(height > 0)) {
    return null;
  }
  const bounds = componentBounds(component, definitions);
  if (!bounds) return null;
  const scale = view.scale;
  const pan = view.pan || { x: 0, y: 0 };
  const rx = bounds.x * scale + pan.x;
  const ry = bounds.y * scale + pan.y;
  const rw = bounds.w * scale;
  const rh = bounds.h * scale;

  const pinPad = Math.max(6, Math.ceil(3.5 * scale + 3));
  let pad = pinPad;
  if (component.type === 'LAMP') {
    pad = Math.max(pinPad, Math.ceil(Math.min(rw, rh) * 0.75 + 6));
  } else if (isLedDisplayType(component.type)) {
    pad = Math.max(pinPad, 24);
  }

  const x0 = Math.max(0, Math.floor(rx - pad));
  const y0 = Math.max(0, Math.floor(ry - pad));
  const x1 = Math.min(width, Math.ceil(rx + rw + pad));
  const y1 = Math.min(height, Math.ceil(ry + rh + pad));
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return null;
  return { x: x0, y: y0, w, h };
}

export function readCanvasDpr(ctx, width, height) {
  if (ctx && typeof ctx.getTransform === 'function') {
    const t = ctx.getTransform();
    if (!t || t.b !== 0 || t.c !== 0 || t.e !== 0 || t.f !== 0 || !(t.a > 0) || !(t.d > 0)) {
      return null;
    }
    return { dprX: t.a, dprY: t.d };
  }
  if (!ctx || !ctx.canvas || !(width > 0) || !(height > 0)) return null;
  const dprX = ctx.canvas.width / width;
  const dprY = ctx.canvas.height / height;
  if (!(dprX > 0) || !(dprY > 0)) return null;
  return { dprX, dprY };
}

export function canUseSteadyLayerCache(ctx, width, height, overlay, evaluation) {
  const ov = overlay || {};
  if (ov.disableSteadyLayerCache) return false;
  if (
    !ctx ||
    !ctx.canvas ||
    !ctx.canvas.ownerDocument ||
    typeof ctx.canvas.ownerDocument.createElement !== 'function' ||
    typeof ctx.drawImage !== 'function'
  ) {
    return false;
  }
  if (!(width > 0) || !(height > 0) || !(ctx.canvas.width > 0) || !(ctx.canvas.height > 0)) {
    return false;
  }
  if (!readCanvasDpr(ctx, width, height)) {
    return false;
  }
  if ((ov.signalDisplayLevel ?? 0) !== 0) return false;
  if (evaluation && evaluation.status === 'oscillating') return false;
  if (ov.selection && ov.selection.kind && ov.selection.kind !== 'none') return false;
  if (
    ov.hoverPin ||
    ov.hoverAnchor ||
    ov.hoverEndpoint ||
    ov.hoverPortId ||
    ov.selectedPortId ||
    ov.dragGhost ||
    ov.wireStart ||
    ov.rubber ||
    ov.wireDrag ||
    ov.endpointDrag ||
    ov.multiEndpointDrag ||
    ov.groupDrag ||
    ov.copyGhost ||
    ov.preview ||
    ov.marquee ||
    ov.frameDraw ||
    ov.frameDrag ||
    ov.labelDrag ||
    ov.placementConflict ||
    ov.saveErrorHighlight ||
    ov.searchFlash
  ) {
    return false;
  }
  return true;
}

function snapshotPortAnnotations(annotations) {
  if (!annotations || annotations.length === 0) return null;
  const out = new Array(annotations.length);
  for (let i = 0; i < annotations.length; i += 1) {
    const a = annotations[i];
    if (!a) {
      out[i] = null;
      continue;
    }
    out[i] = {
      id: a.id,
      direction: a.direction,
      name: a.name,
      componentId: a.componentId,
      pinId: a.pinId,
      wireId: a.wireId,
      px: a.point ? a.point.x : undefined,
      py: a.point ? a.point.y : undefined,
      side: a.side,
      cx: a.center ? a.center.x : undefined,
      cy: a.center ? a.center.y : undefined,
      pinLabel: a.pinLabel
    };
  }
  return out;
}

function portAnnotationsEqual(prevSnap, nextRaw) {
  const prevLen = prevSnap ? prevSnap.length : 0;
  const nextLen = nextRaw ? nextRaw.length : 0;
  if (prevLen !== nextLen) return false;
  for (let i = 0; i < nextLen; i += 1) {
    const a = prevSnap[i];
    const b = nextRaw[i];
    if (!a && !b) continue;
    if (!a || !b) return false;
    const bPx = b.point ? b.point.x : b.px;
    const bPy = b.point ? b.point.y : b.py;
    const bCx = b.center ? b.center.x : b.cx;
    const bCy = b.center ? b.center.y : b.cy;
    if (
      a.id !== b.id ||
      a.direction !== b.direction ||
      a.name !== b.name ||
      a.componentId !== b.componentId ||
      a.pinId !== b.pinId ||
      a.wireId !== b.wireId ||
      a.px !== bPx ||
      a.py !== bPy ||
      a.side !== b.side ||
      a.cx !== bCx ||
      a.cy !== bCy ||
      a.pinLabel !== b.pinLabel
    ) {
      return false;
    }
  }
  return true;
}

function idSetsEqual(prevSet, nextSet) {
  const prevSize = prevSet ? prevSet.size : 0;
  const nextSize = nextSet ? nextSet.size : 0;
  if (prevSize !== nextSize) return false;
  if (nextSize === 0) return true;
  for (const id of nextSet) {
    if (!prevSet.has(id)) return false;
  }
  return true;
}

function componentsStaticEqual(prevKey, nextComps) {
  if (nextComps === prevKey.lastMatchedComponents || nextComps === prevKey.components) {
    return true;
  }
  if (!prevKey.components || !nextComps) return false;
  const prevComps = prevKey.components;
  let count = 0;
  for (const id in nextComps) {
    if (!Object.hasOwn(nextComps, id)) continue;
    count += 1;
    if (!Object.hasOwn(prevComps, id)) return false;
    const nextComp = nextComps[id];
    const prevComp = prevComps[id];
    if (prevComp === nextComp) continue;
    if (
      prevComp &&
      nextComp &&
      prevComp.type === 'CLOCK' &&
      nextComp.type === 'CLOCK' &&
      prevComp.id === nextComp.id &&
      prevComp.cx === nextComp.cx &&
      prevComp.cy === nextComp.cy &&
      prevComp.rotation === nextComp.rotation &&
      prevComp.displayMode === nextComp.displayMode &&
      prevComp.label === nextComp.label
    ) {
      continue;
    }
    return false;
  }
  if (count !== prevKey.componentCount) return false;
  prevKey.lastMatchedComponents = nextComps;
  return true;
}

export function createStaticSceneKey(ctx, width, height, state, view, overlay, dprX, dprY) {
  const ov = overlay || {};
  const comps = state && state.components ? state.components : {};
  let componentCount = 0;
  for (const id in comps) {
    if (Object.hasOwn(comps, id)) componentCount += 1;
  }
  return {
    width,
    height,
    canvasWidth: ctx.canvas.width,
    canvasHeight: ctx.canvas.height,
    dprX,
    dprY,
    scale: view.scale,
    panX: view.pan.x,
    panY: view.pan.y,
    theme: currentTheme(),
    showNetColors: Boolean(ov.showNetColors),
    showWelcomeWatermark: Boolean(ov.showWelcomeWatermark),
    definitions: ov.definitions,
    wires: state ? state.wires : null,
    frames: state ? state.frames : null,
    visibleInstanceIds: ov.visibleInstanceIds && ov.visibleInstanceIds.size > 0
      ? new Set(ov.visibleInstanceIds)
      : null,
    portAnnotations: snapshotPortAnnotations(ov.portAnnotations),
    components: comps,
    componentCount,
    lastMatchedComponents: comps
  };
}

export function matchStaticScene(prevKey, next) {
  if (!prevKey || !next) return false;
  if (
    prevKey.width !== next.width ||
    prevKey.height !== next.height ||
    prevKey.canvasWidth !== next.canvasWidth ||
    prevKey.canvasHeight !== next.canvasHeight ||
    prevKey.dprX !== next.dprX ||
    prevKey.dprY !== next.dprY ||
    prevKey.scale !== next.scale ||
    prevKey.panX !== next.panX ||
    prevKey.panY !== next.panY ||
    prevKey.theme !== next.theme ||
    prevKey.showNetColors !== next.showNetColors ||
    prevKey.showWelcomeWatermark !== next.showWelcomeWatermark ||
    prevKey.definitions !== next.definitions ||
    prevKey.wires !== next.wires ||
    prevKey.frames !== next.frames
  ) {
    return false;
  }
  if (!idSetsEqual(prevKey.visibleInstanceIds, next.visibleInstanceIds)) return false;
  if (!portAnnotationsEqual(prevKey.portAnnotations, next.portAnnotations)) return false;
  return componentsStaticEqual(prevKey, next.components);
}

function matchLiveStaticScene(prevKey, ctx, width, height, state, view, overlay, dprX, dprY) {
  if (!prevKey) return false;
  const ov = overlay || {};
  if (
    prevKey.width !== width ||
    prevKey.height !== height ||
    prevKey.canvasWidth !== ctx.canvas.width ||
    prevKey.canvasHeight !== ctx.canvas.height ||
    prevKey.dprX !== dprX ||
    prevKey.dprY !== dprY ||
    prevKey.scale !== view.scale ||
    prevKey.panX !== view.pan.x ||
    prevKey.panY !== view.pan.y ||
    prevKey.theme !== currentTheme() ||
    prevKey.showNetColors !== Boolean(ov.showNetColors) ||
    prevKey.showWelcomeWatermark !== Boolean(ov.showWelcomeWatermark) ||
    prevKey.definitions !== ov.definitions ||
    prevKey.wires !== (state ? state.wires : null) ||
    prevKey.frames !== (state ? state.frames : null)
  ) {
    return false;
  }
  if (!idSetsEqual(prevKey.visibleInstanceIds, ov.visibleInstanceIds)) return false;
  if (!portAnnotationsEqual(prevKey.portAnnotations, ov.portAnnotations)) return false;
  return componentsStaticEqual(prevKey, state && state.components ? state.components : {});
}

export function getSteadyLayerCache(canvas) {
  if (!canvas) return null;
  let cache = canvasCaches.get(canvas);
  if (!cache) {
    cache = {
      staticKey: null,
      stableFrames: 0,
      baseCanvas: null,
      baseReady: false,
      mainCanvasSynced: false,
      dynamicIdSet: new Set(),
      visibleDynamicEntries: [],
      dynamicSnapshots: new Map(),
      cachedLabels: null,
      insertedPlugIds: null,
      hidePinLabels: false
    };
    canvasCaches.set(canvas, cache);
  }
  return cache;
}

export function markSteadyLayerUnsynced(canvas) {
  if (!canvas) return;
  const cache = canvasCaches.get(canvas);
  if (cache) {
    cache.mainCanvasSynced = false;
  }
}

export function rectsIntersect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function rectIntersectsAny(rect, list) {
  if (!rect || !list || list.length === 0) return false;
  for (let i = 0; i < list.length; i += 1) {
    if (rectsIntersect(rect, list[i])) return true;
  }
  return false;
}

export function prepareSteadyLayerFrame(ctx, width, height, state, view, overlay, evaluation) {
  if (!view || !Number.isFinite(view.scale) || !(view.scale > 0) ||
      !view.pan || !Number.isFinite(view.pan.x) || !Number.isFinite(view.pan.y)) {
    if (ctx && ctx.canvas) markSteadyLayerUnsynced(ctx.canvas);
    return { action: 'fallback' };
  }
  const dpr = readCanvasDpr(ctx, width, height);
  if (!dpr) {
    if (ctx && ctx.canvas) markSteadyLayerUnsynced(ctx.canvas);
    return { action: 'fallback' };
  }
  const { dprX, dprY } = dpr;
  const cache = getSteadyLayerCache(ctx.canvas);

  if (!matchLiveStaticScene(cache.staticKey, ctx, width, height, state, view, overlay, dprX, dprY)) {
    cache.staticKey = createStaticSceneKey(ctx, width, height, state, view, overlay, dprX, dprY);
    cache.stableFrames = 1;
    cache.baseReady = false;
    cache.mainCanvasSynced = false;
    cache.dynamicSnapshots.clear();
    cache.visibleDynamicEntries = [];
    cache.dynamicIdSet.clear();
    cache.cachedLabels = null;
    cache.insertedPlugIds = null;
    cache.hidePinLabels = false;
    return { action: 'fallback' };
  }

  cache.stableFrames += 1;
  if (!cache.baseReady) {
    return { action: 'build', cache, dprX, dprY };
  }
  if (!cache.mainCanvasSynced) {
    return { action: 'sync', cache, dprX, dprY };
  }

  // 静态底图已就绪且主画布同步：仅比对视口内动态输出元件快照。
  const ov = overlay || {};
  const snapshotOpts = {
    view,
    scale: view.scale,
    definitions: ov.definitions,
    clockPulseCount: ov.clockPulseCount,
    clockActualHz: ov.clockActualHz,
    animTime: ov.reducedMotion ? null : ov.oscillationTimeMs,
    paused: Boolean(ov.paused),
    rectWidth: NaN
  };

  let dirtyRects = null;
  let changedSnapshots = null;
  const entries = cache.visibleDynamicEntries;
  const components = state.components;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const component = components[entry.id];
    if (!component) continue;
    snapshotOpts.rectWidth = entry.rectWidth;
    const nextSnap = computeDynamicVisualSnapshot(component, evaluation, snapshotOpts);
    const prevSnap = cache.dynamicSnapshots.get(entry.id);
    if (nextSnap !== prevSnap) {
      if (!dirtyRects) {
        dirtyRects = [];
        changedSnapshots = [];
      }
      dirtyRects.push(entry.dirtyRect);
      changedSnapshots.push([entry.id, nextSnap]);
    }
  }

  if (!dirtyRects) {
    return { action: 'skip', cache, dprX, dprY };
  }
  return { action: 'patch', cache, dprX, dprY, dirtyRects, changedSnapshots };
}
