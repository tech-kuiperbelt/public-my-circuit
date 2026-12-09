import { resolveControlScene } from '../core/instance-control.js';
import { operationPanelItems, operationPanelRows } from './operation-panel-layout.js';
import { getDefinition } from '../core/definition-source.js';

const STYLE = `
.operation-windows{position:fixed;inset:0;pointer-events:none;z-index:65}
.operation-window{position:absolute;pointer-events:auto;display:flex;flex-direction:column;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);border:1px solid #586674;border-radius:8px;background:#19232d;color:#e1eaf1;box-shadow:0 8px 30px #0008;overflow:hidden;font:14px sans-serif}
.operation-window[hidden]{display:none}
.operation-window-header{display:flex;align-items:center;gap:12px;padding:9px 12px;background:#293746;cursor:move;touch-action:none;user-select:none}
.operation-window-title{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.operation-window-close{border:0;background:transparent;color:inherit;cursor:pointer;font:20px sans-serif}
.operation-window-grid{display:grid;grid-auto-rows:90px;gap:8px;padding:12px;overflow:auto}
.operation-window-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-width:0;background:#222f3b;border-radius:5px;padding:6px;box-sizing:border-box}
.operation-window-label{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.operation-window-bits{display:flex;gap:5px}
.operation-window-control{border:1px solid #647587;background:#314254;color:#e1eaf1;border-radius:5px;min-width:30px;min-height:30px;cursor:pointer;touch-action:none}
.operation-window-control[aria-pressed=true]{background:#765e21;border-color:#ffe066;color:#fff2af}
.operation-window-control:disabled{cursor:default;opacity:.5}
.operation-window-lamp{display:inline-flex;align-items:center;justify-content:center;width:27px;height:27px;border-radius:50%;border:1px solid #647587;background:#18212a;color:#a6b4c0}
.operation-window-lamp.on{background:#ffe066;color:#332b13;box-shadow:0 0 8px #ffe06655}
.operation-window-status{padding:0 12px 9px;color:#f7be80;font-size:12px}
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

export function createOperationPanelWindows({ app, canEdit = () => true, onInput, getAnchor }) {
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
    return resolveControlScene(app.getState(), app.evaluation, path, app.getDefinitions());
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
  function releaseAll() {
    releaseButton();
    dragging = null;
  }
  function bringToFront(win) {
    win.element.style.zIndex = String(++order);
  }
  function close(win) {
    if (activeButton?.win === win) releaseButton();
    if (dragging?.win === win) dragging = null;
    win.element.remove();
    windows.delete(win);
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
  function controlButton(win, item, action, text) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'operation-window-control';
    button.textContent = text;
    button.addEventListener('click', () => input(win, item.componentId, action));
    return button;
  }
  function build(win, resolved, items) {
    win.grid.textContent = '';
    win.controls = [];
    const columns = resolved.definition.operationPanel.columns;
    win.grid.style.gridTemplateColumns = `120px repeat(${columns}, 140px)`;
    win.rowLabels = [];
    const rows = operationPanelRows(resolved.definition.operationPanel, items);
    for (let row = 0; row < rows; row++) {
      const label = document.createElement('span');
      label.className = 'operation-window-row-label';
      Object.assign(label.style, {gridRow: String(row + 1), gridColumn: '1', textAlign: 'right', alignSelf: 'center', overflowWrap: 'anywhere', minWidth: '0'});
      win.grid.appendChild(label);
      win.rowLabels.push(label);
    }
    for (const item of items) {
      const component = item.component;
      const cell = document.createElement('div');
      cell.className = 'operation-window-cell';
      cell.dataset.componentId = item.componentId;
      cell.style.gridRow = String(item.row + 1);
      cell.style.gridColumn = String(item.column + 2);
      const label = document.createElement('span');
      label.className = 'operation-window-label';
      label.textContent = item.label;
      label.title = item.label;

      const controls = document.createElement('div');
      controls.className = 'operation-window-bits';
      const nodes = [];
      if (component.type === 'CUSTOM') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'operation-window-control';
        button.textContent = '打开面板';
        button.addEventListener('click', () => open([...win.path, item.componentId]));
        controls.appendChild(button);
      } else if (component.type === 'BUTTON') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'operation-window-control';
        button.textContent = '按住';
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
        button.addEventListener('blur', () => { if (activeButton?.win === win && activeButton.componentId === item.componentId) releaseButton(); });
        nodes.push(button);
        controls.appendChild(button);
      } else {
        const count = component.type.endsWith('4') ? 4 : 1;
        for (let bitIndex = 0; bitIndex < count; bitIndex++) {
          const isToggle = component.type.startsWith('TOGGLE');
          const node = isToggle
            ? controlButton(win, item, count === 4 ? { type: 'toggle-bit', bitIndex } : { type: 'toggle' }, '0')
            : document.createElement('span');
          if (!isToggle) { node.className = 'operation-window-lamp'; node.setAttribute('role', 'img'); }
          node.title = count === 4 ? `${item.label} · bit${bitIndex}` : item.label;
          nodes.push(node);
          controls.appendChild(node);
        }
      }
      win.controls.push({ item, label, nodes });
      cell.appendChild(controls);
      win.grid.appendChild(cell);
    }
  }
  function render() {
    for (const win of windows) {
      const visible = win.workspace === app.draft;
      win.element.hidden = !visible;
      if (!visible) continue;
      const resolved = scene(win.path);
      const items = resolved.ok ? operationPanelItems(resolved.definition, app.getDefinitions()) : [];
      if (!items.length) { close(win); continue; }
      win.title.textContent = controlWindowTitle(app.getState(), win.path, app.getDefinitions());
      win.element.setAttribute('aria-label', win.title.textContent + ' 操作面板');
      const signature = JSON.stringify([operationPanelRows(resolved.definition.operationPanel, items), resolved.definition.operationPanel.columns, items.map(item => [item.componentId, item.row, item.column, item.component.type])]);
      if (win.signature !== signature) {
        if (activeButton?.win === win) releaseButton();
        win.signature = signature;
        build(win, resolved, items);
      }
      win.rowLabels?.forEach((node, row) => { node.textContent = resolved.definition.operationPanel.rowLabels?.[row] || ''; });
      const evaluation = resolved.evaluation;
      win.status.textContent = evaluation?.status === 'stable' ? '' : evaluation?.status === 'oscillating' ? '电路振荡，显示当前运行现场' : evaluation?.status === 'budget' ? '计算预算已用尽' : '暂无可用运行状态';
      win.status.hidden = !win.status.textContent;
      win.controls.forEach(({ item, label, nodes }, index) => {
        const current = items[index];
        label.textContent = current.label;
        label.title = current.label;
        const component = current.component;
        const source = resolved.controlState?.sources?.[item.componentId];
        const bits = source === undefined ? component.type === 'TOGGLE4' ? component.bits : component.on : source;
        nodes.forEach((node, bitIndex) => {
          const isInput = component.type === 'BUTTON' || component.type.startsWith('TOGGLE');
          const high = isInput ? Array.isArray(bits) ? bits[bitIndex] : bits
            : evaluation?.pinValue?.[`${item.componentId}:in${component.type === 'LAMP4' ? bitIndex : ''}`] === 1;
          if (isInput) {
            node.disabled = !canEdit();
            node.setAttribute('aria-pressed', String(Boolean(high)));
            node.setAttribute('aria-label', `${current.label}${nodes.length === 4 ? ' bit' + bitIndex : ''}`);
            node.textContent = component.type === 'BUTTON' ? high ? '按下' : '按住' : high ? '1' : '0';
          } else {
            const pinKey = `${item.componentId}:in${component.type === 'LAMP4' ? bitIndex : ''}`;
            const known = Object.prototype.hasOwnProperty.call(evaluation?.pinValue || {}, pinKey);
            node.classList.toggle('on', Boolean(high));
            node.textContent = known ? high ? '1' : '0' : '—';
            node.setAttribute('aria-label', `${current.label}${nodes.length === 4 ? ' bit' + bitIndex : ''}: ${known ? high ? '1' : '0' : '未知'}`);
          }
        });
      });
      clamp(win);
    }
  }
  function open(path) {
    if (!canOpen(path)) return false;
    const key = JSON.stringify(path);
    const existing = [...windows].find(win => win.workspace === app.draft && win.key === key);
    if (existing) { bringToFront(existing); return true; }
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
    closeButton.setAttribute('aria-label', '关闭操作面板');
    const grid = document.createElement('div');
    grid.className = 'operation-window-grid';
    const status = document.createElement('div');
    status.className = 'operation-window-status';
    status.setAttribute('role', 'status');
    const offset = windows.size % 8 * 24;
    const win = { element, header, title, grid, status, path: path.slice(), key, workspace: app.draft, x: 80 + offset, y: 100 + offset };
    closeButton.addEventListener('click', () => close(win));
    element.addEventListener('pointerdown', event => { event.stopPropagation(); bringToFront(win); });
    element.addEventListener('keydown', event => event.stopPropagation());
    header.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target === closeButton) return;
      event.preventDefault();
      dragging = { win, dx: event.clientX - win.x, dy: event.clientY - win.y, pointerId: event.pointerId };
      header.setPointerCapture?.(event.pointerId);
    });
    header.append(title, closeButton);
    element.append(header, grid, status);
    layer.appendChild(element);
    windows.add(win);
    bringToFront(win);
    render();
    const anchor = getAnchor?.(path);
    if (anchor && [anchor.left, anchor.right, anchor.top].every(Number.isFinite)) {
      const width = element.offsetWidth || 200;
      win.x = anchor.right + 12;
      if (win.x + width > window.innerWidth - 8) win.x = anchor.left - width - 12;
      win.y = anchor.top;
      clamp(win);
    }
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
    if (dragging?.pointerId === event.pointerId) dragging = null;
  }
  function onBlur() { releaseAll(); }
  function onResize() { for (const win of windows) clamp(win); }
  window.addEventListener('pointermove', pointerMove);
  window.addEventListener('pointerup', pointerEnd);
  window.addEventListener('pointercancel', pointerEnd);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onResize);
  return {
    canOpen, open, render, releaseAll,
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
