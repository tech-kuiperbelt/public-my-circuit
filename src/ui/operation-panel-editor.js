import { canEditDraftMetadata } from './encapsulation-model.js';
import { t } from './i18n.js';
import {
  OPERATION_PANEL_MAX_COLUMNS,
  operationPanelItems,
  synchronizeOperationPanel,
  moveOperationPanelItem,
  rotateOperationPanelItem,
  setOperationPanelCellLabel,
  operationPanelRows,
  operationPanelColumns
} from './operation-panel-layout.js';
import {
  OPERATION_PANEL_LABEL_WIDTH,
  OPERATION_PANEL_LABEL_FONT,
  OPERATION_PANEL_LABEL_COLOR,
  OPERATION_PANEL_SLOT,
  applyOperationPanelGrid,
  drawOperationPanelSymbol,
  operationPanelVisualComponent
} from './operation-panel-render.js';

const SLOT = OPERATION_PANEL_SLOT;
const LABEL_WIDTH = OPERATION_PANEL_LABEL_WIDTH;

export function createOperationPanelEditor({ app, onChange }) {
  const element = document.createElement('section');
  element.className = 'operation-panel-editor';
  const toolbar = document.createElement('label');
  const toolbarLabel = document.createElement('span');
  toolbarLabel.textContent = t('网格列数') + ' ';
  const columns = document.createElement('input');
  columns.type = 'number';
  columns.min = '1';
  columns.max = String(OPERATION_PANEL_MAX_COLUMNS);
  columns.step = '1';
  columns.setAttribute('aria-label', t('操作面板网格列数'));
  columns.style.width = '5em';
  toolbar.append(toolbarLabel, columns);
  const hint = document.createElement('p');
  hint.className = 'encap-hint';
  const viewport = document.createElement('div');
  viewport.className = 'operation-panel-viewport';
  Object.assign(viewport.style, {
    overflow: 'auto',
    maxWidth: '100%',
    maxHeight: 'clamp(220px, 34cqh, 460px)'
  });
  const grid = document.createElement('div');
  grid.className = 'operation-panel-layout-grid';
  Object.assign(grid.style, {
    display: 'grid',
    gridAutoRows: `${SLOT}px`,
    position: 'relative',
    width: 'max-content'
  });
  applyOperationPanelGrid(grid);
  viewport.append(grid);
  element.append(toolbar, hint, viewport);
  let draft = null, definitions = null, dragged = null, displayColumns = 0;
  const itemElements = new Map();

  function change(edit) {
    if (!draft || app.draft !== draft || !canEditDraftMetadata(draft)) return false;
    const changed = app.editDraftHistory(() => {
      const next = edit(draft.operationPanel);
      if (JSON.stringify(next) === JSON.stringify(draft.operationPanel)) return false;
      draft.operationPanel = next;
      return true;
    });
    if (changed) {
      onChange();
    }
    return Boolean(changed);
  }

  function focusItem(componentId) {
    const escaped = globalThis.CSS?.escape ? globalThis.CSS.escape(componentId) : componentId;
    grid.querySelector(`[data-component-id="${escaped}"]`)?.focus();
  }

  function rotateItem(componentId, delta) {
    if (change(panel => rotateOperationPanelItem(panel, componentId, delta))) focusItem(componentId);
  }

  function selectedComponentIds(selection) {
    if (!selection) return new Set();
    if (selection.kind === 'component' && selection.id) return new Set([selection.id]);
    if (selection.kind === 'multi' && Array.isArray(selection.components)) return new Set(selection.components);
    return new Set();
  }

  // 图纸选中与操作面板项双向同步；只更新样式，不重建拖放 DOM。
  function syncSelection(selection = app.getSelection?.()) {
    const selected = selectedComponentIds(selection);
    for (const [componentId, cell] of itemElements) {
      const active = selected.has(componentId);
      cell.dataset.selected = active ? 'true' : 'false';
      cell.style.boxShadow = active ? 'inset 0 0 0 2px var(--ui-accent-text, #ffd166)' : 'none';
      cell.style.backgroundColor = active ? 'rgba(255,209,102,0.12)' : 'transparent';
    }
  }

  columns.addEventListener('change', () => {
    const raw = Number(columns.value);
    if (!Number.isSafeInteger(raw) || raw < 1) {
      render(draft, definitions);
      return;
    }
    const value = Math.min(raw, OPERATION_PANEL_MAX_COLUMNS);
    columns.value = String(value);
    change(panel => synchronizeOperationPanel(panel, draft.state, definitions, value));
  });
  function autoScrollViewport(event) {
    const rect = viewport.getBoundingClientRect();
    const margin = 48;
    const step = 20;
    if (event.clientX > rect.right - margin) viewport.scrollLeft += step;
    else if (event.clientX < rect.left + margin) viewport.scrollLeft -= step;
    if (event.clientY > rect.bottom - margin) viewport.scrollTop += step;
    else if (event.clientY < rect.top + margin) viewport.scrollTop -= step;
  }

  viewport.addEventListener('dragover', event => {
    if (!dragged || !canEditDraftMetadata(draft)) return;
    event.preventDefault();
    autoScrollViewport(event);
  });
  grid.addEventListener('drop', event => {
    if (!dragged || !canEditDraftMetadata(draft)) return;
    event.preventDefault();
    const bounds = grid.getBoundingClientRect();
    const column = Math.floor((event.clientX - bounds.left - LABEL_WIDTH) / SLOT);
    const row = Math.floor((event.clientY - bounds.top) / SLOT);
    const componentId = dragged;
    dragged = null;
    if (column < 0 || column >= displayColumns || row < 0) return;
    change(panel => moveOperationPanelItem(panel, componentId, row, column));
  });

  function render(value, source) {
    draft = value;
    definitions = source;
    dragged = null;
    element.hidden = !draft;
    const prevScrollLeft = viewport.scrollLeft;
    const prevScrollTop = viewport.scrollTop;
    grid.replaceChildren();
    itemElements.clear();
    if (!draft) return;
    const locked = !canEditDraftMetadata(draft);
    const panel = draft.operationPanel;
    const items = operationPanelItems({ circuit: draft.state, operationPanel: panel }, definitions);
    toolbarLabel.textContent = t('网格列数') + ' ';
    columns.setAttribute('aria-label', t('操作面板网格列数'));
    columns.value = String(panel?.columns || 2);
    columns.disabled = locked || !items.length;
    hint.textContent = !items.length ? t('添加开关、按钮、指示灯或有操作面板的子元件后，可在这里调整布局。')
      : locked ? t('操作面板布局仅供查看。')
        : t('拖动控件调整位置，拖到已有控件上可交换；右上角 ↻ 或按 R 旋转，Shift+R 反向。');
    grid.hidden = !items.length;
    if (!items.length) return;
    const rows = operationPanelRows(panel, items) + (locked ? 0 : 1);
    displayColumns = Math.max(1, operationPanelColumns(panel, items), Math.min(panel.columns, OPERATION_PANEL_MAX_COLUMNS));
    Object.assign(grid.style, {
      gridTemplateColumns: `${LABEL_WIDTH}px repeat(${displayColumns}, ${SLOT}px)`,
      width: `${LABEL_WIDTH + displayColumns * SLOT}px`,
      height: `${rows * SLOT}px`
    });
    applyOperationPanelGrid(grid);
    const occupied = new Set(items.map(item => `${item.row}:${item.column}`));
    for (let row = 0; row < rows; row++) {
      const label = document.createElement('input');
      label.type = 'text';
      label.className = 'operation-panel-row-label-input';
      label.setAttribute('aria-label', t('第 {row} 行 label', { row: row + 1 }));
      label.value = panel.rowLabels?.[row] || '';
      label.disabled = locked;
      Object.assign(label.style, {
        gridRow: String(row + 1),
        gridColumn: '1',
        textAlign: 'right',
        minWidth: '0',
        width: '100%',
        height: `${SLOT}px`,
        boxSizing: 'border-box',
        background: 'transparent',
        color: OPERATION_PANEL_LABEL_COLOR,
        font: OPERATION_PANEL_LABEL_FONT,
        border: '0',
        padding: '0 8px',
        alignSelf: 'stretch'
      });
      label.addEventListener('change', () => {
        const text = Array.from(label.value.replace(/[\r\n\u2028\u2029]/gu, '')).slice(0, 64).join('');
        change(current => ({ ...current, rowLabels: { ...current.rowLabels, [row]: text } }));
      });
      grid.append(label);
      for (let col = 0; col < displayColumns; col++) {
        const key = `${row}:${col}`;
        if (occupied.has(key)) continue;
        const cellLabel = document.createElement('input');
        cellLabel.type = 'text';
        cellLabel.className = 'operation-panel-cell-label-input';
        cellLabel.dataset.row = String(row);
        cellLabel.dataset.column = String(col);
        cellLabel.setAttribute('aria-label', t('第 {row} 行第 {col} 列 label', { row: row + 1, col: col + 1 }));
        cellLabel.value = panel.cellLabels?.[key] || '';
        cellLabel.disabled = locked;
        Object.assign(cellLabel.style, {
          gridRow: String(row + 1),
          gridColumn: String(col + 2),
          textAlign: 'right',
          minWidth: '0',
          width: '100%',
          height: `${SLOT}px`,
          boxSizing: 'border-box',
          background: 'transparent',
          color: OPERATION_PANEL_LABEL_COLOR,
          font: OPERATION_PANEL_LABEL_FONT,
          border: '0',
          padding: '0 8px',
          alignSelf: 'stretch'
        });
        cellLabel.addEventListener('dragover', event => {
          if (dragged && canEditDraftMetadata(draft)) event.preventDefault();
        });
        cellLabel.addEventListener('drop', event => {
          if (dragged && canEditDraftMetadata(draft)) event.preventDefault();
        });
        cellLabel.addEventListener('keydown', event => {
          if (event.key === 'Enter') cellLabel.blur();
        });
        cellLabel.addEventListener('change', () => {
          change(current => setOperationPanelCellLabel(current, row, col, cellLabel.value));
        });
        grid.append(cellLabel);
      }
    }
    for (const item of items) {
      const cell = document.createElement('div');
      cell.className = 'operation-panel-layout-item';
      cell.dataset.componentId = item.componentId;
      cell.draggable = !locked;
      if (!locked) cell.tabIndex = 0;
      cell.setAttribute('role', 'group');
      cell.setAttribute('aria-label', locked
        ? t('{label}，第 {row} 行第 {col} 列', { label: item.label, row: item.row + 1, col: item.column + 1 })
        : t('{label}，第 {row} 行第 {col} 列，按 R 旋转', { label: item.label, row: item.row + 1, col: item.column + 1 }));
      Object.assign(cell.style, {
        gridRow: String(item.row + 1),
        gridColumn: String(item.column + 2),
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: locked ? 'default' : 'grab',
        outline: 'none'
      });
      const canvas = document.createElement('canvas');
      canvas.className = 'operation-panel-symbol';
      canvas.setAttribute('aria-hidden', 'true');
      Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
      drawOperationPanelSymbol(canvas, SLOT, SLOT,
        operationPanelVisualComponent(item.component, item.rotation), draft.evaluation, definitions);
      cell.append(canvas);
      if (!locked) {
        const rotate = document.createElement('button');
        rotate.type = 'button';
        rotate.className = 'operation-panel-rotate';
        rotate.draggable = false;
        rotate.textContent = '↻';
        rotate.title = t('顺时针旋转 {label}', { label: item.label });
        rotate.setAttribute('aria-label', t('顺时针旋转 {label}', { label: item.label }));
        Object.assign(rotate.style, {
          position: 'absolute', top: '2px', right: '2px', zIndex: '2',
          width: '22px', height: '22px', padding: '0', lineHeight: '20px',
          border: '1px solid #647587', borderRadius: '4px',
          background: 'var(--ui-panel, rgba(25,35,45,0.9))', color: 'var(--ui-text, #e1eaf1)',
          cursor: 'pointer', font: '14px sans-serif'
        });
        rotate.addEventListener('pointerdown', event => event.stopPropagation());
        rotate.addEventListener('dragstart', event => event.preventDefault());
        rotate.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          rotateItem(item.componentId, 1);
        });
        cell.append(rotate);
      }
      cell.addEventListener('focus', () => { cell.style.outline = '2px solid var(--ui-accent-text, #ffd166)'; });
      cell.addEventListener('blur', () => { cell.style.outline = 'none'; });
      cell.addEventListener('click', event => {
        if (event.target.closest?.('.operation-panel-rotate')) return;
        app.setSelection({ kind: 'component', id: item.componentId });
        app.render();
      });
      cell.addEventListener('dragstart', event => {
        if (locked) return event.preventDefault();
        dragged = item.componentId;
        event.dataTransfer?.setData('text/plain', item.componentId);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      cell.addEventListener('dragend', () => { dragged = null; });
      cell.addEventListener('keydown', event => {
        if (locked) return;
        if (event.key.toLowerCase() === 'r') {
          event.preventDefault();
          rotateItem(item.componentId, event.shiftKey ? -1 : 1);
          return;
        }
        const offsets = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
        const offset = offsets[event.key];
        if (!offset) return;
        event.preventDefault();
        const [dy, dx] = offset;
        if (change(panel => moveOperationPanelItem(panel, item.componentId, item.row + dy, item.column + dx))) {
          focusItem(item.componentId);
        }
      });
      grid.append(cell);
      itemElements.set(item.componentId, cell);
    }
    syncSelection();
    viewport.scrollLeft = prevScrollLeft;
    viewport.scrollTop = prevScrollTop;
  }

  return { element, render, syncSelection, destroy() { element.remove(); draft = null; itemElements.clear(); } };
}
