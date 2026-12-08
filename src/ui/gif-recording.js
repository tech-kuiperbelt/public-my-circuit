import { createGifEncoder } from './gif-encoder.js';

export function createGifRecording({ capture, dialog, toast, onChange, encoderFactory = createGifEncoder }) {
  let encoder = null, phase = 'idle', frames = 0, width = 0, height = 0, previous;
  const status = () => ({ phase, frames });
  const changed = () => onChange(status());
  function fail(error) {
    if (phase === 'idle' && !encoder) return;
    encoder?.dispose(); encoder = null; phase = 'idle'; changed();
    toast.show('录像失败：' + (error?.message || error));
  }
  function frame() {
    if (phase !== 'recording') return;
    try {
      const image = capture(width, height);
      if (!width) { width = image.width; height = image.height; }
      if (encoder.addFrame(image)) { frames++; changed(); }
      if (frames >= 300) void stop('已达到300帧，录像已结束');
    } catch (error) { fail(error); }
  }
  async function stop(message) {
    if (phase !== 'recording') return;
    phase = 'encoding'; changed();
    if (message) toast.show(message);
    const current = encoder;
    try {
      const bytes = await current.finish();
      current.dispose(); encoder = null;
      phase = 'naming'; changed();
      const now = new Date(), pad = n => String(n).padStart(2, '0');
      const defaultName = `my-circuit-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.gif`;
      const name = await dialog.prompt({ title: '下载 GIF 录像', label: '文件名', value: defaultName, confirmLabel: '下载' });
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
    toggle(identity) {
      if (phase === 'recording') { void stop(); return; }
      if (phase !== 'idle') return;
      try {
        encoder = encoderFactory({onError:fail,onLimit:() => void stop('录像达到资源上限，已自动结束')});
        phase = 'recording'; frames = 0; width = height = 0; previous = identity; frame();
      } catch (error) { fail(error); }
    },
    observe(identity, force = false) {
      if (phase !== 'recording') return;
      if (force || !previous || identity.some((value, i) => value !== previous[i])) {
        previous = identity; frame();
      }
    }
  };
}
