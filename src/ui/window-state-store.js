// 纯 L3 窗口状态持久化：保存并恢复主图纸非模态浮窗与元件箱的视图状态。
// 不涉及 L1/L2 或 IndexedDB schema，读取异常时静默降级。
export const WINDOW_STATE_STORAGE_KEY = 'my-circuit.window-state';
export const WINDOW_STATE_VERSION = 1;
export const MAX_SAVED_WINDOWS = 64;

const ID_WINDOW_TYPES = new Set(['display', 'rom', 'clock', 'tone', 'buzzer']);
const PATH_WINDOW_TYPES = new Set(['device', 'operation-panel', 'instance-circuit']);
const DISPLAY_MODES = new Set(['hold', 'instant', 'debug']);
const PREVIEW_TABS = new Set(['general', 'layout', 'operation', 'test', 'references']);

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function normalizePath(path) {
  if (!Array.isArray(path) || !path.length) return null;
  const out = [];
  for (const seg of path) {
    if (!isNonEmptyString(seg)) return null;
    out.push(seg);
  }
  return out;
}

function normalizeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizePositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function normalizeNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function normalizeView(view) {
  if (!isObject(view)) return null;
  const scale = normalizePositiveNumber(view.scale);
  if (scale === null || !isObject(view.pan)) return null;
  const px = normalizeNumber(view.pan.x);
  const py = normalizeNumber(view.pan.y);
  if (px === null || py === null) return null;
  return { scale, pan: { x: px, y: py } };
}

function normalizeWindowEntry(entry) {
  if (!isObject(entry) || !isNonEmptyString(entry.type)) return null;
  const type = entry.type;
  const x = normalizeNumber(entry.x);
  const y = normalizeNumber(entry.y);
  if (x === null || y === null) return null;
  const z = normalizeNumber(entry.z) ?? 0;

  if (ID_WINDOW_TYPES.has(type)) {
    if (!isNonEmptyString(entry.id)) return null;
    const base = { type, id: entry.id, x, y, z };
    if (type === 'display') {
      base.large = Boolean(entry.large);
      if (DISPLAY_MODES.has(entry.mode)) base.mode = entry.mode;
    } else if (type === 'rom') {
      base.follow = entry.follow !== false;
      const scrollTop = normalizeNonNegativeNumber(entry.scrollTop);
      if (scrollTop !== null) base.scrollTop = scrollTop;
    }
    return base;
  }

  if (PATH_WINDOW_TYPES.has(type)) {
    const path = normalizePath(entry.path);
    if (!path) return null;
    const base = { type, path, x, y, z };
    if (type === 'instance-circuit') {
      const width = normalizePositiveNumber(entry.width);
      const height = normalizePositiveNumber(entry.height);
      if (width !== null) base.width = width;
      if (height !== null) base.height = height;
      const view = normalizeView(entry.view);
      const autoFit = entry.autoFit !== false || !view;
      base.autoFit = autoFit;
      if (!autoFit && view) base.view = view;
    }
    return base;
  }

  return null;
}

function windowDedupKey(entry) {
  return entry.id !== undefined
    ? entry.type + ':' + entry.id
    : entry.type + ':' + JSON.stringify(entry.path);
}

function normalizeUnsavedDraft(raw) {
  if (!isObject(raw)) return null;
  if (!isObject(raw.state) || !isObject(raw.state.components) || !isObject(raw.state.wires)) return null;
  const rows = Number.isInteger(raw.rows) && raw.rows >= 1 ? raw.rows : 1;
  const cols = Number.isInteger(raw.cols) && raw.cols >= 1 ? raw.cols : 1;
  const ports = Array.isArray(raw.ports) ? raw.ports : [];
  const out = {
    name: typeof raw.name === 'string' ? raw.name : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    icon: isNonEmptyString(raw.icon) ? raw.icon : null,
    iconBadge: isNonEmptyString(raw.iconBadge) ? raw.iconBadge : null,
    rows,
    cols,
    ports,
    state: raw.state
  };
  if (isObject(raw.operationPanel)) out.operationPanel = raw.operationPanel;
  return out;
}

function normalizeWorkbench(raw) {
  if (!isObject(raw) || !Array.isArray(raw.stack) || !raw.stack.length) return null;
  const stack = [];
  for (const frame of raw.stack) {
    if (!isObject(frame)) return null;
    const definitionId = frame.definitionId === null || frame.definitionId === undefined
      ? null
      : (isNonEmptyString(frame.definitionId) ? frame.definitionId : undefined);
    if (definitionId === undefined) return null;
    const item = { definitionId, edit: Boolean(frame.edit) };
    if (isNonEmptyString(frame.instanceId)) item.instanceId = frame.instanceId;
    stack.push(item);
  }
  const out = {
    stack,
    expanded: Boolean(raw.expanded),
    previewTab: raw.previewTab === null ? null : (PREVIEW_TABS.has(raw.previewTab) ? raw.previewTab : null)
  };
  const view = normalizeView(raw.view);
  if (view) out.view = view;
  const unsaved = normalizeUnsavedDraft(raw.unsaved);
  if (unsaved) out.unsaved = unsaved;
  return out;
}

export function normalizeWindowState(raw) {
  if (!isObject(raw) || raw.version !== WINDOW_STATE_VERSION) return null;
  const boxRaw = isObject(raw.componentBox) ? raw.componentBox : {};
  const activePage = Number.isInteger(boxRaw.activePage) && boxRaw.activePage >= 0
    ? boxRaw.activePage
    : 0;
  const componentBox = {
    open: Boolean(boxRaw.open),
    activePage
  };

  const deduped = new Map();
  if (Array.isArray(raw.windows)) {
    for (const item of raw.windows) {
      const normalized = normalizeWindowEntry(item);
      if (!normalized) continue;
      const key = windowDedupKey(normalized);
      if (deduped.has(key)) deduped.delete(key);
      deduped.set(key, normalized);
    }
  }
  const windows = Array.from(deduped.values()).slice(-MAX_SAVED_WINDOWS);
  const result = {
    version: WINDOW_STATE_VERSION,
    componentBox,
    windows
  };
  const workbench = normalizeWorkbench(raw.workbench);
  if (workbench) result.workbench = workbench;
  return result;
}

export function loadWindowState(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const text = storage.getItem(WINDOW_STATE_STORAGE_KEY);
    if (!text) return null;
    return normalizeWindowState(JSON.parse(text));
  } catch {
    return null;
  }
}

export function saveWindowState(storage, state) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  const normalized = normalizeWindowState(state);
  if (!normalized) return false;
  try {
    storage.setItem(WINDOW_STATE_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function clearWindowState(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return false;
  try {
    storage.removeItem(WINDOW_STATE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createWindowStateCoordinator({
  storage,
  capture,
  debounceMs = 150,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {}) {
  let suspended = false;
  let timer = null;
  let lastSerialized = null;
  let dirty = false;

  function cancelTimer() {
    if (timer !== null) {
      clearTimeoutFn(timer);
      timer = null;
    }
  }

  function flush(options = {}) {
    cancelTimer();
    if (suspended || typeof capture !== 'function') return false;
    if (!dirty && !options.force) return true;
    const raw = capture();
    const normalized = normalizeWindowState(raw);
    if (!normalized) return false;
    const serialized = JSON.stringify(normalized);
    if (serialized === lastSerialized) {
      dirty = false;
      return true;
    }
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(WINDOW_STATE_STORAGE_KEY, serialized);
      lastSerialized = serialized;
      dirty = false;
      return true;
    } catch {
      if (normalized.workbench && normalized.workbench.unsaved) {
        const slim = {
          ...normalized,
          workbench: { ...normalized.workbench }
        };
        delete slim.workbench.unsaved;
        try {
          const slimSerialized = JSON.stringify(slim);
          storage.setItem(WINDOW_STATE_STORAGE_KEY, slimSerialized);
          lastSerialized = slimSerialized;
          dirty = false;
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }
  }

  function scheduleSave() {
    if (suspended) return;
    dirty = true;
    cancelTimer();
    if (debounceMs <= 0) {
      flush();
      return;
    }
    timer = setTimeoutFn(() => {
      timer = null;
      flush();
    }, debounceMs);
  }

  function suspend() {
    suspended = true;
    cancelTimer();
  }

  function resume() {
    suspended = false;
  }

  function clear() {
    cancelTimer();
    dirty = false;
    lastSerialized = null;
    return clearWindowState(storage);
  }

  return {
    scheduleSave,
    flush,
    suspend,
    resume,
    clear,
    isSuspended: () => suspended
  };
}
