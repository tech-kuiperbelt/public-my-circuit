import { DEFAULT_MAPPING } from './devices.js';
// 状态模型：最小可变的组件/电线/分组框容器；不做几何或拓扑校验（校验在 validate.js）。
import {
  CLOCK_DEFAULT_PERIOD,
  CLOCK_MAX_PERIOD,
  CLOCK_MIN_PERIOD,
  isValidClockDisplayMode,
  isValidClockFrequencyHz,
  isValidClockRunCycles,
  FRAME_DEFAULT_COLOR,
  FRAME_DEFAULT_LABEL
} from './entities.js';
import { ROM_DEFAULT_DATA, isValidRomData, normalizeRomNotes } from './rom.js';
import { TONE_DEFAULT_CONFIG, isValidToneIndex, isValidToneVolume } from './tone.js';
import {
  BUZZER_DEFAULT_CONFIG,
  isValidBuzzerFrequency,
  isValidBuzzerVolume,
  isValidBuzzerWaveform
} from './buzzer.js';

export function createState() {
  return {
    nextId: 1,
    components: {},
    wires: {},
    frames: {}
  };
}

function makeId(state, prefix) {
  const id = prefix + state.nextId;
  state.nextId += 1;
  return id;
}

function normalizeClockPeriod(value) {
  if (!Number.isInteger(value) || value < CLOCK_MIN_PERIOD || value > CLOCK_MAX_PERIOD) {
    return CLOCK_DEFAULT_PERIOD;
  }
  return value;
}

export function addComponent(state, type, cx, cy, opts) {
  const options = opts || {};
  const id = makeId(state, 'c');
  const component = {
    id,
    type,
    cx,
    cy,
    rotation: options.rotation || 0
  };
  if (type === 'TOGGLE' || type === 'BUTTON') {
    component.on = Boolean(options.on);
  }
  if (type === 'GAMEPAD8') {
    component.mapping = (options.mapping ?? DEFAULT_MAPPING).slice();
  }
  if (type === 'TOGGLE4') {
    component.bits = Array.from({ length: 4 }, (_, index) => Boolean(options.bits && options.bits[index]));
  }
  if (type === 'CLOCK') {
    component.on = Boolean(options.on);
    component.period = normalizeClockPeriod(options.period);
    if (isValidClockFrequencyHz(options.frequencyHz)) {
      component.frequencyHz = options.frequencyHz;
    }
    if (isValidClockDisplayMode(options.displayMode) && options.displayMode !== 'count') {
      component.displayMode = options.displayMode;
    }
    component.mode = options.mode === 'manual' ? 'manual' : 'auto';
    component.runCycles = isValidClockRunCycles(options.runCycles) ? options.runCycles : 1;
  }
  if (type === 'ROM') {
    component.data = isValidRomData(options.data) ? options.data : ROM_DEFAULT_DATA;
    const notes = normalizeRomNotes(options.notes);
    if (notes) component.notes = notes;
  }
  if (type === 'TONE_GENERATOR') {
    component.tone = isValidToneIndex(options.tone) ? options.tone : TONE_DEFAULT_CONFIG.tone;
    component.volume = isValidToneVolume(options.volume) ? options.volume : TONE_DEFAULT_CONFIG.volume;
    component.muted = typeof options.muted === 'boolean' ? options.muted : TONE_DEFAULT_CONFIG.muted;
    component.externalTone = typeof options.externalTone === 'boolean'
      ? options.externalTone
      : TONE_DEFAULT_CONFIG.externalTone;
    component.externalVolume = typeof options.externalVolume === 'boolean'
      ? options.externalVolume
      : TONE_DEFAULT_CONFIG.externalVolume;
  }
  if (type === 'BUZZER') {
    component.frequency = isValidBuzzerFrequency(options.frequency)
      ? options.frequency
      : BUZZER_DEFAULT_CONFIG.frequency;
    component.volume = isValidBuzzerVolume(options.volume)
      ? options.volume
      : BUZZER_DEFAULT_CONFIG.volume;
    component.waveform = isValidBuzzerWaveform(options.waveform)
      ? options.waveform
      : BUZZER_DEFAULT_CONFIG.waveform;
    component.muted = typeof options.muted === 'boolean'
      ? options.muted
      : BUZZER_DEFAULT_CONFIG.muted;
  }
  if (options.label) component.label = JSON.parse(JSON.stringify(options.label));
  state.components[id] = component;
  return id;
}

export function addWire(state, points, endA, endB, opts) {
  const id = makeId(state, 'w');
  const wire = {
    id,
    points,
    endA,
    endB
  };
  if (opts && opts.width === 4) {
    wire.width = 4;
    wire.laneSide = opts.laneSide === 'right' ? 'right' : 'left';
    if (Array.isArray(opts.twists) && opts.twists.length > 0) {
      wire.twists = opts.twists.map(function (point) {
        return { x: point.x, y: point.y };
      });
    }
  }
  state.wires[id] = wire;
  return id;
}

export function getComponent(state, id) {
  return state.components[id];
}

// 分组框使用世界坐标矩形；标签/颜色是注释属性，不参与电路。
export function addFrame(state, x, y, w, h, opts) {
  const options = opts || {};
  const id = makeId(state, 'f');
  state.frames[id] = {
    id,
    x,
    y,
    w,
    h,
    color: options.color || FRAME_DEFAULT_COLOR,
    label: options.label || FRAME_DEFAULT_LABEL
  };
  return id;
}

// 删除元件：保留电线；指向该元件的 pin 端点变成悬空 free。
export function removeComponent(state, id) {
  if (!state.components[id]) {
    return false;
  }
  delete state.components[id];
  for (const wireId of Object.keys(state.wires)) {
    const wire = state.wires[wireId];
    wire.endA = detachPin(wire.endA, id);
    wire.endB = detachPin(wire.endB, id);
  }
  return true;
}

function detachPin(end, componentId) {
  if (end && end.kind === 'pin' && end.componentId === componentId) {
    return { kind: 'free' };
  }
  return end;
}
