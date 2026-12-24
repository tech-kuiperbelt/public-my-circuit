import { createGifEncoder } from './gif-encoder.js';
import { openGifScreen } from './gif-screen.js';
import { t } from './i18n.js';

export function createGifRecording({ capture, dialog, toast, onChange, encoderFactory = createGifEncoder,
  openScreen = openGifScreen, waitForLayout }) {
  let screen = null, capturing = false, pending = false, stopping = false;
  let encoder = null, phase = 'idle', frames = 0, width = 0, height = 0, previous;
  const status = () => ({ phase, frames, screen: Boolean(screen) });
  const changed = () => onChange(status());
  function releaseScreen() {
    screen?.dispose();
    screen = null;
    capturing = pending = stopping = false;
  }
  function fail(error) {
    if (phase === 'idle' && !encoder) return;
    releaseScreen();
    encoder?.dispose(); encoder = null; phase = 'idle'; changed();
    toast.show(t('录像失败：{error}', { error: error?.message || error }));
  }
  function add(image) {
    if (!width) { width = image.width; height = image.height; }
    if (encoder.addFrame(image)) { frames++; changed(); }
    if (frames >= 300) void stop(t('已达到300帧，录像已结束'));
  }

  // 共享视频异步更新。只排队一次后续取景，避免快速操作堆积截图请求。
  async function screenFrame(source) {
    if (capturing) { pending = true; return; }
    capturing = true;
    try {
      do {
        pending = false;
        if (waitForLayout) await waitForLayout();
        if (screen !== source) return;
        const image = await source.capture(width, height);
        if (screen !== source) return;
        add(image);
      } while (screen === source && pending);
      if (screen !== source) return;
      capturing = false;
      if (stopping) void stop();
    } catch (error) {
      if (screen === source) fail(error);
    }
  }

  function frame() {
    if (screen) { void screenFrame(screen); return; }
    try { add(capture(width, height)); } catch (error) { fail(error); }
  }

  async function stop(message) {
    if (phase !== 'recording') return;
    releaseScreen();
    if (!frames) {
      encoder.dispose(); encoder = null; phase = 'idle'; changed();
      return;
    }
    phase = 'encoding'; changed();
    if (message) toast.show(message);
    const current = encoder;
    try {
      const bytes = await current.finish();
      current.dispose(); encoder = null;
      phase = 'naming'; changed();
      const now = new Date(), pad = n => String(n).padStart(2, '0');
      const defaultName = `my-circuit-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.gif`;
      const name = await dialog.prompt({
        title: t('下载 GIF 录像'),
        label: t('文件名'),
        value: defaultName,
        confirmLabel: t('下载')
      });
      if (name !== null) {
        const filename = name.trim() || defaultName;
        const url = URL.createObjectURL(new Blob([bytes], {type:'image/gif'}));
        const link = document.createElement('a'); link.href = url; link.download = /\.gif$/i.test(filename) ? filename : filename + '.gif';
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      phase = 'idle'; changed();
    } catch (error) { fail(error); }
  }
  return {
    status,
    async toggle(identity, mode = 'drawing') {
      if (phase === 'recording') {
        // 手动停止时保留刚触发的最后一帧。共享源结束则立即导出已有帧。
        if (capturing) stopping = true;
        else await stop();
        return;
      }
      if (phase !== 'idle') return;
      frames = width = height = 0;
      if (mode === 'screen') {
        phase = 'requesting'; changed();
        try {
          screen = await openScreen({ onEnded: () => void stop() });
        } catch (error) {
          phase = 'idle'; changed();
          if (!['NotAllowedError', 'AbortError'].includes(error.name)) toast.show(t('无法录屏：{error}', { error: error.message }));
          return;
        }
      }
      try {
        phase = 'recording';
        encoder = encoderFactory({onError:fail,onLimit:() => void stop(t('录像达到资源上限，已自动结束'))});
        previous = typeof identity === 'function' ? identity() : identity;
        changed();
        frame();
      } catch (error) { fail(error); }
    },
    observe(identity, force = false) {
      if (phase !== 'recording' || stopping) return;
      if (force || !previous || identity.some((value, i) => value !== previous[i])) {
        previous = identity; frame();
      }
    }
  };
}
