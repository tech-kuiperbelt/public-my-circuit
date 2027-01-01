import {
  CLOCK_DEFAULT_PERIOD,
  CLOCK_MAX_PERIOD,
  CLOCK_MIN_PERIOD,
  isValidClockFrequencyHz
} from '../core/entities.js';

// 1 个仿真 tick 对应的真实毫秒；速度只影响“推进多快”，不改变边沿顺序。
// 0.5 ms（精确二进制小数 2^-1）= 2,000 tick/s，对应最高 1,000 Hz（period = 2）。
export const SIMULATION_MS_PER_TICK = 0.5;
export const CLOCK_TICKS_PER_SECOND = 1000 / SIMULATION_MS_PER_TICK;
export const CLOCK_MIN_HZ = CLOCK_TICKS_PER_SECOND / CLOCK_MAX_PERIOD;
export const CLOCK_MAX_HZ = CLOCK_TICKS_PER_SECOND / CLOCK_MIN_PERIOD;

// 单帧仿真调度保护：
// - 最大积压墙钟 50 ms（0.5 ms/tick 下即 100 tick，≈ 3 帧 60 FPS），吸收偶发掉帧且消除长停顿后的追赶雪崩；
// - 单帧求值墙钟预算 10 ms，在 16.67 ms 帧窗口内为渲染、输入和浏览器合成预留 ≥ 6 ms 余量。
export const SIMULATION_MAX_BACKLOG_MS = 50;
export const SIMULATION_MAX_TICKS_PER_FRAME = Math.floor(SIMULATION_MAX_BACKLOG_MS / SIMULATION_MS_PER_TICK);
export const SIMULATION_FRAME_BUDGET_MS = 10;

export function planSimulationFrameTicks(accumulatorMs, elapsedMs, {
  msPerTick = SIMULATION_MS_PER_TICK,
  maxBacklogMs = SIMULATION_MAX_BACKLOG_MS
} = {}) {
  const safeElapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const safeAcc = Number.isFinite(accumulatorMs) && accumulatorMs > 0 ? accumulatorMs : 0;
  const clampedMs = Math.min(safeAcc + safeElapsed, maxBacklogMs);
  const ticks = Math.floor(clampedMs / msPerTick);
  const nextAccumulatorMs = ticks > 0 ? clampedMs - ticks * msPerTick : clampedMs;
  return { ticks, nextAccumulatorMs };
}

const HZ_INPUT_PATTERN = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(?:hz)?\s*$/i;

function formatDecimal(value, maxDecimals) {
  return value.toFixed(maxDecimals).replace(/\.?0+$/, '');
}

function formatExactHz(hz) {
  const text = String(hz);
  if (!text.includes('e') && !text.includes('E')) return text;
  if (hz < 1) {
    const fixed = hz.toFixed(12).replace(/\.?0+$/, '');
    if (fixed !== '0') return fixed;
  }
  return text;
}

export function periodToClockHz(period) {
  const numeric = Number.isInteger(period) && period >= CLOCK_MIN_PERIOD && period <= CLOCK_MAX_PERIOD
    ? period
    : CLOCK_DEFAULT_PERIOD;
  return CLOCK_TICKS_PER_SECOND / numeric;
}

export function formatClockHz(periodOrComponent) {
  if (periodOrComponent && typeof periodOrComponent === 'object') {
    if (isValidClockFrequencyHz(periodOrComponent.frequencyHz)) {
      return formatExactHz(periodOrComponent.frequencyHz);
    }
    return formatClockHz(periodOrComponent.period);
  }
  const hz = periodToClockHz(periodOrComponent);
  if (hz >= 1) return formatDecimal(hz, 2);
  if (hz >= 0.01) return formatDecimal(hz, 4);
  return formatDecimal(hz, 5);
}

export function parseClockHz(value) {
  let hz;
  if (typeof value === 'number') {
    hz = value;
  } else if (typeof value === 'string') {
    const match = HZ_INPUT_PATTERN.exec(value);
    if (!match) return null;
    hz = Number(match[1]);
  } else {
    return null;
  }
  if (!isValidClockFrequencyHz(hz)) {
    return null;
  }
  const rawPeriod = Math.round(CLOCK_TICKS_PER_SECOND / hz);
  const period = Math.min(CLOCK_MAX_PERIOD, Math.max(CLOCK_MIN_PERIOD, rawPeriod));
  return { hz, period };
}

export function parseClockHzToPeriod(value) {
  const parsed = parseClockHz(value);
  return parsed ? parsed.period : null;
}

export function formatActualClockHz(hz) {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0) {
    return '0Hz';
  }
  if (hz >= 100) {
    return Math.round(hz) + 'Hz';
  }
  if (hz >= 1) {
    return formatDecimal(hz, 1) + 'Hz';
  }
  if (hz >= 0.01) {
    return formatDecimal(hz, 2) + 'Hz';
  }
  return '<0.01Hz';
}

export const CLOCK_RATE_REFRESH_MS = 5000;

export function createClockRateMeter({
  windowMs = CLOCK_RATE_REFRESH_MS,
  refreshIntervalMs = CLOCK_RATE_REFRESH_MS
} = {}) {
  const entries = new Map();

  function computeRawHz(entry, nowMs) {
    if (!entry || entry.samples.length < 2) {
      return 0;
    }
    const first = entry.samples[0];
    const last = entry.samples[entry.samples.length - 1];
    const delta = last.pulseCount - first.pulseCount;
    const spanMs = last.timeMs - first.timeMs;
    if (delta <= 0 || spanMs <= 0) {
      return 0;
    }
    const rate = delta / (spanMs / 1000);
    const sinceLastMs = nowMs - last.timeMs;
    const expectedPeriodMs = 1000 / rate;
    if (sinceLastMs > expectedPeriodMs) {
      const totalSpanMs = nowMs - first.timeMs;
      if (totalSpanMs <= 0) return 0;
      return Math.min(rate, delta / (totalSpanMs / 1000));
    }
    return rate;
  }

  function record(id, { pulseCount = 0, period = null, active = false, nowMs = 0 } = {}) {
    if (!active) {
      const prev = entries.get(id);
      entries.delete(id);
      return Boolean(prev && prev.displayedHz !== 0);
    }
    let entry = entries.get(id);
    if (!entry || entry.period !== period || pulseCount < entry.lastPulseCount) {
      const prevHz = entry ? entry.displayedHz : 0;
      entry = {
        period,
        lastPulseCount: pulseCount,
        samples: [],
        displayedHz: 0,
        lastRefreshMs: nowMs
      };
      entries.set(id, entry);
      return prevHz !== 0;
    }
    if (pulseCount > entry.lastPulseCount) {
      entry.lastPulseCount = pulseCount;
      const last = entry.samples[entry.samples.length - 1];
      if (last && nowMs <= last.timeMs) {
        last.pulseCount = pulseCount;
      } else {
        entry.samples.push({ timeMs: nowMs, pulseCount });
      }
      while (entry.samples.length > 2 && entry.samples[1].timeMs <= nowMs - windowMs) {
        entry.samples.shift();
      }
    }
    if (nowMs - entry.lastRefreshMs >= refreshIntervalMs) {
      const nextHz = computeRawHz(entry, nowMs);
      const changed = nextHz !== entry.displayedHz;
      entry.displayedHz = nextHz;
      entry.lastRefreshMs = nowMs;
      return changed;
    }
    return false;
  }

  function getHz(id) {
    const entry = entries.get(id);
    return entry ? entry.displayedHz : 0;
  }

  function prune(validIds) {
    for (const id of entries.keys()) {
      if (!validIds.has(id)) {
        entries.delete(id);
      }
    }
  }

  function reset(id) {
    entries.delete(id);
  }

  function clear() {
    entries.clear();
  }

  return { record, getHz, prune, reset, clear };
}
