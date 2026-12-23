// 纯 L2 音调发生器辅助模块：16 种音色元数据、默认配置、严格校验、MIDI 频率换算与管脚位解码。
// 零浏览器依赖，可在 Node 环境独立运行与测试。

export const TONE_MIN_INDEX = 0;
export const TONE_MAX_INDEX = 15;
export const TONE_MIN_VOLUME = 0;
export const TONE_MAX_VOLUME = 100;

export const TONE_PRESETS = Object.freeze([
  Object.freeze({ id: 0, name: 'Square', kind: 'oscillator', waveform: 'square', gmProgram: null, gmBank: null, loop: true }),
  Object.freeze({ id: 1, name: 'Sine', kind: 'oscillator', waveform: 'sine', gmProgram: null, gmBank: null, loop: true }),
  Object.freeze({ id: 2, name: 'Triangle', kind: 'oscillator', waveform: 'triangle', gmProgram: null, gmBank: null, loop: true }),
  Object.freeze({ id: 3, name: 'Sawtooth', kind: 'oscillator', waveform: 'sawtooth', gmProgram: null, gmBank: null, loop: true }),
  Object.freeze({ id: 4, name: 'Piano', kind: 'sampler', waveform: null, gmProgram: 0, gmBank: 0, loop: false }),
  Object.freeze({ id: 5, name: 'Guitar', kind: 'sampler', waveform: null, gmProgram: 24, gmBank: 0, loop: false }),
  Object.freeze({ id: 6, name: 'Violin', kind: 'sampler', waveform: null, gmProgram: 40, gmBank: 0, loop: true }),
  Object.freeze({ id: 7, name: 'Cello', kind: 'sampler', waveform: null, gmProgram: 42, gmBank: 0, loop: true }),
  Object.freeze({ id: 8, name: 'Flute', kind: 'sampler', waveform: null, gmProgram: 73, gmBank: 0, loop: true }),
  Object.freeze({ id: 9, name: 'Trumpet', kind: 'sampler', waveform: null, gmProgram: 56, gmBank: 0, loop: true }),
  Object.freeze({ id: 10, name: 'Saxophone', kind: 'sampler', waveform: null, gmProgram: 65, gmBank: 0, loop: true }),
  Object.freeze({ id: 11, name: 'Bass', kind: 'sampler', waveform: null, gmProgram: 32, gmBank: 0, loop: false }),
  Object.freeze({ id: 12, name: 'Organ', kind: 'sampler', waveform: null, gmProgram: 19, gmBank: 0, loop: true }),
  Object.freeze({ id: 13, name: 'Xylophone', kind: 'sampler', waveform: null, gmProgram: 13, gmBank: 0, loop: false }),
  Object.freeze({ id: 14, name: 'Drum', kind: 'sampler', waveform: null, gmProgram: 0, gmBank: 128, loop: false }),
  Object.freeze({ id: 15, name: 'Noise', kind: 'noise', waveform: null, gmProgram: null, gmBank: null, loop: true })
]);

export const TONE_DEFAULT_CONFIG = Object.freeze({
  tone: 4,
  volume: 50,
  muted: false,
  externalTone: false,
  externalVolume: false
});

export function isValidToneIndex(value) {
  return Number.isInteger(value) && value >= TONE_MIN_INDEX && value <= TONE_MAX_INDEX;
}

export function isValidToneVolume(value) {
  return Number.isInteger(value) && value >= TONE_MIN_VOLUME && value <= TONE_MAX_VOLUME;
}

export function isValidToneConfig(component) {
  if (!component || typeof component !== 'object' || Array.isArray(component)) {
    return false;
  }
  return isValidToneIndex(component.tone) &&
    isValidToneVolume(component.volume) &&
    typeof component.muted === 'boolean' &&
    typeof component.externalTone === 'boolean' &&
    typeof component.externalVolume === 'boolean';
}

export function midiToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

export function decodeToneState(component, pinValue, componentId) {
  const id = componentId !== undefined ? componentId : (component && component.id);
  const pv = pinValue || {};
  const bit = (pin) => (pv[id + ':' + pin] === 1 ? 1 : 0);

  const enabled = bit('d7') === 1;
  const note = bit('d0') |
    (bit('d1') << 1) |
    (bit('d2') << 2) |
    (bit('d3') << 3) |
    (bit('d4') << 4) |
    (bit('d5') << 5) |
    (bit('d6') << 6);

  const externalToneValue = bit('t0') |
    (bit('t1') << 1) |
    (bit('t2') << 2) |
    (bit('t3') << 3);

  const externalVolumeValue = bit('v0') |
    (bit('v1') << 1) |
    (bit('v2') << 2) |
    (bit('v3') << 3);

  const externalTone = Boolean(component && component.externalTone);
  const externalVolume = Boolean(component && component.externalVolume);
  const baseTone = component && isValidToneIndex(component.tone) ? component.tone : TONE_DEFAULT_CONFIG.tone;
  const baseVolume = component && isValidToneVolume(component.volume) ? component.volume : TONE_DEFAULT_CONFIG.volume;
  const muted = Boolean(component && component.muted);

  const effectiveTone = externalTone ? externalToneValue : baseTone;
  const effectiveVolumePercent = externalVolume
    ? Math.round((externalVolumeValue / 15) * 100)
    : baseVolume;
  const gain = muted
    ? 0
    : (externalVolume ? externalVolumeValue / 15 : baseVolume / 100);

  return {
    enabled,
    note,
    tone: effectiveTone,
    volumePercent: effectiveVolumePercent,
    externalToneValue,
    externalVolumeValue,
    muted,
    gain
  };
}
