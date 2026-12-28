// 一次校验内共享的有序约简 BDD。句柄 0、1 为常量，变量编号越小越靠近根。
export class BDD {
  constructor(charge, limit = 250000) {
    this.charge = charge;
    this.limit = limit;
    this.nodes = [{ index: Infinity }, { index: Infinity }];
    this.unique = new Map();
    this.computed = new Map();
    this.negated = [1, 0];
  }

  node(index, low, high) {
    if (low === high) return low;
    const key = index + ':' + low + ':' + high;
    const found = this.unique.get(key);
    if (found !== undefined) return found;
    if (this.nodes.length - 2 >= this.limit) throw new RangeError('bdd_limit');
    this.charge();
    const id = this.nodes.length;
    this.nodes.push({ index, low, high });
    this.unique.set(key, id);
    return id;
  }

  variable(index) {
    return this.node(index, 0, 1);
  }

  not(a) {
    if (this.negated[a] !== undefined) return this.negated[a];
    this.charge();
    const { index, low, high } = this.nodes[a];
    const result = this.node(index, this.not(low), this.not(high));
    this.negated[a] = result;
    this.negated[result] = a;
    return result;
  }

  and(a, b) {
    return this.apply(0, a, b);
  }

  or(a, b) {
    return this.apply(1, a, b);
  }

  // absorbing 为吸收元；另一个常量必为单位元。
  apply(absorbing, a, b) {
    if (a === b || a === absorbing) return a;
    if (b === absorbing || this.negated[a] === b) return absorbing;
    if (a < 2) return b;
    if (b < 2) return a;
    if (a > b) [a, b] = [b, a];
    const key = absorbing + ':' + a + ':' + b;
    const found = this.computed.get(key);
    if (found !== undefined) return found;
    this.charge();
    const x = this.nodes[a];
    const y = this.nodes[b];
    const index = Math.min(x.index, y.index);
    const low = this.apply(absorbing, x.index === index ? x.low : a, y.index === index ? y.low : b);
    const high = this.apply(absorbing, x.index === index ? x.high : a, y.index === index ? y.high : b);
    const result = this.node(index, low, high);
    if (this.computed.size >= this.limit) this.computed.clear();
    this.computed.set(key, result);
    return result;
  }

  transform(root, combine) {
    const memo = new Map();
    const visit = (id) => {
      if (id < 2) return id;
      if (memo.has(id)) return memo.get(id);
      this.charge();
      const { index, low, high } = this.nodes[id];
      const result = combine(index, visit(low), visit(high));
      memo.set(id, result);
      return result;
    };
    return visit(root);
  }

  exists(root, indices) {
    if (!indices.size) return root;
    return this.transform(root, (index, low, high) =>
      indices.has(index) ? this.or(low, high) : this.node(index, low, high));
  }

  compose(root, replacements) {
    if (!replacements.size) return root;
    return this.transform(root, (index, low, high) => {
      if (low === high) return low;
      // 同时替换，不再遍历替换表达式。子树可能引入更早的变量，需重新排序。
      if (!replacements.has(index) && index < Math.min(this.nodes[low].index, this.nodes[high].index)) {
        return this.node(index, low, high);
      }
      const test = replacements.get(index) ?? this.variable(index);
      if (test < 2) return test ? high : low;
      return this.or(this.and(test, high), this.and(this.not(test), low));
    });
  }
}
