// L3 音频状态收集与增量同步：纯函数收集（含自定义封装实例路径隔离），可独立在 Node 测试。
import { decodeToneState } from '../core/tone.js';
import { decodeBuzzerState } from '../core/buzzer.js';
import { getDefinition } from '../core/definition-source.js';

const MAX_NESTING_DEPTH = 32;

function collectInto(state, evaluation, definitions, prefix, targets, depth) {
  if (!state || !state.components || !evaluation || depth > MAX_NESTING_DEPTH) {
    return;
  }
  const components = state.components;
  const pinValue = evaluation.pinValue;
  const internal = evaluation.internal;

  for (const id of Object.keys(components)) {
    const component = components[id];
    if (!component) continue;

    if (component.type === 'TONE_GENERATOR') {
      const voiceKey = prefix ? (prefix + '/' + id) : id;
      const decoded = decodeToneState(component, pinValue, id);
      targets.set(voiceKey, {
        enabled: decoded.enabled,
        note: decoded.note,
        tone: decoded.tone,
        gain: decoded.gain
      });
    } else if (component.type === 'BUZZER') {
      const voiceKey = prefix ? (prefix + '/' + id) : id;
      const decoded = decodeBuzzerState(component, pinValue, id);
      targets.set(voiceKey, {
        kind: 'oscillator',
        enabled: decoded.enabled,
        frequency: decoded.frequency,
        waveform: decoded.waveform,
        gain: decoded.gain
      });
    } else if (component.type === 'CUSTOM' && internal && Object.prototype.hasOwnProperty.call(internal, id)) {
      const entry = internal[id];
      if (!entry) continue;
      const childEval = entry.evaluation || (entry.pinValue ? entry : null);
      if (!childEval) continue;
      const defId = entry.definitionId || component.definitionId;
      const def = getDefinition(definitions, defId);
      if (!def || !def.circuit) continue;
      const childPrefix = prefix ? (prefix + '/' + id) : id;
      collectInto(def.circuit, childEval, definitions, childPrefix, targets, depth + 1);
    }
  }
}

export function collectToneTargets(state, evaluation, definitions, prefix = '') {
  const targets = new Map();
  if (!state || !state.components || !evaluation) {
    return targets;
  }
  collectInto(state, evaluation, definitions, prefix, targets, 0);
  return targets;
}

export function createToneSynchronizer(audioEngine) {
  function sync(context = {}) {
    const { state, evaluation, definitions, paused = false, active = true } = context || {};
    if (!active || paused || !state || !evaluation) {
      audioEngine.stopAll({ keepPreview: true });
      return;
    }
    const targets = collectToneTargets(state, evaluation, definitions);
    audioEngine.syncVoices(targets);
  }

  function stopAll(options) {
    audioEngine.stopAll(options);
  }

  return { sync, stopAll };
}
