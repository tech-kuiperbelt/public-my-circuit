import { canEditDraftMetadata } from './encapsulation-model.js';
import { operationPanelItems, synchronizeOperationPanel, moveOperationPanelItem, operationPanelRows } from './operation-panel-layout.js';

const CELL_WIDTH = 144, CELL_HEIGHT = 80, GAP = 8, LABEL_WIDTH = 120;
const KIND_HINT = { TOGGLE: '开关', TOGGLE4: '四路开关 · 0 1 2 3', BUTTON: '按钮', LAMP: '指示灯', LAMP4: '四路指示灯 · 0 1 2 3', CUSTOM: '打开子面板 ↗' };

export function createOperationPanelEditor({ app, onChange }) {
  const element = document.createElement('section');
  element.className = 'operation-panel-editor';
  const toolbar = document.createElement('label');
  toolbar.textContent = '网格列数 ';
  const columns = document.createElement('input');
  columns.type = 'number';
  columns.min = '1';
  columns.step = '1';
  columns.setAttribute('aria-label', '操作面板网格列数');
  columns.style.width = '5em';
  toolbar.append(columns);
  const hint = document.createElement('p');
  hint.className = 'encap-hint';
  const viewport = document.createElement('div');
  viewport.style.overflow = 'auto';
  const grid = document.createElement('div');
  grid.className = 'operation-panel-layout-grid';
  Object.assign(grid.style, { display: 'grid', gap: `${GAP}px`, gridAutoRows: `${CELL_HEIGHT}px`, position: 'relative' });
  viewport.append(grid);
  element.append(toolbar, hint, viewport);
  let draft = null, definitions = null, dragged = null;

  function change(edit) {
    if (!draft || app.draft !== draft || !canEditDraftMetadata(draft)) return;
    const run = () => {
      const next = edit(draft.operationPanel);
      if (JSON.stringify(next) === JSON.stringify(draft.operationPanel)) return false;
      draft.operationPanel = next;
      return true;
    };
    const changed = app.editDraftHistory(run);
    if (changed) {
      render(draft, definitions);
      onChange?.();
    }
  }

  columns.addEventListener('change', () => {
    const value = Number(columns.value);
    if (!Number.isSafeInteger(value) || value < 1) {
      render(draft, definitions);
      return;
    }
    change(panel => synchronizeOperationPanel(panel, draft.state, definitions, value));
  });
  grid.addEventListener('dragover', event => {
    if (dragged && canEditDraftMetadata(draft)) event.preventDefault();
  });
  grid.addEventListener('drop', event => {
    if (!dragged || !canEditDraftMetadata(draft)) return;
    event.preventDefault();
    const bounds = grid.getBoundingClientRect();
    const column = Math.floor((event.clientX - bounds.left - LABEL_WIDTH - GAP) / (CELL_WIDTH + GAP));
    const row = Math.floor((event.clientY - bounds.top) / (CELL_HEIGHT + GAP));
    const componentId = dragged;
    dragged = null;
    change(panel => moveOperationPanelItem(panel, componentId, row, column));
  });

  function render(value, source) {
    draft = value;
    definitions = source;
    dragged = null;
    element.hidden = !draft;
    grid.replaceChildren();
    if (!draft) return;
    const locked = !canEditDraftMetadata(draft);
    const panel = draft.operationPanel;
    const items = operationPanelItems({ circuit: draft.state, operationPanel: panel }, definitions);
    columns.value = String(panel?.columns || 2);
    columns.disabled = locked || !items.length;
    hint.textContent = !items.length ? '添加开关、按钮、指示灯或有操作面板的子元件后，可在这里调整布局。'
      : locked ? '操作面板布局仅供查看。' : '拖动控件调整位置，拖到已有控件上可交换；左侧填写整行 label，独立于图纸。';
    grid.hidden = !items.length;
    if (!items.length) return;
    const rows = operationPanelRows(panel, items) + (locked ? 0 : 1);
    Object.assign(grid.style, {
      gridTemplateColumns: `${LABEL_WIDTH}px repeat(${panel.columns}, ${CELL_WIDTH}px)`,
      width: `${LABEL_WIDTH + GAP + panel.columns * (CELL_WIDTH + GAP) - GAP}px`,
      height: `${rows * (CELL_HEIGHT + GAP) - GAP}px`,
      backgroundImage: 'linear-gradient(to right, #6b82942b 1px, transparent 1px), linear-gradient(to bottom, #6b82942b 1px, transparent 1px)',
      backgroundSize: `${CELL_WIDTH + GAP}px ${CELL_HEIGHT + GAP}px`
    });
    for (let row = 0; row < rows; row++) {
      const label = document.createElement('input');
      label.type = 'text';
      label.className = 'operation-panel-row-label-input';
      label.setAttribute('aria-label', `第 ${row + 1} 行 label`);
      label.value = panel.rowLabels?.[row] || '';
      label.disabled = locked;
      Object.assign(label.style, {gridRow: String(row + 1), gridColumn: '1', textAlign: 'right', minWidth: '0', width: '100%', boxSizing: 'border-box', alignSelf: 'center'});
      label.addEventListener('change', () => {
        const text = Array.from(label.value.replace(/[\r\n\u2028\u2029]/gu, '')).slice(0,64).join('');
        change(current => ({...current, rowLabels: {...current.rowLabels, [row]: text}}));
      });
      grid.append(label);
    }
    for (const item of items) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'operation-panel-layout-item';
      cell.dataset.componentId = item.componentId;
      cell.draggable = !locked;
      cell.disabled = locked;
      cell.setAttribute('aria-label', `${item.label}，第 ${item.row + 1} 行第 ${item.column + 1} 列`);
      Object.assign(cell.style, { gridRow: String(item.row + 1), gridColumn: String(item.column + 2), whiteSpace: 'normal', overflowWrap: 'anywhere', cursor: locked ? 'default' : 'grab' });
      const name = document.createElement('div');
      name.textContent = '';
      const kind = document.createElement('small');
      kind.textContent = KIND_HINT[item.component.type];
      cell.append(name, kind);
      cell.addEventListener('dragstart', event => {
        if (locked) return event.preventDefault();
        dragged = item.componentId;
        event.dataTransfer?.setData('text/plain', item.componentId);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      cell.addEventListener('dragend', () => { dragged = null; });
      // 方向键也可移动，并沿用拖放的交换和撤销行为。
      cell.addEventListener('keydown', event => {
        const offsets = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
        if (locked || !offsets[event.key]) return;
        event.preventDefault();
        const [dy, dx] = offsets[event.key];
        change(current => moveOperationPanelItem(current, item.componentId, item.row + dy, item.column + dx));
        grid.querySelector(`[data-component-id="${CSS.escape(item.componentId)}"]`)?.focus();
      });
      grid.append(cell);
    }
  }

  return { element, render, destroy() { element.remove(); draft = null; } };
}
