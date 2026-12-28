// 职责：电线折线的纯几何工具（正交段、段内部、折线内部、展开、简化、方向）。
export function isOrthogonalSegment(a, b) {
  return a.x === b.x || a.y === b.y;
}

export function pointOnSegmentInterior(p, a, b) {
  if (a.x === b.x && a.y === b.y) {
    return false;
  }
  if (a.x === b.x) {
    return p.x === a.x && Math.min(a.y, b.y) < p.y && p.y < Math.max(a.y, b.y);
  }
  if (a.y === b.y) {
    return p.y === a.y && Math.min(a.x, b.x) < p.x && p.x < Math.max(a.x, b.x);
  }
  return false;
}

// 旧端点严格落在相邻折点与目标之间时，才是沿末段向外延长。
export function extendsWireEnd(points, side, target) {
  if (!points || points.length < 2 || (side !== 'A' && side !== 'B')) return false;
  const start = side === 'A';
  return pointOnSegmentInterior(start ? points[0] : points.at(-1), start ? points[1] : points.at(-2), target);
}

export function pointOnPolylineInterior(points, p) {
  for (let i = 0; i < points.length - 1; i += 1) {
    if (pointOnSegmentInterior(p, points[i], points[i + 1])) {
      return { on: true, index: i };
    }
  }
  // 折线内部也包含折点；折线首尾仍不能作为 junction 宿主。
  for (let i = 1; i < points.length - 1; i += 1) {
    if (samePoint(points[i], p)) return { on: true, index: i };
  }
  return { on: false };
}

function samePoint(a, b) {
  return a.x === b.x && a.y === b.y;
}

function dedupeConsecutive(points) {
  const out = [];
  for (const point of points) {
    if (out.length === 0 || !samePoint(out[out.length - 1], point)) {
      out.push({ x: point.x, y: point.y });
    }
  }
  return out;
}

export function polylinePoints(points) {
  if (!points || points.length === 0) {
    return [];
  }
  const expanded = [{ x: points[0].x, y: points[0].y }];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (!isOrthogonalSegment(a, b)) {
      throw new Error('polylinePoints: non-orthogonal segment');
    }
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    let x = a.x;
    let y = a.y;
    while (x !== b.x || y !== b.y) {
      x += dx;
      y += dy;
      expanded.push({ x, y });
    }
  }
  return dedupeConsecutive(expanded);
}

export function simplify(points) {
  const deduped = dedupeConsecutive(points || []);
  if (deduped.length <= 2) {
    return deduped;
  }
  const out = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i += 1) {
    const a = out[out.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross !== 0) {
      out.push(b);
    }
  }
  out.push(deduped[deduped.length - 1]);
  return dedupeConsecutive(out);
}

// 线段可平移的坐标轴：水平段沿 y 平移，竖直段沿 x 平移（垂直于自身走向）。
function dragAxis(a, b) {
  if (a.y === b.y && a.x !== b.x) {
    return 'y';
  }
  if (a.x === b.x && a.y !== b.y) {
    return 'x';
  }
  return null;
}

// 第 index 段的可平移轴：水平段沿 y，竖直段沿 x；非法折线返回 null。
// 不限制平移量：相邻段允许缩短到 0（简化时合并），也允许反向形成新的折线；
// 最终合法性交给 commands 侧的不变量校验。
export function segmentDragAxis(points, index) {
  if (!Array.isArray(points) || points.length < 2) {
    return null;
  }
  if (!Number.isInteger(index) || index < 0 || index > points.length - 2) {
    return null;
  }
  for (const point of points) {
    if (!Number.isInteger(point.x) || !Number.isInteger(point.y)) {
      return null;
    }
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    if (dragAxis(points[i], points[i + 1]) === null) {
      return null;
    }
  }

  const axis = dragAxis(points[index], points[index + 1]);
  if (!axis) {
    return null;
  }
  const perpendicularAxis = axis === 'y' ? 'x' : 'y';

  // 相邻段必须垂直于被拖段；否则不是规范的交替正交折线。
  if (index > 0) {
    if (points[index - 1][perpendicularAxis] !== points[index][perpendicularAxis]) {
      return null;
    }
  }
  if (index < points.length - 2) {
    if (points[index + 1][perpendicularAxis] !== points[index + 2][perpendicularAxis]) {
      return null;
    }
  }
  return axis;
}

// 线段平移（端点是否固定由 options.fixStart / fixEnd 决定，默认都固定）：
// - 两侧都有拐角：只移动该段两个端点，不主动增删拐点（相邻段收拢时由简化合并）；
// - 该段触及端点且该端固定：在端点一侧补一个拐点；
// - 该段触及端点且该端可动：端点跟着线段平移，不补拐点；
// - 整根线只有一段：按两端各自的固定/可动组合处理。
// 入参和返回值都不共享可变对象。
export function translateSegment(points, index, delta, options) {
  const axis = segmentDragAxis(points, index);
  if (!axis || !Number.isInteger(delta)) {
    return null;
  }
  const opts = options || {};
  const fixStart = opts.fixStart !== false;
  const fixEnd = opts.fixEnd !== false;
  const clone = function (point) {
    return { x: point.x, y: point.y };
  };
  const shift = function (point) {
    const out = clone(point);
    out[axis] += delta;
    return out;
  };

  if (delta === 0) {
    return { points: points.map(clone), delta: 0 };
  }

  const n = points.length;
  if (n === 2) {
    if (fixStart && fixEnd) {
      const points2 = [clone(points[0]), shift(points[0]), shift(points[1]), clone(points[1])];
      return { points: simplify(points2), delta };
    }
    if (fixStart) {
      return { points: simplify([clone(points[0]), shift(points[0]), shift(points[1])]), delta };
    }
    if (fixEnd) {
      return { points: simplify([shift(points[0]), shift(points[1]), clone(points[1])]), delta };
    }
    return { points: [shift(points[0]), shift(points[1])], delta };
  }

  if (index === 0) {
    if (!fixStart) {
      const out = [shift(points[0]), shift(points[1])];
      for (let i = 2; i < n; i += 1) {
        out.push(clone(points[i]));
      }
      return { points: simplify(out), delta };
    }
    const out = [clone(points[0]), shift(points[0]), shift(points[1])];
    for (let i = 2; i < n; i += 1) {
      out.push(clone(points[i]));
    }
    return { points: simplify(out), delta };
  }

  if (index === n - 2) {
    if (!fixEnd) {
      const out = [];
      for (let i = 0; i < n - 1; i += 1) {
        out.push(clone(points[i]));
      }
      out[n - 2] = shift(points[n - 2]);
      out.push(shift(points[n - 1]));
      return { points: simplify(out), delta };
    }
    const out = [];
    for (let i = 0; i < index; i += 1) {
      out.push(clone(points[i]));
    }
    out.push(shift(points[index]), shift(points[n - 1]), clone(points[n - 1]));
    return { points: simplify(out), delta };
  }

  const out = points.map(clone);
  out[index] = shift(points[index]);
  out[index + 1] = shift(points[index + 1]);
  return { points: simplify(out), delta };
}

export function segmentDirection(a, b) {
  if (a.x === b.x && a.y === b.y) {
    return { x: 0, y: 0 };
  }
  if (a.x === b.x) {
    return { x: 0, y: Math.sign(b.y - a.y) };
  }
  if (a.y === b.y) {
    return { x: Math.sign(b.x - a.x), y: 0 };
  }
  throw new Error('segmentDirection: non-orthogonal segment');
}

function key(point) {
  return point.x + ',' + point.y;
}

// 折线顶点集合（含两端）。
export function polylineVertexKeys(points) {
  const set = new Set();
  for (const point of points || []) {
    set.add(key(point));
  }
  return set;
}

function findWireCrossingsWithVertices(aPoints, bPoints, aVertices, bVertices) {
  const out = [];
  if (!aPoints || !bPoints) {
    return out;
  }

  for (let i = 0; i < aPoints.length - 1; i += 1) {
    const a1 = aPoints[i];
    const a2 = aPoints[i + 1];
    for (let j = 0; j < bPoints.length - 1; j += 1) {
      const b1 = bPoints[j];
      const b2 = bPoints[j + 1];

      const aHorizontal = a1.y === a2.y && a1.x !== a2.x;
      const bHorizontal = b1.y === b2.y && b1.x !== b2.x;
      if (aHorizontal === bHorizontal) {
        continue;
      }

      let point;
      if (aHorizontal) {
        const minX = Math.min(a1.x, a2.x);
        const maxX = Math.max(a1.x, a2.x);
        const minY = Math.min(b1.y, b2.y);
        const maxY = Math.max(b1.y, b2.y);
        if (!(minX < b1.x && b1.x < maxX && minY < a1.y && a1.y < maxY)) {
          continue;
        }
        point = { x: b1.x, y: a1.y };
      } else {
        const minX = Math.min(b1.x, b2.x);
        const maxX = Math.max(b1.x, b2.x);
        const minY = Math.min(a1.y, a2.y);
        const maxY = Math.max(a1.y, a2.y);
        if (!(minX < a1.x && a1.x < maxX && minY < b1.y && b1.y < maxY)) {
          continue;
        }
        point = { x: a1.x, y: b1.y };
      }

      if (aVertices.has(key(point)) || bVertices.has(key(point))) {
        continue;
      }
      out.push(point);
    }
  }
  return out;
}

// 两根折线的“垂直穿越”点：交点严格位于双方某段内部，且不是任一方折线的顶点。
export function findWireCrossings(aPoints, bPoints) {
  if (!aPoints || !bPoints) {
    return [];
  }
  return findWireCrossingsWithVertices(
    aPoints,
    bPoints,
    polylineVertexKeys(aPoints),
    polylineVertexKeys(bPoints)
  );
}

// 所有导线之间的交叉点；后创建（id 较大）的线画在上层。
export function findCrossings(state) {
  const wires = (state && state.wires) || {};
  const ids = Object.keys(wires).sort();
  const count = ids.length;
  if (count < 2) {
    return [];
  }
  const items = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const id = ids[i];
    const points = wires[id] && wires[id].points;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    if (points && points.length >= 2) {
      for (let p = 0; p < points.length; p += 1) {
        const pt = points[p];
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    items[i] = { id, points, minX, maxX, minY, maxY, vertices: null };
  }
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const a = items[i];
    if (!a.points || a.points.length < 2) continue;
    for (let j = i + 1; j < count; j += 1) {
      const b = items[j];
      if (!b.points || b.points.length < 2) continue;
      if (a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY) {
        continue;
      }
      if (!a.vertices) a.vertices = polylineVertexKeys(a.points);
      if (!b.vertices) b.vertices = polylineVertexKeys(b.points);
      const points = findWireCrossingsWithVertices(a.points, b.points, a.vertices, b.vertices);
      for (const point of points) {
        out.push({ point, underWireId: a.id, overWireId: b.id });
      }
    }
  }
  return out;
}

function clonePoint(point) {
  return { x: point.x, y: point.y };
}

function isIntegerPoint(point) {
  return Boolean(point) && Number.isInteger(point.x) && Number.isInteger(point.y);
}

// 批量规划悬空端点沿指定正交轴拉伸后的折线（纯几何，不修改入参）。
// - 同轴拉伸：替换末点并 simplify；计算新增贴边检查段 edgePoints。
// - 垂直拐弯：按 tip[otherAxis] 分组，单线直接拐弯；多线共线时按 step 自动 90° 阶梯展开并齐平末端。
export function planStretchFreeEndPolylines(items, axis, delta, step = 4) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false };
  }
  if (axis !== 'x' && axis !== 'y') {
    return { ok: false };
  }
  if (!Number.isInteger(delta) || delta === 0) {
    return { ok: false };
  }
  if (!Number.isInteger(step) || step <= 0) {
    return { ok: false };
  }

  const otherAxis = axis === 'x' ? 'y' : 'x';
  const results = new Array(items.length);
  const perpendicularGroups = new Map();

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item || (item.side !== 'A' && item.side !== 'B') ||
        !Array.isArray(item.points) || item.points.length < 2) {
      return { ok: false };
    }
    for (const pt of item.points) {
      if (!isIntegerPoint(pt)) {
        return { ok: false };
      }
    }
    const atStart = item.side === 'A';
    const tip = atStart ? item.points[0] : item.points[item.points.length - 1];
    const prev = atStart ? item.points[1] : item.points[item.points.length - 2];
    if (!isOrthogonalSegment(prev, tip) || samePoint(prev, tip)) {
      return { ok: false };
    }
    const dir = segmentDirection(prev, tip);

    if (dir[axis] !== 0) {
      // 同轴拉伸
      const target = clonePoint(tip);
      target[axis] += delta;
      const nextRaw = item.points.map(clonePoint);
      nextRaw[atStart ? 0 : nextRaw.length - 1] = target;
      const nextPoints = simplify(nextRaw);
      if (nextPoints.length < 2) {
        return { ok: false };
      }
      let edgePoints;
      if (Math.sign(delta) === dir[axis]) {
        edgePoints = [clonePoint(tip), clonePoint(target)];
      } else {
        const segLen = Math.abs(tip[axis] - prev[axis]);
        edgePoints = Math.abs(delta) <= segLen
          ? []
          : [clonePoint(prev), clonePoint(target)];
      }
      results[index] = {
        wireId: item.wireId,
        side: item.side,
        points: nextPoints,
        edgePoints
      };
    } else {
      // 垂直拐弯：按 tip[otherAxis] 分组
      const groupKey = tip[otherAxis];
      let group = perpendicularGroups.get(groupKey);
      if (!group) {
        group = [];
        perpendicularGroups.set(groupKey, group);
      }
      group.push({ index, item, atStart, tip, dir });
    }
  }

  for (const group of perpendicularGroups.values()) {
    if (group.length === 1) {
      const { index, item, atStart, tip } = group[0];
      const target = clonePoint(tip);
      target[axis] += delta;
      const base = item.points.map(clonePoint);
      const nextRaw = atStart ? [target, ...base] : [...base, target];
      const nextPoints = simplify(nextRaw);
      if (nextPoints.length < 2) {
        return { ok: false };
      }
      results[index] = {
        wireId: item.wireId,
        side: item.side,
        points: nextPoints,
        edgePoints: [clonePoint(tip), clonePoint(target)]
      };
      continue;
    }

    // 共线冲突（>= 2 条线）：自动 90° 总线阶梯展开并齐平末端
    let frontCoord = group[0].tip[axis];
    for (let i = 1; i < group.length; i += 1) {
      const coord = group[i].tip[axis];
      if (delta > 0 ? coord > frontCoord : coord < frontCoord) {
        frontCoord = coord;
      }
    }
    const targetAxisCoord = frontCoord + delta;

    const sorted = group.slice().sort(function (a, b) {
      const diff = delta > 0
        ? b.tip[axis] - a.tip[axis]
        : a.tip[axis] - b.tip[axis];
      if (diff !== 0) return diff;
      const idA = String(a.item.wireId);
      const idB = String(b.item.wireId);
      if (idA < idB) return -1;
      if (idA > idB) return 1;
      return 0;
    });

    const primaryDir = sorted[0].dir[otherAxis];
    let primaryCount = 0;
    let oppositeCount = 0;

    for (const entry of sorted) {
      const { index, item, atStart, tip, dir } = entry;
      const d = dir[otherAxis];
      let stepIndex;
      if (d === primaryDir) {
        stepIndex = primaryCount;
        primaryCount += 1;
      } else {
        oppositeCount += 1;
        stepIndex = oppositeCount;
      }
      const corner = clonePoint(tip);
      corner[otherAxis] += d * stepIndex * step;
      const target = clonePoint(corner);
      target[axis] = targetAxisCoord;

      const rest = atStart
        ? item.points.slice(1).map(clonePoint)
        : item.points.slice(0, -1).map(clonePoint);
      const nextRaw = atStart
        ? [target, corner, ...rest]
        : [...rest, corner, target];
      const nextPoints = simplify(nextRaw);
      if (nextPoints.length < 2) {
        return { ok: false };
      }
      const edgePoints = samePoint(tip, corner)
        ? [clonePoint(tip), clonePoint(target)]
        : [clonePoint(tip), clonePoint(corner), clonePoint(target)];

      results[index] = {
        wireId: item.wireId,
        side: item.side,
        points: nextPoints,
        edgePoints
      };
    }
  }

  return { ok: true, items: results };
}
