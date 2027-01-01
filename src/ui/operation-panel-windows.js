import { currentTheme } from './theme.js';
import { t } from './i18n.js';
import { resolveControlScene } from '../core/instance-control.js';
import { operationPanelItems, operationPanelRows, operationPanelColumns, parseOperationPanelCellKey } from './operation-panel-layout.js';
import { getDefinition } from '../core/definition-source.js';
import {
  SEVEN_SEG_ALL_PIN_IDS,
  isLedDisplayType,
  readDisplayState
} from './seven-segment-layout.js';
import {
  OPERATION_PANEL_LABEL_WIDTH,
  OPERATION_PANEL_LABEL_FONT,
  OPERATION_PANEL_LABEL_COLOR,
  OPERATION_PANEL_SLOT,
  drawOperationPanelSymbol,
  operationPanelControlPoints,
  operationPanelSymbolSignature,
  operationPanelVisualComponent
} from './operation-panel-render.js';

const SLOT = OPERATION_PANEL_SLOT;
const LABEL_WIDTH = OPERATION_PANEL_LABEL_WIDTH;

const STYLE = `
.operation-windows{position:fixed;inset:0;pointer-events:none;z-index:65}
.operation-window{position:absolute;pointer-events:auto;display:flex;flex-direction:column;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);border:1px solid var(--ui-edge, #586674);border-radius:8px;background:var(--ui-panel, #19232d);color:var(--ui-text, #e1eaf1);box-shadow:0 8px 30px var(--ui-shadow, #0008);overflow:hidden;font:14px sans-serif}
.operation-window[hidden]{display:none}
.operation-window-header{display:flex;align-items:center;gap:12px;padding:9px 12px;background:var(--ui-control, #293746);cursor:move;touch-action:none;user-select:none}
.operation-window-title{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.operation-window-close{border:0;background:transparent;color:inherit;cursor:pointer;font:20px sans-serif}
.operation-window-grid{display:grid;grid-auto-rows:${SLOT}px;gap:0;padding:0;overflow:auto;max-width:100%;position:relative}
.operation-window-cell{position:relative;min-width:0;overflow:hidden}
.operation-window-symbol{position:absolute;left:0;top:0;pointer-events:none}
.operation-window-hit{position:absolute;inset:0;border:0;padding:0;background:transparent;color:transparent;font:0/0 sans-serif;cursor:pointer;touch-action:none}
.operation-window-hit:focus-visible,.operation-window-bit:focus-visible{outline:2px solid var(--ui-accent-text, #ffd166);outline-offset:-2px}
.operation-window-bit{position:absolute;border:0;padding:0;background:transparent;color:transparent;font:0/0 sans-serif;cursor:pointer;touch-action:none;border-radius:2px;transform:translate(-50%,-50%)}
.operation-window-hit:disabled,.operation-window-bit:disabled{cursor:default;opacity:.5}
.operation-window-row-label{overflow-wrap:anywhere;min-width:0;padding-right:8px;text-align:right;align-self:center;color:${OPERATION_PANEL_LABEL_COLOR};font:${OPERATION_PANEL_LABEL_FONT}}
.operation-window-cell-label{overflow-wrap:anywhere;min-width:0;padding:0 8px;text-align:right;align-self:center;color:${OPERATION_PANEL_LABEL_COLOR};font:${OPERATION_PANEL_LABEL_FONT}}
.operation-window-status{padding:0 12px 9px;color:var(--ui-accent-text, #f7be80);font-size:12px}
`;

export function controlWindowTitle(state, path, definitions) {
  const names = [];
  let current = state;
  for (const id of path) {
    const component = current?.components?.[id];
    const definition = component && getDefinition(definitions, component.definitionId);
    if (!component || !definition) return '';
    names.push(component.label?.text || definition.name || id);
    current = definition.circuit;
  }
  return names.join(' / ');
}

export function createOperationPanelWindows({ app, canEdit = () => true, onInput, getAnchor, onWindowStateChange }) {
  const layer = document.createElement('div');
  layer.className = 'operation-windows';
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  document.body.appendChild(layer);
  const windows = new Set();
  let order = 0;
  let activeButton = null;
  let dragging = null;

  function scene(path) {
    return resolveControlScene(
      app.getState(),
      app.evaluation,
      path,
      app.getDefinitions(),
      typeof app.readLayerEvaluation === 'function'
        ? { readLayer: targetPath => app.readLayerEvaluation(targetPath) }
        : undefined
    );
  }
  function canOpen(path) {
    if (!Array.isArray(path) || !path.length) return false;
    const resolved = scene(path);
    return Boolean(resolved.ok && operationPanelItems(resolved.definition, app.getDefinitions()).length);
  }
  function releaseButton() {
    const active = activeButton;
    activeButton = null;
    if (active && active.workspace === app.draft) {
      onInput(active.path, active.componentId, { type: 'set-button', pressed: false });
    }
  }
  function notifyIfMain(win) {
    if (!win.workspace) onWindowStateChange?.();
  }
  function releaseAll() {
    releaseButton();
    if (dragging) {
      const finished = dragging;
      dragging = null;
      if (finished.win.x !== finished.startX || finished.win.y !== finished.startY) {
        notifyIfMain(finished.win);
      }
    }
  }
  function bringToFront(element) {
    const z = ++order;
    element.style.zIndex = String(z);
    return z;
  }
  function close(win) {
    if (!windows.has(win)) return;
    if (activeButton?.win === win) releaseButton();
    if (dragging?.win === win) dragging = null;
    win.element.remove();
    windows.delete(win);
    app.closePanelDevice?.(win.path);
    notifyIfMain(win);
  }
  function closeAll() {
    for (const win of [...windows]) close(win);
  }
  function clamp(win) {
    const width = win.element.offsetWidth || 200;
    const height = win.element.offsetHeight || 150;
    win.x = Math.max(8, Math.min(win.x, Math.max(8, window.innerWidth - width - 8)));
    win.y = Math.max(8, Math.min(win.y, Math.max(8, window.innerHeight - height - 8)));
    win.element.style.left = win.x + 'px';
    win.element.style.top = win.y + 'px';
  }
  function input(win, componentId, action) {
    if (win.workspace !== app.draft || !canEdit()) return;
    onInput(win.path, componentId, action);
  }
  function bitButton(win, item, point) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'operation-window-bit';
    Object.assign(button.style, {
      left: point.x + 'px',
      top: point.y + 'px',
      width: Math.max(16, point.width) + 'px',
      height: Math.max(16, point.height) + 'px'
    });
    button.addEventListener('click', () => input(win, item.componentId, { type: 'toggle-bit', bitIndex: point.index }));
    return button;
  }
  function build(win, resolved, items) {
    win.grid.textContent = '';
    win.controls = [];
    const columns = Math.max(1, operationPanelColumns(resolved.definition.operationPanel, items));
    const rows = operationPanelRows(resolved.definition.operationPanel, items);
    Object.assign(win.grid.style, {
      gridTemplateColumns: `${LABEL_WIDTH}px repeat(${columns}, ${SLOT}px)`,
      width: `${LABEL_WIDTH + columns * SLOT}px`,
      height: `${rows * SLOT}px`,
      backgroundColor: 'var(--ui-panel, #19232d)'
    });
    win.rowLabels = [];
    for (let row = 0; row < rows; row++) {
      const label = document.createElement('span');
      label.className = 'operation-window-row-label';
      Object.assign(label.style, { gridRow: String(row + 1), gridColumn: '1' });
      win.grid.appendChild(label);
      win.rowLabels.push(label);
    }
    const occupied = new Set(items.map(item => `${item.row}:${item.column}`));
    win.cellLabels = new Map();
    for (const [key, text] of Object.entries(resolved.definition.operationPanel.cellLabels || {})) {
      if (!text || occupied.has(key)) continue;
      const pos = parseOperationPanelCellKey(key);
      if (!pos || pos.row >= rows || pos.column >= columns) continue;
      const label = document.createElement('span');
      label.className = 'operation-window-cell-label';
      label.dataset.row = String(pos.row);
      label.dataset.column = String(pos.column);
      Object.assign(label.style, { gridRow: String(pos.row + 1), gridColumn: String(pos.column + 2) });
      win.grid.appendChild(label);
      win.cellLabels.set(key, label);
    }
    const definitions = app.getDefinitions();
    for (const item of items) {
      const component = item.component;
      const cell = document.createElement('div');
      cell.className = 'operation-window-cell';
      cell.dataset.componentId = item.componentId;
      Object.assign(cell.style, {
        gridRow: String(item.row + 1),
        gridColumn: String(item.column + 2)
      });
      if (component.type === 'LAMP' || component.type === 'LAMP4' || isLedDisplayType(component.type)) {
        cell.setAttribute('role', 'img');
      }
      const canvas = document.createElement('canvas');
      canvas.className = 'operation-window-symbol';
      canvas.setAttribute('aria-hidden', 'true');
      cell.appendChild(canvas);
      const nodes = [];
      if (component.type === 'CUSTOM') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'operation-window-hit';
        button.addEventListener('click', () => open([...win.path, item.componentId]));
        nodes.push(button);
        cell.appendChild(button);
      } else if (component.type === 'BUTTON' || component.type === 'TOGGLE') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'operation-window-hit';
        if (component.type === 'BUTTON') {
          button.addEventListener('pointerdown', event => {
            if (event.button !== 0 || !canEdit()) return;
            event.preventDefault();
            releaseButton();
            activeButton = { win, path: win.path, componentId: item.componentId, workspace: win.workspace, pointerId: event.pointerId };
            input(win, item.componentId, { type: 'set-button', pressed: true });
          });
          button.addEventListener('keydown', event => {
            if ((event.key !== ' ' && event.key !== 'Enter') || event.repeat || !canEdit()) return;
            event.preventDefault();
            releaseButton();
            activeButton = { win, path: win.path, componentId: item.componentId, workspace: win.workspace, keyboard: true };
            input(win, item.componentId, { type: 'set-button', pressed: true });
          });
          button.addEventListener('keyup', event => {
            if ((event.key === ' ' || event.key === 'Enter') && activeButton?.keyboard) releaseButton();
          });
          button.addEventListener('blur', () => {
            if (activeButton?.win === win && activeButton.componentId === item.componentId) releaseButton();
          });
        } else {
          button.addEventListener('click', () => input(win, item.componentId, { type: 'toggle' }));
        }
        nodes.push(button);
        cell.appendChild(button);
      } else if (['GAMEPAD8','KEYBOARD8'].includes(component.type)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'operation-window-hit';
        button.setAttribute('aria-label', t('打开 {label}', { label: item.label }));
        button.addEventListener('click', () => app.openDevice([...win.path, item.componentId]));
        cell.appendChild(button);
      } else if (component.type === 'TOGGLE4') {
        for (const point of operationPanelControlPoints(component, item.rotation, { x: 0, y: 0, width: SLOT, height: SLOT }, definitions)) {
          const button = bitButton(win, item, point);
          nodes.push(button);
          cell.appendChild(button);
        }
      }
      win.controls.push({ item, cell, canvas, nodes, symbolSignature: '' });
      win.grid.appendChild(cell);
    }
  }
  function updateCellLabel(cell, component, label, evaluation) {
    if (component.type === 'LAMP') {
      const high = Boolean(evaluation?.lampOn?.[component.id]);
      cell.setAttribute('aria-label', `${label}: ${high ? '1' : '0'}`);
    } else if (component.type === 'LAMP4') {
      const bits = [0, 1, 2, 3].map(index => {
        const value = evaluation?.pinValue?.[`${component.id}:in${index}`];
        return value === 1 ? '1' : value === 0 ? '0' : t('未知');
      });
      cell.setAttribute('aria-label', `${label}: ${bits.join(' ')}`);
    } else if (component.type === 'HEX_DISPLAY') {
      const { hex } = readDisplayState(component, evaluation);
      cell.setAttribute('aria-label', `${label}: ${hex}`);
    } else if (component.type === '7SEG_DISPLAY') {
      const { segments } = readDisplayState(component, evaluation);
      const lit = SEVEN_SEG_ALL_PIN_IDS.filter(id => segments[id] === 1).map(id => id.toUpperCase());
      cell.setAttribute('aria-label', `${label}: ${lit.length ? lit.join(' ') : t('熄灭')}`);
    }
  }
  function render() {
    if (!windows.size) return;
    const state = app.getState();
    const evaluation = app.evaluation;
    const draft = app.draft;
    const definitions = app.getDefinitions();
    const editable = Boolean(canEdit());
    for (const win of windows) {
      const visible = win.workspace === draft;
      const becameVisible = visible && win.lastVisible !== true;
      if (win.element.hidden !== !visible) {
        win.element.hidden = !visible;
      }
      if (!visible) {
        win.lastVisible = false;
        continue;
      }
      win.lastVisible = true;
      const resolved = scene(win.path);
      const items = resolved.ok ? operationPanelItems(resolved.definition, definitions) : [];
      if (!items.length) { close(win); continue; }
      const titleText = controlWindowTitle(state, win.path, definitions);
      if (win.title.textContent !== titleText) {
        win.title.textContent = titleText;
      }
      const ariaLabel = t('{title} 操作面板', { title: titleText });
      if (win.ariaLabel !== ariaLabel) {
        win.ariaLabel = ariaLabel;
        win.element.setAttribute('aria-label', ariaLabel);
      }
      const occupied = new Set(items.map(item => `${item.row}:${item.column}`));
      const cellLabelKeys = Object.entries(resolved.definition.operationPanel.cellLabels || {})
        .filter(([key, text]) => text && !occupied.has(key))
        .map(([key]) => key)
        .sort();
      const signature = JSON.stringify([
        operationPanelRows(resolved.definition.operationPanel, items),
        Math.max(1, operationPanelColumns(resolved.definition.operationPanel, items)),
        cellLabelKeys,
        items.map(item => {
          const definition = item.component.type === 'CUSTOM' ? getDefinition(definitions, item.component.definitionId) : null;
          return [item.componentId, item.row, item.column, item.component.type, item.rotation, item.label,
            definition ? [definition.name, definition.icon, definition.iconBadge] : null];
        })
      ]);
      let needsClamp = becameVisible;
      if (win.signature !== signature) {
        if (activeButton?.win === win) releaseButton();
        win.signature = signature;
        build(win, resolved, items);
        needsClamp = true;
      }
      win.rowLabels?.forEach((node, row) => {
        const labelText = resolved.definition.operationPanel.rowLabels?.[row] || '';
        if (node.textContent !== labelText) node.textContent = labelText;
      });
      win.cellLabels?.forEach((node, key) => {
        const labelText = resolved.definition.operationPanel.cellLabels?.[key] || '';
        if (node.textContent !== labelText) node.textContent = labelText;
      });
      const resolvedEvaluation = resolved.evaluation;
      const statusText = resolvedEvaluation?.status === 'stable' ? '' : resolvedEvaluation?.status === 'oscillating' ? t('电路振荡，显示当前运行现场') : resolvedEvaluation?.status === 'budget' ? t('计算预算已用尽') : t('暂无可用运行状态');
      const statusHidden = !statusText;
      if (win.status.textContent !== statusText) win.status.textContent = statusText;
      if (win.status.hidden !== statusHidden) {
        win.status.hidden = statusHidden;
        needsClamp = true;
      }
      win.controls.forEach((control, index) => {
        const current = items[index];
        const component = current.component;
        const source = resolved.controlState?.sources?.[current.componentId];
        const visual = operationPanelVisualComponent(component, current.rotation, source);
        const symbolSignature = currentTheme() + ':' + operationPanelSymbolSignature(visual, resolvedEvaluation, definitions);
        if (control.symbolSignature !== symbolSignature) {
          drawOperationPanelSymbol(control.canvas, SLOT, SLOT, visual, resolvedEvaluation, definitions);
          control.symbolSignature = symbolSignature;
        }
        const bits = source === undefined ? component.type === 'TOGGLE4' ? component.bits : component.on : source;
        control.nodes.forEach((node, bitIndex) => {
          if (component.type === 'CUSTOM') {
            node.setAttribute('aria-label', t('打开 {label}', { label: current.label }));
            return;
          }
          const isInput = component.type === 'BUTTON' || component.type.startsWith('TOGGLE');
          if (!isInput) return;
          const high = Array.isArray(bits) ? bits[bitIndex] : bits;
          node.disabled = !editable;
          node.setAttribute('aria-pressed', String(Boolean(high)));
          node.setAttribute('aria-label', `${current.label}${control.nodes.length === 4 ? ' bit' + bitIndex : ''}`);
        });
        updateCellLabel(control.cell, component, current.label, resolvedEvaluation);
      });
      if (needsClamp) clamp(win);
    }
  }
  function open(path, placement) {
    if (!canOpen(path)) return false;
    const key = JSON.stringify(path);
    const existing = [...windows].find(win => win.workspace === app.draft && win.key === key);
    if (existing) {
      existing.z = bringToFront(existing.element);
      notifyIfMain(existing);
      return true;
    }
    const element = document.createElement('section');
    element.className = 'operation-window operation-panel-window';
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    const header = document.createElement('div');
    header.className = 'operation-window-header';
    const title = document.createElement('span');
    title.className = 'operation-window-title';
    const closeButton = document.createElement('button');
    closeButton.className = 'operation-window-close';
    closeButton.type = 'button';
    closeButton.textContent = '×';
    closeButton.setAttribute('aria-label', t('关闭操作面板'));
    const grid = document.createElement('div');
    grid.className = 'operation-window-grid';
    const status = document.createElement('div');
    status.className = 'operation-window-status';
    status.setAttribute('role', 'status');
    const offset = windows.size % 8 * 24;
    const win = { element, header, title, closeButton, grid, status, path: path.slice(), key, workspace: app.draft, x: 80 + offset, y: 100 + offset, z: 0 };
    closeButton.addEventListener('click', () => close(win));
    element.addEventListener('pointerdown', event => {
      event.stopPropagation();
      win.z = bringToFront(element);
      notifyIfMain(win);
    });
    element.addEventListener('keydown', event => event.stopPropagation());
    header.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target === closeButton) return;
      event.preventDefault();
      dragging = { win, dx: event.clientX - win.x, dy: event.clientY - win.y, startX: win.x, startY: win.y, pointerId: event.pointerId };
      header.setPointerCapture?.(event.pointerId);
    });
    header.append(title, closeButton);
    element.append(header, grid, status);
    layer.appendChild(element);
    windows.add(win);
    win.z = bringToFront(element);
    render();
    if (!windows.has(win)) return false;
    if (placement?.exact === true && Number.isFinite(placement.x) && Number.isFinite(placement.y)) {
      win.x = placement.x;
      win.y = placement.y;
      clamp(win);
    } else {
      const anchor = getAnchor?.(path);
      if (anchor && [anchor.left, anchor.right, anchor.top].every(Number.isFinite)) {
        const width = element.offsetWidth || 200;
        win.x = anchor.right + 12;
        if (win.x + width > window.innerWidth - 8) win.x = anchor.left - width - 12;
        win.y = anchor.top;
        clamp(win);
      }
    }
    notifyIfMain(win);
    return true;
  }
  function pointerMove(event) {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    dragging.win.x = event.clientX - dragging.dx;
    dragging.win.y = event.clientY - dragging.dy;
    clamp(dragging.win);
  }
  function pointerEnd(event) {
    if (activeButton && activeButton.pointerId === event.pointerId) releaseButton();
    if (dragging?.pointerId === event.pointerId) {
      const finished = dragging;
      dragging = null;
      if (finished.win.x !== finished.startX || finished.win.y !== finished.startY) {
        notifyIfMain(finished.win);
      }
    }
  }
  function exportState() {
    const result = [];
    for (const win of windows) {
      if (win.workspace) continue;
      result.push({
        type: 'operation-panel',
        path: win.path.slice(),
        x: win.x,
        y: win.y,
        z: win.z ?? 0
      });
    }
    return result;
  }
  function restoreState(entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    const sorted = entries.slice().sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (!entry || (entry.type && entry.type !== 'operation-panel')) continue;
      if (!Array.isArray(entry.path) || !entry.path.length) continue;
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) continue;
      open(entry.path, { x: entry.x, y: entry.y, exact: true });
    }
  }
  function onBlur() { releaseAll(); }
  function onResize() { for (const win of windows) clamp(win); }
  function refreshLocale() {
    for (const win of windows) {
      win.closeButton?.setAttribute('aria-label', t('关闭操作面板'));
      win.signature = '';
      win.ariaLabel = '';
    }
    render();
  }
  window.addEventListener('pointermove', pointerMove);
  window.addEventListener('pointerup', pointerEnd);
  window.addEventListener('pointercancel', pointerEnd);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onResize);
  return {
    devicePaths: () => [...windows].filter(win => win.workspace === app.draft).flatMap(win =>
      win.controls.filter(({item}) => ['GAMEPAD8','KEYBOARD8'].includes(item.component.type))
        .map(({item}) => [...win.path, item.componentId])),
    layer, bringToFront, canOpen, open, closeAll, render, refreshLocale, releaseAll, exportState, restoreState,
    destroy() {
      releaseAll();
      for (const win of [...windows]) close(win);
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerEnd);
      window.removeEventListener('pointercancel', pointerEnd);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      layer.remove(); style.remove();
    }
  };
}
