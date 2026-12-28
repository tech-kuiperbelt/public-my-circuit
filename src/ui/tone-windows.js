// Tone Generator 非模态可拖拽属性浮窗（基础设置 + 外部控制只读联动 + 试听）。
import { TONE_DEFAULT_CONFIG, TONE_PRESETS, decodeToneState } from '../core/tone.js';
import { createFloatingWindows, bindAutoplayNotice } from './floating-window.js';
import { t } from './i18n.js';

const STYLE = `
.tone-windows{position:fixed;inset:0;pointer-events:none;z-index:39}
.tone-window{position:absolute;pointer-events:auto;width:272px;max-width:calc(100vw - 18px);max-height:calc(100dvh - 18px);overflow:auto;background:var(--ui-panel, #19232d);color:var(--ui-text, #e1eaf1);border:1px solid var(--ui-edge, #586674);border-radius:8px;box-shadow:0 8px 30px var(--ui-shadow, #0008);font:13px/1.4 system-ui,sans-serif}
.tone-window header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;background:var(--ui-control, #293746);cursor:move;touch-action:none;user-select:none}
.tone-window header strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px}
.tone-window header button{background:transparent;border:0;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:0 4px;border-radius:4px}
.tone-window header button:hover{background:var(--ui-hover, rgba(255,255,255,0.12))}
.tone-window .tone-section{padding:8px 12px;border-top:1px solid var(--ui-border, #2b3a4a)}
.tone-window .tone-section:first-of-type{border-top:0}
.tone-window .tone-section-title{font-size:11px;font-weight:600;color:var(--ui-secondary, #8fa6bc);letter-spacing:0.04em;margin:0 0 6px}
.tone-window .tone-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0}
.tone-window .tone-row label{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;cursor:pointer}
.tone-window .tone-row-label{white-space:nowrap;color:var(--ui-text, #cfdbe6)}
.tone-window select,.tone-window button.tone-preview{font:inherit;color:inherit;border-radius:5px;border:1px solid var(--ui-edge, #586674);background:var(--ui-control, #293746)}
.tone-window select{flex:1;min-width:0;padding:4px 6px;background:var(--ui-panel, #101820)}
.tone-window input[type=range]{flex:1;min-width:0;accent-color:var(--ui-focus, #7fd1ff)}
.tone-window input[type=checkbox]{width:15px;height:15px;accent-color:var(--ui-focus, #7fd1ff);cursor:pointer}
.tone-window output{min-width:56px;text-align:right;color:var(--ui-link, #d2e6ff);font:600 12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tone-window button.tone-preview{width:100%;margin-top:6px;padding:6px 10px;background:#226854;border-color:#459f81;color:#fff;cursor:pointer;font-weight:600}
.tone-window button.tone-preview:hover:enabled{filter:brightness(1.18)}
.tone-window :disabled{opacity:.55;cursor:default}
.tone-window .tone-ext-badge{font-size:11px;color:var(--ui-accent-text, #ffd166);background:var(--ui-highlight, #2e2a1b);border:1px solid #6b5b2a;border-radius:4px;padding:1px 5px;white-space:nowrap}
.tone-window .tone-ext-badge[hidden]{display:none}
.tone-window .tone-autoplay-notice{margin:0 12px 10px;padding:6px 8px;border-radius:5px;background:var(--ui-highlight, #3a2d14);border:1px solid #8a6d2b;color:var(--ui-accent-text, #ffe29a);font-size:12px}
.tone-window .tone-autoplay-notice[hidden]{display:none}
`;

function setText(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function buildToneOptionsMarkup() {
  return TONE_PRESETS.map(preset =>
    `<option value="${preset.id}">${preset.id} ${preset.name}</option>`
  ).join('');
}

export function createToneWindows({ onConfig, onPreview, audioEngine, onChange } = {}) {
  const { open, close, closeAll, windows, setHidden } =
    createFloatingWindows('tone-windows', STYLE, create, { onChange });

  function applyWinLocale(win) {
    win.closeBtn.setAttribute('aria-label', t('关闭'));
    setText(win.basicTitle, t('基础设置'));
    setText(win.toneLabel, t('音色'));
    win.toneSelect.setAttribute('aria-label', t('音色'));
    setText(win.toneExtBadge, t('外部'));
    setText(win.volumeLabel, t('音量'));
    win.volumeRange.setAttribute('aria-label', t('音量'));
    setText(win.mutedLabel, t('静音'));
    setText(win.previewBtn, t('试听 (C4)'));
    setText(win.extTitle, t('外部控制'));
    setText(win.extToneLabel, t('外部音色控制'));
    setText(win.extVolumeLabel, t('外部音量控制'));
    setText(win.autoplayNotice, t('点击页面任意位置启用音频'));
  }

  function refreshLocale() {
    for (const win of windows.values()) applyWinLocale(win);
  }

  function create(id) {
    const element = document.createElement('section');
    element.className = 'tone-window';
    element.dataset.toneId = id;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    element.innerHTML = `
      <header><strong>Tone Generator</strong><button type="button" data-role="close">×</button></header>
      <div class="tone-section">
        <div class="tone-section-title" data-role="basic-title"></div>
        <div class="tone-row">
          <span class="tone-row-label" data-role="tone-label"></span>
          <select data-role="tone">${buildToneOptionsMarkup()}</select>
          <span class="tone-ext-badge" data-role="tone-ext-badge" hidden></span>
        </div>
        <div class="tone-row">
          <span class="tone-row-label" data-role="volume-label"></span>
          <input type="range" min="0" max="100" step="1" value="${TONE_DEFAULT_CONFIG.volume}" data-role="volume">
          <output data-role="volume-out">${TONE_DEFAULT_CONFIG.volume}%</output>
        </div>
        <div class="tone-row">
          <label><span class="tone-row-label" data-role="muted-label"></span><input type="checkbox" data-role="muted"></label>
        </div>
        <button type="button" class="tone-preview" data-role="preview"></button>
      </div>
      <div class="tone-section">
        <div class="tone-section-title" data-role="ext-title"></div>
        <div class="tone-row">
          <label><span class="tone-row-label" data-role="ext-tone-label"></span><input type="checkbox" data-role="external-tone"></label>
        </div>
        <div class="tone-row">
          <label><span class="tone-row-label" data-role="ext-volume-label"></span><input type="checkbox" data-role="external-volume"></label>
        </div>
      </div>
      <div class="tone-autoplay-notice" data-role="autoplay-notice" role="status" hidden></div>`;

    const find = selector => element.querySelector(selector);
    const win = {
      id,
      element,
      title: find('header strong'),
      closeBtn: find('[data-role="close"]'),
      basicTitle: find('[data-role="basic-title"]'),
      toneLabel: find('[data-role="tone-label"]'),
      toneSelect: find('[data-role="tone"]'),
      toneExtBadge: find('[data-role="tone-ext-badge"]'),
      volumeLabel: find('[data-role="volume-label"]'),
      volumeRange: find('[data-role="volume"]'),
      volumeOut: find('[data-role="volume-out"]'),
      mutedLabel: find('[data-role="muted-label"]'),
      mutedInput: find('[data-role="muted"]'),
      previewBtn: find('[data-role="preview"]'),
      extTitle: find('[data-role="ext-title"]'),
      extToneLabel: find('[data-role="ext-tone-label"]'),
      extToneInput: find('[data-role="external-tone"]'),
      extVolumeLabel: find('[data-role="ext-volume-label"]'),
      extVolumeInput: find('[data-role="external-volume"]'),
      autoplayNotice: find('[data-role="autoplay-notice"]')
    };
    applyWinLocale(win);

    win.closeBtn.addEventListener('click', () => close(id));

    win.toneSelect.addEventListener('change', () => {
      if (win.toneSelect.disabled || !onConfig) return;
      onConfig(id, { tone: Number(win.toneSelect.value) });
    });

    win.volumeRange.addEventListener('input', () => {
      if (win.volumeRange.disabled || !onConfig) return;
      const vol = Number(win.volumeRange.value);
      setText(win.volumeOut, vol + '%');
      onConfig(id, { volume: vol });
    });

    win.mutedInput.addEventListener('change', () => {
      if (win.mutedInput.disabled || !onConfig) return;
      onConfig(id, { muted: win.mutedInput.checked });
    });

    win.extToneInput.addEventListener('change', () => {
      if (win.extToneInput.disabled || !onConfig) return;
      onConfig(id, { externalTone: win.extToneInput.checked });
    });

    win.extVolumeInput.addEventListener('change', () => {
      if (win.extVolumeInput.disabled || !onConfig) return;
      onConfig(id, { externalVolume: win.extVolumeInput.checked });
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
      if (!component || component.type !== 'TONE_GENERATOR') {
        close(id);
        continue;
      }

      const labelText = component.label && component.label.text ? component.label.text : '';
      const title = labelText || 'Tone Generator';
      if (win.title.textContent !== title) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }

      const decoded = decodeToneState(component, evaluation && evaluation.pinValue, id);
      const extTone = Boolean(component.externalTone);
      const extVolume = Boolean(component.externalVolume);

      win.toneSelect.disabled = !editable || extTone;
      const targetTone = String(extTone ? decoded.externalToneValue : decoded.tone);
      if (win.toneSelect.value !== targetTone) {
        win.toneSelect.value = targetTone;
      }
      win.toneExtBadge.hidden = !extTone;

      win.volumeRange.disabled = !editable || extVolume;
      const targetVol = String(extVolume ? decoded.volumePercent : (Number.isInteger(component.volume) ? component.volume : TONE_DEFAULT_CONFIG.volume));
      if (win.volumeRange.value !== targetVol) {
        win.volumeRange.value = targetVol;
      }
      const volText = extVolume
        ? `${decoded.externalVolumeValue}/15 (${decoded.volumePercent}%)`
        : `${targetVol}%`;
      setText(win.volumeOut, volText);

      win.mutedInput.disabled = !editable;
      win.mutedInput.checked = Boolean(component.muted);

      win.extToneInput.disabled = !editable;
      win.extToneInput.checked = extTone;

      win.extVolumeInput.disabled = !editable;
      win.extVolumeInput.checked = extVolume;

      win.syncAutoplayNotice();
    }
  }

  function exportState() {
    const result = [];
    for (const [id, win] of windows) {
      result.push({ type: 'tone', id, x: win.x, y: win.y, z: win.z ?? 0 });
    }
    return result;
  }

  function restoreState(entries, state) {
    if (!Array.isArray(entries)) return;
    const sorted = [...entries].sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (state?.components?.[entry?.id]?.type !== 'TONE_GENERATOR') continue;
      open(entry.id, { x: entry.x, y: entry.y, exact: true });
    }
  }

  return { open, close, closeAll, sync, refreshLocale, exportState, restoreState };
}
