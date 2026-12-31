// 性能指标面板的饼图数据聚合（Top 3 + 其他）与轻量 DOM 渲染（无外部图表依赖）。
import { getDefinition } from '../core/definition-source.js';
import { t } from './i18n.js';

export const PERF_METRICS_MODES = Object.freeze(['5s', '5s-avg', 'live']);

export function nextPerfMetricsMode(mode) {
  const index = PERF_METRICS_MODES.indexOf(mode);
  return PERF_METRICS_MODES[(index + 1) % PERF_METRICS_MODES.length];
}

export function getPerfMetricsModeNote(mode) {
  if (mode === 'live') return t('单次稳态 · 实时');
  if (mode === '5s-avg') return t('单次稳态 · 5s 平均');
  return t('单次稳态 · 5s 采样');
}

export function formatPerfCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return String(Math.round(value));
}

// 原地递归累加单次 evalProfile 树，避免保留历史样本数组带来的内存与 GC 开销。
export function accumulateEvalProfile(acc, profile) {
  if (!profile) return acc;
  const target = acc || { gateEvals: 0, timeMs: 0, transitions: 0 };
  target.gateEvals += profile.gateEvals || 0;
  target.timeMs += profile.timeMs || 0;
  target.transitions += profile.transitions || 0;
  const children = profile.children;
  if (children) {
    const keys = Object.keys(children);
    if (keys.length > 0) {
      if (!target.children) target.children = Object.create(null);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        target.children[key] = accumulateEvalProfile(target.children[key], children[key]);
      }
    }
  }
  return target;
}

export function averageEvalProfile(acc, count) {
  if (!acc || typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return null;
  const avg = {
    gateEvals: acc.gateEvals / count,
    timeMs: acc.timeMs / count,
    transitions: acc.transitions / count
  };
  if (acc.children) {
    const keys = Object.keys(acc.children);
    if (keys.length > 0) {
      const children = Object.create(null);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        children[key] = averageEvalProfile(acc.children[key], count);
      }
      avg.children = children;
    }
  }
  return avg;
}

// 面板有滚动内容时接收滚轮，其他时候让画布继续响应平移和缩放。
export function syncPerfScrolling(panel) {
  if (!panel || panel.hidden) return;
  const scrollable = panel.scrollHeight > panel.clientHeight || panel.scrollWidth > panel.clientWidth;
  panel.style.pointerEvents = scrollable ? 'auto' : 'none';
}

export const PERF_PIE_COLORS = Object.freeze([
  '#4ea8de',
  '#f4a261',
  '#52b788',
  '#8d99ae'
]);

function resolveChildLabel(id, state, definitions) {
  const instance = state && state.components && state.components[id];
  if (instance) {
    const labelText = instance.label && typeof instance.label.text === 'string'
      ? instance.label.text.trim()
      : '';
    if (labelText) return labelText;
    if (instance.definitionId) {
      const def = getDefinition(definitions, instance.definitionId);
      if (def && typeof def.name === 'string' && def.name.trim()) return def.name.trim();
    }
  }
  return id;
}

export function buildPerfBreakdown(profileNode, state, definitions, metricKey) {
  if (!profileNode || !profileNode.children) return null;
  const childIds = Object.keys(profileNode.children);
  if (childIds.length === 0) return null;
  const total = profileNode[metricKey];
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return null;

  const items = [];
  let sumChildren = 0;
  for (let i = 0; i < childIds.length; i += 1) {
    const id = childIds[i];
    const child = profileNode.children[id];
    const value = child && typeof child[metricKey] === 'number' && Number.isFinite(child[metricKey])
      ? child[metricKey]
      : 0;
    if (value <= 0) continue;
    sumChildren += value;
    items.push({
      key: id,
      label: resolveChildLabel(id, state, definitions),
      value,
      isSelf: false,
      isOther: false
    });
  }
  if (items.length === 0) return null;

  const selfValue = Math.max(0, total - sumChildren);
  if (selfValue > 1e-9) {
    items.push({
      key: '__self__',
      label: t('本层'),
      value: selfValue,
      isSelf: true,
      isOther: false
    });
  }

  const denom = sumChildren + (selfValue > 1e-9 ? selfValue : 0);
  if (denom <= 0) return null;

  items.sort((a, b) => (b.value - a.value) || a.label.localeCompare(b.label) || a.key.localeCompare(b.key));

  const grouped = items.length > 3
    ? items.slice(0, 3).concat([{
      key: '__other__',
      label: t('其他'),
      value: items.slice(3).reduce((acc, item) => acc + item.value, 0),
      isSelf: false,
      isOther: true
    }])
    : items;

  const slices = grouped.map((item, index) => ({
    componentId: (!item.isSelf && !item.isOther) ? item.key : null,
    label: item.label,
    value: item.value,
    percent: (item.value / denom) * 100,
    color: item.isOther ? PERF_PIE_COLORS[3] : PERF_PIE_COLORS[index % 3],
    isSelf: item.isSelf,
    isOther: item.isOther
  }));

  return { total, slices };
}

export function buildPieGradient(slices) {
  if (!Array.isArray(slices) || slices.length === 0) return 'none';
  const stops = [];
  let cursor = 0;
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    const start = cursor;
    const end = i === slices.length - 1 ? 100 : Math.min(100, start + slice.percent);
    stops.push(`${slice.color} ${start.toFixed(2)}% ${end.toFixed(2)}%`);
    cursor = end;
  }
  return `conic-gradient(${stops.join(', ')})`;
}

export function formatPercent(percent) {
  if (!Number.isFinite(percent) || percent <= 0) return '0%';
  if (percent < 1) return '<1%';
  return Math.round(percent) + '%';
}

export function findPieSliceAtAngle(slices, angleDeg) {
  if (!Array.isArray(slices) || slices.length === 0 || !Number.isFinite(angleDeg)) return null;
  const normalized = ((angleDeg % 360) + 360) % 360;
  const targetPct = (normalized / 360) * 100;
  let cursor = 0;
  for (let i = 0; i < slices.length; i += 1) {
    const end = i === slices.length - 1 ? 100 : Math.min(100, cursor + slices[i].percent);
    if (targetPct >= cursor && targetPct <= end) return slices[i];
    cursor = end;
  }
  return slices[slices.length - 1];
}

export function renderPerfBreakdown(container, breakdown, options) {
  if (!container) return false;
  if (!breakdown || !breakdown.slices.length) {
    if (!container.hidden) {
      container.hidden = true;
      return true;
    }
    return false;
  }
  let layoutChanged = false;
  if (container.hidden) {
    container.hidden = false;
    layoutChanged = true;
  }

  const onSelectComponent = options && typeof options.onSelectComponent === 'function'
    ? options.onSelectComponent
    : null;

  let pie = container._pie;
  let legend = container._legend;
  if (!pie || !legend) {
    container.textContent = '';
    pie = document.createElement('div');
    pie.className = 'perf-pie';
    pie.setAttribute('aria-hidden', 'true');
    pie.addEventListener('click', event => {
      const handler = container._onSelectComponent;
      const slices = container._slices;
      if (!handler || !slices) return;
      const rect = pie.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      if (dx * dx + dy * dy > (rect.width / 2) * (rect.width / 2)) return;
      // conic-gradient 从 12 点钟方向顺时针起算：0deg = 正上方 (-y)
      const angleDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
      const hit = findPieSliceAtAngle(slices, angleDeg);
      if (hit && hit.componentId) {
        event.stopPropagation();
        handler(hit.componentId);
      }
    });
    legend = document.createElement('div');
    legend.className = 'perf-legend';
    legend.addEventListener('click', event => {
      const btn = event.target && event.target.closest ? event.target.closest('button.perf-legend-clickable') : null;
      const handler = container._onSelectComponent;
      if (!btn || !handler || !legend.contains(btn)) return;
      const cid = btn.dataset.componentId;
      if (cid) {
        event.stopPropagation();
        handler(cid);
      }
    });
    container.append(pie, legend);
    container._pie = pie;
    container._legend = legend;
    container._rows = [];
    container._gradient = null;
    layoutChanged = true;
  }
  const slices = breakdown.slices;
  container._slices = slices;
  container._onSelectComponent = onSelectComponent;

  const hasClickable = Boolean(onSelectComponent && slices.some(s => s.componentId));
  pie.classList.toggle('perf-pie-clickable', hasClickable);

  const gradient = buildPieGradient(slices);
  if (container._gradient !== gradient) {
    pie.style.backgroundImage = gradient;
    container._gradient = gradient;
  }

  const rows = container._rows || (container._rows = []);
  const prevCount = rows.length;
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    const clickable = Boolean(onSelectComponent && slice.componentId);
    const pctText = formatPercent(slice.percent);
    const slot = rows[i];
    if (!slot || slot.clickable !== clickable) {
      const el = document.createElement(clickable ? 'button' : 'div');
      el.className = clickable ? 'perf-legend-row perf-legend-clickable' : 'perf-legend-row';
      if (clickable) {
        el.type = 'button';
        el.dataset.componentId = slice.componentId;
        el.title = slice.label;
      }
      const dot = document.createElement('span');
      dot.className = 'perf-legend-dot';
      dot.style.backgroundColor = slice.color;
      const name = document.createElement('span');
      name.className = 'perf-legend-name';
      name.textContent = slice.label;
      if (!clickable) name.title = slice.label;
      const pct = document.createElement('span');
      pct.className = 'perf-legend-pct';
      pct.textContent = pctText;
      el.append(dot, name, pct);
      if (slot && slot.el) {
        slot.el.replaceWith(el);
      } else {
        legend.append(el);
      }
      rows[i] = {
        el,
        dot,
        name,
        pct,
        clickable,
        color: slice.color,
        label: slice.label,
        pctText,
        componentId: clickable ? slice.componentId : null
      };
    } else {
      if (slot.el.hidden) slot.el.hidden = false;
      if (clickable) {
        if (slot.componentId !== slice.componentId) {
          slot.el.dataset.componentId = slice.componentId;
          slot.componentId = slice.componentId;
        }
        if (slot.label !== slice.label) {
          slot.el.title = slice.label;
          slot.name.textContent = slice.label;
          slot.label = slice.label;
        }
      } else if (slot.label !== slice.label) {
        slot.name.textContent = slice.label;
        slot.name.title = slice.label;
        slot.label = slice.label;
      }
      if (slot.color !== slice.color) {
        slot.dot.style.backgroundColor = slice.color;
        slot.color = slice.color;
      }
      if (slot.pctText !== pctText) {
        slot.pct.textContent = pctText;
        slot.pctText = pctText;
      }
    }
  }
  if (rows.length > slices.length) {
    for (let i = slices.length; i < rows.length; i += 1) {
      rows[i].el.remove();
    }
    rows.length = slices.length;
  }
  if (prevCount !== slices.length) layoutChanged = true;
  return layoutChanged;
}
