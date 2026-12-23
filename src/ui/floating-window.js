// 每类外设保留自己的图层、置顶顺序和元件 ID 空间。内容由 create(id) 构造。
export function createFloatingWindows(layerClass, css, create) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const layer = document.createElement('div');
  layer.className = layerClass;
  document.body.appendChild(layer);

  const windows = new Map();
  let order = 0;
  let dragging = null;

  function place(win, x = win.x, y = win.y) {
    win.x = Math.max(8, Math.min(x, window.innerWidth - win.element.offsetWidth - 8));
    win.y = Math.max(8, Math.min(y, window.innerHeight - win.element.offsetHeight - 8));
    win.element.style.left = win.x + 'px';
    win.element.style.top = win.y + 'px';
  }

  function resize() {
    for (const win of windows.values()) place(win);
  }

  function setHidden(hidden) {
    if (layer.hidden === hidden) return;
    layer.hidden = hidden;
    if (hidden) dragging?.stop();
    else resize();
  }

  function startDrag(win, event) {
    if (event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    dragging?.stop();
    const header = event.currentTarget;
    const { pointerId } = event;
    const dx = event.clientX - win.x;
    const dy = event.clientY - win.y;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function stop() {
      dragging = null;
      controller.abort();
      if (header.hasPointerCapture(pointerId)) header.releasePointerCapture(pointerId);
    }
    function endPointer(e) {
      if (e.pointerId === pointerId) stop();
    }
    dragging = { win, stop };
    if (event.isTrusted) header.setPointerCapture(pointerId);
    header.addEventListener('lostpointercapture', endPointer, options);
    window.addEventListener('pointermove', e => {
      if (e.pointerId === pointerId) place(win, e.clientX - dx, e.clientY - dy);
    }, options);
    window.addEventListener('pointerup', endPointer, options);
    window.addEventListener('pointercancel', endPointer, options);
    window.addEventListener('blur', stop, options);
  }

  function open(id, point) {
    const existing = windows.get(id);
    if (existing) {
      existing.element.style.zIndex = String(++order);
      return;
    }
    const win = create(id);
    const { element } = win;
    element.dataset.deviceWindow = '';
    element.addEventListener('pointerdown', event => {
      event.stopPropagation();
      element.style.zIndex = String(++order);
    });
    element.addEventListener('keydown', event => event.stopPropagation());
    element.querySelector('header').addEventListener('pointerdown', event => startDrag(win, event));
    if (!windows.size) window.addEventListener('resize', resize);
    windows.set(id, win);
    layer.appendChild(element);
    element.style.zIndex = String(++order);
    const anchor = point || { x: 80, y: 80 };
    const left = anchor.x + element.offsetWidth + 8 > window.innerWidth
      ? anchor.x - element.offsetWidth - 12 : anchor.x;
    place(win, left, anchor.y);
  }

  function close(id) {
    const win = windows.get(id);
    if (!win) return;
    if (dragging?.win === win) dragging.stop();
    windows.delete(id);
    if (!windows.size) window.removeEventListener('resize', resize);
    win.onClose?.();
    win.element.remove();
  }

  function closeAll() {
    for (const id of windows.keys()) close(id);
  }

  return { open, close, closeAll, windows, place, setHidden };
}

export function bindAutoplayNotice(win, audioEngine) {
  function sync() {
    win.autoplayNotice.hidden = !audioEngine?.getStatus?.().autoplayBlocked;
  }
  win.onClose = audioEngine?.onStateChange?.(sync);
  sync();
  return sync;
}
