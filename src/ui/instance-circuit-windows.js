import { currentTheme } from './theme.js';
import { inspectCursor } from './cursor.js';
import { componentBounds, pointInBounds } from '../core/geometry.js';
import { hitObjectLabel } from './object-labels.js';
import { getOscillationHighlight, hasVisibleOscillationHighlight } from './oscillation-highlight.js';
import { screenToWorld, MIN_SCALE, MAX_SCALE } from './view.js';
import { resolveCircuitScene, fitCircuitView, drawCircuitScene } from './instance-circuit-scene.js';
import { t } from './i18n.js';

const STYLE = `
.instance-circuit-window {
  width:560px;height:380px;min-width:min(260px,calc(100vw - 16px));min-height:min(160px,calc(100dvh - 16px));
  box-sizing:border-box;resize:both;
}
.instance-circuit-window header { flex:none;gap:8px }
.instance-circuit-window canvas { flex:1;width:100%;min-height:0;height:0;touch-action:none;cursor:grab }
.instance-circuit-window canvas:active { cursor:grabbing }
.inspect-mode .instance-circuit-window canvas { cursor:${inspectCursor} }
.instance-circuit-fit { background:var(--ui-control, #1d2935);border:1px solid var(--ui-edge, #586674);color:inherit;border-radius:4px;padding:3px 8px;cursor:pointer }
.instance-circuit-error { pointer-events:none;position:absolute;top:50%;align-self:center;color:var(--ui-accent-text, #f7be80);padding:8px }
`;

function childAt(win, screen) {
  const { state, definitions } = win.scene;
  const label = hitObjectLabel(win.ctx, state, win.view, screen, definitions);
  if (label) return label.target.kind === 'component' ? state.components[label.target.id] : null;
  const point = screenToWorld(screen, win.view);
  return Object.values(state.components).reverse().find(component =>
    pointInBounds(point, componentBounds(component, definitions), true));
}

function belongsToWorkspace(workspace, draft) {
  if (!workspace) return true;
  for (let current = draft; current; current = current.parent) {
    if (current === workspace) return true;
  }
  return false;
}

function position(win, x, y) {
  const el = win.element;
  el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, x)) + 'px';
  el.style.top = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, y)) + 'px';
}

export function createInstanceCircuitWindows({ app, layer, bringToFront, menu, ensureSimulationLoop, onWindowStateChange }) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  const windows = new Set();
  const signalLevel = () => app.getEffectiveSignalDisplayLevel?.() ?? app.signalDisplayLevel;
  let reducedMotion = false;
  let fallbackOrder = 0;

  function focusWindow(win) {
    const z = bringToFront?.(win.element);
    win.z = Number.isFinite(z) ? z : ++fallbackOrder;
  }

  function notifyIfMain(win) {
    if (!win.workspace) onWindowStateChange?.();
  }

  function close(win) {
    if (!windows.has(win)) return;
    menu.close();
    win.observer.disconnect();
    win.element.remove();
    windows.delete(win);
    notifyIfMain(win);
  }

  function closeAll() {
    for (const win of [...windows]) close(win);
  }

  function paint(win, timestamp) {
    const { canvas, ctx, scene } = win;
    win.pulse = false;
    if (!scene.ok) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      win.error.textContent = scene.reason;
      return;
    }
    if (win.error.textContent) win.error.textContent = '';
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    }
    if (!win.view || win.width !== width || win.height !== height) {
      const fit = fitCircuitView(scene, ctx, width, height);
      win.minScale = Math.min(MIN_SCALE, fit.scale);
      if (win.autoFit || !win.view) win.view = fit;
      else if (win.width !== undefined && win.height !== undefined) {
        win.view.pan.x += (width - win.width) / 2;
        win.view.pan.y += (height - win.height) / 2;
      }
      win.width = width;
      win.height = height;
    }
    drawCircuitScene(scene, ctx, width, height, win.view, {
      signalDisplayLevel: signalLevel(), showNetColors: app.showNetColors,
      oscillationTimeMs: timestamp, reducedMotion
    });
    if (!reducedMotion && scene.evaluation.status === 'oscillating') {
      const highlight = getOscillationHighlight(scene.state, scene.evaluation, scene.definitions);
      win.pulse = hasVisibleOscillationHighlight(scene.state, win.view, width, height, highlight, scene.definitions);
    }
  }

  function refresh(win) {
    if (!windows.has(win) || win.element.hidden) return;
    paint(win, performance.now());
    if (win.pulse) ensureSimulationLoop();
  }

  function render(timestamp, reduce) {
    const motionChanged = reducedMotion !== reduce;
    reducedMotion = reduce;
    for (const win of windows) {
      if (!belongsToWorkspace(win.workspace, app.draft)) {
        close(win);
        continue;
      }
      if (win.workspace !== app.draft) {
        if (!win.element.hidden) {
          menu.close();
          win.element.hidden = true;
          win.drag = null;
          win.pulse = false;
          win.source = null;
        }
        continue;
      }
      const previous = win.source;
      const state = app.getState(), evaluation = app.evaluation, definitions = app.getDefinitions();
      const changed = !previous || state !== previous.state || evaluation !== previous.evaluation ||
        definitions !== previous.definitions;
      if (changed) {
        win.scene = resolveCircuitScene(app, win.path);
        if (win.scene.invalidPath) { close(win); continue; }
        win.source = { state, evaluation, definitions };
        const text = t('内部电路 · {title}', { title: win.scene.title || win.path.join(' / ') });
        if (win.title.textContent !== text) {
          win.title.textContent = win.title.title = text;
          win.element.setAttribute('aria-label', text);
        }
      }
      if (win.element.hidden) {
        win.element.hidden = false;
        position(win, win.element.offsetLeft, win.element.offsetTop);
      }
      const currentLevel = signalLevel();
      const theme = currentTheme();
      if (!changed && !win.pulse && !motionChanged &&
          win.theme === theme && win.level === currentLevel && win.colors === app.showNetColors) continue;
      win.theme = theme;
      win.level = currentLevel;
      win.colors = app.showNetColors;
      paint(win, timestamp);
    }
  }

  function bindView(win, header) {
    const { canvas, element } = win;
    function local(event) {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }
    canvas.addEventListener('contextmenu', event => {
      event.preventDefault();
      event.stopPropagation();
      menu.close();
      if (!win.scene.ok || !win.view) return;
      const child = childAt(win, local(event));
      if (child?.type !== 'CUSTOM') return;
      menu.openAt(event.clientX, event.clientY, [{
        label: t('内部电路'),
        onSelect() {
          if (windows.has(win) && win.workspace === app.draft) open(win.path.concat(child.id));
        }
      }]);
    });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!win.view || !win.scene.ok || !event.deltaY) return;
      const screen = local(event);
      const point = screenToWorld(screen, win.view);
      const scale = Math.max(win.minScale, Math.min(MAX_SCALE, win.view.scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
      win.autoFit = false;
      win.view = { scale, pan: { x: screen.x - point.x * scale, y: screen.y - point.y * scale } };
      refresh(win);
      notifyIfMain(win);
    }, { passive: false });
    element.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') menu.close();
    });
    element.addEventListener('pointerdown', event => {
      event.stopPropagation();
      focusWindow(win);
      notifyIfMain(win);
      if (event.target.closest('button')) return;
      element.focus({ preventScroll: true });
      if (event.target === canvas && event.button === 0 && app.getMode?.() === 'inspect' && win.scene.ok && win.view) {
        const child = childAt(win, local(event));
        if (child?.type === 'CUSTOM') {
          event.preventDefault();
          open(win.path.concat(child.id));
          return;
        }
      }
      const pan = event.target === canvas && win.scene.ok && Boolean(win.view);
      if (win.drag || event.button !== 0 || (!pan && !header.contains(event.target))) return;
      event.preventDefault();
      win.drag = {
        pointerId: event.pointerId, pan,
        x: event.clientX - (pan ? win.view.pan.x : element.offsetLeft),
        y: event.clientY - (pan ? win.view.pan.y : element.offsetTop),
        startX: pan ? win.view.pan.x : element.offsetLeft,
        startY: pan ? win.view.pan.y : element.offsetTop
      };
      if (event.isTrusted) element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', event => {
      const drag = win.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (drag.pan) {
        win.autoFit = false;
        win.view.pan = { x, y };
        refresh(win);
      } else position(win, x, y);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, event => {
        if (win.drag?.pointerId === event.pointerId) {
          const finished = win.drag;
          win.drag = null;
          const curX = finished.pan ? win.view?.pan?.x : element.offsetLeft;
          const curY = finished.pan ? win.view?.pan?.y : element.offsetTop;
          if (curX !== finished.startX || curY !== finished.startY) {
            notifyIfMain(win);
          }
        }
      });
    }
  }

  function applyWindowLocale(win) {
    win.fitButton.textContent = t('适应窗口');
    win.closeButton.setAttribute('aria-label', t('关闭内部电路'));
    win.canvas.setAttribute('aria-label', t('只读内部电路'));
    win.canvas.title = t('拖动平移，滚轮缩放，右键封装查看内部电路');
  }

  function refreshLocale() {
    for (const win of windows) {
      applyWindowLocale(win);
      win.source = null;
    }
    render(performance.now(), reducedMotion);
  }

  function open(path, placement) {
    if (!Array.isArray(path) || !path.length) return false;
    const key = JSON.stringify(path);
    for (const win of windows) {
      if (win.workspace === app.draft && win.key === key) {
        focusWindow(win);
        notifyIfMain(win);
        return true;
      }
    }
    const element = document.createElement('section');
    element.className = 'operation-window instance-circuit-window';
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    element.tabIndex = -1;
    element.innerHTML = `
      <header class="operation-window-header">
        <span class="operation-window-title"></span>
        <button type="button" class="instance-circuit-fit"></button>
        <button type="button" class="operation-window-close">×</button>
      </header>
      <canvas></canvas>
      <span class="instance-circuit-error" role="status"></span>`;
    if (Number.isFinite(placement?.width) && placement.width > 0) {
      const maxWidth = Math.max(260, window.innerWidth - 16);
      element.style.width = Math.max(260, Math.min(maxWidth, placement.width)) + 'px';
    }
    if (Number.isFinite(placement?.height) && placement.height > 0) {
      const maxHeight = Math.max(160, window.innerHeight - 16);
      element.style.height = Math.max(160, Math.min(maxHeight, placement.height)) + 'px';
    }
    const canvas = element.querySelector('canvas');
    const fitButton = element.querySelector('.instance-circuit-fit');
    const closeButton = element.querySelector('.operation-window-close');
    const win = {
      element, canvas, ctx: canvas.getContext('2d'), title: element.querySelector('.operation-window-title'),
      fitButton, closeButton,
      error: element.querySelector('.instance-circuit-error'), workspace: app.draft,
      key, path: path.slice(), autoFit: true, z: 0
    };
    if (placement?.autoFit === false &&
        Number.isFinite(placement.view?.scale) && placement.view.scale > 0 &&
        Number.isFinite(placement.view?.pan?.x) && Number.isFinite(placement.view?.pan?.y)) {
      win.autoFit = false;
      win.view = {
        scale: Math.min(MAX_SCALE, Math.max(0.05, placement.view.scale)),
        pan: { x: placement.view.pan.x, y: placement.view.pan.y }
      };
    }
    applyWindowLocale(win);
    closeButton.addEventListener('click', () => close(win));
    fitButton.addEventListener('click', () => {
      win.autoFit = true;
      win.view = null;
      refresh(win);
      notifyIfMain(win);
    });
    bindView(win, element.querySelector('header'));
    win.observer = new ResizeObserver(() => {
      if (!element.hidden && windows.has(win)) {
        const w = element.offsetWidth;
        const h = element.offsetHeight;
        const resized = win.lastOffsetWidth !== undefined &&
          (w !== win.lastOffsetWidth || h !== win.lastOffsetHeight);
        win.lastOffsetWidth = w;
        win.lastOffsetHeight = h;
        position(win, element.offsetLeft, element.offsetTop);
        refresh(win);
        if (resized) notifyIfMain(win);
      }
    });
    const offset = windows.size % 8 * 30;
    windows.add(win);
    layer.appendChild(element);
    if (placement?.exact === true && Number.isFinite(placement.x) && Number.isFinite(placement.y)) {
      position(win, placement.x, placement.y);
    } else {
      position(win, window.innerWidth - element.offsetWidth - 24 - offset, 90 + offset);
    }
    win.lastOffsetWidth = element.offsetWidth;
    win.lastOffsetHeight = element.offsetHeight;
    focusWindow(win);
    win.observer.observe(canvas);
    render(performance.now(), reducedMotion);
    if (!windows.has(win)) return false;
    if (win.pulse) ensureSimulationLoop();
    notifyIfMain(win);
    return true;
  }

  function exportState() {
    const result = [];
    for (const win of windows) {
      if (win.workspace) continue;
      const entry = {
        type: 'instance-circuit',
        path: win.path.slice(),
        x: win.element.offsetLeft,
        y: win.element.offsetTop,
        width: win.element.offsetWidth,
        height: win.element.offsetHeight,
        z: win.z ?? 0,
        autoFit: Boolean(win.autoFit)
      };
      if (!win.autoFit && win.view) {
        entry.view = {
          scale: win.view.scale,
          pan: { x: win.view.pan.x, y: win.view.pan.y }
        };
      }
      result.push(entry);
    }
    return result;
  }

  function restoreState(entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    const sorted = entries.slice().sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (!entry || (entry.type && entry.type !== 'instance-circuit')) continue;
      if (!Array.isArray(entry.path) || !entry.path.length) continue;
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) continue;
      open(entry.path, {
        x: entry.x,
        y: entry.y,
        width: entry.width,
        height: entry.height,
        autoFit: entry.autoFit,
        view: entry.view,
        exact: true
      });
    }
  }

  window.addEventListener('blur', () => {
    for (const win of windows) {
      if (!win.drag) continue;
      const finished = win.drag;
      win.drag = null;
      const curX = finished.pan ? win.view?.pan?.x : win.element.offsetLeft;
      const curY = finished.pan ? win.view?.pan?.y : win.element.offsetTop;
      if (curX !== finished.startX || curY !== finished.startY) {
        notifyIfMain(win);
      }
    }
  });
  window.addEventListener('resize', () => {
    for (const win of windows) {
      if (win.element.hidden) continue;
      position(win, win.element.offsetLeft, win.element.offsetTop);
      refresh(win);
    }
  });
  return { open, closeAll, render, refreshLocale, needsPulse: () => [...windows].some(win => win.pulse), exportState, restoreState };
}
