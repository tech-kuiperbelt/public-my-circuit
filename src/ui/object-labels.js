import { themeColor } from './theme.js';
// Shared label layout for Canvas rendering and pointer hit testing.
import { componentBounds, componentPins, WIRE_GRID } from '../core/geometry.js';
import { defaultLabelOffset, labelObject } from '../core/labels.js';

export const OBJECT_LABEL_FONT_SIZE = 3;
const LABEL_GRID = WIRE_GRID / 2;

function snapToLabelGrid(value) {
  return Math.round(value / LABEL_GRID) * LABEL_GRID;
}

// 沿折线走到总长度的一半，避免把标注放到折线外的包围盒中心。
export function wireMidpoint(points) {
  if (!points?.length) return null;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  let remaining = length / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const segment = Math.hypot(b.x - a.x, b.y - a.y);
    if (segment && remaining <= segment) {
      const t = remaining / segment;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= segment;
  }
  return points.at(-1);
}

function labelAnchor(state, target, definitions) {
  if (target.kind === 'component') {
    const bounds = componentBounds(state.components[target.id], definitions);
    return bounds && { x: bounds.x + bounds.w / 2, y: bounds.y };
  }
  const points = state.wires[target.id]?.points;
  if (target.kind === 'wire') return wireMidpoint(points);
  return target.side === 'A' ? points?.[0] : points?.at(-1);
}

// 按半个布线格吸附文字定位点，再换回相对偏移。
export function snapLabelOffset(state, target, definitions, offset) {
  const anchor = labelAnchor(state, target, definitions);
  if (!anchor) return null;
  const raw = offset ?? defaultLabelOffset(target);
  return {
    x: snapToLabelGrid(anchor.x + raw.x) - anchor.x,
    y: snapToLabelGrid(anchor.y + raw.y) - anchor.y
  };
}

export function objectLabel(state, target) {
  return labelObject(state, target)?.label;
}

// 只看同一根线的另一端，不沿 T 接点猜测名称。
export function suggestedEndpointLabel(state, target, definitions) {
  if (target.kind !== 'endpoint') return '';
  const wire = state.wires[target.id];
  const other = target.side === 'A' ? wire?.endB : wire?.endA;
  if (other?.kind !== 'pin') return '';
  const pins = componentPins(state.components[other.componentId], definitions);
  const pin = pins?.find(item => item.id === other.pinId);
  return pin?.label || pin?.id || '';
}

export function objectLabelLayouts(ctx, state, view, definitions, preview) {
  const entries = [];
  function add(target, label) {
    const anchor = labelAnchor(state, target, definitions);
    const centered = target.kind !== 'endpoint';
    if (!label || !anchor) return;
    if (preview && JSON.stringify(preview.target) === JSON.stringify(target)) label = { ...label, offset: preview.offset };
    const scale = view.scale;
    ctx.font = `${OBJECT_LABEL_FONT_SIZE * scale}px sans-serif`;
    const width = ctx.measureText(label.text).width;
    const x = (anchor.x + label.offset.x) * scale + view.pan.x;
    const y = (anchor.y + label.offset.y) * scale + view.pan.y;
    entries.push({ target, label, x, y, width, height: OBJECT_LABEL_FONT_SIZE * scale, left: centered ? x - width / 2 : x, centered });
  }
  ctx.save();
  for (const c of Object.values(state.components)) {
    if (!c.label) continue;
    add({kind:'component',id:c.id}, c.label);
  }
  for (const w of Object.values(state.wires)) {
    if (w.label) add({kind:'wire',id:w.id},w.label);
    for (const side of ['A','B']) {
      const end = w[side === 'A' ? 'endA' : 'endB'];
      if (end?.kind === 'free' && end.label) add({kind:'endpoint',id:w.id,side},end.label);
    }
  }
  ctx.restore();
  return entries;
}
export function hitObjectLabel(ctx,state,view,screen,definitions) {
  return objectLabelLayouts(ctx,state,view,definitions).reverse().find(e =>
    screen.x >= e.left - 2 && screen.x <= e.left + e.width + 2 && screen.y >= e.y - e.height - 2 && screen.y <= e.y + 2);
}
export function drawObjectLabelEntry(ctx, entry, scale) {
  ctx.save();
  ctx.font = `${OBJECT_LABEL_FONT_SIZE * scale}px sans-serif`;
  ctx.textAlign = entry.centered ? 'center' : 'left'; ctx.textBaseline = 'bottom';
  ctx.lineWidth = 1; ctx.strokeStyle = themeColor('#101820', '#fff', '#17191D'); ctx.strokeText(entry.label.text, entry.x, entry.y);
  ctx.fillStyle = themeColor('#dce7ee', '#253041', '#EEE8D5'); ctx.fillText(entry.label.text, entry.x, entry.y);
  ctx.restore();
}
export function drawObjectLabels(ctx,state,view,definitions,preview) {
  for (const e of objectLabelLayouts(ctx,state,view,definitions,preview)) {
    drawObjectLabelEntry(ctx, e, view.scale);
  }
}
