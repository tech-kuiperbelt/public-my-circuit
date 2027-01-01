import { componentBounds } from '../core/geometry.js';
import { isDisplayType } from '../core/display.js';
import { canEditDraftStructure } from './encapsulation-model.js';
import { worldToScreen } from './view.js';
import { createDisplayWindows } from './display-windows.js';
import { createRomWindows } from './rom-windows.js';
import { createToneWindows } from './tone-windows.js';
import { createBuzzerWindows } from './buzzer-windows.js';

export function createDeviceController({ app, canvas, clockRuntime, ensureSimulationLoop, onWindowStateChange }) {
  const { audioEngine, toneSync } = app;
  const display = createDisplayWindows({
    onRender: () => app.render(),
    onChange: onWindowStateChange
  });
  const rom = createRomWindows({
    onChange: (id, patch) => app.setRomContent(id, patch),
    onWindowStateChange
  });
  const tone = createToneWindows({
    onConfig: (id, patch) => app.setToneConfig(id, patch),
    onPreview: id => app.previewTone(id),
    audioEngine,
    onChange: onWindowStateChange
  });
  const buzzer = createBuzzerWindows({
    onConfig: (id, patch) => app.setBuzzerConfig(id, patch),
    onPreview: id => app.previewBuzzer(id),
    audioEngine,
    onChange: onWindowStateChange
  });
  let lastDraft = null;

  function canEdit() {
    return Boolean(app.session?.canEdit() &&
      (!app.draft || (canEditDraftStructure(app.draft) && !app.draft.inspection)));
  }

  function reset({ preserveHistory = false } = {}) {
    // 恢复历史时保留仍属于当前图纸的窗口，由下一次 sync 清理已删除的元件。
    if (!preserveHistory) {
      for (const windows of [rom, display, tone, buzzer]) windows.closeAll();
    }
    toneSync.stopAll();
  }

  const readLayer = typeof app.readLayerEvaluation === 'function'
    ? targetPath => app.readLayerEvaluation(targetPath)
    : undefined;

  function syncAudio() {
    toneSync.sync({
      state: app.state,
      evaluation: app.evaluation,
      definitions: app.getDefinitions(),
      paused: !app.draft && clockRuntime.paused,
      active: !document.hidden,
      readLayer
    });
  }

  function sync() {
    const draft = app.draft || null;
    if (draft !== lastDraft) {
      reset();
      lastDraft = draft;
    }
    const editable = canEdit();
    rom.sync(app.state, app.evaluation, editable);
    display.sync(app.state, app.evaluation);
    tone.sync(app.state, app.evaluation, { editable, hidden: false });
    buzzer.sync(app.state, app.evaluation, { editable, hidden: false });
    syncAudio();
  }

  function open(id, windows, matches) {
    const component = app.state.components[id];
    if (!component || !matches(component.type)) return false;
    const bounds = componentBounds(component, app.getDefinitions());
    const point = worldToScreen({ x: bounds.x + bounds.w, y: bounds.y }, app.view);
    const rect = canvas.getBoundingClientRect();
    windows.open(id, { x: rect.left + point.x + 10, y: rect.top + point.y });
    if (windows === display) display.sync(app.state, app.evaluation);
    else sync();
    ensureSimulationLoop();
    return true;
  }

  function visibilityChanged() {
    if (document.hidden) audioEngine.suspend();
    else syncAudio();
  }

  function refreshLocale() {
    rom.refreshLocale();
    display.refreshLocale();
    tone.refreshLocale();
    buzzer.refreshLocale();
    app.refreshDeviceLocale?.();
  }

  function exportWindowState() {
    return [
      ...display.exportState(),
      ...rom.exportState(),
      ...tone.exportState(),
      ...buzzer.exportState()
    ];
  }

  function restoreWindowState(entries, state = app.state, evaluation = app.evaluation) {
    if (!Array.isArray(entries)) return;
    const byType = { display: [], rom: [], tone: [], buzzer: [] };
    for (const entry of entries) {
      if (entry && byType[entry.type]) byType[entry.type].push(entry);
    }
    display.restoreState(byType.display, state, evaluation);
    rom.restoreState(byType.rom, state);
    tone.restoreState(byType.tone, state);
    buzzer.restoreState(byType.buzzer, state);
    sync();
    ensureSimulationLoop();
  }

  return {
    canEdit, reset, sync, syncAudio, visibilityChanged, refreshLocale,
    exportWindowState, restoreWindowState,
    openDisplay: id => open(id, display, isDisplayType),
    openRom: id => open(id, rom, type => type === 'ROM'),
    openTone: id => open(id, tone, type => type === 'TONE_GENERATOR'),
    openBuzzer: id => open(id, buzzer, type => type === 'BUZZER')
  };
}
