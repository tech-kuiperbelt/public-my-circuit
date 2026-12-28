// 职责：选择上下文的能力判断（右键菜单等 UI 共用），纯函数。
// 复制：元件、导线、分组框单选/多选均可；快照将指向选区外的端点脱开为 free。
export function canCopySelection(state, selection) {
  if (!selection) {
    return false;
  }
  if (selection.kind === 'component') {
    return Boolean(state.components[selection.id]);
  }
  if (selection.kind === 'wire') {
    return Boolean(state.wires && state.wires[selection.id]);
  }
  if (selection.kind === 'frame') {
    return Boolean(state.frames && state.frames[selection.id]);
  }
  if (selection.kind === 'multi') {
    const components = Array.isArray(selection.components) ? selection.components : [];
    const wires = Array.isArray(selection.wires) ? selection.wires : [];
    const frames = Array.isArray(selection.frames) ? selection.frames : [];
    if (components.length > 0) {
      return components.every(function (id) {
        return Boolean(state.components[id]);
      }) && frames.every(function (id) {
        return Boolean(state.frames && state.frames[id]);
      });
    }
    if (wires.length === 0 && frames.length === 0) {
      return false;
    }
    return wires.every(function (id) {
      return Boolean(state.wires && state.wires[id]);
    }) && frames.every(function (id) {
      return Boolean(state.frames && state.frames[id]);
    });
  }
  return false;
}

// 自动布线：选择里至少有一根导线，且导线仍然存在。
// 允许与元件/分组框混合多选，命令只重排导线几何，不改变其它对象。
export function canAutoRouteSelection(state, selection) {
  if (!state || !selection) {
    return false;
  }
  const wires = selectionObjects(selection).wires;
  if (wires.length === 0) {
    return false;
  }
  return wires.every(function (id) {
    return Boolean(state.wires && state.wires[id]);
  });
}

const ROTATABLE_TYPES = new Set([
  'CONST1', 'TOGGLE', 'GAMEPAD8', 'KEYBOARD8', 'TOGGLE4', 'BUTTON', 'CLOCK', 'NOT', 'DELAY', 'AND', 'OR',
  'LAMP', 'LAMP4', '7SEG_DISPLAY', 'HEX_DISPLAY', 'PLUG4', 'ROM', 'DISPLAY_64x32', 'DOT_MATRIX_64x32',
  'TONE_GENERATOR', 'BUZZER', 'CUSTOM'
]);

// 线不是元件实例；除线外所有元件都支持旋转（含已接线，旋转时导线端点先脱开再按重合自动接管）。
// 整体旋转仍要求选择里不含导线/分组框。
export function canRotateSelection(state, selection) {
  if (!selection) {
    return false;
  }
  if (selection.kind === 'component') {
    const component = state.components[selection.id];
    return Boolean(component) && ROTATABLE_TYPES.has(component.type);
  }
  if (selection.kind === 'multi') {
    if (!Array.isArray(selection.components) || selection.components.length === 0) {
      return false;
    }
    if (Array.isArray(selection.wires) && selection.wires.length > 0) {
      return false;
    }
    if (Array.isArray(selection.frames) && selection.frames.length > 0) {
      return false;
    }
    for (const id of selection.components) {
      const component = state.components[id];
      if (!component || !ROTATABLE_TYPES.has(component.type)) {
        return false;
      }
    }
    return true;
  }
  return false;
}


// 图纸右键「详细」：只对单个 CUSTOM 元件返回 definitionId。
// 多选、Meta 元件、缺失组件均返回 null，避免菜单指向不明确。
export function selectionCustomDefinitionId(state, selection) {
  if (!state || !selection || selection.kind !== 'component' || !selection.id) {
    return null;
  }
  const component = state.components[selection.id];
  if (!component || component.type !== 'CUSTOM' || typeof component.definitionId !== 'string' ||
      !component.definitionId) {
    return null;
  }
  return component.definitionId;
}

// 把单选/多选统一拆成元件与导线 id 列表。
export function selectionObjects(selection) {
  if (!selection) {
    return { components: [], wires: [], frames: [] };
  }
  if (selection.kind === 'component') {
    return { components: selection.id ? [selection.id] : [], wires: [], frames: [] };
  }
  if (selection.kind === 'wire') {
    return { components: [], wires: selection.id ? [selection.id] : [], frames: [] };
  }
  if (selection.kind === 'frame') {
    return { components: [], wires: [], frames: selection.id ? [selection.id] : [] };
  }
  if (selection.kind === 'multi') {
    return {
      components: Array.isArray(selection.components) ? selection.components.slice() : [],
      wires: Array.isArray(selection.wires) ? selection.wires.slice() : [],
      frames: Array.isArray(selection.frames) ? selection.frames.slice() : []
    };
  }
  return { components: [], wires: [], frames: [] };
}

function normalizeFreeEnds(freeEnds, wireIds) {
  if (!Array.isArray(freeEnds) || freeEnds.length === 0) {
    return [];
  }
  const wireSet = new Set(wireIds);
  const seen = new Set();
  const out = [];
  for (const item of freeEnds) {
    if (!item || typeof item.wireId !== 'string') continue;
    if (item.side !== 'A' && item.side !== 'B') continue;
    if (!wireSet.has(item.wireId)) continue;
    const key = item.wireId + ':' + item.side;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ wireId: item.wireId, side: item.side });
  }
  return out;
}

// 由元件/导线/分组框 id 列表生成最简选择表示（0=空，1=单选，>1=multi）。
export function selectionFromObjects(components, wires, frames, freeEnds) {
  const componentIds = Array.isArray(components) ? components.slice() : [];
  const wireIds = Array.isArray(wires) ? wires.slice() : [];
  const frameIds = Array.isArray(frames) ? frames.slice() : [];
  const total = componentIds.length + wireIds.length + frameIds.length;
  if (total === 0) {
    return { kind: null, id: null };
  }
  if (total === 1) {
    if (componentIds.length === 1) {
      return { kind: 'component', id: componentIds[0] };
    }
    if (wireIds.length === 1) {
      return { kind: 'wire', id: wireIds[0] };
    }
    return { kind: 'frame', id: frameIds[0] };
  }
  const result = {
    kind: 'multi',
    components: componentIds,
    wires: wireIds,
    frames: frameIds
  };
  const normalizedFreeEnds = normalizeFreeEnds(freeEnds, wireIds);
  if (normalizedFreeEnds.length >= 2) {
    result.freeEnds = normalizedFreeEnds;
  }
  return result;
}

// Ctrl+单击：对象在选中集合内则移除，否则加入。
export function toggleSelectionObject(selection, target) {
  const objects = selectionObjects(selection);
  const existingFreeEnds = Array.isArray(selection?.freeEnds) ? selection.freeEnds : [];
  if (!target) {
    return selectionFromObjects(objects.components, objects.wires, objects.frames, existingFreeEnds);
  }
  let nextFreeEnds = existingFreeEnds;
  if (target.kind === 'component') {
    const index = objects.components.indexOf(target.id);
    if (index === -1) {
      objects.components.push(target.id);
    } else {
      objects.components.splice(index, 1);
    }
  } else if (target.kind === 'wire') {
    const index = objects.wires.indexOf(target.id);
    if (index === -1) {
      objects.wires.push(target.id);
    } else {
      objects.wires.splice(index, 1);
      nextFreeEnds = existingFreeEnds.filter(item => item && item.wireId !== target.id);
    }
  } else if (target.kind === 'frame') {
    const index = objects.frames.indexOf(target.id);
    if (index === -1) {
      objects.frames.push(target.id);
    } else {
      objects.frames.splice(index, 1);
    }
  }
  return selectionFromObjects(objects.components, objects.wires, objects.frames, nextFreeEnds);
}

// Ctrl+框选：把框中的对象并入原选择。
export function unionSelection(base, components, wires, frames, freeEnds) {
  const objects = selectionObjects(base);
  const componentSet = new Set(objects.components.concat(components || []));
  const wireSet = new Set(objects.wires.concat(wires || []));
  const frameSet = new Set(objects.frames.concat(frames || []));
  const baseFreeEnds = Array.isArray(base?.freeEnds) ? base.freeEnds : [];
  const mergedFreeEnds = baseFreeEnds.concat(Array.isArray(freeEnds) ? freeEnds : []);
  return selectionFromObjects(
    Array.from(componentSet),
    Array.from(wireSet),
    Array.from(frameSet),
    mergedFreeEnds
  );
}

// 过滤选区中记录的悬空端点，仅保留当前仍存在且仍为 free 的端点（>= 2 个才有效）。
export function selectedFreeEnds(state, selection) {
  if (!state || !state.wires || !Array.isArray(selection?.freeEnds) || selection.freeEnds.length < 2) {
    return [];
  }
  const seen = new Set();
  const valid = [];
  for (const item of selection.freeEnds) {
    if (!item || typeof item.wireId !== 'string') continue;
    if (item.side !== 'A' && item.side !== 'B') continue;
    const key = item.wireId + ':' + item.side;
    if (seen.has(key)) continue;
    const wire = state.wires[item.wireId];
    const points = wire && wire.points;
    if (!points || points.length < 2) continue;
    const end = item.side === 'A' ? wire.endA : wire.endB;
    if (end?.kind !== 'free') continue;
    const pt = item.side === 'A' ? points[0] : points[points.length - 1];
    seen.add(key);
    valid.push({
      wireId: item.wireId,
      side: item.side,
      point: { x: pt.x, y: pt.y }
    });
  }
  return valid.length >= 2 ? valid : [];
}

function endOutwardDir(wire, side) {
  const points = wire && wire.points;
  if (!points || points.length < 2) {
    return null;
  }
  const tip = side === 'A' ? points[0] : points[points.length - 1];
  const prev = side === 'A' ? points[1] : points[points.length - 2];
  const dx = Math.sign(tip.x - prev.x);
  const dy = Math.sign(tip.y - prev.y);
  if (dx === 0 && dy === 0) {
    return null;
  }
  return { x: dx, y: dy };
}

function sameDir(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y);
}

// 解析按下某悬空端点时应联动拉伸的端点组；优先使用框选记录，其次回退到多选导线推断。
export function resolveStretchFreeEnds(state, selection, hit) {
  if (!state || !state.wires || !selection || !hit || !hit.wireId || (hit.side !== 'A' && hit.side !== 'B')) {
    return null;
  }
  const explicit = selectedFreeEnds(state, selection);
  if (explicit.some(item => item.wireId === hit.wireId && item.side === hit.side)) {
    return explicit.map(item => ({ wireId: item.wireId, side: item.side }));
  }
  if (
    selection.kind !== 'multi' ||
    !Array.isArray(selection.wires) ||
    selection.wires.length < 2 ||
    selection.wires.indexOf(hit.wireId) === -1
  ) {
    return null;
  }
  const hitWire = state.wires[hit.wireId];
  const hitEnd = hit.side === 'A' ? hitWire?.endA : hitWire?.endB;
  if (!hitWire || !hitWire.points || hitWire.points.length < 2 || hitEnd?.kind !== 'free') {
    return null;
  }
  const refDir = endOutwardDir(hitWire, hit.side);
  const targets = [];
  const seenWires = new Set();
  for (const wireId of selection.wires) {
    if (seenWires.has(wireId)) continue;
    seenWires.add(wireId);
    const wire = state.wires[wireId];
    if (!wire || !wire.points || wire.points.length < 2) continue;
    if (wireId === hit.wireId) {
      targets.push({ wireId, side: hit.side });
      continue;
    }
    const freeA = wire.endA?.kind === 'free';
    const freeB = wire.endB?.kind === 'free';
    if (freeA && !freeB) {
      targets.push({ wireId, side: 'A' });
    } else if (freeB && !freeA) {
      targets.push({ wireId, side: 'B' });
    } else if (freeA && freeB && refDir) {
      const matchA = sameDir(endOutwardDir(wire, 'A'), refDir);
      const matchB = sameDir(endOutwardDir(wire, 'B'), refDir);
      if (matchA && !matchB) {
        targets.push({ wireId, side: 'A' });
      } else if (matchB && !matchA) {
        targets.push({ wireId, side: 'B' });
      }
    }
  }
  return targets.length >= 2 ? targets : null;
}
