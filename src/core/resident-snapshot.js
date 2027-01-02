import { isSealedEvaluation, sealEvaluation } from './readonly-evaluation.js';

// Evaluation records include null-prototype dictionaries which structuredClone
// normalizes to ordinary objects. Preserve them and any shared subtrees.
export function clone(value, shareSealed = false, seen = new WeakMap()) {
  if (!value || typeof value !== 'object' || (shareSealed && isSealedEvaluation(value))) return value;
  if (seen.has(value)) return seen.get(value);
  const copy = Array.isArray(value) ? new Array(value.length)
    : Object.getPrototypeOf(value) === null ? Object.create(null) : { ...value };
  seen.set(value, copy);
  for (const key of Object.keys(value)) copy[key] = clone(value[key], shareSealed, seen);
  return copy;
}

export function ownSnapshot(value) {
  return isSealedEvaluation(value) ? value : sealEvaluation(clone(value, true));
}

export function exportDisplays(flat, displays, seal) {
  const copy = Object.create(null);
  if (displays) {
    for (let i = 0; i < flat.displayCount; i += 1) {
      const id = flat.displayIds[i];
      if (displays[id]) copy[id] = seal ? displays[id] : clone(displays[id]);
    }
  }
  return copy;
}
