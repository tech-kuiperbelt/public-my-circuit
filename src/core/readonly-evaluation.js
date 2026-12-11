// App-owned runtime graphs may be shared only after this module seals every node.
// Bare L2 evaluation results and ordinary frozen objects retain their old contract.
const sealed = new WeakSet();
const object = value => value !== null && typeof value === 'object';
const objectConstructorSource = Function.prototype.toString.call(Object);
function plainPrototype(prototype) {
  if (prototype === null || prototype === Object.prototype) return true;
  // Each realm owns its Object.prototype; identity is not a plain-object test.
  if (Object.getPrototypeOf(prototype) !== null) return false;
  const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
  return typeof constructor === 'function' &&
    Function.prototype.toString.call(constructor) === objectConstructorSource;
}

export function isSealedEvaluation(value) {
  return object(value) && sealed.has(value);
}

// Fast-path primitive for engine-owned plain data nodes whose structure is
// guaranteed free of accessors, prototypes, functions, and cycles.
export function freezeTrustedNode(node) {
  if (!object(node) || sealed.has(node)) return node;
  Object.freeze(node);
  sealed.add(node);
  return node;
}

export function sealEvaluation(value) {
  if (!object(value) || sealed.has(value)) return value;
  const seen = new Set();
  const nodes = [];
  function visit(node) {
    if (typeof node === 'function') throw new TypeError('Evaluation cannot contain functions');
    if (!object(node) || sealed.has(node) || seen.has(node)) return;
    const prototype = Object.getPrototypeOf(node);
    if (!Array.isArray(node) && !plainPrototype(prototype)) {
      throw new TypeError('Evaluation must contain only plain objects and arrays');
    }
    seen.add(node);
    for (const key of Reflect.ownKeys(node)) {
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      if (!Object.hasOwn(descriptor, 'value')) throw new TypeError('Evaluation cannot contain accessors');
      visit(descriptor.value);
    }
    nodes.push(node);
  }
  visit(value);
  // Do not trust an externally frozen root: its children may still be mutable.
  for (const node of nodes) Object.freeze(node);
  for (const node of nodes) sealed.add(node);
  return value;
}

function clone(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

export function cloneReadonlySnapshot(snapshot) {
  if (!isSealedEvaluation(snapshot.evaluation)) return clone(snapshot);
  const { evaluation, ...rest } = snapshot;
  return { ...clone(rest), evaluation };
}
