import { canvasBackground } from './theme.js';
import { GIF_QUEUE_LIMIT } from './gif-encoder.js';
import { t } from './i18n.js';

const stopped = () => new DOMException(t('屏幕共享已结束'), 'AbortError');

// 仅在收到录帧请求后等待一次绘制和视频更新。静止共享源、后台标签页可能不再回调。
function waitForPaint(video, view, signal) {
  return new Promise((resolve, reject) => {
    let animation, frame;
    const timer = setTimeout(finish, 250);
    function finish() {
      clearTimeout(timer);
      if (animation != null) view.cancelAnimationFrame(animation);
      if (frame != null) video.cancelVideoFrameCallback(frame);
      signal.removeEventListener('abort', finish);
      if (signal.aborted) reject(stopped());
      else resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
    animation = view.requestAnimationFrame(time => {
      animation = view.requestAnimationFrame(() => {
        if (!video.requestVideoFrameCallback) return;
        function check(now, metadata) {
          // 丢弃绘制之前采集、仍在传输中的旧画面。
          if ((metadata.captureTime ?? now) >= time) finish();
          else frame = video.requestVideoFrameCallback(check);
        }
        frame = video.requestVideoFrameCallback(check);
      });
    });
  });
}

export async function openGifScreen({ onEnded }, view = window) {
  const video = view.document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const canvas = view.document.createElement('canvas');
  const stream = await view.navigator.mediaDevices.getDisplayMedia({
    video: true, audio: false, selfBrowserSurface: 'include'
  });
  const track = stream.getVideoTracks()[0];
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let ready = false;
  function dispose() {
    if (signal.aborted) return;
    track?.removeEventListener('ended', end);
    lifetime.abort();
    for (const item of stream.getTracks()) item.stop();
    video.srcObject = null;
    canvas.width = canvas.height = 0;
  }
  function end() {
    dispose();
    if (ready) onEnded();
  }
  try {
    if (!track || track.readyState === 'ended') throw stopped();
    track.addEventListener('ended', end);
    video.srcObject = stream;
    let timeout;
    let abort;
    const cancellation = new Promise((_, reject) => {
      abort = () => reject(stopped());
      timeout = setTimeout(() => reject(new Error(t('等待共享画面超时'))), 10000);
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      await Promise.race([video.play(), cancellation]);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
    if (signal.aborted) throw stopped();
    ready = true;
  } catch (error) {
    dispose();
    throw error;
  }

  async function capture(width, height) {
    if (signal.aborted) throw stopped();
    await waitForPaint(video, view, signal);
    if (!signal.aborted && track.readyState === 'ended') end();
    if (signal.aborted) throw stopped();
    const sw = video.videoWidth, sh = video.videoHeight;
    if (!sw || !sh || video.readyState < 2) throw new Error(t('共享画面不可用'));
    width ||= sw;
    height ||= sh;
    if (width * height * 4 > GIF_QUEUE_LIMIT) {
      throw new Error(t('单帧超过 64 MiB，请缩小共享窗口后重新录制'));
    }
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const fit = Math.min(width / sw, height / sh);
    ctx.fillStyle = canvasBackground();
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, (width - sw * fit) / 2, (height - sh * fit) / 2, sw * fit, sh * fit);
    return ctx.getImageData(0, 0, width, height);
  }
  return { capture, dispose };
}
