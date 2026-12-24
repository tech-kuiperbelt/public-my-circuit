import { blockPalette, currentTheme, themeColor } from './theme.js';
import { componentPins } from '../core/geometry.js';
import { getDisplayObservation } from './display-observation.js';

const EMPTY_ROW = '0000000000000000';
const BLANK = Object.freeze(Array(32).fill(EMPTY_ROW));
const bitmaps = new WeakMap();
// 编辑命令可能深复制 component。行数组未变时仍可沿用上一张位图。
const rowBitmaps = new WeakMap();

function hex32(word) {
  return (word >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

export function readDisplayFrame(component, evaluation) {
  const id = component.id;
  const state = evaluation?.displays?.[id];
  if (!state) return { rows: BLANK };
  const pin = name => evaluation.pinValue?.[id + ':' + name] === 1 ? 1 : 0;
  if (component.type === 'DISPLAY_64x32') {
    let address = 0;
    let data = 0;
    for (let i = 0; i < 8; i++) {
      address |= pin('a' + i) << i;
      data |= pin('d' + i) << i;
    }
    return { rows: state.rows, address, data, we: pin('we'), clk: pin('clk'), clr: pin('clr') };
  }
  const observation = getDisplayObservation(evaluation, id);
  let row = 0;
  for (let i = 0; i < 5; i++) row |= pin('r' + i) << i;
  const enabled = pin('oe');
  const latch = hex32(state.latchHi) + hex32(state.latchLo);
  let rows = observation.rows;
  if (observation.mode === 'instant') {
    rows = BLANK.slice();
    if (enabled) rows[row] = latch;
  }
  return { ...observation, rows, row, enabled, latch,
    shift: hex32(state.shiftHi) + hex32(state.shiftLo),
    din: pin('din'), sclk: pin('sclk'), lat: pin('lat') };
}

// 缓存只属于绘制层。多个实例可能共享同一元件定义，逐行比较可避免复用错误画面。
export function drawDisplayPixels(ctx, component, frame, x, y, width, height, scale = 1) {
  let bitmap = rowBitmaps.get(frame.rows) || bitmaps.get(component);
  if (!bitmap) {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 32;
    bitmap = { canvas, ctx: canvas.getContext('2d'), previous: BLANK.slice() };
    bitmap.ctx.fillStyle = '#000';
    bitmap.ctx.fillRect(0, 0, 64, 32);
  }
  bitmaps.set(component, bitmap);
  if (frame.rows !== BLANK) rowBitmaps.set(frame.rows, bitmap);
  const buffer = bitmap.ctx;
  for (let r = 0; r < 32; r++) {
    const line = frame.rows[r];
    const previous = bitmap.previous[r];
    if (previous === line) continue;
    for (let n = 0; n < 16; n += 2) {
      if (previous[n] === line[n] && previous[n + 1] === line[n + 1]) continue;
      const value = parseInt(line.slice(n, n + 2), 16);
      buffer.fillStyle = '#000';
      buffer.fillRect(n * 4, r, 8, 1);
      buffer.fillStyle = '#fff';
      for (let b = 0; b < 8; b++) {
        if (value & (128 >> b)) buffer.fillRect(n * 4 + b, r, 1, 1);
      }
    }
    bitmap.previous[r] = line;
  }
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bitmap.canvas, x, y, width, height);
  const pitch = width / 64;
  if (pitch * scale >= 8) {
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(128, 146, 164, 0.45)';
    ctx.lineWidth = 1 / scale;
    for (let i = 1; i < 64; i++) {
      const col = x + i * pitch;
      ctx.moveTo(col, y);
      ctx.lineTo(col, y + height);
    }
    for (let i = 1; i < 32; i++) {
      const row = y + i * pitch;
      ctx.moveTo(x, row);
      ctx.lineTo(x + width, row);
    }
    ctx.stroke();
  }
  if (frame.mode === 'debug' && pitch * scale >= 4) {
    ctx.strokeStyle = frame.enabled ? '#ffca6a' : '#76889b';
    ctx.lineWidth = 1 / scale;
    const inset = ctx.lineWidth / 2;
    ctx.strokeRect(x + inset, y + frame.row * pitch + inset, width - ctx.lineWidth, pitch - ctx.lineWidth);
  }
  ctx.restore();
}

// 图纸仅显示设备类型。完整像素与观察模式由显示器窗口绘制。
export function drawDisplayBody(ctx, rect, component, scale) {
  const output = currentTheme() === 'polar' ? blockPalette('polar').output : null;
  const memory = component.type === 'DISPLAY_64x32';
  ctx.save();
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.rotate((component.rotation || 0) * Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.translate(-20, -20);
  ctx.fillStyle = output?.ink ?? themeColor('#c3d5e6', '#253041');
  if (memory) {
    ctx.fillRect(9, 10, 22, 15);
    ctx.fillStyle = output?.fill ?? themeColor('#19232d', '#fff');
    ctx.fillRect(11, 12, 18, 11);
    ctx.fillStyle = output?.ink ?? themeColor('#c3d5e6', '#253041');
    ctx.fillRect(19, 25, 2, 3);
    ctx.fillRect(14, 28, 12, 2);
  } else {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 6; x++) {
        ctx.beginPath();
        ctx.arc(11.25 + x * 3.5, 14 + y * 4, 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  if (scale >= 2.5) {
    ctx.font = '3px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pin of componentPins(component)) {
      const { x, y } = pin.offset;
      if (y === 40) {
        // 浅色底板的底边标签向中间收拢，避开 A7 和 D7。
        ctx.fillText(pin.label, themeColor(x, 20 + (x - 20) * 0.75), 35);
      } else ctx.fillText(pin.label, x === 0 ? 5.5 : 34.5, y, 6);
    }
  }
  ctx.restore();
}
