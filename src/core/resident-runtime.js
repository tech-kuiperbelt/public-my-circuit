// Pure L2 resident flat-Arena simulation runtime.
// Zero DOM / Canvas / L3 imports; deterministic and bit-exact with evaluateDynamic.
import {
  GATE_KIND,
  SOURCE_KIND,
  compileCircuitTopology,
  compileFlatTopology
} from './definition-topology.js';
import { DEFAULT_DYNAMIC_LIMITS } from './dynamic.js';
import { sampleKeyboard, deviceData } from './device-transition.js';
import { stepDisplay } from './display.js';
import { applyControlState, controlsEqual, validateControlState } from './control-state.js';
import { freezeTrustedNode, isSealedEvaluation, sealEvaluation } from './readonly-evaluation.js';
import { romByteAt } from './rom.js';
import {
  hasRunningClock,
  reconcileClockRuntime
} from './clock.js';

const EMPTY_OBJECT = sealEvaluation({});
const EMPTY_ARRAY = sealEvaluation([]);
const ZERO_EVAL_PROFILE = freezeTrustedNode({ gateEvals: 0, timeMs: 0, transitions: 0 });
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const bit = value => value === 1 ? 1 : 0;
const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());

const STATUS_STABLE = 0;
const STATUS_OSCILLATING = 1;
const STATUS_BUDGET = 2;
const STATUS_ERROR = 3;
const STATUS_NAME = ['stable', 'oscillating', 'budget', 'error'];

const FB_NONE = 0;
const FB_INT32 = 1;
const FB_MULTI = 2;
const FB_STRING = 3;

const SHORT_INT32_LIMIT = 12;
const SHORT_MULTI_LIMIT = 8;

// Non-enumerable global symbol binding a live frozen root layer view to its
// version-guarded Arena reader. Invisible to JSON.stringify, Object.keys, spread,
// structuredClone, and deepStrictEqual, while remaining readable across iframe realms.
const LIVE_LAYER_READER_SYM = Symbol.for('my-circuit.liveLayerReader');

export function getLiveLayerReader(evaluation) {
  return (evaluation && typeof evaluation === 'object') ? evaluation[LIVE_LAYER_READER_SYM] : undefined;
}

function clone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function decodeRomHex(hex) {
  const bytes = new Uint8Array(256);
  for (let addr = 0; addr < 256; addr += 1) {
    bytes[addr] = romByteAt(hex, addr);
  }
  return bytes;
}

function normalizeLimits(limits) {
  if (!limits) return DEFAULT_DYNAMIC_LIMITS;
  const bounds = Object.assign({}, DEFAULT_DYNAMIC_LIMITS, limits);
  for (const key of Object.keys(DEFAULT_DYNAMIC_LIMITS)) {
    if (!Number.isFinite(bounds[key]) || bounds[key] < 0) {
      throw new Error('Invalid dynamic budget: ' + key);
    }
  }
  return bounds;
}

// Diagnostic-only Kosaraju SCC on active feedback nets (exact match with dynamic.js).
function oscillatingFeedbackFromMap(built, lastChangedRound, startRound) {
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

function compactFailure(result) {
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

function mergeEvalProfileNode(target, source) {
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

function freezeEvalProfile(node) {
  if (!node || isSealedEvaluation(node)) return node;
  if (node.children) {
    for (const id of Object.keys(node.children)) {
      freezeEvalProfile(node.children[id]);
    }
    freezeTrustedNode(node.children);
  }
  return freezeTrustedNode(node);
}

function hashInt32(x) {
  let h = (x | 0) ^ ((x >>> 16) | 0);
  h = Math.imul(h, 0x45d9f3b);
  h = h ^ (h >>> 16);
  return h >>> 0;
}

function hashWordSlice(words, start, len, pWords, pendingWords) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < pWords; i += 1) {
    h ^= pendingWords[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  for (let i = 0; i < len; i += 1) {
    h ^= words[start + i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createWorkFrame(maxGates, maxPins) {
  const gCap = Math.max(32, maxGates);
  const pCap = Math.max(32, maxPins);
  const pWordsCap = (gCap + 31) >>> 5;
  return {
    pendingWords: new Uint32Array(pWordsCap),
    frontier: new Int32Array(gCap),
    // Basic gate staged changes
    chgGateIdx: new Int32Array(gCap),
    chgGateVal: new Uint8Array(gCap),
    // Multi-output (ROM / KEYBOARD8) staged changes
    chgMultiPin: new Int32Array(Math.max(32, pCap)),
    chgMultiVal: new Uint8Array(Math.max(32, pCap)),
    chgMultiBit: new Int32Array(Math.max(32, pCap)),
    // Custom output port staged changes
    chgCustomOutPin: new Int32Array(Math.max(64, pCap)),
    chgCustomOutVal: new Uint8Array(Math.max(64, pCap)),
    chgCustomOutBit: new Int32Array(Math.max(64, pCap)),
    // Feedback lastChangedRound
    lcRound: new Int32Array(pCap),
    lcPins: new Int32Array(pCap),
    // Mode 1 (<= 32-bit) feedback history
    hist32: new Int32Array(64),
    ht32Cap: 128,
    ht32Mask: 127,
    ht32Keys: new Int32Array(128),
    ht32Vals: new Int32Array(128),
    ht32Stamp: new Uint32Array(128),
    ht32Epoch: 1,
    // Mode 2 (> 32-bit) feedback history
    histSlab: new Uint32Array(4096),
    histPrefix0: new Uint32Array(64),
    histPrefix1: new Uint32Array(64),
    histHash: new Uint32Array(64),
    htMultiCap: 128,
    htMultiMask: 127,
    htMultiHash: new Uint32Array(128),
    htMultiRound: new Int32Array(128),
    htMultiStamp: new Uint32Array(128),
    htMultiEpoch: 1
  };
}

function ensureFrameCapacities(frame, gateCount, pinCount) {
  const pWords = (gateCount + 31) >>> 5;
  if (frame.pendingWords.length < pWords) {
    frame.pendingWords = new Uint32Array(pWords);
  }
  if (frame.frontier.length < gateCount) {
    const cap = Math.max(gateCount, frame.frontier.length * 2);
    frame.frontier = new Int32Array(cap);
    frame.chgGateIdx = new Int32Array(cap);
    frame.chgGateVal = new Uint8Array(cap);
  }
  if (frame.lcRound.length < pinCount) {
    const cap = Math.max(pinCount, frame.lcRound.length * 2);
    frame.lcRound = new Int32Array(cap);
    frame.lcPins = new Int32Array(cap);
  }
}

function ensureMultiChangeCap(frame, needed) {
  if (needed <= frame.chgMultiPin.length) return;
  const cap = Math.max(needed, frame.chgMultiPin.length * 2);
  const p = new Int32Array(cap);
  p.set(frame.chgMultiPin);
  frame.chgMultiPin = p;
  const v = new Uint8Array(cap);
  v.set(frame.chgMultiVal);
  frame.chgMultiVal = v;
  const b = new Int32Array(cap);
  b.set(frame.chgMultiBit);
  frame.chgMultiBit = b;
}

function ensureCustomOutCap(frame, needed) {
  if (needed <= frame.chgCustomOutPin.length) return;
  const cap = Math.max(needed, frame.chgCustomOutPin.length * 2);
  const p = new Int32Array(cap);
  p.set(frame.chgCustomOutPin);
  frame.chgCustomOutPin = p;
  const v = new Uint8Array(cap);
  v.set(frame.chgCustomOutVal);
  frame.chgCustomOutVal = v;
  const b = new Int32Array(cap);
  b.set(frame.chgCustomOutBit);
  frame.chgCustomOutBit = b;
}

function ensureHist32Cap(frame, round) {
  if (round < frame.hist32.length) return;
  const next = new Int32Array(Math.max(round + 1, frame.hist32.length * 2));
  next.set(frame.hist32);
  frame.hist32 = next;
}

function rebuildHt32(frame, count, newCap) {
  frame.ht32Cap = newCap;
  frame.ht32Mask = newCap - 1;
  frame.ht32Keys = new Int32Array(newCap);
  frame.ht32Vals = new Int32Array(newCap);
  frame.ht32Stamp = new Uint32Array(newCap);
  frame.ht32Epoch = 1;
  const mask = frame.ht32Mask;
  const keys = frame.ht32Keys;
  const vals = frame.ht32Vals;
  const stamp = frame.ht32Stamp;
  const hist = frame.hist32;
  for (let r = 0; r < count; r += 1) {
    const k = hist[r];
    let slot = hashInt32(k) & mask;
    while (stamp[slot] === 1) slot = (slot + 1) & mask;
    stamp[slot] = 1;
    keys[slot] = k;
    vals[slot] = r;
  }
}

function ensureMultiHistCap(frame, round, wCount) {
  if (round >= frame.histPrefix0.length) {
    const nextCap = Math.max(round + 1, frame.histPrefix0.length * 2);
    const p0 = new Uint32Array(nextCap);
    p0.set(frame.histPrefix0);
    frame.histPrefix0 = p0;
    const p1 = new Uint32Array(nextCap);
    p1.set(frame.histPrefix1);
    frame.histPrefix1 = p1;
    const hh = new Uint32Array(nextCap);
    hh.set(frame.histHash);
    frame.histHash = hh;
  }
  const neededWords = (round + 1) * wCount;
  if (neededWords > frame.histSlab.length) {
    let nextLen = frame.histSlab.length;
    while (nextLen < neededWords) nextLen *= 2;
    const next = new Uint32Array(nextLen);
    next.set(frame.histSlab);
    frame.histSlab = next;
  }
}

function rebuildHtMulti(frame, count, newCap) {
  frame.htMultiCap = newCap;
  frame.htMultiMask = newCap - 1;
  frame.htMultiHash = new Uint32Array(newCap);
  frame.htMultiRound = new Int32Array(newCap);
  frame.htMultiStamp = new Uint32Array(newCap);
  frame.htMultiEpoch = 1;
  const mask = frame.htMultiMask;
  const hashes = frame.htMultiHash;
  const rounds = frame.htMultiRound;
  const stamp = frame.htMultiStamp;
  const histHash = frame.histHash;
  for (let r = 0; r < count; r += 1) {
    const h = histHash[r];
    let slot = h & mask;
    while (stamp[slot] === 1) slot = (slot + 1) & mask;
    stamp[slot] = 1;
    hashes[slot] = h;
    rounds[slot] = r;
  }
}

function activeMatrixRow(pinValues, pinBase, flat, dispId) {
  const oePin = flat.pinKeyToIdx.get(dispId + ':oe');
  if (oePin === undefined || !pinValues[pinBase + oePin]) return -1;
  let row = 0;
  for (let i = 0; i < 5; i += 1) {
    const p = flat.pinKeyToIdx.get(dispId + ':r' + i);
    if (p !== undefined) row |= pinValues[pinBase + p] << i;
  }
  return row;
}

function readPinMapFromArena(pinValues, pinBase, flat) {
  const pinValue = {};
  const pinKeys = flat.pinKeys;
  for (let i = 0; i < pinKeys.length; i += 1) {
    pinValue[pinKeys[i]] = pinValues[pinBase + i];
  }
  return pinValue;
}

export function createResidentRuntime(state, options) {
  const opts = options || {};
  const definitions = opts.definitions;
  const includeBarePins = opts.includeBarePins === true;
  const shareStaticTables = opts.shareStaticTables !== false;
  const sealResultDefault = opts.sealResult !== false;
  const defaultLimits = normalizeLimits(opts.limits);

  const rootCompiled = compileCircuitTopology(state, definitions, {
    includeBarePins,
    built: opts.built || null
  });
  if (!rootCompiled) return null;
  const rootFlat = compileFlatTopology(rootCompiled, definitions);
  if (!rootFlat) return null;

  // --- Phase 1: Discover instance tree (DFS pre-order) & compute exact Arena layout ---
  const instFlatList = [];
  const instDefList = [];
  const instDefIdList = [];
  const instCompIdList = [];
  const instParentList = [];
  const instChildSlotList = [];
  const instRecursiveList = [];
  const instMissingInitList = [];
  const instChildBaseList = [];
  const childInstIdList = [];
  const childOutBitStartList = [];

  const instPinBaseList = [];
  const instNetBaseList = [];
  const instExtBaseList = [];
  const instStateBitStartList = [];
  const instStateBitLenList = [];
  const instStateWordList = [];
  const instStateShiftList = [];
  const instStateMaskList = [];
  const instStateWordCountList = [];
  const instFeedbackModeList = [];

  let totalPins = 0;
  let totalNets = 0;
  let totalExtIns = 0;
  let bitCursor = 0;
  let maxDepth = 0;
  let maxGatesInAnyLayer = rootFlat.gateCount;
  let maxPinsInAnyLayer = rootFlat.pinCount;

  function layoutInstance(flat, def, defId, compId, parentIdx, childSlot, depth, defStack) {
    const instIdx = instFlatList.length;
    if (depth > maxDepth) maxDepth = depth;
    if (flat.gateCount > maxGatesInAnyLayer) maxGatesInAnyLayer = flat.gateCount;
    if (flat.pinCount > maxPinsInAnyLayer) maxPinsInAnyLayer = flat.pinCount;

    instFlatList.push(flat);
    instDefList.push(def);
    instDefIdList.push(defId);
    instCompIdList.push(compId);
    instParentList.push(parentIdx);
    instChildSlotList.push(childSlot);
    instRecursiveList.push(0);
    instMissingInitList.push(def && !def.initialEvaluation ? 1 : 0);

    instPinBaseList.push(totalPins);
    totalPins += flat.pinCount;
    instNetBaseList.push(totalNets);
    totalNets += flat.netCount;
    instExtBaseList.push(totalExtIns);
    totalExtIns += flat.extInCount;

    // Determine feedback mode & alignment before reserving local bits.
    let fbMode = FB_NONE;
    if (flat.hasFeedback) {
      if (flat.hasDeviceInSubtree || flat.hasRecursiveSubtree) {
        fbMode = FB_STRING;
      } else if (flat.feedbackTotalBits <= 32) {
        fbMode = FB_INT32;
        if ((bitCursor & 31) + flat.subtreeDynamicBits > 32) {
          bitCursor = (bitCursor + 31) & ~31;
        }
      } else {
        fbMode = FB_MULTI;
        bitCursor = (bitCursor + 31) & ~31;
      }
    }

    const stateBitStart = bitCursor;
    instStateBitStartList.push(stateBitStart);
    instStateBitLenList.push(0);
    instStateWordList.push(stateBitStart >>> 5);
    instStateShiftList.push(stateBitStart & 31);
    instStateMaskList.push(0);
    instStateWordCountList.push(0);
    instFeedbackModeList.push(fbMode);

    bitCursor += flat.localOutBits;

    const childCount = flat.customCount;
    const childBase = childInstIdList.length;
    instChildBaseList.push(childBase);
    for (let c = 0; c < childCount; c += 1) {
      childInstIdList.push(-1);
      childOutBitStartList.push(-1);
    }

    for (let c = 0; c < childCount; c += 1) {
      const cDefId = flat.customDefIds[c];
      const cDef = flat.customDefs[c];
      const cFlat = flat.customFlats[c];
      const cCompId = flat.customIds[c];
      const outCount = cFlat ? cFlat.outPortCount : (flat.customOutPinStart[c + 1] - flat.customOutPinStart[c]);

      childOutBitStartList[childBase + c] = bitCursor;
      bitCursor += outCount;

      if (!cFlat || defStack.has(cDefId)) {
        // Recursive or invalid child placeholder: does not recurse further.
        const stubIdx = instFlatList.length;
        instFlatList.push(null);
        instDefList.push(cDef);
        instDefIdList.push(cDefId);
        instCompIdList.push(cCompId);
        instParentList.push(instIdx);
        instChildSlotList.push(c);
        instRecursiveList.push(defStack.has(cDefId) ? 1 : 0);
        instMissingInitList.push(!cFlat ? 1 : 0);
        instPinBaseList.push(0);
        instNetBaseList.push(0);
        instExtBaseList.push(0);
        instStateBitStartList.push(bitCursor);
        instStateBitLenList.push(0);
        instStateWordList.push(0);
        instStateShiftList.push(0);
        instStateMaskList.push(0);
        instStateWordCountList.push(0);
        instFeedbackModeList.push(FB_NONE);
        instChildBaseList.push(0);
        childInstIdList[childBase + c] = stubIdx;
        continue;
      }

      defStack.add(cDefId);
      const childInst = layoutInstance(cFlat, cDef, cDefId, cCompId, instIdx, c, depth + 1, defStack);
      defStack.delete(cDefId);
      childInstIdList[childBase + c] = childInst;
    }

    if (fbMode === FB_MULTI) {
      bitCursor = (bitCursor + 31) & ~31;
      instStateWordCountList[instIdx] = (bitCursor >>> 5) - (stateBitStart >>> 5);
    }
    const bitLen = bitCursor - stateBitStart;
    instStateBitLenList[instIdx] = bitLen;
    if (fbMode === FB_INT32) {
      // If descendants caused padding that pushed bitLen + gateCount > 32, promote to FB_MULTI safely.
      if (bitLen + flat.gateCount > 32 || (stateBitStart & 31) + bitLen > 32) {
        instFeedbackModeList[instIdx] = FB_MULTI;
        // Not aligned at start: fall back to FB_STRING or re-check — actually FB_INT32 children
        // can only contain FB_NONE or FB_INT32 children with <=32 total bits, so if alignment
        // ever pushed bitLen > 32 - gateCount, use FB_STRING (never happens on mp3.json).
        instFeedbackModeList[instIdx] = FB_STRING;
      } else {
        instStateMaskList[instIdx] = bitLen === 32 ? 0xffffffff : ((1 << bitLen) - 1);
      }
    }
    return instIdx;
  }

  layoutInstance(rootFlat, null, null, null, -1, -1, 0, new Set());

  const instCount = instFlatList.length;
  const totalStateWords = Math.max(1, (bitCursor + 31) >>> 5);

  // --- Phase 2: Single-shot contiguous TypedArray Arena allocation ---
  const pinValues = new Uint8Array(totalPins);
  const netValues = new Uint8Array(totalNets);
  const extInValues = new Uint8Array(totalExtIns);
  const stateWords = new Uint32Array(totalStateWords);
  const instStats = new Int32Array(instCount * 6);
  const instVersion = new Uint32Array(instCount);

  const instPinBase = new Int32Array(instPinBaseList);
  const instNetBase = new Int32Array(instNetBaseList);
  const instExtBase = new Int32Array(instExtBaseList);
  const instChildBase = new Int32Array(instChildBaseList);
  const childInstIds = new Int32Array(childInstIdList);
  const childOutBitStart = new Int32Array(childOutBitStartList);
  const instStateBitStart = new Int32Array(instStateBitStartList);
  const instStateBitLen = new Int32Array(instStateBitLenList);
  const instStateWord = new Int32Array(instStateWordList);
  const instStateShift = new Int32Array(instStateShiftList);
  const instStateMask = new Uint32Array(instStateMaskList);
  const instStateWordCount = new Int32Array(instStateWordCountList);
  const instFeedbackMode = new Uint8Array(instFeedbackModeList);
  const instRecursive = new Uint8Array(instRecursiveList);
  const instMissingInit = new Uint8Array(instMissingInitList);

  // Per-instance sparse auxiliary state (zero memory when unused).
  const instControlState = new Map();
  const instDevices = new Map();
  const instDisplays = new Map();
  const instDisplayPrevRow = new Map();
  const instLastObservedEval = new Map();
  const instEvalProfile = new Map();
  const instRomBytes = new Map(); // instIdx -> { hex: string[], tables: Uint8Array[] }
  const instPendingOverride = new Map(); // instIdx -> Int32Array of gateIdx pending on next step

  // Lazy materialization cache (allocated only when materializeEvaluation is called)
  // plus inherited evaluation references (to preserve untouched initialEvaluation nodes,
  // including any evalProfile saved in definition.initialEvaluation).
  const instInheritedEval = new Array(instCount).fill(null);
  const instInheritedVersion = new Uint32Array(instCount);
  let matCache = null;
  let matVersion = null;
  let layerViewCache = null;
  let layerViewVersion = null;
  let versionClock = 1;

  // Depth-isolated reusable work frames.
  const frames = new Array(maxDepth + 1);
  for (let d = 0; d <= maxDepth; d += 1) {
    frames[d] = createWorkFrame(maxGatesInAnyLayer, maxPinsInAnyLayer);
  }

  // --- Undo Trail (reusable TypedArrays for exact O(changed) atomic rollback) ---
  let pinTrailPos = new Int32Array(2048);
  let pinTrailVal = new Uint8Array(2048);
  let pinTrailLen = 0;

  let netTrailPos = new Int32Array(2048);
  let netTrailVal = new Uint8Array(2048);
  let netTrailLen = 0;

  let extTrailPos = new Int32Array(1024);
  let extTrailVal = new Uint8Array(1024);
  let extTrailLen = 0;

  let bitTrailPos = new Int32Array(2048);
  let bitTrailLen = 0;

  let statTrailInst = new Int32Array(1024);
  let statTrailOld = new Int32Array(1024 * 6);
  let statTrailLen = 0;

  const auxTrail = []; // rare: devices/displays/controlState rollback entries

  let recordingTrail = false;

  function growPinTrail() {
    const cap = pinTrailPos.length * 2;
    const p = new Int32Array(cap);
    p.set(pinTrailPos);
    pinTrailPos = p;
    const v = new Uint8Array(cap);
    v.set(pinTrailVal);
    pinTrailVal = v;
  }

  function growNetTrail() {
    const cap = netTrailPos.length * 2;
    const p = new Int32Array(cap);
    p.set(netTrailPos);
    netTrailPos = p;
    const v = new Uint8Array(cap);
    v.set(netTrailVal);
    netTrailVal = v;
  }

  function growExtTrail() {
    const cap = extTrailPos.length * 2;
    const p = new Int32Array(cap);
    p.set(extTrailPos);
    extTrailPos = p;
    const v = new Uint8Array(cap);
    v.set(extTrailVal);
    extTrailVal = v;
  }

  function growBitTrail() {
    const p = new Int32Array(bitTrailPos.length * 2);
    p.set(bitTrailPos);
    bitTrailPos = p;
  }

  function growStatTrail() {
    const cap = statTrailInst.length * 2;
    const idx = new Int32Array(cap);
    idx.set(statTrailInst);
    statTrailInst = idx;
    const old = new Int32Array(cap * 6);
    old.set(statTrailOld);
    statTrailOld = old;
  }

  function writePin(pos, val) {
    const old = pinValues[pos];
    if (old === val) return false;
    if (recordingTrail) {
      if (pinTrailLen === pinTrailPos.length) growPinTrail();
      pinTrailPos[pinTrailLen] = pos;
      pinTrailVal[pinTrailLen] = old;
      pinTrailLen += 1;
    }
    pinValues[pos] = val;
    return true;
  }

  function writeNet(pos, val) {
    const old = netValues[pos];
    if (old === val) return;
    if (recordingTrail) {
      if (netTrailLen === netTrailPos.length) growNetTrail();
      netTrailPos[netTrailLen] = pos;
      netTrailVal[netTrailLen] = old;
      netTrailLen += 1;
    }
    netValues[pos] = val;
  }

  function writeExt(pos, val) {
    const old = extInValues[pos];
    if (old === val) return false;
    if (recordingTrail) {
      if (extTrailLen === extTrailPos.length) growExtTrail();
      extTrailPos[extTrailLen] = pos;
      extTrailVal[extTrailLen] = old;
      extTrailLen += 1;
    }
    extInValues[pos] = val;
    return true;
  }

  function writeStateBit(bitIdx, val) {
    const wi = bitIdx >>> 5;
    const mask = 1 << (bitIdx & 31);
    const cur = (stateWords[wi] & mask) !== 0 ? 1 : 0;
    if (cur === val) return;
    stateWords[wi] ^= mask;
    if (recordingTrail) {
      if (bitTrailLen === bitTrailPos.length) growBitTrail();
      bitTrailPos[bitTrailLen++] = bitIdx;
    }
  }

  function saveInstStatsToTrail(instIdx) {
    if (!recordingTrail) return;
    if (statTrailLen === statTrailInst.length) growStatTrail();
    statTrailInst[statTrailLen] = instIdx;
    const dst = statTrailLen * 6;
    const src = instIdx * 6;
    statTrailOld[dst] = instStats[src];
    statTrailOld[dst + 1] = instStats[src + 1];
    statTrailOld[dst + 2] = instStats[src + 2];
    statTrailOld[dst + 3] = instStats[src + 3];
    statTrailOld[dst + 4] = instStats[src + 4];
    statTrailOld[dst + 5] = instStats[src + 5];
    statTrailLen += 1;
  }

  function clearTrail() {
    pinTrailLen = 0;
    netTrailLen = 0;
    extTrailLen = 0;
    bitTrailLen = 0;
    statTrailLen = 0;
    auxTrail.length = 0;
  }

  function rollbackTo(pMark, nMark, eMark, bMark, sMark, aMark) {
    while (pinTrailLen > pMark) {
      pinTrailLen -= 1;
      pinValues[pinTrailPos[pinTrailLen]] = pinTrailVal[pinTrailLen];
    }
    while (netTrailLen > nMark) {
      netTrailLen -= 1;
      netValues[netTrailPos[netTrailLen]] = netTrailVal[netTrailLen];
    }
    while (extTrailLen > eMark) {
      extTrailLen -= 1;
      extInValues[extTrailPos[extTrailLen]] = extTrailVal[extTrailLen];
    }
    while (bitTrailLen > bMark) {
      bitTrailLen -= 1;
      const b = bitTrailPos[bitTrailLen];
      stateWords[b >>> 5] ^= (1 << (b & 31));
    }
    while (statTrailLen > sMark) {
      statTrailLen -= 1;
      const instIdx = statTrailInst[statTrailLen];
      const src = statTrailLen * 6;
      const dst = instIdx * 6;
      instStats[dst] = statTrailOld[src];
      instStats[dst + 1] = statTrailOld[src + 1];
      instStats[dst + 2] = statTrailOld[src + 2];
      instStats[dst + 3] = statTrailOld[src + 3];
      instStats[dst + 4] = statTrailOld[src + 4];
      instStats[dst + 5] = statTrailOld[src + 5];
      versionClock += 1;
      instVersion[instIdx] = versionClock;
    }
    while (auxTrail.length > aMark) {
      const entry = auxTrail.pop();
      if (entry.kind === 'dev') {
        if (entry.prev === undefined) instDevices.delete(entry.instIdx);
        else instDevices.set(entry.instIdx, entry.prev);
      } else if (entry.kind === 'disp') {
        if (entry.prev === undefined) instDisplays.delete(entry.instIdx);
        else instDisplays.set(entry.instIdx, entry.prev);
      } else if (entry.kind === 'dispRow') {
        if (entry.prev === undefined) instDisplayPrevRow.delete(entry.instIdx);
        else instDisplayPrevRow.set(entry.instIdx, entry.prev);
      } else if (entry.kind === 'ctrl') {
        if (entry.prev === undefined) instControlState.delete(entry.instIdx);
        else instControlState.set(entry.instIdx, entry.prev);
      } else if (entry.kind === 'prof') {
        if (entry.prev === undefined) instEvalProfile.delete(entry.instIdx);
        else instEvalProfile.set(entry.instIdx, entry.prev);
      }
    }
  }

  // Decode ROM tables for every instance that contains ROMs.
  function initRomTablesForInstance(instIdx, circuit) {
    const flat = instFlatList[instIdx];
    if (!flat || flat.romCount === 0) return;
    const hex = new Array(flat.romCount);
    const tables = new Array(flat.romCount);
    for (let r = 0; r < flat.romCount; r += 1) {
      const data = circuit.components[flat.romIds[r]].data;
      hex[r] = data;
      tables[r] = decodeRomHex(data);
    }
    instRomBytes.set(instIdx, { hex, tables });
  }

  for (let i = 0; i < instCount; i += 1) {
    const flat = instFlatList[i];
    if (!flat) continue;
    if (flat.romCount > 0) {
      initRomTablesForInstance(i, flat.compiled.circuit);
    }
  }

  // Runtime top-level state tracking.
  let currentState = state;
  let rootInitialized = false;
  let lastStatus = STATUS_STABLE;
  let lastCycle = null;
  let lastOscillation = null;
  let lastFailure = null;
  let lastDiagnosticEval = null; // Materialized evaluation when last step was non-stable
  let lastTrace = undefined;
  let lastEvalProfile = undefined;

  // --- Load an existing L2 evaluation tree into the Arena ---
  function loadInstanceFromEvaluation(instIdx, ev, circuitState, forceColdIfUnusable) {
    const flat = instFlatList[instIdx];
    if (!flat) return;
    const pinBase = instPinBase[instIdx];
    const netBase = instNetBase[instIdx];
    const extBase = instExtBase[instIdx];
    const stateStart = instStateBitStart[instIdx];
    const childBase = instChildBase[instIdx];

    const usable = Boolean(ev && ev.ok === true && ev.pinValue && ev.netValue);
    const pinKeys = flat.pinKeys;
    const netIds = flat.netIds;

    if (usable) {
      for (let i = 0; i < flat.pinCount; i += 1) {
        pinValues[pinBase + i] = bit(ev.pinValue[pinKeys[i]]);
      }
      for (let i = 0; i < flat.netCount; i += 1) {
        netValues[netBase + i] = bit(ev.netValue[netIds[i]]);
      }
      // Restore external input port values.
      const compiled = flat.compiled;
      for (let p = 0; p < flat.extInCount; p += 1) {
        const pre = compiled.externalBindings.get(flat.extInPortIds[p]);
        let val = 0;
        if (pre) {
          if (pre.pinKey !== null && own(ev.pinValue, pre.pinKey)) {
            val = bit(ev.pinValue[pre.pinKey]);
          } else if (pre.netId !== undefined && own(ev.netValue, pre.netId)) {
            val = bit(ev.netValue[pre.netId]);
          }
        }
        extInValues[extBase + p] = val;
      }
      // Restore stats.
      const st = ev.stats || {};
      const dst = instIdx * 6;
      instStats[dst] = st.rounds | 0;
      instStats[dst + 1] = st.gateEvals | 0;
      instStats[dst + 2] = st.events | 0;
      instStats[dst + 3] = st.outputChanges | 0;
      instStats[dst + 4] = st.peakPending | 0;
      instStats[dst + 5] = st.historyBytes | 0;
    } else {
      pinValues.fill(0, pinBase, pinBase + flat.pinCount);
      netValues.fill(0, netBase, netBase + flat.netCount);
      extInValues.fill(0, extBase, extBase + flat.extInCount);
      const dst = instIdx * 6;
      instStats.fill(0, dst, dst + 6);
    }

    // Restore devices & displays for this layer.
    if (flat.deviceCount > 0) {
      const devs = {};
      for (let i = 0; i < flat.deviceCount; i += 1) {
        const id = flat.deviceIds[i];
        const prevDev = usable && ev.componentTypes?.[id] === circuitState.components[id].type && ev.devices?.[id];
        if (flat.deviceIsKeyboard[i]) {
          devs[id] = prevDev
            ? { queue: prevDev.queue.slice(), prevAck: prevDev.prevAck }
            : { queue: [], prevAck: pinValues[pinBase + flat.deviceAckPin[i]] };
        } else {
          devs[id] = { mask: prevDev ? prevDev.mask : 0 };
        }
      }
      instDevices.set(instIdx, devs);
    } else {
      instDevices.delete(instIdx);
    }

    if (flat.displayCount > 0) {
      const disps = Object.create(null);
      const prevRows = new Int32Array(flat.displayCount).fill(-1);
      for (let i = 0; i < flat.displayCount; i += 1) {
        const id = flat.displayIds[i];
        const type = flat.displayTypes[i];
        const prevDisp = usable && ev.displays?.[id];
        if (prevDisp && prevDisp.type === type) {
          disps[id] = prevDisp;
          if (type === 'DOT_MATRIX_64x32') {
            prevRows[i] = activeMatrixRow(pinValues, pinBase, flat, id);
          }
        }
      }
      instDisplays.set(instIdx, disps);
      instDisplayPrevRow.set(instIdx, prevRows);
      if (usable) instLastObservedEval.set(instIdx, ev);
      else instLastObservedEval.delete(instIdx);
    } else {
      instDisplays.delete(instIdx);
      instDisplayPrevRow.delete(instIdx);
      instLastObservedEval.delete(instIdx);
    }
    if (usable && ev.evalProfile) {
      instEvalProfile.set(instIdx, ev.evalProfile);
    } else {
      instEvalProfile.delete(instIdx);
    }

    // Sync local gate & ROM bits into stateWords.
    for (let g = 0; g < flat.gateCount; g += 1) {
      const off = flat.gateStateBitOffset[g];
      if (off < 0) continue;
      const kind = flat.gateKind[g];
      if (kind === GATE_KIND.ROM) {
        const r = flat.gateRomIdx[g];
        const base = r * 8;
        for (let b = 0; b < 8; b += 1) {
          writeStateBit(stateStart + off + b, pinValues[pinBase + flat.romOutPins[base + b]]);
        }
      } else {
        writeStateBit(stateStart + off, pinValues[pinBase + flat.gateOutPin[g]]);
      }
    }

    // Check pending gates (if ev had pending or topology/drivers changed).
    const pendingList = [];
    const pendingSet = new Set();
    if (usable && Array.isArray(ev.pending)) {
      for (let i = 0; i < ev.pending.length; i += 1) {
        const g = flat.gateIdToIdx.get(ev.pending[i]);
        if (g !== undefined && !pendingSet.has(g)) {
          pendingSet.add(g);
          pendingList.push(g);
        }
      }
    }
    if (usable && ev.inputDrivers && ev.inputConnections) {
      const compiled = flat.compiled;
      const sameStatic = ev.inputDrivers === compiled.staticInputDrivers &&
        ev.inputConnections === compiled.staticInputConnections;
      if (!sameStatic) {
        for (let g = 0; g < flat.gateCount; g += 1) {
          if (pendingSet.has(g)) continue;
          for (let k = flat.gateInPinStart[g], end = flat.gateInPinStart[g + 1]; k < end; k += 1) {
            const key = pinKeys[flat.gateInPinList[k]];
            if (compiled.staticInputDrivers[key] !== ev.inputDrivers[key] ||
                compiled.staticInputConnections[key] !== ev.inputConnections[key]) {
              pendingSet.add(g);
              pendingList.push(g);
              break;
            }
          }
        }
      }
    }

    // Load custom children recursively.
    for (let c = 0; c < flat.customCount; c += 1) {
      const childInst = childInstIds[childBase + c];
      const childId = flat.customIds[c];
      const childComp = circuitState.components[childId];
      const childDef = flat.customDefs[c];
      const outStart = flat.customOutPinStart[c];
      const outEnd = flat.customOutPinStart[c + 1];
      const outBitBase = childOutBitStart[childBase + c];

      const inheritedEntry = usable && ev.internal ? ev.internal[childId] : null;
      const inherited = Boolean(
        inheritedEntry &&
        inheritedEntry.definitionId === flat.customDefIds[c] &&
        inheritedEntry.evaluation &&
        inheritedEntry.evaluation.ok === true &&
        inheritedEntry.evaluation.status === 'stable' &&
        Array.isArray(inheritedEntry.evaluation.pending) &&
        inheritedEntry.evaluation.pending.length === 0
      );
      if (inherited && inheritedEntry.controlState !== undefined) {
        instControlState.set(childInst, inheritedEntry.controlState);
      } else {
        instControlState.delete(childInst);
      }
      if (!controlsEqual(childComp && childComp.controlState, inherited ? inheritedEntry.controlState : undefined)) {
        const g = flat.customGateIdx[c];
        if (!pendingSet.has(g)) {
          pendingSet.add(g);
          pendingList.push(g);
        }
      }
      if (!inherited && usable) {
        const g = flat.customGateIdx[c];
        if (!pendingSet.has(g)) {
          pendingSet.add(g);
          pendingList.push(g);
        }
      }

      const childEval = inherited ? inheritedEntry.evaluation : (childDef ? childDef.initialEvaluation : null);
      if (instFlatList[childInst]) {
        loadInstanceFromEvaluation(childInst, childEval, childDef.circuit, true);
        // Sync child output port values to parent's pinValues if parent wasn't usable (cold init)
        // or verify outPort bits in stateWords.
        const childFlat = instFlatList[childInst];
        const cPinBase = instPinBase[childInst];
        const cNetBase = instNetBase[childInst];
        for (let j = 0; j < outEnd - outStart; j += 1) {
          let val;
          if (usable) {
            val = pinValues[pinBase + flat.customOutPinList[outStart + j]];
          } else {
            const opPin = childFlat.outPortPinIdx[j];
            const opNet = childFlat.outPortNetIdx[j];
            val = opPin >= 0 ? pinValues[cPinBase + opPin] : (opNet >= 0 ? netValues[cNetBase + opNet] : 0);
            pinValues[pinBase + flat.customOutPinList[outStart + j]] = val;
          }
          writeStateBit(outBitBase + j, val);
        }
      }
    }

    if (pendingList.length > 0) {
      pendingList.sort((a, b) => a - b);
      instPendingOverride.set(instIdx, new Int32Array(pendingList));
    } else {
      instPendingOverride.delete(instIdx);
    }

    versionClock += 1;
    instVersion[instIdx] = versionClock;
    if (usable && ev.status === 'stable') {
      instInheritedEval[instIdx] = ev;
      instInheritedVersion[instIdx] = versionClock;
    } else {
      instInheritedEval[instIdx] = null;
      instInheritedVersion[instIdx] = 0;
    }
    if (matCache) {
      if (usable && isSealedEvaluation(ev) && ev.status === 'stable') {
        matCache[instIdx] = ev;
        matVersion[instIdx] = versionClock;
      } else {
        matCache[instIdx] = null;
        matVersion[instIdx] = 0;
      }
    }
  }

  // Initialize cold state (load all child definitions' initialEvaluation into Arena).
  function initializeColdArena(rootState) {
    recordingTrail = false;
    clearTrail();
    instPendingOverride.clear();
    instControlState.clear();
    instEvalProfile.clear();
    instDisplayPrevRow.clear();
    instLastObservedEval.clear();
    pinValues.fill(0);
    netValues.fill(0);
    extInValues.fill(0);
    stateWords.fill(0);
    instStats.fill(0);
    instInheritedEval.fill(null);
    instInheritedVersion.fill(0);
    if (matCache) {
      matCache.fill(null);
      matVersion.fill(0);
    }
    if (layerViewCache) {
      layerViewCache.fill(null);
      layerViewVersion.fill(0);
    }
    loadInstanceFromEvaluation(0, null, rootState, true);
    // Apply root sources and nets so root pinValues/netValues match initial state before first step.
    applySourcesCold(0, rootState);
    rootInitialized = false;
    lastStatus = STATUS_STABLE;
    lastCycle = null;
    lastOscillation = null;
    lastFailure = null;
    lastDiagnosticEval = null;
    lastTrace = undefined;
    lastEvalProfile = undefined;
  }

  function applySourcesCold(instIdx, circuitState) {
    const flat = instFlatList[instIdx];
    const pinBase = instPinBase[instIdx];
    const netBase = instNetBase[instIdx];
    for (let s = 0; s < flat.sourceCount; s += 1) {
      const id = flat.sourceIds[s];
      const kind = flat.sourceKind[s];
      const comp = circuitState.components[id];
      const pStart = flat.sourceOutPinStart[s];
      if (kind === SOURCE_KIND.CONST1) {
        pinValues[pinBase + flat.sourceOutPinList[pStart]] = 1;
      } else if (kind === SOURCE_KIND.TOGGLE || kind === SOURCE_KIND.BUTTON || kind === SOURCE_KIND.CLOCK) {
        pinValues[pinBase + flat.sourceOutPinList[pStart]] = comp && comp.on ? 1 : 0;
      } else if (kind === SOURCE_KIND.TOGGLE4) {
        const bits = (comp && comp.bits) || [false, false, false, false];
        for (let b = 0; b < 4; b += 1) {
          pinValues[pinBase + flat.sourceOutPinList[pStart + b]] = bits[b] ? 1 : 0;
        }
      } else if (kind === SOURCE_KIND.GAMEPAD8) {
        const devs = instDevices.get(instIdx);
        const mask = devs && devs[id] ? devs[id].mask : 0;
        for (let b = 0; b < 8; b += 1) {
          pinValues[pinBase + flat.sourceOutPinList[pStart + b]] = (mask >>> b) & 1;
        }
      }
    }
    // Propagate all nets in this layer.
    for (let n = 0; n < flat.netCount; n += 1) {
      const dPin = flat.netDriverPin[n];
      const val = dPin >= 0 ? pinValues[pinBase + dPin] : 0;
      netValues[netBase + n] = val;
      for (let k = flat.netPinStart[n], end = flat.netPinStart[n + 1]; k < end; k += 1) {
        pinValues[pinBase + flat.netPinList[k]] = val;
      }
    }
  }

  // --- Exact string signature fallback (Mode 3: only when GAMEPAD8/KEYBOARD8 in feedback subtree) ---
  function buildSemanticSigFromArena(instIdx) {
    const flat = instFlatList[instIdx];
    const compiled = flat.compiled;
    const ids = compiled.ids;
    const comps = compiled.circuit.components;
    const pinBase = instPinBase[instIdx];
    const childBase = instChildBase[instIdx];
    const devs = instDevices.get(instIdx);
    let head = '';
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const type = comps[id].type;
      if (type === 'CUSTOM') {
        const c = flat.customIdToIdx.get(id);
        const childInst = childInstIds[childBase + c];
        const childFlat = instFlatList[childInst];
        const outStart = flat.customOutPinStart[c];
        const outEnd = flat.customOutPinStart[c + 1];
        let outVec = '';
        for (let j = outStart; j < outEnd; j += 1) {
          outVec += pinValues[pinBase + flat.customOutPinList[j]];
        }
        head += 'C' + outVec + '/' + buildSemanticSigFromArena(childInst);
      } else if (type === 'GAMEPAD8' || type === 'KEYBOARD8') {
        head += JSON.stringify(devs[id]);
      } else if (type === 'TOGGLE4') {
        const s = flat.sourceIdToIdx.get(id);
        const ps = flat.sourceOutPinStart[s];
        head += '' + pinValues[pinBase + flat.sourceOutPinList[ps]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 1]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 2]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 3]];
      } else if (type === 'ROM') {
        const r = flat.gateRomIdx[flat.gateIdToIdx.get(id)];
        const base = r * 8;
        let s8 = '';
        for (let b = 0; b < 8; b += 1) s8 += pinValues[pinBase + flat.romOutPins[base + b]];
        head += s8;
      } else if (flat.compiled.staticComponentTypes[id] &&
                 (type === 'NOT' || type === 'AND' || type === 'OR' || type === 'DELAY' ||
                  type === 'CONST1' || type === 'TOGGLE' || type === 'BUTTON' || type === 'CLOCK')) {
        const p = flat.pinKeyToIdx.get(id + ':out');
        head += pinValues[pinBase + p];
      } else {
        head += '-';
      }
    }
    return head + '|' + '0'.repeat(ids.length);
  }

  function buildRoundSigStringFromArena(instIdx, pendingMask, pendingWords, gateCount, hasEvents) {
    const flat = instFlatList[instIdx];
    const compiled = flat.compiled;
    const ids = compiled.ids;
    const comps = compiled.circuit.components;
    const pinBase = instPinBase[instIdx];
    const childBase = instChildBase[instIdx];
    const devs = instDevices.get(instIdx);
    let head = '';
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const type = comps[id].type;
      if (type === 'TOGGLE4') {
        const s = flat.sourceIdToIdx.get(id);
        const ps = flat.sourceOutPinStart[s];
        head += '' + pinValues[pinBase + flat.sourceOutPinList[ps]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 1]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 2]] +
          pinValues[pinBase + flat.sourceOutPinList[ps + 3]];
      } else if (type === 'ROM') {
        const r = flat.gateRomIdx[flat.gateIdToIdx.get(id)];
        const base = r * 8;
        let s8 = '';
        for (let b = 0; b < 8; b += 1) s8 += pinValues[pinBase + flat.romOutPins[base + b]];
        head += s8;
      } else if (type === 'NOT' || type === 'AND' || type === 'OR' || type === 'DELAY' ||
                 type === 'CONST1' || type === 'TOGGLE' || type === 'BUTTON' || type === 'CLOCK') {
        const p = flat.pinKeyToIdx.get(id + ':out');
        head += pinValues[pinBase + p];
      } else {
        head += '-';
      }
    }
    let sigPending = '|';
    for (let i = 0; i < ids.length; i += 1) {
      const g = flat.gateIdToIdx.get(ids[i]);
      if (g === undefined) {
        sigPending += '0';
      } else if (gateCount <= 32) {
        sigPending += ((pendingMask >>> g) & 1) ? '1' : '0';
      } else {
        sigPending += ((pendingWords[g >>> 5] >>> (g & 31)) & 1) ? '1' : '0';
      }
    }
    let sig = head + sigPending;
    if (flat.customCount > 0) {
      let sigCustom = '|';
      for (let c = 0; c < flat.customCount; c += 1) {
        if (c > 0) sigCustom += '|';
        const childInst = childInstIds[childBase + c];
        const outStart = flat.customOutPinStart[c];
        const outEnd = flat.customOutPinStart[c + 1];
        let outVec = '';
        for (let j = outStart; j < outEnd; j += 1) {
          outVec += pinValues[pinBase + flat.customOutPinList[j]];
        }
        sigCustom += outVec + '/' + buildSemanticSigFromArena(childInst);
      }
      sig += sigCustom;
    }
    if (devs) sig += JSON.stringify(Object.values(devs));
    if (hasEvents) sig += '!';
    return sig;
  }

  // --- Materialize a single instance (recursively) into standard L2 evaluation ---
  function materializeInstance(instIdx, seal, shareStatic, overrideInfo) {
    const flat = instFlatList[instIdx];
    const compiled = flat.compiled;
    const isStableOverride = !overrideInfo;

    if (isStableOverride && instInheritedVersion[instIdx] === instVersion[instIdx] && instInheritedEval[instIdx]) {
      const inherited = instInheritedEval[instIdx];
      if (seal && shareStatic && isSealedEvaluation(inherited)) {
        return inherited;
      }
      if (!seal) {
        return clone(inherited);
      }
      if (shareStatic) {
        return sealEvaluation(clone(inherited));
      }
    }

    if (isStableOverride && seal && shareStatic) {
      if (!matCache) {
        matCache = new Array(instCount).fill(null);
        matVersion = new Uint32Array(instCount);
      }
      if (matVersion[instIdx] === instVersion[instIdx] && matCache[instIdx]) {
        return matCache[instIdx];
      }
    }

    const pinBase = instPinBase[instIdx];
    const netBase = instNetBase[instIdx];
    const childBase = instChildBase[instIdx];

    let componentOutput;
    if (seal && flat.outCount === 0) {
      componentOutput = EMPTY_OBJECT;
    } else {
      componentOutput = {};
      const outIds = flat.outIds;
      const outPinIdx = flat.outPinIdx;
      for (let i = 0; i < flat.outCount; i += 1) {
        componentOutput[outIds[i]] = pinValues[pinBase + outPinIdx[i]];
      }
    }

    const pinValue = {};
    const pinKeys = flat.pinKeys;
    for (let i = 0; i < flat.pinCount; i += 1) {
      pinValue[pinKeys[i]] = pinValues[pinBase + i];
    }

    const netValue = {};
    const netIds = flat.netIds;
    for (let i = 0; i < flat.netCount; i += 1) {
      netValue[netIds[i]] = netValues[netBase + i];
    }

    let lampOn;
    if (seal && flat.lampCount === 0) {
      lampOn = EMPTY_OBJECT;
    } else {
      lampOn = {};
      const lampIds = flat.lampIds;
      const lampInPin = flat.lampInPin;
      for (let i = 0; i < flat.lampCount; i += 1) {
        lampOn[lampIds[i]] = pinValues[pinBase + lampInPin[i]] === 1;
      }
    }

    const componentTypes = shareStatic ? compiled.staticComponentTypes : { ...compiled.staticComponentTypes };
    const inputDrivers = shareStatic ? compiled.staticInputDrivers : { ...compiled.staticInputDrivers };
    const inputConnections = shareStatic ? compiled.staticInputConnections : { ...compiled.staticInputConnections };

    const stBase = instIdx * 6;
    const stats = {
      rounds: instStats[stBase],
      gateEvals: instStats[stBase + 1],
      events: instStats[stBase + 2],
      outputChanges: instStats[stBase + 3],
      peakPending: instStats[stBase + 4],
      historyBytes: instStats[stBase + 5],
      hasFeedback: flat.hasFeedback
    };

    const statusStr = overrideInfo ? overrideInfo.status : 'stable';
    const pendingArr = overrideInfo
      ? overrideInfo.pending
      : (seal ? EMPTY_ARRAY : []);

    const result = {
      ok: true,
      status: statusStr,
      componentOutput,
      componentTypes,
      pinValue,
      netValue,
      lampOn,
      inputDrivers,
      inputConnections,
      pending: pendingArr,
      stats
    };

    if (overrideInfo && overrideInfo.evalProfile) {
      result.evalProfile = overrideInfo.evalProfile;
    } else if (instEvalProfile.size > 0) {
      const ep = instEvalProfile.get(instIdx);
      if (ep) result.evalProfile = ep;
    }

    if (flat.deviceCount > 0) {
      const devs = instDevices.get(instIdx);
      const copy = {};
      for (let i = 0; i < flat.deviceCount; i += 1) {
        const id = flat.deviceIds[i];
        const d = devs[id];
        copy[id] = flat.deviceIsKeyboard[i]
          ? { queue: d.queue.slice(), prevAck: d.prevAck }
          : { mask: d.mask };
      }
      result.devices = copy;
    }

    if (flat.customCount > 0) {
      const internal = {};
      for (let c = 0; c < flat.customCount; c += 1) {
        const cid = flat.customIds[c];
        const childInst = childInstIds[childBase + c];
        const childEval = materializeInstance(childInst, seal, shareStatic, null);
        const entry = { definitionId: flat.customDefIds[c], evaluation: childEval };
        const cs = instControlState.get(childInst);
        if (cs !== undefined) entry.controlState = clone(cs);
        if (seal) {
          if (entry.controlState === undefined) freezeTrustedNode(entry);
          else sealEvaluation(entry);
        }
        internal[cid] = entry;
      }
      result.internal = internal;
    }

    if (flat.displayCount > 0) {
      const disps = instDisplays.get(instIdx);
      const copy = Object.create(null);
      if (disps) {
        for (let i = 0; i < flat.displayCount; i += 1) {
          const id = flat.displayIds[i];
          if (disps[id]) copy[id] = disps[id];
        }
      }
      result.displays = copy;
    }

    if (overrideInfo) {
      if (overrideInfo.failure) result.failure = overrideInfo.failure;
      if (overrideInfo.cycle) result.cycle = overrideInfo.cycle;
      if (overrideInfo.oscillation) result.oscillation = overrideInfo.oscillation;
      if (overrideInfo.trace) result.trace = overrideInfo.trace;
    }

    if (seal) {
      if (statusStr !== 'stable' || (overrideInfo && (overrideInfo.failure || overrideInfo.cycle || overrideInfo.trace || pendingArr.length > 0))) {
        return sealEvaluation(result);
      }
      freezeTrustedNode(result.componentOutput);
      freezeTrustedNode(result.pinValue);
      freezeTrustedNode(result.netValue);
      freezeTrustedNode(result.lampOn);
      freezeTrustedNode(result.stats);
      freezeTrustedNode(result.componentTypes);
      freezeTrustedNode(result.inputDrivers);
      freezeTrustedNode(result.inputConnections);
      freezeTrustedNode(result.pending);
      if (result.evalProfile) freezeEvalProfile(result.evalProfile);
      if (result.devices) sealEvaluation(result.devices);
      if (result.displays) sealEvaluation(result.displays);
      if (result.internal) freezeTrustedNode(result.internal);
      freezeTrustedNode(result);
      if (isStableOverride && shareStatic) {
        matCache[instIdx] = result;
        matVersion[instIdx] = instVersion[instIdx];
      }
    }

    return result;
  }

  // --- Display sampler helper (only instantiated when displayCount > 0) ---
  function createInstanceDisplaySampler(instIdx, flat, observe) {
    const pinBase = instPinBase[instIdx];
    const prevDisps = instDisplays.get(instIdx);
    const prevRows = instDisplayPrevRow.get(instIdx);
    const nextDisps = Object.create(null);
    const dirty = new Uint8Array(flat.displayCount);
    let dirtyAny = false;
    const rows = observe ? new Int32Array(flat.displayCount).fill(-1) : null;
    const prevEvalForObserver = instLastObservedEval.get(instIdx) || {};
    const observer = observe ? observe(prevEvalForObserver) : null;

    function sampleOne(dIdx, initial) {
      const id = flat.displayIds[dIdx];
      const type = flat.displayTypes[dIdx];
      const previous = initial ? (prevDisps && prevDisps[id]) : nextDisps[id];
      const inherited = previous && previous.type === type ? previous : undefined;
      const pinMap = readPinMapFromArena(pinValues, pinBase, flat);
      const next = stepDisplay(type, inherited, pinMap, id, undefined);
      nextDisps[id] = next;
      if (!observer || type !== 'DOT_MATRIX_64x32') return;
      const shift = Boolean(inherited && !inherited.prevSclk && next.prevSclk);
      const latch = Boolean(inherited && !inherited.prevLat && next.prevLat);
      const before = initial ? (inherited && prevRows ? prevRows[dIdx] : -1) : rows[dIdx];
      const row = activeMatrixRow(pinValues, pinBase, flat, id);
      rows[dIdx] = row;
      const refresh = row >= 0 && (row !== before || latch);
      if (shift || latch || refresh) {
        observer.sample(id, shift, latch, refresh ? row : -1, next.latchHi, next.latchLo);
      }
    }

    for (let i = 0; i < flat.displayCount; i += 1) sampleOne(i, true);
    if (recordingTrail) auxTrail.push({ kind: 'disp', instIdx, prev: prevDisps });
    instDisplays.set(instIdx, nextDisps);

    return {
      hasObserver: Boolean(observer),
      mark(dIdx) {
        dirty[dIdx] = 1;
        dirtyAny = true;
      },
      flush() {
        if (!dirtyAny) return;
        for (let i = 0; i < flat.displayCount; i += 1) {
          if (dirty[i]) {
            dirty[i] = 0;
            sampleOne(i, false);
          }
        }
        dirtyAny = false;
      },
      commitPrevRows() {
        const nextRows = new Int32Array(flat.displayCount).fill(-1);
        for (let i = 0; i < flat.displayCount; i += 1) {
          if (flat.displayTypes[i] === 'DOT_MATRIX_64x32') {
            nextRows[i] = activeMatrixRow(pinValues, pinBase, flat, flat.displayIds[i]);
          }
        }
        if (recordingTrail) auxTrail.push({ kind: 'dispRow', instIdx, prev: prevRows });
        instDisplayPrevRow.set(instIdx, nextRows);
      },
      finish(result) {
        if (observer) {
          observer.finish(result);
          instLastObservedEval.set(instIdx, result);
        }
      }
    };
  }

  // --- Core recursive flat-Arena evaluator ---
  // Returns { status, evalProfile?, failure?, diagnosticEval?, cycle?, oscillation?, trace? }
  // Wait: on the fast stable steady-state path (no profiling, no tracing, no failure),
  // returns a plain integer STATUS_STABLE (0) — ZERO object allocation!!
  let scratchFailure = null;
  let scratchDiagEval = null;
  let scratchProfile = null;
  let scratchCycle = null;
  let scratchOscillation = null;
  let scratchTrace = null;

  function evalInstance(
    instIdx,
    depth,
    parentPinBase,
    parentInPinList,
    parentInStart,
    limits,
    devEvents,
    controlState,
    displayObserver,
    profiling,
    tracing,
    sealForDiag,
    shareStaticForDiag,
    instancePath,
    defStack,
    initialPendingMask,
    initialPendingWords,
    isRootCold
  ) {
    const profileStart = profiling ? nowMs() : 0;
    if (instRecursive[instIdx]) {
      scratchFailure = {
        kind: 'recursive',
        reason: 'RECURSIVE_DEFINITION',
        path: instancePath
      };
      scratchDiagEval = {
        ok: false,
        reason: 'RECURSIVE_DEFINITION',
        detail: undefined,
        failure: scratchFailure
      };
      return STATUS_ERROR;
    }
    if (instMissingInit[instIdx]) {
      scratchFailure = {
        kind: 'definition',
        reason: 'INVALID_DEFINITION',
        detail: instDefIdList[instIdx] + ':initialEvaluation',
        path: instancePath
      };
      scratchDiagEval = {
        ok: false,
        reason: 'INVALID_DEFINITION',
        detail: scratchFailure.detail,
        failure: scratchFailure
      };
      return STATUS_ERROR;
    }

    const flat = instFlatList[instIdx];
    const gateCount = flat.gateCount;
    const pinCount = flat.pinCount;
    const pinBase = instPinBase[instIdx];
    const netBase = instNetBase[instIdx];
    const extBase = instExtBase[instIdx];
    const childBase = instChildBase[instIdx];
    const stateBitStart = instStateBitStart[instIdx];
    const smallGates = gateCount <= 32;
    const pWords = smallGates ? 1 : ((gateCount + 31) >>> 5);

    while (depth >= frames.length) {
      frames.push(createWorkFrame(maxGatesInAnyLayer, maxPinsInAnyLayer));
    }
    const frame = frames[depth];
    ensureFrameCapacities(frame, gateCount, pinCount);
    const pendingWords = frame.pendingWords;

    let pendingMask = 0;
    let pendingCount = 0;
    if (smallGates) {
      pendingMask = initialPendingMask | 0;
      if (pendingMask !== 0) {
        let m = pendingMask;
        while (m !== 0) {
          m &= m - 1;
          pendingCount += 1;
        }
      }
    } else {
      for (let w = 0; w < pWords; w += 1) {
        const word = initialPendingWords ? initialPendingWords[w] : 0;
        pendingWords[w] = word;
        if (word !== 0) {
          let m = word;
          while (m !== 0) {
            m &= m - 1;
            pendingCount += 1;
          }
        }
      }
    }

    // Seed any persisted pending override (e.g. from restoreFromEvaluation with non-empty pending or topology change).
    const overridePending = instPendingOverride.get(instIdx);
    if (overridePending) {
      instPendingOverride.delete(instIdx);
      for (let i = 0; i < overridePending.length; i += 1) {
        const g = overridePending[i];
        if (smallGates) {
          const bitG = 1 << g;
          if ((pendingMask & bitG) === 0) {
            pendingMask |= bitG;
            pendingCount += 1;
          }
        } else {
          const wi = g >>> 5;
          const bitG = 1 << (g & 31);
          if ((pendingWords[wi] & bitG) === 0) {
            pendingWords[wi] |= bitG;
            pendingCount += 1;
          }
        }
      }
    }

    // Apply controlState changes on this instance (if any).
    const prevCtrl = instControlState.get(instIdx);
    let effectiveCircuit = flat.compiled.circuit;
    if (controlState !== undefined || prevCtrl !== undefined) {
      const sameCtrl = controlsEqual(controlState, prevCtrl);
      if (controlState !== undefined) {
        effectiveCircuit = applyControlState(effectiveCircuit, controlState);
      }
      if (!sameCtrl) {
        if (recordingTrail) auxTrail.push({ kind: 'ctrl', instIdx, prev: prevCtrl });
        if (controlState === undefined) instControlState.delete(instIdx);
        else instControlState.set(instIdx, controlState);
        // Diff local sources under effectiveCircuit against Arena pinValues and schedule downstream gates.
        for (let s = 0; s < flat.sourceCount; s += 1) {
          const kind = flat.sourceKind[s];
          if (kind === SOURCE_KIND.CONST1 || kind === SOURCE_KIND.GAMEPAD8) continue;
          const comp = effectiveCircuit.components[flat.sourceIds[s]];
          const pStart = flat.sourceOutPinStart[s];
          if (kind === SOURCE_KIND.TOGGLE4) {
            const bits = comp.bits;
            for (let b = 0; b < 4; b += 1) {
              const dPin = flat.sourceOutPinList[pStart + b];
              const val = bits[b] ? 1 : 0;
              if (writePin(pinBase + dPin, val)) {
                for (let k = flat.pinNetStart[dPin], end = flat.pinNetStart[dPin + 1]; k < end; k += 1) {
                  writeNet(netBase + flat.pinNetList[k], val);
                }
                for (let k = flat.pinConsumerPinStart[dPin], end = flat.pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
                  writePin(pinBase + flat.pinConsumerPinList[k], val);
                }
                for (let k = flat.pinConsumerGateStart[dPin], end = flat.pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
                  const g = flat.pinConsumerGateList[k];
                  if (smallGates) {
                    const bg = 1 << g;
                    if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
                  } else {
                    const wi = g >>> 5;
                    const bg = 1 << (g & 31);
                    if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
                  }
                }
              }
            }
          } else {
            const dPin = flat.sourceOutPinList[pStart];
            const val = comp.on ? 1 : 0;
            if (writePin(pinBase + dPin, val)) {
              for (let k = flat.pinNetStart[dPin], end = flat.pinNetStart[dPin + 1]; k < end; k += 1) {
                writeNet(netBase + flat.pinNetList[k], val);
              }
              for (let k = flat.pinConsumerPinStart[dPin], end = flat.pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
                writePin(pinBase + flat.pinConsumerPinList[k], val);
              }
              for (let k = flat.pinConsumerGateStart[dPin], end = flat.pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
                const g = flat.pinConsumerGateList[k];
                if (smallGates) {
                  const bg = 1 << g;
                  if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
                } else {
                  const wi = g >>> 5;
                  const bg = 1 << (g & 31);
                  if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
                }
              }
            }
          }
        }
        // Check child controlState changes.
        for (let c = 0; c < flat.customCount; c += 1) {
          const cid = flat.customIds[c];
          const childInst = childInstIds[childBase + c];
          const desired = effectiveCircuit.components[cid].controlState;
          if (!controlsEqual(desired, instControlState.get(childInst))) {
            const g = flat.customGateIdx[c];
            if (smallGates) {
              const bg = 1 << g;
              if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
            } else {
              const wi = g >>> 5;
              const bg = 1 << (g & 31);
              if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
            }
          }
        }
      }
    }

    // Apply external input ports directly from parent Arena pinValues (zero allocation!).
    const extInCount = flat.extInCount;
    if (extInCount > 0 && parentInPinList !== null) {
      const extInNetIdx = flat.extInNetIdx;
      const extPinStart = flat.extInTargetPinStart;
      const extPinList = flat.extInTargetPinList;
      const extGateStart = flat.extInTargetGateStart;
      const extGateList = flat.extInTargetGateList;
      for (let p = 0; p < extInCount; p += 1) {
        const newVal = pinValues[parentPinBase + parentInPinList[parentInStart + p]];
        const extPos = extBase + p;
        if (extInValues[extPos] === newVal) continue;
        writeExt(extPos, newVal);
        const nIdx = extInNetIdx[p];
        if (nIdx >= 0) writeNet(netBase + nIdx, newVal);
        for (let k = extPinStart[p], end = extPinStart[p + 1]; k < end; k += 1) {
          writePin(pinBase + extPinList[k], newVal);
        }
        for (let k = extGateStart[p], end = extGateStart[p + 1]; k < end; k += 1) {
          const g = extGateList[k];
          if (smallGates) {
            const bg = 1 << g;
            if ((pendingMask & bg) === 0) {
              pendingMask |= bg;
              pendingCount += 1;
            }
          } else {
            const wi = g >>> 5;
            const bg = 1 << (g & 31);
            if ((pendingWords[wi] & bg) === 0) {
              pendingWords[wi] |= bg;
              pendingCount += 1;
            }
          }
        }
      }
    }

    // Apply deviceEvents (if any).
    let eventsByTarget = null;
    if (devEvents && devEvents.length > 0) {
      eventsByTarget = new Map();
      for (let i = 0; i < devEvents.length; i += 1) {
        const ev = devEvents[i];
        const targetId = ev.path[0];
        const restPath = ev.path.slice(1);
        let list = eventsByTarget.get(targetId);
        if (!list) {
          list = [];
          eventsByTarget.set(targetId, list);
        }
        list.push({ path: restPath, byte: ev.byte, mask: ev.mask });
        const g = flat.gateIdToIdx.get(targetId);
        if (g !== undefined) {
          if (smallGates) {
            const bg = 1 << g;
            if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
          } else {
            const wi = g >>> 5;
            const bg = 1 << (g & 31);
            if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
          }
        }
      }
      // Apply GAMEPAD8 mask events immediately before round 0 (exact match with dynamic.js).
      if (flat.deviceCount > 0) {
        const prevDevs = instDevices.get(instIdx);
        let nextDevs = null;
        for (let i = 0; i < flat.deviceCount; i += 1) {
          if (flat.deviceIsKeyboard[i]) continue;
          const id = flat.deviceIds[i];
          const evList = eventsByTarget.get(id);
          if (!evList || evList.length === 0) continue;
          const newMask = evList[evList.length - 1].mask;
          eventsByTarget.delete(id);
          if (!nextDevs) nextDevs = { ...prevDevs };
          nextDevs[id] = { mask: newMask };
          const dBase = i * 8;
          for (let b = 0; b < 8; b += 1) {
            const dPin = flat.deviceDataPins[dBase + b];
            const val = (newMask >>> b) & 1;
            if (writePin(pinBase + dPin, val)) {
              for (let k = flat.pinNetStart[dPin], end = flat.pinNetStart[dPin + 1]; k < end; k += 1) {
                writeNet(netBase + flat.pinNetList[k], val);
              }
              for (let k = flat.pinConsumerPinStart[dPin], end = flat.pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
                writePin(pinBase + flat.pinConsumerPinList[k], val);
              }
              for (let k = flat.pinConsumerGateStart[dPin], end = flat.pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
                const g = flat.pinConsumerGateList[k];
                if (smallGates) {
                  const bg = 1 << g;
                  if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
                } else {
                  const wi = g >>> 5;
                  const bg = 1 << (g & 31);
                  if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
                }
              }
            }
          }
        }
        if (nextDevs) {
          if (recordingTrail) auxTrail.push({ kind: 'dev', instIdx, prev: prevDevs });
          instDevices.set(instIdx, nextDevs);
        }
        if (eventsByTarget.size === 0) eventsByTarget = null;
      }
    }

    // If root cold start and keyboard exists, establish prevAck baseline.
    if (isRootCold && flat.deviceCount > 0) {
      const prevDevs = instDevices.get(instIdx);
      let nextDevs = null;
      for (let i = 0; i < flat.deviceCount; i += 1) {
        if (!flat.deviceIsKeyboard[i]) continue;
        const id = flat.deviceIds[i];
        const ackVal = pinValues[pinBase + flat.deviceAckPin[i]];
        if (prevDevs[id].prevAck !== ackVal) {
          if (!nextDevs) nextDevs = { ...prevDevs };
          nextDevs[id] = { queue: prevDevs[id].queue.slice(), prevAck: ackVal };
        }
      }
      if (nextDevs) {
        if (recordingTrail) auxTrail.push({ kind: 'dev', instIdx, prev: prevDevs });
        instDevices.set(instIdx, nextDevs);
      }
    }

    // Sample displays at initial boundary (only when displayCount > 0).
    const sampler = flat.displayCount > 0
      ? createInstanceDisplaySampler(instIdx, flat, displayObserver)
      : null;

    saveInstStatsToTrail(instIdx);

    // Fast path: nothing pending!
    if (pendingCount === 0) {
      const dst = instIdx * 6;
      instStats[dst] = 0;
      instStats[dst + 1] = 0;
      instStats[dst + 2] = 0;
      instStats[dst + 3] = 0;
      instStats[dst + 4] = 0;
      instStats[dst + 5] = 0;
      versionClock += 1;
      instVersion[instIdx] = versionClock;
      if (tracing) {
        scratchTrace = [{
          round: 0,
          pending: [],
          changed: [],
          componentOutput: buildTraceComponentOutput(instIdx, flat)
        }];
        if (flat.deviceCount > 0) scratchTrace[0].devices = { ...instDevices.get(instIdx) };
        if (flat.hasCustom || flat.hasRom || flat.deviceCount > 0) {
          scratchTrace[0].pinValue = readPinMapFromArena(pinValues, pinBase, flat);
        }
      }
      if (profiling) {
        const timeMs = Math.max(0, nowMs() - profileStart);
        const ep = (sealForDiag && timeMs === 0)
          ? ZERO_EVAL_PROFILE
          : { gateEvals: 0, timeMs, transitions: 0 };
        scratchProfile = ep;
        if (recordingTrail) auxTrail.push({ kind: 'prof', instIdx, prev: instEvalProfile.get(instIdx) });
        instEvalProfile.set(instIdx, ep);
      } else if (instEvalProfile.size > 0 && instEvalProfile.has(instIdx)) {
        if (recordingTrail) auxTrail.push({ kind: 'prof', instIdx, prev: instEvalProfile.get(instIdx) });
        instEvalProfile.delete(instIdx);
      }
      if (sampler) {
        sampler.commitPrevRows();
        if (sampler.hasObserver) {
          if (depth === 0) scratchDisplaySampler = sampler;
          else sampler.finish(materializeInstance(instIdx, sealForDiag, shareStaticForDiag, null));
        }
      }
      return STATUS_STABLE;
    }

    // --- Main BFS event-driven simulation loop ---
    const roundBudget = limits.roundBudget;
    const gateEvalBudget = limits.gateEvalBudget;
    const historyBudget = limits.historyBudget;
    const hasFeedback = flat.hasFeedback;
    const fbMode = instFeedbackMode[instIdx];
    const roundBaseBytes = flat.roundSignatureBaseBytes;
    const sWordIdx = instStateWord[instIdx];
    const sShift = instStateShift[instIdx];
    const sMask = instStateMask[instIdx];
    const sBitLen = instStateBitLen[instIdx];
    const sWordCount = instStateWordCount[instIdx];
    const multiStride = pWords + sWordCount;

    const gateKind = flat.gateKind;
    const gateInA = flat.gateInA;
    const gateInB = flat.gateInB;
    const gateOutPin = flat.gateOutPin;
    const gateStateBitOffset = flat.gateStateBitOffset;
    const gateCustomIdx = flat.gateCustomIdx;
    const gateRomIdx = flat.gateRomIdx;
    const gateDeviceIdx = flat.gateDeviceIdx;
    const pinNetStart = flat.pinNetStart;
    const pinNetList = flat.pinNetList;
    const pinConsumerPinStart = flat.pinConsumerPinStart;
    const pinConsumerPinList = flat.pinConsumerPinList;
    const pinConsumerGateStart = flat.pinConsumerGateStart;
    const pinConsumerGateList = flat.pinConsumerGateList;
    const pinConsumerDisplayStart = flat.pinConsumerDisplayStart;
    const pinConsumerDisplayList = flat.pinConsumerDisplayList;

    const frontier = frame.frontier;
    const chgGateIdx = frame.chgGateIdx;
    const chgGateVal = frame.chgGateVal;
    const lcRound = frame.lcRound;
    const lcPins = frame.lcPins;
    let lcLen = 0;

    let rounds = 0;
    let gateEvals = 0;
    let eventsCount = 0;
    let outputChanges = 0;
    let peakPending = 0;
    let historyBytes = 0;

    let totalGateEvals = 0;
    let transitions = 0;
    let childProfiles = null;

    let status = STATUS_STABLE;
    let cycle = null;
    let failure = null;

    // Feedback history state (reused per frame, O(1) epoch reset).
    let devHistoryMap = null;
    if (fbMode === FB_INT32) {
      frame.ht32Epoch += 1;
      if (frame.ht32Epoch === 0) {
        frame.ht32Stamp.fill(0);
        frame.ht32Epoch = 1;
      }
    } else if (fbMode === FB_MULTI) {
      frame.htMultiEpoch += 1;
      if (frame.htMultiEpoch === 0) {
        frame.htMultiStamp.fill(0);
        frame.htMultiEpoch = 1;
      }
    } else if (fbMode === FB_STRING) {
      devHistoryMap = new Map();
    }

    let trace = null;
    if (tracing) {
      trace = [];
      const initPending = extractSortedPendingIds(flat, pendingMask, pendingWords, smallGates, pWords);
      trace.push(makeTraceSnapshot(instIdx, flat, 0, initPending, []));
    }

    while (pendingCount > 0) {
      if (pendingCount > peakPending) peakPending = pendingCount;

      let startRound = -1;
      let roundSigBytes = roundBaseBytes;
      let sig32 = 0;
      let sigStr = null;
      let multiHash = 0;
      let multiP0 = 0;
      let multiP1 = 0;

      if (hasFeedback) {
        if (fbMode === FB_INT32) {
          const stateBits = (stateWords[sWordIdx] >>> sShift) & sMask;
          sig32 = (stateBits | (pendingMask << sBitLen)) | 0;
          if (eventsByTarget !== null) {
            // Rare: deviceEvents present in round 0 (+2 bytes for '!')
            roundSigBytes = roundBaseBytes + 2;
          }
          if (rounds <= SHORT_INT32_LIMIT) {
            const hist = frame.hist32;
            for (let i = 0; i < rounds; i += 1) {
              if (hist[i] === sig32) {
                startRound = i;
                break;
              }
            }
          } else {
            const mask = frame.ht32Mask;
            const keys = frame.ht32Keys;
            const vals = frame.ht32Vals;
            const stamp = frame.ht32Stamp;
            const epoch = frame.ht32Epoch;
            let slot = hashInt32(sig32) & mask;
            while (stamp[slot] === epoch) {
              if (keys[slot] === sig32) {
                startRound = vals[slot];
                break;
              }
              slot = (slot + 1) & mask;
            }
          }
        } else if (fbMode === FB_MULTI) {
          if (smallGates) pendingWords[0] = pendingMask >>> 0;
          multiP0 = pendingWords[0];
          multiP1 = sWordCount > 0 ? stateWords[sWordIdx] : 0;
          if (eventsByTarget !== null) roundSigBytes = roundBaseBytes + 2;

          if (rounds <= SHORT_MULTI_LIMIT) {
            const p0Arr = frame.histPrefix0;
            const p1Arr = frame.histPrefix1;
            const slab = frame.histSlab;
            for (let r = 0; r < rounds; r += 1) {
              if (p0Arr[r] !== multiP0 || p1Arr[r] !== multiP1) continue;
              const base = r * multiStride;
              let match = true;
              for (let i = 1; i < pWords; i += 1) {
                if (slab[base + i] !== pendingWords[i]) { match = false; break; }
              }
              if (match) {
                const sBase = base + pWords;
                for (let i = 1; i < sWordCount; i += 1) {
                  if (slab[sBase + i] !== stateWords[sWordIdx + i]) { match = false; break; }
                }
              }
              if (match) {
                startRound = r;
                break;
              }
            }
          } else {
            multiHash = hashWordSlice(stateWords, sWordIdx, sWordCount, pWords, pendingWords);
            const mask = frame.htMultiMask;
            const hashes = frame.htMultiHash;
            const rArr = frame.htMultiRound;
            const stamp = frame.htMultiStamp;
            const epoch = frame.htMultiEpoch;
            const slab = frame.histSlab;
            let slot = multiHash & mask;
            while (stamp[slot] === epoch) {
              if (hashes[slot] === multiHash) {
                const r = rArr[slot];
                const base = r * multiStride;
                let match = true;
                for (let i = 0; i < pWords; i += 1) {
                  if (slab[base + i] !== pendingWords[i]) { match = false; break; }
                }
                if (match) {
                  const sBase = base + pWords;
                  for (let i = 0; i < sWordCount; i += 1) {
                    if (slab[sBase + i] !== stateWords[sWordIdx + i]) { match = false; break; }
                  }
                }
                if (match) {
                  startRound = r;
                  break;
                }
              }
              slot = (slot + 1) & mask;
            }
          }
        } else {
          sigStr = buildRoundSigStringFromArena(instIdx, pendingMask, pendingWords, gateCount, eventsByTarget !== null);
          roundSigBytes = sigStr.length * 2;
          const prevRound = devHistoryMap.get(sigStr);
          if (prevRound !== undefined) startRound = prevRound;
        }
      }

      if (startRound >= 0) {
        status = STATUS_OSCILLATING;
        cycle = { startRound, period: rounds - startRound };
        break;
      }

      if (rounds >= roundBudget ||
          gateEvals + pendingCount > gateEvalBudget ||
          (hasFeedback && historyBytes + roundSigBytes > historyBudget)) {
        status = STATUS_BUDGET;
        break;
      }

      // Record feedback history.
      if (hasFeedback) {
        if (fbMode === FB_INT32) {
          ensureHist32Cap(frame, rounds);
          frame.hist32[rounds] = sig32;
          if (rounds === SHORT_INT32_LIMIT) {
            // Populate hash table from hist32[0..SHORT_INT32_LIMIT].
            const neededCap = 128;
            if (frame.ht32Cap < neededCap) {
              rebuildHt32(frame, rounds + 1, neededCap);
            } else {
              const mask = frame.ht32Mask;
              const keys = frame.ht32Keys;
              const vals = frame.ht32Vals;
              const stamp = frame.ht32Stamp;
              const epoch = frame.ht32Epoch;
              const hist = frame.hist32;
              for (let r = 0; r <= rounds; r += 1) {
                const k = hist[r];
                let slot = hashInt32(k) & mask;
                while (stamp[slot] === epoch) slot = (slot + 1) & mask;
                stamp[slot] = epoch;
                keys[slot] = k;
                vals[slot] = r;
              }
            }
          } else if (rounds > SHORT_INT32_LIMIT) {
            if ((rounds + 1) * 2 >= frame.ht32Cap) {
              rebuildHt32(frame, rounds + 1, frame.ht32Cap * 2);
            } else {
              const mask = frame.ht32Mask;
              const stamp = frame.ht32Stamp;
              const epoch = frame.ht32Epoch;
              let slot = hashInt32(sig32) & mask;
              while (stamp[slot] === epoch) slot = (slot + 1) & mask;
              stamp[slot] = epoch;
              frame.ht32Keys[slot] = sig32;
              frame.ht32Vals[slot] = rounds;
            }
          }
        } else if (fbMode === FB_MULTI) {
          ensureMultiHistCap(frame, rounds, multiStride);
          frame.histPrefix0[rounds] = multiP0;
          frame.histPrefix1[rounds] = multiP1;
          const base = rounds * multiStride;
          const slab = frame.histSlab;
          for (let i = 0; i < pWords; i += 1) slab[base + i] = pendingWords[i];
          if (sWordCount > 0) {
            const sDst = base + pWords;
            for (let i = 0; i < sWordCount; i += 1) {
              slab[sDst + i] = stateWords[sWordIdx + i];
            }
          }
          if (rounds === SHORT_MULTI_LIMIT) {
            // Hash all recorded rounds 0..SHORT_MULTI_LIMIT and insert into htMulti.
            const hh = frame.histHash;
            for (let r = 0; r <= rounds; r += 1) {
              const rb = r * multiStride;
              let h = 2166136261 >>> 0;
              for (let i = 0; i < multiStride; i += 1) {
                h ^= slab[rb + i];
                h = Math.imul(h, 16777619) >>> 0;
              }
              hh[r] = h;
            }
            const mask = frame.htMultiMask;
            const hashes = frame.htMultiHash;
            const rArr = frame.htMultiRound;
            const stamp = frame.htMultiStamp;
            const epoch = frame.htMultiEpoch;
            for (let r = 0; r <= rounds; r += 1) {
              const h = hh[r];
              let slot = h & mask;
              while (stamp[slot] === epoch) slot = (slot + 1) & mask;
              stamp[slot] = epoch;
              hashes[slot] = h;
              rArr[slot] = r;
            }
          } else if (rounds > SHORT_MULTI_LIMIT) {
            frame.histHash[rounds] = multiHash;
            if ((rounds + 1) * 2 >= frame.htMultiCap) {
              rebuildHtMulti(frame, rounds + 1, frame.htMultiCap * 2);
            } else {
              const mask = frame.htMultiMask;
              const stamp = frame.htMultiStamp;
              const epoch = frame.htMultiEpoch;
              let slot = multiHash & mask;
              while (stamp[slot] === epoch) slot = (slot + 1) & mask;
              stamp[slot] = epoch;
              frame.htMultiHash[slot] = multiHash;
              frame.htMultiRound[slot] = rounds;
            }
          }
        } else {
          devHistoryMap.set(sigStr, rounds);
        }
        historyBytes += roundSigBytes;
      }

      // Extract strictly sorted frontier gate indices (zero sort!).
      let frontierLen = 0;
      if (smallGates) {
        let m = pendingMask;
        while (m !== 0) {
          const lsb = m & -m;
          frontier[frontierLen++] = 31 - Math.clz32(lsb);
          m ^= lsb;
        }
      } else {
        for (let w = 0; w < pWords; w += 1) {
          let m = pendingWords[w];
          const base = w << 5;
          while (m !== 0) {
            const lsb = m & -m;
            frontier[frontierLen++] = base + (31 - Math.clz32(lsb));
            m ^= lsb;
          }
        }
      }

      // Frontier savepoint for exact sibling rollback if any custom child fails.
      const fpPin = pinTrailLen;
      const fpNet = netTrailLen;
      const fpExt = extTrailLen;
      const fpBit = bitTrailLen;
      const fpStat = statTrailLen;
      const fpAux = auxTrail.length;

      let chgGateLen = 0;
      let chgMultiLen = 0;
      let chgCustomOutLen = 0;
      let customEvalCount = 0;
      let changedCompCount = 0;
      let nextDevices = null;
      let traceChanged = tracing ? [] : null;

      // Evaluate every gate in frontier (all reads observe pre-round snapshot).
      for (let f = 0; f < frontierLen; f += 1) {
        const g = frontier[f];
        const kind = gateKind[g];

        if (kind <= GATE_KIND.OR) {
          let val;
          if (kind === GATE_KIND.NOT) {
            val = 1 - pinValues[pinBase + gateInA[g]];
          } else if (kind === GATE_KIND.DELAY) {
            val = pinValues[pinBase + gateInA[g]];
          } else if (kind === GATE_KIND.AND) {
            val = pinValues[pinBase + gateInA[g]] & pinValues[pinBase + gateInB[g]];
          } else {
            val = pinValues[pinBase + gateInA[g]] | pinValues[pinBase + gateInB[g]];
          }
          if (val !== pinValues[pinBase + gateOutPin[g]]) {
            chgGateIdx[chgGateLen] = g;
            chgGateVal[chgGateLen] = val;
            chgGateLen += 1;
            changedCompCount += 1;
            if (tracing) traceChanged.push(flat.gateIds[g]);
          }
          continue;
        }

        if (kind === GATE_KIND.CUSTOM) {
          const c = gateCustomIdx[g];
          const childInst = childInstIds[childBase + c];
          const cid = flat.customIds[c];
          const childDefId = flat.customDefIds[c];
          if (defStack.indexOf(childDefId) !== -1) {
            rollbackTo(fpPin, fpNet, fpExt, fpBit, fpStat, fpAux);
            failure = {
              kind: 'recursive',
              reason: 'RECURSIVE_DEFINITION',
              path: instancePath.concat(cid)
            };
            break;
          }
          const childComp = effectiveCircuit.components[cid];
          const childEvents = eventsByTarget ? eventsByTarget.get(cid) : undefined;
          defStack.push(childDefId);
          const childStatus = evalInstance(
            childInst,
            depth + 1,
            pinBase,
            flat.customInPinList,
            flat.customInPinStart[c],
            limits,
            childEvents,
            childComp ? childComp.controlState : undefined,
            displayObserver,
            profiling,
            false, // trace is single-layer only in dynamic.js
            sealForDiag,
            shareStaticForDiag,
            EMPTY_ARRAY,
            defStack,
            0,
            null,
            false
          );
          defStack.pop();

          if (childStatus !== STATUS_STABLE) {
            const childFail = scratchFailure;
            const childDiag = scratchDiagEval;
            rollbackTo(fpPin, fpNet, fpExt, fpBit, fpStat, fpAux);
            const nestedPath = childFail && Array.isArray(childFail.path) ? childFail.path : [];
            if (childStatus === STATUS_ERROR) {
              failure = {
                kind: 'definition',
                reason: childFail ? childFail.reason : 'INVALID_DEFINITION',
                detail: childFail ? childFail.detail : undefined,
                path: instancePath.concat(cid, nestedPath),
                inner: compactFailure(childDiag)
              };
            } else {
              failure = {
                kind: 'runtime',
                status: STATUS_NAME[childStatus],
                reason: childDiag ? childDiag.reason : undefined,
                path: instancePath.concat(cid, nestedPath),
                inner: compactFailure(childDiag)
              };
            }
            break;
          }

          customEvalCount += 1;
          if (profiling && scratchProfile) {
            totalGateEvals += scratchProfile.gateEvals;
            transitions += scratchProfile.transitions;
            if (!childProfiles) childProfiles = {};
            childProfiles[cid] = mergeEvalProfileNode(childProfiles[cid], scratchProfile);
          }

          // Read child's output ports and compare against parent's current pinValues.
          const childFlat = instFlatList[childInst];
          const cPinBase = instPinBase[childInst];
          const cNetBase = instNetBase[childInst];
          const outStart = flat.customOutPinStart[c];
          const outCount = flat.customOutPinStart[c + 1] - outStart;
          const outBitBase = childOutBitStart[childBase + c];
          const childOutPinIdx = childFlat.outPortPinIdx;
          const childOutNetIdx = childFlat.outPortNetIdx;
          const customOutPinList = flat.customOutPinList;
          let childChanged = false;
          for (let j = 0; j < outCount; j += 1) {
            const opPin = childOutPinIdx[j];
            const opNet = childOutNetIdx[j];
            const val = opPin >= 0
              ? pinValues[cPinBase + opPin]
              : (opNet >= 0 ? netValues[cNetBase + opNet] : 0);
            const parentPin = customOutPinList[outStart + j];
            if (pinValues[pinBase + parentPin] !== val) {
              ensureCustomOutCap(frame, chgCustomOutLen + 1);
              frame.chgCustomOutPin[chgCustomOutLen] = parentPin;
              frame.chgCustomOutVal[chgCustomOutLen] = val;
              frame.chgCustomOutBit[chgCustomOutLen] = outBitBase + j;
              chgCustomOutLen += 1;
              childChanged = true;
            }
          }
          if (childChanged) {
            changedCompCount += 1;
            if (tracing) traceChanged.push(cid);
          }
          continue;
        }

        if (kind === GATE_KIND.ROM) {
          const r = gateRomIdx[g];
          const romInfo = instRomBytes.get(instIdx);
          const inBase = r * 8;
          const romInPins = flat.romInPins;
          const addr =
            pinValues[pinBase + romInPins[inBase]] |
            (pinValues[pinBase + romInPins[inBase + 1]] << 1) |
            (pinValues[pinBase + romInPins[inBase + 2]] << 2) |
            (pinValues[pinBase + romInPins[inBase + 3]] << 3) |
            (pinValues[pinBase + romInPins[inBase + 4]] << 4) |
            (pinValues[pinBase + romInPins[inBase + 5]] << 5) |
            (pinValues[pinBase + romInPins[inBase + 6]] << 6) |
            (pinValues[pinBase + romInPins[inBase + 7]] << 7);
          const byte = romInfo.tables[r][addr];
          const romOutPins = flat.romOutPins;
          const bitBase = stateBitStart + gateStateBitOffset[g];
          let anyChanged = false;
          for (let b = 0; b < 8; b += 1) {
            const outPin = romOutPins[inBase + b];
            const nextBit = (byte >>> b) & 1;
            if (pinValues[pinBase + outPin] !== nextBit) {
              ensureMultiChangeCap(frame, chgMultiLen + 1);
              frame.chgMultiPin[chgMultiLen] = outPin;
              frame.chgMultiVal[chgMultiLen] = nextBit;
              frame.chgMultiBit[chgMultiLen] = bitBase + b;
              chgMultiLen += 1;
              anyChanged = true;
            }
          }
          if (anyChanged) {
            changedCompCount += 1;
            if (tracing) traceChanged.push(flat.gateIds[g]);
          }
          continue;
        }

        if (kind === GATE_KIND.KEYBOARD8) {
          const dIdx = gateDeviceIdx[g];
          const id = flat.deviceIds[dIdx];
          const devs = instDevices.get(instIdx);
          const kbEvents = eventsByTarget ? eventsByTarget.get(id) : undefined;
          const bytes = kbEvents ? kbEvents.map(e => e.byte) : undefined;
          const next = sampleKeyboard(
            devs[id],
            pinValues[pinBase + flat.deviceAckPin[dIdx]],
            pinValues[pinBase + flat.deviceClrPin[dIdx]],
            bytes
          );
          if (!nextDevices) nextDevices = { ...devs };
          nextDevices[id] = next;
          const word = deviceData(next) | (next.queue.length ? 256 : 0);
          const dBase = dIdx * 8;
          let anyChanged = false;
          for (let b = 0; b < 9; b += 1) {
            const outPin = b === 8 ? flat.deviceReadyPin[dIdx] : flat.deviceDataPins[dBase + b];
            const nextBit = (word >>> b) & 1;
            if (pinValues[pinBase + outPin] !== nextBit) {
              ensureMultiChangeCap(frame, chgMultiLen + 1);
              frame.chgMultiPin[chgMultiLen] = outPin;
              frame.chgMultiVal[chgMultiLen] = nextBit;
              frame.chgMultiBit[chgMultiLen] = -1;
              chgMultiLen += 1;
              anyChanged = true;
            }
          }
          if (anyChanged) {
            changedCompCount += 1;
            if (tracing) traceChanged.push(id);
          }
        }
      }

      if (failure) {
        status = failure.kind === 'runtime'
          ? (failure.status === 'oscillating' ? STATUS_OSCILLATING : STATUS_BUDGET)
          : STATUS_ERROR;
        break;
      }

      // Commit round!
      eventsByTarget = null;
      if (nextDevices) {
        if (recordingTrail) auxTrail.push({ kind: 'dev', instIdx, prev: instDevices.get(instIdx) });
        instDevices.set(instIdx, nextDevices);
      }

      if (smallGates) {
        pendingMask = 0;
      } else {
        for (let w = 0; w < pWords; w += 1) pendingWords[w] = 0;
      }
      pendingCount = 0;

      rounds += 1;
      gateEvals += frontierLen;
      eventsCount += frontierLen;
      outputChanges += changedCompCount;

      if (profiling) {
        totalGateEvals += frontierLen - customEvalCount;
        transitions += chgGateLen + chgMultiLen;
      }

      // Pass 1: Write all outputs & stateWords bits before publishing.
      for (let i = 0; i < chgGateLen; i += 1) {
        const g = chgGateIdx[i];
        const val = chgGateVal[i];
        writePin(pinBase + gateOutPin[g], val);
        writeStateBit(stateBitStart + gateStateBitOffset[g], val);
      }
      if (chgMultiLen > 0) {
        const mPin = frame.chgMultiPin;
        const mVal = frame.chgMultiVal;
        const mBit = frame.chgMultiBit;
        for (let i = 0; i < chgMultiLen; i += 1) {
          writePin(pinBase + mPin[i], mVal[i]);
          const sb = mBit[i];
          if (sb >= 0) writeStateBit(sb, mVal[i]);
        }
      }
      if (chgCustomOutLen > 0) {
        const cPin = frame.chgCustomOutPin;
        const cVal = frame.chgCustomOutVal;
        const cBit = frame.chgCustomOutBit;
        for (let i = 0; i < chgCustomOutLen; i += 1) {
          writePin(pinBase + cPin[i], cVal[i]);
          writeStateBit(cBit[i], cVal[i]);
        }
      }

      // Pass 2: Publish changed driver pins to nets, consumer pins, pending gates, displays.
      for (let i = 0; i < chgGateLen; i += 1) {
        const dPin = gateOutPin[chgGateIdx[i]];
        const val = chgGateVal[i];
        if (hasFeedback) {
          if (lcRound[dPin] === 0) lcPins[lcLen++] = dPin;
          lcRound[dPin] = rounds;
        }
        for (let k = pinNetStart[dPin], end = pinNetStart[dPin + 1]; k < end; k += 1) {
          writeNet(netBase + pinNetList[k], val);
        }
        for (let k = pinConsumerPinStart[dPin], end = pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
          writePin(pinBase + pinConsumerPinList[k], val);
        }
        for (let k = pinConsumerGateStart[dPin], end = pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
          const tg = pinConsumerGateList[k];
          if (smallGates) {
            const bg = 1 << tg;
            if ((pendingMask & bg) === 0) {
              pendingMask |= bg;
              pendingCount += 1;
            }
          } else {
            const wi = tg >>> 5;
            const bg = 1 << (tg & 31);
            if ((pendingWords[wi] & bg) === 0) {
              pendingWords[wi] |= bg;
              pendingCount += 1;
            }
          }
        }
        if (sampler) {
          for (let k = pinConsumerDisplayStart[dPin], end = pinConsumerDisplayStart[dPin + 1]; k < end; k += 1) {
            sampler.mark(pinConsumerDisplayList[k]);
          }
        }
      }

      if (chgMultiLen > 0) {
        const mPin = frame.chgMultiPin;
        const mVal = frame.chgMultiVal;
        for (let i = 0; i < chgMultiLen; i += 1) {
          const dPin = mPin[i];
          const val = mVal[i];
          if (hasFeedback) {
            if (lcRound[dPin] === 0) lcPins[lcLen++] = dPin;
            lcRound[dPin] = rounds;
          }
          for (let k = pinNetStart[dPin], end = pinNetStart[dPin + 1]; k < end; k += 1) {
            writeNet(netBase + pinNetList[k], val);
          }
          for (let k = pinConsumerPinStart[dPin], end = pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
            writePin(pinBase + pinConsumerPinList[k], val);
          }
          for (let k = pinConsumerGateStart[dPin], end = pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
            const tg = pinConsumerGateList[k];
            if (smallGates) {
              const bg = 1 << tg;
              if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
            } else {
              const wi = tg >>> 5;
              const bg = 1 << (tg & 31);
              if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
            }
          }
          if (sampler) {
            for (let k = pinConsumerDisplayStart[dPin], end = pinConsumerDisplayStart[dPin + 1]; k < end; k += 1) {
              sampler.mark(pinConsumerDisplayList[k]);
            }
          }
        }
      }

      if (chgCustomOutLen > 0) {
        const cPin = frame.chgCustomOutPin;
        const cVal = frame.chgCustomOutVal;
        for (let i = 0; i < chgCustomOutLen; i += 1) {
          const dPin = cPin[i];
          const val = cVal[i];
          if (hasFeedback) {
            if (lcRound[dPin] === 0) lcPins[lcLen++] = dPin;
            lcRound[dPin] = rounds;
          }
          for (let k = pinNetStart[dPin], end = pinNetStart[dPin + 1]; k < end; k += 1) {
            writeNet(netBase + pinNetList[k], val);
          }
          for (let k = pinConsumerPinStart[dPin], end = pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
            writePin(pinBase + pinConsumerPinList[k], val);
          }
          for (let k = pinConsumerGateStart[dPin], end = pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
            const tg = pinConsumerGateList[k];
            if (smallGates) {
              const bg = 1 << tg;
              if ((pendingMask & bg) === 0) { pendingMask |= bg; pendingCount += 1; }
            } else {
              const wi = tg >>> 5;
              const bg = 1 << (tg & 31);
              if ((pendingWords[wi] & bg) === 0) { pendingWords[wi] |= bg; pendingCount += 1; }
            }
          }
          if (sampler) {
            for (let k = pinConsumerDisplayStart[dPin], end = pinConsumerDisplayStart[dPin + 1]; k < end; k += 1) {
              sampler.mark(pinConsumerDisplayList[k]);
            }
          }
        }
      }

      if (sampler) sampler.flush();
      if (tracing) {
        const fIds = new Array(frontierLen);
        for (let i = 0; i < frontierLen; i += 1) fIds[i] = flat.gateIds[frontier[i]];
        trace.push(makeTraceSnapshot(instIdx, flat, rounds, fIds, traceChanged));
      }
    }

    // Write stats & bump version.
    const dst = instIdx * 6;
    instStats[dst] = rounds;
    instStats[dst + 1] = gateEvals;
    instStats[dst + 2] = eventsCount;
    instStats[dst + 3] = outputChanges;
    instStats[dst + 4] = peakPending;
    instStats[dst + 5] = historyBytes;
    versionClock += 1;
    instVersion[instIdx] = versionClock;

    let evalProfile = null;
    if (profiling) {
      const timeMs = Math.max(0, nowMs() - profileStart);
      evalProfile = childProfiles
        ? { gateEvals: totalGateEvals, timeMs, transitions, children: childProfiles }
        : (sealForDiag && totalGateEvals === 0 && timeMs === 0
          ? ZERO_EVAL_PROFILE
          : { gateEvals: totalGateEvals, timeMs, transitions });
      scratchProfile = evalProfile;
      if (recordingTrail) auxTrail.push({ kind: 'prof', instIdx, prev: instEvalProfile.get(instIdx) });
      instEvalProfile.set(instIdx, evalProfile);
    } else if (instEvalProfile.size > 0 && instEvalProfile.has(instIdx)) {
      if (recordingTrail) auxTrail.push({ kind: 'prof', instIdx, prev: instEvalProfile.get(instIdx) });
      instEvalProfile.delete(instIdx);
    }

    if (status === STATUS_STABLE) {
      if (hasFeedback) {
        for (let i = 0; i < lcLen; i += 1) lcRound[lcPins[i]] = 0;
      }
      if (tracing) scratchTrace = trace;
      if (sampler) {
        sampler.commitPrevRows();
        if (sampler.hasObserver) {
          if (depth === 0) scratchDisplaySampler = sampler;
          else sampler.finish(materializeInstance(instIdx, sealForDiag, shareStaticForDiag, null));
        }
      }
      return STATUS_STABLE;
    }

    // Non-stable path: compute oscillation diagnostics BEFORE clearing lcRound!
    let oscillation = null;
    if (status === STATUS_OSCILLATING) {
      if (cycle) {
        const lcMap = new Map();
        const pinKeys = flat.pinKeys;
        for (let i = 0; i < lcLen; i += 1) {
          const p = lcPins[i];
          lcMap.set(pinKeys[p], lcRound[p]);
        }
        oscillation = oscillatingFeedbackFromMap(flat.compiled.built, lcMap, cycle.startRound);
      } else {
        oscillation = {
          componentIds: failure && failure.path.length ? [failure.path[0]] : [],
          netIds: []
        };
      }
    }
    if (hasFeedback) {
      for (let i = 0; i < lcLen; i += 1) lcRound[lcPins[i]] = 0;
    }

    if (status === STATUS_ERROR) {
      scratchFailure = failure;
      scratchDiagEval = {
        ok: false,
        reason: failure.reason || 'INVALID_DEFINITION',
        detail: failure.detail,
        failure
      };
      return STATUS_ERROR;
    }

    const pendingIds = extractSortedPendingIds(flat, pendingMask, pendingWords, smallGates, pWords);
    const diagEval = materializeInstance(instIdx, sealForDiag, shareStaticForDiag, {
      status: STATUS_NAME[status],
      pending: pendingIds,
      failure,
      cycle,
      oscillation,
      trace,
      evalProfile
    });
    if (sampler) sampler.finish(diagEval);
    scratchFailure = failure;
    scratchDiagEval = diagEval;
    scratchCycle = cycle;
    scratchOscillation = oscillation;
    scratchTrace = trace;
    return status;
  }

  let scratchDisplaySampler = null;

  function buildTraceComponentOutput(instIdx, flat) {
    const out = {};
    const pinBase = instPinBase[instIdx];
    for (let i = 0; i < flat.outCount; i += 1) {
      out[flat.outIds[i]] = pinValues[pinBase + flat.outPinIdx[i]];
    }
    return out;
  }

  function makeTraceSnapshot(instIdx, flat, round, pendingIds, changedIds) {
    const entry = {
      round,
      pending: pendingIds.slice(),
      changed: changedIds.slice(),
      componentOutput: buildTraceComponentOutput(instIdx, flat)
    };
    if (flat.deviceCount > 0) entry.devices = { ...instDevices.get(instIdx) };
    if (flat.hasCustom || flat.hasRom || flat.deviceCount > 0) {
      entry.pinValue = readPinMapFromArena(pinValues, instPinBase[instIdx], flat);
    }
    return entry;
  }

  function extractSortedPendingIds(flat, pendingMask, pendingWords, smallGates, pWords) {
    const out = [];
    const gateIds = flat.gateIds;
    if (smallGates) {
      let m = pendingMask;
      while (m !== 0) {
        const lsb = m & -m;
        out.push(gateIds[31 - Math.clz32(lsb)]);
        m ^= lsb;
      }
    } else {
      for (let w = 0; w < pWords; w += 1) {
        let m = pendingWords[w];
        const base = w << 5;
        while (m !== 0) {
          const lsb = m & -m;
          out.push(gateIds[base + (31 - Math.clz32(lsb))]);
          m ^= lsb;
        }
      }
    }
    return out;
  }

  // Validate top-level deviceEvents matching dynamic.js contract.
  function validateDeviceEvents(events, circuitState) {
    if (!Array.isArray(events)) return false;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!Array.isArray(ev?.path) || !ev.path.length) return false;
      let circuit = circuitState;
      for (let j = 0; j < ev.path.length; j += 1) {
        const id = ev.path[j];
        if (typeof id !== 'string' || !circuit || !own(circuit.components, id)) return false;
        const target = circuit.components[id];
        if (j < ev.path.length - 1) {
          if (target.type !== 'CUSTOM') return false;
          const def = definitions && (definitions.definitions ? definitions.definitions[target.definitionId] : definitions[target.definitionId]);
          circuit = def && def.circuit;
        } else if (target.type === 'GAMEPAD8') {
          if (!Number.isInteger(ev.mask) || ev.mask < 0 || ev.mask > 255) return false;
        } else if (target.type !== 'KEYBOARD8' || !Number.isInteger(ev.byte) || ev.byte < 0 || ev.byte > 127) {
          return false;
        }
      }
    }
    return true;
  }

  // Diff root sources & ROM data against Arena and populate initial pending bitset.
  const rootSmallGates = rootFlat.gateCount <= 32;
  const rootPWords = rootSmallGates ? 1 : ((rootFlat.gateCount + 31) >>> 5);
  const rootInitPendingWords = new Uint32Array(rootPWords);
  const sharedDefStack = [];
  let rootInitPendingMask = 0;

  function addRootPending(g) {
    if (rootSmallGates) {
      rootInitPendingMask |= (1 << g);
    } else {
      rootInitPendingWords[g >>> 5] |= (1 << (g & 31));
    }
  }

  function applyRootSourcePin(dPin, val) {
    const pinBase = instPinBase[0];
    const netBase = instNetBase[0];
    if (!writePin(pinBase + dPin, val)) return;
    for (let k = rootFlat.pinNetStart[dPin], end = rootFlat.pinNetStart[dPin + 1]; k < end; k += 1) {
      writeNet(netBase + rootFlat.pinNetList[k], val);
    }
    for (let k = rootFlat.pinConsumerPinStart[dPin], end = rootFlat.pinConsumerPinStart[dPin + 1]; k < end; k += 1) {
      writePin(pinBase + rootFlat.pinConsumerPinList[k], val);
    }
    for (let k = rootFlat.pinConsumerGateStart[dPin], end = rootFlat.pinConsumerGateStart[dPin + 1]; k < end; k += 1) {
      addRootPending(rootFlat.pinConsumerGateList[k]);
    }
  }

  function runTopLevelStep(nextState, stepOpts) {
    const sOpts = stepOpts || {};
    const limits = sOpts.limits ? normalizeLimits(sOpts.limits) : defaultLimits;
    const profiling = sOpts.profile === true;
    const tracing = sOpts.trace === true;
    const seal = sOpts.sealResult !== undefined ? sOpts.sealResult === true : sealResultDefault;
    const shareStatic = sOpts.shareStaticTables !== undefined ? sOpts.shareStaticTables === true : shareStaticTables;
    const controlState = sOpts.controlState;
    const devEvents = sOpts.deviceEvents;
    const displayObserver = sOpts.displayObserver;

    const targetState = nextState || currentState;
    if (controlState !== undefined && !validateControlState(controlState, targetState, definitions)) {
      return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
    }
    if (devEvents !== undefined && !validateDeviceEvents(devEvents, targetState)) {
      return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
    }

    // Validate custom children controlState if present.
    const effectiveRoot = controlState !== undefined ? applyControlState(targetState, controlState) : targetState;
    if (rootFlat.customCount > 0) {
      for (let c = 0; c < rootFlat.customCount; c += 1) {
        const comp = effectiveRoot.components[rootFlat.customIds[c]];
        if (comp && comp.controlState !== undefined &&
            !validateControlState(comp.controlState, rootFlat.customDefs[c].circuit, definitions)) {
          return { ok: false, reason: 'INVALID_INSTANCE_CONTROL' };
        }
      }
    }

    recordingTrail = true;
    clearTrail();

    rootInitPendingMask = 0;
    if (!rootSmallGates) rootInitPendingWords.fill(0);

    const isCold = !rootInitialized;
    if (isCold) {
      // Cold start: every gate in root is initially pending, and sources/nets are synced to targetState.
      initializeColdArena(effectiveRoot);
      recordingTrail = true;
      for (let g = 0; g < rootFlat.gateCount; g += 1) {
        addRootPending(g);
      }
    } else {
      // Diff top-level sources against Arena.
      const comps = effectiveRoot.components;
      for (let s = 0; s < rootFlat.sourceCount; s += 1) {
        const kind = rootFlat.sourceKind[s];
        if (kind === SOURCE_KIND.CONST1 || kind === SOURCE_KIND.GAMEPAD8) continue;
        const comp = comps[rootFlat.sourceIds[s]];
        const pStart = rootFlat.sourceOutPinStart[s];
        if (kind === SOURCE_KIND.TOGGLE4) {
          const bits = comp.bits;
          for (let b = 0; b < 4; b += 1) {
            applyRootSourcePin(rootFlat.sourceOutPinList[pStart + b], bits[b] ? 1 : 0);
          }
        } else {
          applyRootSourcePin(rootFlat.sourceOutPinList[pStart], comp.on ? 1 : 0);
        }
      }
      // Check ROM data changes on root.
      if (rootFlat.romCount > 0) {
        const romInfo = instRomBytes.get(0);
        const pinBase = instPinBase[0];
        for (let r = 0; r < rootFlat.romCount; r += 1) {
          const hex = comps[rootFlat.romIds[r]].data;
          if (hex !== romInfo.hex[r]) {
            romInfo.hex[r] = hex;
            romInfo.tables[r] = decodeRomHex(hex);
          }
          // Check if current ROM output pins disagree with table[addr].
          const base = r * 8;
          const addr =
            pinValues[pinBase + rootFlat.romInPins[base]] |
            (pinValues[pinBase + rootFlat.romInPins[base + 1]] << 1) |
            (pinValues[pinBase + rootFlat.romInPins[base + 2]] << 2) |
            (pinValues[pinBase + rootFlat.romInPins[base + 3]] << 3) |
            (pinValues[pinBase + rootFlat.romInPins[base + 4]] << 4) |
            (pinValues[pinBase + rootFlat.romInPins[base + 5]] << 5) |
            (pinValues[pinBase + rootFlat.romInPins[base + 6]] << 6) |
            (pinValues[pinBase + rootFlat.romInPins[base + 7]] << 7);
          const expected = romInfo.tables[r][addr];
          const curOut =
            pinValues[pinBase + rootFlat.romOutPins[base]] |
            (pinValues[pinBase + rootFlat.romOutPins[base + 1]] << 1) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 2]] << 2) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 3]] << 3) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 4]] << 4) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 5]] << 5) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 6]] << 6) |
            (pinValues[pinBase + rootFlat.romOutPins[base + 7]] << 7);
          if (expected !== curOut) {
            addRootPending(rootFlat.romGateIdx[r]);
          }
        }
      }
      // Check root custom children controlState changes.
      if (rootFlat.customCount > 0) {
        const childBase = instChildBase[0];
        for (let c = 0; c < rootFlat.customCount; c += 1) {
          const comp = comps[rootFlat.customIds[c]];
          const childInst = childInstIds[childBase + c];
          if (!controlsEqual(comp.controlState, instControlState.get(childInst))) {
            addRootPending(rootFlat.customGateIdx[c]);
          }
        }
      }
    }

    // Update effective root circuit reference for custom children controlState lookups.
    rootFlat.compiled.circuit = effectiveRoot;

    scratchFailure = null;
    scratchDiagEval = null;
    scratchProfile = null;
    scratchCycle = null;
    scratchOscillation = null;
    scratchTrace = null;
    scratchDisplaySampler = null;
    sharedDefStack.length = 0;

    const status = evalInstance(
      0,
      0,
      0,
      null,
      0,
      limits,
      devEvents,
      undefined, // already applied to effectiveRoot above
      displayObserver,
      profiling,
      tracing,
      seal,
      shareStatic,
      EMPTY_ARRAY,
      sharedDefStack,
      rootInitPendingMask,
      rootSmallGates ? null : rootInitPendingWords,
      isCold
    );

    recordingTrail = false;
    currentState = targetState;

    if (status === STATUS_ERROR) {
      rollbackTo(0, 0, 0, 0, 0, 0);
      clearTrail();
      return scratchDiagEval;
    }

    clearTrail();
    rootInitialized = true;
    lastStatus = status;
    lastCycle = status === STATUS_STABLE ? null : scratchCycle;
    lastOscillation = status === STATUS_OSCILLATING ? scratchOscillation : null;
    lastFailure = status === STATUS_STABLE ? null : scratchFailure;
    lastDiagnosticEval = status === STATUS_STABLE ? null : scratchDiagEval;
    lastTrace = tracing ? scratchTrace : undefined;
    lastEvalProfile = profiling ? scratchProfile : undefined;

    if (status === STATUS_STABLE && scratchDisplaySampler) {
      const target = sOpts.lightweightDisplayFinish === true
        ? readLayerViewAt(0, seal, shareStatic)
        : materializeInstance(0, seal, shareStatic, profiling || tracing ? {
          status: 'stable',
          pending: seal ? EMPTY_ARRAY : [],
          evalProfile: lastEvalProfile,
          trace: lastTrace
        } : null);
      scratchDisplaySampler.finish(target);
      if (sOpts.lightweightDisplayFinish !== true && rootFlat.customCount === 0 && seal && shareStatic) {
        if (!layerViewCache) {
          layerViewCache = new Array(instCount).fill(null);
          layerViewVersion = new Uint32Array(instCount);
        }
        layerViewCache[0] = target;
        layerViewVersion[0] = instVersion[0];
      }
      scratchDisplaySampler = null;
    }

    return {
      ok: true,
      status: STATUS_NAME[status]
    };
  }

  // Resolve an instance path (e.g. [] for root, ['c5', 'c2'] for nested custom) to instIdx or -1.
  function resolveInstancePath(path) {
    if (!Array.isArray(path) || path.length === 0) return 0;
    let cur = 0;
    for (let i = 0; i < path.length; i += 1) {
      const flat = instFlatList[cur];
      if (!flat || flat.customCount === 0) return -1;
      const c = flat.customIdToIdx.get(path[i]);
      if (c === undefined) return -1;
      cur = childInstIds[instChildBase[cur] + c];
      if (cur < 0 || !instFlatList[cur]) return -1;
    }
    return cur;
  }

  // Build or return a frozen single-layer evaluation view (WITHOUT recursing into internal!).
  function readLayerViewAt(instIdx, seal, shareStatic) {
    const flat = instFlatList[instIdx];
    if (!flat) return null;
    const ep = instIdx === 0
      ? lastEvalProfile
      : (instEvalProfile.size > 0 ? instEvalProfile.get(instIdx) : undefined);

    if (seal && shareStatic && !ep && !lastTrace) {
      if (!layerViewCache) {
        layerViewCache = new Array(instCount).fill(null);
        layerViewVersion = new Uint32Array(instCount);
      }
      if (layerViewVersion[instIdx] === instVersion[instIdx] && layerViewCache[instIdx]) {
        return layerViewCache[instIdx];
      }
    }

    const compiled = flat.compiled;
    const pinBase = instPinBase[instIdx];
    const netBase = instNetBase[instIdx];

    let componentOutput;
    if (seal && flat.outCount === 0) {
      componentOutput = EMPTY_OBJECT;
    } else {
      componentOutput = {};
      const outIds = flat.outIds;
      const outPinIdx = flat.outPinIdx;
      for (let i = 0; i < flat.outCount; i += 1) {
        componentOutput[outIds[i]] = pinValues[pinBase + outPinIdx[i]];
      }
    }

    const pinValue = {};
    const pinKeys = flat.pinKeys;
    for (let i = 0; i < flat.pinCount; i += 1) {
      pinValue[pinKeys[i]] = pinValues[pinBase + i];
    }

    const netValue = {};
    const netIds = flat.netIds;
    for (let i = 0; i < flat.netCount; i += 1) {
      netValue[netIds[i]] = netValues[netBase + i];
    }

    let lampOn;
    if (seal && flat.lampCount === 0) {
      lampOn = EMPTY_OBJECT;
    } else {
      lampOn = {};
      const lampIds = flat.lampIds;
      const lampInPin = flat.lampInPin;
      for (let i = 0; i < flat.lampCount; i += 1) {
        lampOn[lampIds[i]] = pinValues[pinBase + lampInPin[i]] === 1;
      }
    }

    const stBase = instIdx * 6;
    const stats = {
      rounds: instStats[stBase],
      gateEvals: instStats[stBase + 1],
      events: instStats[stBase + 2],
      outputChanges: instStats[stBase + 3],
      peakPending: instStats[stBase + 4],
      historyBytes: instStats[stBase + 5],
      hasFeedback: flat.hasFeedback
    };

    const result = {
      ok: true,
      status: 'stable',
      componentOutput,
      componentTypes: shareStatic ? compiled.staticComponentTypes : { ...compiled.staticComponentTypes },
      pinValue,
      netValue,
      lampOn,
      inputDrivers: shareStatic ? compiled.staticInputDrivers : { ...compiled.staticInputDrivers },
      inputConnections: shareStatic ? compiled.staticInputConnections : { ...compiled.staticInputConnections },
      pending: seal ? EMPTY_ARRAY : [],
      stats
    };

    if (ep) result.evalProfile = ep;
    if (instIdx === 0 && lastTrace) result.trace = lastTrace;

    if (flat.deviceCount > 0) {
      const devs = instDevices.get(instIdx);
      const copy = {};
      for (let i = 0; i < flat.deviceCount; i += 1) {
        const id = flat.deviceIds[i];
        const d = devs[id];
        copy[id] = flat.deviceIsKeyboard[i]
          ? { queue: d.queue.slice(), prevAck: d.prevAck }
          : { mask: d.mask };
      }
      result.devices = copy;
    }

    if (flat.displayCount > 0) {
      const disps = instDisplays.get(instIdx);
      const copy = Object.create(null);
      if (disps) {
        for (let i = 0; i < flat.displayCount; i += 1) {
          const id = flat.displayIds[i];
          if (disps[id]) copy[id] = disps[id];
        }
      }
      result.displays = copy;
    }

    if (instIdx === 0 && !lastDiagnosticEval) {
      const capturedVer = instVersion[0];
      Object.defineProperty(result, LIVE_LAYER_READER_SYM, {
        value: targetPath => {
          if (instVersion[0] !== capturedVer || lastDiagnosticEval) return undefined;
          return readLayerView(targetPath);
        },
        enumerable: false,
        configurable: false,
        writable: false
      });
    }

    if (seal) {
      freezeTrustedNode(result.componentOutput);
      freezeTrustedNode(result.pinValue);
      freezeTrustedNode(result.netValue);
      freezeTrustedNode(result.lampOn);
      freezeTrustedNode(result.stats);
      freezeTrustedNode(result.componentTypes);
      freezeTrustedNode(result.inputDrivers);
      freezeTrustedNode(result.inputConnections);
      freezeTrustedNode(result.pending);
      if (result.evalProfile) freezeEvalProfile(result.evalProfile);
      if (result.devices) sealEvaluation(result.devices);
      if (result.displays) sealEvaluation(result.displays);
      freezeTrustedNode(result);
      if (shareStatic && !ep && !lastTrace) {
        layerViewCache[instIdx] = result;
        layerViewVersion[instIdx] = instVersion[instIdx];
      }
    }
    return result;
  }

  function readLayerView(path, viewOpts) {
    const p = Array.isArray(path) ? path : EMPTY_ARRAY;
    if (lastDiagnosticEval) {
      if (p.length === 0) return lastDiagnosticEval;
      let cur = lastDiagnosticEval;
      for (let i = 0; i < p.length; i += 1) {
        const id = p[i];
        if (cur?.failure?.path?.[0] === id && cur.failure.inner?.pinValue) {
          cur = cur.failure.inner;
        } else {
          cur = cur?.internal?.[id]?.evaluation;
        }
        if (!cur) return null;
      }
      return cur;
    }
    const instIdx = resolveInstancePath(p);
    if (instIdx < 0) return null;
    const vOpts = viewOpts || {};
    const seal = vOpts.sealResult !== undefined ? vOpts.sealResult === true : sealResultDefault;
    const shareStatic = vOpts.shareStaticTables !== undefined ? vOpts.shareStaticTables === true : shareStaticTables;
    return readLayerViewAt(instIdx, seal, shareStatic);
  }

  // Pack a single top-level custom instance directly from the flat Arena into bit-dfs-v1.
  // Byte-for-byte identical to src/ui/compact-evaluation.js packInternalEntry().
  function packTopCustomEntry(customId) {
    if (lastStatus !== STATUS_STABLE || lastDiagnosticEval) return null;
    const c = rootFlat.customIdToIdx.get(customId);
    if (c === undefined) return null;
    const rootChildInst = childInstIds[instChildBase[0] + c];
    const rootChildFlat = instFlatList[rootChildInst];
    if (!rootChildFlat || rootChildFlat.subtreePackBits < 0) return null;

    const totalBits = rootChildFlat.subtreePackBits;
    const bits = new Uint8Array((totalBits + 7) >>> 3);
    const controls = [];
    let bitPos = 0;
    let nodeCount = 0;

    function packWalk(instIdx) {
      const flat = instFlatList[instIdx];
      const nodeIdx = nodeCount;
      nodeCount += 1;
      const cs = instControlState.get(instIdx);
      if (cs !== undefined) controls.push([nodeIdx, clone(cs)]);

      const pinBase = instPinBase[instIdx];
      const netBase = instNetBase[instIdx];
      const outPinIdx = flat.outPinIdx;
      const outCount = flat.outCount;
      for (let i = 0; i < outCount; i += 1) {
        if (pinValues[pinBase + outPinIdx[i]] === 1) {
          bits[bitPos >>> 3] |= (1 << (bitPos & 7));
        }
        bitPos += 1;
      }
      const pinCount = flat.pinCount;
      for (let i = 0; i < pinCount; i += 1) {
        if (pinValues[pinBase + i] === 1) {
          bits[bitPos >>> 3] |= (1 << (bitPos & 7));
        }
        bitPos += 1;
      }
      const netCount = flat.netCount;
      for (let i = 0; i < netCount; i += 1) {
        if (netValues[netBase + i] === 1) {
          bits[bitPos >>> 3] |= (1 << (bitPos & 7));
        }
        bitPos += 1;
      }
      const childCount = flat.customCount;
      const childBase = instChildBase[instIdx];
      for (let i = 0; i < childCount; i += 1) {
        packWalk(childInstIds[childBase + i]);
      }
    }

    packWalk(rootChildInst);
    if (bitPos !== totalBits || nodeCount !== rootChildFlat.subtreeInstances) {
      return null;
    }
    const packed = {
      packed: 'bit-dfs-v1',
      definitionId: rootFlat.customDefIds[c],
      nodeCount,
      bitCount: bitPos,
      bits
    };
    if (controls.length > 0) packed.controls = controls;
    return packed;
  }

  // Ultra-fast single clock-edge step directly in Arena (zero state cloning, zero object allocation!).
  // clockSourceIndices: Int32Array or array of root source indices to toggle simultaneously.
  function stepClockSourcesInPlace(clockSourceIndices, count, stepLimits, profiling = false, displayObserver = undefined) {
    const limits = stepLimits || defaultLimits;
    recordingTrail = true;
    clearTrail();

    rootInitPendingMask = 0;
    if (!rootSmallGates) rootInitPendingWords.fill(0);

    const pinBase = instPinBase[0];
    for (let i = 0; i < count; i += 1) {
      const s = clockSourceIndices[i];
      const dPin = rootFlat.sourceOutPinList[rootFlat.sourceOutPinStart[s]];
      const nextVal = 1 - pinValues[pinBase + dPin];
      applyRootSourcePin(dPin, nextVal);
    }

    sharedDefStack.length = 0;
    scratchDisplaySampler = null;
    scratchProfile = null;
    const status = evalInstance(
      0,
      0,
      0,
      null,
      0,
      limits,
      undefined,
      undefined,
      displayObserver,
      profiling,
      false,
      sealResultDefault,
      shareStaticTables,
      EMPTY_ARRAY,
      sharedDefStack,
      rootInitPendingMask,
      rootSmallGates ? null : rootInitPendingWords,
      false
    );

    recordingTrail = false;
    if (status === STATUS_ERROR) {
      rollbackTo(0, 0, 0, 0, 0, 0);
      clearTrail();
      return STATUS_ERROR;
    }
    clearTrail();
    rootInitialized = true;
    lastStatus = status;
    lastCycle = status === STATUS_STABLE ? null : scratchCycle;
    lastOscillation = status === STATUS_OSCILLATING ? scratchOscillation : null;
    lastFailure = status === STATUS_STABLE ? null : scratchFailure;
    lastDiagnosticEval = status === STATUS_STABLE ? null : scratchDiagEval;
    lastTrace = undefined;
    lastEvalProfile = profiling ? scratchProfile : undefined;
    if (status === STATUS_STABLE && scratchDisplaySampler) {
      const rootView = readLayerViewAt(0, sealResultDefault, shareStaticTables);
      scratchDisplaySampler.finish(rootView);
      scratchDisplaySampler = null;
    }
    return status;
  }

  // Advance clockRuntime to targetTime entirely in-place on the Arena!
  // Matches src/core/clock.js advanceClockRuntime semantics (pulseCount, odd periods, manual clocks, simultaneous edges).
  const dueClockIdx = new Int32Array(Math.max(4, rootFlat.sourceCount));
  const dueClockSources = new Int32Array(Math.max(4, rootFlat.sourceCount));
  const schedIds = [];
  const schedEntries = [];
  const schedSrcIdx = [];

  function advanceClockInPlace(clockRuntime, stateObj, targetTime, stepOpts) {
    if (!clockRuntime || !stateObj || !stateObj.components) {
      return { ok: false, reason: 'INVALID_CLOCK_RUNTIME', budgetExceeded: false };
    }
    if (!Number.isFinite(targetTime)) targetTime = clockRuntime.time;
    targetTime = Math.floor(targetTime);
    if (targetTime < clockRuntime.time) targetTime = clockRuntime.time;

    reconcileClockRuntime(clockRuntime, stateObj);

    if (clockRuntime.paused && !hasRunningClock(clockRuntime)) {
      return { ok: true, state: stateObj, time: clockRuntime.time, changed: false, edges: 0, paused: true, blocked: false, budgetExceeded: false, status: STATUS_NAME[lastStatus] };
    }
    if (lastStatus !== STATUS_STABLE) {
      return { ok: true, state: stateObj, time: clockRuntime.time, changed: false, edges: 0, paused: clockRuntime.paused, blocked: true, budgetExceeded: false, status: STATUS_NAME[lastStatus] };
    }

    const sOpts = stepOpts || {};
    const limits = sOpts.limits ? normalizeLimits(sOpts.limits) : defaultLimits;
    const syncState = sOpts.syncState !== false;
    const wantProfile = sOpts.profile === true;
    const wantDisplayObserver = rootFlat.hasDisplayInSubtree ? sOpts.displayObserver : undefined;
    const maxDurationMs = sOpts.maxDurationMs;
    const hasBudget = typeof maxDurationMs === 'number' && Number.isFinite(maxDurationMs) && maxDurationMs > 0;
    const nowFn = hasBudget
      ? (typeof sOpts.now === 'function' ? sOpts.now : nowMs)
      : null;

    let edges = 0;
    let changed = false;
    let blocked = false;
    let budgetExceeded = false;
    let lastEdgeTime = clockRuntime.time;
    let savedProfile = null;
    let errResult = null;
    let nextState = stateObj;

    // If Arena wasn't initialized yet, initialize from stateObj first.
    if (!rootInitialized) {
      const initRes = runTopLevelStep(stateObj, stepOpts);
      if (!initRes.ok) {
        return { ok: false, reason: initRes.reason, state: stateObj, time: clockRuntime.time, changed: false, edges: 0, paused: clockRuntime.paused, blocked: true, budgetExceeded: false };
      }
      if (lastStatus !== STATUS_STABLE) {
        return { ok: true, state: stateObj, time: clockRuntime.time, changed: true, edges: 0, paused: clockRuntime.paused, blocked: true, budgetExceeded: false, status: STATUS_NAME[lastStatus] };
      }
    }

    // Flatten active schedule entries once per batch (zero per-edge Map iterator allocations).
    schedIds.length = 0;
    schedEntries.length = 0;
    schedSrcIdx.length = 0;
    for (const [id, entry] of clockRuntime.schedule) {
      const sIdx = rootFlat.sourceIdToIdx.get(id);
      if (sIdx === undefined || rootFlat.sourceKind[sIdx] !== SOURCE_KIND.CLOCK) {
        clockRuntime.schedule.delete(id);
        continue;
      }
      schedIds.push(id);
      schedEntries.push(entry);
      schedSrcIdx.push(sIdx);
    }
    // Keep sorted by id so dueClockIdx order is already lexicographically sorted!
    const schedLen = schedIds.length;
    for (let i = 1; i < schedLen; i += 1) {
      const id = schedIds[i];
      const ent = schedEntries[i];
      const sIdx = schedSrcIdx[i];
      let j = i - 1;
      while (j >= 0 && schedIds[j] > id) {
        schedIds[j + 1] = schedIds[j];
        schedEntries[j + 1] = schedEntries[j];
        schedSrcIdx[j + 1] = schedSrcIdx[j];
        j -= 1;
      }
      schedIds[j + 1] = id;
      schedEntries[j + 1] = ent;
      schedSrcIdx[j + 1] = sIdx;
    }

    const pinBase = instPinBase[0];
    const startMs = hasBudget ? nowFn() : 0;
    while (true) {
      let dueTime = -1;
      let dueCount = 0;
      for (let i = 0; i < schedLen; i += 1) {
        const entry = schedEntries[i];
        if (entry.nextEdge === null || (clockRuntime.paused && !entry.manual)) continue;
        if (dueTime === -1 || entry.nextEdge < dueTime) {
          dueTime = entry.nextEdge;
          dueCount = 0;
        }
        if (entry.nextEdge === dueTime) dueClockIdx[dueCount++] = i;
      }
      if (dueTime === -1 || dueTime > targetTime) break;

      if (hasBudget && edges > 0 && (nowFn() - startMs) >= maxDurationMs) {
        if (clockRuntime.paused) {
          for (const entry of clockRuntime.schedule.values()) {
            if (!entry.manual) entry.nextEdge += lastEdgeTime - clockRuntime.time;
          }
        }
        clockRuntime.time = lastEdgeTime;
        budgetExceeded = true;
        break;
      }

      let count = 0;
      for (let i = 0; i < dueCount; i += 1) {
        const idx = dueClockIdx[i];
        const entry = schedEntries[idx];
        const sIdx = schedSrcIdx[idx];
        const dPin = rootFlat.sourceOutPinList[rootFlat.sourceOutPinStart[sIdx]];
        const wasOn = pinValues[pinBase + dPin] === 1;
        if (!wasOn) entry.pulseCount += 1;
        dueClockSources[count++] = sIdx;
        edges += 1;
        if (entry.manual && --entry.remainingEdges === 0) {
          entry.nextEdge = null;
          continue;
        }
        entry.nextEdge = dueTime + entry.gapAfterEdge;
        entry.gapAfterEdge = entry.period - entry.gapAfterEdge;
      }

      if (count === 0) continue;
      let edgeProfile = false;
      if (wantProfile) {
        // Profile only on the last due edge in this batch (matches advanceClockRuntime returning last edge's evalProfile).
        // When maxDurationMs is enabled, also capture the first batch as fallback if budget stops before the last edge.
        let hasMoreEdges = false;
        for (let i = 0; i < schedLen; i += 1) {
          const entry = schedEntries[i];
          if (entry.nextEdge === null || (clockRuntime.paused && !entry.manual)) continue;
          if (entry.nextEdge <= targetTime) {
            hasMoreEdges = true;
            break;
          }
        }
        edgeProfile = hasBudget ? (edges === count || !hasMoreEdges) : !hasMoreEdges;
      }
      const status = stepClockSourcesInPlace(dueClockSources, count, limits, edgeProfile, wantDisplayObserver);
      if (edgeProfile && lastEvalProfile) {
        savedProfile = lastEvalProfile;
      }
      changed = true;
      if (status === STATUS_ERROR) {
        if (clockRuntime.paused) {
          for (const entry of clockRuntime.schedule.values()) {
            if (!entry.manual) entry.nextEdge += dueTime - clockRuntime.time;
          }
        }
        clockRuntime.time = dueTime;
        errResult = scratchDiagEval;
        blocked = true;
        break;
      }
      if (status !== STATUS_STABLE) {
        if (clockRuntime.paused) {
          for (const entry of clockRuntime.schedule.values()) {
            if (!entry.manual) entry.nextEdge += dueTime - clockRuntime.time;
          }
        }
        clockRuntime.time = dueTime;
        blocked = true;
        break;
      }
      lastEdgeTime = dueTime;
    }

    if (budgetExceeded && savedProfile && !lastEvalProfile) {
      lastEvalProfile = savedProfile;
    }

    if (!blocked && !budgetExceeded) {
      if (clockRuntime.paused) {
        for (const entry of clockRuntime.schedule.values()) {
          if (!entry.manual) entry.nextEdge += targetTime - clockRuntime.time;
        }
      }
      clockRuntime.time = targetTime;
    }

    if (changed && syncState) {
      // Sync final CLOCK.on values into a shallow-cloned stateObj once per batch!
      const nextComps = { ...stateObj.components };
      for (let s = 0; s < rootFlat.sourceCount; s += 1) {
        if (rootFlat.sourceKind[s] !== SOURCE_KIND.CLOCK) continue;
        const id = rootFlat.sourceIds[s];
        const dPin = rootFlat.sourceOutPinList[rootFlat.sourceOutPinStart[s]];
        const on = pinValues[pinBase + dPin] === 1;
        if (Boolean(nextComps[id].on) !== on) {
          nextComps[id] = { ...nextComps[id], on };
        }
      }
      nextState = { ...stateObj, components: nextComps };
      currentState = nextState;
    }

    if (errResult) {
      return {
        ok: false,
        reason: errResult.reason,
        state: nextState,
        evaluation: errResult,
        time: clockRuntime.time,
        changed,
        edges,
        paused: clockRuntime.paused,
        blocked: true,
        budgetExceeded: false
      };
    }

    return {
      ok: true,
      state: nextState,
      time: clockRuntime.time,
      changed,
      edges,
      paused: clockRuntime.paused,
      blocked,
      budgetExceeded,
      status: STATUS_NAME[lastStatus]
    };
  }

  // Initial population of the Arena.
  if (opts.initialEvaluation) {
    loadInstanceFromEvaluation(0, opts.initialEvaluation, state, false);
    rootInitialized = true;
    lastStatus = opts.initialEvaluation.status === 'oscillating'
      ? STATUS_OSCILLATING
      : (opts.initialEvaluation.status === 'budget' ? STATUS_BUDGET : STATUS_STABLE);
    lastDiagnosticEval = lastStatus === STATUS_STABLE ? null : opts.initialEvaluation;
  } else {
    initializeColdArena(state);
  }

  return {
    rootFlat,
    get status() {
      return STATUS_NAME[lastStatus];
    },
    get initialized() {
      return rootInitialized;
    },
    step(nextState, stepOpts) {
      return runTopLevelStep(nextState, stepOpts);
    },
    advanceClock(clockRuntime, stateObj, targetTime, stepOpts) {
      return advanceClockInPlace(clockRuntime, stateObj, targetTime, stepOpts);
    },
    resolvePath(path) {
      return resolveInstancePath(path);
    },
    readLayerView(path, viewOpts) {
      return readLayerView(path, viewOpts);
    },
    readPinValue(path, pinKey) {
      const instIdx = resolveInstancePath(path);
      if (instIdx < 0) return undefined;
      const pIdx = instFlatList[instIdx].pinKeyToIdx.get(pinKey);
      if (pIdx === undefined) return undefined;
      return pinValues[instPinBase[instIdx] + pIdx];
    },
    getLayerVersion(path) {
      const instIdx = resolveInstancePath(path);
      return instIdx < 0 ? 0 : instVersion[instIdx];
    },
    getTopCustomVersion(customId) {
      const c = rootFlat.customIdToIdx.get(customId);
      if (c === undefined) return 0;
      return instVersion[childInstIds[instChildBase[0] + c]];
    },
    packTopCustomEntry(customId) {
      return packTopCustomEntry(customId);
    },
    materializeEvaluation(matOpts) {
      if (lastDiagnosticEval) return lastDiagnosticEval;
      const mOpts = matOpts || {};
      const seal = mOpts.sealResult !== undefined ? mOpts.sealResult === true : sealResultDefault;
      const shareStatic = mOpts.shareStaticTables !== undefined ? mOpts.shareStaticTables === true : shareStaticTables;
      if (lastEvalProfile || lastTrace) {
        return materializeInstance(0, seal, shareStatic, {
          status: 'stable',
          pending: seal ? EMPTY_ARRAY : [],
          evalProfile: lastEvalProfile,
          trace: lastTrace
        });
      }
      return materializeInstance(0, seal, shareStatic, null);
    },
    restoreFromEvaluation(evaluation, nextState) {
      const target = nextState || currentState;
      recordingTrail = false;
      clearTrail();
      instPendingOverride.clear();
      instControlState.clear();
      instEvalProfile.clear();
      instDisplayPrevRow.clear();
      instLastObservedEval.clear();
      if (layerViewCache) {
        layerViewCache.fill(null);
        layerViewVersion.fill(0);
      }
      if (!evaluation || evaluation.ok !== true) {
        initializeColdArena(target);
        currentState = target;
        return;
      }
      loadInstanceFromEvaluation(0, evaluation, target, false);
      currentState = target;
      rootInitialized = true;
      lastStatus = evaluation.status === 'oscillating'
        ? STATUS_OSCILLATING
        : (evaluation.status === 'budget' ? STATUS_BUDGET : STATUS_STABLE);
      lastCycle = evaluation.cycle || null;
      lastOscillation = evaluation.oscillation || null;
      lastFailure = evaluation.failure || null;
      lastDiagnosticEval = lastStatus === STATUS_STABLE ? null : evaluation;
      lastTrace = undefined;
      lastEvalProfile = undefined;
    },
    getMemoryStats() {
      let frameBytes = 0;
      for (let d = 0; d < frames.length; d += 1) {
        const f = frames[d];
        frameBytes +=
          f.pendingWords.byteLength + f.frontier.byteLength +
          f.chgGateIdx.byteLength + f.chgGateVal.byteLength +
          f.chgMultiPin.byteLength + f.chgMultiVal.byteLength + f.chgMultiBit.byteLength +
          f.chgCustomOutPin.byteLength + f.chgCustomOutVal.byteLength + f.chgCustomOutBit.byteLength +
          f.lcRound.byteLength + f.lcPins.byteLength +
          f.hist32.byteLength + f.ht32Keys.byteLength + f.ht32Vals.byteLength + f.ht32Stamp.byteLength +
          f.histSlab.byteLength + f.histPrefix0.byteLength + f.histPrefix1.byteLength + f.histHash.byteLength +
          f.htMultiHash.byteLength + f.htMultiRound.byteLength + f.htMultiStamp.byteLength;
      }
      const arenaBytes =
        pinValues.byteLength + netValues.byteLength + extInValues.byteLength +
        stateWords.byteLength + instStats.byteLength + instVersion.byteLength +
        instPinBase.byteLength + instNetBase.byteLength + instExtBase.byteLength +
        instChildBase.byteLength + childInstIds.byteLength + childOutBitStart.byteLength +
        instStateBitStart.byteLength + instStateBitLen.byteLength +
        instStateWord.byteLength + instStateShift.byteLength + instStateMask.byteLength +
        instStateWordCount.byteLength + instFeedbackMode.byteLength +
        instRecursive.byteLength + instMissingInit.byteLength;
      const trailBytes =
        pinTrailPos.byteLength + pinTrailVal.byteLength +
        netTrailPos.byteLength + netTrailVal.byteLength +
        extTrailPos.byteLength + extTrailVal.byteLength +
        bitTrailPos.byteLength + statTrailInst.byteLength + statTrailOld.byteLength;
      return {
        instCount,
        totalPins,
        totalNets,
        totalExtIns,
        totalStateWords,
        maxDepth,
        arenaBytes,
        frameBytes,
        trailBytes,
        totalBytes: arenaBytes + frameBytes + trailBytes
      };
    }
  };
}
