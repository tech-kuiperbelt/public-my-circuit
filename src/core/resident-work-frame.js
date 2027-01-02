export function hashInt32(x) {
  let h = (x | 0) ^ ((x >>> 16) | 0);
  h = Math.imul(h, 0x45d9f3b);
  h = h ^ (h >>> 16);
  return h >>> 0;
}

export function hashWordSlice(words, start, len, pWords, pendingWords) {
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

export function createWorkFrame(maxGates, maxPins) {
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

export function ensureFrameCapacities(frame, gateCount, pinCount) {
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

export function ensureMultiChangeCap(frame, needed) {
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

export function ensureCustomOutCap(frame, needed) {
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

export function ensureHist32Cap(frame, round) {
  if (round < frame.hist32.length) return;
  const next = new Int32Array(Math.max(round + 1, frame.hist32.length * 2));
  next.set(frame.hist32);
  frame.hist32 = next;
}

export function rebuildHt32(frame, count, newCap) {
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

export function ensureMultiHistCap(frame, round, wCount) {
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

export function rebuildHtMulti(frame, count, newCap) {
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
