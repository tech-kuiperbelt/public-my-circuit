// Web Audio API 音频引擎：独立于电路仿真时钟，支持多元件单声部并发、
// 动态切音/切音色/调音量、平滑包络防爆音、自动播放解锁与完整资源释放。

import { createSoundfontLoader, pickInstrumentRegion } from './soundfont-loader.js';

const OSC_TYPES = Object.freeze({
  0: 'square',
  1: 'sine',
  2: 'triangle',
  3: 'sawtooth'
});

const VALID_WAVEFORMS = new Set(['square', 'sine', 'triangle', 'sawtooth']);
const MIN_OSC_FREQ = 20;
const MAX_OSC_FREQ = 20000;
const DEFAULT_OSC_FREQ = 1000;

const ATTACK_SEC = 0.006;
const RELEASE_SEC = 0.018;
const PARAM_SMOOTH_TC = 0.012;
const PITCH_SMOOTH_TC = 0.005;
const MASTER_HEADROOM = 0.42;
const PREVIEW_DURATION_MS = 500;
const NOISE_TONE_ID = 15;

export function midiNoteToFrequency(note) {
  const clamped = Math.max(0, Math.min(127, Number(note) || 0));
  return 440 * Math.pow(2, (clamped - 69) / 12);
}

function clampFrequency(freq) {
  const n = Number(freq);
  if (!Number.isFinite(n)) return DEFAULT_OSC_FREQ;
  return Math.max(MIN_OSC_FREQ, Math.min(MAX_OSC_FREQ, n));
}

function normalizeWaveform(waveform) {
  return typeof waveform === 'string' && VALID_WAVEFORMS.has(waveform) ? waveform : 'square';
}

function clampGain(gain) {
  if (!Number.isFinite(gain) || gain <= 0) return 0;
  if (gain >= 1) return 1;
  return gain;
}

// 感知增益曲线：在 0..1 区间内保持低音量细腻可调，同时保留 0=完全静音、1=满额。
function perceptualGain(linearGain) {
  const g = clampGain(linearGain);
  if (g === 0) return 0;
  return g * g * 0.75 + g * 0.25;
}

function safeDisconnect(node) {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // 节点可能已断开，静默忽略。
  }
}

function safeStop(node, when) {
  if (!node || typeof node.stop !== 'function') return;
  try {
    node.stop(when);
  } catch {
    // 节点可能已停止，静默忽略。
  }
}

function createNoiseBuffer(audioCtx) {
  const sampleRate = audioCtx.sampleRate || 44100;
  const length = Math.max(1024, Math.floor(sampleRate * 2));
  const buffer = audioCtx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  // 确定性伪随机白噪声（避免每次初始化差异，同时无周期咔嗒感）
  let seed = 0x12345678;
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0x80000000) - 1;
  }
  return buffer;
}

export function createAudioEngine(options = {}) {
  const AudioCtxCtor = options.AudioContextClass ||
    (typeof globalThis !== 'undefined' ? (globalThis.AudioContext || globalThis.webkitAudioContext) : null);
  const loader = options.loader || createSoundfontLoader(options.loaderOptions);
  const setTimer = options.setTimeout || (typeof setTimeout === 'function' ? setTimeout.bind(globalThis) : null);
  const clearTimer = options.clearTimeout || (typeof clearTimeout === 'function' ? clearTimeout.bind(globalThis) : null);

  let audioCtx = null;
  let masterGain = null;
  let compressor = null;
  let noiseBuffer = null;
  let disposed = false;
  let autoplayBlocked = false;
  let previewTimer = null;
  let previewVersion = 0;

  // voiceKey -> VoiceState
  const voices = new Map();
  const stateListeners = new Set();

  function notifyStateChange() {
    const info = getStatus();
    for (const listener of stateListeners) {
      try {
        listener(info);
      } catch {
        // 隔离监听器异常
      }
    }
  }

  function ensureContext() {
    if (disposed || !AudioCtxCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtxCtor();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = MASTER_HEADROOM;
      if (typeof audioCtx.createDynamicsCompressor === 'function') {
        compressor = audioCtx.createDynamicsCompressor();
        compressor.threshold.value = -10;
        compressor.knee.value = 18;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.12;
        masterGain.connect(compressor);
        compressor.connect(audioCtx.destination);
      } else {
        masterGain.connect(audioCtx.destination);
      }
      if (typeof audioCtx.addEventListener === 'function') {
        audioCtx.addEventListener('statechange', () => {
          const blocked = audioCtx && audioCtx.state === 'suspended';
          if (blocked !== autoplayBlocked) {
            autoplayBlocked = blocked;
            notifyStateChange();
          }
        });
      }
    }
    return audioCtx;
  }

  function getNoiseBuffer(ctx) {
    if (!noiseBuffer) {
      noiseBuffer = createNoiseBuffer(ctx);
    }
    return noiseBuffer;
  }

  function fadeOutAndReleaseSource(voice) {
    if (!voice || !voice.activeSource) return;
    const active = voice.activeSource;
    voice.activeSource = null;
    const ctx = audioCtx;
    const now = ctx ? ctx.currentTime : 0;
    const env = active.envGain;
    const src = active.source;
    const filter = active.filter;

    if (env && env.gain) {
      try {
        if (typeof env.gain.cancelScheduledValues === 'function') {
          env.gain.cancelScheduledValues(now);
        }
        if (typeof env.gain.setValueAtTime === 'function') {
          env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        }
        if (typeof env.gain.linearRampToValueAtTime === 'function') {
          env.gain.linearRampToValueAtTime(0, now + RELEASE_SEC);
        } else {
          env.gain.value = 0;
        }
      } catch {
        env.gain.value = 0;
      }
    }

    const stopTime = now + RELEASE_SEC + 0.005;
    if (src) {
      const cleanup = () => {
        safeDisconnect(src);
        safeDisconnect(filter);
        safeDisconnect(env);
      };
      src.onended = cleanup;
      safeStop(src, stopTime);
      // 兜底定时器，防止某些实现/mock 不触发 onended 导致引用滞留
      if (setTimer) {
        setTimer(cleanup, Math.ceil((RELEASE_SEC + 0.04) * 1000));
      }
    } else {
      safeDisconnect(filter);
      safeDisconnect(env);
    }
  }

  function getOrCreateVoice(voiceKey) {
    let voice = voices.get(voiceKey);
    if (!voice) {
      voice = {
        key: voiceKey,
        generation: 0,
        lastTarget: null, // { enabled, note, tone, gain }
        activeSource: null, // { kind, tone, note, source, filter, envGain }
        gainNode: null,
        disposed: false
      };
      voices.set(voiceKey, voice);
    }
    return voice;
  }

  function ensureVoiceGain(voice, ctx, linearGain) {
    if (!voice.gainNode) {
      voice.gainNode = ctx.createGain();
      voice.gainNode.gain.value = perceptualGain(linearGain);
      voice.gainNode.connect(masterGain);
    }
    return voice.gainNode;
  }

  function smoothSetVoiceGain(voice, ctx, linearGain) {
    const gainNode = ensureVoiceGain(voice, ctx, linearGain);
    const now = ctx.currentTime;
    const targetVal = perceptualGain(linearGain);
    if (typeof gainNode.gain.setTargetAtTime === 'function') {
      gainNode.gain.setTargetAtTime(targetVal, now, PARAM_SMOOTH_TC);
    } else {
      gainNode.gain.value = targetVal;
    }
  }

  function startOscillator(voice, ctx, tone, note, linearGain, fallbackWave) {
    fadeOutAndReleaseSource(voice);
    const voiceGain = ensureVoiceGain(voice, ctx, linearGain);
    const now = ctx.currentTime;
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0, now);
    envGain.gain.linearRampToValueAtTime(1, now + ATTACK_SEC);
    envGain.connect(voiceGain);

    const osc = ctx.createOscillator();
    osc.type = fallbackWave || OSC_TYPES[tone] || 'triangle';
    osc.frequency.setValueAtTime(midiNoteToFrequency(note), now);
    osc.connect(envGain);
    osc.start(now);

    voice.activeSource = {
      kind: fallbackWave ? 'fallback' : 'oscillator',
      tone,
      note,
      source: osc,
      filter: null,
      envGain
    };
  }

  function startDirectOscillator(voice, ctx, frequency, waveform, linearGain) {
    fadeOutAndReleaseSource(voice);
    const voiceGain = ensureVoiceGain(voice, ctx, linearGain);
    const now = ctx.currentTime;
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0, now);
    envGain.gain.linearRampToValueAtTime(1, now + ATTACK_SEC);
    envGain.connect(voiceGain);

    const osc = ctx.createOscillator();
    osc.type = waveform;
    osc.frequency.setValueAtTime(frequency, now);
    osc.connect(envGain);
    osc.start(now);

    voice.activeSource = {
      kind: 'direct-oscillator',
      waveform,
      frequency,
      source: osc,
      filter: null,
      envGain
    };
  }

  function startNoise(voice, ctx, note, linearGain) {
    fadeOutAndReleaseSource(voice);
    const voiceGain = ensureVoiceGain(voice, ctx, linearGain);
    const now = ctx.currentTime;
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0, now);
    envGain.gain.linearRampToValueAtTime(0.85, now + ATTACK_SEC);
    envGain.connect(voiceGain);

    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    src.loop = true;

    let filter = null;
    if (typeof ctx.createBiquadFilter === 'function') {
      filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(Math.min(12000, Math.max(120, midiNoteToFrequency(note) * 2)), now);
      src.connect(filter);
      filter.connect(envGain);
    } else {
      src.connect(envGain);
    }
    src.start(now);

    voice.activeSource = {
      kind: 'noise',
      tone: NOISE_TONE_ID,
      note,
      source: src,
      filter,
      envGain
    };
  }

  function startSampleFromBank(voice, ctx, bank, tone, note, linearGain) {
    const picked = pickInstrumentRegion(bank, note);
    if (!picked) {
      startOscillator(voice, ctx, tone, note, linearGain, 'triangle');
      return;
    }
    fadeOutAndReleaseSource(voice);
    const voiceGain = ensureVoiceGain(voice, ctx, linearGain);
    const now = ctx.currentTime;
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0, now);
    envGain.gain.linearRampToValueAtTime(1, now + ATTACK_SEC);
    envGain.connect(voiceGain);

    const src = ctx.createBufferSource();
    src.buffer = bank.buffer;
    src.playbackRate.setValueAtTime(picked.playbackRate, now);
    const r = picked.region;
    src.connect(envGain);

    if (r.loop && r.loopEnd > r.loopStart) {
      src.loop = true;
      src.loopStart = r.loopStart;
      src.loopEnd = r.loopEnd;
      src.start(now, r.start);
    } else {
      src.loop = false;
      src.start(now, r.start, r.duration);
    }

    const activeRecord = {
      kind: 'sampler',
      tone,
      note,
      source: src,
      filter: null,
      envGain
    };
    src.onended = () => {
      safeDisconnect(src);
      safeDisconnect(envGain);
      if (voice.activeSource === activeRecord) {
        voice.activeSource = null;
      }
    };
    voice.activeSource = activeRecord;
  }

  function startSampler(voice, ctx, tone, note, linearGain) {
    const gen = ++voice.generation;
    fadeOutAndReleaseSource(voice);
    ensureVoiceGain(voice, ctx, linearGain);

    loader.loadInstrument(ctx, tone).then(bank => {
      if (disposed || voice.disposed || voice.generation !== gen) return;
      if (!voice.lastTarget || !voice.lastTarget.enabled || voice.lastTarget.gain <= 0) return;
      if (!bank) {
        // 离线或资源异常时优雅降级为三角形合成音，不报错。
        startOscillator(voice, ctx, tone, note, voice.lastTarget.gain, 'triangle');
        return;
      }
      startSampleFromBank(voice, ctx, bank, tone, note, voice.lastTarget.gain);
    });
  }

  function applyVoiceTarget(voice, target, forceRestart = false) {
    if (target && target.kind === 'oscillator') {
      const enabled = Boolean(target.enabled);
      const frequency = clampFrequency(target.frequency);
      const waveform = normalizeWaveform(target.waveform);
      const gain = enabled ? clampGain(Number(target.gain) || 0) : 0;
      const prev = voice.lastTarget;

      if (!forceRestart && prev &&
          prev.kind === 'oscillator' &&
          prev.enabled === enabled &&
          prev.frequency === frequency &&
          prev.waveform === waveform &&
          prev.gain === gain) {
        return false;
      }

      voice.lastTarget = { kind: 'oscillator', enabled, frequency, waveform, gain };

      if (!enabled || gain <= 0) {
        voice.generation += 1;
        fadeOutAndReleaseSource(voice);
        return true;
      }

      const ctx = ensureContext();
      if (!ctx) return false;

      if (ctx.state === 'suspended') {
        if (!autoplayBlocked) {
          autoplayBlocked = true;
          notifyStateChange();
        }
        return true;
      }

      const active = voice.activeSource;

      // 仅音量变化：绝对不重建振荡器，只平滑调节增益。
      if (!forceRestart && prev && prev.kind === 'oscillator' && prev.enabled && prev.gain > 0 &&
          prev.frequency === frequency && prev.waveform === waveform &&
          active && active.kind === 'direct-oscillator') {
        smoothSetVoiceGain(voice, ctx, gain);
        return true;
      }

      // 发声中仅频率变化（同一波形）：复用现有 OscillatorNode 平滑扫频，零对象创建。
      if (!forceRestart && active && active.kind === 'direct-oscillator' && active.waveform === waveform) {
        const now = ctx.currentTime;
        if (typeof active.source.frequency.setTargetAtTime === 'function') {
          active.source.frequency.setTargetAtTime(frequency, now, PITCH_SMOOTH_TC);
        } else {
          active.source.frequency.value = frequency;
        }
        active.frequency = frequency;
        smoothSetVoiceGain(voice, ctx, gain);
        return true;
      }

      // 全新触发或切换波形：平滑淡出旧源并以 ATTACK_SEC 淡入新波形。
      smoothSetVoiceGain(voice, ctx, gain);
      voice.generation += 1;
      startDirectOscillator(voice, ctx, frequency, waveform, gain);
      return true;
    }

    const enabled = Boolean(target && target.enabled);
    const note = Math.max(0, Math.min(127, Math.round(Number(target && target.note) || 0)));
    const tone = Math.max(0, Math.min(15, Math.round(Number(target && target.tone) || 0)));
    const gain = enabled ? clampGain(Number(target && target.gain) || 0) : 0;
    const prev = voice.lastTarget;

    if (!forceRestart && prev &&
        prev.kind !== 'oscillator' &&
        prev.enabled === enabled &&
        prev.note === note &&
        prev.tone === tone &&
        prev.gain === gain) {
      return false;
    }

    voice.lastTarget = { enabled, note, tone, gain };

    if (!enabled || gain <= 0) {
      voice.generation += 1;
      fadeOutAndReleaseSource(voice);
      return true;
    }

    const ctx = ensureContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      if (!autoplayBlocked) {
        autoplayBlocked = true;
        notifyStateChange();
      }
      // 自动播放受限时暂不强行起音，待 unlock() 后按 lastTarget 自动恢复。
      return true;
    }

    const active = voice.activeSource;

    // 仅音量变化：绝对不重触发音符，只平滑调节增益。
    if (!forceRestart && prev && prev.kind !== 'oscillator' && prev.enabled && prev.gain > 0 &&
        prev.note === note && prev.tone === tone && active && active.kind !== 'direct-oscillator') {
      smoothSetVoiceGain(voice, ctx, gain);
      return true;
    }

    // 发声中切换音符（原生波形）：复用现有 OscillatorNode 平滑变调，零对象创建。
    if (!forceRestart && active && active.kind === 'oscillator' && active.tone === tone && OSC_TYPES[tone]) {
      const now = ctx.currentTime;
      if (typeof active.source.frequency.setTargetAtTime === 'function') {
        active.source.frequency.setTargetAtTime(midiNoteToFrequency(note), now, PITCH_SMOOTH_TC);
      } else {
        active.source.frequency.value = midiNoteToFrequency(note);
      }
      active.note = note;
      smoothSetVoiceGain(voice, ctx, gain);
      return true;
    }

    // 发声中切换音符（Noise）：复用现有噪声源，平滑调节滤波频率。
    if (!forceRestart && active && active.kind === 'noise' && tone === NOISE_TONE_ID) {
      const now = ctx.currentTime;
      if (active.filter && typeof active.filter.frequency.setTargetAtTime === 'function') {
        active.filter.frequency.setTargetAtTime(
          Math.min(12000, Math.max(120, midiNoteToFrequency(note) * 2)),
          now,
          PARAM_SMOOTH_TC
        );
      }
      active.note = note;
      smoothSetVoiceGain(voice, ctx, gain);
      return true;
    }

    // 全新触发或切换音色 / 采样器切换音符
    smoothSetVoiceGain(voice, ctx, gain);
    if (OSC_TYPES[tone]) {
      voice.generation += 1;
      startOscillator(voice, ctx, tone, note, gain, null);
    } else if (tone === NOISE_TONE_ID) {
      voice.generation += 1;
      startNoise(voice, ctx, note, gain);
    } else {
      startSampler(voice, ctx, tone, note, gain);
    }
    return true;
  }

  function setVoice(voiceKey, target) {
    if (disposed) return false;
    const voice = getOrCreateVoice(voiceKey);
    return applyVoiceTarget(voice, target, false);
  }

  function removeVoice(voiceKey) {
    const voice = voices.get(voiceKey);
    if (!voice) return;
    voice.disposed = true;
    voice.generation += 1;
    fadeOutAndReleaseSource(voice);
    safeDisconnect(voice.gainNode);
    voice.gainNode = null;
    voices.delete(voiceKey);
  }

  function syncVoices(targetMap) {
    if (disposed) return;
    const seen = new Set();
    if (targetMap) {
      for (const [key, target] of targetMap.entries()) {
        seen.add(key);
        setVoice(key, target);
      }
    }
    for (const key of Array.from(voices.keys())) {
      if (key === '__preview__') continue;
      if (!seen.has(key)) {
        removeVoice(key);
      }
    }
  }

  function stopVoice(voice) {
    voice.generation += 1;
    fadeOutAndReleaseSource(voice);
    voice.lastTarget = null;
  }

  function cancelPreview() {
    // 解锁可能晚于下一次试听或工作区关闭，单独清除定时器无法取消它。
    previewVersion += 1;
    if (previewTimer !== null && clearTimer) clearTimer(previewTimer);
    previewTimer = null;
    const voice = voices.get('__preview__');
    if (voice) stopVoice(voice);
  }

  function stopAll(optionsStop = {}) {
    if (!optionsStop.keepPreview) cancelPreview();
    for (const [key, voice] of voices) {
      if (key !== '__preview__') stopVoice(voice);
    }
  }

  function unlock() {
    if (disposed) return Promise.resolve(false);
    const ctx = ensureContext();
    if (!ctx) return Promise.resolve(false);
    if (ctx.state !== 'suspended') {
      if (autoplayBlocked) {
        autoplayBlocked = false;
        notifyStateChange();
      }
      return Promise.resolve(true);
    }
    if (typeof ctx.resume !== 'function') return Promise.resolve(true);
    return ctx.resume().then(() => {
      if (disposed) return false;
      autoplayBlocked = ctx.state === 'suspended';
      notifyStateChange();
      if (!autoplayBlocked) {
        for (const voice of voices.values()) {
          if (voice.lastTarget && voice.lastTarget.enabled && voice.lastTarget.gain > 0 && !voice.activeSource) {
            applyVoiceTarget(voice, voice.lastTarget, true);
          }
        }
      }
      return !autoplayBlocked;
    }).catch(() => {
      autoplayBlocked = true;
      notifyStateChange();
      return false;
    });
  }

  async function preview(target, volumePercent, durationMs) {
    if (disposed) return false;
    cancelPreview();
    const version = previewVersion;
    const ready = await unlock();
    if (!ready || disposed || version !== previewVersion) return false;

    const voice = getOrCreateVoice('__preview__');
    const gain = clampGain((Number(volumePercent) || 0) / 100) || 0.5;
    applyVoiceTarget(voice, { ...target, enabled: true, gain }, true);
    if (setTimer) {
      previewTimer = setTimer(() => {
        if (version !== previewVersion) return;
        previewTimer = null;
        stopVoice(voice);
      }, durationMs);
    }
    return true;
  }

  function previewNote(tone, volumePercent = 50, note = 60, durationMs = PREVIEW_DURATION_MS) {
    return preview({ tone, note }, volumePercent, durationMs);
  }

  function previewOscillator(frequency, waveform = 'square', volumePercent = 50, durationMs = PREVIEW_DURATION_MS) {
    return preview({ kind: 'oscillator', frequency, waveform }, volumePercent, durationMs);
  }

  function suspend() {
    stopAll();
    if (audioCtx && audioCtx.state === 'running' && typeof audioCtx.suspend === 'function') {
      audioCtx.suspend().catch(() => {});
    }
  }

  function dispose() {
    disposed = true;
    stopAll();
    for (const key of Array.from(voices.keys())) {
      removeVoice(key);
    }
    safeDisconnect(masterGain);
    safeDisconnect(compressor);
    masterGain = null;
    compressor = null;
    noiseBuffer = null;
    if (audioCtx && typeof audioCtx.close === 'function') {
      audioCtx.close().catch(() => {});
    }
    audioCtx = null;
    stateListeners.clear();
  }

  function getStatus() {
    return {
      supported: Boolean(AudioCtxCtor),
      state: audioCtx ? audioCtx.state : 'uninitialized',
      autoplayBlocked,
      activeVoiceCount: Array.from(voices.values()).filter(v => Boolean(v.activeSource)).length,
      trackedVoiceCount: voices.size
    };
  }

  function onStateChange(listener) {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
  }

  return {
    setVoice,
    removeVoice,
    syncVoices,
    stopAll,
    unlock,
    previewNote,
    previewOscillator,
    suspend,
    dispose,
    getStatus,
    onStateChange
  };
}
