// 4 位数据线的几何与占用模型（事件 270.1）。
// 普通线走 4 单位网格线交点；4 位线走格心网格，占用路径经过的每个闭合格子
// （整格面积及其边界网格线）。本模块保持纯函数，不依赖 DOM 或编辑状态。
import {
  PLUG4_BUS_PIN_ID,
  PLUG4_TYPE,
  WIRE_GRID,
  componentBounds,
  componentPinPoints as readPinPoints,
  componentPins,
  isWireGridPoint,
  pinWorld
} from './geometry.js';
import { REASONS } from './reasons.js';
import { pointOnPolylineInterior } from './wire.js';

export const DATA_LINE_WIDTH = 4;
export const BAND_HALF = WIRE_GRID / 2;

export function wireWidth(wire) {
  return wire && wire.width === DATA_LINE_WIDTH ? DATA_LINE_WIDTH : 1;
}

export function isValidWireWidthValue(value) {
  return value === undefined || value === 1 || value === DATA_LINE_WIDTH;
}

export function pinWidth(pinDef) {
  return pinDef && pinDef.width === DATA_LINE_WIDTH ? DATA_LINE_WIDTH : 1;
}

export function isBandWire(wire) {
  return wireWidth(wire) === DATA_LINE_WIDTH;
}

export const LANE_COUNT = 4;
export const LANE_SIDES = Object.freeze(['left', 'right']);

export function isValidLaneSide(value) {
  return value === undefined || value === 'left' || value === 'right';
}

export function laneSideOf(wire) {
  return wire && wire.laneSide === 'right' ? 'right' : 'left';
}

export function flipLaneSide(side) {
  return side === 'right' ? 'left' : 'right';
}

export function wireTwists(wire) {
  return wire && Array.isArray(wire.twists) ? wire.twists : [];
}

export function translateTwists(twists, dx, dy) {
  return (Array.isArray(twists) ? twists : []).map(function (point) {
    return { x: point.x + dx, y: point.y + dy };
  });
}

export function pointStrictlyInsideStraightSegment(points, point) {
  if (!Array.isArray(points) || !point) return false;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a.y === b.y && point.y === a.y &&
        Math.min(a.x, b.x) < point.x && point.x < Math.max(a.x, b.x)) {
      return true;
    }
    if (a.x === b.x && point.x === a.x &&
        Math.min(a.y, b.y) < point.y && point.y < Math.max(a.y, b.y)) {
      return true;
    }
  }
  return false;
}

// 折线上所有可放置交叉过渡格（直段严格内部格心点），按路径起点排序。
export function validTwistCells(points) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const vertexKeys = new Set(points.map(point => point.x + ',' + point.y));
  const cells = [];
  const seen = new Set();
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!isBandLatticePoint(a) || !isBandLatticePoint(b) ||
        (a.x !== b.x && a.y !== b.y)) {
      continue;
    }
    const dx = Math.sign(b.x - a.x) * WIRE_GRID;
    const dy = Math.sign(b.y - a.y) * WIRE_GRID;
    let x = a.x + dx;
    let y = a.y + dy;
    while (x !== b.x || y !== b.y) {
      const key = x + ',' + y;
      if (!vertexKeys.has(key) && !seen.has(key)) {
        seen.add(key);
        cells.push({ x, y });
      }
      x += dx;
      y += dy;
    }
  }
  return cells;
}

export function polylineProgressAtPoint(points, point) {
  if (!Array.isArray(points) || !point) return null;
  let progress = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (point.x >= minX && point.x <= maxX &&
        point.y >= minY && point.y <= maxY &&
        ((a.y === b.y && point.y === a.y) || (a.x === b.x && point.x === a.x))) {
      return progress + Math.abs(point.x - a.x) + Math.abs(point.y - a.y);
    }
    progress += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  }
  return null;
}

export function validateWireLaneData(wire) {
  if (!wire) return true;
  const width = wireWidth(wire);
  if (width !== DATA_LINE_WIDTH) {
    if (wire.laneSide !== undefined) return false;
    if (wire.twists !== undefined &&
        (!Array.isArray(wire.twists) || wire.twists.length > 0)) {
      return false;
    }
    return true;
  }
  if (!isValidLaneSide(wire.laneSide)) return false;
  if (wire.twists !== undefined && !Array.isArray(wire.twists)) return false;
  const seen = new Set();
  for (const twist of wireTwists(wire)) {
    if (!twist || !Number.isInteger(twist.x) || !Number.isInteger(twist.y) ||
        !isBandLatticePoint(twist) ||
        !pointStrictlyInsideStraightSegment(wire.points, twist)) {
      return false;
    }
    const key = twist.x + ',' + twist.y;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

// 端接到连接点时，沿导线行进到该端点的 0 位侧（相对行进切线）。
export function arrivalLaneSide(wire, joinSide) {
  const base = laneSideOf(wire);
  const parity = wireTwists(wire).length % 2;
  if (joinSide === 'B') {
    return parity ? flipLaneSide(base) : base;
  }
  return flipLaneSide(base);
}

// 从连接端离开导线继续行进时的 0 位侧（相对离开切线）。
export function departureLaneSide(wire, joinSide) {
  const base = laneSideOf(wire);
  const parity = wireTwists(wire).length % 2;
  if (joinSide === 'A') {
    return base;
  }
  return parity ? base : flipLaneSide(base);
}

export function mergeLaneOrientation(sourceWire, sourceJoinSide, targetWire, targetJoinSide) {
  const arrival = arrivalLaneSide(sourceWire, sourceJoinSide);
  const departure = departureLaneSide(targetWire, targetJoinSide);
  const base = laneSideOf(sourceWire);
  const parity = wireTwists(sourceWire).length % 2;
  const laneSide = sourceJoinSide === 'B'
    ? base
    : (parity ? base : flipLaneSide(base));
  return {
    arrival,
    departure,
    twistRequired: arrival !== departure,
    laneSide
  };
}

function modulo(value) {
  const result = value % WIRE_GRID;
  return result < 0 ? result + WIRE_GRID : result;
}

export function isBandLatticePoint(point) {
  return Boolean(point) &&
    Number.isInteger(point.x) && Number.isInteger(point.y) &&
    modulo(point.x) === BAND_HALF && modulo(point.y) === BAND_HALF;
}

export function isWireLatticePoint(point, width) {
  return width === DATA_LINE_WIDTH ? isBandLatticePoint(point) : isWireGridPoint(point);
}

export function snapToBandGrid(value) {
  return Math.round((value - BAND_HALF) / WIRE_GRID) * WIRE_GRID + BAND_HALF;
}

export function snapToWireGridByWidth(value, width) {
  return width === DATA_LINE_WIDTH ? snapToBandGrid(value) : Math.round(value / WIRE_GRID) * WIRE_GRID;
}

export function snapPointByWidth(point, width) {
  return {
    x: snapToWireGridByWidth(point.x, width),
    y: snapToWireGridByWidth(point.y, width)
  };
}

function cellKey(ix, iy) {
  return ix + ',' + iy;
}

export function bandCellOfPoint(center) {
  if (!isBandLatticePoint(center)) {
    return null;
  }
  const ix = (center.x - BAND_HALF) / WIRE_GRID;
  const iy = (center.y - BAND_HALF) / WIRE_GRID;
  return { ix, iy, x: ix * WIRE_GRID, y: iy * WIRE_GRID, key: cellKey(ix, iy) };
}

export function bandCellRect(cell) {
  return { x: cell.x, y: cell.y, w: WIRE_GRID, h: WIRE_GRID };
}

function segmentIsOrthogonal(a, b) {
  return (a.x === b.x && a.y !== b.y) || (a.y === b.y && a.x !== b.x);
}

// 路径经过的所有格子（按中心格点到格点逐 4 单位展开）。非法折线返回 null。
export function bandCellsForPoints(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return null;
  }
  for (const point of points) {
    if (!isBandLatticePoint(point)) {
      return null;
    }
  }
  const cells = [];
  const seen = new Set();
  function addCell(center) {
    const cell = bandCellOfPoint(center);
    if (!cell) return false;
    if (!seen.has(cell.key)) {
      seen.add(cell.key);
      cells.push(cell);
    }
    return true;
  }
  if (!addCell(points[0])) return null;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!segmentIsOrthogonal(a, b)) {
      return null;
    }
    const dx = Math.sign(b.x - a.x) * WIRE_GRID;
    const dy = Math.sign(b.y - a.y) * WIRE_GRID;
    let x = a.x;
    let y = a.y;
    while (x !== b.x || y !== b.y) {
      x += dx;
      y += dy;
      if (!addCell({ x, y })) return null;
    }
  }
  return cells;
}

export function bandCellsOfWire(wire) {
  return wire && isBandWire(wire) ? bandCellsForPoints(wire.points) : null;
}

export function pointInClosedRect(point, rect) {
  return Boolean(point && rect) &&
    point.x >= rect.x && point.x <= rect.x + rect.w &&
    point.y >= rect.y && point.y <= rect.y + rect.h;
}

// 闭合格冲突：有正面积重叠或正长度边界重合；仅角点/单点接触不算冲突。
export function closedRectsConflict(a, b) {
  if (!a || !b) return false;
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (overlapX < 0 || overlapY < 0) return false;
  if (overlapX === 0 && overlapY === 0) return false;
  return true;
}

export function bandCellsConflict(a, b) {
  const dx = Math.abs(a.ix - b.ix);
  const dy = Math.abs(a.iy - b.iy);
  return dx <= 1 && dy <= 1 && dx + dy <= 1;
}

// 轴对齐线段与闭合格子的接触类型：none / point / overlap（正长度）。
export function segmentRectContact(a, b, rect) {
  if (!a || !b || !rect) return 'none';
  if (a.y === b.y && a.x !== b.x) {
    if (a.y < rect.y || a.y > rect.y + rect.h) return 'none';
    const length = Math.min(Math.max(a.x, b.x), rect.x + rect.w) -
      Math.max(Math.min(a.x, b.x), rect.x);
    if (length > 0) return 'overlap';
    return length === 0 ? 'point' : 'none';
  }
  if (a.x === b.x && a.y !== b.y) {
    if (a.x < rect.x || a.x > rect.x + rect.w) return 'none';
    const length = Math.min(Math.max(a.y, b.y), rect.y + rect.h) -
      Math.max(Math.min(a.y, b.y), rect.y);
    if (length > 0) return 'overlap';
    return length === 0 ? 'point' : 'none';
  }
  return 'none';
}

// 两条轴对齐线段的严格内部垂直交点；平行、端点相交或不相交返回 null。
export function perpendicularInteriorIntersection(a, b, c, d) {
  const aHorizontal = a.y === b.y && a.x !== b.x;
  const aVertical = a.x === b.x && a.y !== b.y;
  const cHorizontal = c.y === d.y && c.x !== d.x;
  const cVertical = c.x === d.x && c.y !== d.y;
  if (aHorizontal && cVertical) {
    const x = c.x;
    const y = a.y;
    const minAX = Math.min(a.x, b.x);
    const maxAX = Math.max(a.x, b.x);
    const minCY = Math.min(c.y, d.y);
    const maxCY = Math.max(c.y, d.y);
    if (minAX < x && x < maxAX && minCY < y && y < maxCY) return { x, y };
    return null;
  }
  if (aVertical && cHorizontal) {
    const x = a.x;
    const y = c.y;
    const minAY = Math.min(a.y, b.y);
    const maxAY = Math.max(a.y, b.y);
    const minCX = Math.min(c.x, d.x);
    const maxCX = Math.max(c.x, d.x);
    if (minAY < y && y < maxAY && minCX < x && x < maxCX) return { x, y };
    return null;
  }
  return null;
}

export function wireSegmentIntersections(wireA, wireB) {
  const pointsA = wireA && wireA.points || [];
  const pointsB = wireB && wireB.points || [];
  const hits = [];
  for (let i = 1; i < pointsA.length; i += 1) {
    for (let j = 1; j < pointsB.length; j += 1) {
      const point = perpendicularInteriorIntersection(
        pointsA[i - 1], pointsA[i], pointsB[j - 1], pointsB[j]
      );
      if (point) {
        hits.push({
          point,
          wireASegment: i - 1,
          wireBSegment: j - 1
        });
      }
    }
  }
  return hits;
}

function wireNetIds(state) {
  const ids = Object.keys(state.wires || {});
  const parent = new Map(ids.map(id => [id, id]));
  function find(id) {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let current = id;
    while (parent.get(current) !== root) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  }
  function union(a, b) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  }
  for (const id of ids) {
    const wire = state.wires[id];
    for (const end of [wire && wire.endA, wire && wire.endB]) {
      if (end && end.kind === 'junction' && state.wires[end.wireId]) {
        union(id, end.wireId);
      }
    }
  }
  const result = new Map();
  for (const id of ids) result.set(id, find(id));
  return result;
}

function componentPinPoints(state, definitions) {
  const pins = [];
  for (const componentId of Object.keys(state.components || {})) {
    const component = state.components[componentId];
    for (const def of componentPins(component, definitions) || []) {
      pins.push(pinWorld(component, def.id, definitions));
    }
  }
  return pins;
}

function componentPinDefinitions(state, definitions, componentId, pinId) {
  const component = state.components[componentId];
  const pins = componentPins(component, definitions) || [];
  for (const pin of pins) {
    if (pin.id === pinId) return pin;
  }
  return null;
}

function bandBandPairAllowed(state, entryA, entryB, netIds, junctionCells) {
  const boundsA = entryA.bounds;
  const boundsB = entryB.bounds;
  if (boundsA && boundsB &&
      (boundsA.x > boundsB.x + boundsB.w + WIRE_GRID ||
       boundsB.x > boundsA.x + boundsA.w + WIRE_GRID ||
       boundsA.y > boundsB.y + boundsB.h + WIRE_GRID ||
       boundsB.y > boundsA.y + boundsA.h + WIRE_GRID)) {
    return true;
  }
  const crossings = wireSegmentIntersections(entryA.wire, entryB.wire)
    .filter(hit => isBandLatticePoint(hit.point))
    .map(hit => bandCellOfPoint(hit.point))
    .filter(Boolean);
  const localCells = crossings.concat(junctionCells || []);
  for (const cellA of entryA.cells) {
    for (const cellB of entryB.cells) {
      if (!bandCellsConflict(cellA, cellB)) continue;
      let allowed = false;
      for (const center of localCells) {
        if (Math.abs(cellA.ix - center.ix) <= 1 &&
            Math.abs(cellA.iy - center.iy) <= 1 &&
            Math.abs(cellB.ix - center.ix) <= 1 &&
            Math.abs(cellB.iy - center.iy) <= 1) {
          allowed = true;
          break;
        }
      }
      if (!allowed) return false;
    }
  }
  return true;
}

function junctionCellsBetween(entryA, entryB) {
  const centers = [];
  for (const [wire, hostId] of [[entryA.wire, entryB.id], [entryB.wire, entryA.id]]) {
    for (const end of [wire.endA, wire.endB]) {
      if (end && end.kind === 'junction' && end.wireId === hostId && isBandLatticePoint(end.point)) {
        const cell = bandCellOfPoint(end.point);
        if (cell) centers.push(cell);
      }
    }
  }
  return centers;
}

function bandOrdinaryPairValid(entry, ordinaryWire, definitions) {
  const ordinaryPoints = ordinaryWire.points || [];
  if (ordinaryPoints.length < 2) return true;
  const bounds = entry.bounds;
  if (bounds) {
    let minX = ordinaryPoints[0].x;
    let maxX = minX;
    let minY = ordinaryPoints[0].y;
    let maxY = minY;
    for (let i = 1; i < ordinaryPoints.length; i += 1) {
      const point = ordinaryPoints[i];
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
    if (maxX < bounds.x || minX > bounds.x + bounds.w ||
        maxY < bounds.y || minY > bounds.y + bounds.h) {
      return true;
    }
  }
  const cellRects = entry.cellRects || entry.cells.map(bandCellRect);
  for (const point of ordinaryPoints) {
    for (const rect of cellRects) {
      if (pointInClosedRect(point, rect)) return false;
    }
  }
  for (let i = 1; i < ordinaryPoints.length; i += 1) {
    const a = ordinaryPoints[i - 1];
    const b = ordinaryPoints[i];
    const overlapCells = [];
    for (let c = 0; c < entry.cells.length; c += 1) {
      if (segmentRectContact(a, b, cellRects[c]) === 'overlap') {
        overlapCells.push(entry.cells[c]);
      }
    }
    if (overlapCells.length === 0) continue;
    // 允许：本段与 4 位线中心线在双方内部垂直直穿，且重叠格都包含该交叉点。
    const crossings = [];
    const bandPoints = entry.wire.points || [];
    for (let k = 1; k < bandPoints.length; k += 1) {
      const hit = perpendicularInteriorIntersection(a, b, bandPoints[k - 1], bandPoints[k]);
      if (hit) crossings.push(hit);
    }
    if (crossings.length === 0) return false;
    for (const cell of overlapCells) {
      const rect = bandCellRect(cell);
      if (!crossings.some(point => pointInClosedRect(point, rect))) {
        return false;
      }
    }
  }
  return true;
}

export function bandEndpointWidthReason(state, definitions) {
  for (const id of Object.keys(state.wires || {})) {
    const wire = state.wires[id];
    const width = wireWidth(wire);
    for (const end of [wire && wire.endA, wire && wire.endB]) {
      if (!end) continue;
      if (end.kind === 'pin') {
        const pin = componentPinDefinitions(state, definitions, end.componentId, end.pinId);
        if (pin && pinWidth(pin) !== width) {
          return REASONS.WIRE_WIDTH_MISMATCH;
        }
      } else if (end.kind === 'junction') {
        const host = state.wires[end.wireId];
        if (!host || wireWidth(host) !== width) {
          return REASONS.WIRE_WIDTH_MISMATCH;
        }
        if (width === DATA_LINE_WIDTH &&
            (!isWireLatticePoint(end.point, width) ||
             !pointOnPolylineInterior(host.points || [], end.point).on)) {
          return REASONS.ILLEGAL_GEOMETRY;
        }
      }
    }
  }
  return null;
}


// 4 位插头总线端口：位于元件外侧相邻 4 位线格的格心。
export function plugSocketInfo(component, definitions) {
  if (!component || component.type !== PLUG4_TYPE) return null;
  let center;
  try {
    center = pinWorld(component, PLUG4_BUS_PIN_ID, definitions);
  } catch (err) {
    return null;
  }
  const cell = bandCellOfPoint(center);
  if (!cell) return null;
  return { center, cell };
}

// 插头局部参考 0 位侧：仅用于判断接线后是否需要反向映射 pin 顺序；
// 插头本身不固定 0 端，实际 0 侧跟随接入的 4 位线。
export function plugExpectedLaneSide(component, endSide, definitions) {
  if (!component || component.type !== PLUG4_TYPE || (endSide !== 'A' && endSide !== 'B')) {
    return null;
  }
  const socket = plugSocketInfo(component, definitions);
  const bounds = componentBounds(component, definitions);
  const pins = componentPins(component, definitions) || [];
  const bit0 = pins.find(pin => pin.id === 'bit0');
  if (!socket || !bounds || !bit0) return null;
  let bit0World;
  try {
    bit0World = pinWorld(component, bit0.id, definitions);
  } catch (err) {
    return null;
  }
  const center = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  const outward = { x: socket.center.x - center.x, y: socket.center.y - center.y };
  const left = { x: outward.y, y: -outward.x };
  const bit0Vector = { x: bit0World.x - center.x, y: bit0World.y - center.y };
  const bit0OnLeft = bit0Vector.x * left.x + bit0Vector.y * left.y > 0;
  const departureSide = bit0OnLeft ? 'left' : 'right';
  return endSide === 'A' ? departureSide : flipLaneSide(departureSide);
}

// 接入 4 位线的有效 0 位侧与插头局部参考相反时，lane k 映射到 bit(3-k)，
// 使插头的 0 侧始终跟随接线，而不是固定在某侧。
export function plugLaneReversed(component, wire, endSide, definitions) {
  const reference = plugExpectedLaneSide(component, endSide, definitions);
  if (!reference || !wire || wireWidth(wire) !== DATA_LINE_WIDTH) return false;
  const actual = endSide === 'A'
    ? departureLaneSide(wire, 'A')
    : arrivalLaneSide(wire, 'B');
  return actual !== reference;
}

export function bandSocketAllowances(state, wire, cells, definitions) {
  const allowances = [];
  for (const end of [wire && wire.endA, wire && wire.endB]) {
    if (!end || end.kind !== 'pin') continue;
    const component = state && state.components ? state.components[end.componentId] : null;
    if (!component || component.type !== PLUG4_TYPE || end.pinId !== PLUG4_BUS_PIN_ID) continue;
    const info = plugSocketInfo(component, definitions);
    if (!info || !cells.some(cell => cell.key === info.cell.key)) continue;
    const endpoint = wire.endA === end ? wire.points[0] : wire.points[wire.points.length - 1];
    if (!endpoint || endpoint.x !== info.center.x || endpoint.y !== info.center.y) continue;
    allowances.push({
      componentId: end.componentId,
      pinId: end.pinId,
      cellKey: info.cell.key
    });
  }
  return allowances;
}

// 顶层几何校验：只对包含 4 位线的状态做扩展检查；普通电路零变化。
export function validateBandGeometry(state, options = {}) {
  if (!state || !state.wires) return { ok: true };
  const definitions = options.definitions;
  for (const id of Object.keys(state.wires)) {
    const wire = state.wires[id];
    if (!wire) continue;
    if (!isValidWireWidthValue(wire.width)) {
      return { ok: false, reason: REASONS.WIRE_WIDTH_MISMATCH };
    }
    if (!validateWireLaneData(wire)) {
      return { ok: false, reason: REASONS.ILLEGAL_GEOMETRY };
    }
  }
  const bandEntries = [];
  for (const id of Object.keys(state.wires)) {
    const wire = state.wires[id];
    if (wireWidth(wire) !== DATA_LINE_WIDTH) continue;
    const cells = bandCellsForPoints(wire.points);
    if (!cells) {
      return { ok: false, reason: REASONS.ILLEGAL_GEOMETRY };
    }
    const rects = new Array(cells.length);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < cells.length; i += 1) {
      const rect = bandCellRect(cells[i]);
      rects[i] = rect;
      if (rect.x < minX) minX = rect.x;
      if (rect.y < minY) minY = rect.y;
      if (rect.x + rect.w > maxX) maxX = rect.x + rect.w;
      if (rect.y + rect.h > maxY) maxY = rect.y + rect.h;
    }
    bandEntries.push({
      id, wire, cells, cellRects: rects, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
      sockets: bandSocketAllowances(state, wire, cells, definitions)
    });
  }
  if (bandEntries.length === 0) {
    return { ok: true };
  }
  const endpointReason = bandEndpointWidthReason(state, definitions);
  if (endpointReason) {
    return { ok: false, reason: endpointReason };
  }

  const boundsList = [];
  const pins = [];
  for (const componentId of Object.keys(state.components || {})) {
    const component = state.components[componentId];
    boundsList.push({ componentId, bounds: componentBounds(component, definitions) });
    const points = readPinPoints(component, definitions);
    if (!points) continue;
    for (let i = 0; i < points.pins.length; i += 1) {
      pins.push({ componentId, pinId: points.pins[i].id, point: points.points[i] });
    }
  }
  for (const entry of bandEntries) {
    for (const cell of entry.cells) {
      const rect = bandCellRect(cell);
      for (const item of boundsList) {
        if (!item.bounds || !closedRectsConflict(rect, item.bounds)) continue;
        const allowed = entry.sockets.some(socket =>
          socket.componentId === item.componentId && socket.cellKey === cell.key);
        if (!allowed) {
          return { ok: false, reason: REASONS.WIRE_OCCUPANCY_CONFLICT };
        }
      }
      for (const pin of pins) {
        if (!pointInClosedRect(pin.point, rect)) continue;
        const allowed = entry.sockets.some(socket =>
          socket.componentId === pin.componentId &&
          socket.pinId === pin.pinId &&
          socket.cellKey === cell.key);
        if (!allowed) {
          return { ok: false, reason: REASONS.WIRE_OCCUPANCY_CONFLICT };
        }
      }
    }
  }

  const netIds = wireNetIds(state);
  for (let i = 0; i < bandEntries.length; i += 1) {
    for (let j = i + 1; j < bandEntries.length; j += 1) {
      const entryA = bandEntries[i];
      const entryB = bandEntries[j];
      const sameNet = netIds.get(entryA.id) === netIds.get(entryB.id);
      const junctionCells = junctionCellsBetween(entryA, entryB);
      if (sameNet && junctionCells.length === 0) {
        // 同 net 但非直接 T 连接：仍要求不发生占用冲突（除非由别的支线通道合法连接）。
        // 保守起见只在直接 T 处放宽。
      }
      if (!bandBandPairAllowed(state, entryA, entryB, netIds, junctionCells)) {
        return { ok: false, reason: REASONS.WIRE_OCCUPANCY_CONFLICT };
      }
    }
  }

  for (const entry of bandEntries) {
    for (const id of Object.keys(state.wires)) {
      if (id === entry.id) continue;
      const other = state.wires[id];
      if (wireWidth(other) === DATA_LINE_WIDTH) continue;
      if (!bandOrdinaryPairValid(entry, other, definitions)) {
        return { ok: false, reason: REASONS.WIRE_OCCUPANCY_CONFLICT };
      }
    }
  }
  return { ok: true };
}
