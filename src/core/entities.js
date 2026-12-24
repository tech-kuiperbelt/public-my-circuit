// 实体契约：当前 POC 的元件类型与 footprint（几何细节见 geometry.js）。
export const ENTITY_TYPES = Object.freeze([
  'CONST1',
  'TOGGLE',
  'GAMEPAD8', 'KEYBOARD8', 'TOGGLE4',
  'BUTTON',
  'CLOCK',
  'NOT',
  'AND',
  'OR',
  'LAMP',
  'LAMP4',
  '7SEG_DISPLAY',
  'HEX_DISPLAY',
  'DISPLAY_64x32',
  'DOT_MATRIX_64x32',
  'PLUG4',
  'ROM',
  'TONE_GENERATOR',
  'BUZZER'
]);

export const FOOTPRINT = Object.freeze({ width: 1, height: 1 });

// 持久化与命令入口严格检查；显式逐项读取以拒绝稀疏数组，不做创建时的布尔规范化。
export function isValidToggle4Bits(bits) {
  return Array.isArray(bits) && bits.length === 4 &&
    [0, 1, 2, 3].every(index => typeof bits[index] === 'boolean');
}

// CLOCK 的 period 是一个完整周期（0→1→0）的仿真时间单位数。
// 周期至少为 2，保证两个半周期都至少占 1 个仿真单位。
export const CLOCK_DEFAULT_PERIOD = 20;
export const CLOCK_MIN_PERIOD = 2;
export const CLOCK_MAX_PERIOD = 1000000;
export const CLOCK_MAX_RUN_CYCLES = 1000000;

export function isValidClockMode(mode) {
  return mode === 'auto' || mode === 'manual';
}

export function isValidClockRunCycles(value) {
  return Number.isInteger(value) && value >= 1 && value <= CLOCK_MAX_RUN_CYCLES;
}

export function isValidClockFrequencyHz(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function isValidClockDisplayMode(mode) {
  return mode === 'count' || mode === 'frequency';
}

// 分组框是画布上的注释对象，不参与 net/求值。
export const FRAME_DEFAULT_COLOR = '#8a8a8a';
export const FRAME_DEFAULT_LABEL = '未定义';
