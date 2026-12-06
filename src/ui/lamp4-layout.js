// 四路灯位与左侧对应输入逐行对齐；旋转不改变管脚编号。
import { CELL, rotateOffset } from '../core/geometry.js';

export const LAMP4_LIGHTS = Object.freeze([0, 1, 2, 3].map(index =>
  Object.freeze({ index, x: 11, y: (index + 1) * 4, radius: 1.5 })));

export function lamp4LightWorld(component, item) {
  const offset = rotateOffset(item, component.rotation || 0);
  return { x: component.cx * CELL + offset.x, y: component.cy * CELL + offset.y };
}
