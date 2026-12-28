// Buzzer（有源蜂鸣器）非模态可拖拽属性浮窗（频率/音量/波形/静音/试听）。
import {
  BUZZER_DEFAULT_CONFIG,
  BUZZER_MAX_FREQ,
  BUZZER_MIN_FREQ,
  BUZZER_WAVEFORM_OPTIONS,
  isValidBuzzerFrequency,
  isValidBuzzerVolume,
  isValidBuzzerWaveform
} from '../core/buzzer.js';

const FREQ_SLIDER_MAX = 1000;
const FREQ_RATIO = BUZZER_MAX_FREQ / BUZZER_MIN_FREQ; // 1000
import { createFloatingWindows, bindAutoplayNotice } from './floating-window.js';
import { t } from './i18n.js';

const STYLE = `
.buzzer-windows{position:fixed;inset:0;pointer-events:none;z-index:39}
.buzzer-window{position:absolute;pointer-events:auto;width:280px;max-width:calc(100vw - 18px);max-height:calc(100dvh - 18px);overflow:auto;background:var(--ui-panel, #19232d);color:var(--ui-text, #e1eaf1);border:1px solid var(--ui-edge, #586674);border-radius:8px;box-shadow:0 8px 30px var(--ui-shadow, #0008);font:13px/1.4 system-ui,sans-serif}
.buzzer-window header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;background:var(--ui-control, #293746);cursor:move;touch-action:none;user-select:none}
.buzzer-window header strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px}
.buzzer-window header button{background:transparent;border:0;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:0 4px;border-radius:4px}
.buzzer-window header button:hover{background:var(--ui-hover, rgba(255,255,255,0.12))}
.buzzer-window .buzzer-section{padding:8px 12px;border-top:1px solid var(--ui-border, #2b3a4a)}
.buzzer-window .buzzer-section:first-of-type{border-top:0}
.buzzer-window .buzzer-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0}
.buzzer-window .buzzer-row label{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;cursor:pointer}
.buzzer-window .buzzer-row-label{white-space:nowrap;color:var(--ui-text, #cfdbe6)}
.buzzer-window .buzzer-freq-controls{display:flex;align-items:center;gap:6px;flex:1;min-width:0}
.buzzer-window select,.buzzer-window input[type=number],.buzzer-window button.buzzer-preview{font:inherit;color:inherit;border-radius:5px;border:1px solid var(--ui-edge, #586674);background:var(--ui-control, #293746)}
.buzzer-window select{flex:1;min-width:0;padding:4px 6px;background:var(--ui-panel, #101820)}
.buzzer-window input[type=number]{width:70px;padding:3px 6px;background:var(--ui-panel, #101820);text-align:right;font:600 12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--ui-link, #d2e6ff)}
.buzzer-window .buzzer-unit{color:var(--ui-secondary, #9ab0c5);font-size:12px;white-space:nowrap}
.buzzer-window input[type=range]{flex:1;min-width:0;accent-color:var(--ui-focus, #7fd1ff)}
.buzzer-window input[type=checkbox]{width:15px;height:15px;accent-color:var(--ui-focus, #7fd1ff);cursor:pointer}
.buzzer-window output{min-width:44px;text-align:right;color:var(--ui-link, #d2e6ff);font:600 12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.buzzer-window button.buzzer-preview{width:100%;margin-top:6px;padding:6px 10px;background:#226854;border-color:#459f81;color:#fff;cursor:pointer;font-weight:600}
.buzzer-window button.buzzer-preview:hover:enabled{filter:brightness(1.18)}
.buzzer-window :disabled{opacity:.55;cursor:default}
.buzzer-window .buzzer-autoplay-notice{margin:0 12px 10px;padding:6px 8px;border-radius:5px;background:var(--ui-highlight, #3a2d14);border:1px solid #8a6d2b;color:var(--ui-accent-text, #ffe29a);font-size:12px}
.buzzer-window .buzzer-autoplay-notice[hidden]{display:none}
`;

function setText(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function clampFreq(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return BUZZER_DEFAULT_CONFIG.frequency;
  return Math.max(BUZZER_MIN_FREQ, Math.min(BUZZER_MAX_FREQ, n));
}

function sliderToFreq(t) {
  const clampedT = Math.max(0, Math.min(FREQ_SLIDER_MAX, Number(t) || 0));
  return clampFreq(BUZZER_MIN_FREQ * Math.pow(FREQ_RATIO, clampedT / FREQ_SLIDER_MAX));
}

function freqToSlider(freq) {
  const clamped = clampFreq(freq);
  const t = FREQ_SLIDER_MAX * Math.log(clamped / BUZZER_MIN_FREQ) / Math.log(FREQ_RATIO);
  return Math.max(0, Math.min(FREQ_SLIDER_MAX, Math.round(t)));
}

function buildWaveformOptionsMarkup() {
  return BUZZER_WAVEFORM_OPTIONS.map(opt =>
    `<option value="${opt.value}">${t(opt.label)}</option>`
  ).join('');
}

export function createBuzzerWindows({ onConfig, onPreview, audioEngine, onChange } = {}) {
  const { open, close, closeAll, windows, setHidden } =
    createFloatingWindows('buzzer-windows', STYLE, create, { onChange });

  function applyWinLocale(win) {
    win.closeBtn.setAttribute('aria-label', t('关闭'));
    setText(win.freqLabel, t('频率'));
    win.freqSlider.setAttribute('aria-label', t('频率滑块'));
    win.freqInput.setAttribute('aria-label', t('频率'));
    setText(win.volumeLabel, t('音量'));
    win.volumeRange.setAttribute('aria-label', t('音量'));
    setText(win.waveformLabel, t('波形'));
    win.waveformSelect.setAttribute('aria-label', t('波形'));
    for (const opt of BUZZER_WAVEFORM_OPTIONS) {
      const el = win.waveformSelect.querySelector(`option[value="${opt.value}"]`);
      if (el) setText(el, t(opt.label));
    }
    setText(win.mutedLabel, t('静音'));
    setText(win.previewBtn, t('试听'));
    setText(win.autoplayNotice, t('点击页面任意位置启用音频'));
  }

  function refreshLocale() {
    for (const win of windows.values()) applyWinLocale(win);
  }

  function create(id) {
    const element = document.createElement('section');
    element.className = 'buzzer-window';
    element.dataset.buzzerId = id;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    element.innerHTML = `
      <header><strong>Buzzer</strong><button type="button" data-role="close">×</button></header>
      <div class="buzzer-section">
        <div class="buzzer-row">
          <span class="buzzer-row-label" data-role="freq-label"></span>
          <div class="buzzer-freq-controls">
            <input type="range" min="0" max="${FREQ_SLIDER_MAX}" step="1" value="${freqToSlider(BUZZER_DEFAULT_CONFIG.frequency)}" data-role="frequency-slider">
            <input type="number" min="${BUZZER_MIN_FREQ}" max="${BUZZER_MAX_FREQ}" step="1" value="${BUZZER_DEFAULT_CONFIG.frequency}" data-role="frequency-input">
            <span class="buzzer-unit">Hz</span>
          </div>
        </div>
        <div class="buzzer-row">
          <span class="buzzer-row-label" data-role="volume-label"></span>
          <input type="range" min="0" max="100" step="1" value="${BUZZER_DEFAULT_CONFIG.volume}" data-role="volume">
          <output data-role="volume-out">${BUZZER_DEFAULT_CONFIG.volume}%</output>
        </div>
        <div class="buzzer-row">
          <span class="buzzer-row-label" data-role="waveform-label"></span>
          <select data-role="waveform">${buildWaveformOptionsMarkup()}</select>
        </div>
        <div class="buzzer-row">
          <label><span class="buzzer-row-label" data-role="muted-label"></span><input type="checkbox" data-role="muted"></label>
        </div>
        <button type="button" class="buzzer-preview" data-role="preview"></button>
      </div>
      <div class="buzzer-autoplay-notice" data-role="autoplay-notice" role="status" hidden></div>`;

    const find = selector => element.querySelector(selector);
    const win = {
      id,
      element,
      title: find('header strong'),
      closeBtn: find('[data-role="close"]'),
      freqLabel: find('[data-role="freq-label"]'),
      freqSlider: find('[data-role="frequency-slider"]'),
      freqInput: find('[data-role="frequency-input"]'),
      volumeLabel: find('[data-role="volume-label"]'),
      volumeRange: find('[data-role="volume"]'),
      volumeOut: find('[data-role="volume-out"]'),
      waveformLabel: find('[data-role="waveform-label"]'),
      waveformSelect: find('[data-role="waveform"]'),
      mutedLabel: find('[data-role="muted-label"]'),
      mutedInput: find('[data-role="muted"]'),
      previewBtn: find('[data-role="preview"]'),
      autoplayNotice: find('[data-role="autoplay-notice"]'),
      lastFreq: BUZZER_DEFAULT_CONFIG.frequency
    };
    applyWinLocale(win);

    win.closeBtn.addEventListener('click', () => close(id));

    win.freqSlider.addEventListener('input', () => {
      if (win.freqSlider.disabled || !onConfig) return;
      const frequency = sliderToFreq(win.freqSlider.value);
      win.lastFreq = frequency;
      win.freqInput.value = String(frequency);
      onConfig(id, { frequency });
    });

    function commitFreqInput() {
      if (win.freqInput.disabled) return;
      const raw = win.freqInput.value.trim();
      const parsed = raw === '' ? win.lastFreq : Number(raw);
      const clamped = Number.isFinite(parsed) ? clampFreq(parsed) : win.lastFreq;
      win.lastFreq = clamped;
      win.freqInput.value = String(clamped);
      win.freqSlider.value = String(freqToSlider(clamped));
      if (onConfig) onConfig(id, { frequency: clamped });
    }

    win.freqInput.addEventListener('input', () => {
      if (win.freqInput.disabled || !onConfig) return;
      const raw = win.freqInput.value.trim();
      if (!/^\d+$/.test(raw)) return;
      const n = Number(raw);
      if (!isValidBuzzerFrequency(n)) return;
      win.lastFreq = n;
      win.freqSlider.value = String(freqToSlider(n));
      onConfig(id, { frequency: n });
    });

    win.freqInput.addEventListener('blur', commitFreqInput);
    win.freqInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitFreqInput();
      }
    });

    win.volumeRange.addEventListener('input', () => {
      if (win.volumeRange.disabled || !onConfig) return;
      const volume = Number(win.volumeRange.value);
      setText(win.volumeOut, volume + '%');
      onConfig(id, { volume });
    });

    win.waveformSelect.addEventListener('change', () => {
      if (win.waveformSelect.disabled || !onConfig) return;
      onConfig(id, { waveform: win.waveformSelect.value });
    });

    win.mutedInput.addEventListener('change', () => {
      if (win.mutedInput.disabled || !onConfig) return;
      onConfig(id, { muted: win.mutedInput.checked });
    });

    win.previewBtn.addEventListener('click', () => {
      if (onPreview) onPreview(id);
    });

    win.syncAutoplayNotice = bindAutoplayNotice(win, audioEngine);
    return win;
  }

  function sync(state, evaluation, options) {
    const opts = typeof options === 'boolean' ? { editable: options, hidden: false } : (options || {});
    const editable = opts.editable !== false;
    const shouldHide = Boolean(opts.hidden) || !state;
    setHidden(shouldHide);
    if (shouldHide) return;

    for (const [id, win] of windows) {
      const component = state.components && state.components[id];
      if (!component || component.type !== 'BUZZER') {
        close(id);
        continue;
      }

      const labelText = component.label && component.label.text ? component.label.text : '';
      const title = labelText || 'Buzzer';
      if (win.title.textContent !== title) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }

      const freq = isValidBuzzerFrequency(component.frequency)
        ? component.frequency
        : BUZZER_DEFAULT_CONFIG.frequency;
      const volume = isValidBuzzerVolume(component.volume)
        ? component.volume
        : BUZZER_DEFAULT_CONFIG.volume;
      const waveform = isValidBuzzerWaveform(component.waveform)
        ? component.waveform
        : BUZZER_DEFAULT_CONFIG.waveform;

      win.lastFreq = freq;
      win.freqSlider.disabled = !editable;
      const sliderVal = String(freqToSlider(freq));
      if (document.activeElement !== win.freqSlider && win.freqSlider.value !== sliderVal) {
        win.freqSlider.value = sliderVal;
      }

      win.freqInput.disabled = !editable;
      const freqStr = String(freq);
      if (document.activeElement !== win.freqInput && win.freqInput.value !== freqStr) {
        win.freqInput.value = freqStr;
      }

      win.volumeRange.disabled = !editable;
      const volStr = String(volume);
      if (win.volumeRange.value !== volStr) {
        win.volumeRange.value = volStr;
      }
      setText(win.volumeOut, volStr + '%');

      win.waveformSelect.disabled = !editable;
      if (win.waveformSelect.value !== waveform) {
        win.waveformSelect.value = waveform;
      }

      win.mutedInput.disabled = !editable;
      win.mutedInput.checked = Boolean(component.muted);

      win.syncAutoplayNotice();
    }
  }

  function exportState() {
    const result = [];
    for (const [id, win] of windows) {
      result.push({ type: 'buzzer', id, x: win.x, y: win.y, z: win.z ?? 0 });
    }
    return result;
  }

  function restoreState(entries, state) {
    if (!Array.isArray(entries)) return;
    const sorted = [...entries].sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (state?.components?.[entry?.id]?.type !== 'BUZZER') continue;
      open(entry.id, { x: entry.x, y: entry.y, exact: true });
    }
  }

  return { open, close, closeAll, sync, refreshLocale, exportState, restoreState };
}
