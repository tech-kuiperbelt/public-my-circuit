// 有界内存编辑历史；调用方负责快照校验与工作区恢复。
function clone(value) {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function createEditHistory(limit = 10, options = {}) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError('history limit must be a positive integer');
  }
  const copy = options.clone || clone;
  if (typeof copy !== 'function') throw new TypeError('history clone must be a function');
  const undo = [];
  const redo = [];

  function append(stack, snapshot) {
    stack.push(snapshot);
    if (stack.length > limit) stack.shift();
  }

  return {
    record(snapshot) {
      const saved = copy(snapshot);
      append(undo, saved);
      redo.length = 0;
    },
    move(direction, current, restore) {
      if (direction !== 'undo' && direction !== 'redo') return false;
      const source = direction === 'undo' ? undo : redo;
      const destination = direction === 'undo' ? redo : undo;
      if (!source.length) return false;
      try {
        // 在恢复前完成两份深拷贝，避免恢复成功后才发现当前快照不可复制。
        const target = copy(source[source.length - 1]);
        const savedCurrent = copy(current);
        const result = restore(target);
        if (result === false || (result && result.ok === false)) return false;
        source.pop();
        append(destination, savedCurrent);
        return true;
      } catch {
        return false;
      }
    },
    canUndo() { return undo.length > 0; },
    canRedo() { return redo.length > 0; },
    clear() {
      undo.length = 0;
      redo.length = 0;
    }
  };
}

const DRAFT_FIELDS = Object.freeze([
  'state', 'evaluation', 'name', 'icon', 'iconBadge', 'rows', 'cols',
  'ports', 'inputs', 'nextPortNumber', 'portPlacementCursors', 'operationPanel'
]);

export function captureDraftHistory(draft) {
  const snapshot = {};
  for (const field of DRAFT_FIELDS) snapshot[field] = draft[field];
  return clone(snapshot);
}

export function restoreDraftHistory(draft, snapshot) {
  const restored = captureDraftHistory(snapshot);
  for (const field of DRAFT_FIELDS) draft[field] = restored[field];
}
