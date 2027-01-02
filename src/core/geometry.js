import { getDefinition } from './definition-source.js';
// 几何契约：格坐标、引脚偏移、顺时针旋转与引脚世界坐标。
export const CELL = 20;
// 一个元件格切成 5×5 个 4 单位布线子格。
export const WIRE_GRID = CELL / 5;

export function snapToWireGrid(value) {
  return Math.round(value / WIRE_GRID) * WIRE_GRID;
}

export function isWireGridPoint(point) {
  return Boolean(point) &&
    Number.isInteger(point.x) &&
    Number.isInteger(point.y) &&
    point.x % WIRE_GRID === 0 &&
    point.y % WIRE_GRID === 0;
}

const definitionPinCache = new WeakMap();
const staticPinEntries = new WeakMap();

function pinEntry(pins) {
  const byId = new Map();
  for (let i = 0; i < pins.length; i += 1) {
    const pin = pins[i];
    if (!byId.has(pin.id)) byId.set(pin.id, pin);
  }
  return { pins, byId };
}

// 与历史上逐字段比较保持一致：顶层引用缓存，原地改端口字段或重排仍会失效。
function pinsStale(pins, ports) {
  if (pins.length !== ports.length) return true;
  for (let i = 0; i < pins.length; i += 1) {
    const pin = pins[i];
    const port = ports[i];
    if (pin.id !== port.id ||
        pin.dir !== (port.direction === 'in' ? 'in' : 'out') ||
        pin.width !== (port.width === 4 ? 4 : undefined) ||
        pin.side !== (port.side || null) ||
        pin.offset !== (port.offset || null) ||
        pin.slot !== (Number.isInteger(port.slot) ? port.slot : null)) {
      return true;
    }
  }
  return false;
}

function componentPinsEntry(component, definitions) {
  if (!component) return null;
  if (component.type !== 'CUSTOM') {
    const pins = COMPONENT_PINS[component.type];
    if (!pins) return null;
    let entry = staticPinEntries.get(pins);
    if (!entry) {
      entry = pinEntry(pins);
      staticPinEntries.set(pins, entry);
    }
    return entry;
  }
  const definition = getDefinition(definitions, component.definitionId);
  if (!definition || !Array.isArray(definition.ports)) {
    return null;
  }
  const ports = definition.ports;
  let entry = definitionPinCache.get(definition);
  if (entry && !pinsStale(entry.pins, ports)) {
    return entry;
  }
  const pins = Object.freeze(ports.map(function (port) {
    const pin = {
      id: port.id,
      label: port.name || port.id,
      dir: port.direction === 'in' ? 'in' : 'out',
      side: port.side || null,
      slot: Number.isInteger(port.slot) ? port.slot : null,
      offset: port.offset || null
    };
    if (port.width === 4) pin.width = 4;
    return Object.freeze(pin);
  }));
  entry = pinEntry(pins);
  definitionPinCache.set(definition, entry);
  return entry;
}

export function componentDefinition(component, definitions) {
  if (!component || component.type !== 'CUSTOM') {
    return null;
  }
  return getDefinition(definitions, component.definitionId);
}

export const COMPONENT_SIZES = Object.freeze({
  '7SEG_DISPLAY': Object.freeze({ rows: 2, cols: 1 }),
  HEX_DISPLAY: Object.freeze({ rows: 2, cols: 1 }),
  DISPLAY_64x32: Object.freeze({ rows: 2, cols: 2 }),
  DOT_MATRIX_64x32: Object.freeze({ rows: 2, cols: 2 }),
  GAMEPAD8: Object.freeze({ rows: 1, cols: 2 }),
  KEYBOARD8: Object.freeze({ rows: 1, cols: 2 }),
  ROM: Object.freeze({ rows: 2, cols: 2 }),
  TONE_GENERATOR: Object.freeze({ rows: 2, cols: 2 })
});

export function componentSize(component, definitions) {
  if (!component) {
    return { rows: 1, cols: 1 };
  }
  if (component.type !== 'CUSTOM') {
    const fixed = COMPONENT_SIZES[component.type];
    return fixed ? { rows: fixed.rows, cols: fixed.cols } : { rows: 1, cols: 1 };
  }
  const definition = componentDefinition(component, definitions);
  const rows = definition && definition.size && Number.isInteger(definition.size.rows) && definition.size.rows > 0
    ? definition.size.rows
    : 1;
  const cols = definition && definition.size && Number.isInteger(definition.size.cols) && definition.size.cols > 0
    ? definition.size.cols
    : 1;
  return { rows, cols };
}

export function slotCount(rows, cols, side) {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) {
    return 0;
  }
  if (side === 'top' || side === 'bottom') return cols * 5 - 1;
  if (side === 'left' || side === 'right') return rows * 5 - 1;
  return 0;
}

// 旧槽位保持每格 4/8/12/16 的坐标；交界点槽位追加在旧编号之后，避免移动已有管脚。
export function slotOffset(rows, cols, side, slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= slotCount(rows, cols, side)) {
    return null;
  }
  const cells = side === 'top' || side === 'bottom' ? cols : rows;
  const tangent = slot < cells * 4
    ? CELL * Math.floor(slot / 4) + WIRE_GRID * ((slot % 4) + 1)
    : CELL * (slot - cells * 4 + 1);
  if (side === 'top') return { x: tangent, y: 0 };
  if (side === 'bottom') return { x: tangent, y: rows * CELL };
  if (side === 'left') return { x: 0, y: tangent };
  if (side === 'right') return { x: cols * CELL, y: tangent };
  return null;
}

export function rotatePointInRect(point, width, height, steps) {
  const n = ((steps % 4) + 4) % 4;
  let x = point.x;
  let y = point.y;
  for (let i = 0; i < n; i += 1) {
    const nx = height - y;
    const ny = x;
    x = nx;
    y = ny;
    const swap = width;
    width = height;
    height = swap;
  }
  return { x, y };
}

// 定义驱动管脚：Meta 使用静态表；CUSTOM 从 definition.ports 派生。
// 本接口只描述逻辑方向与稳定 ID，外部槽位布局由后续 UI 步骤补充。
export function componentPins(component, definitions) {
  const entry = componentPinsEntry(component, definitions);
  return entry ? entry.pins : null;
}

export const PLUG4_TYPE = 'PLUG4';
export const PLUG4_BUS_PIN_ID = 'bus';

export function isPassivePin(pinDef) {
  return Boolean(pinDef && (pinDef.passive === true || pinDef.dir === 'passive'));
}

function displayInput(id, side, x, y) {
  return Object.freeze({ id, label: id.toUpperCase(), dir: 'in', side, offset: Object.freeze({ x, y }) });
}

// 每 4 位占一格，与 PLUG4 的四个单线接点对齐。
function displayBits(prefix, side, count) {
  return Array.from({ length: count }, (_, i) =>
    displayInput(prefix + i, side, side === 'left' ? 0 : 2 * CELL,
      Math.floor(i / 4) * CELL + (1 + i % 4) * WIRE_GRID));
}

// 每格底边四个标准接点，D0 到 D7 从左到右。
const deviceOutputs = Object.freeze(Array.from({length: 8}, (_,i) => Object.freeze({
  id: 'd'+i, label: 'D'+i, dir: 'out', side: 'bottom',
  offset: Object.freeze({x: Math.floor(i/4)*CELL+(1+i%4)*WIRE_GRID, y: CELL})
})));

export const COMPONENT_PINS = Object.freeze({
  GAMEPAD8: deviceOutputs,
  KEYBOARD8: Object.freeze([
    displayInput('ack', 'left', 0, 4), displayInput('clr', 'left', 0, 16),
    ...deviceOutputs,
    Object.freeze({ ...displayInput('ready', 'right', 40, 8), dir: 'out' })
  ]),
  CONST1: Object.freeze([
    Object.freeze({ id: 'out', label: 'OUT', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  TOGGLE: Object.freeze([
    Object.freeze({ id: 'out', label: 'OUT', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  TOGGLE4: Object.freeze([0, 1, 2, 3].map(index => Object.freeze({
    id: 'out' + index,
    label: 'BIT ' + index,
    dir: 'out',
    offset: Object.freeze({ x: 20, y: (index + 1) * 4 })
  }))),
  BUTTON: Object.freeze([
    Object.freeze({ id: 'out', label: 'OUT', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  CLOCK: Object.freeze([
    Object.freeze({ id: 'out', label: 'OUT', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  NOT: Object.freeze([
    Object.freeze({ id: 'in', label: 'A', dir: 'in', offset: Object.freeze({ x: 0, y: 12 }) }),
    Object.freeze({ id: 'out', label: 'Y', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  DELAY: Object.freeze([
    Object.freeze({ id: 'in', label: 'IN', dir: 'in', offset: Object.freeze({ x: 0, y: 12 }) }),
    Object.freeze({ id: 'out', label: 'OUT', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  AND: Object.freeze([
    Object.freeze({ id: 'a', label: 'A', dir: 'in', offset: Object.freeze({ x: 0, y: 4 }) }),
    Object.freeze({ id: 'b', label: 'B', dir: 'in', offset: Object.freeze({ x: 0, y: 16 }) }),
    Object.freeze({ id: 'out', label: 'Y', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  OR: Object.freeze([
    Object.freeze({ id: 'a', label: 'A', dir: 'in', offset: Object.freeze({ x: 0, y: 4 }) }),
    Object.freeze({ id: 'b', label: 'B', dir: 'in', offset: Object.freeze({ x: 0, y: 16 }) }),
    Object.freeze({ id: 'out', label: 'Y', dir: 'out', offset: Object.freeze({ x: 20, y: 12 }) })
  ]),
  LAMP: Object.freeze([
    Object.freeze({ id: 'in', label: 'IN', dir: 'in', offset: Object.freeze({ x: 0, y: 12 }) })
  ]),
  LAMP4: Object.freeze([0, 1, 2, 3].map(index => Object.freeze({
    id: 'in' + index,
    label: 'BIT ' + index,
    dir: 'in',
    offset: Object.freeze({ x: 0, y: (index + 1) * 4 })
  }))),
  '7SEG_DISPLAY': Object.freeze([
    Object.freeze({ id: 'a', label: 'A', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 4 }) }),
    Object.freeze({ id: 'b', label: 'B', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 8 }) }),
    Object.freeze({ id: 'c', label: 'C', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 12 }) }),
    Object.freeze({ id: 'd', label: 'D', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 16 }) }),
    Object.freeze({ id: 'e', label: 'E', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 24 }) }),
    Object.freeze({ id: 'f', label: 'F', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 28 }) }),
    Object.freeze({ id: 'g', label: 'G', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 32 }) }),
    Object.freeze({ id: 'dp', label: 'DP', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 36 }) })
  ]),
  HEX_DISPLAY: Object.freeze([0, 1, 2, 3].map(index => Object.freeze({
    id: 'in' + index,
    label: 'D' + index,
    dir: 'in',
    side: 'left',
    offset: Object.freeze({ x: 0, y: (index + 1) * 4 })
  }))),
  PLUG4: Object.freeze([
    ...[0, 1, 2, 3].map(index => Object.freeze({
      id: 'bit' + index,
      label: 'BIT ' + index,
      dir: 'passive',
      passive: true,
      offset: Object.freeze({ x: 0, y: (index + 1) * 4 })
    })),
    Object.freeze({
      id: PLUG4_BUS_PIN_ID,
      label: 'BUS',
      dir: 'passive',
      passive: true,
      width: 4,
      offset: Object.freeze({ x: 22, y: 10 })
    })
  ]),
  DISPLAY_64x32: Object.freeze([
    ...displayBits('a', 'left', 8),
    ...displayBits('d', 'right', 8),
    displayInput('we', 'bottom', 8, 40),
    displayInput('clk', 'bottom', 20, 40),
    displayInput('clr', 'bottom', 32, 40)
  ]),
  DOT_MATRIX_64x32: Object.freeze([
    displayInput('din', 'left', 0, 4),
    displayInput('sclk', 'left', 0, 16),
    displayInput('lat', 'left', 0, 24),
    displayInput('oe', 'left', 0, 36),
    ...displayBits('r', 'right', 5)
  ]),
  ROM: Object.freeze([
    Object.freeze({ id: 'a0', label: 'A0', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 4 }) }),
    Object.freeze({ id: 'a1', label: 'A1', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 8 }) }),
    Object.freeze({ id: 'a2', label: 'A2', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 12 }) }),
    Object.freeze({ id: 'a3', label: 'A3', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 16 }) }),
    Object.freeze({ id: 'a4', label: 'A4', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 24 }) }),
    Object.freeze({ id: 'a5', label: 'A5', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 28 }) }),
    Object.freeze({ id: 'a6', label: 'A6', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 32 }) }),
    Object.freeze({ id: 'a7', label: 'A7', dir: 'in', side: 'left', offset: Object.freeze({ x: 0, y: 36 }) }),
    Object.freeze({ id: 'd0', label: 'D0', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 4 }) }),
    Object.freeze({ id: 'd1', label: 'D1', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 8 }) }),
    Object.freeze({ id: 'd2', label: 'D2', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 12 }) }),
    Object.freeze({ id: 'd3', label: 'D3', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 16 }) }),
    Object.freeze({ id: 'd4', label: 'D4', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 24 }) }),
    Object.freeze({ id: 'd5', label: 'D5', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 28 }) }),
    Object.freeze({ id: 'd6', label: 'D6', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 32 }) }),
    Object.freeze({ id: 'd7', label: 'D7', dir: 'out', side: 'right', offset: Object.freeze({ x: 40, y: 36 }) })
  ]),
  TONE_GENERATOR: Object.freeze([
    ...displayBits('d', 'left', 8),
    ...[0, 1, 2, 3].map(i => displayInput('t' + i, 'right', 2 * CELL, (i + 1) * WIRE_GRID)),
    ...[0, 1, 2, 3].map(i => displayInput('v' + i, 'right', 2 * CELL, CELL + (i + 1) * WIRE_GRID))
  ]),
  BUZZER: Object.freeze([
    Object.freeze({ id: 'en', label: 'EN', dir: 'in', offset: Object.freeze({ x: 0, y: 12 }) })
  ])
});

// 格坐标 -> 该格左上角的世界坐标。
export function cellToWorld(cx, cy) {
  return { x: cx * CELL, y: cy * CELL };
}

// 顺时针旋转 steps 次（steps 取 0..3，按 mod 4 归一），纯整数。
export function rotateOffset(offset, steps) {
  const n = ((steps % 4) + 4) % 4;
  let x = offset.x;
  let y = offset.y;
  for (let i = 0; i < n; i += 1) {
    const nx = CELL - y;
    const ny = x;
    x = nx;
    y = ny;
  }
  return { x, y };
}

// 实例的轴对齐世界矩形。CUSTOM 使用定义 R×C，多格系统元件查 COMPONENT_SIZES；奇数次旋转交换宽高。
export function componentBounds(component, definitions) {
  if (!component) return null;
  const x = component.cx * CELL;
  const y = component.cy * CELL;
  const size = componentSize(component, definitions);
  if (size.rows === 1 && size.cols === 1) {
    return { x, y, w: CELL, h: CELL };
  }
  const rotation = ((component.rotation || 0) % 4 + 4) % 4;
  const odd = rotation % 2 === 1;
  return {
    x,
    y,
    w: (odd ? size.rows : size.cols) * CELL,
    h: (odd ? size.cols : size.rows) * CELL
  };
}

export function pointInBounds(point, bounds, inclusive) {
  if (!point || !bounds) return false;
  if (inclusive) {
    return point.x >= bounds.x && point.x <= bounds.x + bounds.w &&
      point.y >= bounds.y && point.y <= bounds.y + bounds.h;
  }
  return point.x > bounds.x && point.x < bounds.x + bounds.w &&
    point.y > bounds.y && point.y < bounds.y + bounds.h;
}

export function boundsOverlap(a, b) {
  return Boolean(a && b) &&
    a.x < b.x + b.w && a.x + a.w > b.x &&
    a.y < b.y + b.h && a.y + a.h > b.y;
}

function pinWorldFromPin(instance, pin, definitions) {
  const origin = cellToWorld(instance.cx, instance.cy);
  const size = componentSize(instance, definitions);
  if (instance.type !== 'CUSTOM') {
    const offset = size.rows === 1 && size.cols === 1
      ? rotateOffset(pin.offset, instance.rotation || 0)
      : rotatePointInRect(pin.offset, size.cols * CELL, size.rows * CELL, instance.rotation || 0);
    return { x: origin.x + offset.x, y: origin.y + offset.y };
  }
  const width = size.cols * CELL;
  const height = size.rows * CELL;
  let base = pin.offset;
  if (pin.side && Number.isInteger(pin.slot)) {
    base = slotOffset(size.rows, size.cols, pin.side, pin.slot);
  }
  if (!base) {
    base = { x: 0, y: 0 };
  }
  const rotated = rotatePointInRect(base, width, height, instance.rotation || 0);
  return { x: origin.x + rotated.x, y: origin.y + rotated.y };
}

// 同一元件多个引脚共用一次 size/rotation 解析。
function pinWorldsForPins(instance, pins, definitions) {
  const count = pins.length;
  const worlds = new Array(count);
  if (count === 0) return worlds;
  const origin = cellToWorld(instance.cx, instance.cy);
  const size = componentSize(instance, definitions);
  const rotation = instance.rotation || 0;
  if (instance.type !== 'CUSTOM') {
    const single = size.rows === 1 && size.cols === 1;
    const width = size.cols * CELL;
    const height = size.rows * CELL;
    for (let i = 0; i < count; i += 1) {
      const pin = pins[i];
      const offset = single
        ? rotateOffset(pin.offset, rotation)
        : rotatePointInRect(pin.offset, width, height, rotation);
      worlds[i] = { x: origin.x + offset.x, y: origin.y + offset.y };
    }
    return worlds;
  }
  const width = size.cols * CELL;
  const height = size.rows * CELL;
  for (let i = 0; i < count; i += 1) {
    const pin = pins[i];
    let base = pin.offset;
    if (pin.side && Number.isInteger(pin.slot)) {
      base = slotOffset(size.rows, size.cols, pin.side, pin.slot);
    }
    if (!base) {
      base = { x: 0, y: 0 };
    }
    const rotated = rotatePointInRect(base, width, height, rotation);
    worlds[i] = { x: origin.x + rotated.x, y: origin.y + rotated.y };
  }
  return worlds;
}

// 实例 { type, cx, cy, rotation } 的指定引脚世界坐标。
// CUSTOM 需要传入 definitions 才能解析动态管脚；Meta 调用保持原签名兼容。
export function pinWorld(instance, pinId, definitions) {
  const entry = componentPinsEntry(instance, definitions);
  if (!entry) {
    throw new Error('unknown component type: ' + instance.type);
  }
  const pin = entry.byId.get(pinId);
  if (!pin) {
    throw new Error('unknown pin: ' + instance.type + '.' + pinId);
  }
  return pinWorldFromPin(instance, pin, definitions);
}

// 元件全部引脚定义与一次计算的世界坐标（避免逐脚重查定义）。
export function componentPinPoints(component, definitions) {
  const entry = componentPinsEntry(component, definitions);
  if (!entry) return null;
  return { pins: entry.pins, points: pinWorldsForPins(component, entry.pins, definitions) };
}

const PIN_SIDE_ORDER = Object.freeze(['top', 'right', 'bottom', 'left']);

// 管脚实际朝外边：有 side 时按元件顺时针旋转映射，缺失时按离包围盒四边最近一侧推断。
export function pinOutwardSide(component, pinDef, world, bounds) {
  const rotation = ((component && component.rotation || 0) % 4 + 4) % 4;
  const baseIndex = pinDef && pinDef.side ? PIN_SIDE_ORDER.indexOf(pinDef.side) : -1;
  if (baseIndex >= 0) {
    return PIN_SIDE_ORDER[(baseIndex + rotation) % 4];
  }
  if (bounds && world) {
    const distances = [
      { side: 'top', value: Math.abs(world.y - bounds.y) },
      { side: 'right', value: Math.abs(bounds.x + bounds.w - world.x) },
      { side: 'bottom', value: Math.abs(bounds.y + bounds.h - world.y) },
      { side: 'left', value: Math.abs(world.x - bounds.x) }
    ];
    distances.sort(function (a, b) { return a.value - b.value; });
    return distances[0].side;
  }
  return 'right';
}

// 线段是否与元件格边界共线并发生正长度重叠。
// 仅端点/拐点接触边角不算“贴着”；引脚法向出入也不会触发。
export function segmentOverlapsComponentEdge(a, b, component, definitionOptions = {}) {
  return segmentOverlapsBoundsEdge(a, b, componentBounds(component, definitionOptions.definitions));
}

export function segmentOverlapsBoundsEdge(a, b, bounds) {
  const x0 = bounds.x;
  const x1 = bounds.x + bounds.w;
  const y0 = bounds.y;
  const y1 = bounds.y + bounds.h;
  if (a.y === b.y && (a.y === y0 || a.y === y1)) {
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return maxX > x0 && minX < x1;
  }
  if (a.x === b.x && (a.x === x0 || a.x === x1)) {
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return maxY > y0 && minY < y1;
  }
  return false;
}

// 正交线段与元件实心区域或边线有正长度的重合才冲突。允许法向接入和仅碰角。
export function wireObstructsBounds(wire, bounds) {
  const points = wire.points || [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (segmentOverlapsBoundsEdge(a, b, bounds)) return true;
    if (a.y === b.y && a.y > bounds.y && a.y < bounds.y + bounds.h &&
        Math.max(a.x, b.x) > bounds.x && Math.min(a.x, b.x) < bounds.x + bounds.w) return true;
    if (a.x === b.x && a.x > bounds.x && a.x < bounds.x + bounds.w &&
        Math.max(a.y, b.y) > bounds.y && Math.min(a.y, b.y) < bounds.y + bounds.h) return true;
  }
  return false;
}

export function polylineOverlapsComponentEdge(points, components, definitionOptions = {}) {
  if (!Array.isArray(points) || points.length < 2) {
    return false;
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    for (const component of components) {
      if (segmentOverlapsComponentEdge(points[i], points[i + 1], component, { definitions: definitionOptions.definitions })) {
        return true;
      }
    }
  }
  return false;
}

// 4 位插头的四个 bit 管脚与另一元件四个 1 位非被动管脚坐标完全重合时，
// 视为可直接插接；返回按坐标一一对应的四组管脚。
export function plugMatingPairs(componentA, componentB, definitions) {
  let plug = null;
  let other = null;
  if (componentA && componentA.type === PLUG4_TYPE && componentB && componentB.type !== PLUG4_TYPE) {
    plug = componentA;
    other = componentB;
  } else if (componentB && componentB.type === PLUG4_TYPE && componentA && componentA.type !== PLUG4_TYPE) {
    plug = componentB;
    other = componentA;
  }
  if (!plug || !other) return [];
  const plugEntry = componentPinsEntry(plug, definitions);
  const otherEntry = componentPinsEntry(other, definitions);
  if (!plugEntry || !otherEntry) return [];
  const lanePins = new Array(4);
  for (let lane = 0; lane < 4; lane += 1) {
    const pin = plugEntry.byId.get('bit' + lane);
    if (!pin) return [];
    lanePins[lane] = pin;
  }
  const candidates = [];
  const otherPins = otherEntry.pins;
  for (let i = 0; i < otherPins.length; i += 1) {
    const pin = otherPins[i];
    if (isPassivePin(pin) || pin.width === 4) continue;
    candidates.push(pin);
  }
  if (candidates.length < 4) return [];
  let laneWorlds;
  let otherWorlds;
  try {
    laneWorlds = pinWorldsForPins(plug, lanePins, definitions);
    otherWorlds = pinWorldsForPins(other, candidates, definitions);
  } catch (err) {
    return [];
  }
  const byKey = new Map();
  for (let i = 0; i < candidates.length; i += 1) {
    const world = otherWorlds[i];
    const key = world.x + ',' + world.y;
    let list = byKey.get(key);
    if (!list) byKey.set(key, list = []);
    list.push(i);
  }
  const used = new Uint8Array(candidates.length);
  const pairs = [];
  for (let lane = 0; lane < 4; lane += 1) {
    const world = laneWorlds[lane];
    const list = byKey.get(world.x + ',' + world.y);
    if (!list) return [];
    let pick = -1;
    for (let i = 0; i < list.length; i += 1) {
      if (!used[list[i]]) {
        pick = list[i];
        break;
      }
    }
    if (pick < 0) return [];
    used[pick] = 1;
    pairs.push({ plugPinId: lanePins[lane].id, otherPinId: candidates[pick].id });
  }
  return pairs;
}

export function plugMatingPointKeys(componentA, componentB, definitions) {
  const pairs = plugMatingPairs(componentA, componentB, definitions);
  if (pairs.length !== 4) return null;
  const plug = componentA && componentA.type === PLUG4_TYPE ? componentA : componentB;
  const entry = componentPinsEntry(plug, definitions);
  const keys = new Set();
  if (!entry) return keys;
  const pins = [];
  for (let i = 0; i < pairs.length; i += 1) {
    const pin = entry.byId.get(pairs[i].plugPinId);
    if (pin) pins.push(pin);
  }
  const worlds = pinWorldsForPins(plug, pins, definitions);
  for (let i = 0; i < worlds.length; i += 1) {
    keys.add(worlds[i].x + ',' + worlds[i].y);
  }
  return keys;
}

// 状态内所有 PLUG4 与其它元件的直接插接匹配，按元件 id 排序稳定输出。
// 坐标索引一次构建，避免 PLUG4 × 全部元件 × 引脚 的重复扫描。
export function directPlugMateings(state, definitions) {
  if (!state || !state.components) return [];
  const componentIds = Object.keys(state.components).sort();
  const plugIds = [];
  for (let i = 0; i < componentIds.length; i += 1) {
    const component = state.components[componentIds[i]];
    if (component && component.type === PLUG4_TYPE) plugIds.push(componentIds[i]);
  }
  if (plugIds.length === 0) return [];
  const coordinateIndex = new Map();
  for (let i = 0; i < componentIds.length; i += 1) {
    const id = componentIds[i];
    const component = state.components[id];
    if (!component || component.type === PLUG4_TYPE) continue;
    const entry = componentPinsEntry(component, definitions);
    if (!entry || entry.pins.length < 4) continue;
    const eligible = [];
    for (let p = 0; p < entry.pins.length; p += 1) {
      const pin = entry.pins[p];
      if (isPassivePin(pin) || pin.width === 4) continue;
      eligible.push(pin);
    }
    if (eligible.length < 4) continue;
    const worlds = pinWorldsForPins(component, eligible, definitions);
    for (let p = 0; p < eligible.length; p += 1) {
      const key = worlds[p].x + ',' + worlds[p].y;
      let ids = coordinateIndex.get(key);
      if (!ids) coordinateIndex.set(key, ids = new Set());
      ids.add(id);
    }
  }
  const results = [];
  for (let pi = 0; pi < plugIds.length; pi += 1) {
    const plugId = plugIds[pi];
    const plug = state.components[plugId];
    const entry = componentPinsEntry(plug, definitions);
    if (!entry) continue;
    const lanePins = [];
    for (let lane = 0; lane < 4; lane += 1) {
      const pin = entry.byId.get('bit' + lane);
      if (!pin) break;
      lanePins.push(pin);
    }
    if (lanePins.length !== 4) continue;
    const laneWorlds = pinWorldsForPins(plug, lanePins, definitions);
    const candidates = new Set();
    for (let lane = 0; lane < 4; lane += 1) {
      const ids = coordinateIndex.get(laneWorlds[lane].x + ',' + laneWorlds[lane].y);
      if (!ids) continue;
      for (const id of ids) candidates.add(id);
    }
    if (candidates.size === 0) continue;
    for (let i = 0; i < componentIds.length; i += 1) {
      const otherId = componentIds[i];
      if (!candidates.has(otherId)) continue;
      const pairs = plugMatingPairs(plug, state.components[otherId], definitions);
      if (pairs.length === 4) results.push({ plugId, otherId, pairs });
    }
  }
  return results;
}
