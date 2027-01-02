import { createResidentRuntime } from '../core/resident-runtime.js';
import { cloneReadonlySnapshot } from '../core/readonly-evaluation.js';

export function createMainResident(topology) {
  // 主图纸常驻平坦 Arena 运行时（仅管理主图纸；封装草稿仍由 evaluateDraft 独立管理）。
  let runtime = null;
  let library = null;
  const packedCache = new Map();

  function invalidate() {
    runtime = null;
    library = null;
    packedCache.clear();
  }

  function ensure(app) {
    if (app.draft) return false;
    if (runtime && library === app.library) {
      return true;
    }
    if (!app.state || !app.evaluation || app.evaluation.ok !== true || !app.evaluation.pinValue) {
      return false;
    }
    const built = topology.get(app.state, app.library, false).built;
    const rt = createResidentRuntime(app.state, {
      definitions: app.library,
      initialEvaluation: app.evaluation,
      built,
      shareStaticTables: true,
      sealResult: true
    });
    if (!rt) return false;
    runtime = rt;
    library = app.library;
    packedCache.clear();
    return true;
  }

  function isActive(app) {
    return !app.draft && runtime !== null;
  }

  function materialize(app) {
    if (isActive(app)) {
      return runtime.materializeEvaluation();
    }
    return app.evaluation;
  }

  function captureSnapshot(app, state) {
    if (isActive(app) && runtime.status === 'stable') {
      const rootView = runtime.readLayerView([]);
      if (rootView) {
        const customIds = runtime.rootFlat.customIds;
        if (customIds.length === 0) {
          return { state: structuredClone(state), evaluation: rootView };
        }
        const internal = {};
        let allPacked = true;
        for (let i = 0; i < customIds.length; i += 1) {
          const id = customIds[i];
          const version = runtime.getTopCustomVersion(id);
          const cached = packedCache.get(id);
          if (cached && cached.version === version) {
            internal[id] = cached.packed;
            continue;
          }
          const packed = runtime.packTopCustomEntry(id);
          if (!packed) {
            allPacked = false;
            break;
          }
          Object.freeze(packed);
          packedCache.set(id, { version, packed });
          internal[id] = packed;
        }
        if (allPacked) {
          Object.freeze(internal);
          const compactEval = Object.freeze({ ...rootView, internal });
          return { state: structuredClone(state), evaluation: compactEval };
        }
      }
    }
    return cloneReadonlySnapshot({ state, evaluation: materialize(app) });
  }

  return {
    ensure,
    invalidate,
    isActive,
    materialize,
    captureSnapshot,
    readLayerView(app, path) {
      return isActive(app) ? runtime.readLayerView(path) : undefined;
    },
    getLayerVersion(app, path) {
      return isActive(app) ? runtime.getLayerVersion(path) : undefined;
    },
    // 调用方先 ensure，避免在运行时不可用时提前捕获历史或消耗调度输入。
    step(state, options) {
      return runtime.step(state, options);
    },
    advanceClock(clock, state, time, options) {
      return runtime.advanceClock(clock, state, time, options);
    }
  };
}
