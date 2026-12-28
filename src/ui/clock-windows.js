import { CLOCK_MAX_RUN_CYCLES } from '../core/entities.js';
import { t } from './i18n.js';

const STYLE = `
.clock-windows{position:fixed;inset:0;pointer-events:none;z-index:39}
.clock-window{position:absolute;pointer-events:auto;width:248px;max-width:calc(100vw - 18px);max-height:calc(100dvh - 18px);overflow:auto;background:var(--ui-panel, #19232d);color:var(--ui-text, #e1eaf1);border:1px solid var(--ui-edge, #586674);border-radius:8px;box-shadow:0 8px 30px var(--ui-shadow, #0008);font:14px sans-serif}
.clock-window header,.clock-window label,.clock-window div,.clock-window footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 14px}
.clock-window header{padding:8px 12px;background:var(--ui-control, #293746);cursor:move;touch-action:none;user-select:none;margin-bottom:6px}
.clock-window strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.clock-window input,.clock-window button{font:inherit;color:inherit;border-radius:5px;border:1px solid var(--ui-edge, #586674);background:var(--ui-control, #293746)}
.clock-window input{width:106px;padding:5px 6px;text-align:right;background:var(--ui-panel, #101820)}
.clock-window input::-webkit-inner-spin-button{margin-left:10px}
.clock-window input:invalid{border-color:var(--ui-accent-text, #f7be80)}
.clock-window output{color:var(--ui-link, #d2e6ff);font:bold 15px monospace}
.clock-window footer{padding:8px 14px 14px}
.clock-window button{cursor:pointer;flex:1;padding:6px}
.clock-window button:hover:enabled{filter:brightness(1.25)}
.clock-window header button{background:transparent;border:0;font-size:20px;flex:none;padding:0 4px}
.clock-window .clock-modes{gap:0}
.clock-modes button:first-child{border-radius:5px 0 0 5px}
.clock-modes button:last-child{border-radius:0 5px 5px 0}
.clock-modes button[aria-pressed=true]{background:#295579;border-color:var(--ui-focus, #76b6ec);color:white}
.clock-window .clock-run{background:#226854;border-color:#459f81;color:white}
.clock-window :disabled{opacity:.55;cursor:default}
.clock-window small{display:block;color:var(--ui-accent-text, #f7be80);padding:0 14px 6px}
.clock-window small:empty{display:none}
`;

function setText(node, value) {
  if (node.textContent !== String(value)) node.textContent = value;
}

export function createClockWindows({ onMode, onCycles, onRun, onReset, onWindowStateChange }) {
  const layer = document.createElement('div');
  layer.className = 'clock-windows';
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  document.body.appendChild(layer);
  const windows = new Map();
  let dragging = null;
  let order = 0;

  function place(win, x, y) {
    win.x = Math.max(8, Math.min(x, window.innerWidth - win.element.offsetWidth - 8));
    win.y = Math.max(8, Math.min(y, window.innerHeight - win.element.offsetHeight - 8));
    win.element.style.left = win.x + 'px';
    win.element.style.top = win.y + 'px';
  }
  function close(id) {
    const win = windows.get(id);
    if (!win) return;
    if (dragging?.win === win) dragging = null;
    windows.delete(id);
    win.element.remove();
    onWindowStateChange?.();
  }
  function closeAll() {
    for (const id of windows.keys()) close(id);
  }
  function updateControls(win) {
    const invalid = !win.input.validity.valid;
    win.input.toggleAttribute('disabled', !win.editable || !win.manual || win.running);
    win.run.toggleAttribute('disabled', win.input.disabled || win.blocked || invalid);
    win.reset.toggleAttribute('disabled', !win.editable);
    setText(win.message, invalid ? t('请输入 1 到 {max} 的整数', { max: CLOCK_MAX_RUN_CYCLES })
      : win.blocked ? t('仿真暂时无法推进') : '');
  }
  function applyWinLocale(win) {
    win.closeBtn.setAttribute('aria-label', t('关闭'));
    win.modesGroup.setAttribute('aria-label', t('运行模式'));
    for (const button of win.modes) {
      setText(button, button.dataset.mode === 'manual' ? t('手动') : t('自动'));
    }
    setText(win.cyclesLabel, t('运行周期数'));
    setText(win.pulsesLabel, t('累计脉冲数'));
    setText(win.remainingLabel, t('剩余周期数'));
    setText(win.run, t('运行'));
    setText(win.reset, t('重置计数'));
    if (win.name !== undefined) {
      const title = t('时钟 · {name}', { name: win.name });
      if (win.title.textContent !== title) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }
    }
    updateControls(win);
  }
  function refreshLocale() {
    for (const win of windows.values()) applyWinLocale(win);
  }
  function open(id, point) {
    const existing = windows.get(id);
    if (existing) {
      existing.z = ++order;
      existing.element.style.zIndex = String(existing.z);
      onWindowStateChange?.();
      return;
    }
    const element = document.createElement('section');
    element.className = 'clock-window';
    element.dataset.clockId = id;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    element.innerHTML = `
      <header><strong></strong><button type="button" class="clock-close">×</button></header>
      <div class="clock-modes" role="group">
        <button type="button" data-mode="auto"></button>
        <button type="button" data-mode="manual"></button>
      </div>
      <label><span class="clock-cycles-label"></span><input type="number" required min="1" max="${CLOCK_MAX_RUN_CYCLES}" step="1" value="1"></label>
      <div><span class="clock-pulses-label"></span><output class="clock-pulses">0</output></div>
      <div><span class="clock-remaining-label"></span><output class="clock-remaining">0</output></div>
      <small role="status"></small>
      <footer><button type="button" class="clock-run"></button><button type="button" class="clock-reset"></button></footer>`;
    const find = selector => element.querySelector(selector);
    const input = find('input');
    const win = {
      element, input,
      closeBtn: find('.clock-close'),
      modesGroup: find('.clock-modes'),
      modes: element.querySelectorAll('[data-mode]'),
      cyclesLabel: find('.clock-cycles-label'),
      pulsesLabel: find('.clock-pulses-label'),
      remainingLabel: find('.clock-remaining-label'),
      title: find('strong'), run: find('.clock-run'), reset: find('.clock-reset'),
      pulses: find('.clock-pulses'), remaining: find('.clock-remaining'), message: find('small')
    };
    applyWinLocale(win);
    for (const button of win.modes) {
      button.addEventListener('click', () => onMode(id, button.dataset.mode));
    }
    find('header button').addEventListener('click', () => close(id));
    element.addEventListener('pointerdown', event => {
      event.stopPropagation();
      win.z = ++order;
      element.style.zIndex = String(win.z);
      onWindowStateChange?.();
    });
    find('header').addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button')) return;
      event.preventDefault();
      dragging = {
        win, pointerId: event.pointerId,
        dx: event.clientX - win.x, dy: event.clientY - win.y,
        startX: win.x, startY: win.y
      };
    });
    element.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.target === input && event.key === 'Enter') {
        event.preventDefault();
        if (input.reportValidity()) input.blur();
      }
    });
    input.addEventListener('input', () => updateControls(win));
    function commitCycles() {
      if (!windows.has(id) || layer.hidden || input.disabled || !input.validity.valid) return;
      const cycles = input.valueAsNumber;
      if (cycles !== win.cycles && !onCycles(id, cycles)) input.value = String(win.cycles);
    }
    input.addEventListener('change', commitCycles);
    input.addEventListener('blur', commitCycles);
    win.run.addEventListener('click', () => {
      if (input.reportValidity()) onRun(id, input.valueAsNumber);
    });
    win.reset.addEventListener('click', () => onReset(id));
    windows.set(id, win);
    layer.appendChild(element);
    win.z = ++order;
    element.style.zIndex = String(win.z);
    if (point?.exact === true && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      place(win, point.x, point.y);
    } else {
      const x = point.x + element.offsetWidth + 8 > window.innerWidth ? point.x - element.offsetWidth - 12 : point.x;
      place(win, x, point.y);
    }
    onWindowStateChange?.();
  }

  function sync(state, getStatus, editable) {
    const wasHidden = layer.hidden;
    if (wasHidden !== !state) layer.hidden = !state;
    if (!state) { dragging = null; return; }
    for (const [id, win] of windows) {
      const clock = state.components[id];
      if (clock?.type !== 'CLOCK') { close(id); continue; }
      win.name = clock.label?.text || id;
      const title = t('时钟 · {name}', { name: win.name });
      if (win.title.textContent !== title) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }
      const { pulseCount, remainingCycles, blocked } = getStatus(id);
      setText(win.pulses, pulseCount);
      setText(win.remaining, remainingCycles);
      const cycles = clock.runCycles ?? 1;
      if (cycles !== win.cycles) {
        win.cycles = cycles;
        win.input.value = String(cycles);
      }
      win.manual = clock.mode === 'manual';
      for (const button of win.modes) {
        button.disabled = !editable;
        button.setAttribute('aria-pressed', String(button.dataset.mode === (clock.mode ?? 'auto')));
      }
      win.editable = editable;
      win.running = remainingCycles > 0;
      win.blocked = blocked;
      updateControls(win);
      if (wasHidden) place(win, win.x, win.y);
    }
  }
  window.addEventListener('pointermove', event => {
    if (dragging?.pointerId === event.pointerId) {
      place(dragging.win, event.clientX - dragging.dx, event.clientY - dragging.dy);
    }
  });
  function endDrag(event) {
    if (dragging?.pointerId === event.pointerId) {
      const finished = dragging;
      dragging = null;
      if (finished.win.x !== finished.startX || finished.win.y !== finished.startY) {
        onWindowStateChange?.();
      }
    }
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', () => {
    if (!dragging) return;
    const finished = dragging;
    dragging = null;
    if (finished.win.x !== finished.startX || finished.win.y !== finished.startY) {
      onWindowStateChange?.();
    }
  });
  window.addEventListener('resize', () => {
    for (const win of windows.values()) place(win, win.x, win.y);
  });
  function exportState() {
    const result = [];
    for (const [id, win] of windows) {
      result.push({ type: 'clock', id, x: win.x, y: win.y, z: win.z ?? 0 });
    }
    return result;
  }
  function restoreState(entries, state) {
    if (!Array.isArray(entries) || !entries.length) return;
    const sorted = entries.slice().sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (!entry || (entry.type && entry.type !== 'clock') || !entry.id) continue;
      if (state?.components?.[entry.id]?.type !== 'CLOCK') continue;
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) continue;
      open(entry.id, { x: entry.x, y: entry.y, exact: true });
    }
  }
  return { open, closeAll, sync, refreshLocale, exportState, restoreState };
}
