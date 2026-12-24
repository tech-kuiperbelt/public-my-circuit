import { isDisplayType } from '../core/display.js';
// Browser UI preference only; never part of the circuit, Definition Schema, or Session.
import { customItemKey, itemKey } from './component-inventory.js';
import { t } from './i18n.js';

export const DOUBLE_CLICK_ACTION_STORAGE_KEY = 'my-circuit.doubleClickActions.v1';

const COMMON_ACTION_OPTIONS = Object.freeze([
  Object.freeze({ id: 'edit-label', label: '编辑 label' }),
  Object.freeze({ id: 'copy', label: '复制' }),
  Object.freeze({ id: 'rotate-left', label: '左旋 90°' }),
  Object.freeze({ id: 'rotate-right', label: '右旋 90°' }),
  Object.freeze({ id: 'delete', label: '删除' }),
  Object.freeze({ id: 'none', label: '无' })
]);

const KNOWN_ACTIONS = new Set([
  'operation-panel',
  'instance-circuit',
  'details',
  'clock-mode',
  'clock-period',
  'edit-rom',
  'view-display',
  'configure-tone',
  'configure-buzzer',
  'edit-label',
  'copy',
  'rotate-left',
  'rotate-right',
  'delete',
  'none'
]);

export function supportsDoubleClickAction(type) {
  return typeof type === 'string' && type.length > 0 &&
    type !== 'WIRE' && type !== 'WIRE4' && type !== 'FRAME';
}

export function defaultDoubleClickAction(type) {
  if (type === 'CUSTOM') return 'details';
  if (type === 'CLOCK') return 'clock-period';
  if (isDisplayType(type)) return 'view-display';
  if (type === 'ROM') return 'edit-rom';
  if (type === 'TONE_GENERATOR') return 'configure-tone';
  if (type === 'BUZZER') return 'configure-buzzer';
  return 'none';
}

export function doubleClickActionOptions(type, options) {
  if (!supportsDoubleClickAction(type)) return [];
  const opts = options || {};
  const list = [];
  if (type === 'CUSTOM') {
    if (opts.hasOperationPanel) {
      list.push({ id: 'operation-panel', label: t('操作面板') });
    }
    list.push({ id: 'instance-circuit', label: t('内部电路') });
    list.push({ id: 'details', label: t('详细') });
  } else if (type === 'CLOCK') {
    list.push({ id: 'clock-mode', label: t('自动/手动') });
    list.push({ id: 'clock-period', label: t('设置周期…') });
  } else if (isDisplayType(type)) {
    list.push({ id: 'view-display', label: t('查看显示器…') });
  } else if (type === 'ROM') {
    list.push({ id: 'edit-rom', label: t('编辑 ROM…') });
  } else if (type === 'TONE_GENERATOR') {
    list.push({ id: 'configure-tone', label: t('声音设置…') });
  } else if (type === 'BUZZER') {
    list.push({ id: 'configure-buzzer', label: t('蜂鸣器设置…') });
  }
  for (const item of COMMON_ACTION_OPTIONS) {
    list.push({ id: item.id, label: t(item.label) });
  }
  return list;
}

export function doubleClickActionLabel(type, actionId, options) {
  const match = doubleClickActionOptions(type, options).find(item => item.id === actionId);
  return match ? match.label : t('无');
}

export function resolveDoubleClickAction(actions, type, definitionId, options) {
  if (!supportsDoubleClickAction(type)) return 'none';
  const fallback = defaultDoubleClickAction(type);
  if (type === 'CUSTOM' && !definitionId) return fallback;
  const key = itemKey(type, definitionId);
  const stored = actions && typeof actions === 'object' ? actions[key] : undefined;
  if (typeof stored !== 'string') return fallback;
  const valid = doubleClickActionOptions(type, options).some(item => item.id === stored);
  return valid ? stored : fallback;
}

function normalizeActionsMap(raw) {
  const result = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || !key) continue;
    if (key === 'system:CLOCK' && (value === 'clock-manual' || value === 'clock-auto')) {
      result[key] = 'clock-mode';
      continue;
    }
    if (typeof value !== 'string' || !KNOWN_ACTIONS.has(value)) continue;
    result[key] = value;
  }
  return result;
}

export function createDoubleClickActionStore(storage) {
  let target = storage;
  if (target === undefined) {
    try {
      target = typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      target = null;
    }
  }

  function load() {
    if (!target || typeof target.getItem !== 'function') return {};
    try {
      const raw = target.getItem(DOUBLE_CLICK_ACTION_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1) return {};
      return normalizeActionsMap(parsed.actions);
    } catch {
      return {};
    }
  }

  function save(actions) {
    if (!target || typeof target.setItem !== 'function') return false;
    try {
      target.setItem(DOUBLE_CLICK_ACTION_STORAGE_KEY, JSON.stringify({
        version: 1,
        actions: normalizeActionsMap(actions)
      }));
      return true;
    } catch {
      return false;
    }
  }

  function get(type, definitionId, options) {
    return resolveDoubleClickAction(load(), type, definitionId, options);
  }

  function set(type, definitionId, actionId) {
    if (!supportsDoubleClickAction(type)) return false;
    if (type === 'CUSTOM' && !definitionId) return false;
    if (typeof actionId !== 'string' || !KNOWN_ACTIONS.has(actionId)) return false;
    const key = itemKey(type, definitionId);
    const actions = load();
    if (actionId === defaultDoubleClickAction(type)) {
      if (!Object.hasOwn(actions, key)) return true;
      delete actions[key];
    } else {
      actions[key] = actionId;
    }
    return save(actions);
  }

  function removeDefinition(definitionId) {
    if (typeof definitionId !== 'string' || !definitionId) return false;
    const key = customItemKey(definitionId);
    const actions = load();
    if (!Object.hasOwn(actions, key)) return false;
    delete actions[key];
    return save(actions);
  }

  function clearCustom() {
    const actions = load();
    let changed = false;
    for (const key of Object.keys(actions)) {
      if (key.startsWith('custom:')) {
        delete actions[key];
        changed = true;
      }
    }
    return changed ? save(actions) : false;
  }

  return { load, get, set, removeDefinition, clearCustom };
}
