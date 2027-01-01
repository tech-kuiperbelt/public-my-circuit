// L3 音频状态收集与增量同步：纯函数收集（含自定义封装实例路径隔离），可独立在 Node 测试。
import { decodeToneState } from '../core/tone.js';
import { decodeBuzzerState } from '../core/buzzer.js';
import { definitionMap, getDefinition } from '../core/definition-source.js';

const MAX_NESTING_DEPTH = 32;
const EMPTY_AUDIO_ENTRIES = Object.freeze([]);
const EMPTY_DEP_CHECKS = Object.freeze([]);

// 按 definition.circuit.components 弱引用缓存每个定义在不同 definitionsMap 下的静态音频路径索引。
const definitionAudioCache = new WeakMap();

function writeDecodedTarget(component, pinValue, compId, voiceKey, targets) {
  if (component.type === 'TONE_GENERATOR') {
    const decoded = decodeToneState(component, pinValue, compId);
    targets.set(voiceKey, {
      enabled: decoded.enabled,
      note: decoded.note,
      tone: decoded.tone,
      gain: decoded.gain
    });
  } else if (component.type === 'BUZZER') {
    const decoded = decodeBuzzerState(component, pinValue, compId);
    targets.set(voiceKey, {
      kind: 'oscillator',
      enabled: decoded.enabled,
      frequency: decoded.frequency,
      waveform: decoded.waveform,
      gain: decoded.gain
    });
  }
}

function getCachedIndex(components, defMapKey) {
  const bucket = definitionAudioCache.get(components);
  if (!bucket) return null;
  if (defMapKey && typeof defMapKey === 'object') {
    return bucket.byMap.get(defMapKey) || null;
  }
  return defMapKey === null ? bucket.nullEntry : null;
}

function setCachedIndex(components, defMapKey, cacheEntry) {
  let bucket = definitionAudioCache.get(components);
  if (!bucket) {
    bucket = { byMap: new WeakMap(), nullEntry: null };
    definitionAudioCache.set(components, bucket);
  }
  if (defMapKey && typeof defMapKey === 'object') {
    bucket.byMap.set(defMapKey, cacheEntry);
  } else if (defMapKey === null) {
    bucket.nullEntry = cacheEntry;
  }
}

function isCacheEntryValid(cacheEntry, definitions) {
  const depChecks = cacheEntry.depChecks;
  for (let i = 0; i < depChecks.length; i++) {
    const check = depChecks[i];
    const curDef = getDefinition(definitions, check.defId);
    const curComponents = curDef && curDef.circuit ? (curDef.circuit.components || null) : null;
    if (curDef !== check.def || curComponents !== check.components) {
      return false;
    }
  }
  return true;
}

function buildDefinitionAudioIndex(def, definitions, defMapKey, ancestors) {
  const components = def && def.circuit ? def.circuit.components : null;
  if (!components) {
    return {
      entries: EMPTY_AUDIO_ENTRIES,
      depChecks: EMPTY_DEP_CHECKS,
      dynamicFallback: false,
      truncated: false
    };
  }

  const cached = getCachedIndex(components, defMapKey);
  if (cached && isCacheEntryValid(cached, definitions)) {
    return cached;
  }

  if (ancestors.has(components)) {
    return {
      entries: EMPTY_AUDIO_ENTRIES,
      depChecks: EMPTY_DEP_CHECKS,
      dynamicFallback: true,
      truncated: false
    };
  }

  if (ancestors.size >= MAX_NESTING_DEPTH) {
    return {
      entries: EMPTY_AUDIO_ENTRIES,
      depChecks: EMPTY_DEP_CHECKS,
      dynamicFallback: false,
      truncated: true
    };
  }

  ancestors.add(components);

  let entries = null;
  let depCheckMap = null;
  let dynamicFallback = false;
  let truncated = false;

  const recordDep = (depId, depDef, depComponents) => {
    if (!depCheckMap) depCheckMap = new Map();
    if (!depCheckMap.has(depId)) {
      depCheckMap.set(depId, { defId: depId, def: depDef, components: depComponents });
    }
  };

  for (const id of Object.keys(components)) {
    const component = components[id];
    if (!component) continue;

    if (component.type === 'TONE_GENERATOR' || component.type === 'BUZZER') {
      if (!entries) entries = [];
      entries.push({
        relPath: EMPTY_AUDIO_ENTRIES,
        stepDefIds: EMPTY_AUDIO_ENTRIES,
        relKey: id,
        compId: id,
        type: component.type,
        component
      });
    } else if (component.type === 'CUSTOM') {
      const childDefId = component.definitionId;
      if (typeof childDefId !== 'string' || !childDefId) continue;
      const childDef = getDefinition(definitions, childDefId);
      const childComponents = childDef && childDef.circuit ? (childDef.circuit.components || null) : null;
      recordDep(childDefId, childDef || null, childComponents);
      if (!childComponents) continue;

      const childIndex = buildDefinitionAudioIndex(childDef, definitions, defMapKey, ancestors);
      if (childIndex.dynamicFallback) {
        dynamicFallback = true;
      }
      if (childIndex.truncated) {
        truncated = true;
      }

      const childDeps = childIndex.depChecks;
      for (let i = 0; i < childDeps.length; i++) {
        const dep = childDeps[i];
        recordDep(dep.defId, dep.def, dep.components);
      }

      const childEntries = childIndex.entries;
      if (childEntries.length > 0) {
        for (let i = 0; i < childEntries.length; i++) {
          const childEntry = childEntries[i];
          if (childEntry.relPath.length + 1 >= MAX_NESTING_DEPTH) {
            continue;
          }
          if (!entries) entries = [];
          entries.push({
            relPath: [id, ...childEntry.relPath],
            stepDefIds: [childDefId, ...childEntry.stepDefIds],
            relKey: id + '/' + childEntry.relKey,
            compId: childEntry.compId,
            type: childEntry.type,
            component: childEntry.component
          });
        }
      }
    }
  }

  ancestors.delete(components);

  const result = {
    entries: entries ? Object.freeze(entries) : EMPTY_AUDIO_ENTRIES,
    depChecks: depCheckMap ? Object.freeze(Array.from(depCheckMap.values())) : EMPTY_DEP_CHECKS,
    dynamicFallback,
    truncated: false
  };

  if (!truncated || ancestors.size === 0) {
    setCachedIndex(components, defMapKey, result);
  } else {
    result.truncated = true;
  }

  return result;
}

function getDefinitionAudioIndex(def, definitions, defMapKey) {
  const components = def && def.circuit ? def.circuit.components : null;
  if (!components) {
    return {
      entries: EMPTY_AUDIO_ENTRIES,
      depChecks: EMPTY_DEP_CHECKS,
      dynamicFallback: false,
      truncated: false
    };
  }
  const cached = getCachedIndex(components, defMapKey);
  if (cached && isCacheEntryValid(cached, definitions)) {
    return cached;
  }
  return buildDefinitionAudioIndex(def, definitions, defMapKey, new Set());
}

function collectInto(state, evaluation, definitions, prefix, targets, depth) {
  if (!state || !state.components || !evaluation || depth > MAX_NESTING_DEPTH) {
    return;
  }
  const components = state.components;
  const pinValue = evaluation.pinValue;
  const internal = evaluation.internal;

  for (const id of Object.keys(components)) {
    const component = components[id];
    if (!component) continue;

    if (component.type === 'TONE_GENERATOR' || component.type === 'BUZZER') {
      const voiceKey = prefix ? (prefix + '/' + id) : id;
      writeDecodedTarget(component, pinValue, id, voiceKey, targets);
    } else if (component.type === 'CUSTOM' && internal && Object.prototype.hasOwnProperty.call(internal, id)) {
      const entry = internal[id];
      if (!entry) continue;
      const childEval = entry.evaluation || (entry.pinValue ? entry : null);
      if (!childEval) continue;
      const defId = entry.definitionId || component.definitionId;
      const def = getDefinition(definitions, defId);
      if (!def || !def.circuit) continue;
      const childPrefix = prefix ? (prefix + '/' + id) : id;
      collectInto(def.circuit, childEval, definitions, childPrefix, targets, depth + 1);
    }
  }
}

function collectIntoViaReadLayer(state, path, definitions, prefix, targets, depth, readLayer) {
  if (!state || !state.components || depth > MAX_NESTING_DEPTH) {
    return;
  }
  const layerEval = readLayer(path);
  if (!layerEval) return;
  const components = state.components;
  const pinValue = layerEval.pinValue;

  for (const id of Object.keys(components)) {
    const component = components[id];
    if (!component) continue;

    if (component.type === 'TONE_GENERATOR' || component.type === 'BUZZER') {
      if (pinValue) {
        const voiceKey = prefix ? (prefix + '/' + id) : id;
        writeDecodedTarget(component, pinValue, id, voiceKey, targets);
      }
    } else if (component.type === 'CUSTOM') {
      const def = getDefinition(definitions, component.definitionId);
      if (!def || !def.circuit) continue;
      const childPrefix = prefix ? (prefix + '/' + id) : id;
      collectIntoViaReadLayer(def.circuit, [...path, id], definitions, childPrefix, targets, depth + 1, readLayer);
    }
  }
}

export function collectToneTargets(state, evaluation, definitions, prefix = '', options = null) {
  const targets = new Map();
  if (!state || !state.components || !evaluation) {
    return targets;
  }

  const components = state.components;
  const pinValue = evaluation.pinValue;
  const internal = evaluation.internal;
  const readLayer = typeof options?.readLayer === 'function' ? options.readLayer : null;
  const defMapKey = definitionMap(definitions) || null;
  let validatedThisCall = null;

  for (const id of Object.keys(components)) {
    const component = components[id];
    if (!component) continue;

    if (component.type === 'TONE_GENERATOR' || component.type === 'BUZZER') {
      const voiceKey = prefix ? (prefix + '/' + id) : id;
      writeDecodedTarget(component, pinValue, id, voiceKey, targets);
    } else if (component.type === 'CUSTOM' && internal && Object.prototype.hasOwnProperty.call(internal, id)) {
      const entry = internal[id];
      if (!entry) continue;
      const childEval = entry.evaluation || (entry.pinValue ? entry : null);
      if (!childEval) continue;
      const defId = entry.definitionId || component.definitionId;
      const def = getDefinition(definitions, defId);
      if (!def || !def.circuit || !def.circuit.components) continue;
      const childPrefix = prefix ? (prefix + '/' + id) : id;

      let defIndex = validatedThisCall ? validatedThisCall.get(def.circuit.components) : null;
      if (!defIndex) {
        defIndex = getDefinitionAudioIndex(def, definitions, defMapKey);
        if (!validatedThisCall) validatedThisCall = new Map();
        validatedThisCall.set(def.circuit.components, defIndex);
      }

      if (defIndex.dynamicFallback) {
        collectInto(def.circuit, childEval, definitions, childPrefix, targets, 1);
        continue;
      }

      const audioEntries = defIndex.entries;
      if (audioEntries.length === 0) {
        continue;
      }

      let needsFallback = false;
      for (let i = 0; i < audioEntries.length; i++) {
        const audioEntry = audioEntries[i];
        const relPath = audioEntry.relPath;
        const stepDefIds = audioEntry.stepDefIds;
        let curEval = childEval;
        let missing = false;

        for (let step = 0; step < relPath.length; step++) {
          const curInternal = curEval.internal;
          const stepId = relPath[step];
          if (!curInternal || !Object.prototype.hasOwnProperty.call(curInternal, stepId)) {
            missing = true;
            break;
          }
          const stepEntry = curInternal[stepId];
          if (!stepEntry) {
            missing = true;
            break;
          }
          const nextEval = stepEntry.evaluation || (stepEntry.pinValue ? stepEntry : null);
          if (!nextEval) {
            missing = true;
            break;
          }
          if (stepEntry.definitionId && stepEntry.definitionId !== stepDefIds[step]) {
            needsFallback = true;
            break;
          }
          curEval = nextEval;
        }

        if (needsFallback) {
          break;
        }
        if (missing) {
          continue;
        }

        const voiceKey = childPrefix + '/' + audioEntry.relKey;
        writeDecodedTarget(audioEntry.component, curEval.pinValue, audioEntry.compId, voiceKey, targets);
      }

      if (needsFallback) {
        collectInto(def.circuit, childEval, definitions, childPrefix, targets, 1);
      }
    } else if (component.type === 'CUSTOM' && readLayer) {
      const def = getDefinition(definitions, component.definitionId);
      if (!def || !def.circuit || !def.circuit.components) continue;
      const childPrefix = prefix ? (prefix + '/' + id) : id;

      let defIndex = validatedThisCall ? validatedThisCall.get(def.circuit.components) : null;
      if (!defIndex) {
        defIndex = getDefinitionAudioIndex(def, definitions, defMapKey);
        if (!validatedThisCall) validatedThisCall = new Map();
        validatedThisCall.set(def.circuit.components, defIndex);
      }

      if (defIndex.dynamicFallback) {
        collectIntoViaReadLayer(def.circuit, [id], definitions, childPrefix, targets, 1, readLayer);
        continue;
      }

      const audioEntries = defIndex.entries;
      if (audioEntries.length === 0) {
        continue;
      }

      for (let i = 0; i < audioEntries.length; i++) {
        const audioEntry = audioEntries[i];
        const targetPath = audioEntry.relPath.length === 0 ? [id] : [id, ...audioEntry.relPath];
        const targetEval = readLayer(targetPath);
        if (targetEval?.pinValue) {
          const voiceKey = childPrefix + '/' + audioEntry.relKey;
          writeDecodedTarget(audioEntry.component, targetEval.pinValue, audioEntry.compId, voiceKey, targets);
        }
      }
    }
  }

  return targets;
}

export function createToneSynchronizer(audioEngine) {
  let hasLastSync = false;
  let lastState = null;
  let lastEvaluation = null;
  let lastDefinitions = null;
  let lastPaused = false;
  let lastActive = false;
  let lastReadLayer = null;

  function resetCache() {
    hasLastSync = false;
    lastState = null;
    lastEvaluation = null;
    lastDefinitions = null;
    lastPaused = false;
    lastActive = false;
    lastReadLayer = null;
  }

  function sync(context = {}) {
    const { state, evaluation, definitions, paused = false, active = true, readLayer } = context || {};
    if (!active || paused || !state || !evaluation) {
      resetCache();
      audioEngine.stopAll({ keepPreview: true });
      return;
    }
    const readLayerFn = typeof readLayer === 'function' ? readLayer : null;
    if (
      hasLastSync &&
      state === lastState &&
      evaluation === lastEvaluation &&
      definitions === lastDefinitions &&
      paused === lastPaused &&
      active === lastActive &&
      readLayerFn === lastReadLayer
    ) {
      return;
    }
    const targets = collectToneTargets(state, evaluation, definitions, '', readLayerFn ? { readLayer: readLayerFn } : null);
    audioEngine.syncVoices(targets);
    hasLastSync = true;
    lastState = state;
    lastEvaluation = evaluation;
    lastDefinitions = definitions;
    lastPaused = paused;
    lastActive = active;
    lastReadLayer = readLayerFn;
  }

  function stopAll(options) {
    resetCache();
    audioEngine.stopAll(options);
  }

  return { sync, stopAll };
}
