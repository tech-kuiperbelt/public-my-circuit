import { formatByteHex } from '../core/rom.js';
import { isDisplayType } from '../core/display.js';
import { clearDisplayHold, setDisplayMode } from './display-observation.js';
import { drawDisplayPixels, readDisplayFrame } from './display-renderer.js';
import { createFloatingWindows } from './floating-window.js';
import { t } from './i18n.js';

const STYLE = `
.display-windows{position:fixed;inset:0;pointer-events:none;z-index:39}
.display-window{position:absolute;pointer-events:auto;box-sizing:border-box;width:410px;max-width:calc(100vw - 18px);max-height:calc(100dvh - 18px);overflow:auto;background:var(--ui-panel, #19232d);color:var(--ui-text, #e1eaf1);border:1px solid var(--ui-edge, #586674);border-radius:8px;box-shadow:0 8px 30px var(--ui-shadow, #0008);font:14px sans-serif;padding:0 12px 12px}
.display-window header,.display-window footer{display:flex;align-items:center;justify-content:space-between;gap:6px}
.display-window.large{width:794px}
.display-window header{margin:0 -12px 12px;padding:6px 12px;background:var(--ui-control, #293746);cursor:move;touch-action:none;user-select:none}
.display-window strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.display-window canvas{display:block;width:100%;height:auto;image-rendering:pixelated;background:black}
.display-window button{cursor:pointer;font:inherit;padding:5px 8px;color:inherit;border:1px solid var(--ui-edge, #586674);border-radius:5px;background:var(--ui-control, #293746)}
.display-window button:hover{filter:brightness(1.25)}
.display-window button[aria-pressed=true]{background:#295579;border-color:var(--ui-focus, #76b6ec);color:white}
.display-window header button{border:0;font-size:20px;padding:0 4px}
.display-window footer{margin-top:12px;flex-wrap:wrap}
.display-window button[data-mode]{flex:1}
.display-window output{display:block;margin-top:10px;color:var(--ui-secondary, #bbd6e3);font:13px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.display-window .display-zoom{font-size:14px;color:var(--ui-secondary, #bbd6e3)}
.display-window [hidden]{display:none}
`;

function describe(frame) {
  if (!frame.mode) {
    if (frame.address === undefined) return t('等待仿真');
    const x = (frame.address & 7) * 8;
    return `ADDR 0x${formatByteHex(frame.address)}   DATA 0x${formatByteHex(frame.data)}   x=${x}～${x + 7}   y=${frame.address >>> 3}\n` +
      `WE ${frame.we}   CLK ${frame.clk}   CLR ${frame.clr}   ${t('D7 在左')}`;
  }
  const row = t('行 {row}   OE {oe}', { row: frame.row, oe: frame.enabled });
  if (frame.mode === 'instant') return row + '   ' + t('仅显示当前驱动行');
  const coverage = t('最近 32 次刷新覆盖 {count} 行', { count: frame.refreshed });
  if (frame.mode === 'hold') return row + '   ' + coverage;
  return [
    row + '   ' + coverage,
    t('DIN {din}   SCLK {sclk}   LAT {lat}   移位计数 {count}', {
      din: frame.din, sclk: frame.sclk, lat: frame.lat, count: frame.count
    }),
    t('移位  {bits}', { bits: frame.shift }),
    t('锁存  {bits}', { bits: frame.latch })
  ].join('\n');
}

export function createDisplayWindows({ onRender, onChange } = {}) {
  const { open, close, closeAll, windows, place } =
    createFloatingWindows('display-windows', STYLE, create, { onChange });

  function applyWinLocale(win) {
    const large = win.element.classList.contains('large');
    win.zoom.textContent = large ? t('还原 1×') : t('放大 2×');
    win.closeBtn.setAttribute('aria-label', t('关闭'));
    win.ctx.canvas.setAttribute('aria-label', t('64×32 黑白显示器'));
    win.controls.setAttribute('aria-label', t('观察模式'));
    for (const button of win.modes) {
      const m = button.dataset.mode;
      button.textContent = m === 'hold' ? t('暂留') : m === 'instant' ? t('瞬时') : t('调试');
    }
    win.clearBtn.textContent = t('清除残影');
    if (win.lastType) {
      const title = t(win.lastType === 'DISPLAY_64x32' ? '显存屏' : '裸点阵') + ' · ' + win.lastName;
      if (title !== win.title.textContent) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }
    }
    if (win.lastFrame) {
      const detail = describe(win.lastFrame);
      if (detail !== win.output.textContent) win.output.textContent = detail;
    }
  }

  function refreshLocale() {
    for (const win of windows.values()) applyWinLocale(win);
  }

  function create(id) {
    const element = document.createElement('section');
    element.className = 'display-window';
    element.dataset.displayId = id;
    element.setAttribute('role', 'dialog');
    element.innerHTML = `
      <header><strong></strong>
        <button type="button" class="display-zoom" aria-pressed="false"></button>
        <button type="button" class="display-close">×</button>
      </header>
      <canvas width="384" height="192"></canvas>
      <footer>
        <button type="button" data-mode="hold"></button>
        <button type="button" data-mode="instant"></button>
        <button type="button" data-mode="debug"></button>
        <button type="button" class="display-clear"></button>
      </footer>
      <output></output>`;
    const find = selector => element.querySelector(selector);
    const zoom = find('.display-zoom');
    const win = {
      element, title: find('strong'), output: find('output'), controls: find('footer'),
      zoom, closeBtn: find('.display-close'), clearBtn: find('.display-clear'),
      modes: element.querySelectorAll('[data-mode]'), ctx: find('canvas').getContext('2d')
    };
    applyWinLocale(win);
    for (const button of win.modes) {
      button.addEventListener('click', () => {
        setDisplayMode(win.evaluation, id, button.dataset.mode);
        onRender();
        onChange?.();
      });
    }
    win.clearBtn.addEventListener('click', () => {
      clearDisplayHold(win.evaluation, id);
      onRender();
    });
    win.closeBtn.addEventListener('click', () => close(id));
    zoom.addEventListener('click', () => {
      const large = element.classList.toggle('large');
      zoom.setAttribute('aria-pressed', String(large));
      zoom.textContent = large ? t('还原 1×') : t('放大 2×');
      win.ctx.canvas.width = large ? 768 : 384;
      win.ctx.canvas.height = large ? 384 : 192;
      place(win);
      onRender();
      onChange?.();
    });
    element.addEventListener('keydown', event => {
      if (event.key === 'Escape') close(id);
    });
    return win;
  }

  function sync(state, evaluation) {
    for (const [id, win] of windows) {
      const component = state?.components[id];
      if (!isDisplayType(component?.type)) { close(id); continue; }
      win.evaluation = evaluation;
      const frame = readDisplayFrame(component, evaluation);
      win.lastType = component.type;
      win.lastName = component.label?.text || id;
      win.lastFrame = frame;
      const title = t(component.type === 'DISPLAY_64x32' ? '显存屏' : '裸点阵') + ' · ' + win.lastName;
      if (title !== win.title.textContent) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }
      drawDisplayPixels(win.ctx, component, frame, 0, 0, win.ctx.canvas.width, win.ctx.canvas.height);
      const detail = describe(frame);
      if (detail !== win.output.textContent) win.output.textContent = detail;
      if (win.mode !== frame.mode || !win.initialized) {
        win.controls.hidden = !frame.mode;
        for (const button of win.modes) {
          button.setAttribute('aria-pressed', String(button.dataset.mode === frame.mode));
        }
        win.initialized = true;
        win.mode = frame.mode;
        place(win);
      }
    }
  }

  function exportState() {
    const result = [];
    for (const [id, win] of windows) {
      result.push({
        type: 'display',
        id,
        x: win.x,
        y: win.y,
        z: win.z ?? 0,
        large: win.element.classList.contains('large'),
        ...(win.mode ? { mode: win.mode } : {})
      });
    }
    return result;
  }

  function restoreState(entries, state, evaluation) {
    if (!Array.isArray(entries)) return;
    const sorted = [...entries].sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      const component = state?.components?.[entry?.id];
      if (!isDisplayType(component?.type)) continue;
      open(entry.id, { x: entry.x, y: entry.y, exact: true });
      const win = windows.get(entry.id);
      if (!win) continue;
      if (entry.large) {
        win.element.classList.add('large');
        win.zoom.setAttribute('aria-pressed', 'true');
        win.ctx.canvas.width = 768;
        win.ctx.canvas.height = 384;
        applyWinLocale(win);
        place(win);
      }
      if (component.type === 'DOT_MATRIX_64x32' && ['hold', 'instant', 'debug'].includes(entry.mode)) {
        setDisplayMode(evaluation, entry.id, entry.mode);
      }
    }
  }

  return { open, sync, closeAll, refreshLocale, exportState, restoreState };
}
