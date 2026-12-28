// 图纸搜索纯逻辑：按全部 / Label / ID 搜索当前图纸上的元件、管脚、导线、悬空端点和分组框。
import { componentBounds, componentPins, pinWorld } from '../core/geometry.js';

export const SEARCH_MODES = Object.freeze(['all', 'label', 'pin', 'id']);
export const SEARCH_FLASH_DURATION_MS = 900;
export const SEARCH_FLASH_CYCLES = 3;

export function searchFlashIntensity(elapsedMs, durationMs = SEARCH_FLASH_DURATION_MS, cycles = SEARCH_FLASH_CYCLES) {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(durationMs) || durationMs <= 0 || cycles <= 0) {
    return 0;
  }
  if (elapsedMs < 0 || elapsedMs >= durationMs) return 0;
  const progress = (elapsedMs / durationMs) * cycles;
  const phase = progress - Math.floor(progress);
  return Math.sin(phase * Math.PI);
}

const KIND_ORDER = Object.freeze({
  component: 0,
  port: 1,
  wire: 2,
  endpoint: 3,
  frame: 4,
  pin: 5
});

function matchRank(text, needle) {
  if (typeof text !== 'string' || !text) return -1;
  const lower = text.toLowerCase();
  if (lower === needle) return 0;
  if (lower.startsWith(needle)) return 1;
  if (lower.includes(needle)) return 2;
  return -1;
}

function bestRank(a, b) {
  if (a === -1) return b;
  if (b === -1) return a;
  return Math.min(a, b);
}

function compareId(a, b) {
  const ma = /^([a-zA-Z]+)(\d+)$/.exec(a);
  const mb = /^([a-zA-Z]+)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) {
    return Number(ma[2]) - Number(mb[2]);
  }
  return a < b ? -1 : (a > b ? 1 : 0);
}

function componentSubtitle(component, definitions) {
  if (component.type === 'CUSTOM') {
    return definitions?.[component.definitionId]?.name || 'CUSTOM';
  }
  return component.type;
}

export function searchSheet(state, query, mode = 'all', definitions = {}, options = {}) {
  const normalizedMode = SEARCH_MODES.includes(mode) ? mode : 'all';
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!state || !needle) return [];

  const matchId = normalizedMode === 'all' || normalizedMode === 'id';
  const matchLabel = normalizedMode === 'all' || normalizedMode === 'label';
  const matchPin = normalizedMode === 'all' || normalizedMode === 'pin';
  const results = [];

  for (const component of Object.values(state.components || {})) {
    if (!component || typeof component.id !== 'string') continue;
    const label = typeof component.label?.text === 'string' ? component.label.text.trim() : '';
    const subtitle = componentSubtitle(component, definitions);
    const idRank = matchId ? matchRank(component.id, needle) : -1;
    const labelRank = matchLabel && label ? matchRank(label, needle) : -1;
    if (idRank !== -1 || labelRank !== -1) {
      const matchedBy = [];
      if (labelRank !== -1) matchedBy.push('label');
      if (idRank !== -1) matchedBy.push('id');
      results.push({
        kind: 'component',
        id: component.id,
        label,
        subtitle,
        matchedBy,
        rank: bestRank(labelRank, idRank)
      });
    }
    if (matchPin) {
      const pins = componentPins(component, definitions) || [];
      for (const pin of pins) {
        if (!pin || typeof pin.id !== 'string') continue;
        const pinName = typeof pin.label === 'string' && pin.label.trim()
          ? pin.label.trim()
          : (typeof pin.name === 'string' && pin.name.trim() ? pin.name.trim() : pin.id);
        const pinRank = matchRank(pinName, needle);
        if (pinRank === -1) continue;
        results.push({
          kind: 'pin',
          id: component.id,
          pinId: pin.id,
          label: pinName,
          subtitle: subtitle ? `${component.id} · ${subtitle}` : component.id,
          matchedBy: ['pin'],
          rank: pinRank
        });
      }
    }
  }

  const portAnnotations = Array.isArray(options?.portAnnotations) ? options.portAnnotations : [];
  for (const port of portAnnotations) {
    if (!port || typeof port.id !== 'string') continue;
    const name = typeof port.name === 'string' ? port.name.trim() : '';
    const idRank = matchId ? matchRank(port.id, needle) : -1;
    const pinRank = matchPin && name ? matchRank(name, needle) : -1;
    if (idRank === -1 && pinRank === -1) continue;
    const matchedBy = [];
    if (pinRank !== -1) matchedBy.push('pin');
    if (idRank !== -1) matchedBy.push('id');
    const dirLabel = port.direction === 'in' ? 'IN' : 'OUT';
    results.push({
      kind: 'port',
      id: port.id,
      label: name,
      subtitle: `${dirLabel} · ${port.id}`,
      point: port.point ? { x: port.point.x, y: port.point.y } : null,
      matchedBy,
      rank: bestRank(pinRank, idRank)
    });
  }

  for (const wire of Object.values(state.wires || {})) {
    if (!wire || typeof wire.id !== 'string') continue;
    const label = typeof wire.label?.text === 'string' ? wire.label.text.trim() : '';
    const idRank = matchId ? matchRank(wire.id, needle) : -1;
    const labelRank = matchLabel && label ? matchRank(label, needle) : -1;
    if (idRank !== -1 || labelRank !== -1) {
      const matchedBy = [];
      if (labelRank !== -1) matchedBy.push('label');
      if (idRank !== -1) matchedBy.push('id');
      results.push({
        kind: 'wire',
        id: wire.id,
        label,
        subtitle: wire.width === 4 ? '4-bit' : '',
        matchedBy,
        rank: bestRank(labelRank, idRank)
      });
    }
    if (matchLabel) {
      for (const side of ['A', 'B']) {
        const end = side === 'A' ? wire.endA : wire.endB;
        if (end?.kind !== 'free') continue;
        const endLabel = typeof end.label?.text === 'string' ? end.label.text.trim() : '';
        const endRank = endLabel ? matchRank(endLabel, needle) : -1;
        if (endRank === -1) continue;
        results.push({
          kind: 'endpoint',
          id: wire.id,
          side,
          label: endLabel,
          subtitle: `${wire.id}.${side}`,
          matchedBy: ['label'],
          rank: endRank
        });
      }
    }
  }

  for (const frame of Object.values(state.frames || {})) {
    if (!frame || typeof frame.id !== 'string') continue;
    const label = typeof frame.label === 'string' ? frame.label.trim() : '';
    const idRank = matchId ? matchRank(frame.id, needle) : -1;
    const labelRank = matchLabel && label ? matchRank(label, needle) : -1;
    if (idRank === -1 && labelRank === -1) continue;
    const matchedBy = [];
    if (labelRank !== -1) matchedBy.push('label');
    if (idRank !== -1) matchedBy.push('id');
    results.push({
      kind: 'frame',
      id: frame.id,
      label,
      subtitle: '',
      matchedBy,
      rank: bestRank(labelRank, idRank)
    });
  }

  results.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const kindDiff = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9);
    if (kindDiff !== 0) return kindDiff;
    const idDiff = compareId(a.id, b.id);
    if (idDiff !== 0) return idDiff;
    const subA = a.side || a.pinId || '';
    const subB = b.side || b.pinId || '';
    return subA < subB ? -1 : (subA > subB ? 1 : 0);
  });

  return results;
}

export function searchResultSelection(match) {
  if (!match || !match.id) return { kind: null, id: null };
  if (match.kind === 'component' || match.kind === 'pin') return { kind: 'component', id: match.id };
  if (match.kind === 'port') return { kind: 'port', id: match.id };
  if (match.kind === 'wire' || match.kind === 'endpoint') return { kind: 'wire', id: match.id };
  if (match.kind === 'frame') return { kind: 'frame', id: match.id };
  return { kind: null, id: null };
}

export function searchResultBounds(state, match, definitions = {}, options = {}) {
  if (!state || !match || !match.id) return null;
  if (match.kind === 'component') {
    const component = state.components?.[match.id];
    const bounds = component && componentBounds(component, definitions);
    if (!bounds) return null;
    return {
      minX: bounds.x,
      maxX: bounds.x + bounds.w,
      minY: bounds.y,
      maxY: bounds.y + bounds.h
    };
  }
  if (match.kind === 'pin') {
    const component = state.components?.[match.id];
    const pt = component && match.pinId ? pinWorld(component, match.pinId, definitions) : null;
    if (!pt) return null;
    return { minX: pt.x, maxX: pt.x, minY: pt.y, maxY: pt.y };
  }
  if (match.kind === 'port') {
    const annotations = Array.isArray(options?.portAnnotations) ? options.portAnnotations : [];
    const found = annotations.find(item => item && item.id === match.id);
    const pt = found?.point || match.point;
    if (!pt) return null;
    return { minX: pt.x, maxX: pt.x, minY: pt.y, maxY: pt.y };
  }
  if (match.kind === 'wire') {
    const points = state.wires?.[match.id]?.points;
    if (!Array.isArray(points) || points.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    return { minX, maxX, minY, maxY };
  }
  if (match.kind === 'endpoint') {
    const points = state.wires?.[match.id]?.points;
    if (!Array.isArray(points) || points.length === 0) return null;
    const pt = match.side === 'A' ? points[0] : points[points.length - 1];
    if (!pt) return null;
    return { minX: pt.x, maxX: pt.x, minY: pt.y, maxY: pt.y };
  }
  if (match.kind === 'frame') {
    const frame = state.frames?.[match.id];
    if (!frame) return null;
    return {
      minX: frame.x,
      maxX: frame.x + frame.w,
      minY: frame.y,
      maxY: frame.y + frame.h
    };
  }
  return null;
}
