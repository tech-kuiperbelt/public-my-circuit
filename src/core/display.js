// 纯观察终端。每次只接收一个完整提交边界上的电平，不产生下游事件。
import { formatByteHex } from './rom.js';

const MEMORY = 'DISPLAY_64x32';
const MATRIX = 'DOT_MATRIX_64x32';
const BLACK = '0000000000000000';
const MEMORY_FIELDS = ['type', 'rows', 'prevClk'];
const MATRIX_FIELDS = ['type', 'shiftHi', 'shiftLo', 'latchHi', 'latchLo', 'prevSclk', 'prevLat'];
const bit = n => n === 0 || n === 1;
const word = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

export function isDisplayType(type) {
  return type === MEMORY || type === MATRIX;
}

export function isValidDisplayState(type, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry.type !== type) return false;
  const fields = type === MATRIX ? MATRIX_FIELDS : MEMORY_FIELDS;
  if (Object.keys(entry).length !== fields.length || fields.some(key => !Object.hasOwn(entry, key))) return false;
  if (type === MATRIX) {
    return bit(entry.prevSclk) && bit(entry.prevLat) &&
      word(entry.shiftHi) && word(entry.shiftLo) && word(entry.latchHi) && word(entry.latchLo);
  }
  const rows = entry.rows;
  if (type !== MEMORY || !bit(entry.prevClk) ||
      !Array.isArray(rows) || rows.length !== 32) return false;
  for (let i = 0; i < 32; i++) {
    if (!Object.hasOwn(rows, i) || typeof rows[i] !== 'string' || !/^[0-9A-F]{16}$/.test(rows[i])) return false;
  }
  return true;
}

function byte(pins, prefix) {
  let value = 0;
  for (let i = 0; i < 8; i++) value |= pins[prefix + i] << i;
  return value;
}

export function stepDisplay(type, previous, pins, id, resetEdges) {
  const prefix = id + ':';
  const old = previous?.type === type ? previous : null;
  if (type === MEMORY) {
    const prevClk = pins[prefix + 'clk'] || 0;
    if (!old) return { type, rows: Array(32).fill(BLACK), prevClk };
    let rows = old.rows;
    if (pins[prefix + 'clr']) {
      if (rows.some(row => row !== BLACK)) rows = Array(32).fill(BLACK);
    } else if (prevClk && !old.prevClk && !resetEdges?.has('clk') && pins[prefix + 'we']) {
      const address = byte(pins, prefix + 'a');
      const hex = formatByteHex(byte(pins, prefix + 'd'));
      const y = address >>> 3;
      const index = (address & 7) * 2;
      const row = rows[y];
      if (row.slice(index, index + 2) !== hex) {
        rows = rows.slice();
        rows[y] = row.slice(0, index) + hex + row.slice(index + 2);
      }
    }
    return prevClk === old.prevClk && rows === old.rows ? old : { type, rows, prevClk };
  }

  if (type !== MATRIX) throw new TypeError('Unknown display type: ' + type);
  const prevSclk = pins[prefix + 'sclk'] || 0;
  const prevLat = pins[prefix + 'lat'] || 0;
  if (!old) return { type, shiftHi: 0, shiftLo: 0, latchHi: 0, latchLo: 0, prevSclk, prevLat };
  if (prevSclk === old.prevSclk && prevLat === old.prevLat) return old;
  const shift = prevSclk && !old.prevSclk && !resetEdges?.has('sclk');
  const latch = prevLat && !old.prevLat && !resetEdges?.has('lat');
  // 同轮上升时 LAT 读取移位前的数据。>>> 0 将 JS 位运算结果还原为无符号段。
  return {
    type,
    shiftHi: shift ? ((old.shiftHi << 1) | (old.shiftLo >>> 31)) >>> 0 : old.shiftHi,
    shiftLo: shift ? ((old.shiftLo << 1) | (pins[prefix + 'din'] || 0)) >>> 0 : old.shiftLo,
    latchHi: latch ? old.shiftHi : old.latchHi,
    latchLo: latch ? old.shiftLo : old.latchLo,
    prevSclk, prevLat
  };
}
