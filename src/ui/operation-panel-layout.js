// 操作面板是定义的展示 metadata；这里只处理绑定、名称与网格，不进行逻辑求值。
import { getDefinition } from '../core/definition-source.js';
import { t } from './i18n.js';

export const OPERATION_PANEL_DEFAULT_COLUMNS = 2;
export const OPERATION_PANEL_TYPES = new Set([
  'TOGGLE', 'GAMEPAD8', 'KEYBOARD8', 'TOGGLE4', 'BUTTON', 'LAMP', 'LAMP4', '7SEG_DISPLAY', 'HEX_DISPLAY', 'BUZZER'
]);
const TYPE_LABELS = {
  GAMEPAD8: '游戏手柄', KEYBOARD8: '键盘',
  TOGGLE: '开关',
  TOGGLE4: '四路开关',
  BUTTON: '按钮',
  LAMP: '指示灯',
  LAMP4: '四路指示灯',
  '7SEG_DISPLAY': '七段数码管',
  HEX_DISPLAY: '十六进制数码管',
  BUZZER: '蜂鸣器'
};

function validColumns(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validRotation(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 3;
}

export function operationPanelComponentLabel(definition, componentId, definitions) {
  const components = definition?.circuit?.components || {};
  const component = components[componentId];
  if (!component) return '';
  if (component.type === 'CUSTOM') {
    return getDefinition(definitions, component.definitionId)?.name || t('子元件');
  }
  const peers = Object.values(components).filter(item => item.type === component.type);
  const typeLabel = TYPE_LABELS[component.type] ? t(TYPE_LABELS[component.type]) : component.type;
  return `${typeLabel} ${peers.findIndex(item => item.id === componentId) + 1}`;
}

function usableComponents(definition, definitions, visiting) {
  return Object.values(definition?.circuit?.components || {}).filter(component => {
    if (OPERATION_PANEL_TYPES.has(component.type)) return true;
    if (component.type !== 'CUSTOM') return false;
    const child = getDefinition(definitions, component.definitionId);
    return child && resolveItems(child, definitions, visiting).length > 0;
  });
}

function resolveItems(definition, definitions, visiting) {
  const panel = definition?.operationPanel;
  if (!panel || !validColumns(panel.columns) || !Array.isArray(panel.items) || visiting.has(definition)) return [];
  const next = new Set(visiting);
  next.add(definition);
  const components = new Map(usableComponents(definition, definitions, next).map(component => [component.id, component]));
  const used = new Set();
  const occupied = new Set();
  return panel.items.flatMap(item => {
    const component = item && components.get(item.componentId);
    if (!component || used.has(item.componentId) || !Number.isSafeInteger(item.row) || item.row < 0 ||
        !Number.isSafeInteger(item.column) || item.column < 0 || item.column >= panel.columns) return [];
    const key = `${item.row}:${item.column}`;
    if (occupied.has(key)) return [];
    used.add(item.componentId);
    occupied.add(key);
    return [{ ...item, rotation: validRotation(item.rotation) ? item.rotation : 0, component, label: operationPanelComponentLabel(definition, item.componentId, definitions) }];
  });
}

export function operationPanelItems(definition, definitions) {
  return resolveItems(definition, definitions, new Set());
}

// 保留仍有效的位置；新增项目、缩列后越界项目依次填入最靠前的空位。
export function synchronizeOperationPanel(panel, circuit, definitions, columns = panel?.columns) {
  const definition = { circuit };
  const available = usableComponents(definition, definitions, new Set());
  if (!available.length) return undefined;
  const width = validColumns(columns) ? columns : OPERATION_PANEL_DEFAULT_COLUMNS;
  const ids = new Set(available.map(component => component.id));
  const placed = new Set();
  const occupied = new Set();
  const relocatedRotations = new Map();
  const items = [];
  for (const item of panel?.items || []) {
    if (!item || !ids.has(item.componentId) || placed.has(item.componentId) ||
        (item.rotation !== undefined && !validRotation(item.rotation)) ||
        !Number.isSafeInteger(item.row) || item.row < 0 ||
        !Number.isSafeInteger(item.column) || item.column < 0) continue;
    if (item.column >= width) {
      // 缩列仅重排位置；原布局中的合法朝向仍属于该元件。
      if (validColumns(panel?.columns) && item.column < panel.columns &&
          item.rotation && !relocatedRotations.has(item.componentId)) {
        relocatedRotations.set(item.componentId, item.rotation);
      }
      continue;
    }
    const key = `${item.row}:${item.column}`;
    if (occupied.has(key)) continue;
    items.push({
      componentId: item.componentId, row: item.row, column: item.column,
      ...(validRotation(item.rotation) && item.rotation !== 0 ? { rotation: item.rotation } : {})
    });
    placed.add(item.componentId);
    occupied.add(key);
  }
  let slot = 0;
  for (const component of available) {
    if (placed.has(component.id)) continue;
    while (occupied.has(`${Math.floor(slot / width)}:${slot % width}`)) slot += 1;
    const row = Math.floor(slot / width), column = slot % width;
    const rotation = relocatedRotations.get(component.id);
    items.push({ componentId: component.id, row, column, ...(rotation ? { rotation } : {}) });
    occupied.add(`${row}:${column}`);
    slot += 1;
  }
  return { columns: width, items, ...(panel?.rowLabels ? {rowLabels: {...panel.rowLabels}} : {}) };
}

export function moveOperationPanelItem(panel, componentId, row, column) {
  if (!panel || !validColumns(panel.columns) || !Number.isSafeInteger(row) || row < 0 ||
      !Number.isSafeInteger(column) || column < 0 || column >= panel.columns) return panel;
  const source = panel.items.find(item => item.componentId === componentId);
  if (!source || (source.row === row && source.column === column)) return panel;
  const target = panel.items.find(item => item.row === row && item.column === column);
  return {
    ...panel,
    columns: panel.columns,
    items: panel.items.map(item => item === source ? { ...item, row, column }
      : item === target ? { ...item, row: source.row, column: source.column } : { ...item })
  };
}

export function rotateOperationPanelItem(panel, componentId, delta = 1) {
  if (!panel || !Array.isArray(panel.items) || !Number.isSafeInteger(delta)) return panel;
  const source = panel.items.find(item => item && item.componentId === componentId);
  if (!source) return panel;
  const current = validRotation(source.rotation) ? source.rotation : 0;
  const rotation = (((current + delta) % 4) + 4) % 4;
  return {
    ...panel,
    items: panel.items.map(item => {
      if (item !== source) return item;
      if (rotation === 0) {
        const { rotation: _ignored, ...rest } = item;
        return rest;
      }
      return { ...item, rotation };
    })
  };
}

export function operationPanelRows(panel, items = panel?.items || []) {
  return Math.max(0, ...items.map(item => item.row + 1), ...Object.entries(panel?.rowLabels || {}).filter(([,text]) => text).map(([row]) => Number(row) + 1));
}
