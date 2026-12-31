import {canvasBackground, currentTheme, isLightTheme, polarBlocks, blockPalette, themeColor} from './theme.js';
import { formatActualClockHz } from './clock-frequency.js';
import {drawDeviceSymbol,isDevice} from './device-layout.js';
import { isDisplayType } from '../core/display.js';
import { drawDisplayBody } from './display-renderer.js';
import { netColorOfWire } from '../core/net-colors.js';
import { formatByteHex, romByteAt } from '../core/rom.js';
import { decodeToneState } from '../core/tone.js';
import { decodeBuzzerState } from '../core/buzzer.js';
import { drawWelcomeWatermark } from './welcome-watermark.js';
import { floatingSignalValues } from './floating-signals.js';
import { drawObjectLabelEntry, drawObjectLabels, objectLabelLayouts, wireMidpoint } from './object-labels.js';
import {
  canUseSteadyLayerCache,
  computeComponentDirtyRect,
  computeDynamicVisualSnapshot,
  isDynamicOutputComponent,
  markSteadyLayerUnsynced,
  prepareSteadyLayerFrame,
  rectIntersectsAny
} from './steady-layer-cache.js';
import { searchFlashIntensity } from './sheet-search.js';
import { LAMP4_LIGHTS, lamp4LightWorld } from './lamp4-layout.js';
import { TOGGLE4_SWITCHES, toggle4SwitchWorld } from './toggle4-layout.js';
import {
  SEVEN_SEG_IDS,
  displayLayoutForType,
  isLedDisplayType,
  readDisplayState
} from './seven-segment-layout.js';
// 职责：世界/屏幕坐标换算（纯函数）+ Canvas 渲染。
import {
  CELL,
  PLUG4_BUS_PIN_ID,
  PLUG4_TYPE,
  WIRE_GRID,
  componentBounds,
  componentDefinition,
  componentPins,
  pinOutwardSide,
  pinWorld,
  plugMatingPairs,
  slotCount,
  slotOffset
} from '../core/geometry.js';
import { findCrossings } from '../core/wire.js';
import {
  bandCellRect,
  bandCellsForPoints,
  flipLaneSide,
  isBandWire,
  plugLaneReversed
} from '../core/band.js';
import {
  bandBodyRuns,
  bandEdgeGeometry,
  bandRunOffsetPoints,
  bandSideNormal,
  bandTwistCells
} from './band-drawing-geometry.js';
import { getComponentIcon, normalizeIconBadge } from './component-icons.js';
import {
  FRAME_LABEL_FONT,
  frameColor,
  frameLabel,
  frameLabelRect,
  frameLabelTextLayout,
  frameScreenRect
} from './frame.js';
import { TOGGLE_SWITCH_RADIUS_RATIO } from './hit.js';
import { selectedFreeEnds } from './selection.js';
import { getOscillationHighlight, oscillationPulse } from './oscillation-highlight.js';

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 6;

const BRIDGE_SPAN = WIRE_GRID / 2;
const BRIDGE_LIFT = WIRE_GRID * 0.3;

const PIN_LABEL_FONT = '10px sans-serif';
const PIN_LABEL_GAP = 6;
const PIN_LABEL_HEIGHT = 12;
const PIN_LABEL_PAD = 2;
const PIN_RADIUS = 4;
const PIN_STROKE_WIDTH = 2;
// 画布与元件预览均在绘制时读取主题，避免模块加载时固定颜色。
const canvasPalette = {
  get background() { return canvasBackground(); },
  get high() { return themeColor('#ffd166', '#F59E0B', '#FFCB55'); },
  get wire() { return themeColor('#63b08a', '#49637A', '#2AA198'); },
  get wireSelection() { return themeColor('#00e5ff', '#007C99', '#58DEFF'); },
  get accent() { return themeColor('#ffd166', '#4F83FF', '#58DEFF'); },
  get preview() { return themeColor('#7fd1ff', '#316AE0', '#55B8FF'); },
  get error() { return themeColor('#ff6b6b', '#BC2525', '#FF6868'); },
};

// 保留图纸中的标色值和顺序，仅调整浅色画布上的显示。
const lightNetColors = {
  '#ff9033': '#C45500', '#4791ff': '#155ECE', '#8c9eff': '#494AC2', '#b967ff': '#8D34C4',
  '#ed55ff': '#B30DBE', '#ff70c5': '#BD246E', '#c6ff00': '#627A00', '#f5f7ff': '#626A78'
};
const PIN_VALUE_INWARD = {
  top: { x: 0, y: 1 },
  right: { x: -1, y: 0 },
  bottom: { x: 0, y: -1 },
  left: { x: 1, y: 0 }
};
const ICON_BADGE_FILL = '#7fd1ff';
const ICON_BADGE_BORDER = '#d9f4ff';
const ICON_BADGE_TEXT = '#0b1c24';
const ICON_BADGE_MIN_SIZE = 12;
const ICON_BADGE_MAX_SIZE = 18;
const ICON_BADGE_MIN_COMPONENT = 18;
// 最密集的管脚相隔一个布线网格；包含描边的标记直径达到间距时才显示。
const PIN_MIN_SCALE = (PIN_RADIUS * 2 + PIN_STROKE_WIDTH) / WIRE_GRID;
// 顺时针旋转后各边的顺序：上 -> 右 -> 下 -> 左。
const PORT_BADGE_FONT = 'bold 10.5px system-ui, sans-serif';
const PORT_BADGE_HEIGHT = 16;
const PORT_BADGE_PAD_X = 6;
const PORT_BADGE_GAP_Y = 2;
const PORT_BADGE_GAP_X = 4;
const PORT_BADGE_TIER_GAP = 4;
const PORT_RING_RADIUS = 7;
const PORT_BASE_LEAD = 10;
const PORT_SIDE_NORMAL = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 }
};

export function clampScale(scale) {
  if (!Number.isFinite(scale)) {
    return 1;
  }
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function worldToScreen(point, view) {
  const scale = view && Number.isFinite(view.scale) ? view.scale : 1;
  const pan = view && view.pan ? view.pan : { x: 0, y: 0 };
  return {
    x: point.x * scale + pan.x,
    y: point.y * scale + pan.y
  };
}

export function screenToWorld(point, view) {
  const scale = view && Number.isFinite(view.scale) ? view.scale : 1;
  const pan = view && view.pan ? view.pan : { x: 0, y: 0 };
  return {
    x: (point.x - pan.x) / scale,
    y: (point.y - pan.y) / scale
  };
}

// 以屏幕点为中心缩放：缩放前后该屏幕点对应的世界坐标不变。
export function zoomAt(view, screenPoint, factor) {
  const before = screenToWorld(screenPoint, view);
  const scale = clampScale(view.scale * factor);
  return {
    scale,
    pan: {
      x: screenPoint.x - before.x * scale,
      y: screenPoint.y - before.y * scale
    }
  };
}

const WIRE_WIDTH = 2;

function gridLines(ctx, view, width, height) {
  // 大型内部电路适应窗口时可低于主图纸最小倍率，跳过无法分辨的密集网格。
  if (view.scale * CELL < 3) return;
  const topLeft = screenToWorld({ x: 0, y: 0 }, view);
  const bottomRight = screenToWorld({ x: width, y: height }, view);
  const minX = Math.min(topLeft.x, bottomRight.x);
  const maxX = Math.max(topLeft.x, bottomRight.x);
  const minY = Math.min(topLeft.y, bottomRight.y);
  const maxY = Math.max(topLeft.y, bottomRight.y);

  if (view.scale >= 2) {
    ctx.strokeStyle = themeColor('rgba(255,255,255,0.045)', '#EDEEEB', '#1D2127');
    ctx.lineWidth = 1;
    ctx.beginPath();
    const subStartX = Math.floor(minX / WIRE_GRID) * WIRE_GRID;
    for (let x = subStartX; x <= maxX; x += WIRE_GRID) {
      const sx = worldToScreen({ x, y: 0 }, view).x;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
    }
    const subStartY = Math.floor(minY / WIRE_GRID) * WIRE_GRID;
    for (let y = subStartY; y <= maxY; y += WIRE_GRID) {
      const sy = worldToScreen({ x: 0, y }, view).y;
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = themeColor('rgba(255,255,255,0.11)', '#DCDFDF', '#282E35');
  ctx.lineWidth = 1;
  ctx.beginPath();
  const startX = Math.floor(minX / CELL) * CELL;
  for (let x = startX; x <= maxX; x += CELL) {
    const sx = worldToScreen({ x, y: 0 }, view).x;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
  }
  const startY = Math.floor(minY / CELL) * CELL;
  for (let y = startY; y <= maxY; y += CELL) {
    const sy = worldToScreen({ x: 0, y }, view).y;
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
  }
  ctx.stroke();
}

function strokePolyline(ctx, points, view, color, width, dash, bridges) {
  if (!points || points.length === 0) {
    return;
  }
  ctx.beginPath();
  const first = worldToScreen(points[0], view);
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i += 1) {
    const groups = bridges?.get(i - 1);
    if (groups) {
      for (const bridge of groups) traceBridge(ctx, view, bridge);
    }
    const point = worldToScreen(points[i], view);
    ctx.lineTo(point.x, point.y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash || []);
  ctx.stroke();
  ctx.setLineDash([]);
}

const BAND_BIT0_EDGE_COLOR = '#9c6b3f';

function strokeWorldPath(ctx, view, points) {
  if (!points || points.length < 2) return;
  ctx.beginPath();
  const first = worldToScreen(points[0], view);
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i += 1) {
    const point = worldToScreen(points[i], view);
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
}

function bandTwistCrossPoints(twist, offset) {
  const normal = bandSideNormal(twist.segment.d, twist.sideBefore);
  return {
    primary: [
      { x: twist.entry.x + normal.x * offset, y: twist.entry.y + normal.y * offset },
      { x: twist.exit.x - normal.x * offset, y: twist.exit.y - normal.y * offset }
    ],
    secondary: [
      { x: twist.entry.x - normal.x * offset, y: twist.entry.y - normal.y * offset },
      { x: twist.exit.x + normal.x * offset, y: twist.exit.y + normal.y * offset }
    ]
  };
}

function drawBandBit0Edge(ctx, view, wire, edgeOptions = {}) {
  if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) return;
  const { edgeWidth, offset, runs, twists } = bandEdgeGeometry(wire, edgeOptions.state, view.scale || 1);
  ctx.save();
  ctx.strokeStyle = BAND_BIT0_EDGE_COLOR;
  ctx.lineWidth = edgeWidth;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 4;
  for (const run of runs) {
    if (run.points.length < 2) continue;
    strokeWorldPath(ctx, view, bandRunOffsetPoints(run.points, offset, run.side));
  }
  for (const twist of twists) {
    const { primary, secondary } = bandTwistCrossPoints(twist, offset);
    ctx.save();
    ctx.strokeStyle = 'rgba(12,18,15,0.34)';
    ctx.lineWidth = Math.max(1, edgeWidth * 0.55);
    strokeWorldPath(ctx, view, secondary);
    ctx.restore();
    strokeWorldPath(ctx, view, primary);
  }
  ctx.restore();
}

function bandCellsClip(ctx, view, cells, wire) {
  const scale = view.scale || 1;
  const pan = view.pan || { x: 0, y: 0 };
  const twists = wire ? bandTwistCells(wire) : null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  ctx.beginPath();
  for (const cell of cells) {
    const rect = bandCellRect(cell);
    const x = rect.x * scale + pan.x;
    const y = rect.y * scale + pan.y;
    const w = rect.w * scale;
    const h = rect.h * scale;
    const twist = twists && twists.get((rect.x + WIRE_GRID / 2) + ',' + (rect.y + WIRE_GRID / 2));
    if (twist) {
      // 交叉过渡格收窄成 >< 沙漏形：左右/上下两三角形在格心相接。
      const centerX = twist.x * scale + pan.x;
      const centerY = twist.y * scale + pan.y;
      const half = (WIRE_GRID / 2) * scale;
      const dx = twist.dir.x * half;
      const dy = twist.dir.y * half;
      const nx = twist.dir.y * half;
      const ny = -twist.dir.x * half;
      for (const sign of [-1, 1]) {
        const baseX = centerX + dx * sign;
        const baseY = centerY + dy * sign;
        ctx.moveTo(baseX + nx, baseY + ny);
        ctx.lineTo(baseX - nx, baseY - ny);
        ctx.lineTo(centerX, centerY);
        ctx.closePath();
      }
    } else {
      ctx.rect(x, y, w, h);
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  }
  ctx.clip();
  return { minX, minY, maxX, maxY };
}

function drawBandFill(ctx, view, cells, color, wire) {
  if (!cells || cells.length === 0) return;
  ctx.save();
  const box = bandCellsClip(ctx, view, cells, wire);
  ctx.fillStyle = color;
  ctx.fillRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
  ctx.restore();
}

function drawBandEdge(ctx, view, cells, wire, edgeOptions) {
  if (!cells || cells.length === 0) return;
  ctx.save();
  bandCellsClip(ctx, view, cells);
  drawBandBit0Edge(ctx, view, wire, edgeOptions);
  ctx.restore();
}

function drawBandWire(ctx, view, cells, color, wire, edgeOptions) {
  if (!cells || cells.length === 0) return;
  drawBandFill(ctx, view, cells, color, wire);
  drawBandEdge(ctx, view, cells, wire, edgeOptions);
}

function openCircle(ctx, world, view, high, radius) {
  const point = worldToScreen(world, view);
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius || 4, 0, Math.PI * 2);
  ctx.fillStyle = high ? canvasPalette.high : canvasPalette.background;
  ctx.fill();
  ctx.strokeStyle = high ? canvasPalette.high : themeColor('#9a9a9a', '#637285', polarBlocks.input.ink);
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function solidDot(ctx, world, view, color, radius) {
  const point = worldToScreen(world, view);
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}


function crossedSegment(points, point) {
  return points.findIndex(function (a, index) {
    const b = points[index + 1];
    return b && (
      (a.y === point.y && b.y === point.y && Math.min(a.x, b.x) < point.x && point.x < Math.max(a.x, b.x)) ||
      (a.x === point.x && b.x === point.x && Math.min(a.y, b.y) < point.y && point.y < Math.max(a.y, b.y))
    );
  });
}

// 只有同一直段上紧邻的越过才合并，桥在折点和 T 接点前回到原线。
export function groupBridgeCrossings(state, crossings) {
  const bySegment = new Map();
  for (const crossing of crossings || []) {
    const { overWireId, point } = crossing;
    const points = state.wires[overWireId]?.points;
    if (!points) continue;
    const segmentIndex = crossedSegment(points, point);
    if (segmentIndex === -1) continue;

    const a = points[segmentIndex];
    const b = points[segmentIndex + 1];
    const direction = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
    const key = overWireId + ':' + segmentIndex;
    let segment = bySegment.get(key);
    if (!segment) {
      segment = { overWireId, segmentIndex, direction, items: [] };
      bySegment.set(key, segment);
    }
    segment.items.push({ point, distance: point.x * direction.x + point.y * direction.y });
  }

  const groups = [];
  for (const { overWireId, segmentIndex, direction, items } of bySegment.values()) {
    items.sort((a, b) => a.distance - b.distance);
    let group;
    let previousDistance;
    for (const item of items) {
      if (!group || item.distance - previousDistance > WIRE_GRID) {
        group = { overWireId, segmentIndex, direction, items: [] };
        groups.push(group);
      }
      group.items.push(item);
      previousDistance = item.distance;
    }
  }
  return groups;
}

// 直接画出上层导线的弧线，保留下层线、相邻导线和网格。
function traceBridge(ctx, view, group) {
  const { direction, items } = group;
  // 路径方向决定绘制顺序，桥顶固定在图纸的左侧或上侧。
  const normal = direction.x === 0 ? { x: -1, y: 0 } : { x: 0, y: -1 };
  const first = items[0].point;
  const last = items[items.length - 1].point;
  function screenPoint(point, along, lift) {
    return worldToScreen({
      x: point.x + direction.x * along + normal.x * lift,
      y: point.y + direction.y * along + normal.y * lift
    }, view);
  }
  const start = screenPoint(first, -BRIDGE_SPAN, 0);
  const end = screenPoint(last, BRIDGE_SPAN, 0);
  ctx.lineTo(start.x, start.y);

  const topStart = screenPoint(first, 0, BRIDGE_LIFT);
  const topEnd = screenPoint(last, 0, BRIDGE_LIFT);
  const rise1 = screenPoint(first, -BRIDGE_SPAN / 2, 0);
  const rise2 = screenPoint(first, -BRIDGE_SPAN / 2, BRIDGE_LIFT);
  const fall1 = screenPoint(last, BRIDGE_SPAN / 2, BRIDGE_LIFT);
  const fall2 = screenPoint(last, BRIDGE_SPAN / 2, 0);
  ctx.bezierCurveTo(rise1.x, rise1.y, rise2.x, rise2.y, topStart.x, topStart.y);
  if (items.length > 1) ctx.lineTo(topEnd.x, topEnd.y);
  ctx.bezierCurveTo(fall1.x, fall1.y, fall2.x, fall2.y, end.x, end.y);
}

const wireBridgesCache = new WeakMap();
const wireCrossingsCache = new WeakMap();
const wireBoundsCache = new WeakMap();

function getWireCrossings(state) {
  const wires = state && state.wires;
  if (!wires) return [];
  let cached = wireCrossingsCache.get(wires);
  if (!cached) {
    cached = findCrossings(state);
    wireCrossingsCache.set(wires, cached);
  }
  return cached;
}

function getWireBridges(state) {
  const wires = state && state.wires;
  if (!wires) return new Map();
  let cached = wireBridgesCache.get(wires);
  if (!cached) {
    cached = new Map();
    for (const bridge of groupBridgeCrossings(state, getWireCrossings(state))) {
      if (!cached.has(bridge.overWireId)) cached.set(bridge.overWireId, new Map());
      const segments = cached.get(bridge.overWireId);
      if (!segments.has(bridge.segmentIndex)) segments.set(bridge.segmentIndex, []);
      segments.get(bridge.segmentIndex).push(bridge);
    }
    wireBridgesCache.set(wires, cached);
  }
  return cached;
}

function wireDirectionAt(wire, point) {
  const points = wire && wire.points || [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a.y === b.y && point.y === a.y &&
        point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x)) {
      return { x: Math.sign(b.x - a.x), y: 0 };
    }
    if (a.x === b.x && point.x === a.x &&
        point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)) {
      return { x: 0, y: Math.sign(b.y - a.y) };
    }
  }
  return null;
}

// 4 位线的交叉以“上层线 + 深色隔离缝”表示非导通跨线，不画成相连。
function drawWireCrossings(ctx, state, view, crossings, wireColor, oscillatingWires, pulse, viewport, frameBandCells) {
  if (!crossings || crossings.length === 0) return;
  const gap = 1.2;
  const clears = [];
  const paints = [];
  for (const crossing of crossings) {
    const over = state.wires[crossing.overWireId];
    const under = state.wires[crossing.underWireId];
    if (!over || !under) continue;
    if (!isBandWire(over) && !isBandWire(under)) continue;
    if (!pointVisible(crossing.point, viewport)) continue;
    const screen = worldToScreen(crossing.point, view);
    let halfX;
    let halfY;
    if (isBandWire(over)) {
      halfX = WIRE_GRID / 2 + gap;
      halfY = WIRE_GRID / 2 + gap;
    } else {
      const dir = wireDirectionAt(over, crossing.point);
      if (dir && dir.x !== 0) {
        halfX = WIRE_GRID / 2 + gap;
        halfY = gap + 0.6;
      } else {
        halfX = gap + 0.6;
        halfY = WIRE_GRID / 2 + gap;
      }
    }
    const rect = {
      x: screen.x - halfX * view.scale,
      y: screen.y - halfY * view.scale,
      w: halfX * 2 * view.scale,
      h: halfY * 2 * view.scale
    };
    clears.push(rect);
    paints.push({ wireId: crossing.overWireId, band: isBandWire(over), rect });
  }
  if (clears.length === 0) return;
  ctx.save();
  ctx.fillStyle = canvasPalette.background;
  for (const rect of clears) {
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();
  // 只在本交叉矩形内重画上层线；避免同一条线在别处为上层时被整根重画，
  // 覆盖本应处于下层隔离缝的交叉。
  for (const paint of paints) {
    const wire = state.wires[paint.wireId];
    if (!wire) continue;
    const color = oscillatingWires.has(paint.wireId) ? pulse.color : wireColor(paint.wireId);
    ctx.save();
    ctx.beginPath();
    ctx.rect(paint.rect.x, paint.rect.y, paint.rect.w, paint.rect.h);
    ctx.clip();
    if (paint.band) {
      const cells = frameBandCells(wire);
      if (cells) drawBandWire(ctx, view, cells, color, wire, { state });
    } else {
      const width = oscillatingWires.has(paint.wireId) ? pulse.width : WIRE_WIDTH;
      strokePolyline(ctx, wire.points, view, color, width, null);
    }
    ctx.restore();
  }
}

function wireWorldBounds(points) {
  if (!points || points.length === 0) return null;
  let cached = wireBoundsCache.get(points);
  if (!cached) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    cached = { minX, maxX, minY, maxY };
    wireBoundsCache.set(points, cached);
  }
  return cached;
}

function viewportWorldBounds(view, width, height) {
  if (!view || !Number.isFinite(view.scale) || view.scale <= 0 || !(width > 0) || !(height > 0)) {
    return null;
  }
  const margin = 96 / view.scale;
  const topLeft = screenToWorld({ x: 0, y: 0 }, view);
  const bottomRight = screenToWorld({ x: width, y: height }, view);
  return {
    minX: topLeft.x - margin,
    maxX: bottomRight.x + margin,
    minY: topLeft.y - margin,
    maxY: bottomRight.y + margin
  };
}

function boundsVisible(bounds, viewport) {
  if (!viewport || !bounds) return true;
  return bounds.x + bounds.w >= viewport.minX &&
    bounds.x <= viewport.maxX &&
    bounds.y + bounds.h >= viewport.minY &&
    bounds.y <= viewport.maxY;
}

function wireVisible(points, viewport) {
  if (!viewport) return true;
  const box = wireWorldBounds(points);
  if (!box) return false;
  return box.maxX >= viewport.minX &&
    box.minX <= viewport.maxX &&
    box.maxY >= viewport.minY &&
    box.minY <= viewport.maxY;
}

function pointVisible(point, viewport) {
  if (!viewport || !point) return true;
  return point.x >= viewport.minX &&
    point.x <= viewport.maxX &&
    point.y >= viewport.minY &&
    point.y <= viewport.maxY;
}

function drawEndpoints(ctx, state, view, oscillatingWires, pulse, floatingValues, wireColor, viewport) {
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    const points = wire.points;
    if (!points || points.length === 0) {
      continue;
    }
    const ends = [
      { end: wire.endA, point: points[0] },
      { end: wire.endB, point: points[points.length - 1] }
    ];
    for (const item of ends) {
      if (!item.end || !pointVisible(item.point, viewport)) {
        continue;
      }
      const band = isBandWire(wire);
      if (item.end.kind === 'free') {
        // 4 位线用整格宽带表示，悬空端不再画普通线的空心圆端点。
        if (band) continue;
        openCircle(ctx, item.point, view, floatingValues?.wireHigh(wireId), 4);
      } else if (item.end.kind === 'junction') {
        solidDot(ctx, item.point, view,
          oscillatingWires && oscillatingWires.has(wireId) ? pulse.color : wireColor(wireId),
          band ? Math.max(3, Math.min(7, WIRE_GRID * view.scale * 0.3)) : 3);
      }
    }
  }
}

// 256×8 ROM 芯片外观：深色芯片主体、居中 ROM 标题、实时寻址读数 HH→HH 与随旋转分布的 A/D 侧标。
function drawRomSymbol(ctx, rect, component, evaluation, scale) {
  const pad = Math.max(1.5, Math.min(rect.width, rect.height) * 0.06);
  const bx = rect.x + pad;
  const by = rect.y + pad;
  const bw = Math.max(1, rect.width - pad * 2);
  const bh = Math.max(1, rect.height - pad * 2);
  const r = Math.min(Math.max(2, Math.min(bw, bh) * 0.08), bw / 2, bh / 2);
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const rotation = ((component.rotation || 0) % 4 + 4) % 4;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + bw - r, by);
  ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
  ctx.lineTo(bx + bw, by + bh - r);
  ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
  ctx.lineTo(bx + r, by + bh);
  ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
  ctx.lineTo(bx, by + r);
  ctx.quadraticCurveTo(bx, by, bx + r, by);
  ctx.closePath();
  ctx.fillStyle = themeColor('#181c22', '#FFFFFF', polarBlocks.memory.fill);
  ctx.fill();
  ctx.strokeStyle = themeColor('#9aa4b2', '#55667B', polarBlocks.memory.ink);
  ctx.lineWidth = Math.max(1, Math.min(2, scale * 0.6));
  ctx.stroke();

  // 顶部芯片缺口与地址侧微弱强调条（随旋转变化，直观指示方向）。
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate((rotation * Math.PI) / 2);
  const halfW = bw / 2;
  const halfH = bh / 2;
  ctx.fillStyle = themeColor('#2d3a4b', '#D8E5F3');
  const barW = Math.max(1.5, Math.min(3.5, bw * 0.055));
  ctx.fillRect(-halfW + 1, -halfH + r, barW, Math.max(1, bh - r * 2));
  const notchR = Math.max(1.5, Math.min(5, Math.min(bw, bh) * 0.08));
  ctx.beginPath();
  ctx.arc(0, -halfH, notchR, 0, Math.PI);
  ctx.strokeStyle = themeColor('#6f7e91', '#526377');
  ctx.lineWidth = Math.max(1, Math.min(1.6, scale * 0.5));
  ctx.stroke();
  ctx.restore();

  // 旋转后的地址侧 (A) 与数据侧 (D) 方向标记（文字本身保持正立可读）。
  const minDim = Math.min(bw, bh);
  if (scale >= 0.85 && minDim >= 30) {
    const angle = (rotation * Math.PI) / 2;
    const cos = Math.round(Math.cos(angle));
    const sin = Math.round(Math.sin(angle));
    // 本地地址侧 (-1, 0)，数据侧 (+1, 0)。
    const ax = -cos;
    const ay = -sin;
    const dx = cos;
    const dy = sin;
    ctx.fillStyle = themeColor('#7e8ea3', '#506783');
    ctx.font = 'bold ' + Math.max(7, Math.round(minDim * 0.14)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('A', centerX + ax * (bw * 0.37), centerY + ay * (bh * 0.37));
    ctx.fillText('D', centerX + dx * (bw * 0.37), centerY + dy * (bh * 0.37));
  }

  const hasReadout = Boolean(evaluation && evaluation.pinValue && rect.width >= 26 && scale >= 0.65);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = themeColor('#e6edf5', '#253041');
  ctx.font = 'bold ' + Math.max(8, Math.round(minDim * 0.22)) + 'px sans-serif';
  if (hasReadout) {
    ctx.fillText('ROM', centerX, centerY - bh * 0.13, bw * 0.72);
    let addr = 0;
    for (let i = 0; i < 8; i += 1) {
      if (evaluation.pinValue[component.id + ':a' + i] === 1) addr |= (1 << i);
    }
    const byte = typeof component.data === 'string' && component.data.length === 512
      ? romByteAt(component.data, addr)
      : 0;
    const readout = formatByteHex(addr) + '→' + formatByteHex(byte);
    ctx.fillStyle = canvasPalette.high;
    ctx.font = 'bold ' + Math.max(7, Math.round(minDim * 0.18)) + 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(readout, centerX, centerY + bh * 0.16, bw * 0.84);
  } else {
    ctx.fillText('ROM', centerX, centerY, bw * 0.8);
  }
  ctx.restore();
}

// Tone Generator 可编程音调发生器外观：深色圆角芯片底框、居中立式双单元音箱线稿、发声波纹与静音标记。
function drawToneGeneratorSymbol(ctx, rect, component, evaluation, scale) {
  const pad = Math.max(1.5, Math.min(rect.width, rect.height) * 0.06);
  const bx = rect.x + pad;
  const by = rect.y + pad;
  const bw = Math.max(1, rect.width - pad * 2);
  const bh = Math.max(1, rect.height - pad * 2);
  const r = Math.min(Math.max(2, Math.min(bw, bh) * 0.08), bw / 2, bh / 2);
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const decoded = decodeToneState(component, evaluation && evaluation.pinValue, component.id);
  const active = decoded.enabled && decoded.gain > 0;
  const muted = decoded.muted;

  ctx.save();
  roundedRectPath(ctx, bx, by, bw, bh, r);
  ctx.fillStyle = active ? themeColor('#1c2630', '#FFF8DD') : themeColor('#181c22', '#FFFFFF', polarBlocks.output.fill);
  ctx.fill();
  ctx.strokeStyle = active ? canvasPalette.high : themeColor('#9aa4b2', '#55667B', polarBlocks.output.ink);
  ctx.lineWidth = Math.max(1, Math.min(2, scale * 0.6));
  ctx.stroke();

  // 居中立式双单元音箱线稿（基于 24×24 坐标系缩放到元件主体内）
  const iconSize = Math.min(bw, bh) * 0.74;
  const k = iconSize / 24;
  ctx.translate(centerX - iconSize / 2, centerY - iconSize / 2);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const strokeW = Math.max(1.3, 1.8 / Math.max(0.5, k * 0.5));
  ctx.lineWidth = strokeW;
  const mainStroke = active ? themeColor('#ffe082', '#945400') : (muted ? themeColor('#7d8a96', '#657689') : themeColor('#dce6f0', '#253041'));
  ctx.strokeStyle = mainStroke;
  ctx.fillStyle = active ? 'rgba(255, 209, 102, 0.14)' : themeColor('rgba(255, 255, 255, 0.05)', '#E4E9F0');

  // 音箱箱体
  roundedRectPath(ctx, 5, 2.5, 14, 19, 2.2);
  ctx.fill();
  ctx.stroke();

  // 上方高音单元
  ctx.beginPath();
  ctx.arc(12, 7.5, 2.1, 0, Math.PI * 2);
  ctx.fillStyle = active ? themeColor('rgba(127, 209, 255, 0.25)', 'rgba(25,118,185,0.25)') : themeColor('rgba(15, 20, 26, 0.6)', '#C7D4E1');
  ctx.fill();
  ctx.strokeStyle = active ? canvasPalette.preview : mainStroke;
  ctx.stroke();

  // 下方低音单元
  ctx.beginPath();
  ctx.arc(12, 15.2, 4, 0, Math.PI * 2);
  ctx.fillStyle = active ? 'rgba(255, 209, 102, 0.22)' : themeColor('rgba(15, 20, 26, 0.6)', '#C7D4E1');
  ctx.fill();
  ctx.strokeStyle = mainStroke;
  ctx.stroke();

  // 低音单元中心防尘帽
  ctx.beginPath();
  ctx.arc(12, 15.2, 1.35, 0, Math.PI * 2);
  ctx.fillStyle = active ? canvasPalette.high : mainStroke;
  ctx.fill();

  if (muted) {
    ctx.strokeStyle = canvasPalette.error;
    ctx.lineWidth = strokeW * 1.15;
    ctx.beginPath();
    ctx.moveTo(15.5, 15.5);
    ctx.lineTo(21.2, 21.2);
    ctx.moveTo(21.2, 15.5);
    ctx.lineTo(15.5, 21.2);
    ctx.stroke();
  } else if (active) {
    ctx.strokeStyle = canvasPalette.high;
    ctx.lineWidth = strokeW * 0.9;
    ctx.beginPath();
    ctx.arc(19.6, 12, 2.6, -0.78, 0.78);
    ctx.stroke();
    ctx.strokeStyle = canvasPalette.preview;
    ctx.beginPath();
    ctx.arc(4.4, 12, 2.6, Math.PI - 0.78, Math.PI + 0.78);
    ctx.stroke();
  }

  ctx.restore();
}

// Buzzer 有源蜂鸣器外观：居中喇叭线稿 + 静音标记 / 发声动态声波弧。
function drawBuzzerSymbol(ctx, rect, component, evaluation, scale, animTime, paused) {
  const pad = Math.max(1, Math.min(rect.width, rect.height) * 0.06);
  const bx = rect.x + pad;
  const by = rect.y + pad;
  const bw = Math.max(1, rect.width - pad * 2);
  const bh = Math.max(1, rect.height - pad * 2);
  const r = Math.min(Math.max(1.5, Math.min(bw, bh) * 0.1), bw / 2, bh / 2);
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const decoded = decodeBuzzerState(component, evaluation && evaluation.pinValue, component.id);
  const active = decoded.sounding && !paused;
  const muted = decoded.muted;

  ctx.save();
  roundedRectPath(ctx, bx, by, bw, bh, r);
  ctx.fillStyle = active ? themeColor('#1c2630', '#FFF8DD') : themeColor('#181c22', '#FFFFFF', polarBlocks.output.fill);
  ctx.fill();
  ctx.strokeStyle = active ? canvasPalette.high : themeColor('#9aa4b2', '#55667B', polarBlocks.output.ink);
  ctx.lineWidth = Math.max(0.8, Math.min(1.8, scale * 0.5));
  ctx.stroke();

  // 居中喇叭线稿（基于 24×24 坐标系缩放到元件主体内）
  const iconSize = Math.min(bw, bh) * 0.76;
  const k = iconSize / 24;
  ctx.translate(centerX - iconSize / 2, centerY - iconSize / 2);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const strokeW = Math.max(1.5, 2 / Math.max(0.4, k * 0.65));
  ctx.lineWidth = strokeW;
  ctx.strokeStyle = active ? themeColor('#ffe082', '#945400') : (muted ? themeColor('#7d8a96', '#657689') : themeColor('#dce6f0', '#253041'));
  ctx.fillStyle = active ? 'rgba(255, 209, 102, 0.18)' : themeColor('rgba(255, 255, 255, 0.06)', '#E4E9F0');

  ctx.beginPath();
  ctx.moveTo(2.8, 9.3);
  ctx.lineTo(7.1, 9.3);
  ctx.lineTo(12.4, 5);
  ctx.lineTo(12.4, 19);
  ctx.lineTo(7.1, 14.7);
  ctx.lineTo(2.8, 14.7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (muted) {
    ctx.strokeStyle = canvasPalette.error;
    ctx.beginPath();
    ctx.moveTo(15.6, 9.2);
    ctx.lineTo(20.8, 14.8);
    ctx.moveTo(20.8, 9.2);
    ctx.lineTo(15.6, 14.8);
    ctx.stroke();
  } else if (active) {
    if (Number.isFinite(animTime)) {
      const period = 900;
      for (let i = 0; i < 2; i += 1) {
        const phase = ((animTime + i * (period / 2)) % period) / period;
        const waveR = 3.2 + phase * 6.2;
        const alpha = Math.max(0, Math.min(1, (1 - phase) * 0.95));
        ctx.strokeStyle = themeColor('rgba(255, 209, 102, ', 'rgba(184, 107, 0, ') + alpha.toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.2, strokeW * (1 - phase * 0.25));
        ctx.beginPath();
        ctx.arc(13, 12, waveR, -0.72, 0.72);
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = canvasPalette.high;
      ctx.beginPath();
      ctx.arc(13, 12, 3.8, -0.72, 0.72);
      ctx.stroke();
      ctx.strokeStyle = themeColor('rgba(255, 209, 102, 0.7)', 'rgba(184,107,0,0.7)');
      ctx.beginPath();
      ctx.arc(13, 12, 6.8, -0.72, 0.72);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = themeColor('rgba(180, 198, 214, 0.45)', 'rgba(53,74,89,0.55)');
    ctx.beginPath();
    ctx.arc(13, 12, 3.8, -0.68, 0.68);
    ctx.stroke();
  }
  ctx.restore();
}

// 4 位插头：宽侧四个 passive 管脚、窄侧总线接口；不使用草图阴影纹理。
function drawPlug4Symbol(ctx, x, y, size, rotation, wireColor, wireReversed, scale) {
  const h = size / 2;
  // 宽侧边内收后，四个管脚齿长约为原先 0.48h 的 1/3（0.16h）。
  const pinStubEnd = -h * 0.84;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(((rotation || 0) * Math.PI) / 2);
  ctx.lineWidth = Math.max(1.4, size * 0.045);
  ctx.lineJoin = 'round';
  // 总线接口：右侧中央宽度对应 4 世界单位的开口，延伸到元件边界。
  // 先画接口底色/接线与插齿，再画梯形本体边框，避免右侧边线被接口区域遮盖变细。
  if (wireColor) {
    ctx.fillStyle = wireColor;
    ctx.fillRect(h * 0.54, -h * 0.2, h * 0.46, h * 0.4);
    const edgePixels = Math.max(1, Math.min(4, Number.isFinite(scale) ? scale : 1));
    ctx.fillStyle = BAND_BIT0_EDGE_COLOR;
    ctx.fillRect(h * 0.54,
      wireReversed ? h * 0.2 - edgePixels : -h * 0.2,
      h * 0.46, edgePixels);
  } else {
    ctx.fillStyle = themeColor('#171717', '#FFFFFF');
    ctx.beginPath();
    ctx.rect(h * 0.54, -h * 0.2, h * 0.46, h * 0.4);
    ctx.fill();
    ctx.strokeStyle = themeColor('#9fb4c2', '#536477');
    ctx.beginPath();
    ctx.moveTo(h * 0.54, -h * 0.2);
    ctx.lineTo(h, -h * 0.2);
    ctx.moveTo(h * 0.54, h * 0.2);
    ctx.lineTo(h, h * 0.2);
    ctx.stroke();
  }
  ctx.strokeStyle = themeColor('#d6d6d6', '#253041', polarBlocks.adapter.ink);
  ctx.fillStyle = themeColor('rgba(255,255,255,0.055)', '#E4E9F0');
  ctx.beginPath();
  ctx.moveTo(pinStubEnd, -h * 0.82);
  ctx.lineTo(h * 0.54, -h * 0.48);
  ctx.lineTo(h * 0.54, h * 0.48);
  ctx.lineTo(pinStubEnd, h * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 四个圆管脚到插头本体的短连线。
  ctx.beginPath();
  for (const ky of [-0.6, -0.2, 0.2, 0.6]) {
    ctx.moveTo(-h, ky * h);
    ctx.lineTo(pinStubEnd, ky * h);
  }
  ctx.stroke();
  ctx.restore();
}

function drawGateSymbol(ctx, type, x, y, size, rotation) {
  const ink = type === 'DELAY' ? polarBlocks.timing.ink : polarBlocks.logic.ink;
  const h = size / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(((rotation || 0) * Math.PI) / 2);
  ctx.lineWidth = Math.max(1.5, size * 0.045);
  ctx.strokeStyle = themeColor('#d6d6d6', '#253041', ink);
  ctx.fillStyle = themeColor('rgba(255,255,255,0.05)', '#E4E9F0');
  ctx.lineJoin = 'round';

  if (type === 'DELAY') {
    // Player-facing “delay 门” symbol: τ in a box, matching the component bar.
    ctx.beginPath();
    ctx.rect(-h * 0.36, -h * 0.42, h * 0.72, h * 0.84);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-h * 0.5, 0);
    ctx.lineTo(-h * 0.36, 0);
    ctx.moveTo(h * 0.36, 0);
    ctx.lineTo(h * 0.5, 0);
    ctx.stroke();
    ctx.fillStyle = themeColor('#d6d6d6', '#253041', ink);
    ctx.font = Math.max(8, size * 0.36) + 'px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('τ', 0, size * 0.015);
  } else if (type === 'NOT') {
    ctx.beginPath();
    ctx.moveTo(-h * 0.55, -h * 0.5);
    ctx.lineTo(-h * 0.55, h * 0.5);
    ctx.lineTo(h * 0.35, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (type === 'NOT') {
      ctx.beginPath();
      ctx.arc(h * 0.47, 0, Math.max(2, h * 0.11), 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (type === 'AND') {
    ctx.beginPath();
    ctx.moveTo(-h * 0.6, -h * 0.55);
    ctx.lineTo(h * 0.02, -h * 0.55);
    ctx.quadraticCurveTo(h * 0.6, -h * 0.55, h * 0.6, 0);
    ctx.quadraticCurveTo(h * 0.6, h * 0.55, h * 0.02, h * 0.55);
    ctx.lineTo(-h * 0.6, h * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = themeColor('#e8e8e8', '#253041', ink);
    ctx.font = 'bold ' + Math.max(7, Math.round(size * 0.24)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AND', h * 0.18, 0);
  } else if (type === 'OR') {
    ctx.beginPath();
    ctx.moveTo(-h * 0.65, -h * 0.55);
    ctx.quadraticCurveTo(-h * 0.18, 0, -h * 0.65, h * 0.55);
    ctx.quadraticCurveTo(h * 0.12, h * 0.55, h * 0.6, 0);
    ctx.quadraticCurveTo(h * 0.12, -h * 0.55, -h * 0.65, -h * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = themeColor('#e8e8e8', '#253041', ink);
    ctx.font = 'bold ' + Math.max(7, Math.round(size * 0.24)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('OR', h * 0.12, 0);
  }

  ctx.restore();
}

// 分组框：透明底、粗灰虚线边、右下角灰底白字标签。
function drawFrame(ctx, frame, view, selected) {
  const rect = frameScreenRect(frame, view);
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }
  const color = frameColor(frame);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 6]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();

  const labelRect = frameLabelRect(frame, view);
  ctx.save();
  ctx.fillStyle = color;
  // 描边以边框为中心，标签背景覆盖右侧和底部向外延伸的半条虚线。
  ctx.fillRect(labelRect.x, labelRect.y, labelRect.width + 2, labelRect.height + 2);
  ctx.beginPath();
  ctx.rect(labelRect.x, labelRect.y, labelRect.width, labelRect.height);
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.font = FRAME_LABEL_FONT;
  const text = frameLabel(frame);
  const metrics = ctx.measureText(text);
  const position = frameLabelTextLayout(
    labelRect,
    metrics.width,
    Number.isFinite(metrics.actualBoundingBoxAscent) ? metrics.actualBoundingBoxAscent : 9,
    Number.isFinite(metrics.actualBoundingBoxDescent) ? metrics.actualBoundingBoxDescent : 3
  );
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, position.x, position.baseline);
  ctx.restore();

  if (selected) {
    ctx.save();
    ctx.strokeStyle = canvasPalette.accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.strokeRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6);
    ctx.restore();
  }
}

function isSelectedFrame(selection, frameId) {
  if (!selection) {
    return false;
  }
  if (selection.kind === 'frame') {
    return selection.id === frameId;
  }
  return selection.kind === 'multi' &&
    Array.isArray(selection.frames) &&
    selection.frames.indexOf(frameId) !== -1;
}

function drawFrames(ctx, state, view, selection, viewport) {
  const frames = state.frames || {};
  for (const id of Object.keys(frames)) {
    const frame = frames[id];
    if (viewport && !boundsVisible(frame, viewport)) continue;
    drawFrame(ctx, frame, view, isSelectedFrame(selection, id));
  }
}

function drawFramePreview(ctx, view, frame, color) {
  if (!frame) {
    return;
  }
  const rect = frameScreenRect(frame, view);
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = color || canvasPalette.preview;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function componentScreenBounds(component, view, definitionOptions = {}) {
  const bounds = componentBounds(component, definitionOptions.definitions);
  const origin = worldToScreen({ x: bounds.x, y: bounds.y }, view);
  return {
    x: origin.x,
    y: origin.y,
    width: bounds.w * view.scale,
    height: bounds.h * view.scale
  };
}

const iconPathCache = new Map();

function componentIconPaths(iconId) {
  if (typeof Path2D !== 'function') {
    return null;
  }
  if (iconPathCache.has(iconId)) {
    return iconPathCache.get(iconId);
  }
  const icon = getComponentIcon(iconId);
  if (!icon) {
    iconPathCache.set(iconId, null);
    return null;
  }
  const paths = icon.paths.map(function (d) { return new Path2D(d); });
  iconPathCache.set(iconId, paths);
  return paths;
}

// 在图标右上角绘制短角标；不随元件旋转，低于可读尺寸时隐藏。
function drawIconBadge(ctx, badge, rect) {
  const text = normalizeIconBadge(badge);
  if (!text || Math.min(rect.width, rect.height) < ICON_BADGE_MIN_COMPONENT) {
    return false;
  }
  const size = Math.max(ICON_BADGE_MIN_SIZE,
    Math.min(ICON_BADGE_MAX_SIZE, Math.min(rect.width, rect.height) * 0.28));
  ctx.save();
  ctx.font = '800 ' + Math.max(8, Math.round(size * 0.62)) + 'px system-ui, sans-serif';
  const textWidth = ctx.measureText(text).width;
  const width = Math.max(size, textWidth + 6);
  const height = size;
  const x = rect.x + rect.width - width - 2;
  const y = rect.y + 2;
  roundedRectPath(ctx, x, y, width, height, 3);
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 4;
  ctx.fillStyle = ICON_BADGE_FILL;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = ICON_BADGE_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = ICON_BADGE_TEXT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + width / 2, y + height / 2 + 0.5);
  ctx.restore();
  return true;
}

// 在元件矩形内居中绘制图标，保持 24×24 宽高比并随元件尺寸缩放。
function drawComponentIcon(ctx, iconId, rect, rotation, badge) {
  const icon = getComponentIcon(iconId);
  const paths = componentIconPaths(iconId);
  if (!icon || !paths || paths.length === 0) {
    return false;
  }
  const pad = Math.max(2, Math.min(rect.width, rect.height) * 0.12);
  const size = Math.min(rect.width - pad * 2, rect.height - pad * 2);
  if (!(size > 2)) {
    return false;
  }
  const scale = size / 24;
  ctx.save();
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.rotate(((rotation || 0) * Math.PI) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-12, -12);
  ctx.strokeStyle = themeColor('#dce8ef', '#253041');
  ctx.fillStyle = themeColor('#dce8ef', '#253041');
  ctx.lineWidth = Math.max(0.1, 2 / scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const path of paths) {
    ctx.stroke(path);
  }
  if (icon.texts.length > 0) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const text of icon.texts) {
      ctx.font = '700 ' + text.size + 'px system-ui, sans-serif';
      ctx.fillText(text.value, text.x, text.y);
    }
  }
  ctx.restore();
  drawIconBadge(ctx, badge, rect);
  return true;
}

// 封装名称沿元件长边显示：横长水平居中，竖长旋转 90°；正方形保持水平。
function drawComponentName(ctx, label, rect) {
  const padding = 8;
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const fontSize = Math.max(9, Math.round(Math.min(rect.width, rect.height) * 0.22));
  ctx.save();
  ctx.fillStyle = themeColor('#dce8ef', '#253041', '#C6C3FF');
  ctx.font = 'bold ' + fontSize + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (rect.height > rect.width) {
    ctx.translate(centerX, centerY);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(label, 0, 0, Math.max(1, rect.height - padding));
  } else {
    ctx.fillText(label, centerX, centerY, Math.max(1, rect.width - padding));
  }
  ctx.restore();
}

function drawLedDisplay(ctx, rect, component, evaluation, scale) {
  const layout = displayLayoutForType(component.type);
  const { segments } = readDisplayState(component, evaluation);
  const rotation = ((component.rotation || 0) % 4 + 4) % 4;
  const localW = CELL;
  const localH = CELL * 2;
  const highDetail = scale >= 1.4;
  const light = isLightTheme();
  const litFill = light ? '#F44336' : (highDetail ? '#ffe8e8' : '#ff4545');
  const litStroke = light ? '#D82D24' : '#ff2222';
  const unlitFill = light ? '#E3DFDB' : '#2a1b1b';

  ctx.save();
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.rotate(rotation * Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.translate(-localW / 2, -localH / 2);

  function tracePoly(points) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
  }

  // 先画所有熄灭段（无发光阴影），再画所有点亮段，避免阴影遮挡或状态切换开销。
  ctx.shadowBlur = 0;
  ctx.fillStyle = unlitFill;
  for (const id of SEVEN_SEG_IDS) {
    if (segments[id] === 1) continue;
    tracePoly(layout.polygons[id]);
    ctx.fill();
  }
  if (layout.dp && segments.dp !== 1) {
    ctx.beginPath();
    ctx.arc(layout.dp.x, layout.dp.y, layout.dp.r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.shadowColor = light ? 'rgba(255,65,32,0.32)' : '#ff1a1a';
  ctx.shadowBlur = Math.max(2, Math.min(18, scale * (light ? 1.3 : 2.4)));
  ctx.fillStyle = litFill;
  ctx.strokeStyle = litStroke;
  ctx.lineWidth = 0.55;
  ctx.lineJoin = 'round';
  for (const id of SEVEN_SEG_IDS) {
    if (segments[id] !== 1) continue;
    tracePoly(layout.polygons[id]);
    ctx.fill();
    if (highDetail) ctx.stroke();
  }
  if (layout.dp && segments.dp === 1) {
    ctx.beginPath();
    ctx.arc(layout.dp.x, layout.dp.y, layout.dp.r, 0, Math.PI * 2);
    ctx.fill();
    if (highDetail) ctx.stroke();
  }

  ctx.restore();
}

function blockRadius(theme, size) {
  if (theme === 'candy') return Math.min(17, size * 0.26);
  return Math.min(8, size * 0.18);
}

function drawBlockShell(ctx, rect, theme, block, tint, custom = false, focused = false) {
  const size = Math.min(rect.width, rect.height);
  const light = isLightTheme(theme);
  ctx.fillStyle = block ? block.fill : tint;
  ctx.strokeStyle = focused ? '#007c99' : block ? block.edge : light ? '#A2B0C2' : (custom ? '#6c8a9c' : '#444');
  ctx.lineWidth = block ? 1.6 : light ? 1.25 : 1;
  // 保留缩小时的快速矩形路径。
  if ((light || block) && size >= 12 && typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    const radius = blockRadius(theme, size);
    // Draw the raised face inside the existing footprint, before symbols and pins.
    const depth = theme === 'candy' && size >= 20 ? Math.min(5, size * 0.075) : 0;
    if (depth) {
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
      ctx.fillStyle = block.edge;
      ctx.fill();
      ctx.fillStyle = block.fill;
      ctx.beginPath();
    }
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height - depth, radius);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  }
}

function drawCandyDeviceShell(ctx, rect, focused) {
  drawBlockShell(ctx, rect, 'candy', blockPalette('candy').input, null, false, focused);
}

function drawComponent(ctx, component, view, evaluation, definitionOptions = {}) {
  const rect = componentScreenBounds(component, view, { definitions: definitionOptions.definitions });
  if (isDevice(component)) return drawDeviceSymbol(ctx, rect, component, evaluation, drawCandyDeviceShell);
  const size = Math.min(rect.width, rect.height);
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;

  const theme = currentTheme();
  const light = isLightTheme(theme);
  const palette = blockPalette(theme);
  let block = palette?.logic;
  let tint = light ? '#F4F8FF' : 'rgba(255,255,255,0.035)';
  switch (component.type) {
    case 'CONST1': block = palette?.input; tint = light ? '#EBFAF2' : '#24382b'; break;
    case 'TOGGLE': block = palette?.input; tint = light ? '#EBFAF2' : '#2a3140'; break;
    case 'TOGGLE4': block = palette?.input; if (light) tint = '#EBFAF2'; break;
    case 'BUTTON': block = palette?.input; tint = light ? '#EBFAF2' : (component.on ? '#2f4636' : '#26332a'); break;
    case 'CLOCK': block = palette?.timing; tint = light ? '#FFF9DF' : '#2b3345'; break;
    case 'DELAY': block = palette?.timing; if (light) tint = '#FFF9DF'; break;
    case 'LAMP':
    case 'LAMP4': block = palette?.output; tint = light ? '#FFF5E7' : '#322e24'; break;
    case 'ROM': block = palette?.memory; tint = light ? '#F6F1FF' : '#181c22'; break;
    case 'TONE_GENERATOR':
    case 'BUZZER': block = palette?.output; tint = light ? '#FFF5E7' : '#181c22'; break;
    case 'CUSTOM': block = palette?.custom; tint = light ? '#F1F2FF' : '#252c33'; break;
    case 'PLUG4': block = palette?.adapter; break;
    default:
      if (isDisplayType(component.type) || isLedDisplayType(component.type)) {
        block = palette?.output;
        tint = light ? '#FFF5E7' : (isDisplayType(component.type) ? '#19232d' : '#141416');
      }
  }
  drawBlockShell(ctx, rect, theme, block, tint, component.type === 'CUSTOM');

  if (component.type === 'CUSTOM') {
    const definition = componentDefinition(component, definitionOptions.definitions);
    if (definition && definition.icon &&
        drawComponentIcon(ctx, definition.icon, rect, component.rotation || 0, definition.iconBadge)) {
      return;
    }
    const label = definition ? definition.name : component.definitionId || 'CUSTOM';
    drawComponentName(ctx, label, rect);
    return;
  }

  if (component.type === 'TOGGLE4' || component.type === 'LAMP4') {
    // 默认左上角标记 bit0 一端；图纸和操作面板共用，随元件旋转。
    const localToWorld = component.type === 'TOGGLE4' ? toggle4SwitchWorld : lamp4LightWorld;
    const marker = worldToScreen(localToWorld(component, { x: 2, y: 2 }), view);
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, 0.8 * view.scale, 0, Math.PI * 2);
    ctx.fillStyle = themeColor('#dce8ef', '#253041');
    ctx.fill();
  }

  if (component.type === 'CONST1') {
    ctx.fillStyle = themeColor('#d9f2df', '#155729');
    ctx.font = 'bold ' + Math.max(9, Math.round(size * 0.55)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', centerX, centerY);
  } else if (component.type === 'TOGGLE4') {
    const scale = view.scale;
    for (const item of TOGGLE4_SWITCHES) {
      const center = worldToScreen(toggle4SwitchWorld(component, item), view);
      const on = Boolean(component.bits && component.bits[item.index]);
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate((component.rotation || 0) * Math.PI / 2);
      ctx.fillStyle = on ? themeColor('#ffd54f', '#FFB425', '#FFCB55') : themeColor('#3b3b3b', '#64748B', '#25463C');
      ctx.strokeStyle = themeColor('#9a9a9a', '#637285', polarBlocks.input.ink);
      ctx.lineWidth = Math.max(0.5, scale * 0.15);
      ctx.fillRect(-item.halfWidth * scale, -item.halfHeight * scale,
        item.halfWidth * 2 * scale, item.halfHeight * 2 * scale);
      ctx.strokeRect(-item.halfWidth * scale, -item.halfHeight * scale,
        item.halfWidth * 2 * scale, item.halfHeight * 2 * scale);
      ctx.fillStyle = on ? '#1b1b1b' : themeColor('#dddddd', '#FFFFFF');
      ctx.font = 'bold ' + (2.7 * scale) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(on ? '1' : '0', 0, 0);
      ctx.restore();
    }
  } else if (component.type === 'TOGGLE') {
    const radius = size * TOGGLE_SWITCH_RADIUS_RATIO;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.fillStyle = component.on ? themeColor('#ffd54f', '#FFB425', '#FFCB55') : themeColor('#3b3b3b', '#64748B', '#25463C');
    ctx.fill();
    ctx.strokeStyle = themeColor('#9a9a9a', '#637285', polarBlocks.input.ink);
    ctx.lineWidth = Math.max(1, size * 0.035);
    ctx.stroke();
    ctx.fillStyle = component.on ? '#1b1b1b' : themeColor('#dddddd', '#FFFFFF');
    ctx.font = 'bold ' + Math.max(8, Math.round(size * 0.32)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(component.on ? '1' : '0', centerX, centerY);
  } else if (component.type === 'BUTTON') {
    const radius = size * TOGGLE_SWITCH_RADIUS_RATIO;
    const on = Boolean(component.on);
    // 按下时内圈变小、下沉并变为绿色，形成与松开的明显对比。
    const innerRadius = radius * (on ? 0.58 : 0.7);
    const innerY = centerY + (on ? radius * 0.08 : 0);
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#232323';
    ctx.fill();
    ctx.strokeStyle = on ? '#8fe3a5' : themeColor('#8a8a8a', '#68737D');
    ctx.lineWidth = Math.max(1, size * 0.045);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(centerX, innerY, innerRadius, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#59d17c' : '#3b3b3b';
    ctx.fill();
    ctx.strokeStyle = on ? '#2f7a45' : '#666666';
    ctx.lineWidth = Math.max(1, size * 0.03);
    ctx.stroke();
    ctx.fillStyle = on ? '#10361c' : themeColor('#dddddd', '#FFFFFF');
    ctx.font = 'bold ' + Math.max(8, Math.round(size * 0.32)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(on ? '1' : '0', centerX, innerY);
  } else if (component.type === 'CLOCK') {
    const on = Boolean(component.on);
    const amplitude = size * 0.15;
    const left = centerX - size * 0.28;
    const right = centerX + size * 0.28;
    const mid = centerY + size * 0.035;
    ctx.save();
    ctx.strokeStyle = on ? themeColor('#ffd54f', '#995400', '#FFCB55') : themeColor('#9aa9b8', '#526278', polarBlocks.timing.ink);
    ctx.lineWidth = Math.max(1, size * 0.06);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(left, mid + amplitude);
    ctx.lineTo(left + (right - left) * 0.18, mid + amplitude);
    ctx.lineTo(left + (right - left) * 0.18, mid - amplitude);
    ctx.lineTo(left + (right - left) * 0.5, mid - amplitude);
    ctx.lineTo(left + (right - left) * 0.5, mid + amplitude);
    ctx.lineTo(left + (right - left) * 0.82, mid + amplitude);
    ctx.lineTo(left + (right - left) * 0.82, mid - amplitude);
    ctx.lineTo(right, mid - amplitude);
    ctx.stroke();
    ctx.fillStyle = on ? themeColor('#ffd54f', '#995400', '#FFCB55') : themeColor('#dddddd', '#384255', polarBlocks.timing.ink);
    ctx.font = 'bold ' + Math.max(7, Math.round(size * 0.2)) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CLK', centerX, centerY + size * 0.32);
    ctx.fillStyle = themeColor('#d2e6ff', '#294979');
    ctx.font = 'bold ' + Math.max(7, Math.round(size * 0.27)) + 'px monospace';
    ctx.textAlign = 'right';
    const topRightText = component.displayMode === 'frequency'
      ? formatActualClockHz(definitionOptions.clockActualHz?.(component.id) ?? 0)
      : String(definitionOptions.clockPulseCount?.(component.id) ?? 0);
    ctx.fillText(topRightText, rect.x + rect.width - size * 0.06, rect.y + size * 0.18, size * 0.88);
    ctx.restore();
  } else if (component.type === 'LAMP4') {
    for (const item of LAMP4_LIGHTS) {
      const center = worldToScreen(lamp4LightWorld(component, item), view);
      const on = evaluation?.pinValue?.[component.id + ':in' + item.index] === 1;
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, item.radius * view.scale, 0, Math.PI * 2);
      ctx.fillStyle = on ? themeColor('#ffe066', '#FFC237') : themeColor('#2b2b2b', '#CAD2D9', '#49372C');
      ctx.fill();
      ctx.strokeStyle = on ? themeColor('#fff3b0', '#F59E0B') : (block?.ink ?? '#777');
      ctx.lineWidth = Math.max(0.5, view.scale * 0.15);
      ctx.stroke();
      ctx.restore();
    }
  } else if (component.type === 'LAMP') {
    const on = Boolean(evaluation && evaluation.lampOn && evaluation.lampOn[component.id]);
    ctx.save();
    if (on) {
      ctx.shadowColor = light ? '#FFC237' : '#ffe066';
      ctx.shadowBlur = size * (light ? 0.33 : theme === 'polar' ? 0.22 : 0.7);
    }
    ctx.beginPath();
    ctx.arc(centerX, centerY, size * 0.27, 0, Math.PI * 2);
    ctx.fillStyle = on ? themeColor('#ffe066', '#FFC237') : themeColor('#2b2b2b', '#CAD2D9', '#49372C');
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(centerX, centerY, size * 0.27, 0, Math.PI * 2);
    ctx.strokeStyle = on ? themeColor('#fff3b0', '#F59E0B') : (block?.ink ?? '#777');
    ctx.lineWidth = Math.max(1, size * 0.035);
    ctx.stroke();
  } else if (isDisplayType(component.type)) {
    drawDisplayBody(ctx, rect, component, view.scale);
  } else if (isLedDisplayType(component.type)) {
    drawLedDisplay(ctx, rect, component, evaluation, view.scale);
  } else if (component.type === 'ROM') {
    drawRomSymbol(ctx, rect, component, evaluation, view.scale);
  } else if (component.type === 'TONE_GENERATOR') {
    drawToneGeneratorSymbol(ctx, rect, component, evaluation, view.scale);
  } else if (component.type === 'BUZZER') {
    drawBuzzerSymbol(ctx, rect, component, evaluation, view.scale,
      definitionOptions.animTime, Boolean(definitionOptions.paused));
  } else if (component.type === 'PLUG4') {
    drawPlug4Symbol(ctx, centerX, centerY, size, component.rotation || 0,
      definitionOptions.plugWireColor || null,
      definitionOptions.plugWireReversed === true, view.scale);
  } else {
    drawGateSymbol(ctx, component.type, centerX, centerY, size, component.rotation || 0);
  }
}

// 操作面板复用图纸的元件外观：把元件世界坐标适配到给定槽位矩形。
// rect 使用 canvas 本地坐标；返回的 view 可用于定位旋转后的四路操作点。
export function componentPreviewProjection(component, rect, definitions) {
  if (!component || !rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  const bounds = componentBounds(component, definitions);
  if (!bounds || !(bounds.w > 0) || !(bounds.h > 0)) return null;
  const scale = Math.min(rect.width / bounds.w, rect.height / bounds.h);
  return {
    scale,
    bounds,
    view: {
      scale,
      pan: {
        x: rect.x + rect.width / 2 - (bounds.x + bounds.w / 2) * scale,
        y: rect.y + rect.height / 2 - (bounds.y + bounds.h / 2) * scale
      }
    }
  };
}

export function drawComponentPreview(ctx, rect, component, evaluation, definitions) {
  const projection = componentPreviewProjection(component, rect, definitions);
  if (!projection) return null;
  drawComponent(ctx, component, projection.view, evaluation, { definitions });
  return projection;
}

// 管脚形状：IN 空心圆，OUT 实心方块；形状本身表达方向，不依赖颜色。
function drawPinShape(ctx, world, view, defOrDir, high, solidPassive = false) {
  const point = worldToScreen(world, view);
  // Only the painted radius changes. Keep zoom thresholds and hit tests independent.
  const light = isLightTheme();
  const radius = light ? (view.scale < 3 ? 3 : 3.5) : PIN_RADIUS;
  const color = high ? canvasPalette.high : themeColor('#e2e2e2', '#64748B', '#93A1A1');
  const dir = typeof defOrDir === 'string' ? defOrDir : defOrDir && defOrDir.dir;
  const passive = typeof defOrDir === 'object' && defOrDir ? Boolean(defOrDir.passive) : false;
  ctx.save();
  if (dir === 'in' || dir === 'passive' || passive) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = high || (passive && solidPassive) ? color : canvasPalette.background;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = light ? 1.5 : PIN_STROKE_WIDTH;
    ctx.stroke();
  } else {
    const half = radius;
    ctx.fillStyle = color;
    ctx.fillRect(point.x - half, point.y - half, half * 2, half * 2);
  }
  ctx.restore();
}

// 管脚名按所在封装边的法向显示：左右边横向、上下边竖向，并以管脚点位为中心对齐。
// 返回屏幕锚点、旋转角、绘制对齐方式，以及用于命中测试的轴对齐包围盒。
function pinLabelLayout(component, def, view, definitions, textWidth) {
  const world = pinWorld(component, def.id, definitions);
  const point = worldToScreen(world, view);
  const bounds = componentBounds(component, definitions);
  const side = pinDisplaySide(component, def, world, bounds);
  let x = point.x;
  let y = point.y;
  let angle = 0;
  let align = 'left';
  let rect;
  if (side === 'left') {
    x = point.x - PIN_LABEL_GAP;
    align = 'right';
    rect = {
      x: x - textWidth - PIN_LABEL_PAD,
      y: y - PIN_LABEL_HEIGHT / 2 - PIN_LABEL_PAD,
      width: textWidth + PIN_LABEL_PAD * 2,
      height: PIN_LABEL_HEIGHT + PIN_LABEL_PAD * 2
    };
  } else if (side === 'right') {
    x = point.x + PIN_LABEL_GAP;
    align = 'left';
    rect = {
      x: x - PIN_LABEL_PAD,
      y: y - PIN_LABEL_HEIGHT / 2 - PIN_LABEL_PAD,
      width: textWidth + PIN_LABEL_PAD * 2,
      height: PIN_LABEL_HEIGHT + PIN_LABEL_PAD * 2
    };
  } else if (side === 'top') {
    // 向上伸出：旋转 -90°，文字沿旋转后的 +x 方向从锚点向上延伸。
    y = point.y - PIN_LABEL_GAP;
    angle = -Math.PI / 2;
    align = 'left';
    rect = {
      x: x - PIN_LABEL_HEIGHT / 2 - PIN_LABEL_PAD,
      y: y - textWidth - PIN_LABEL_PAD,
      width: PIN_LABEL_HEIGHT + PIN_LABEL_PAD * 2,
      height: textWidth + PIN_LABEL_PAD * 2
    };
  } else {
    // 向下伸出：仍旋转 -90° 保持文字方向一致，改用右对齐从锚点向下延伸。
    y = point.y + PIN_LABEL_GAP;
    angle = -Math.PI / 2;
    align = 'right';
    rect = {
      x: x - PIN_LABEL_HEIGHT / 2 - PIN_LABEL_PAD,
      y: y - PIN_LABEL_PAD,
      width: PIN_LABEL_HEIGHT + PIN_LABEL_PAD * 2,
      height: textWidth + PIN_LABEL_PAD * 2
    };
  }
  return {
    x,
    y,
    angle,
    align,
    baseline: 'middle',
    side,
    rect
  };
}

// 取管脚实际显示边；委托给共享几何函数保持与标注方向一致。
function pinDisplaySide(component, def, world, bounds) {
  return pinOutwardSide(component, def, world, bounds);
}

function drawPinLabel(ctx, entry) {
  const layout = entry.layout;
  ctx.save();
  ctx.fillStyle = themeColor('#b9cbd5', '#4D6070');
  ctx.font = PIN_LABEL_FONT;
  ctx.translate(layout.x, layout.y);
  ctx.rotate(layout.angle);
  ctx.textAlign = layout.align;
  ctx.textBaseline = layout.baseline;
  ctx.fillText(entry.text, 0, 0);
  ctx.restore();
}

// 缩放后相邻管脚名可能互相覆盖；一旦可见标签发生重叠就整体隐藏，只在悬停该管脚时显示。
function pinLabelsOverlap(entries, width, height) {
  if (entries.length < 2) {
    return false;
  }
  const hasViewport = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  const visible = hasViewport
    ? entries.filter(function (entry) {
      const rect = entry.layout.rect;
      return rect.x + rect.width > 0 && rect.x < width && rect.y + rect.height > 0 && rect.y < height;
    })
    : entries;
  if (visible.length < 2) {
    return false;
  }
  const sorted = visible.slice().sort(function (a, b) {
    return a.layout.rect.x - b.layout.rect.x;
  });
  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i].layout.rect;
    const aRight = a.x + a.width;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j].layout.rect;
      if (b.x >= aRight) break;
      if (a.y < b.y + b.height && a.y + a.height > b.y) {
        return true;
      }
    }
  }
  return false;
}

function drawPins(ctx, state, view, definitions, hoverPin, width, height, previewValues, floatingValues, viewport, insertedPlugIds, forceHideLabels = false) {
  const labels = [];
  const solidPins = [];
  ctx.save();
  ctx.font = PIN_LABEL_FONT;
  for (const componentId of Object.keys(state.components)) {
    const component = state.components[componentId];
    if (viewport && !boundsVisible(componentBounds(component, definitions), viewport)) {
      continue;
    }
    const defs = componentPins(component, definitions) || [];
    for (const def of defs) {
      if (def.width === 4) continue;
      const world = pinWorld(component, def.id, definitions);
      const high = previewValues ? previewValues[def.id] === 1 : Boolean(floatingValues?.pinHigh(componentId, def.id, def.dir));
      const solidPassive = Boolean(component.type === PLUG4_TYPE && insertedPlugIds && insertedPlugIds.has(componentId));
      if (solidPassive) {
        solidPins.push({ world, def, high });
      } else {
        const dimmedTonePin = component.type === 'TONE_GENERATOR' && (
          (def.id[0] === 't' && !component.externalTone) ||
          (def.id[0] === 'v' && !component.externalVolume)
        );
        if (dimmedTonePin) {
          ctx.save();
          ctx.globalAlpha = 0.35;
          drawPinShape(ctx, world, view, def, high, false);
          ctx.restore();
        } else {
          drawPinShape(ctx, world, view, def, high, false);
        }
      }
      if (component.type !== 'CUSTOM' || !def.label) {
        continue;
      }
      const textWidth = ctx.measureText(def.label).width;
      const layout = pinLabelLayout(component, def, view, definitions, textWidth);
      if (previewValues) {
        drawPreviewPinValue(ctx, worldToScreen(world, view), layout.side, previewValues[def.id]);
      }
      labels.push({
        componentId,
        pinId: def.id,
        text: def.label,
        layout
      });
    }
  }
  // 已接 4 位线的插头圆点最后绘制，保证直接插入元件时不被他方空心脚覆盖。
  for (const item of solidPins) {
    drawPinShape(ctx, item.world, view, item.def, item.high, true);
  }
  ctx.restore();
  const hideAll = forceHideLabels || pinLabelsOverlap(labels, width, height);
  for (const entry of labels) {
    const hovered = Boolean(hoverPin &&
      hoverPin.componentId === entry.componentId &&
      hoverPin.pinId === entry.pinId);
    if (hideAll && !hovered) {
      continue;
    }
    drawPinLabel(ctx, entry);
  }
  return hideAll;
}

function drawPreviewPinValue(ctx, point, side, bit) {
  const inward = PIN_VALUE_INWARD[side];
  const inset = PIN_LABEL_GAP + PIN_LABEL_HEIGHT / 2;
  const x = point.x + inward.x * inset;
  const y = point.y + inward.y * inset;
  const value = bit === null ? '—' : bit === 1 ? '1' : '0';
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 2;
  ctx.strokeStyle = themeColor('#252c33', '#FFFFFF');
  ctx.strokeText(value, x, y);
  ctx.fillStyle = bit === 1 ? canvasPalette.high : themeColor('#e2e2e2', '#64748B', '#93A1A1');
  ctx.fillText(value, x, y);
  ctx.restore();
}

function drawPinHover(ctx, view, pin) {
  if (!pin || !pin.point) {
    return;
  }
  const point = worldToScreen(pin.point, view);
  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 9, 0, Math.PI * 2);
  ctx.strokeStyle = canvasPalette.preview;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function portAnnotationSide(annotation, point, view) {
  if (annotation && PORT_SIDE_NORMAL[annotation.side]) {
    return annotation.side;
  }
  if (annotation && annotation.center) {
    const center = worldToScreen(annotation.center, view);
    const vx = point.x - center.x;
    const vy = point.y - center.y;
    if (Math.hypot(vx, vy) > 0.5) {
      if (Math.abs(vx) >= Math.abs(vy)) {
        return vx < 0 ? 'left' : 'right';
      }
      return vy < 0 ? 'top' : 'bottom';
    }
  }
  return 'top';
}

function resolveSideBadgeStack(entries) {
  if (entries.length < 2) return;
  const byX = entries.slice().sort(function (a, b) {
    return a.badgeX - b.badgeX || a.point.y - b.point.y;
  });
  const xGroups = [];
  for (const entry of byX) {
    const left = entry.badgeX - 2;
    const right = entry.badgeX + entry.badgeWidth + 2;
    const last = xGroups[xGroups.length - 1];
    if (last && left < last.maxRight) {
      last.items.push(entry);
      if (right > last.maxRight) last.maxRight = right;
    } else {
      xGroups.push({ items: [entry], maxRight: right });
    }
  }
  const step = PORT_BADGE_HEIGHT + PORT_BADGE_GAP_Y;
  for (const group of xGroups) {
    if (group.items.length < 2) continue;
    group.items.sort(function (a, b) {
      return a.point.y - b.point.y || a.point.x - b.point.x ||
        String(a.annotation.id || '').localeCompare(String(b.annotation.id || ''));
    });
    const clusters = [];
    for (const item of group.items) {
      clusters.push({ items: [item], sumY: item.point.y });
      while (clusters.length >= 2) {
        const curr = clusters[clusters.length - 1];
        const prev = clusters[clusters.length - 2];
        const prevBottom = prev.sumY / prev.items.length + ((prev.items.length - 1) * step) / 2;
        const currTop = curr.sumY / curr.items.length - ((curr.items.length - 1) * step) / 2;
        if (prevBottom + step > currTop + 1e-6) {
          prev.items.push(...curr.items);
          prev.sumY += curr.sumY;
          clusters.pop();
        } else {
          break;
        }
      }
    }
    for (const cluster of clusters) {
      const n = cluster.items.length;
      const topCenter = cluster.sumY / n - ((n - 1) * step) / 2;
      for (let i = 0; i < n; i += 1) {
        const entry = cluster.items[i];
        entry.badgeCenterY = topCenter + i * step;
        entry.badgeY = entry.badgeCenterY - entry.badgeHeight / 2;
      }
    }
  }
}

function resolveVerticalTierStack(entries, side) {
  if (entries.length < 2) return;
  const sorted = entries.slice().sort(function (a, b) {
    return a.point.x - b.point.x || a.point.y - b.point.y ||
      String(a.annotation.id || '').localeCompare(String(b.annotation.id || ''));
  });
  const placed = [];
  const tierStep = PORT_BADGE_HEIGHT + PORT_BADGE_TIER_GAP;
  const padX = PORT_BADGE_GAP_X / 2;
  for (const entry of sorted) {
    const baseY = entry.badgeY;
    const x0 = entry.badgeX - padX;
    const x1 = entry.badgeX + entry.badgeWidth + padX;
    let tier = 0;
    let y = baseY;
    while (true) {
      y = side === 'top' ? baseY - tier * tierStep : baseY + tier * tierStep;
      const y0 = y - 1;
      const y1 = y + entry.badgeHeight + 1;
      const collides = placed.some(function (rect) {
        return x0 < rect.x1 && x1 > rect.x0 && y0 < rect.y1 && y1 > rect.y0;
      });
      if (!collides) break;
      tier += 1;
    }
    entry.badgeY = y;
    entry.badgeCenterY = y + entry.badgeHeight / 2;
    placed.push({ x0, x1, y0: y - 1, y1: y + entry.badgeHeight + 1 });
  }
}

function buildPortLeaderPoints(entry) {
  const { point, dx, dy, ringRadius, leadDist, badgeX, badgeY, badgeWidth, badgeHeight, badgeCenterY } = entry;
  if (dx !== 0) {
    const start = { x: point.x + dx * ringRadius, y: point.y };
    const end = { x: dx < 0 ? badgeX + badgeWidth : badgeX, y: badgeCenterY };
    if (Math.abs(badgeCenterY - point.y) <= 0.5) {
      return [start, end];
    }
    const stub = Math.min(8, Math.max(4, (leadDist - ringRadius) * 0.4));
    const elbowX = point.x + dx * (ringRadius + stub);
    return [start, { x: elbowX, y: point.y }, end];
  }
  const start = { x: point.x, y: point.y + dy * ringRadius };
  const end = { x: point.x, y: dy < 0 ? badgeY + badgeHeight : badgeY };
  return [start, end];
}

export function layoutPortAnnotations(annotations, view, ctx) {
  if (!annotations || annotations.length === 0) {
    return [];
  }
  const showPinLabels = Boolean(view && Number.isFinite(view.scale) && view.scale >= PIN_MIN_SCALE);
  const layouts = [];
  const bySide = { left: [], right: [], top: [], bottom: [] };
  ctx.save();
  for (const annotation of annotations) {
    if (!annotation) continue;
    const point = worldToScreen(annotation.point, view);
    const side = portAnnotationSide(annotation, point, view);
    const normal = PORT_SIDE_NORMAL[side];
    const text = (annotation.direction === 'in' ? 'IN ' : 'OUT ') + annotation.name;
    ctx.font = PORT_BADGE_FONT;
    const textWidth = ctx.measureText(text).width;
    let pinLabelWidth = 0;
    if (showPinLabels && annotation.pinLabel) {
      ctx.font = PIN_LABEL_FONT;
      pinLabelWidth = ctx.measureText(annotation.pinLabel).width;
    }
    const badgeWidth = textWidth + PORT_BADGE_PAD_X * 2;
    const badgeHeight = PORT_BADGE_HEIGHT;
    const leadDist = Math.max(
      PORT_RING_RADIUS + PORT_BASE_LEAD,
      pinLabelWidth > 0 ? PIN_LABEL_GAP + pinLabelWidth + 8 : 0
    );
    let badgeX;
    let badgeY;
    if (side === 'left') {
      badgeX = point.x - leadDist - badgeWidth;
      badgeY = point.y - badgeHeight / 2;
    } else if (side === 'right') {
      badgeX = point.x + leadDist;
      badgeY = point.y - badgeHeight / 2;
    } else if (side === 'top') {
      badgeX = point.x - badgeWidth / 2;
      badgeY = point.y - leadDist - badgeHeight;
    } else {
      badgeX = point.x - badgeWidth / 2;
      badgeY = point.y + leadDist;
    }
    const entry = {
      annotation,
      point,
      side,
      dx: normal.x,
      dy: normal.y,
      text,
      color: annotation.direction === 'in' ? canvasPalette.preview : canvasPalette.high,
      ringRadius: PORT_RING_RADIUS,
      leadDist,
      badgeWidth,
      badgeHeight,
      badgeX,
      badgeY,
      badgeCenterX: badgeX + badgeWidth / 2,
      badgeCenterY: badgeY + badgeHeight / 2,
      halfExtentAlongDirection: Math.abs(normal.x) * badgeWidth / 2 + Math.abs(normal.y) * badgeHeight / 2,
      leaderPoints: null
    };
    layouts.push(entry);
    bySide[side].push(entry);
  }
  ctx.restore();
  resolveSideBadgeStack(bySide.left);
  resolveSideBadgeStack(bySide.right);
  resolveVerticalTierStack(bySide.top, 'top');
  resolveVerticalTierStack(bySide.bottom, 'bottom');
  for (const entry of layouts) {
    entry.leaderPoints = buildPortLeaderPoints(entry);
  }
  return layouts;
}

export function portAnnotationLayout(annotation, view, ctx) {
  return layoutPortAnnotations([annotation], view, ctx)[0] || null;
}

export function hitPortAnnotation(annotations, view, screen, ctx) {
  const layouts = layoutPortAnnotations(annotations, view, ctx);
  for (let index = layouts.length - 1; index >= 0; index -= 1) {
    const layout = layouts[index];
    if (screen.x >= layout.badgeX - 2 &&
        screen.x <= layout.badgeX + layout.badgeWidth + 2 &&
        screen.y >= layout.badgeY - 2 &&
        screen.y <= layout.badgeY + layout.badgeHeight + 2) {
      return layout.annotation;
    }
    const dist = Math.hypot(screen.x - layout.point.x, screen.y - layout.point.y);
    if (dist <= layout.ringRadius + 3) {
      return layout.annotation;
    }
  }
  return null;
}

export function hitPortAnnotationLabel(annotations, view, screen, ctx) {
  const layouts = layoutPortAnnotations(annotations, view, ctx);
  for (let index = layouts.length - 1; index >= 0; index -= 1) {
    const layout = layouts[index];
    if (screen.x >= layout.badgeX - 2 &&
        screen.x <= layout.badgeX + layout.badgeWidth + 2 &&
        screen.y >= layout.badgeY - 2 &&
        screen.y <= layout.badgeY + layout.badgeHeight + 2) {
      return layout.annotation;
    }
  }
  return null;
}

function drawPortAnnotationAnchorAndLeader(ctx, layout, emphasized, selected, high) {
  const activeColor = selected ? canvasPalette.accent : layout.color;
  ctx.save();
  if (emphasized) {
    ctx.shadowColor = activeColor;
    ctx.shadowBlur = 10;
  } else if (high) {
    ctx.shadowColor = canvasPalette.high;
    ctx.shadowBlur = 6;
  }
  ctx.beginPath();
  ctx.arc(layout.point.x, layout.point.y, layout.ringRadius, 0, Math.PI * 2);
  ctx.strokeStyle = activeColor;
  ctx.lineWidth = emphasized ? 3 : high ? 2.5 : 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(layout.point.x, layout.point.y, 2, 0, Math.PI * 2);
  ctx.fillStyle = selected ? canvasPalette.accent : high ? canvasPalette.high : layout.color;
  ctx.fill();

  const pts = layout.leaderPoints;
  if (pts && pts.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i += 1) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (emphasized) {
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = themeColor('rgba(18,24,28,0.85)', 'rgba(255,255,255,0.95)');
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.restore();
    }
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = emphasized ? 2.25 : high ? 1.75 : 1.25;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPortAnnotationBadge(ctx, layout, emphasized, selected, high) {
  const highBorderColor = layout.annotation.direction === 'in' ? themeColor('#38b6ff', '#064681') : canvasPalette.high;
  ctx.save();
  if (high) {
    // 内芯缩进 2px，与外框之间留出约 1px 透明隔缝，使蓝边/黄边都清晰可见。
    const inset = 2;
    ctx.shadowColor = selected ? canvasPalette.accent : canvasPalette.high;
    ctx.shadowBlur = emphasized ? 10 : 8;
    roundedRectPath(ctx, layout.badgeX + inset, layout.badgeY + inset,
      Math.max(2, layout.badgeWidth - inset * 2),
      Math.max(2, layout.badgeHeight - inset * 2), 2.5);
    ctx.fillStyle = canvasPalette.high;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fill();
    ctx.fillStyle = themeColor('#1b1608', '#FFFFFF');
    ctx.textAlign = 'center';
    ctx.fillText(layout.text, layout.badgeCenterX, layout.badgeCenterY + 0.5);
    roundedRectPath(ctx, layout.badgeX, layout.badgeY,
      layout.badgeWidth, layout.badgeHeight, 4);
    ctx.strokeStyle = selected ? themeColor('#fff4cc', '#603B00') : highBorderColor;
    ctx.lineWidth = emphasized ? 2 : 1.5;
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (emphasized) {
    ctx.shadowColor = selected ? canvasPalette.accent : layout.color;
    ctx.shadowBlur = 10;
  }
  roundedRectPath(ctx, layout.badgeX, layout.badgeY,
    layout.badgeWidth, layout.badgeHeight, 4);
  ctx.fillStyle = selected
    ? themeColor('rgba(80,66,30,0.96)', '#FFF4CC')
    : emphasized ? themeColor('rgba(26,36,44,0.98)', '#FFFFFF') : themeColor('rgba(18,24,28,0.92)', '#F8FAFC');
  ctx.fill();
  ctx.strokeStyle = selected ? canvasPalette.accent : layout.color;
  ctx.lineWidth = emphasized ? 2 : 1;
  ctx.stroke();
  ctx.fillStyle = selected ? themeColor('#fff1c1', '#704400') : layout.color;
  ctx.textAlign = 'center';
  ctx.fillText(layout.text, layout.badgeCenterX, layout.badgeCenterY + 0.5);
  ctx.restore();
}

function drawPortAnnotations(ctx, view, annotations, selectedPortId, hoverPin, hoverPortId, floatingValues) {
  const layouts = layoutPortAnnotations(annotations, view, ctx);
  if (layouts.length === 0) {
    return;
  }
  const normal = [];
  const emphasized = [];
  for (const layout of layouts) {
    const ann = layout.annotation;
    const high = Boolean(floatingValues?.portHigh(ann));
    const selected = Boolean(selectedPortId && ann.id === selectedPortId);
    const hovered = Boolean(
      (hoverPortId && ann.id === hoverPortId) ||
      (hoverPin && ann.componentId && ann.pinId &&
        hoverPin.componentId === ann.componentId && hoverPin.pinId === ann.pinId)
    );
    if (selected || hovered) {
      emphasized.push({ layout, selected, high });
    } else {
      normal.push({ layout, high });
    }
  }
  ctx.save();
  ctx.font = PORT_BADGE_FONT;
  ctx.textBaseline = 'middle';
  for (const item of normal) {
    drawPortAnnotationAnchorAndLeader(ctx, item.layout, false, false, item.high);
  }
  for (const item of normal) {
    drawPortAnnotationBadge(ctx, item.layout, false, false, item.high);
  }
  for (const item of emphasized) {
    drawPortAnnotationAnchorAndLeader(ctx, item.layout, true, item.selected, item.high);
    drawPortAnnotationBadge(ctx, item.layout, true, item.selected, item.high);
  }
  ctx.restore();
}

// 4 位线选中时只沿带体两侧描边：butt 端帽不向两端延伸，也不画端面封口。
function drawBandSelectionStroke(ctx, view, geometry, color, lineWidth, offset) {
  if (!geometry) return;
  const { runs, twists } = geometry;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 4;
  for (const run of runs) {
    if (run.points.length < 2) continue;
    strokeWorldPath(ctx, view, bandRunOffsetPoints(run.points, offset, run.side));
    strokeWorldPath(ctx, view, bandRunOffsetPoints(run.points, offset, flipLaneSide(run.side)));
  }
  for (const twist of twists) {
    const { primary, secondary } = bandTwistCrossPoints(twist, offset);
    strokeWorldPath(ctx, view, primary);
    strokeWorldPath(ctx, view, secondary);
  }
  ctx.restore();
}

function drawWireErrorHighlight(ctx, state, view, errorHighlight, wireBridges, viewport) {
  if (!errorHighlight || !Array.isArray(errorHighlight.wireIds) || errorHighlight.wireIds.length === 0) {
    return;
  }
  const scale = view.scale || 1;
  const bandWidth = Math.max(2, Math.min(4.5, scale * 1.1));
  const bandOffset = WIRE_GRID / 2 + bandWidth / (2 * scale);
  const haloColor = 'rgba(255, 77, 94, 0.35)';
  const coreColor = themeColor('#ff4d5e', '#BF182D');

  const ordinary = [];
  const bands = [];
  for (const wireId of errorHighlight.wireIds) {
    const wire = state.wires[wireId];
    if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) continue;
    if (!wireVisible(wire.points, viewport)) continue;
    if (isBandWire(wire)) {
      const geometry = bandBodyRuns(wire, state);
      if (geometry) bands.push(geometry);
    } else {
      ordinary.push({ id: wireId, wire });
    }
  }

  for (const item of ordinary) {
    strokePolyline(ctx, item.wire.points, view, haloColor, WIRE_WIDTH + 6, null, wireBridges.get(item.id));
  }
  for (const item of ordinary) {
    strokePolyline(ctx, item.wire.points, view, coreColor, WIRE_WIDTH + 1.5, null, wireBridges.get(item.id));
  }
  for (const geometry of bands) {
    drawBandSelectionStroke(ctx, view, geometry, haloColor, bandWidth + 4, bandOffset);
    drawBandSelectionStroke(ctx, view, geometry, coreColor, bandWidth, bandOffset);
  }

  // 突出问题 net 的悬空端与 T 接点，方便直接看到断点位置。
  ctx.save();
  for (const item of ordinary) {
    const { wire } = item;
    const ends = [
      { end: wire.endA, point: wire.points[0] },
      { end: wire.endB, point: wire.points[wire.points.length - 1] }
    ];
    for (const entry of ends) {
      if (!entry.end || !entry.point || !pointVisible(entry.point, viewport)) continue;
      if (entry.end.kind !== 'free' && entry.end.kind !== 'junction') continue;
      const screen = worldToScreen(entry.point, view);
      if (entry.end.kind === 'junction') {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = coreColor;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 6.2, 0, Math.PI * 2);
        ctx.fillStyle = haloColor;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = themeColor('#0f1318', '#FFFFFF');
        ctx.fill();
        ctx.strokeStyle = coreColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawSaveErrorPins(ctx, view, errorHighlight, viewport) {
  if (!errorHighlight || !Array.isArray(errorHighlight.pinPoints) || errorHighlight.pinPoints.length === 0) {
    return;
  }
  ctx.save();
  for (const point of errorHighlight.pinPoints) {
    if (!point || !pointVisible(point, viewport)) continue;
    const screen = worldToScreen(point, view);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 77, 94, 0.28)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 6.5, 0, Math.PI * 2);
    ctx.strokeStyle = themeColor('#ff4d5e', '#BF182D');
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawWireSelection(ctx, state, view, selection, oscillatingWires, wireBridges, pulse, viewport) {
  if (!selection) {
    return;
  }
  let ids = [];
  if (selection.kind === 'wire' && selection.id) {
    ids = [selection.id];
  } else if (selection.kind === 'multi' && Array.isArray(selection.wires)) {
    ids = selection.wires;
  }
  // 4 位线：2px 青色外沿紧贴带体外侧，中间留 1px 深色隔离缝（随缩放等比收放）。
  const scale = view.scale || 1;
  const bandCyanWidth = Math.max(1.5, Math.min(4, scale));
  const bandGapWidth = bandCyanWidth * 0.5;
  const bandHalf = WIRE_GRID / 2;
  const bandCyanOffset = bandHalf + (bandGapWidth + bandCyanWidth / 2) / scale;
  const bandGapOffset = bandHalf + bandGapWidth / 2 / scale;
  const visibleBandGeometries = [];
  for (const id of ids) {
    const wire = state.wires[id];
    if (!wire || !isBandWire(wire) || !wireVisible(wire.points, viewport)) continue;
    if (!Array.isArray(wire.points) || wire.points.length < 2) continue;
    visibleBandGeometries.push(bandBodyRuns(wire, state));
  }
  // 先画完所有外沿，避免后一条线的外沿盖住相邻选中线的隔线。
  function drawLayer(color, extraWidth) {
    for (const id of ids) {
      const wire = state.wires[id];
      if (!wire || isBandWire(wire) || !wireVisible(wire.points, viewport)) continue;
      const width = oscillatingWires.has(id) ? pulse.width : WIRE_WIDTH;
      strokePolyline(ctx, wire.points, view, color, width + extraWidth, null, wireBridges.get(id));
    }
  }
  function drawBandLayer(color, lineWidth, offset) {
    for (const geometry of visibleBandGeometries) {
      drawBandSelectionStroke(ctx, view, geometry, color, lineWidth, offset);
    }
  }
  drawLayer(canvasPalette.wireSelection, 6);
  drawBandLayer(canvasPalette.wireSelection, bandCyanWidth, bandCyanOffset);
  drawLayer(canvasPalette.background, 2);
  drawBandLayer(canvasPalette.background, bandGapWidth, bandGapOffset);
}

// 框选中的多个悬空端点亮橙色菱形手柄，与青色线身选中强区分，直观指示可一起拉伸的端点组。
function drawSelectedFreeEnds(ctx, state, view, selection, viewport) {
  const ends = selectedFreeEnds(state, selection);
  if (ends.length === 0) {
    return;
  }
  const scale = view && Number.isFinite(view.scale) ? view.scale : 1;
  const radius = Math.max(5, Math.min(8, WIRE_GRID * scale * 0.34));
  const fill = themeColor('#ff9f1c', '#EA580C', '#CB4B16');
  const border = themeColor('#fff3d6', '#ffffff', '#fdf6e3');
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.shadowColor = themeColor('rgba(255, 159, 28, 0.55)', 'rgba(234, 88, 12, 0.35)', 'rgba(203, 75, 22, 0.45)');
  ctx.shadowBlur = 5;
  for (const item of ends) {
    if (!item.point || !pointVisible(item.point, viewport)) {
      continue;
    }
    const point = worldToScreen(item.point, view);
    ctx.beginPath();
    ctx.moveTo(point.x, point.y - radius);
    ctx.lineTo(point.x + radius, point.y);
    ctx.lineTo(point.x, point.y + radius);
    ctx.lineTo(point.x - radius, point.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawOscillatingComponents(ctx, state, view, highlight, pulse, definitions) {
  if (!highlight) return;
  ctx.save();
  ctx.strokeStyle = pulse.color;
  ctx.lineWidth = pulse.width;
  for (const id of highlight.componentIds) {
    const component = state.components[id];
    if (!component) continue;
    const rect = componentScreenBounds(component, view, { definitions });
    // Outside the existing body/selection border: names and symbols stay clear.
    ctx.strokeRect(rect.x - 4, rect.y - 4, rect.width + 8, rect.height + 8);
  }
  ctx.restore();
}

function drawComponentSelection(ctx, state, view, selection, definitionOptions = {}) {
  if (!selection) {
    return;
  }
  let ids = [];
  if (selection.kind === 'component' && selection.id) {
    ids = [selection.id];
  } else if (selection.kind === 'multi' && Array.isArray(selection.components)) {
    ids = selection.components;
  }
  for (const id of ids) {
    const component = state.components[id];
    if (!component) {
      continue;
    }
    const rect = componentScreenBounds(component, view, { definitions: definitionOptions.definitions });
    ctx.save();
    ctx.strokeStyle = canvasPalette.accent;
    ctx.lineWidth = 3;
    ctx.shadowColor = canvasPalette.accent;
    ctx.shadowBlur = 8;
    if (currentTheme() !== 'dark') {
      roundedRectPath(ctx, rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2,
        blockPalette(currentTheme()) ? blockRadius(currentTheme(), Math.min(rect.width, rect.height)) + 1
          : Math.min(9, Math.min(rect.width, rect.height) * 0.19 + 1));
      ctx.stroke();
    } else {
      ctx.strokeRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
    }
    ctx.restore();
  }
}

function drawGhost(ctx, view, ghost, definitionOptions = {}) {
  if (!ghost) {
    return;
  }
  const rect = componentScreenBounds(ghost, view, { definitions: definitionOptions.definitions });
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = canvasPalette.preview;
  ctx.lineWidth = 1.5;
  ctx.fillStyle = themeColor('rgba(127,209,255,0.08)', 'rgba(25,118,185,0.08)');
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function drawHover(ctx, view, anchor) {
  if (!anchor) {
    return;
  }
  const point = worldToScreen(anchor, view);
  ctx.beginPath();
  ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
  ctx.strokeStyle = canvasPalette.preview;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = canvasPalette.preview;
  ctx.fill();
}

// 悬停在可拖拽的 4 位线端点上时显示圆圈提示，按下左键前即可判断能否拖动。
function drawEndpointHover(ctx, view, endpoint) {
  if (!endpoint || !endpoint.point) {
    return;
  }
  const scale = view && Number.isFinite(view.scale) ? view.scale : 1;
  const point = worldToScreen(endpoint.point, view);
  const radius = Math.max(4, Math.min(8, WIRE_GRID * scale * 0.3));
  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = themeColor('rgba(127,209,255,0.18)', 'rgba(25,118,185,0.18)');
  ctx.fill();
  ctx.strokeStyle = canvasPalette.preview;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function drawWireStart(ctx, view, point) {
  if (!point) {
    return;
  }
  const screen = worldToScreen(point, view);
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2);
  ctx.strokeStyle = canvasPalette.preview;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = canvasPalette.preview;
  ctx.fill();
}

function drawRubber(ctx, view, rubber) {
  if (!rubber || !rubber.points || rubber.points.length < 2) {
    return;
  }
  let color = themeColor('#8a8a8a', '#68737D');
  if (rubber.status === 'valid') {
    color = canvasPalette.wire;
  } else if (rubber.status === 'invalid') {
    color = canvasPalette.error;
  }
  strokePolyline(ctx, rubber.points, view, color, 2, [8, 6]);
}

// 拖动预览：整根候选折线用虚线画出；非法红色，自由悬空灰色。
function drawWireDrag(ctx, view, drag) {
  if (!drag || !drag.points || drag.points.length < 2) {
    return;
  }
  if (drag.band && drag.status === 'valid') {
    const cells = bandCellsForPoints(drag.points);
    if (cells) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      drawBandWire(ctx, view, cells, canvasPalette.wire, drag);
      ctx.restore();
      return;
    }
  }
  let color = canvasPalette.preview;
  if (drag.status === 'invalid') {
    color = canvasPalette.error;
  } else if (drag.status === 'free') {
    color = themeColor('#8a8a8a', '#68737D');
  }
  strokePolyline(ctx, drag.points, view, color, 2, [8, 6]);
  for (const branch of drag.branches || []) {
    strokePolyline(ctx, branch.points, view, color, 2, [8, 6]);
  }
}

// 批量悬空端点拉伸预览：4 位带线半透明显示，1 位线蓝色虚线；非法时全部红色虚线。
function drawMultiEndpointDrag(ctx, view, drag) {
  if (!drag || !Array.isArray(drag.wires) || drag.wires.length === 0) {
    return;
  }
  const invalid = drag.status === 'invalid';
  for (const wire of drag.wires) {
    const points = wire && wire.points;
    if (!points || points.length < 2) {
      continue;
    }
    if (!invalid && wire.band) {
      const cells = bandCellsForPoints(points);
      if (cells) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        drawBandWire(ctx, view, cells, canvasPalette.wire, wire);
        ctx.restore();
        continue;
      }
    }
    const color = invalid ? canvasPalette.error : canvasPalette.preview;
    strokePolyline(ctx, points, view, color, 2, [8, 6]);
    if (!invalid) {
      solidDot(ctx, points[0], view, color, 2.5);
      solidDot(ctx, points[points.length - 1], view, color, 2.5);
    }
  }
}

function drawPreview(ctx, view, preview) {
  if (!preview || !preview.points || preview.points.length === 0) {
    return;
  }
  if (preview.points.length === 1) {
    solidDot(ctx, preview.points[0], view, canvasPalette.preview, 3);
    return;
  }
  strokePolyline(ctx, preview.points, view, canvasPalette.preview, 2, [8, 6]);
  solidDot(ctx, preview.points[0], view, canvasPalette.preview, 3);
  solidDot(ctx, preview.points[preview.points.length - 1], view, canvasPalette.preview, 3);
}

// 框选矩形（屏幕坐标）：半透明填充 + 虚线边。
function drawMarquee(ctx, marquee) {
  if (!marquee) {
    return;
  }
  const x = Math.min(marquee.x1, marquee.x2);
  const y = Math.min(marquee.y1, marquee.y2);
  const width = Math.abs(marquee.x2 - marquee.x1);
  const height = Math.abs(marquee.y2 - marquee.y1);
  const deleting = marquee.status === 'delete';
  const copying = marquee.status === 'copy';
  ctx.save();
  ctx.fillStyle = deleting
    ? 'rgba(255, 107, 107, 0.08)'
    : copying
      ? 'rgba(255, 209, 102, 0.10)'
      : themeColor('rgba(127, 209, 255, 0.08)', 'rgba(25,118,185,0.08)');
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = deleting ? canvasPalette.error : copying ? canvasPalette.accent : canvasPalette.preview;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(x, y, width, height);
  ctx.restore();
}

// 多选整体拖动预览：目标位置的元件 ghost + 平移后的选中导线虚线。
function drawGroupDrag(ctx, view, groupDrag, definitionOptions = {}) {
  if (!groupDrag) {
    return;
  }
  for (const ghost of groupDrag.components || []) {
    drawGhost(ctx, view, ghost, { definitions: definitionOptions.definitions });
  }
  for (const wire of groupDrag.wires || []) {
    strokePolyline(ctx, wire.points, view, canvasPalette.preview, 2, [5, 4]);
  }
  for (const frame of groupDrag.frames || []) {
    drawFramePreview(ctx, view, frame);
  }
}

// 复制预览：目标位置的元件 ghost（合法蓝色、非法红色）。
function drawCopyGhost(ctx, view, ghost, definitionOptions = {}) {
  if (!ghost) {
    return;
  }
  const color = ghost.status === 'invalid' ? canvasPalette.error : canvasPalette.preview;
  const fill = ghost.status === 'invalid'
    ? 'rgba(255, 107, 107, 0.08)'
    : themeColor('rgba(127, 209, 255, 0.08)', 'rgba(25,118,185,0.08)');
  for (const component of ghost.components || []) {
    const rect = componentScreenBounds(component, view, { definitions: definitionOptions.definitions });
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.fillStyle = fill;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.restore();
  }
  for (const points of ghost.wires || []) {
    strokePolyline(ctx, points, view, color, 2, [5, 4]);
  }
  for (const frame of ghost.frames || []) {
    drawFramePreview(ctx, view, frame, color);
  }
}


function definitionPreviewGeometry(width, height, definition, zoom) {
  if (!definition || !definition.size) {
    return null;
  }
  const definitions = { definitions: { __preview__: definition } };
  const component = {
    id: '__preview__',
    type: 'CUSTOM',
    cx: 0,
    cy: 0,
    rotation: 0,
    definitionId: '__preview__'
  };
  const bounds = componentBounds(component, definitions);
  const padding = 28;
  const availableWidth = Math.max(1, width - padding * 2);
  const availableHeight = Math.max(1, height - padding * 2);
  const zoomFactor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const fitScale = Math.min(
    availableWidth / Math.max(1, bounds.w),
    availableHeight / Math.max(1, bounds.h)
  );
  const scale = Math.min(MAX_SCALE, fitScale * zoomFactor);
  const view = {
    scale,
    pan: {
      x: width / 2 - (bounds.x + bounds.w / 2) * scale,
      y: height / 2 - (bounds.y + bounds.h / 2) * scale
    }
  };
  return {
    definitions,
    component,
    bounds,
    view,
    fitScale,
    rect: {
      x: bounds.x * scale + view.pan.x,
      y: bounds.y * scale + view.pan.y,
      width: bounds.w * scale,
      height: bounds.h * scale
    }
  };
}

export function previewZoomBounds(width, height, definition) {
  const geometry = definitionPreviewGeometry(width, height, definition, 1);
  if (!geometry || !Number.isFinite(geometry.fitScale) || geometry.fitScale <= 0) {
    return { min: 0.1, max: 1 };
  }
  return {
    min: 0.1,
    max: Math.max(0.1, MAX_SCALE / geometry.fitScale)
  };
}

export function previewPortSlots(width, height, definition, zoom) {
  const geometry = definitionPreviewGeometry(width, height, definition, zoom);
  if (!geometry) {
    return [];
  }
  const rows = definition.size.rows;
  const cols = definition.size.cols;
  const ports = Array.isArray(definition.ports) ? definition.ports : [];
  const slots = [];
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const count = slotCount(rows, cols, side);
    for (let slot = 0; slot < count; slot += 1) {
      const offset = slotOffset(rows, cols, side, slot);
      if (!offset) continue;
      const point = worldToScreen(offset, geometry.view);
      const port = ports.find(function (item) {
        return item.side === side && item.slot === slot;
      });
      slots.push({
        side,
        slot,
        point,
        portId: port ? port.id : null
      });
    }
  }
  return slots;
}

export function previewPortLabelRects(width, height, definition, ctx, zoom) {
  const geometry = definitionPreviewGeometry(width, height, definition, zoom);
  if (!geometry) {
    return [];
  }
  const pins = componentPins(geometry.component, geometry.definitions) || [];
  const labels = [];
  ctx.save();
  ctx.font = PIN_LABEL_FONT;
  for (const pin of pins) {
    if (!pin.label) continue;
    const textWidth = ctx.measureText(pin.label).width;
    const layout = pinLabelLayout(geometry.component, pin, geometry.view, geometry.definitions, textWidth);
    labels.push({
      portId: pin.id,
      text: pin.label,
      rect: layout.rect
    });
  }
  ctx.restore();
  return labels;
}

// 详情面板中的封装外观预览：外层矩形 + R×C 单元格 + 名称 + 管脚。
// 详情面板中的封装外观预览：外层矩形 + R×C 单元格 + 名称 + 管脚。
export function drawDefinitionPreview(ctx, width, height, definition, selectedPortId, dropState, showSlots, zoom, hoveredPortId, portValues) {
  ctx.clearRect(0, 0, width, height);
  const geometry = definitionPreviewGeometry(width, height, definition, zoom);
  if (!geometry) {
    return;
  }
  const definitions = geometry.definitions;
  const component = geometry.component;
  const view = geometry.view;
  const rect = geometry.rect;
  const scale = view.scale;
  ctx.save();
  ctx.fillStyle = themeColor('#252c33', '#E7EFF5');
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = themeColor('#6c8a9c', '#466379');
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);

  const rows = definition.size.rows;
  const cols = definition.size.cols;
  const stepX = CELL * scale;
  const stepY = CELL * scale;
  if (stepX >= 4 || stepY >= 4) {
    ctx.strokeStyle = themeColor('rgba(255,255,255,0.08)', 'rgba(44,57,78,0.16)');
    ctx.beginPath();
    if (stepX >= 4) {
      for (let col = 1; col < cols; col += 1) {
        const x = rect.x + col * stepX;
        ctx.moveTo(x, rect.y);
        ctx.lineTo(x, rect.y + rect.height);
      }
    }
    if (stepY >= 4) {
      for (let row = 1; row < rows; row += 1) {
        const y = rect.y + row * stepY;
        ctx.moveTo(rect.x, y);
        ctx.lineTo(rect.x + rect.width, y);
      }
    }
    ctx.stroke();
  }

  const label = definition.name || definition.id || 'CUSTOM';
  if (!definition.icon || !drawComponentIcon(ctx, definition.icon, rect, 0, definition.iconBadge)) {
    drawComponentName(ctx, label, rect);
  }

  drawPins(ctx, { components: { __preview__: component } }, view, definitions,
    hoveredPortId ? { componentId: '__preview__', pinId: hoveredPortId } : null,
    width, height, portValues);
  if (showSlots || (dropState && dropState.active)) {
    const slots = previewPortSlots(width, height, definition, zoom);
    const active = Boolean(dropState && dropState.active);
    ctx.save();
    for (const slot of slots) {
      if (slot.portId) continue;
      ctx.beginPath();
      ctx.arc(slot.point.x, slot.point.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = active
        ? themeColor('rgba(185,211,226,0.85)', '#49627A')
        : themeColor('rgba(185,211,226,0.45)', '#71879B');
      ctx.fill();
    }
    const target = dropState && dropState.target;
    if (target && target.side && Number.isInteger(target.slot)) {
      const slot = slots.find(function (item) {
        return item.side === target.side && item.slot === target.slot;
      });
      if (slot) {
        const color = target.valid ? canvasPalette.accent : canvasPalette.error;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(slot.point.x, slot.point.y, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }
  if (selectedPortId) {
    const pins = componentPins(component, definitions) || [];
    const selectedPin = pins.find(function (pin) { return pin.id === selectedPortId; });
    if (selectedPin) {
      const point = worldToScreen(pinWorld(component, selectedPin.id, definitions), view);
      ctx.save();
      ctx.strokeStyle = canvasPalette.accent;
      ctx.lineWidth = 3;
      ctx.shadowColor = canvasPalette.accent;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawSearchFlash(ctx, state, view, flash, definitions, portAnnotations, nowMs, reducedMotion) {
  if (!flash || !flash.match || !state) return;
  const elapsed = (Number.isFinite(nowMs) ? nowMs : 0) - flash.startTime;
  const intensity = reducedMotion
    ? (elapsed >= 0 && elapsed < flash.durationMs ? 0.85 : 0)
    : searchFlashIntensity(elapsed, flash.durationMs, flash.cycles);
  if (intensity <= 0.01) return;

  const { match } = flash;
  const color = themeColor('#ffd166', '#f59e0b', '#ffd166');
  const glowColor = themeColor('rgba(255, 209, 102, 0.32)', 'rgba(245, 158, 11, 0.28)', 'rgba(255, 209, 102, 0.34)');

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (match.kind === 'component') {
    const comp = state.components?.[match.id];
    const bounds = comp && componentBounds(comp, definitions);
    if (bounds) {
      const pad = 4 + intensity * 3;
      const x = bounds.x * view.scale + view.pan.x - pad;
      const y = bounds.y * view.scale + view.pan.y - pad;
      const w = bounds.w * view.scale + pad * 2;
      const h = bounds.h * view.scale + pad * 2;
      ctx.globalAlpha = 0.25 + intensity * 0.75;
      ctx.fillStyle = glowColor;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 + intensity * 1.5;
      ctx.strokeRect(x, y, w, h);
    }
  } else if (match.kind === 'wire') {
    const points = state.wires?.[match.id]?.points;
    if (Array.isArray(points) && points.length >= 2) {
      ctx.globalAlpha = 0.25 + intensity * 0.75;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(4, (state.wires[match.id].width === 4 ? 10 : 4) * Math.min(view.scale, 1.5)) + intensity * 4;
      ctx.beginPath();
      points.forEach((pt, index) => {
        const sx = pt.x * view.scale + view.pan.x;
        const sy = pt.y * view.scale + view.pan.y;
        if (index === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
    }
  } else if (match.kind === 'endpoint' || match.kind === 'pin' || match.kind === 'port') {
    let pt = null;
    if (match.kind === 'endpoint') {
      const points = state.wires?.[match.id]?.points;
      pt = Array.isArray(points) && points.length
        ? (match.side === 'A' ? points[0] : points[points.length - 1])
        : null;
    } else if (match.kind === 'pin') {
      const comp = state.components?.[match.id];
      pt = comp && match.pinId ? pinWorld(comp, match.pinId, definitions) : null;
    } else {
      const entry = Array.isArray(portAnnotations)
        ? portAnnotations.find(item => item && item.id === match.id)
        : null;
      pt = entry?.point || match.point || null;
    }
    if (pt) {
      const sx = pt.x * view.scale + view.pan.x;
      const sy = pt.y * view.scale + view.pan.y;
      const r = 7 + intensity * 7;
      ctx.globalAlpha = 0.25 + intensity * 0.75;
      ctx.fillStyle = glowColor;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 + intensity * 1.5;
      ctx.stroke();
    }
  } else if (match.kind === 'frame') {
    const frame = state.frames?.[match.id];
    if (frame) {
      const pad = 3 + intensity * 3;
      const x = frame.x * view.scale + view.pan.x - pad;
      const y = frame.y * view.scale + view.pan.y - pad;
      const w = frame.w * view.scale + pad * 2;
      const h = frame.h * view.scale + pad * 2;
      ctx.globalAlpha = 0.25 + intensity * 0.75;
      ctx.fillStyle = glowColor;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 + intensity * 1.5;
      ctx.strokeRect(x, y, w, h);
    }
  }

  // 若目标带有标注文字，同步为文字区域绘制闪烁高亮框。
  if (match.label && (match.kind === 'component' || match.kind === 'wire' || match.kind === 'endpoint')) {
    const entry = objectLabelLayouts(ctx, state, view, definitions).find(item =>
      item.target.kind === match.kind &&
      item.target.id === match.id &&
      (match.kind !== 'endpoint' || item.target.side === match.side)
    );
    if (entry) {
      const pad = 3 + intensity * 2;
      const x = entry.left - pad;
      const y = entry.y - entry.height - pad;
      const w = entry.width + pad * 2;
      const h = entry.height + pad * 2;
      ctx.globalAlpha = 0.25 + intensity * 0.75;
      ctx.fillStyle = glowColor;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 + intensity;
      ctx.strokeRect(x, y, w, h);
    }
  }

  ctx.restore();
}

function findInsertedPlugs(state, defs) {
  const insertedPlugIds = new Set();
  for (const componentId of Object.keys(state.components)) {
    const component = state.components[componentId];
    if (!component || component.type !== PLUG4_TYPE) continue;
    for (const otherId of Object.keys(state.components)) {
      if (otherId === componentId) continue;
      if (plugMatingPairs(component, state.components[otherId], defs).length === 4) {
        insertedPlugIds.add(componentId);
        break;
      }
    }
  }
  return insertedPlugIds;
}

const EMPTY_STRING_SET = new Set();

function makeWireColor(state, overlay, floatingValues) {
  return function wireColor(wireId) {
    if (overlay.signalDisplayLevel === 4 && floatingValues.wireHigh(wireId)) return canvasPalette.high;
    const annotation = overlay.showNetColors && netColorOfWire(state, wireId);
    return annotation ? themeColor(annotation, lightNetColors[annotation] || annotation) : canvasPalette.wire;
  };
}

function computePlugWireVisuals(state, defs, wireColor, oscillatingWires, pulse) {
  const plugWireVisuals = new Map();
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    if (!wire || !isBandWire(wire)) continue;
    for (const item of [
      { side: 'A', end: wire.endA },
      { side: 'B', end: wire.endB }
    ]) {
      if (!item.end || item.end.kind !== 'pin' || item.end.pinId !== PLUG4_BUS_PIN_ID) continue;
      const component = state.components[item.end.componentId];
      if (!component || component.type !== PLUG4_TYPE) continue;
      plugWireVisuals.set(item.end.componentId, {
        color: oscillatingWires && oscillatingWires.has(wireId) ? pulse.color : wireColor(wireId),
        reversed: plugLaneReversed(component, wire, item.side, defs)
      });
    }
  }
  return plugWireVisuals;
}

function makeDynamicDrawOptions(overlay) {
  return {
    definitions: overlay.definitions,
    clockPulseCount: overlay.clockPulseCount,
    clockActualHz: overlay.clockActualHz,
    plugWireColor: null,
    plugWireReversed: false,
    animTime: overlay.reducedMotion ? null : overlay.oscillationTimeMs,
    paused: Boolean(overlay.paused)
  };
}

function drawStaticBaseLayer(
  targetCtx, width, height, state, view, overlay, evaluation, viewport,
  floatingValues, oscillatingWires, pulse, wireColor, plugWireVisuals, skipComponentIds
) {
  const defs = overlay.definitions;
  targetCtx.save();
  targetCtx.fillStyle = canvasPalette.background;
  targetCtx.fillRect(0, 0, width, height);

  if (overlay.showWelcomeWatermark) drawWelcomeWatermark(targetCtx, view, width, height);
  gridLines(targetCtx, view, width, height);
  drawFrames(targetCtx, state, view, overlay.selection, viewport);

  // 正式线各绘制阶段只读共享本帧格子（包括无效路径的 null），拖动预览独立计算。
  const cellsByWire = new Map();
  function frameBandCells(wire) {
    if (!cellsByWire.has(wire)) cellsByWire.set(wire, bandCellsForPoints(wire.points));
    return cellsByWire.get(wire);
  }

  const wireBridges = getWireBridges(state);
  // 先画全部选中外沿与隔线，避免遮盖相邻导线的线芯。
  drawWireSelection(targetCtx, state, view, overlay.selection, oscillatingWires, wireBridges, pulse, viewport);
  // 先绘制全部线带填充，再统一绘制棕色 0 位边，避免 T 接点处后画线带的
  // 填充盖住先画线带的棕色边。
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    if (!wireVisible(wire.points, viewport)) continue;
    if (isBandWire(wire)) {
      const cells = frameBandCells(wire);
      if (cells) drawBandFill(targetCtx, view, cells, wireColor(wireId), wire);
    } else {
      strokePolyline(targetCtx, wire.points, view, wireColor(wireId), WIRE_WIDTH, null, wireBridges.get(wireId));
    }
  }
  for (const wireId of oscillatingWires) {
    const wire = state.wires[wireId];
    if (!wire || !wireVisible(wire.points, viewport)) continue;
    if (isBandWire(wire)) {
      const cells = frameBandCells(wire);
      if (cells) drawBandFill(targetCtx, view, cells, pulse.color, wire);
    } else {
      strokePolyline(targetCtx, wire.points, view, pulse.color, pulse.width,
        null, wireBridges.get(wireId));
    }
  }
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    if (!wire || !isBandWire(wire) || !wireVisible(wire.points, viewport)) continue;
    const cells = frameBandCells(wire);
    if (cells) drawBandEdge(targetCtx, view, cells, wire, { state });
  }
  drawWireCrossings(targetCtx, state, view, getWireCrossings(state), wireColor, oscillatingWires, pulse, viewport, frameBandCells);
  drawEndpoints(targetCtx, state, view, oscillatingWires, pulse, floatingValues, wireColor, viewport);
  drawSelectedFreeEnds(targetCtx, state, view, overlay.selection, viewport);
  drawWireErrorHighlight(targetCtx, state, view, overlay.saveErrorHighlight, wireBridges, viewport);
  const marker = overlay.placementConflict;
  const conflictWireId = overlay.copyGhost
    ? overlay.copyGhost.conflictWireId
    : marker && state.wires[marker.id] === marker.wire && marker.id;
  if (conflictWireId) {
    drawWireErrorHighlight(targetCtx, state, view, { wireIds: [conflictWireId] }, wireBridges, viewport);
  }
  targetCtx.restore();
  targetCtx.save();

  for (const componentId of Object.keys(state.components)) {
    if (skipComponentIds && skipComponentIds.has(componentId)) continue;
    const component = state.components[componentId];
    if (viewport && !boundsVisible(componentBounds(component, defs), viewport)) continue;
    const plugVisual = plugWireVisuals.get(componentId);
    drawComponent(targetCtx, component, view, evaluation, {
      definitions: defs,
      clockPulseCount: overlay.clockPulseCount,
      clockActualHz: overlay.clockActualHz,
      plugWireColor: plugVisual ? plugVisual.color : null,
      plugWireReversed: plugVisual ? plugVisual.reversed : false,
      animTime: overlay.reducedMotion ? null : overlay.oscillationTimeMs,
      paused: Boolean(overlay.paused)
    });
  }
  targetCtx.restore();
}

function drawVisibleInstanceIds(targetCtx, state, view, defs, visibleInstanceIds, dirtyRects) {
  if (!visibleInstanceIds || !visibleInstanceIds.size) return;
  targetCtx.save();
  const size = Math.max(10, 3 * view.scale);
  targetCtx.font = `${size}px monospace`;
  targetCtx.textAlign = 'center';
  targetCtx.textBaseline = 'top';
  for (const id of visibleInstanceIds) {
    const component = state.components[id];
    let anchor = null;
    if (component) {
      const bounds = componentBounds(component, defs);
      anchor = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h };
    } else {
      const wire = state.wires?.[id];
      if (wire?.points?.length) anchor = wireMidpoint(wire.points);
    }
    if (!anchor) continue;
    const { x, y } = worldToScreen(anchor, view);
    const labelWidth = targetCtx.measureText(id).width;
    const boxX = x - labelWidth / 2 - 3;
    const boxY = y + 3;
    const boxW = labelWidth + 6;
    const boxH = size + 4;
    if (dirtyRects && !rectIntersectsAny({ x: boxX - 1, y: boxY - 1, w: boxW + 2, h: boxH + 2 }, dirtyRects)) {
      continue;
    }
    targetCtx.fillStyle = themeColor('#17212b', '#D8EEFC');
    targetCtx.fillRect(boxX, boxY, boxW, boxH);
    targetCtx.fillStyle = themeColor('#bceaff', '#10436A');
    targetCtx.fillText(id, x, y + 5);
  }
  targetCtx.restore();
}

function executeSteadyLayerPlan(ctx, width, height, state, view, overlay, evaluation, plan) {
  const defs = overlay.definitions;
  const { action, cache, dprX, dprY } = plan;

  if (action === 'build') {
    let baseCanvas = cache.baseCanvas;
    if (!baseCanvas) {
      baseCanvas = ctx.canvas.ownerDocument.createElement('canvas');
      cache.baseCanvas = baseCanvas;
    }
    if (baseCanvas.width !== ctx.canvas.width) baseCanvas.width = ctx.canvas.width;
    if (baseCanvas.height !== ctx.canvas.height) baseCanvas.height = ctx.canvas.height;
    const baseCtx = baseCanvas.getContext('2d');
    if (!baseCtx) {
      return false;
    }

    const viewport = viewportWorldBounds(view, width, height);
    const topology = overlay.topologyCache?.get(state, defs);
    const insertedPlugIds = topology?.insertedPlugIds ?? findInsertedPlugs(state, defs);
    const wireColor = makeWireColor(state, overlay, null);
    const plugWireVisuals = computePlugWireVisuals(state, defs, wireColor, EMPTY_STRING_SET, null);

    const dynamicIdSet = new Set();
    const visibleDynamicEntries = [];
    for (const componentId of Object.keys(state.components)) {
      const component = state.components[componentId];
      if (!isDynamicOutputComponent(component)) continue;
      dynamicIdSet.add(componentId);
      const bounds = componentBounds(component, defs);
      if (viewport && !boundsVisible(bounds, viewport)) continue;
      const dirtyRect = computeComponentDirtyRect(component, view, defs, width, height);
      if (!dirtyRect) continue;
      visibleDynamicEntries.push({
        id: componentId,
        dirtyRect,
        rectWidth: bounds ? bounds.w * view.scale : 0
      });
    }

    baseCtx.save();
    baseCtx.setTransform(dprX, 0, 0, dprY, 0, 0);
    drawStaticBaseLayer(
      baseCtx, width, height, state, view, overlay, evaluation, viewport,
      null, EMPTY_STRING_SET, null, wireColor, plugWireVisuals, dynamicIdSet
    );
    const rawLabels = objectLabelLayouts(baseCtx, state, view, defs, null);
    baseCtx.restore();

    const cachedLabels = rawLabels.map(entry => {
      const padTop = Math.max(2, Math.ceil(entry.height * 0.25));
      const padBottom = Math.max(2, Math.ceil(entry.height * 0.35));
      return {
        entry,
        bounds: {
          x: entry.left - 2,
          y: entry.y - entry.height - padTop,
          w: entry.width + 4,
          h: entry.height + padTop + padBottom
        }
      };
    });

    cache.dynamicIdSet = dynamicIdSet;
    cache.visibleDynamicEntries = visibleDynamicEntries;
    cache.cachedLabels = cachedLabels;
    cache.insertedPlugIds = insertedPlugIds;
    cache.baseReady = true;
  }

  if (action === 'build' || action === 'sync') {
    const viewport = viewportWorldBounds(view, width, height);
    const drawOpts = makeDynamicDrawOptions(overlay);
    const snapshotOpts = {
      view,
      scale: view.scale,
      definitions: defs,
      clockPulseCount: overlay.clockPulseCount,
      clockActualHz: overlay.clockActualHz,
      animTime: drawOpts.animTime,
      paused: drawOpts.paused,
      rectWidth: NaN
    };

    ctx.save();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cache.baseCanvas, 0, 0);
    ctx.restore();

    cache.dynamicSnapshots.clear();
    for (const item of cache.visibleDynamicEntries) {
      const component = state.components[item.id];
      if (!component) continue;
      drawComponent(ctx, component, view, evaluation, drawOpts);
      snapshotOpts.rectWidth = item.rectWidth;
      cache.dynamicSnapshots.set(
        item.id,
        computeDynamicVisualSnapshot(component, evaluation, snapshotOpts)
      );
    }

    if (view.scale >= PIN_MIN_SCALE) {
      cache.hidePinLabels = drawPins(
        ctx, state, view, defs, null, width, height,
        undefined, null, viewport, cache.insertedPlugIds, false
      );
    } else {
      cache.hidePinLabels = false;
    }
    if (overlay.portAnnotations?.length) {
      drawPortAnnotations(ctx, view, overlay.portAnnotations, null, null, null, null);
    }
    if (overlay.visibleInstanceIds?.size) {
      drawVisibleInstanceIds(ctx, state, view, defs, overlay.visibleInstanceIds, null);
    }
    if (cache.cachedLabels && cache.cachedLabels.length > 0) {
      for (const item of cache.cachedLabels) {
        drawObjectLabelEntry(ctx, item.entry, view.scale);
      }
    }
    ctx.restore();
    cache.mainCanvasSynced = true;
    return true;
  }

  if (action === 'patch') {
    const rawPhysical = [];
    for (const r of plan.dirtyRects) {
      const px = Math.max(0, Math.floor(r.x * dprX));
      const py = Math.max(0, Math.floor(r.y * dprY));
      const pr = Math.min(ctx.canvas.width, Math.ceil((r.x + r.w) * dprX));
      const pb = Math.min(ctx.canvas.height, Math.ceil((r.y + r.h) * dprY));
      if (pr > px && pb > py) rawPhysical.push({ px, py, pr, pb });
    }
    // 合并互相重叠的物理像素脏矩形，使每个独立脏块走单一整数轴对齐 clip 快路径（零 AA 路径遮罩开销与舍入误差）。
    const merged = [];
    for (const cur of rawPhysical) {
      let box = { px: cur.px, py: cur.py, pr: cur.pr, pb: cur.pb };
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = merged.length - 1; i >= 0; i -= 1) {
          const other = merged[i];
          if (box.px < other.pr && box.pr > other.px && box.py < other.pb && box.pb > other.py) {
            box.px = Math.min(box.px, other.px);
            box.py = Math.min(box.py, other.py);
            box.pr = Math.max(box.pr, other.pr);
            box.pb = Math.max(box.pb, other.pb);
            merged.splice(i, 1);
            changed = true;
          }
        }
      }
      merged.push(box);
    }

    if (merged.length > 0) {
      const drawOpts = makeDynamicDrawOptions(overlay);
      const margin = Math.max(16, 96 / view.scale);
      for (const m of merged) {
        const pw = m.pr - m.px;
        const ph = m.pb - m.py;
        const ar = {
          px: m.px, py: m.py, pw, ph,
          x: m.px / dprX, y: m.py / dprY, w: pw / dprX, h: ph / dprY
        };
        const singleList = [ar];

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        ctx.rect(ar.px, ar.py, ar.pw, ar.ph);
        ctx.clip();
        ctx.drawImage(cache.baseCanvas, ar.px, ar.py, ar.pw, ar.ph, ar.px, ar.py, ar.pw, ar.ph);
        ctx.setTransform(dprX, 0, 0, dprY, 0, 0);

        for (const item of cache.visibleDynamicEntries) {
          if (!rectIntersectsAny(item.dirtyRect, singleList)) continue;
          const component = state.components[item.id];
          if (!component) continue;
          drawComponent(ctx, component, view, evaluation, drawOpts);
        }

        if (view.scale >= PIN_MIN_SCALE) {
          const topLeft = screenToWorld({ x: ar.x, y: ar.y }, view);
          const bottomRight = screenToWorld({ x: ar.x + ar.w, y: ar.y + ar.h }, view);
          const dirtyWorldBounds = {
            minX: Math.min(topLeft.x, bottomRight.x) - margin,
            maxX: Math.max(topLeft.x, bottomRight.x) + margin,
            minY: Math.min(topLeft.y, bottomRight.y) - margin,
            maxY: Math.max(topLeft.y, bottomRight.y) + margin
          };
          drawPins(
            ctx, state, view, defs, null, width, height,
            undefined, null, dirtyWorldBounds, cache.insertedPlugIds, cache.hidePinLabels
          );
        }

        if (overlay.portAnnotations?.length) {
          drawPortAnnotations(ctx, view, overlay.portAnnotations, null, null, null, null);
        }

        if (overlay.visibleInstanceIds?.size) {
          drawVisibleInstanceIds(ctx, state, view, defs, overlay.visibleInstanceIds, singleList);
        }

        if (cache.cachedLabels && cache.cachedLabels.length > 0) {
          for (const item of cache.cachedLabels) {
            if (rectIntersectsAny(item.bounds, singleList)) {
              drawObjectLabelEntry(ctx, item.entry, view.scale);
            }
          }
        }

        ctx.restore();
      }
    }

    for (let i = 0; i < plan.changedSnapshots.length; i += 1) {
      const pair = plan.changedSnapshots[i];
      cache.dynamicSnapshots.set(pair[0], pair[1]);
    }
    return true;
  }

  return false;
}

export function render(ctx, width, height, state, view, ui, evaluation) {
  const overlay = ui || {};
  const defs = overlay.definitions;

  if (canUseSteadyLayerCache(ctx, width, height, overlay, evaluation)) {
    const plan = prepareSteadyLayerFrame(ctx, width, height, state, view, overlay, evaluation);
    if (plan.action === 'skip') {
      return;
    }
    if (plan.action === 'build' || plan.action === 'sync' || plan.action === 'patch') {
      if (executeSteadyLayerPlan(ctx, width, height, state, view, overlay, evaluation, plan)) {
        return;
      }
    }
  } else if (ctx && ctx.canvas) {
    markSteadyLayerUnsynced(ctx.canvas);
  }

  const topology = overlay.topologyCache?.get(state, defs);
  const floatingValues = overlay.signalDisplayLevel >= 1 && overlay.signalDisplayLevel <= 4
    ? floatingSignalValues(state, evaluation, defs, overlay.signalDisplayLevel, topology) : null;
  const highlight = getOscillationHighlight(state, evaluation, defs, topology);
  const oscillatingWires = new Set(highlight ? highlight.wireIds : []);
  const pulse = oscillationPulse(overlay.oscillationTimeMs, overlay.reducedMotion);
  ctx.save();
  const viewport = viewportWorldBounds(view, width, height);
  const wireColor = makeWireColor(state, overlay, floatingValues);
  const insertedPlugIds = topology?.insertedPlugIds ?? findInsertedPlugs(state, defs);
  const plugWireVisuals = computePlugWireVisuals(state, defs, wireColor, oscillatingWires, pulse);

  drawStaticBaseLayer(
    ctx, width, height, state, view, overlay, evaluation, viewport,
    floatingValues, oscillatingWires, pulse, wireColor, plugWireVisuals, null
  );
  if (view.scale >= PIN_MIN_SCALE) {
    drawPins(ctx, state, view, defs, overlay.hoverPin, width, height, undefined, floatingValues, viewport, insertedPlugIds);
    drawPinHover(ctx, view, overlay.hoverPin);
  }
  drawSaveErrorPins(ctx, view, overlay.saveErrorHighlight, viewport);
  drawPortAnnotations(ctx, view, overlay.portAnnotations, overlay.selectedPortId, overlay.hoverPin, overlay.hoverPortId, floatingValues);
  drawVisibleInstanceIds(ctx, state, view, defs, overlay.visibleInstanceIds, null);
  drawObjectLabels(ctx, state, view, overlay.definitions, overlay.labelDrag);

  drawGhost(ctx, view, overlay.dragGhost, { definitions: (ui || {}).definitions });
  drawComponentSelection(ctx, state, view, overlay.selection, { definitions: (ui || {}).definitions });
  drawOscillatingComponents(ctx, state, view, highlight, pulse, overlay.definitions);
  drawWireDrag(ctx, view, overlay.wireDrag || overlay.endpointDrag);
  drawMultiEndpointDrag(ctx, view, overlay.multiEndpointDrag);
  drawGroupDrag(ctx, view, overlay.groupDrag, { definitions: (ui || {}).definitions });
  drawCopyGhost(ctx, view, overlay.copyGhost, { definitions: (ui || {}).definitions });
  drawPreview(ctx, view, overlay.preview);
  drawWireStart(ctx, view, overlay.wireStart);
  drawRubber(ctx, view, overlay.rubber);
  drawEndpointHover(ctx, view, overlay.hoverEndpoint);
  drawHover(ctx, view, overlay.hoverAnchor);
  drawMarquee(ctx, view, overlay.marquee);
  drawFramePreview(ctx, view, overlay.frameDraw || overlay.frameDrag);
  drawSearchFlash(ctx, state, view, overlay.searchFlash, overlay.definitions, overlay.portAnnotations, overlay.oscillationTimeMs, overlay.reducedMotion);

  ctx.restore();
}
