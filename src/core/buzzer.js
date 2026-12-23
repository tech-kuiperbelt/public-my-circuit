// 纯 L2 有源蜂鸣器（Buzzer）辅助模块：默认配置、严格校验、波形元数据与 EN 管脚解码。
// 零浏览器依赖，可在 Node 环境独立运行与测试。

export const BUZZER_MIN_FREQ = 20;
export const BUZZER_MAX_FREQ = 20000;
export const BUZZER_DEFAULT_FREQ = 1000;

export const BUZZER_MIN_VOLUME = 0;
export const BUZZER_MAX_VOLUME = 100;
export const BUZZER_DEFAULT_VOLUME = 50;

export const BUZZER_WAVEFORMS = Object.freeze(['square', 'sine', 'triangle', 'sawtooth']);

export const BUZZER_WAVEFORM_OPTIONS = Object.freeze([
  Object.freeze({ value: 'square', label: '方波 (Square)' }),
  Object.freeze({ value: 'sine', label: '正弦波 (Sine)' }),
  Object.freeze({ value: 'triangle', label: '三角波 (Triangle)' }),
  Object.freeze({ value: 'sawtooth', label: '锯齿波 (Sawtooth)' })
]);

export const BUZZER_DEFAULT_CONFIG = Object.freeze({
  frequency: BUZZER_DEFAULT_FREQ,
  volume: BUZZER_DEFAULT_VOLUME,
  waveform: 'square',
  muted: false
});

export function isValidBuzzerFrequency(value) {
  return Number.isInteger(value) && value >= BUZZER_MIN_FREQ && value <= BUZZER_MAX_FREQ;
}

export function isValidBuzzerVolume(value) {
  return Number.isInteger(value) && value >= BUZZER_MIN_VOLUME && value <= BUZZER_MAX_VOLUME;
}

export function isValidBuzzerWaveform(value) {
  return typeof value === 'string' && BUZZER_WAVEFORMS.includes(value);
}

export function isValidBuzzerConfig(component) {
  if (!component || typeof component !== 'object' || Array.isArray(component)) {
    return false;
  }
  return isValidBuzzerFrequency(component.frequency) &&
    isValidBuzzerVolume(component.volume) &&
    isValidBuzzerWaveform(component.waveform) &&
    typeof component.muted === 'boolean';
}

export function decodeBuzzerState(component, pinValue, componentId) {
  const id = componentId !== undefined ? componentId : (component && component.id);
  const pv = pinValue || {};
  const enabled = pv[id + ':en'] === 1;
  const frequency = component && isValidBuzzerFrequency(component.frequency)
    ? component.frequency
    : BUZZER_DEFAULT_CONFIG.frequency;
  const volume = component && isValidBuzzerVolume(component.volume)
    ? component.volume
    : BUZZER_DEFAULT_CONFIG.volume;
  const waveform = component && isValidBuzzerWaveform(component.waveform)
    ? component.waveform
    : BUZZER_DEFAULT_CONFIG.waveform;
  const muted = Boolean(component && component.muted);
  const gain = (enabled && !muted) ? (volume / 100) : 0;
  const sounding = enabled && !muted && volume > 0;

  return {
    enabled,
    frequency,
    volume,
    waveform,
    muted,
    gain,
    sounding
  };
}
