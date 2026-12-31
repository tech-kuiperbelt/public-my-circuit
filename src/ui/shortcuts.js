import { COMPONENT_TYPES, TOOL_SLOTS } from './toolbar.js';
import { systemItemKey } from './component-inventory.js';
import { t } from './i18n.js';

const descriptions = {
  NEW: '清空当前工作现场并新建',
  COPY: '复制选中对象或拾取对象',
  DELETE: '删除选中对象或进入删除模式',
  CUT: '点击导线将其剪断',
  SIM_PAUSE: '暂停或继续自动时钟',
  SIM_RESET: '重置仿真时间与时钟输出',
  FLOATING_SIGNALS: '切换管脚状态显示档位',
  NET_COLORS: '显示或隐藏网络颜色',
  GIF_RECORD: '开始或结束 GIF 录像',
  EXPORT: '将工作现场导出到文件',
  IMPORT: '从文件导入工作现场',
  UNDO: '撤销上一步操作',
  REDO: '重做已撤销的操作',
  INSPECT: '查看自定义元件内部电路',
  PERF_METRICS: '开启或关闭性能指标统计面板',
  SEARCH: '按 Label 或 ID 居中并选中当前图纸上的对象',
  SETTINGS: '打开设置窗口'
};
export const shortcutSlots = TOOL_SLOTS.map(slot => ({ ...slot, description: descriptions[slot.type] }));
export function getShortcutSlots() {
  return TOOL_SLOTS.map(slot => ({
    ...slot,
    label: t(slot.label),
    description: t(descriptions[slot.type])
  }));
}
export const defaults = Object.freeze({
  ...Object.fromEntries(TOOL_SLOTS.map(slot => [slot.type, ''])),
  COPY: 'Ctrl/Cmd+C',
  UNDO: 'Ctrl/Cmd+Z',
  REDO: 'Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y'
});

export function readKey(event) {
  if (event.isComposing || event.getModifierState?.('AltGraph')) return '';
  const key = /^Key[A-Z]$|^Digit[0-9]$/.test(event.code) ? event.code.slice(-1) : event.key?.toUpperCase();
  if (!/^[A-Z0-9]$/.test(key)) return '';
  return [event.ctrlKey || event.metaKey ? 'Ctrl/Cmd' : '', event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}

export function lookupShortcut(event, bindings = defaults) {
  const key = readKey(event);
  if (!key) return;
  return Object.keys(bindings).find(type => bindings[type].split(' / ').includes(key));
}

const storageKey = 'my-circuit.toolbar-shortcuts.v1';
const singleKey = /^(Ctrl\/Cmd\+)?(Alt\+)?(Shift\+)?[A-Z0-9]$/;
const systemKeys = new Set(COMPONENT_TYPES.map(systemItemKey));

export function loadShortcuts(storage) {
  try {
    const values = JSON.parse(storage?.getItem(storageKey) || '{}');
    const bindings = { ...defaults };
    const seen = new Set();
    for (const type of Object.keys(defaults)) {
      const value = values[type] ?? defaults[type];
      if (typeof value !== 'string') return defaults;
      if (value && value !== defaults[type] && !singleKey.test(value)) return defaults;
      for (const key of value.split(' / ').filter(Boolean)) {
        if (seen.has(key)) return defaults;
        seen.add(key);
      }
      bindings[type] = value;
    }
    // 工具优先，单条元件配置损坏或冲突时保留其余配置。
    for (const [id, value] of Object.entries(values)) {
      if (!systemKeys.has(id) && !/^custom:.+$/.test(id)) continue;
      if (typeof value !== 'string' || !singleKey.test(value) || seen.has(value)) continue;
      bindings[id] = value;
      seen.add(value);
    }
    return bindings;
  } catch {
    return defaults;
  }
}

// 只在正式库就绪后调用，避免把工作台暂时隐藏的元件误判为已删除。
export function pruneComponentShortcuts(bindings, definitions) {
  let result = bindings;
  for (const id of Object.keys(bindings)) {
    if (!id.startsWith('custom:') || Object.hasOwn(definitions, id.slice('custom:'.length))) continue;
    if (result === bindings) result = { ...bindings };
    delete result[id];
  }
  return result;
}

export function saveShortcuts(storage, bindings) {
  storage.setItem(storageKey, JSON.stringify(bindings));
}
