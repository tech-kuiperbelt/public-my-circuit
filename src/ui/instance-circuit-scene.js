// 实例查看只投影当前运行态，不创建草稿、求值或改写定义。
import { applyControlState } from '../core/control-state.js';
import { definitionMap, getDefinition } from '../core/definition-source.js';
import { componentBounds } from '../core/geometry.js';
import { resolveControlScene } from '../core/instance-control.js';
import { buildNets } from '../core/nets.js';
import { draftPortAnnotations } from './encapsulation-model.js';
import { objectLabelLayouts } from './object-labels.js';
import { layoutPortAnnotations, MAX_SCALE, render } from './view.js';
import { t } from './i18n.js';

const circuitTopologyCache = new WeakMap();

function getReadonlyTopologyCache(circuit, definitions) {
  if (!circuit || !circuit.components || !circuit.wires) return undefined;
  const defsKey = definitionMap(definitions) ?? null;
  let byDefs = circuitTopologyCache.get(circuit);
  if (!byDefs) {
    byDefs = new Map();
    circuitTopologyCache.set(circuit, byDefs);
  }
  const existing = byDefs.get(defsKey);
  if (existing && existing.componentsRef === circuit.components && existing.wiresRef === circuit.wires) {
    return existing.adapter;
  }
  const entry = {
    componentsRef: circuit.components,
    wiresRef: circuit.wires,
    value: null,
    adapter: null
  };
  entry.adapter = {
    get() {
      if (!entry.value) {
        const insertedPlugIds = new Set();
        const built = buildNets(circuit, { definitions, includeBarePins: false, insertedPlugIds });
        entry.value = { built, insertedPlugIds };
      }
      return entry.value;
    }
  };
  byDefs.set(defsKey, entry);
  return entry.adapter;
}

function missingRuntime() {
  return { ok: false, invalidPath: false, reason: t('缺少该实例的完整运行现场，暂时无法查看内部电路') };
}

export function resolveCircuitScene(app, path) {
  const definitions = app.getDefinitions();
  let circuit = app.getState();
  let current = app.evaluation;
  let liveLayer;
  const hasReadLayer = typeof app.readLayerEvaluation === 'function';
  const scene = resolveControlScene(
    circuit,
    current,
    path,
    definitions,
    hasReadLayer ? {
      readLayer(targetPath) {
        liveLayer = app.readLayerEvaluation(targetPath);
        return liveLayer;
      }
    } : undefined
  );
  if (!scene.ok) {
    return scene.reason === 'INVALID_INSTANCE_PATH'
      ? { ok: false, invalidPath: true, reason: t('该封装实例或定义已不存在') }
      : missingRuntime();
  }

  // 操作面板允许旧诊断退回已提交的状态。查看电路时不可将它当作失败现场。
  const names = [];
  if (liveLayer !== undefined) {
    for (const id of path) {
      const instance = circuit.components[id];
      const definition = getDefinition(definitions, instance.definitionId);
      names.push(instance.label?.text || definition.name || id);
      circuit = definition.circuit;
    }
    if (!liveLayer?.ok || !liveLayer.pinValue || !liveLayer.netValue ||
        (liveLayer.status === 'oscillating' && !liveLayer.oscillation)) return missingRuntime();
  } else {
    for (const id of path) {
      const instance = circuit.components[id];
      const definition = getDefinition(definitions, instance.definitionId);
      names.push(instance.label?.text || definition.name || id);
      circuit = definition.circuit;
      const entry = current?.internal?.[id];
      if (current?.failure?.path?.[0] === id) {
        current = current.failure.inner;
      } else {
        if (entry?.definitionId !== instance.definitionId) return missingRuntime();
        current = entry.evaluation;
      }
      if (!current?.ok || !current.pinValue || !current.netValue ||
          (current.status === 'oscillating' && !current.oscillation)) return missingRuntime();
    }
  }
  const state = applyControlState(scene.state, scene.controlState);
  const annotations = draftPortAnnotations({ state, library: definitions, ports: scene.definition.ports });
  const topologyCache = getReadonlyTopologyCache(scene.definition.circuit, definitions);
  return {
    ok: true,
    state,
    evaluation: scene.evaluation,
    annotations,
    title: names.join(' / '),
    definitions,
    topologyCache
  };
}

function circuitBounds({ state, definitions }, ctx) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function include({ x, y, w = 0, h = 0 }) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  for (const component of Object.values(state.components)) include(componentBounds(component, definitions));
  for (const wire of Object.values(state.wires)) {
    for (const point of wire.points) include(point);
  }
  for (const frame of Object.values(state.frames || {})) include(frame);
  const unitView = { scale: 1, pan: { x: 0, y: 0 } };
  for (const label of objectLabelLayouts(ctx, state, unitView, definitions)) {
    include({ x: label.left, y: label.y - label.height, w: label.width, h: label.height });
  }
  return left === Infinity ? null : { left, top, right, bottom };
}

export function fitCircuitView(scene, ctx, width, height) {
  const bounds = circuitBounds(scene, ctx);
  if (!bounds) return { scale: 2, pan: { x: width / 2, y: height / 2 } };
  const availableWidth = Math.max(1, width - 32);
  const availableHeight = Math.max(1, height - 32);
  // 管脚标注使用固定像素，且随缩放改变避让布局，需在候选比例下测量。
  function measure(scale) {
    let left = bounds.left * scale, right = bounds.right * scale;
    let top = bounds.top * scale, bottom = bounds.bottom * scale;
    const view = { scale, pan: { x: 0, y: 0 } };
    for (const badge of layoutPortAnnotations(scene.annotations, view, ctx)) {
      left = Math.min(left, badge.badgeX);
      top = Math.min(top, badge.badgeY);
      right = Math.max(right, badge.badgeX + badge.badgeWidth);
      bottom = Math.max(bottom, badge.badgeY + badge.badgeHeight);
    }
    view.pan.x = (width - left - right) / 2;
    view.pan.y = (height - top - bottom) / 2;
    return { view, fits: right - left <= availableWidth && bottom - top <= availableHeight };
  }
  const scale = Math.min(MAX_SCALE,
    availableWidth / Math.max(1, bounds.right - bounds.left),
    availableHeight / Math.max(1, bounds.bottom - bounds.top));
  const initial = measure(scale);
  if (initial.fits) return initial.view;
  let low = 0, high = scale, best;
  for (let step = 0; step < 10; step++) {
    const candidate = measure((low + high) / 2);
    if (candidate.fits) {
      best = candidate.view;
      low = best.scale;
    } else {
      high = candidate.view.scale;
    }
  }
  // 标注本身过宽时仍保留电路全貌，允许用户平移。
  return best || { scale, pan: {
    x: (width - (bounds.left + bounds.right) * scale) / 2,
    y: (height - (bounds.top + bounds.bottom) * scale) / 2
  } };
}

export function drawCircuitScene(scene, ctx, width, height, view, options) {
  render(ctx, width, height, scene.state, view, {
    definitions: scene.definitions,
    topologyCache: scene.topologyCache,
    portAnnotations: scene.annotations,
    signalDisplayLevel: options.signalDisplayLevel,
    showNetColors: options.showNetColors,
    oscillationTimeMs: options.oscillationTimeMs,
    reducedMotion: options.reducedMotion,
    searchFlash: options.searchFlash
  }, scene.evaluation);
}
