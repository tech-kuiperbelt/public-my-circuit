import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.js';

export const GIF_MEMORY_LIMIT = 64 * 1024 * 1024;

// One worker consumes messages in order. No state is read back from the editor.
export function createGifEncodingSession(send, encodedLimit = GIF_MEMORY_LIMIT) {
  const gif = GIFEncoder();
  let dimensions = null;
  let ended = false;
  let limited = false;
  return function receive(message) {
    if (ended) return;
    try {
      if (message.type === 'frame') {
        const { width, height, data } = message;
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
            width > 65535 || height > 65535 || data.length !== width * height * 4) {
          throw new Error('无效的录像帧');
        }
        if (dimensions && (dimensions[0] !== width || dimensions[1] !== height)) throw new Error('录像帧尺寸发生变化');
        dimensions = [width, height];
        const palette = quantize(data, 256);
        const indexed = applyPalette(data, palette);
        gif.writeFrame(indexed, width, height, { palette, delay: 500, repeat: 0, dispose: 1 });
        send({ type: 'ack', bytes: data.byteLength });
        if (!limited && gif.bytesView().byteLength >= encodedLimit) {
          limited = true;
          send({ type: 'limit' });
        }
      } else if (message.type === 'finish') {
        if (!dimensions) throw new Error('录像没有可用帧');
        ended = true;
        gif.finish();
        const bytes = gif.bytes();
        send({ type: 'done', bytes }, [bytes.buffer]);
      }
    } catch (error) {
      ended = true;
      send({ type: 'error', message: error.message || String(error) });
    }
  };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof document === 'undefined') {
  const receive = createGifEncodingSession((message, transfer = []) => self.postMessage(message, transfer));
  self.onmessage = event => receive(event.data);
}
