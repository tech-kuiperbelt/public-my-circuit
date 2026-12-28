import { BDD } from './bdd.js';

// Construct one simultaneous output vector per input. A failed choice inside
// a multistable child is inconclusive and must never be used to prove UNSAT.
export function proveFeedback(root, resolver, graphFor, computeMeta, tarjan) {
  const exhausted = new Error('proof budget');
  const reserve = Math.floor(resolver.budget.remaining / 4);
  function charge() {
    if (resolver.budget.remaining <= reserve) throw exhausted;
    resolver.budget.remaining--;
  }
  const b = new BDD(charge);
  const cache = new Map();
  let serial = 0;
  function compile(graph, depth) {
    if (depth > resolver.limits.maxDepth) throw exhausted;
    if (cache.has(graph)) return cache.get(graph);
    const x = graph.xPorts.map(() => serial++);
    const inputs = x.map(i => b.variable(i));
    const values = [];
    function read(p) {
      if (p.kind === 'node') return values[p.node][p.pin];
      return p.kind === 'x' ? inputs[p.index] : p.value;
    }
    function evaluate(i) {
      charge();
      const node = graph.nodes[i];
      const args = node.inputs.map(read);
      if (node.kind === 'custom') {
        const child = compile(graphFor(node.definition, resolver), depth + 1);
        const map = new Map(child.x.map((v,j) => [v,args[j]]));
        return child.outputs.map(y => b.compose(y,map));
      }
      const [a,c] = args;
      switch (node.component.type) {
        case 'NOT': return [b.not(a)];
        case 'AND': return [b.and(a,c)];
        case 'OR': return [b.or(a,c)];
        case 'DELAY': return [a];
        case 'ROM': {
          let rows = Array.from({length:256}, (_,k) => {
            charge();
            return computeMeta(node, args.map((_,j) => (k >> j) & 1));
          });
          for (const test of args) {
            rows = rows.filter((_,k) => !(k%2)).map((row,k) =>
              row.map((v,j) => b.or(b.and(b.not(test),v),b.and(test,rows[2*k+1][j]))));
          }
          return rows[0];
        }
        default: throw exhausted;
      }
    }
    const plan = graph.plan;
    if (!plan || plan.fallback) throw exhausted;
    // Tarjan emits sinks first. Finish each SCC before exposing any of its
    // outputs to downstream consumers, including pins omitted from the cut.
    const cuts = new Map(plan.feedbackSccs.map(s => [s.nodes[0],s.feedback]));
    for (const group of tarjan(graph.nodes.length,graph.adj).sccs.reverse()) {
      const cut = cuts.get(group[0]);
      if (!cut) {
        values[group[0]] = evaluate(group[0]);
        continue;
      }
      const members = new Set(group);
      const order = plan.topoOrder.filter(i => members.has(i));
      const pins = new Map(cut.map(i => [i,new Set()]));
      for (const i of group) for (const p of graph.nodes[i].inputs) {
        if (p.kind === 'node' && pins.has(p.node)) pins.get(p.node).add(p.pin);
      }
      const bits = cut.flatMap(i => Array.from(pins.get(i),j => [i,j]));
      function step(seed) {
        for (const i of cut) values[i] = [];
        bits.forEach(([i,j],k) => { values[i][j] = seed[k]; });
        for (const i of order) values[i] = evaluate(i);
        const next = cut.map(evaluate);
        cut.forEach((i,k) => { values[i] = next[k]; });
        return bits.map(([i,j]) => values[i][j]);
      }
      // Cheap constructive proof for wide feedback before building a relation.
      let seed = bits.map(() => 0);
      let fixed = false;
      for (let t=0;t<8;t++) {
        const next = step(seed);
        if (next.every((y,k) => y === seed[k])) { fixed = true; break; }
        seed = next;
      }
      if (fixed) continue;
      const ids = bits.map(() => serial++);
      const vars = ids.map(i => b.variable(i));
      const next = step(vars);
      let relation = 1;
      for (let k=0;k<ids.length;k++) {
        const v = vars[k], y = next[k];
        relation = b.and(relation,b.or(b.and(v,y),b.and(b.not(v),b.not(y))));
      }
      if (b.exists(relation,new Set(ids)) !== 1) throw exhausted;
      // Choose zero wherever the remaining bits admit a completion.
      const choices = [];
      for (let k=0;k<ids.length;k++) {
        const zero = b.compose(relation,new Map([[ids[k],0]]));
        const pick = b.not(b.exists(zero,new Set(ids.slice(k+1))));
        choices.push(pick);
        relation = b.compose(relation,new Map([[ids[k],pick]]));
      }
      if (!step(choices).every((y,k) => y === choices[k])) throw exhausted;
    }
    const result = { x, outputs: graph.yDrivers.map(read) };
    cache.set(graph,result);
    return result;
  }
  try {
    compile(root,1);
    return true;
  } catch (error) {
    if (error === exhausted || error instanceof RangeError) return false;
    throw error;
  }
}
