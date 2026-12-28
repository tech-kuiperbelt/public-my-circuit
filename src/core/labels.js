// Optional drawing annotations. They never participate in connectivity or evaluation.
export const LABEL_MAX_LENGTH = 64;
export const DEFAULT_COMPONENT_LABEL_OFFSET = Object.freeze({ x: 0, y: -4 });
export const DEFAULT_WIRE_LABEL_OFFSET = DEFAULT_COMPONENT_LABEL_OFFSET;
export const DEFAULT_ENDPOINT_LABEL_OFFSET = Object.freeze({ x: 6, y: -6 });

export function isValidLabel(label) {
  return Boolean(label) && typeof label === 'object' &&
    typeof label.text === 'string' && label.text === label.text.trim() &&
    label.text.length > 0 && Array.from(label.text).length <= LABEL_MAX_LENGTH &&
    !/[\r\n\u2028\u2029]/u.test(label.text) &&
    Boolean(label.offset) && Number.isFinite(label.offset.x) && Number.isFinite(label.offset.y);
}

// null denotes deletion; undefined denotes invalid input.
export function normalizeLabel(text, offset) {
  if (typeof text !== 'string' || /[\r\n\u2028\u2029]/u.test(text)) return undefined;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const label = { text: trimmed, offset: offset && { x: offset.x, y: offset.y } };
  return isValidLabel(label) ? label : undefined;
}

export function labelObject(state, target) {
  if (target?.kind === 'component') return state.components?.[target.id] || null;
  if (target?.kind === 'wire') return state.wires?.[target.id] || null;
  if (target?.kind === 'endpoint' && (target.side === 'A' || target.side === 'B')) {
    const end = state.wires?.[target.id]?.[target.side === 'A' ? 'endA' : 'endB'];
    return end?.kind === 'free' ? end : null;
  }
  return null;
}

export function defaultLabelOffset(target) {
  return target.kind === 'component' ? DEFAULT_COMPONENT_LABEL_OFFSET
    : target.kind === 'wire' ? DEFAULT_WIRE_LABEL_OFFSET : DEFAULT_ENDPOINT_LABEL_OFFSET;
}

export function setObjectLabelCommand(state, target, text, offset) {
  const object = labelObject(state, target);
  if (!object) return { ok: false, reason: 'INVALID_LABEL_TARGET' };
  const label = normalizeLabel(text, offset ?? object.label?.offset ?? defaultLabelOffset(target));
  if (label === undefined) return { ok: false, reason: 'INVALID_LABEL' };
  if (JSON.stringify(object.label ?? null) === JSON.stringify(label)) {
    return { ok: true, state, geometryOnly: true };
  }
  const draft = JSON.parse(JSON.stringify(state));
  const destination = labelObject(draft, target);
  if (label === null) delete destination.label;
  else destination.label = label;
  return { ok: true, state: draft, geometryOnly: true };
}
