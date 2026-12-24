// 操作面板的共享呈现：图纸网格样式、元件外观投影与四路命中点。
// 只负责展示换算，不读写电路或实例状态。
import { CELL, WIRE_GRID } from '../core/geometry.js';
import { OBJECT_LABEL_FONT_SIZE } from './object-labels.js';
import { getDefinition } from '../core/definition-source.js';
import { LAMP4_LIGHTS, lamp4LightWorld } from './lamp4-layout.js';
import { SEVEN_SEG_ALL_PIN_IDS } from './seven-segment-layout.js';
import { TOGGLE4_SWITCHES, toggle4SwitchWorld } from './toggle4-layout.js';
import { componentPreviewProjection, drawComponentPreview, worldToScreen } from './view.js';

export const OPERATION_PANEL_SCALE = CELL / WIRE_GRID;
export const OPERATION_PANEL_SLOT = CELL * OPERATION_PANEL_SCALE;
export const OPERATION_PANEL_LABEL_WIDTH = 120;
export const OPERATION_PANEL_LABEL_FONT = `${OBJECT_LABEL_FONT_SIZE * OPERATION_PANEL_SCALE}px sans-serif`;
export const OPERATION_PANEL_LABEL_COLOR = 'var(--ui-text, #dce7ee)';

const MAJOR_GRID = CELL * OPERATION_PANEL_SCALE;
const MINOR_GRID = WIRE_GRID * OPERATION_PANEL_SCALE;

// 与主画布 gridLines 使用同一颜色和世界间距；label 列不铺网格。
export function applyOperationPanelGrid(element) {
  element.style.backgroundColor = 'var(--ui-canvas, #1b1b1b)';
  element.style.backgroundImage = [
    'linear-gradient(to right, var(--ui-border, rgba(255,255,255,0.11)) 1px, transparent 1px)',
    'linear-gradient(to bottom, var(--ui-border, rgba(255,255,255,0.11)) 1px, transparent 1px)',
    'linear-gradient(to right, var(--ui-control, rgba(255,255,255,0.045)) 1px, transparent 1px)',
    'linear-gradient(to bottom, var(--ui-control, rgba(255,255,255,0.045)) 1px, transparent 1px)'
  ].join(', ');
  element.style.backgroundSize = [
    `${MAJOR_GRID}px ${MAJOR_GRID}px`,
    `${MAJOR_GRID}px ${MAJOR_GRID}px`,
    `${MINOR_GRID}px ${MINOR_GRID}px`,
    `${MINOR_GRID}px ${MINOR_GRID}px`
  ].join(', ');
  element.style.backgroundPosition = [
    `${OPERATION_PANEL_LABEL_WIDTH}px 0`,
    `${OPERATION_PANEL_LABEL_WIDTH}px 0`,
    `${OPERATION_PANEL_LABEL_WIDTH}px 0`,
    `${OPERATION_PANEL_LABEL_WIDTH}px 0`
  ].join(', ');
}

export function normalizeOperationPanelRotation(value) {
  return Number.isInteger(value) && value >= 0 && value <= 3 ? value : 0;
}

// 面板朝向是独立展示 metadata；source 仅覆盖本实例的开关/按钮状态。
export function operationPanelVisualComponent(component, rotation, source) {
  if (!component) return null;
  const visual = { ...component, rotation: normalizeOperationPanelRotation(rotation) };
  if (component.type === 'TOGGLE' || component.type === 'BUTTON') {
    if (source !== undefined) visual.on = Array.isArray(source) ? Boolean(source[0]) : Boolean(source);
  } else if (component.type === 'TOGGLE4') {
    if (Array.isArray(source)) visual.bits = source.map(Boolean);
  }
  return visual;
}

export function drawOperationPanelSymbol(canvas, width, height, component, evaluation, definitions) {
  const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx || !component) return false;
  const dpr = Math.min(2, Math.max(1, Number(globalThis.window?.devicePixelRatio) || 1));
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  if (canvas.style) {
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  drawComponentPreview(ctx, { x: 0, y: 0, width, height }, component, evaluation, definitions);
  return true;
}

// 用于浮窗按值增量重绘；定义图标/名称变化也会触发。
export function operationPanelSymbolSignature(component, evaluation, definitions) {
  if (!component) return '';
  const definition = component.type === 'CUSTOM' ? getDefinition(definitions, component.definitionId) : null;
  const lamps = component.type === 'LAMP'
    ? evaluation?.lampOn?.[component.id]
    : component.type === 'LAMP4' || component.type === 'HEX_DISPLAY'
      ? [0, 1, 2, 3].map(index => evaluation?.pinValue?.[`${component.id}:in${index}`])
      : component.type === '7SEG_DISPLAY'
        ? SEVEN_SEG_ALL_PIN_IDS.map(pinId => evaluation?.pinValue?.[`${component.id}:${pinId}`])
        : null;
  return JSON.stringify([
    component.type, component.rotation, component.on, component.bits, component.definitionId,
    definition ? [definition.name, definition.icon, definition.iconBadge, definition.size] : null,
    lamps, evaluation?.devices?.[component.id]
  ]);
}

export function operationPanelControlPoints(component, rotation, rect, definitions) {
  const type = component?.type;
  if (type !== 'TOGGLE4' && type !== 'LAMP4') return [];
  const visual = operationPanelVisualComponent(component, rotation);
  const projection = componentPreviewProjection(visual, rect, definitions);
  if (!projection) return [];
  const items = type === 'TOGGLE4' ? TOGGLE4_SWITCHES : LAMP4_LIGHTS;
  const odd = visual.rotation % 2 === 1;
  return items.map(item => {
    const world = type === 'TOGGLE4' ? toggle4SwitchWorld(visual, item) : lamp4LightWorld(visual, item);
    const point = worldToScreen(world, projection.view);
    if (type === 'TOGGLE4') {
      const halfWidth = (odd ? item.halfHeight : item.halfWidth) * projection.scale;
      const halfHeight = (odd ? item.halfWidth : item.halfHeight) * projection.scale;
      return { index: item.index, x: point.x, y: point.y, width: halfWidth * 2, height: halfHeight * 2 };
    }
    const radius = item.radius * projection.scale;
    return { index: item.index, x: point.x, y: point.y, width: radius * 2, height: radius * 2, radius };
  });
}
