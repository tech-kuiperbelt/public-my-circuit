import { freezeTrustedNode, isSealedEvaluation } from './readonly-evaluation.js';

// Diagnostic-only Kosaraju SCC on active feedback nets (exact match with dynamic.js).
export function oscillatingFeedbackFromMap(built, lastChangedRound, startRound) {
  const adjacency = new Map();
  const reverse = new Map();
  const activeNets = [];
  function node(id) {
    if (!adjacency.has(id)) {
      adjacency.set(id, new Set());
      reverse.set(id, new Set());
    }
  }
  for (const net of built.nets) {
    const driver = net.driverPins[0];
    if (!driver || !(lastChangedRound.get(driver.componentId + ':' + driver.pinId) > startRound)) continue;
    const from = driver.componentId;
    node(from);
    const targets = net.pins.filter(pin => pin.dir === 'in').map(pin => pin.componentId);
    for (const to of targets) {
      node(to);
      adjacency.get(from).add(to);
      reverse.get(to).add(from);
    }
    activeNets.push({ id: net.id, from, targets });
  }
  const seen = new Set();
  const order = [];
  for (const root of adjacency.keys()) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack = [{ id: root, next: adjacency.get(root).values() }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = top.next.next();
      if (next.done) {
        order.push(top.id);
        stack.pop();
      } else if (!seen.has(next.value)) {
        seen.add(next.value);
        stack.push({ id: next.value, next: adjacency.get(next.value).values() });
      }
    }
  }
  const groups = new Map();
  const cyclic = new Set();
  const componentIds = [];
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const root = order[i];
    if (groups.has(root)) continue;
    const members = [];
    const stack = [root];
    groups.set(root, root);
    while (stack.length) {
      const id = stack.pop();
      members.push(id);
      for (const predecessor of reverse.get(id)) {
        if (!groups.has(predecessor)) {
          groups.set(predecessor, root);
          stack.push(predecessor);
        }
      }
    }
    if (members.length > 1 || adjacency.get(root).has(root)) {
      cyclic.add(root);
      for (const id of members) componentIds.push(id);
    }
  }
  const netIds = activeNets.filter(net => cyclic.has(groups.get(net.from)) &&
    net.targets.some(to => groups.get(to) === groups.get(net.from))).map(net => net.id);
  return { componentIds: componentIds.sort(), netIds: netIds.sort() };
}

export function compactFailure(result) {
  if (!result) return null;
  if (result.ok === true && (result.status === 'oscillating' || result.status === 'budget')) {
    return { ...result };
  }
  const compact = {
    status: result.status,
    reason: result.reason,
    pending: result.pending,
    stats: result.stats
  };
  if (result.failure) compact.failure = result.failure;
  return compact;
}

export function mergeEvalProfileNode(target, source) {
  if (!target) return source;
  const gateEvals = target.gateEvals + source.gateEvals;
  const timeMs = target.timeMs + source.timeMs;
  const transitions = target.transitions + source.transitions;
  const tChildren = target.children;
  const sChildren = source.children;
  if (!tChildren && !sChildren) return { gateEvals, timeMs, transitions };
  const children = {};
  if (tChildren) {
    for (const id of Object.keys(tChildren)) children[id] = tChildren[id];
  }
  if (sChildren) {
    for (const id of Object.keys(sChildren)) {
      children[id] = mergeEvalProfileNode(children[id], sChildren[id]);
    }
  }
  return { gateEvals, timeMs, transitions, children };
}

export function freezeEvalProfile(node) {
  if (!node || isSealedEvaluation(node)) return node;
  if (node.children) {
    for (const id of Object.keys(node.children)) {
      freezeEvalProfile(node.children[id]);
    }
    freezeTrustedNode(node.children);
  }
  return freezeTrustedNode(node);
}
