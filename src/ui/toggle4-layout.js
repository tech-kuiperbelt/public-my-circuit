// 四路输入的局部几何由绘制和命中共用；旋转不改变 bit 编号。
import { CELL, rotateOffset } from '../core/geometry.js';

export const TOGGLE4_SWITCHES = Object.freeze([0, 1, 2, 3].map(index =>
  Object.freeze({ index, x: 9, y: (index + 1) * 4, halfWidth: 4, halfHeight: 1.6 })));

export function toggle4SwitchWorld(component, item) {
  const p = rotateOffset(item, component.rotation || 0);
  return { x: component.cx * CELL + p.x, y: component.cy * CELL + p.y };
}

export function hitToggle4Switch(component, world) {
  if (!component || component.type !== 'TOGGLE4' || !world) return null;
  const odd = (component.rotation || 0) % 2;
  for (const item of TOGGLE4_SWITCHES) {
    const center = toggle4SwitchWorld(component, item);
    const hw = odd ? item.halfHeight : item.halfWidth;
    const hh = odd ? item.halfWidth : item.halfHeight;
    if (Math.abs(world.x - center.x) <= hw && Math.abs(world.y - center.y) <= hh) return item.index;
  }
  return null;
}
