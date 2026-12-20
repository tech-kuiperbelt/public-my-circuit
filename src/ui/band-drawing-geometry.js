// 4 位线的绘制几何均在世界坐标中计算，只有描边宽度使用屏幕像素。
import { WIRE_GRID } from '../core/geometry.js';
import {
  flipLaneSide,
  isBandWire,
  laneSideOf,
  pointStrictlyInsideStraightSegment,
  wireTwists
} from '../core/band.js';

// 4 位线 0 位彩色边：由持久化 laneSide 与显式 twist 决定，沿路径同一侧连续绕转角。
export function bandSideNormal(d, side) {
  const left = { x: d.y, y: -d.x };
  return side === 'left' ? left : { x: -left.x, y: -left.y };
}

export function bandRunOffsetPoints(points, offset, side) {
  const segments = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if ((a.x === b.x && a.y === b.y) ||
        (a.x !== b.x && a.y !== b.y)) {
      continue;
    }
    const d = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
    segments.push({ a, b, d, n: bandSideNormal(d, side) });
  }
  if (segments.length === 0) return null;
  const out = [];
  const first = segments[0];
  out.push({
    x: first.a.x + first.n.x * offset,
    y: first.a.y + first.n.y * offset
  });
  for (let i = 0; i < segments.length - 1; i += 1) {
    const current = segments[i];
    const next = segments[i + 1];
    const center = current.b;
    const same = current.d.x === next.d.x && current.d.y === next.d.y;
    const opposite = current.d.x === -next.d.x && current.d.y === -next.d.y;
    if (same || opposite) {
      out.push({
        x: center.x + current.n.x * offset,
        y: center.y + current.n.y * offset
      });
      if (opposite) {
        out.push({
          x: center.x + next.n.x * offset,
          y: center.y + next.n.y * offset
        });
      }
    } else {
      out.push({
        x: center.x + (current.n.x + next.n.x) * offset,
        y: center.y + (current.n.y + next.n.y) * offset
      });
    }
  }
  const last = segments[segments.length - 1];
  out.push({
    x: last.b.x + last.n.x * offset,
    y: last.b.y + last.n.y * offset
  });
  return out;
}

function bandPointAt(segment, distance) {
  return {
    x: segment.a.x + segment.d.x * distance,
    y: segment.a.y + segment.d.y * distance
  };
}

function buildBandEdgeRuns(points, laneSide, twists, trims) {
  const half = WIRE_GRID / 2;
  const startOffset = trims && Number.isFinite(trims.start) ? trims.start : -half;
  const endOffset = trims && Number.isFinite(trims.end) ? trims.end : half;
  const segments = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if ((a.x === b.x && a.y === b.y) ||
        (a.x !== b.x && a.y !== b.y)) {
      continue;
    }
    const d = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    segments.push({ a, b, d, length });
  }
  if (segments.length === 0) return { runs: [], twists: [] };
  const events = segments.map(() => []);
  for (const twist of twists || []) {
    for (let i = 0; i < segments.length; i += 1) {
      if (!pointStrictlyInsideStraightSegment([segments[i].a, segments[i].b], twist)) {
        continue;
      }
      const t = Math.abs(twist.x - segments[i].a.x) + Math.abs(twist.y - segments[i].a.y);
      events[i].push({ point: { x: twist.x, y: twist.y }, t });
      break;
    }
  }
  for (const list of events) {
    list.sort(function (a, b) { return a.t - b.t; });
  }
  const runs = [];
  const twistMarks = [];
  let side = laneSide;
  const first = segments[0];
  let runPoints = [bandPointAt(first, startOffset)];
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    for (const event of events[i]) {
      const entry = bandPointAt(segment, event.t - half);
      runPoints.push(entry);
      runs.push({ points: runPoints.slice(), side });
      const exit = bandPointAt(segment, event.t + half);
      twistMarks.push({
        segment,
        center: event.point,
        entry,
        exit,
        sideBefore: side
      });
      side = flipLaneSide(side);
      runPoints = [exit];
    }
    const target = i === segments.length - 1
      ? bandPointAt(segment, segment.length + endOffset)
      : segment.b;
    runPoints.push(target);
  }
  runs.push({ points: runPoints, side });
  return { runs, twists: twistMarks };
}

// 只走到首个严格包含接点的直段。前面各段的 twist 全计入，
// 当前段仅计接点之前的 twist，同位置和折点均不翻转。
function hostEdgeNormal(host, point) {
  let side = laneSideOf(host);
  const twists = wireTwists(host);
  for (let i = 1; i < host.points.length; i += 1) {
    const a = host.points[i - 1];
    const b = host.points[i];
    const segment = [a, b];
    const atJunction = pointStrictlyInsideStraightSegment(segment, point);
    const limit = atJunction ? Math.abs(point.x - a.x) + Math.abs(point.y - a.y) : Infinity;
    for (const twist of twists) {
      if (!pointStrictlyInsideStraightSegment(segment, twist)) continue;
      if (Math.abs(twist.x - a.x) + Math.abs(twist.y - a.y) < limit) side = flipLaneSide(side);
    }
    if (atJunction) {
      return bandSideNormal({ x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) }, side);
    }
  }
  return null;
}

function junctionBandHost(state, wire, side) {
  if (!state || !state.wires || !wire || !Array.isArray(wire.points) || wire.points.length < 2) return null;
  const end = side === 'A' ? wire.endA : wire.endB;
  if (!end || end.kind !== 'junction') return null;
  const host = state.wires[end.wireId];
  if (!host || !isBandWire(host) || !Array.isArray(host.points) || host.points.length < 2) return null;
  return { end, host };
}

function junctionEdgeTrim(state, wire, side, offset) {
  const junction = junctionBandHost(state, wire, side);
  if (!junction) return null;
  const from = side === 'A' ? wire.points[0] : wire.points[wire.points.length - 2];
  const to = side === 'A' ? wire.points[1] : wire.points[wire.points.length - 1];
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  if ((dx === 0 && dy === 0) || (dx !== 0 && dy !== 0)) return null;
  const normal = hostEdgeNormal(junction.host, junction.end.point);
  if (!normal) return null;
  return (normal.x * dx + normal.y * dy) * offset;
}

function junctionBodyTrim(state, wire, side) {
  if (!junctionBandHost(state, wire, side)) return null;
  // 选中描边在带体外侧，T 接点处收在宿主带体边缘，不伸入宿主带内。
  return side === 'A' ? WIRE_GRID / 2 : -WIRE_GRID / 2;
}

function bandTrims(wire, state, compute) {
  if (!state || !wire) return null;
  const start = compute(state, wire, 'A');
  const end = compute(state, wire, 'B');
  if (start === null && end === null) return null;
  const trims = {};
  if (start !== null) trims.start = start;
  if (end !== null) trims.end = end;
  return trims;
}

export function bandBodyRuns(wire, state) {
  if (!wire || !Array.isArray(wire.points) || wire.points.length < 2) {
    return { runs: [], twists: [] };
  }
  const trims = bandTrims(wire, state, junctionBodyTrim);
  return buildBandEdgeRuns(wire.points, laneSideOf(wire), wireTwists(wire), trims);
}

export function bandEdgeGeometry(wire, state, scale, options = {}) {
  const edgeWidth = Number.isFinite(options.edgeWidth)
    ? options.edgeWidth
    : Math.max(1, Math.min(4, scale));
  const offset = Number.isFinite(options.offset)
    ? options.offset
    : Math.max(0, WIRE_GRID / 2 - edgeWidth / scale / 2);
  const { runs, twists } = options.junctionTrim === 'body'
    ? bandBodyRuns(wire, state)
    : buildBandEdgeRuns(
      wire.points,
      laneSideOf(wire),
      wireTwists(wire),
      bandTrims(wire, state, (s, w, side) => junctionEdgeTrim(s, w, side, offset))
    );
  return { edgeWidth, offset, runs, twists };
}

export function bandTwistCells(wire) {
  const twists = new Map();
  if (!wire || !Array.isArray(wire.points)) return twists;
  for (const twist of wireTwists(wire)) {
    for (let i = 1; i < wire.points.length; i += 1) {
      const a = wire.points[i - 1];
      const b = wire.points[i];
      if (!pointStrictlyInsideStraightSegment([a, b], twist)) continue;
      twists.set(twist.x + ',' + twist.y, {
        x: twist.x,
        y: twist.y,
        dir: { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) }
      });
      break;
    }
  }
  return twists;
}
