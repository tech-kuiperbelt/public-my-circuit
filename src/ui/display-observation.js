// 以每层实例的 evaluation 身份隔离观察记录。只有已提交的结果进入界面，
// 不可达的失败轮次由 WeakMap 释放。连续求值时继承历史，刷新时写时复制。
const cache = new WeakMap();
const BLACK = '0000000000000000';
const hex = word => word.toString(16).padStart(8, '0').toUpperCase();

function blank(mode = 'hold') {
  return {
    rows: Array(32).fill(BLACK), history: [], count: 0, refreshed: 0, mode
  };
}

function refresh(record, row, hi, lo) {
  const history = record.history;
  history.push(row);
  if (history.length > 32) {
    const expired = history.shift();
    if (!history.includes(expired)) record.rows[expired] = BLACK;
  }
  record.rows[row] = hex(hi) + hex(lo);
  record.refreshed = new Set(history).size;
}

function initial(evaluation, id) {
  const record = blank();
  const pins = evaluation.pinValue;
  const entry = evaluation.displays?.[id];
  if (entry && pins[id + ':oe']) {
    let row = 0;
    for (let i = 0; i < 5; i++) row |= pins[id + ':r' + i] << i;
    refresh(record, row, entry.latchHi, entry.latchLo);
  }
  return record;
}

function records(evaluation) {
  if (!cache.has(evaluation)) cache.set(evaluation, new Map());
  return cache.get(evaluation);
}

export function getDisplayObservation(evaluation, id) {
  const memory = evaluation?.displays?.[id]?.rows;
  if (memory) return { rows: memory };
  if (!evaluation?.displays?.[id]) return blank();
  const map = records(evaluation);
  if (!map.has(id)) map.set(id, initial(evaluation, id));
  return map.get(id);
}

export function setDisplayMode(evaluation, id, mode) {
  const current = getDisplayObservation(evaluation, id);
  records(evaluation).set(id, { ...current, mode });
}

export function clearDisplayHold(evaluation, id) {
  const { mode, count } = getDisplayObservation(evaluation, id);
  records(evaluation).set(id, { ...blank(mode), count });
}

export function resetDisplayObservations(evaluation) {
  if (!evaluation) return;
  cache.delete(evaluation);
  for (const entry of Object.values(evaluation.internal || {})) {
    resetDisplayObservations(entry.evaluation);
  }
}

export function displayObserver(previous) {
  const changed = new Map();
  return {
    sample(id, shift, latch, row, hi, lo) {
      let record = changed.get(id);
      if (!record) {
        const old = getDisplayObservation(previous, id);
        record = { ...old };
        changed.set(id, record);
      }
      if (latch) record.count = 0;
      if (shift) record.count++;
      if (row >= 0) {
        if (record.rows === cache.get(previous)?.get(id)?.rows) {
          record.rows = record.rows.slice();
          record.history = record.history.slice();
        }
        refresh(record, row, hi, lo);
      }
    },
    finish(result) {
      for (const [id, entry] of Object.entries(result.displays)) {
        if (entry.type !== 'DOT_MATRIX_64x32') continue;
        if (!changed.has(id) && previous.displays?.[id]?.type === entry.type) {
          changed.set(id, getDisplayObservation(previous, id));
        }
      }
      if (changed.size) cache.set(result, changed);
    }
  };
}
