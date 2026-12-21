// 职责：正交自动布线（Dijkstra、避障、交叉闸口、确定性 tie-break）。
import {
  WIRE_GRID,
  componentBounds,
  componentPins,
  isWireGridPoint,
  pinWorld,
  pointInBounds,
  segmentOverlapsBoundsEdge
} from './geometry.js';
import { polylinePoints, simplify } from './wire.js';
import {
  bandCellOfPoint,
  bandCellRect,
  bandCellsForPoints,
  closedRectsConflict,
  isBandLatticePoint,
  pointInClosedRect,
  wireWidth
} from './band.js';
import { REASONS } from './reasons.js';

const DIRECTIONS = [
  { x: WIRE_GRID, y: 0 },
  { x: -WIRE_GRID, y: 0 },
  { x: 0, y: WIRE_GRID },
  { x: 0, y: -WIRE_GRID }
];

const CROSS_COST = 150;
const DIR_DX = [1, -1, 0, 0];
const DIR_DY = [0, 0, 1, -1];
const GRID_OFFSET = 33554432;
const GRID_STRIDE = 67108864;

const FLAG_HARD_BLOCKED = 1;
const FLAG_EXACT_WIRE = 2;
const FLAG_EXACT_BLOCKED = 4;
const FLAG_CLEAR_BLOCKED = 8;
const FLAG_EDGE_PENALTY = 16;
const FLAG_BAND_BLOCKED = 32;

function pointKey(x, y) {
  return x + ',' + y;
}

function gridKey(gx, gy) {
  return (gx + GRID_OFFSET) * GRID_STRIDE + (gy + GRID_OFFSET);
}

function isInsideComponent(point, boundsList) {
  for (const bounds of boundsList) {
    if (pointInBounds(point, bounds, false)) {
      return true;
    }
  }
  return false;
}

function createFlatMinHeap(initialCap = 256) {
  let cap = initialCap;
  let costs = new Float64Array(cap);
  let seqs = new Int32Array(cap);
  let states = new Int32Array(cap);
  let length = 0;

  function grow() {
    cap *= 2;
    const nextCosts = new Float64Array(cap);
    const nextSeqs = new Int32Array(cap);
    const nextStates = new Int32Array(cap);
    nextCosts.set(costs);
    nextSeqs.set(seqs);
    nextStates.set(states);
    costs = nextCosts;
    seqs = nextSeqs;
    states = nextStates;
  }

  return {
    push(cost, seq, state) {
      if (length >= cap) grow();
      let index = length;
      length += 1;
      costs[index] = cost;
      seqs[index] = seq;
      states[index] = state;
      while (index > 0) {
        const parent = (index - 1) >> 1;
        const pc = costs[parent];
        if (cost < pc || (cost === pc && seq < seqs[parent])) {
          costs[index] = pc;
          seqs[index] = seqs[parent];
          states[index] = states[parent];
          costs[parent] = cost;
          seqs[parent] = seq;
          states[parent] = state;
          index = parent;
        } else {
          break;
        }
      }
    },
    pop(out) {
      out.cost = costs[0];
      out.state = states[0];
      length -= 1;
      if (length > 0) {
        const lastCost = costs[length];
        const lastSeq = seqs[length];
        const lastState = states[length];
        costs[0] = lastCost;
        seqs[0] = lastSeq;
        states[0] = lastState;
        let index = 0;
        for (;;) {
          const left = index * 2 + 1;
          const right = left + 1;
          let smallest = index;
          let sc = costs[smallest];
          let ss = seqs[smallest];
          if (left < length) {
            const lc = costs[left];
            const ls = seqs[left];
            if (lc < sc || (lc === sc && ls < ss)) {
              smallest = left;
              sc = lc;
              ss = ls;
            }
          }
          if (right < length) {
            const rc = costs[right];
            const rs = seqs[right];
            if (rc < sc || (rc === sc && rs < ss)) {
              smallest = right;
              sc = rc;
              ss = rs;
            }
          }
          if (smallest === index) {
            break;
          }
          costs[index] = sc;
          seqs[index] = ss;
          states[index] = states[smallest];
          costs[smallest] = lastCost;
          seqs[smallest] = lastSeq;
          states[smallest] = lastState;
          index = smallest;
        }
      }
    },
    size() {
      return length;
    }
  };
}

// 每条导线的展开点元数据：局部方向、是否顶点、是否端点。
// 寻路还需要“交叉闸口”：可垂直穿越的点及其上下/左右各一个布线网格，只允许沿穿越方向通行。
function buildWireMeta(state, { includeGates = true } = {}) {
  const meta = new Map();
  const gateMasks = new Map();

  function addGate(x, y, dirBit) {
    if ((x & 3) !== 0 || (y & 3) !== 0) {
      return;
    }
    const key = gridKey(x >> 2, y >> 2);
    gateMasks.set(key, (gateMasks.get(key) || 0) | dirBit);
  }

  for (const wireId of Object.keys(state.wires || {})) {
    const wire = state.wires[wireId];
    if (wireWidth(wire) === 4) continue;
    const points = wire.points;
    if (!points || points.length < 2) {
      continue;
    }
    const vertices = new Set();
    for (const point of points) {
      vertices.add(pointKey(point.x, point.y));
    }
    const endKeys = new Set([
      pointKey(points[0].x, points[0].y),
      pointKey(points[points.length - 1].x, points[points.length - 1].y)
    ]);

    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const dir = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
      const steps = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      for (let s = 0; s <= steps; s += 1) {
        const x = a.x + dir.x * s;
        const y = a.y + dir.y * s;
        const key = pointKey(x, y);
        const entry = {
          wireId,
          dir,
          isVertex: vertices.has(key),
          isEndpoint: endKeys.has(key)
        };
        const entries = meta.get(key);
        if (entries) {
          entries.push(entry);
        } else {
          meta.set(key, [entry]);
        }

        if (!includeGates || entry.isVertex || entry.isEndpoint) {
          continue;
        }
        if (dir.x !== 0) {
          // Perpendicular directions: dir=2 (+WIRE_GRID y, bit 4) and dir=3 (-WIRE_GRID y, bit 8)
          addGate(x, y, 4 | 8);
          addGate(x, y + WIRE_GRID, 4 | 8);
          addGate(x, y - WIRE_GRID, 4 | 8);
        } else {
          // Perpendicular directions: dir=0 (+WIRE_GRID x, bit 1) and dir=1 (-WIRE_GRID x, bit 2)
          addGate(x, y, 1 | 2);
          addGate(x + WIRE_GRID, y, 1 | 2);
          addGate(x - WIRE_GRID, y, 1 | 2);
        }
      }
    }
  }

  return { meta, gateMasks };
}

function buildObstacles(state, ignoreNetOf, definitionOptions = {}) {
  const components = Object.keys(state.components).map(function (id) {
    return state.components[id];
  });

  const boundsList = components.map(component => componentBounds(component, definitionOptions.definitions));

  const pinSet = new Set();
  const pinClearance = new Set();
  for (const component of components) {
    const defs = componentPins(component, definitionOptions.definitions) || [];
    for (const def of defs) {
      const world = pinWorld(component, def.id, definitionOptions.definitions);
      if ((world.x & 3) === 0 && (world.y & 3) === 0) {
        pinSet.add(gridKey(world.x >> 2, world.y >> 2));
      }
      for (let dx = -1; dx <= 1; dx += 1) {
        const px = world.x + dx;
        if ((px & 3) !== 0) continue;
        for (let dy = -1; dy <= 1; dy += 1) {
          const py = world.y + dy;
          if ((py & 3) !== 0) continue;
          pinClearance.add(gridKey(px >> 2, py >> 2));
        }
      }
    }
  }

  // 4 位线占用的闭合格子不能与普通导线共用边界；
  // 允许普通导线在 4 位线直段严格内部垂直直穿，端点/折点/交叉口保持硬阻断。
  const bandHard = new Set();
  const bandGates = new Map();
  function addBandGate(gx, gy, mask) {
    const key = gridKey(gx, gy);
    bandGates.set(key, (bandGates.get(key) || 0) | mask);
  }
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    if (wireWidth(wire) !== 4) continue;
    const cells = bandCellsForPoints(wire.points);
    if (!cells) continue;
    const points = wire.points || [];
    for (let i = 1; i < points.length; i += 1) {
      const ca = bandCellOfPoint(points[i - 1]);
      const cb = bandCellOfPoint(points[i]);
      if (!ca || !cb) continue;
      if (ca.iy === cb.iy && ca.ix !== cb.ix) {
        const ix0 = Math.min(ca.ix, cb.ix);
        const ix1 = Math.max(ca.ix, cb.ix);
        const iy = ca.iy;
        bandHard.add(gridKey(ix0, iy));
        bandHard.add(gridKey(ix0, iy + 1));
        bandHard.add(gridKey(ix1 + 1, iy));
        bandHard.add(gridKey(ix1 + 1, iy + 1));
        for (let gx = ix0 + 1; gx <= ix1; gx += 1) {
          addBandGate(gx, iy, 4 | 8);
          addBandGate(gx, iy + 1, 4 | 8);
        }
      } else if (ca.ix === cb.ix && ca.iy !== cb.iy) {
        const iy0 = Math.min(ca.iy, cb.iy);
        const iy1 = Math.max(ca.iy, cb.iy);
        const ix = ca.ix;
        bandHard.add(gridKey(ix, iy0));
        bandHard.add(gridKey(ix + 1, iy0));
        bandHard.add(gridKey(ix, iy1 + 1));
        bandHard.add(gridKey(ix + 1, iy1 + 1));
        for (let gy = iy0 + 1; gy <= iy1; gy += 1) {
          addBandGate(ix, gy, 1 | 2);
          addBandGate(ix + 1, gy, 1 | 2);
        }
      }
    }
  }
  for (const [key, mask] of bandGates) {
    if (bandHard.has(key) || ((mask & (1 | 2)) !== 0 && (mask & (4 | 8)) !== 0)) {
      bandHard.add(key);
      bandGates.delete(key);
    }
  }

  const ignored = new Set(ignoreNetOf);
  const exactWire = new Set();
  const clearance = new Set();
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    const points = polylinePoints(wire.points);
    const hasClearance = !ignored.has(wireId);
    for (const point of points) {
      if ((point.x & 3) === 0 && (point.y & 3) === 0) {
        exactWire.add(gridKey(point.x >> 2, point.y >> 2));
      }
      if (hasClearance) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const px = point.x + dx;
          if ((px & 3) !== 0) continue;
          for (let dy = -1; dy <= 1; dy += 1) {
            const py = point.y + dy;
            if ((py & 3) !== 0) continue;
            clearance.add(gridKey(px >> 2, py >> 2));
          }
        }
      }
    }
  }

  const edgePenalty = new Set();
  for (const bounds of boundsList) {
    const x0 = bounds.x;
    const y0 = bounds.y;
    const x1 = bounds.x + bounds.w;
    const y1 = bounds.y + bounds.h;
    const startX = Math.ceil((x0 - 2) / WIRE_GRID) * WIRE_GRID;
    const startY = Math.ceil((y0 - 2) / WIRE_GRID) * WIRE_GRID;
    for (let x = startX; x <= x1 + 2; x += WIRE_GRID) {
      for (let y = startY; y <= y1 + 2; y += WIRE_GRID) {
        const inside = x0 < x && x < x1 && y0 < y && y < y1;
        if (!inside) {
          edgePenalty.add(gridKey(x >> 2, y >> 2));
        }
      }
    }
  }

  return { boundsList, pinSet, pinClearance, exactWire, clearance, edgePenalty, bandHard, bandGates };
}

// 严格校验：路径与其它导线的每一个接触点都必须是“直穿 + 垂直 + 非顶点/端点 + 单线”。
function validateCrossings(state, points) {
  const { meta } = buildWireMeta(state);
  return validateCrossingsWithMeta(meta, points);
}

function validateCrossingsWithMeta(meta, points) {
  const expanded = polylinePoints(points);
  if (expanded.length < 3) {
    return true;
  }

  for (let i = 1; i < expanded.length - 1; i += 1) {
    const point = expanded[i];
    const entries = meta.get(pointKey(point.x, point.y));
    if (!entries) {
      continue;
    }
    const interior = entries.filter(function (entry) {
      return !entry.isVertex && !entry.isEndpoint;
    });
    if (interior.length === 0) {
      return false;
    }
    if (interior.length > 1) {
      return false;
    }
    const entry = interior[0];
    const before = {
      x: Math.sign(point.x - expanded[i - 1].x),
      y: Math.sign(point.y - expanded[i - 1].y)
    };
    const after = {
      x: Math.sign(expanded[i + 1].x - point.x),
      y: Math.sign(expanded[i + 1].y - point.y)
    };
    if (before.x !== after.x || before.y !== after.y) {
      return false;
    }
    if (before.x * entry.dir.x + before.y * entry.dir.y !== 0) {
      return false;
    }
  }
  return true;
}

export function route(state, start, goal, opts) {
  const options = opts || {};
  const margins = options.margin === undefined ? [40, 80, 160, 320] : [options.margin];
  const maxNodes = options.maxNodes === undefined ? 200000 : options.maxNodes;
  const totalMaxNodes = 2 * maxNodes;
  let totalExpanded = 0;
  const allowTouching = options.allowTouching || [];
  const ignoreNetOf = options.ignoreNetOf || [];
  const allowCrossing = options.allowCrossing !== false;

  if (!isWireGridPoint(start) || !isWireGridPoint(goal)) {
    return { ok: false, reason: REASONS.NO_ROUTE };
  }

  const obstacles = buildObstacles(state, ignoreNetOf, { definitions: (opts || {}).definitions });
  const { boundsList, pinSet, pinClearance, exactWire, clearance, edgePenalty, bandHard, bandGates } = obstacles;
  const { meta, gateMasks } = buildWireMeta(state);

  if (isInsideComponent(start, boundsList) || isInsideComponent(goal, boundsList)) {
    return { ok: false, reason: REASONS.BLOCKED_BY_COMPONENT };
  }

  const allowSet = new Set();
  const allowNear = new Set();
  const touchPoints = [start, goal].concat(allowTouching);
  for (const point of touchPoints) {
    if ((point.x & 3) === 0 && (point.y & 3) === 0) {
      allowSet.add(gridKey(point.x >> 2, point.y >> 2));
    }
    for (let dx = -1; dx <= 1; dx += 1) {
      const px = point.x + dx;
      if ((px & 3) !== 0) continue;
      for (let dy = -1; dy <= 1; dy += 1) {
        const py = point.y + dy;
        if ((py & 3) !== 0) continue;
        allowNear.add(gridKey(px >> 2, py >> 2));
      }
    }
  }

  const startX = start.x;
  const startY = start.y;
  const goalX = goal.x;
  const goalY = goal.y;
  const startGx = startX >> 2;
  const startGy = startY >> 2;
  const goalGx = goalX >> 2;
  const goalGy = goalY >> 2;
  const startKey = gridKey(startGx, startGy);
  const goalKey = gridKey(goalGx, goalGy);

  function buildMarginGrid(margin) {
    const minX = Math.min(startX, goalX) - margin;
    const maxX = Math.max(startX, goalX) + margin;
    const minY = Math.min(startY, goalY) - margin;
    const maxY = Math.max(startY, goalY) + margin;
    const gx0 = Math.ceil(minX / WIRE_GRID);
    const gx1 = Math.floor(maxX / WIRE_GRID);
    const gy0 = Math.ceil(minY / WIRE_GRID);
    const gy1 = Math.floor(maxY / WIRE_GRID);
    const W = gx1 - gx0 + 1;
    const H = gy1 - gy0 + 1;
    const cellCount = W * H;
    const cellFlags = new Uint8Array(cellCount);
    const gateMask = new Uint8Array(cellCount);
    const bandGateMask = new Uint8Array(cellCount);
    const edgeBlocked = new Uint8Array(cellCount);

    function markSet(set, flag, skipFn) {
      for (const key of set) {
        if (skipFn && skipFn(key)) continue;
        const gx = Math.floor(key / GRID_STRIDE) - GRID_OFFSET;
        if (gx < gx0 || gx > gx1) continue;
        const gy = (key % GRID_STRIDE) - GRID_OFFSET;
        if (gy < gy0 || gy > gy1) continue;
        cellFlags[(gy - gy0) * W + (gx - gx0)] |= flag;
      }
    }

    for (const bounds of boundsList) {
      const rx0 = Math.max(gx0, Math.floor(bounds.x / WIRE_GRID) + 1);
      const rx1 = Math.min(gx1, Math.ceil((bounds.x + bounds.w) / WIRE_GRID) - 1);
      const ry0 = Math.max(gy0, Math.floor(bounds.y / WIRE_GRID) + 1);
      const ry1 = Math.min(gy1, Math.ceil((bounds.y + bounds.h) / WIRE_GRID) - 1);
      for (let gy = ry0; gy <= ry1; gy += 1) {
        const row = (gy - gy0) * W;
        for (let gx = rx0; gx <= rx1; gx += 1) {
          cellFlags[row + (gx - gx0)] |= FLAG_HARD_BLOCKED;
        }
      }

      const x0 = bounds.x;
      const x1 = bounds.x + bounds.w;
      const y0 = bounds.y;
      const y1 = bounds.y + bounds.h;
      const hStart = Math.max(gx0, Math.floor(x0 / WIRE_GRID));
      const hEnd = Math.min(gx1, Math.ceil(x1 / WIRE_GRID));
      for (const ey of [y0, y1]) {
        if ((ey & 3) !== 0) continue;
        const gy = ey >> 2;
        if (gy < gy0 || gy > gy1) continue;
        const row = (gy - gy0) * W;
        for (let gx = hStart; gx <= hEnd; gx += 1) {
          const x = gx * WIRE_GRID;
          const cur = { x, y: ey };
          let mask = 0;
          if (segmentOverlapsBoundsEdge({ x: x - WIRE_GRID, y: ey }, cur, bounds)) mask |= 1;
          if (segmentOverlapsBoundsEdge({ x: x + WIRE_GRID, y: ey }, cur, bounds)) mask |= 2;
          if (mask) edgeBlocked[row + (gx - gx0)] |= mask;
        }
      }

      const vStart = Math.max(gy0, Math.floor(y0 / WIRE_GRID));
      const vEnd = Math.min(gy1, Math.ceil(y1 / WIRE_GRID));
      for (const ex of [x0, x1]) {
        if ((ex & 3) !== 0) continue;
        const gx = ex >> 2;
        if (gx < gx0 || gx > gx1) continue;
        const col = gx - gx0;
        for (let gy = vStart; gy <= vEnd; gy += 1) {
          const y = gy * WIRE_GRID;
          const cur = { x: ex, y };
          let mask = 0;
          if (segmentOverlapsBoundsEdge({ x: ex, y: y - WIRE_GRID }, cur, bounds)) mask |= 4;
          if (segmentOverlapsBoundsEdge({ x: ex, y: y + WIRE_GRID }, cur, bounds)) mask |= 8;
          if (mask) edgeBlocked[(gy - gy0) * W + col] |= mask;
        }
      }
    }

    markSet(pinSet, FLAG_HARD_BLOCKED, key => key === startKey || key === goalKey);
    markSet(pinClearance, FLAG_HARD_BLOCKED, key => allowNear.has(key));
    markSet(bandHard, FLAG_HARD_BLOCKED);
    markSet(exactWire, FLAG_EXACT_WIRE);
    markSet(exactWire, FLAG_EXACT_BLOCKED, key => allowSet.has(key));
    markSet(clearance, FLAG_CLEAR_BLOCKED, key => allowNear.has(key));
    markSet(edgePenalty, FLAG_EDGE_PENALTY);

    for (const [key, mask] of gateMasks) {
      const gx = Math.floor(key / GRID_STRIDE) - GRID_OFFSET;
      if (gx < gx0 || gx > gx1) continue;
      const gy = (key % GRID_STRIDE) - GRID_OFFSET;
      if (gy < gy0 || gy > gy1) continue;
      gateMask[(gy - gy0) * W + (gx - gx0)] = mask;
    }

    for (const [key, mask] of bandGates) {
      const gx = Math.floor(key / GRID_STRIDE) - GRID_OFFSET;
      if (gx < gx0 || gx > gx1) continue;
      const gy = (key % GRID_STRIDE) - GRID_OFFSET;
      if (gy < gy0 || gy > gy1) continue;
      const idx = (gy - gy0) * W + (gx - gx0);
      cellFlags[idx] |= FLAG_BAND_BLOCKED;
      bandGateMask[idx] = mask;
    }

    return { gx0, gx1, gy0, gy1, W, H, cellFlags, gateMask, bandGateMask, edgeBlocked };
  }

  function search(grid, useCrossing) {
    if (startX === goalX && startY === goalY) {
      return { ok: true, points: [{ x: startX, y: startY }] };
    }

    const { gx0, gy0, W, H, cellFlags, gateMask, bandGateMask, edgeBlocked } = grid;
    const sLx = startGx - gx0;
    const sLy = startGy - gy0;
    const gLx = goalGx - gx0;
    const gLy = goalGy - gy0;
    const startCell = sLy * W + sLx;
    const goalCell = gLy * W + gLx;
    if ((cellFlags[startCell] & (FLAG_HARD_BLOCKED | FLAG_BAND_BLOCKED)) !== 0 ||
        (cellFlags[goalCell] & (FLAG_HARD_BLOCKED | FLAG_BAND_BLOCKED)) !== 0) {
      return { ok: false, reason: REASONS.NO_ROUTE };
    }

    function isBlocked(cell, dir) {
      const flags = cellFlags[cell];
      if ((flags & FLAG_HARD_BLOCKED) !== 0) return true;
      const bit = 1 << dir;
      if ((edgeBlocked[cell] & bit) !== 0) return true;
      if ((flags & FLAG_BAND_BLOCKED) !== 0) {
        if (!useCrossing || (bandGateMask[cell] & bit) === 0) return true;
      }
      const gate = useCrossing && ((gateMask[cell] & bit) !== 0);
      if (!gate && (flags & (FLAG_EXACT_BLOCKED | FLAG_CLEAR_BLOCKED)) !== 0) return true;
      return false;
    }

    // 目标四个入方向全部被阻断或前驱不可达时，无需展开任何节点。
    let goalEnterable = false;
    for (let dir = 0; dir < 4; dir += 1) {
      const px = gLx - DIR_DX[dir];
      const py = gLy - DIR_DY[dir];
      if (px < 0 || px >= W || py < 0 || py >= H) continue;
      if (!isBlocked(goalCell, dir)) {
        const prevCell = py * W + px;
        if ((cellFlags[prevCell] & FLAG_HARD_BLOCKED) === 0 || (px === sLx && py === sLy)) {
          goalEnterable = true;
          break;
        }
      }
    }
    if (!goalEnterable) {
      return { ok: false, reason: REASONS.NO_ROUTE };
    }

    const stateCount = W * H * 4;
    const best = new Float64Array(stateCount);
    best.fill(Infinity);
    const prevOf = new Int32Array(stateCount);
    prevOf.fill(-1);
    const visited = new Uint8Array(stateCount);
    const heap = createFlatMinHeap(256);
    let seq = 0;

    for (let dir = 0; dir < 4; dir += 1) {
      const nx = sLx + DIR_DX[dir];
      const ny = sLy + DIR_DY[dir];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nCell = ny * W + nx;
      if (isBlocked(nCell, dir)) continue;
      const flags = cellFlags[nCell];
      const eCost = (flags & FLAG_EDGE_PENALTY) !== 0 ? 300 : 0;
      const cCost = (useCrossing && (flags & FLAG_EXACT_WIRE) !== 0 && (gateMask[nCell] & (1 << dir)) !== 0)
        ? CROSS_COST
        : 0;
      const bCost = (useCrossing && (flags & FLAG_BAND_BLOCKED) !== 0)
        ? (CROSS_COST >> 1)
        : 0;
      const cost = 1000 + eCost + cCost + bCost;
      const nState = (nCell << 2) | dir;
      if (best[nState] <= cost) continue;
      best[nState] = cost;
      prevOf[nState] = -1;
      heap.push(cost, seq, nState);
      seq += 1;
    }

    let expanded = 0;
    let goalState = -1;
    const popped = { cost: 0, state: 0 };

    while (heap.size() > 0) {
      heap.pop(popped);
      const curState = popped.state;
      const curCost = popped.cost;
      if (best[curState] !== curCost) continue;
      if (visited[curState]) continue;
      // Only valid states that are actually processed consume either budget.
      // The route-wide budget spans all margins and both crossing modes.
      if (expanded + 1 > maxNodes || totalExpanded + 1 > totalMaxNodes) {
        return { ok: false, reason: REASONS.NO_ROUTE };
      }
      visited[curState] = 1;
      expanded += 1;
      totalExpanded += 1;

      const curCell = curState >> 2;
      if (curCell === goalCell) {
        goalState = curState;
        break;
      }

      const curDir = curState & 3;
      const curLy = (curCell / W) | 0;
      const curLx = curCell - curLy * W;
      const curBandCrossing = useCrossing && ((cellFlags[curCell] & FLAG_BAND_BLOCKED) !== 0);

      for (let dir = 0; dir < 4; dir += 1) {
        if (curBandCrossing && dir !== curDir) continue;
        const nx = curLx + DIR_DX[dir];
        const ny = curLy + DIR_DY[dir];
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const nCell = ny * W + nx;
        if (isBlocked(nCell, dir)) continue;
        const flags = cellFlags[nCell];
        const turn = dir === curDir ? 0 : 1;
        const eCost = (flags & FLAG_EDGE_PENALTY) !== 0 ? 300 : 0;
        const cCost = (useCrossing && (flags & FLAG_EXACT_WIRE) !== 0 && (gateMask[nCell] & (1 << dir)) !== 0)
          ? CROSS_COST
          : 0;
        const bCost = (useCrossing && (flags & FLAG_BAND_BLOCKED) !== 0)
          ? (CROSS_COST >> 1)
          : 0;
        const cost = curCost + 1000 + turn + eCost + cCost + bCost;
        const nState = (nCell << 2) | dir;
        if (best[nState] <= cost) continue;
        best[nState] = cost;
        prevOf[nState] = curState;
        heap.push(cost, seq, nState);
        seq += 1;
      }
    }

    if (goalState === -1) {
      return { ok: false, reason: REASONS.NO_ROUTE };
    }

    const reversed = [];
    let cursor = goalState;
    while (cursor !== -1) {
      const cell = cursor >> 2;
      const ly = (cell / W) | 0;
      const lx = cell - ly * W;
      reversed.push({ x: (lx + gx0) * WIRE_GRID, y: (ly + gy0) * WIRE_GRID });
      cursor = prevOf[cursor];
    }
    reversed.reverse();
    const points = simplify([{ x: startX, y: startY }].concat(reversed));
    return { ok: true, points };
  }

  for (const margin of margins) {
    const grid = buildMarginGrid(margin);
    if (allowCrossing) {
      const relaxed = search(grid, true);
      if (relaxed.ok && validateCrossingsWithMeta(meta, relaxed.points)) {
        return relaxed;
      }
      if (totalExpanded >= totalMaxNodes) {
        return { ok: false, reason: REASONS.NO_ROUTE };
      }
    }
    const strict = search(grid, false);
    if (strict.ok) {
      return strict;
    }
    if (totalExpanded >= totalMaxNodes) {
      return strict;
    }
  }

  return { ok: false, reason: REASONS.NO_ROUTE };
}

const BAND_GATE_V = 1;
const BAND_GATE_H = 2;
const BAND_MUST_DOWN = 4;
const BAND_MUST_UP = 8;
const BAND_MUST_RIGHT = 16;
const BAND_MUST_LEFT = 32;
const BAND_CROSS_COST = 75;

// 4 位数据线在格心网格上的自动布线。
// 路径节点是布线格中心（坐标 2 mod 4）；障碍格按完整闭合格子判定：
// - 元件边界/内部、管脚点；
// - 其它 4 位线的占用格及其共享边（至少间隔一个空格）；
// - 普通导线经过/贴靠的格子边界。
// 允许垂直直穿普通导线和其它 4 位线的直段内部（由 allowCrossing 控制，默认开启），
// 并在必要时回退到无交叉严格路由。
export function routeBand(state, start, goal, opts = {}) {
  if (!isBandLatticePoint(start) || !isBandLatticePoint(goal)) {
    return { ok: false, reason: REASONS.NO_ROUTE };
  }
  if (start.x === goal.x && start.y === goal.y) {
    return { ok: true, points: [{ x: start.x, y: start.y }] };
  }
  const startCell = bandCellOfPoint(start);
  const goalCell = bandCellOfPoint(goal);
  if (!startCell || !goalCell) {
    return { ok: false, reason: REASONS.NO_ROUTE };
  }
  const definitions = opts.definitions;
  const ignored = new Set(opts.ignoreNetOf || []);
  const allowCrossing = opts.allowCrossing !== false;
  const hardBlocked = new Set();
  const strictBlocked = new Set();
  const gateFlags = new Map();

  function blockHard(ix, iy) {
    const key = ix + ',' + iy;
    hardBlocked.add(key);
    strictBlocked.add(key);
  }
  function blockStrict(ix, iy) {
    strictBlocked.add(ix + ',' + iy);
  }
  function addBandGate(ix, iy, flag) {
    const key = ix + ',' + iy;
    gateFlags.set(key, (gateFlags.get(key) || 0) | flag);
  }
  function markRange(cx0, cx1, cy0, cy1, test, fn) {
    for (let iy = cy0; iy <= cy1; iy += 1) {
      for (let ix = cx0; ix <= cx1; ix += 1) {
        if (test(ix, iy)) fn(ix, iy);
      }
    }
  }
  const componentIds = Object.keys(state.components || {});
  for (const componentId of componentIds) {
    const component = state.components[componentId];
    const bounds = componentBounds(component, definitions);
    const x0 = Math.floor((bounds.x - WIRE_GRID) / WIRE_GRID);
    const x1 = Math.floor((bounds.x + bounds.w) / WIRE_GRID);
    const y0 = Math.floor((bounds.y - WIRE_GRID) / WIRE_GRID);
    const y1 = Math.floor((bounds.y + bounds.h) / WIRE_GRID);
    markRange(x0 - 1, x1 + 1, y0 - 1, y1 + 1, function (ix, iy) {
      return closedRectsConflict(
        { x: ix * WIRE_GRID, y: iy * WIRE_GRID, w: WIRE_GRID, h: WIRE_GRID },
        bounds
      );
    }, blockHard);
    for (const def of componentPins(component, definitions) || []) {
      const pin = pinWorld(component, def.id, definitions);
      const bx = Math.floor(pin.x / WIRE_GRID);
      const by = Math.floor(pin.y / WIRE_GRID);
      for (const ix of [bx - 1, bx]) {
        for (const iy of [by - 1, by]) {
          const rect = { x: ix * WIRE_GRID, y: iy * WIRE_GRID, w: WIRE_GRID, h: WIRE_GRID };
          if (pointInClosedRect(pin, rect)) blockHard(ix, iy);
        }
      }
    }
  }
  for (const wireId of Object.keys(state.wires || {})) {
    if (ignored.has(wireId)) continue;
    const wire = state.wires[wireId];
    if (wire && wire.width === 4) {
      const cells = bandCellsForPoints(wire.points);
      if (!cells) continue;
      for (const cell of cells) {
        blockStrict(cell.ix, cell.iy);
        blockStrict(cell.ix - 1, cell.iy);
        blockStrict(cell.ix + 1, cell.iy);
        blockStrict(cell.ix, cell.iy - 1);
        blockStrict(cell.ix, cell.iy + 1);
      }
      const points = wire.points || [];
      const interiorKeys = new Set();
      for (let i = 1; i < points.length; i += 1) {
        const ca = bandCellOfPoint(points[i - 1]);
        const cb = bandCellOfPoint(points[i]);
        if (!ca || !cb) continue;
        if (ca.iy === cb.iy && ca.ix !== cb.ix) {
          const x0 = Math.min(ca.ix, cb.ix);
          const x1 = Math.max(ca.ix, cb.ix);
          for (let ix = x0 + 1; ix <= x1 - 1; ix += 1) {
            interiorKeys.add(ix + ',' + ca.iy);
            addBandGate(ix, ca.iy - 1, BAND_GATE_V | BAND_MUST_DOWN);
            addBandGate(ix, ca.iy, BAND_GATE_V | BAND_MUST_DOWN | BAND_MUST_UP);
            addBandGate(ix, ca.iy + 1, BAND_GATE_V | BAND_MUST_UP);
          }
        } else if (ca.ix === cb.ix && ca.iy !== cb.iy) {
          const y0 = Math.min(ca.iy, cb.iy);
          const y1 = Math.max(ca.iy, cb.iy);
          for (let iy = y0 + 1; iy <= y1 - 1; iy += 1) {
            interiorKeys.add(ca.ix + ',' + iy);
            addBandGate(ca.ix - 1, iy, BAND_GATE_H | BAND_MUST_RIGHT);
            addBandGate(ca.ix, iy, BAND_GATE_H | BAND_MUST_RIGHT | BAND_MUST_LEFT);
            addBandGate(ca.ix + 1, iy, BAND_GATE_H | BAND_MUST_LEFT);
          }
        }
      }
      for (const point of points) {
        const cv = bandCellOfPoint(point);
        if (!cv) continue;
        blockHard(cv.ix, cv.iy);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cv.ix + dx;
          const ny = cv.iy + dy;
          if (!interiorKeys.has(nx + ',' + ny)) {
            blockHard(nx, ny);
          }
        }
      }
      continue;
    }
    const points = (wire && wire.points) || [];
    for (const point of points) {
      const bx = Math.floor(point.x / WIRE_GRID);
      const by = Math.floor(point.y / WIRE_GRID);
      for (const ix of [bx - 1, bx]) {
        for (const iy of [by - 1, by]) {
          const rect = { x: ix * WIRE_GRID, y: iy * WIRE_GRID, w: WIRE_GRID, h: WIRE_GRID };
          if (pointInClosedRect(point, rect)) blockHard(ix, iy);
        }
      }
    }
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      if (a.y === b.y && a.x !== b.x && (a.y % WIRE_GRID) === 0) {
        const gy = a.y / WIRE_GRID;
        const ix0 = Math.floor(minX / WIRE_GRID);
        const ix1 = Math.ceil(maxX / WIRE_GRID) - 1;
        for (let ix = ix0; ix <= ix1; ix += 1) {
          blockStrict(ix, gy - 1);
          blockStrict(ix, gy);
          addBandGate(ix, gy - 1, BAND_GATE_V | BAND_MUST_DOWN);
          addBandGate(ix, gy, BAND_GATE_V | BAND_MUST_UP);
        }
        continue;
      }
      if (a.x === b.x && a.y !== b.y && (a.x % WIRE_GRID) === 0) {
        const gx = a.x / WIRE_GRID;
        const iy0 = Math.floor(minY / WIRE_GRID);
        const iy1 = Math.ceil(maxY / WIRE_GRID) - 1;
        for (let iy = iy0; iy <= iy1; iy += 1) {
          blockStrict(gx - 1, iy);
          blockStrict(gx, iy);
          addBandGate(gx - 1, iy, BAND_GATE_H | BAND_MUST_RIGHT);
          addBandGate(gx, iy, BAND_GATE_H | BAND_MUST_LEFT);
        }
        continue;
      }
      const ix0 = Math.floor(minX / WIRE_GRID) - 1;
      const ix1 = Math.floor(maxX / WIRE_GRID) + 1;
      const iy0 = Math.floor(minY / WIRE_GRID) - 1;
      const iy1 = Math.floor(maxY / WIRE_GRID) + 1;
      markRange(ix0, ix1, iy0, iy1, function (ix, iy) {
        const rx0 = ix * WIRE_GRID;
        const ry0 = iy * WIRE_GRID;
        const rx1 = rx0 + WIRE_GRID;
        const ry1 = ry0 + WIRE_GRID;
        if (a.y === b.y) {
          if (a.y < ry0 || a.y > ry1) return false;
          return Math.min(maxX, rx1) - Math.max(minX, rx0) > 0;
        }
        if (a.x === b.x) {
          if (a.x < rx0 || a.x > rx1) return false;
          return Math.min(maxY, ry1) - Math.max(minY, ry0) > 0;
        }
        return false;
      }, blockHard);
    }
  }

  const startKey = startCell.ix + ',' + startCell.iy;
  const goalKey = goalCell.ix + ',' + goalCell.iy;
  const margins = opts.margin === undefined ? [40, 80, 160, 320] : [opts.margin];
  const maxNodes = opts.maxNodes === undefined ? 200000 : opts.maxNodes;
  const totalMaxNodes = maxNodes * 2;
  let totalExpanded = 0;

  function search(margin, useCrossing) {
    const minX = Math.min(start.x, goal.x) - margin;
    const maxX = Math.max(start.x, goal.x) + margin;
    const minY = Math.min(start.y, goal.y) - margin;
    const maxY = Math.max(start.y, goal.y) + margin;
    const gx0 = Math.floor((minX - 2) / WIRE_GRID);
    const gx1 = Math.ceil((maxX - 2) / WIRE_GRID);
    const gy0 = Math.floor((minY - 2) / WIRE_GRID);
    const gy1 = Math.ceil((maxY - 2) / WIRE_GRID);
    const W = gx1 - gx0 + 1;
    const H = gy1 - gy0 + 1;
    const total = W * H * 4;
    const best = new Float64Array(total);
    best.fill(Infinity);
    const prev = new Int32Array(total);
    prev.fill(-1);
    const visited = new Uint8Array(total);
    const heap = createFlatMinHeap(256);
    let seq = 0;
    function idxOf(ix, iy, dir) {
      return (((iy - gy0) * W + (ix - gx0)) << 2) | (dir & 3);
    }
    function canEnter(ix, iy, nd) {
      const key = ix + ',' + iy;
      if (key === startKey || key === goalKey) return true;
      if (!useCrossing) return !strictBlocked.has(key);
      if (hardBlocked.has(key)) return false;
      const gate = gateFlags.get(key) || 0;
      if (gate === 0) return true;
      if ((gate & BAND_GATE_V) !== 0 && (gate & BAND_GATE_H) !== 0) return false;
      if ((gate & BAND_GATE_V) !== 0) return nd === 2 || nd === 3;
      if ((gate & BAND_GATE_H) !== 0) return nd === 0 || nd === 1;
      return true;
    }
    for (let dir = 0; dir < 4; dir += 1) {
      const stateId = idxOf(startCell.ix, startCell.iy, dir);
      best[stateId] = 0;
      heap.push(0, seq, stateId);
      seq += 1;
    }
    let expanded = 0;
    let found = -1;
    const popped = { cost: 0, state: 0 };
    while (heap.size() > 0) {
      heap.pop(popped);
      const cur = popped.state;
      const curCost = popped.cost;
      if (visited[cur]) continue;
      if (curCost !== best[cur]) continue;
      if (expanded + 1 > maxNodes || totalExpanded + 1 > totalMaxNodes) {
        return { ok: false, reason: REASONS.NO_ROUTE };
      }
      visited[cur] = 1;
      expanded += 1;
      totalExpanded += 1;
      const dir = cur & 3;
      const cell = cur >> 2;
      const cy = Math.floor(cell / W) + gy0;
      const cx = cell % W + gx0;
      if (cx === goalCell.ix && cy === goalCell.iy) {
        found = cur;
        break;
      }
      const cGate = (useCrossing && curCost > 0) ? (gateFlags.get(cx + ',' + cy) || 0) : 0;
      for (let nd = 0; nd < 4; nd += 1) {
        if (nd === (dir ^ 1) && curCost > 0) continue;
        if (cGate !== 0) {
          if (dir === 2 && (cGate & BAND_MUST_DOWN) !== 0 && nd !== 2) continue;
          if (dir === 3 && (cGate & BAND_MUST_UP) !== 0 && nd !== 3) continue;
          if (dir === 0 && (cGate & BAND_MUST_RIGHT) !== 0 && nd !== 0) continue;
          if (dir === 1 && (cGate & BAND_MUST_LEFT) !== 0 && nd !== 1) continue;
        }
        const nx = cx + DIR_DX[nd];
        const ny = cy + DIR_DY[nd];
        if (nx < gx0 || nx > gx1 || ny < gy0 || ny > gy1) continue;
        if (!canEnter(nx, ny, nd)) continue;
        const next = idxOf(nx, ny, nd);
        const crossPenalty = (useCrossing && gateFlags.has(nx + ',' + ny)) ? BAND_CROSS_COST : 0;
        const stepCost = 1000 + (nd === dir ? 0 : 1) + crossPenalty;
        const gCost = curCost + stepCost;
        if (gCost < best[next]) {
          best[next] = gCost;
          prev[next] = cur;
          heap.push(gCost, seq, next);
          seq += 1;
        }
      }
    }
    if (found === -1) return { ok: false, reason: REASONS.NO_ROUTE };
    const cells = [];
    let cursor = found;
    while (cursor !== -1) {
      const cell = cursor >> 2;
      const cy = Math.floor(cell / W) + gy0;
      const cx = cell % W + gx0;
      cells.push({ x: cx * WIRE_GRID + 2, y: cy * WIRE_GRID + 2 });
      cursor = prev[cursor];
    }
    cells.reverse();
    return { ok: true, points: simplify(cells) };
  }

  for (const margin of margins) {
    if (allowCrossing) {
      const relaxed = search(margin, true);
      if (relaxed.ok) return relaxed;
      if (totalExpanded >= totalMaxNodes) return relaxed;
    }
    const strict = search(margin, false);
    if (strict.ok) return strict;
    if (totalExpanded >= totalMaxNodes) return strict;
  }
  return { ok: false, reason: REASONS.NO_ROUTE };
}

export { validateCrossings, buildWireMeta };
