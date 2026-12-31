// 职责：由拓扑推导 net（并查集）。几何重叠永不产生连接。
import {
  PLUG4_BUS_PIN_ID,
  PLUG4_TYPE,
  componentPins,
  isPassivePin,
  plugMatingPairs
} from './geometry.js';
import { plugLaneReversed, wireWidth } from './band.js';

function createDsu(ids = []) {
  const parent = new Map();
  for (const id of ids) {
    parent.set(id, id);
  }

  function add(id) {
    if (!parent.has(id)) parent.set(id, id);
    return id;
  }

  function find(id) {
    let root = id;
    while (parent.get(root) !== root) {
      root = parent.get(root);
    }
    let current = id;
    while (parent.get(current) !== root) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  }

  function union(a, b) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) {
      parent.set(rootB, rootA);
    }
  }

  // 普通路径预注册导线，lane 路径允许连接时补注册节点。
  function unionNodes(a, b) {
    union(add(a), add(b));
  }

  return { add, find, union, unionNodes };
}

function pinDef(component, pinId, definitions) {
  const defs = componentPins(component, definitions);
  if (!defs) {
    return null;
  }
  for (const def of defs) {
    if (def.id === pinId) {
      return def;
    }
  }
  return null;
}

function comparePin(a, b) {
  if (a.componentId !== b.componentId) {
    return a.componentId < b.componentId ? -1 : 1;
  }
  if (a.pinId !== b.pinId) {
    return a.pinId < b.pinId ? -1 : 1;
  }
  return 0;
}

function compareString(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function collectDrivers(pins) {
  const driverPins = [];
  for (const pin of pins) {
    if (pin.dir === 'out') {
      driverPins.push({ componentId: pin.componentId, pinId: pin.pinId });
    }
  }
  return driverPins;
}

function barePinNet(componentId, def, reservedIds) {
  let id = 'pin:' + componentId + ':' + def.id;
  while (reservedIds.has(id)) id = '@' + id;
  reservedIds.add(id);
  const pins = [{ componentId, pinId: def.id, dir: def.dir }];
  return { id, wireIds: [], pins, driverPins: collectDrivers(pins) };
}

export function buildNets(state, options) {
  const definitions = options && options.definitions !== undefined
    ? options.definitions
    : undefined;
  const includeBarePins = Boolean(options && options.includeBarePins);
  if (Object.values(state.components || {}).some(component => component && component.type === PLUG4_TYPE)) {
    return buildLaneNets(state, definitions, includeBarePins, options?.insertedPlugIds);
  }
  const wireIds = Object.keys(state.wires).sort(compareString);
  const dsu = createDsu(wireIds);
  const pinsOnWire = new Map();
  for (const wireId of wireIds) {
    pinsOnWire.set(wireId, []);
  }

  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    const ends = [wire.endA, wire.endB];
    for (const end of ends) {
      if (!end) {
        continue;
      }
      if (end.kind === 'pin') {
        const component = state.components[end.componentId];
        if (!component) {
          continue;
        }
        const def = pinDef(component, end.pinId, definitions);
        if (!def) {
          continue;
        }
        pinsOnWire.get(wireId).push({
          componentId: end.componentId,
          pinId: end.pinId,
          dir: def.dir
        });
      } else if (end.kind === 'junction') {
        if (end.wireId && state.wires[end.wireId]) {
          dsu.union(wireId, end.wireId);
        }
      }
    }
  }

  const groups = new Map();
  for (const wireId of wireIds) {
    const root = dsu.find(wireId);
    if (!groups.has(root)) {
      groups.set(root, { wireIds: [], pins: [] });
    }
    const group = groups.get(root);
    group.wireIds.push(wireId);
    const pins = pinsOnWire.get(wireId);
    for (const pin of pins) {
      group.pins.push(pin);
    }
  }

  const nets = [];
  const netIdOfWire = {};
  const netIdOfPin = {};

  for (const group of groups.values()) {
    group.wireIds.sort(compareString);
    const id = group.wireIds[0];
    const seen = new Set();
    const pins = [];
    for (const pin of group.pins) {
      const key = pin.componentId + ':' + pin.pinId;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      pins.push(pin);
    }
    pins.sort(comparePin);

    const driverPins = collectDrivers(pins);

    for (const wireId of group.wireIds) {
      netIdOfWire[wireId] = id;
    }
    for (const pin of pins) {
      netIdOfPin[pin.componentId + ':' + pin.pinId] = id;
    }

    const net = {
      id,
      wireIds: group.wireIds,
      pins,
      driverPins
    };
    if (group.wireIds.length > 0 && wireWidth(state.wires[group.wireIds[0]]) === 4) {
      net.width = 4;
    }
    nets.push(net);
  }

  // 封装内部端口可能直接标注在未接线的裸 pin 上。只有调用方显式要求时
  // 才为裸 pin 建立 singleton net；Meta-only 顶层行为保持原样。
  if (includeBarePins) {
    // 普通网络 ID 均来自导线，裸脚还需避开未作为网络 ID 的导线编号。
    const reservedIds = new Set(wireIds);
    const componentIds = Object.keys(state.components).sort(compareString);
    for (const componentId of componentIds) {
      const component = state.components[componentId];
      const defs = componentPins(component, definitions);
      if (!defs) {
        continue;
      }
      for (const def of defs) {
        const key = componentId + ':' + def.id;
        if (Object.prototype.hasOwnProperty.call(netIdOfPin, key)) {
          continue;
        }
        const net = barePinNet(componentId, def, reservedIds);
        nets.push(net);
        netIdOfPin[key] = net.id;
      }
    }
  }

  nets.sort(function (a, b) {
    return compareString(a.id, b.id);
  });

  return { nets, netIdOfWire, netIdOfPin };
}

function wireNodeKey(wireId) {
  return 'wire:' + wireId;
}

function laneNodeKey(wireId, lane) {
  return 'lane:' + wireId + ':' + lane;
}

function plugNodeKey(componentId, lane) {
  return 'plug:' + componentId + ':' + lane;
}

// 含被动插头时，4 位线按 lane 拆成 4 条真实 1 位网络。
// 插头四个普通管脚只是对应 lane 的被动端子，不进入 pins/driverPins。
function buildLaneNets(state, definitions, includeBarePins, insertedPlugIds) {
  const wireIds = Object.keys(state.wires).sort(compareString);
  const componentIds = Object.keys(state.components).sort(compareString);
  const dsu = createDsu();

  function addWireNodes(wireId) {
    const wire = state.wires[wireId];
    dsu.add(wireNodeKey(wireId));
    if (wireWidth(wire) === 4) {
      for (let lane = 0; lane < 4; lane += 1) {
        dsu.add(laneNodeKey(wireId, lane));
      }
    }
  }
  for (const wireId of wireIds) addWireNodes(wireId);
  for (const componentId of componentIds) {
    const component = state.components[componentId];
    if (!component || component.type !== PLUG4_TYPE) continue;
    for (let lane = 0; lane < 4; lane += 1) {
      dsu.add(plugNodeKey(componentId, lane));
    }
  }

  // 导线端点的 page 连接：普通线/4 位线 junction，以及插头被动端口。
  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    const width = wireWidth(wire);
    const ends = [
      { side: 'A', end: wire.endA },
      { side: 'B', end: wire.endB }
    ];
    for (const item of ends) {
      const end = item.end;
      if (!end) continue;
      if (end.kind === 'junction') {
        const host = state.wires[end.wireId];
        if (!host) continue;
        const hostWidth = wireWidth(host);
        if (width === 4 && hostWidth === 4) {
          for (let lane = 0; lane < 4; lane += 1) {
            dsu.unionNodes(laneNodeKey(wireId, lane), laneNodeKey(end.wireId, lane));
          }
        } else if (width === 1 && hostWidth === 1) {
          dsu.unionNodes(wireNodeKey(wireId), wireNodeKey(end.wireId));
        }
        continue;
      }
      if (end.kind !== 'pin') continue;
      const component = state.components[end.componentId];
      if (!component) continue;
      const pin = pinDef(component, end.pinId, definitions);
      if (!pin || !isPassivePin(pin)) continue;
      if (component.type !== PLUG4_TYPE) continue;
      if (end.pinId === PLUG4_BUS_PIN_ID) {
        if (width !== 4) continue;
        const reversed = plugLaneReversed(component, wire, item.side, definitions);
        for (let lane = 0; lane < 4; lane += 1) {
          dsu.unionNodes(
            laneNodeKey(wireId, lane),
            plugNodeKey(end.componentId, reversed ? 3 - lane : lane)
          );
        }
      } else if (end.pinId.indexOf('bit') === 0) {
        const lane = Number(end.pinId.slice(3));
        if (Number.isInteger(lane) && lane >= 0 && lane < 4 && width === 1) {
          dsu.unionNodes(wireNodeKey(wireId), plugNodeKey(end.componentId, lane));
        }
      }
    }
  }

  // 普通 1 位线端点按 pin key 建索引，供插头直接插接元件管脚时并入同一网络。
  const pinWireNodeKeys = new Map();
  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    if (wireWidth(wire) !== 1) continue;
    for (const end of [wire.endA, wire.endB]) {
      if (!end || end.kind !== 'pin') continue;
      const key = end.componentId + ':' + end.pinId;
      if (!pinWireNodeKeys.has(key)) pinWireNodeKeys.set(key, []);
      pinWireNodeKeys.get(key).push(wireNodeKey(wireId));
    }
  }
  const directPinRecords = [];
  for (const componentId of componentIds) {
    const plug = state.components[componentId];
    if (!plug || plug.type !== PLUG4_TYPE) continue;
    for (const otherId of componentIds) {
      if (otherId === componentId) continue;
      const other = state.components[otherId];
      if (!other) continue;
      const pairs = plugMatingPairs(plug, other, definitions);
      if (pairs.length !== 4) continue;
      // Supply the main canvas from the same match that establishes connectivity.
      insertedPlugIds?.add(componentId);
      const otherPins = componentPins(other, definitions) || [];
      for (const pair of pairs) {
        const lane = Number(pair.plugPinId.slice(3));
        if (!Number.isInteger(lane) || lane < 0 || lane >= 4) continue;
        const node = plugNodeKey(componentId, lane);
        const key = otherId + ':' + pair.otherPinId;
        for (const wireNode of pinWireNodeKeys.get(key) || []) {
          dsu.unionNodes(node, wireNode);
        }
        const pin = otherPins.find(candidate => candidate.id === pair.otherPinId);
        if (pin) {
          directPinRecords.push({
            plugId: componentId,
            lane,
            otherId,
            pinId: pair.otherPinId,
            dir: pin.dir
          });
        }
      }
    }
  }

  // 按 DSU 根收集 wireIds、逻辑引脚与 lane 节点。
  const groups = new Map();
  function groupOf(root) {
    if (!groups.has(root)) {
      groups.set(root, {
        root,
        wireIds: new Set(),
        pins: new Map(),
        laneTokens: [],
        plugNodes: []
      });
    }
    return groups.get(root);
  }
  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    if (wireWidth(wire) === 4) {
      for (let lane = 0; lane < 4; lane += 1) {
        const root = dsu.find(laneNodeKey(wireId, lane));
        const group = groupOf(root);
        group.wireIds.add(wireId);
        group.laneTokens.push(wireId + ':lane' + lane);
      }
    } else {
      const root = dsu.find(wireNodeKey(wireId));
      groupOf(root).wireIds.add(wireId);
    }
  }
  for (const componentId of componentIds) {
    const component = state.components[componentId];
    if (!component || component.type !== PLUG4_TYPE) continue;
    for (let lane = 0; lane < 4; lane += 1) {
      const root = dsu.find(plugNodeKey(componentId, lane));
      groupOf(root).plugNodes.push({ componentId, lane });
    }
  }

  const pinOnWireRoot = new Map();
  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    const width = wireWidth(wire);
    if (width !== 1) continue;
    const root = dsu.find(wireNodeKey(wireId));
    for (const end of [wire.endA, wire.endB]) {
      if (!end || end.kind !== 'pin') continue;
      const component = state.components[end.componentId];
      if (!component) continue;
      const pin = pinDef(component, end.pinId, definitions);
      if (!pin || isPassivePin(pin)) continue;
      const key = end.componentId + ':' + end.pinId;
      const group = groupOf(root);
      if (!group.pins.has(key)) {
        group.pins.set(key, {
          componentId: end.componentId,
          pinId: end.pinId,
          dir: pin.dir
        });
      }
      pinOnWireRoot.set(key, root);
    }
  }
  const directPinRoots = new Map();
  for (const record of directPinRecords) {
    const root = dsu.find(plugNodeKey(record.plugId, record.lane));
    const group = groupOf(root);
    const key = record.otherId + ':' + record.pinId;
    if (!group.pins.has(key)) {
      group.pins.set(key, {
        componentId: record.otherId,
        pinId: record.pinId,
        dir: record.dir
      });
    }
    directPinRoots.set(key, root);
  }

  const nets = [];
  const netIdOfWire = {};
  const netIdOfPin = {};
  const netIdsOfWire = {};
  const netIdsOfPin = {};
  const netIdSet = new Set();

  // 先按根生成导线网络。
  const rootToNetId = new Map();
  const pendingNets = [];
  for (const group of groups.values()) {
    if (group.wireIds.size === 0 && group.pins.size === 0) continue;
    const sortedWireIds = Array.from(group.wireIds).sort(compareString);
    const pins = Array.from(group.pins.values()).sort(comparePin);
    let id;
    if (group.laneTokens.length > 0) {
      id = group.laneTokens.slice().sort(compareString)[0];
    } else if (sortedWireIds.length > 0) {
      id = sortedWireIds[0];
    } else {
      id = 'pin:' + pins[0].componentId + ':' + pins[0].pinId;
    }
    while (netIdSet.has(id)) id = '@' + id;
    netIdSet.add(id);
    const driverPins = collectDrivers(pins);
    const net = { id, wireIds: sortedWireIds, pins, driverPins };
    pendingNets.push(net);
    rootToNetId.set(group.root, id);
  }

  // 逻辑引脚直接映射到所在导线网络。
  for (const [key, root] of pinOnWireRoot.entries()) {
    const id = rootToNetId.get(root);
    if (id !== undefined) {
      netIdOfPin[key] = id;
      netIdsOfPin[key] = [id];
    }
  }
  for (const [key, root] of directPinRoots.entries()) {
    const id = rootToNetId.get(root);
    if (id !== undefined) {
      netIdOfPin[key] = id;
      netIdsOfPin[key] = [id];
    }
  }
  for (const wireId of wireIds) {
    const wire = state.wires[wireId];
    if (wireWidth(wire) === 4) {
      const ids = [];
      for (let lane = 0; lane < 4; lane += 1) {
        const id = rootToNetId.get(dsu.find(laneNodeKey(wireId, lane)));
        ids.push(id);
      }
      netIdsOfWire[wireId] = ids;
      if (ids[0] !== undefined) netIdOfWire[wireId] = ids[0];
    } else {
      const id = rootToNetId.get(dsu.find(wireNodeKey(wireId)));
      if (id !== undefined) {
        netIdOfWire[wireId] = id;
        netIdsOfWire[wireId] = [id];
      }
    }
  }
  // 插头引脚的连接查询映射：bitk 指向 lane 网络，bus 指向四条 lane 网络。
  for (const componentId of componentIds) {
    const component = state.components[componentId];
    if (!component || component.type !== PLUG4_TYPE) continue;
    const laneIds = [];
    for (let lane = 0; lane < 4; lane += 1) {
      const id = rootToNetId.get(dsu.find(plugNodeKey(componentId, lane)));
      laneIds.push(id);
      if (id !== undefined) {
        const key = componentId + ':bit' + lane;
        netIdOfPin[key] = id;
        netIdsOfPin[key] = [id];
      }
    }
    const busKey = componentId + ':' + PLUG4_BUS_PIN_ID;
    const definedLaneIds = laneIds.filter(id => id !== undefined);
    if (definedLaneIds.length > 0) {
      netIdOfPin[busKey] = definedLaneIds[0];
      netIdsOfPin[busKey] = definedLaneIds;
    }
  }

  // 未接线逻辑引脚的 singleton net（与旧行为一致），被动端子跳过。
  if (includeBarePins) {
    for (const componentId of componentIds) {
      const component = state.components[componentId];
      const pins = componentPins(component, definitions) || [];
      for (const pin of pins) {
        if (isPassivePin(pin)) continue;
        const key = componentId + ':' + pin.id;
        if (netIdOfPin[key] !== undefined) continue;
        // lane 路径只避开已分配的网络 ID。
        const net = barePinNet(componentId, pin, netIdSet);
        pendingNets.push(net);
        netIdOfPin[key] = net.id;
        netIdsOfPin[key] = [net.id];
      }
    }
  }

  // 补齐普通网络（没有 bus lane 的）的 netIdsOfWire/netIdsOfPin 别名。
  for (const net of pendingNets) nets.push(net);
  nets.sort(function (a, b) {
    return compareString(a.id, b.id);
  });
  return { nets, netIdOfWire, netIdOfPin, netIdsOfWire, netIdsOfPin };
}
