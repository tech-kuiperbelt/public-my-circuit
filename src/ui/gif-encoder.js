import { t } from './i18n.js';

export const GIF_QUEUE_LIMIT = 64 * 1024 * 1024;

export function createGifEncoder({ onError = () => {}, onLimit = () => {},
  workerFactory = () => new Worker(new URL('./gif-encoder-worker.js', import.meta.url), { type: 'module' }),
  queueLimit = GIF_QUEUE_LIMIT } = {}) {
  const worker = workerFactory();
  let pendingBytes = 0;
  let finishing = false;
  let disposed = false;
  let limited = false;
  let failure = null;
  let promise = null;
  let resolveFinish;
  let rejectFinish;
  let timer;
  function limit() {
    if (limited || disposed) return;
    limited = true;
    onLimit();
  }
  function fail(error) {
    if (failure || disposed) return;
    failure = error instanceof Error ? error : new Error(String(error));
    clearTimeout(timer);
    worker.terminate();
    rejectFinish?.(failure);
    onError(failure);
  }
  worker.onmessage = event => {
    const message = event.data;
    if (disposed || failure) return;
    if (message.type === 'ack') pendingBytes = Math.max(0, pendingBytes - message.bytes);
    else if (message.type === 'limit') limit();
    else if (message.type === 'error') fail(new Error(t(message.message)));
    else if (message.type === 'done') {
      clearTimeout(timer);
      worker.terminate();
      resolveFinish?.(message.bytes);
    }
  };
  worker.onerror = event => { event.preventDefault?.(); fail(new Error(event.message || t('GIF 编码器启动失败'))); };
  worker.onmessageerror = () => fail(new Error(t('GIF 编码消息无法读取')));
  return {
    addFrame({ data, width, height }) {
      if (disposed || finishing || failure || limited) return false;
      if (!(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) {
        fail(new Error(t('无效的录像帧'))); return false;
      }
      if (pendingBytes + data.byteLength > queueLimit) { limit(); return false; }
      pendingBytes += data.byteLength;
      try {
        worker.postMessage({ type: 'frame', data, width, height }, [data.buffer]);
      } catch (error) { fail(error); return false; }
      return true;
    },
    finish() {
      if (failure) return Promise.reject(failure);
      if (disposed) return Promise.reject(new Error(t('GIF 编码器已释放')));
      if (!promise) {
        finishing = true;
        promise = new Promise((resolve, reject) => { resolveFinish = resolve; rejectFinish = reject; });
        timer = setTimeout(() => fail(new Error(t('GIF 编码超时，请缩短录制后重试'))), 30000);
        try { worker.postMessage({ type: 'finish' }); } catch (error) { fail(error); }
      }
      return promise;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      worker.terminate();
      rejectFinish?.(new Error(t('GIF 编码器已释放')));
    }
  };
}
