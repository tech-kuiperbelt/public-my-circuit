// Drawing annotations only: never part of connectivity or simulation state.
import { buildNets } from './nets.js';

export const NET_COLORS = Object.freeze([
  ['#ff9033', '亮橙'], ['#4791ff', '亮蓝'], ['#8c9eff', '靛蓝'], ['#b967ff', '紫罗兰'],
  ['#ed55ff', '洋红'], ['#ff70c5', '玫粉'], ['#c6ff00', '青柠'], ['#f5f7ff', '亮白']
].map(([color, label]) => Object.freeze({ color, label })));

// Legacy annotations retain their palette position and ordering on restoration.
const LEGACY_COLORS = ['#ef7777', '#f4a261', '#e9d66b', '#78c990', '#67cbd0', '#80aaff', '#b599ed', '#e997cb'];
function canonicalColor(color) {
  if (color === '#00e5ff') return NET_COLORS[0].color; // 首色亮青已改作导线选中外沿。
  if (NET_COLORS.some(entry => entry.color === color)) return color;
  const index = LEGACY_COLORS.indexOf(color);
  return index < 0 ? null : NET_COLORS[index].color;
}
function canonicalAnnotation(value) {
  return isValidNetColor(value) ? { color: canonicalColor(value.color), order: value.order } : null;
}

export function isValidNetColor(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    canonicalColor(value.color) !== null &&
    Number.isSafeInteger(value.order) && value.order > 0;
}

export function preferredNetColor(a, b) {
  a = canonicalAnnotation(a);
  b = canonicalAnnotation(b);
  if (!isValidNetColor(a)) return isValidNetColor(b) ? b : null;
  if (!isValidNetColor(b)) return a;
  if (a.order !== b.order) return a.order > b.order ? a : b;
  const index = value => NET_COLORS.findIndex(entry => entry.color === value.color);
  return index(a) >= index(b) ? a : b;
}

export function netColorOfWire(state, wireId) {
  const value = state.wires[wireId]?.netColor;
  return isValidNetColor(value) ? canonicalColor(value.color) : null;
}

// 一根物理线只能保存一种颜色。共享 4 位线的逻辑 net 在染色时
// 归为同一组，避免清除后由其他 lane 把旧颜色写回。逻辑连接不变。
function* colorGroups(state, definitions, target) {
  const { nets, netIdsOfWire } = buildNets(state, { definitions });
  if (!netIdsOfWire) {
    for (const net of nets) {
      if (target === undefined || net.wireIds.includes(target)) yield net.wireIds;
    }
    return;
  }
  const remaining = new Map(nets.map(net => [net.id, net]));
  for (const net of remaining.values()) {
    if (target !== undefined && !net.wireIds.includes(target)) continue;
    const wires = new Set();
    const pending = [net.id];
    while (pending.length) {
      const id = pending.pop();
      const current = remaining.get(id);
      if (!current) continue;
      remaining.delete(id);
      for (const wireId of current.wireIds) {
        if (wires.has(wireId)) continue;
        wires.add(wireId);
        for (const lane of netIdsOfWire[wireId]) {
          if (remaining.has(lane)) pending.push(lane);
        }
      }
    }
    yield [...wires];
  }
}

export function normalizeNetColors(state, definitions) {
  if (!Object.values(state.wires).some(wire => wire.netColor !== undefined)) return state;
  let result = state;
  for (const wireIds of colorGroups(state, definitions)) {
    const winner = wireIds.reduce((value, id) => preferredNetColor(value, state.wires[id].netColor), null);
    for (const id of wireIds) {
      const old = state.wires[id].netColor;
      if ((!winner && old === undefined) ||
          (winner && old?.color === winner.color && old?.order === winner.order)) continue;
      if (result === state) result = { ...state, wires: { ...state.wires } };
      const wire = { ...state.wires[id] };
      if (winner) wire.netColor = { ...winner };
      else delete wire.netColor;
      result.wires[id] = wire;
    }
  }
  return result;
}

function maxOrder(state) {
  return Object.values(state.wires).reduce((max, wire) =>
    isValidNetColor(wire.netColor) ? Math.max(max, wire.netColor.order) : max, 0);
}

export function setNetColorCommand(state, wireId, color, definitions) {
  if (!state.wires[wireId]) return { ok: false, reason: 'INVALID_NET_COLOR_TARGET' };
  if (color !== null && canonicalColor(color) === null) {
    return { ok: false, reason: 'INVALID_NET_COLOR' };
  }
  color = color === null ? null : canonicalColor(color);
  const [wireIds] = colorGroups(state, definitions, wireId);
  if (!wireIds) return { ok: false, reason: 'INVALID_NET_COLOR_TARGET' };
  if (color === null && wireIds.every(id => netColorOfWire(state, id) === null)) {
    return { ok: true, state, geometryOnly: true };
  }
  const order = maxOrder(state) + 1;
  if (color !== null && !Number.isSafeInteger(order)) {
    return { ok: false, reason: 'NET_COLOR_ORDER_EXHAUSTED' };
  }
  const draft = { ...state, wires: { ...state.wires } };
  for (const id of wireIds) {
    const wire = { ...state.wires[id] };
    if (color === null) delete wire.netColor;
    else wire.netColor = { color, order };
    draft.wires[id] = wire;
  }
  return { ok: true, state: draft, geometryOnly: true };
}

// Preserve source ordering while making copied/imported annotations newer than the target.
export function remapCopiedNetColors(state, wires) {
  const orders = [...new Set(wires.filter(wire => isValidNetColor(wire.netColor))
    .map(wire => wire.netColor.order))].sort((a, b) => a - b);
  const max = maxOrder(state);
  if (!Number.isSafeInteger(max + orders.length)) return null;
  return new Map(orders.map((order, index) => [order, max + index + 1]));
}

export function extractNetColors(state) {
  const colors = {};
  for (const [wireId, wire] of Object.entries(state?.wires || {})) {
    const value = canonicalAnnotation(wire?.netColor);
    if (value) colors[wireId] = value;
  }
  return colors;
}

export function applyNetColors(state, netColors, definitions) {
  if (!netColors || typeof netColors !== 'object' || Array.isArray(netColors)) return null;
  const wires = state?.wires || {};
  for (const [wireId, value] of Object.entries(netColors)) {
    if (!Object.hasOwn(wires, wireId) || !isValidNetColor(value)) return null;
  }
  const nextWires = {};
  for (const [wireId, wire] of Object.entries(wires)) {
    const copy = { ...wire };
    if (Object.hasOwn(netColors, wireId)) copy.netColor = canonicalAnnotation(netColors[wireId]);
    else delete copy.netColor;
    nextWires[wireId] = copy;
  }
  return normalizeNetColors({ ...state, wires: nextWires }, definitions);
}
