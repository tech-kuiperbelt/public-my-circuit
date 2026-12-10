// Shared label layout for Canvas rendering and pointer hit testing.
import { componentBounds } from '../core/geometry.js';

export const OBJECT_LABEL_FONT_SIZE = 3;
export function objectLabel(state, target) {
  const owner = target.kind === 'component' ? state.components[target.id]
    : state.wires[target.id]?.[target.side === 'A' ? 'endA' : 'endB'];
  return owner?.label;
}
export function objectLabelLayouts(ctx, state, view, definitions, preview) {
  const entries = [];
  function add(target, label, anchor, centered) {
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
    const b = componentBounds(c, definitions);
    add({kind:'component',id:c.id}, c.label, {x:b.x+b.w/2,y:b.y}, true);
  }
  for (const w of Object.values(state.wires)) {
    for (const side of ['A','B']) {
      const end = w[side === 'A' ? 'endA' : 'endB'];
      if (end?.kind === 'free') add({kind:'endpoint',id:w.id,side},end.label,side === 'A' ? w.points[0] : w.points[w.points.length-1],false);
    }
  }
  ctx.restore();
  return entries;
}
export function hitObjectLabel(ctx,state,view,screen,definitions) {
  return objectLabelLayouts(ctx,state,view,definitions).reverse().find(e =>
    screen.x >= e.left - 2 && screen.x <= e.left + e.width + 2 && screen.y >= e.y - e.height - 2 && screen.y <= e.y + 2);
}
export function drawObjectLabels(ctx,state,view,definitions,preview) {
  for (const e of objectLabelLayouts(ctx,state,view,definitions,preview)) {
    ctx.save();
    ctx.font = `${OBJECT_LABEL_FONT_SIZE * view.scale}px sans-serif`;
    ctx.textAlign = e.centered ? 'center' : 'left'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = 1; ctx.strokeStyle = '#101820'; ctx.strokeText(e.label.text,e.x,e.y);
    ctx.fillStyle = '#dce7ee'; ctx.fillText(e.label.text,e.x,e.y);
    ctx.restore();
  }
}
