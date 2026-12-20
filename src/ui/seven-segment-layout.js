// 七段数码管（7SEG_DISPLAY）与十六进制数码管（HEX_DISPLAY）的共享布局与译码。
// 纯数据/几何模块，不依赖 DOM 或 Canvas，便于主画布、操作面板与 Node 测试共用。
import { CELL, componentSize, rotatePointInRect } from '../core/geometry.js';

export const SEVEN_SEG_IDS = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
export const SEVEN_SEG_ALL_PIN_IDS = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']);

// 标准十六进制七段译码真值表（0..9, A, b, C, d, E, F）。
// 顺序对应 [a, b, c, d, e, f, g]，1 表示点亮，0 表示熄灭。
export const HEX_TO_SEGMENTS = Object.freeze([
  Object.freeze([1, 1, 1, 1, 1, 1, 0]), // 0
  Object.freeze([0, 1, 1, 0, 0, 0, 0]), // 1
  Object.freeze([1, 1, 0, 1, 1, 0, 1]), // 2
  Object.freeze([1, 1, 1, 1, 0, 0, 1]), // 3
  Object.freeze([0, 1, 1, 0, 0, 1, 1]), // 4
  Object.freeze([1, 0, 1, 1, 0, 1, 1]), // 5
  Object.freeze([1, 0, 1, 1, 1, 1, 1]), // 6
  Object.freeze([1, 1, 1, 0, 0, 0, 0]), // 7
  Object.freeze([1, 1, 1, 1, 1, 1, 1]), // 8
  Object.freeze([1, 1, 1, 1, 0, 1, 1]), // 9
  Object.freeze([1, 1, 1, 0, 1, 1, 1]), // A
  Object.freeze([0, 0, 1, 1, 1, 1, 1]), // b
  Object.freeze([1, 0, 0, 1, 1, 1, 0]), // C
  Object.freeze([0, 1, 1, 1, 1, 0, 1]), // d
  Object.freeze([1, 0, 0, 1, 1, 1, 1]), // E
  Object.freeze([1, 0, 0, 0, 1, 1, 1])  // F
]);

export const HEX_CHARS = '0123456789ABCDEF';

export function isLedDisplayType(type) {
  return type === '7SEG_DISPLAY' || type === 'HEX_DISPLAY';
}

export function decodeHexSegments(d0, d1, d2, d3) {
  const b0 = d0 === 1 ? 1 : 0;
  const b1 = d1 === 1 ? 1 : 0;
  const b2 = d2 === 1 ? 1 : 0;
  const b3 = d3 === 1 ? 1 : 0;
  const value = b0 | (b1 << 1) | (b2 << 2) | (b3 << 3);
  const pattern = HEX_TO_SEGMENTS[value];
  const segments = {
    a: pattern[0],
    b: pattern[1],
    c: pattern[2],
    d: pattern[3],
    e: pattern[4],
    f: pattern[5],
    g: pattern[6],
    dp: 0
  };
  return { value, hex: HEX_CHARS[value], segments };
}

export function readDisplayState(component, evaluation) {
  if (!component) {
    return { value: 0, hex: null, segments: { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, dp: 0 } };
  }
  const pinValue = evaluation && evaluation.pinValue ? evaluation.pinValue : null;
  if (component.type === 'HEX_DISPLAY') {
    return decodeHexSegments(
      pinValue ? pinValue[component.id + ':in0'] : 0,
      pinValue ? pinValue[component.id + ':in1'] : 0,
      pinValue ? pinValue[component.id + ':in2'] : 0,
      pinValue ? pinValue[component.id + ':in3'] : 0
    );
  }
  const segments = {};
  for (const id of SEVEN_SEG_ALL_PIN_IDS) {
    segments[id] = pinValue && pinValue[component.id + ':' + id] === 1 ? 1 : 0;
  }
  return { value: null, hex: null, segments };
}

// 20×40 本地坐标系中的斜体七段几何。
// 7SEG_DISPLAY 为右下角小数点留出空间；HEX_DISPLAY 整体略向右居中。
const Y_TOP = 4.6;
const Y_MID = 20.0;
const Y_BOT = 35.4;
const HALF_THICK = 1.08;
const GAP = 0.58;
const SHEAR = 0.095;

function shearPoint(x, y) {
  return Object.freeze({ x: x + (Y_MID - y) * SHEAR, y });
}

function horizontalPolygon(xL, xR, y) {
  const x0 = xL + GAP;
  const x1 = xR - GAP;
  return Object.freeze([
    shearPoint(x0, y),
    shearPoint(x0 + HALF_THICK, y - HALF_THICK),
    shearPoint(x1 - HALF_THICK, y - HALF_THICK),
    shearPoint(x1, y),
    shearPoint(x1 - HALF_THICK, y + HALF_THICK),
    shearPoint(x0 + HALF_THICK, y + HALF_THICK)
  ]);
}

function verticalPolygon(x, yStart, yEnd) {
  const y0 = yStart + GAP;
  const y1 = yEnd - GAP;
  return Object.freeze([
    shearPoint(x, y0),
    shearPoint(x + HALF_THICK, y0 + HALF_THICK),
    shearPoint(x + HALF_THICK, y1 - HALF_THICK),
    shearPoint(x, y1),
    shearPoint(x - HALF_THICK, y1 - HALF_THICK),
    shearPoint(x - HALF_THICK, y0 + HALF_THICK)
  ]);
}

function buildDigitLayout(xL, xR, dp) {
  const polygons = Object.freeze({
    a: horizontalPolygon(xL, xR, Y_TOP),
    b: verticalPolygon(xR, Y_TOP, Y_MID),
    c: verticalPolygon(xR, Y_MID, Y_BOT),
    d: horizontalPolygon(xL, xR, Y_BOT),
    e: verticalPolygon(xL, Y_MID, Y_BOT),
    f: verticalPolygon(xL, Y_TOP, Y_MID),
    g: horizontalPolygon(xL, xR, Y_MID)
  });
  const centers = {};
  for (const id of SEVEN_SEG_IDS) {
    const pts = polygons[id];
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    centers[id] = Object.freeze({ x: sx / pts.length, y: sy / pts.length });
  }
  if (dp) {
    centers.dp = Object.freeze({ x: dp.x, y: dp.y });
  }
  return Object.freeze({
    polygons,
    dp: dp ? Object.freeze(dp) : null,
    centers: Object.freeze(centers)
  });
}

export const SEVEN_SEG_LAYOUT = buildDigitLayout(4.4, 13.8, { x: 16.5, y: 34.6, r: 1.45 });
export const HEX_DISPLAY_LAYOUT = buildDigitLayout(5.3, 14.7, null);

export function displayLayoutForType(type) {
  return type === 'HEX_DISPLAY' ? HEX_DISPLAY_LAYOUT : SEVEN_SEG_LAYOUT;
}

export function displayLocalToWorld(component, localPoint) {
  const size = componentSize(component);
  const rotated = rotatePointInRect(
    localPoint,
    size.cols * CELL,
    size.rows * CELL,
    component.rotation || 0
  );
  return { x: component.cx * CELL + rotated.x, y: component.cy * CELL + rotated.y };
}

export function displaySegmentCenterWorld(component, segmentId) {
  const layout = displayLayoutForType(component && component.type);
  const center = layout.centers[segmentId];
  if (!center) return null;
  return displayLocalToWorld(component, center);
}
