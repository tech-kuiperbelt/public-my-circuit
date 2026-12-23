// 显示器只在完整提交边界采样。观察器按求值结果关联暂留数据，不能改变电路状态。
import { stepDisplay } from './display.js';

function activeRow(pins, id) {
  if (!pins?.[id + ':oe']) return -1;
  let row = 0;
  for (let i = 0; i < 5; i++) row |= pins[id + ':r' + i] << i;
  return row;
}

export function createDisplaySampler(ids, types, pins, drivers, old, observe) {
  const displays = Object.create(null);
  const dirty = new Set();
  const rows = new Map();
  const observer = observe?.(old);

  function sample(id, initial) {
    const type = types[id];
    const previous = initial ? old.displays?.[id] : displays[id];
    const inherited = previous?.type === type ? previous : undefined;
    let resets;
    if (initial && inherited) {
      for (const pin of type === 'DISPLAY_64x32' ? ['clk'] : ['sclk', 'lat']) {
        const key = id + ':' + pin;
        if (drivers[key] !== old.inputDrivers?.[key]) (resets ??= new Set()).add(pin);
      }
    }
    const next = stepDisplay(type, inherited, pins, id, resets);
    displays[id] = next;
    if (!observer || type !== 'DOT_MATRIX_64x32') return;
    const shift = !!inherited && !resets?.has('sclk') && !inherited.prevSclk && !!next.prevSclk;
    const latch = !!inherited && !resets?.has('lat') && !inherited.prevLat && !!next.prevLat;
    const before = initial ? (inherited ? activeRow(old.pinValue, id) : -1) : rows.get(id);
    const row = activeRow(pins, id);
    rows.set(id, row);
    const refresh = row >= 0 && (row !== before || latch);
    if (shift || latch || refresh) {
      observer.sample(id, shift, latch, refresh ? row : -1, next.latchHi, next.latchLo);
    }
  }
  for (const id of ids) sample(id, true);

  return {
    displays,
    mark(id) {
      if (displays[id]) dirty.add(id);
    },
    flush() {
      for (const id of dirty) sample(id, false);
      dirty.clear();
    },
    finish(result) {
      observer?.finish(result);
    }
  };
}
