import {
  WINDOW_STATE_VERSION, createWindowStateCoordinator, loadWindowState
} from './window-state-store.js';

export function createWindowStateController({
  storage, app, componentBox, devices, clockWindows, operationPanelWindows,
  instanceCircuitWindows, syncClockWindows, syncOperationPanelWindows,
  reducedMotion, captureWorkbenchState, restoreWorkbenchState
}) {
  let lastMainWindows = [];
  const coordinator = createWindowStateCoordinator({ storage, capture: captureWindowState, debounceMs: 150 });

  function collectMainWindows() {
    return [
      ...(devices?.exportWindowState?.() || []),
      ...(clockWindows?.exportState?.() || []),
      ...(app.exportDeviceWindows?.() || []),
      ...(operationPanelWindows?.exportState?.() || []),
      ...(instanceCircuitWindows?.exportState?.() || [])
    ];
  }

  function captureWindowState() {
    if (!app.draft) lastMainWindows = collectMainWindows();
    const result = {
      version: WINDOW_STATE_VERSION,
      componentBox: componentBox?.getViewState?.() || { open: false, activePage: 0 },
      windows: lastMainWindows
    };
    const workbench = captureWorkbenchState();
    if (workbench) result.workbench = workbench;
    return result;
  }

  async function restore() {
    coordinator.suspend();
    try {
      const saved = loadWindowState(storage);
      if (!saved) return false;
      componentBox?.restoreViewState?.(saved.componentBox);
      if (!app.draft) {
        const list = Array.isArray(saved.windows) ? saved.windows : [];
        devices?.restoreWindowState?.(
          list.filter(w => w.type === 'display' || w.type === 'rom' || w.type === 'tone' || w.type === 'buzzer'),
          app.state,
          app.evaluation
        );
        clockWindows?.restoreState?.(list.filter(w => w.type === 'clock'), app.state);
        app.restoreDeviceWindows?.(list.filter(w => w.type === 'device'));
        // 操作面板与实例内部电路共享图层与 z 序，按 z 升序逐个恢复以保持精确层叠。
        const sharedLayerEntries = list
          .filter(w => w.type === 'operation-panel' || w.type === 'instance-circuit')
          .sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
        for (const entry of sharedLayerEntries) {
          if (entry.type === 'operation-panel') {
            operationPanelWindows?.restoreState?.([entry]);
          } else {
            instanceCircuitWindows?.restoreState?.([entry]);
          }
        }
        syncClockWindows();
        devices.sync();
        syncOperationPanelWindows(true);
        instanceCircuitWindows?.render?.(performance.now(), reducedMotion.matches);
        app.refreshDevice?.();
        app.render();
        lastMainWindows = collectMainWindows();
        if (saved.workbench) {
          await restoreWorkbenchState(saved.workbench);
        }
      }
      return true;
    } finally {
      coordinator.resume();
    }
  }

  function clear() {
    try {
      componentBox?.setOpen?.(false);
      lastMainWindows = [];
      coordinator.clear();
    } finally {
      coordinator.resume();
    }
  }

  return { restore, clear, suspend: coordinator.suspend, scheduleSave: coordinator.scheduleSave, flush: coordinator.flush };
}
