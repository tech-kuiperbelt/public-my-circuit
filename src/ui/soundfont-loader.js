// FluidR3 GM 精简音色按需加载器与共享 AudioBuffer 缓存。
// 仅在浏览器（或注入 fetch/AudioContext 的测试环境）按需拉取所需乐器，首屏零开销。

const DEFAULT_BASE_URL = new URL('../assets/soundfonts/fluidr3-gm/', import.meta.url).href;

export function pickInstrumentRegion(bank, note) {
  const regions = bank && Array.isArray(bank.regions) ? bank.regions : null;
  if (!regions || regions.length === 0) return null;
  const clamped = Math.max(0, Math.min(127, Math.round(note)));
  if (bank.isDrum) {
    const exact = regions.find(r => r.root === clamped);
    const chosen = exact || regions[clamped % regions.length];
    return {
      region: chosen,
      playbackRate: 1
    };
  }
  let best = regions[0];
  let bestDist = Math.abs(best.root - clamped);
  for (let i = 1; i < regions.length; i += 1) {
    const dist = Math.abs(regions[i].root - clamped);
    if (dist < bestDist) {
      best = regions[i];
      bestDist = dist;
    }
  }
  const semitones = clamped - best.root - ((best.cents || 0) / 100);
  return {
    region: best,
    playbackRate: Math.pow(2, semitones / 12)
  };
}

export function createSoundfontLoader(options = {}) {
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const fetchFn = options.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

  let manifestPromise = null;
  // 按 AudioContext 隔离解码后的 AudioBuffer 缓存，同页面多元件完全共享。
  const contextCaches = new WeakMap();

  function getContextCache(audioCtx) {
    let cache = contextCaches.get(audioCtx);
    if (!cache) {
      cache = new Map();
      contextCaches.set(audioCtx, cache);
    }
    return cache;
  }

  function loadManifest() {
    if (!manifestPromise) {
      if (!fetchFn) {
        manifestPromise = Promise.resolve(null);
      } else {
        manifestPromise = fetchFn(baseUrl + 'manifest.json')
          .then(res => (res && res.ok ? res.json() : null))
          .catch(() => null);
      }
    }
    return manifestPromise;
  }

  function loadInstrument(audioCtx, toneId) {
    if (!audioCtx || !fetchFn) return Promise.resolve(null);
    const cache = getContextCache(audioCtx);
    if (cache.has(toneId)) {
      return cache.get(toneId);
    }
    const promise = loadManifest().then(async manifest => {
      if (!manifest || !manifest.instruments) return null;
      const meta = manifest.instruments[String(toneId)];
      if (!meta || !meta.file) return null;
      const res = await fetchFn(baseUrl + meta.file);
      if (!res || !res.ok) return null;
      const arrayBuffer = await res.arrayBuffer();
      const buffer = await audioCtx.decodeAudioData(arrayBuffer);
      return Object.freeze({
        id: meta.id,
        slug: meta.slug,
        name: meta.name,
        isDrum: Boolean(meta.isDrum),
        buffer,
        regions: meta.regions || []
      });
    }).catch(() => null);

    cache.set(toneId, promise);
    return promise;
  }

  function clearCache() {
    manifestPromise = null;
  }

  return {
    loadManifest,
    loadInstrument,
    clearCache
  };
}
