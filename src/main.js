import { currentTheme, currentThemeMode, resolveTheme, saveTheme, canvasBackground } from './ui/theme.js';
import { currentLocale, setLocale, saveLocale, hasSavedLocale, applyDomTranslations, t } from './ui/i18n.js';
import { renderDescription } from './ui/description-markdown.js';
import { openShortcutDialog } from './ui/shortcut-dialog.js';
import { shortcutSlots, getShortcutSlots, defaults, readKey, loadShortcuts, saveShortcuts, pruneComponentShortcuts } from './ui/shortcuts.js';
import { createDeviceController } from './ui/device-controller.js';
import { showComponentHelp } from './ui/component-help.js';
import { displayObserver, resetDisplayObservations } from './ui/display-observation.js';
import { sealEvaluation, cloneReadonlySnapshot } from './core/readonly-evaluation.js';
import { synchronizeOperationPanel } from './ui/operation-panel-layout.js';
import { createComponentDefinitionMenu } from './ui/component-definition-menu.js';
import { createComponentPlacement } from './ui/component-placement.js';
import { createClockWindows } from './ui/clock-windows.js';
import { createAudioEngine } from './ui/audio-engine.js';
import { createToneSynchronizer } from './ui/tone-sync.js';
import { createOperationPanelWindows } from './ui/operation-panel-windows.js';
import { createInstanceCircuitWindows } from './ui/instance-circuit-windows.js';
import { createOperationPanelEditor } from './ui/operation-panel-editor.js';
import { validMapping } from './core/devices.js';
import { decodeToneState } from './core/tone.js';
import { decodeBuzzerState } from './core/buzzer.js';
import { resolveControlScene, setInstanceControl, releaseInstanceButtons } from './core/instance-control.js';
let clockWindows, operationPanelWindows, operationPanelEditor, instanceCircuitWindows;
const audioEngine = createAudioEngine();
const toneSync = createToneSynchronizer(audioEngine);
import { normalizeNetColors, setNetColorCommand } from './core/net-colors.js';
import { readNetColorsVisible, writeNetColorsVisible } from './ui/net-colors-preference.js';
import { createGifRecording } from './ui/gif-recording.js';
import { GIF_QUEUE_LIMIT } from './ui/gif-encoder.js';
let gifRecording;
import { readSignalDisplayLevel, writeSignalDisplayLevel } from './ui/floating-signals-preference.js';
import { createController } from "./ui/encapsulation-controller.js";
import { createPreview } from "./ui/encapsulation-preview.js";
import { createWorkbenchPresentation } from "./ui/workbench-presentation.js";
import { createPanel } from "./ui/encapsulation-panel.js";
import { cloneValue, rootDraftOf, mainWorkspace, draftRuntimeOptions, draftTestValues, invalidateDraftRuntime, evaluateDraft, PORT_NAME_MAX_LENGTH, suggestPortName, checkPortPick, addDraftPort, draftPortAnnotations, prepareDraftCommit, firstFreeSlotOnSide, moveDraftPort, freeSlotFor, normalizeDraftPorts, draftHasChanges, canEditDraftMetadata, canEditDraftStructure, extractLibraryErrorPortId, resolveDraftSaveErrorTarget } from "./ui/encapsulation-model.js";
// 入口：持有 state/view/selection，装配元件栏、工具栏、菜单、toast 与输入。
import { CLOCK_DEFAULT_PERIOD, CLOCK_MAX_PERIOD, CLOCK_MIN_PERIOD } from './core/entities.js';
import {
  SIMULATION_FRAME_BUDGET_MS,
  createClockRateMeter,
  formatClockHz,
  parseClockHz,
  planSimulationFrameTicks
} from './ui/clock-frequency.js';
import { createTopologyCache } from './core/topology-cache.js';
import { createState } from './core/state.js';
import { evaluateDynamic, getEvalProfile } from './core/dynamic.js';
import { createResidentRuntime } from './core/resident-runtime.js';
import { isPackedInternalEntry, rehydrateEvaluation } from './ui/compact-evaluation.js';
import {
  accumulateEvalProfile,
  averageEvalProfile,
  buildPerfBreakdown,
  formatPerfCount,
  getPerfMetricsModeNote,
  nextPerfMetricsMode,
  renderPerfBreakdown,
  syncPerfScrolling
} from './ui/perf-metrics-view.js';
import { commitResult } from './core/runtime.js';
import { createSnapshot, prepareSnapshotRestore, validateSnapshot, validatePackedSaveSnapshot, createSnapshotValidationCache } from './core/snapshot.js';
import { createEditHistory, captureDraftHistory, restoreDraftHistory } from './ui/edit-history.js';
import {
  advanceClockRuntime,
  createClockRuntime,
  hasRunningClock,
  reconcileClockRuntime,
  resetClockPulseCount,
  startManualClock,
  resetClockRuntime
} from './core/clock.js';
import { CELL, componentBounds, componentDefinition, componentPins, pointInBounds, slotOffset } from './core/geometry.js';

import { resetClocksCommand, setClockConfigCommand, setClockDisplayModeCommand, setClockPeriodCommand, setRomContentCommand, setToneConfigCommand, setBuzzerConfigCommand } from './core/commands.js';
import { hitPortAnnotation, hitPortAnnotationLabel, previewPortLabelRects, previewPortSlots, render, screenToWorld, worldToScreen } from './ui/view.js';
import { getOscillationHighlight, hasVisibleOscillationHighlight } from './ui/oscillation-highlight.js';
import { COMPONENT_SLOTS, createComponentBar, createToolBar } from './ui/toolbar.js';
import { createComponentBoxController } from './ui/component-box-controller.js';
import { createComponentBox, currentBoxSize, saveBoxSize } from './ui/component-box.js';
import { buildCustomItems, createToolbarLayoutStore, itemKey } from './ui/component-inventory.js';
import { createToast } from './ui/toast.js';
import { createMenu } from './ui/menu.js';
import { cursorSpec, eraserCursor, inspectCursor, itemCursor } from './ui/cursor.js';
import { attachInput } from './ui/input.js';
import { createFrameForm } from './ui/frame-form.js';
import { createDialog } from './ui/dialog.js';
import { createSheetSearchBar } from './ui/sheet-search-bar.js';
import {
  SEARCH_FLASH_CYCLES,
  SEARCH_FLASH_DURATION_MS,
  searchResultBounds,
  searchResultSelection
} from './ui/sheet-search.js';
import { createSessionStore } from './ui/session-store.js';
import { createSessionController } from './ui/session-controller.js';
import { createSessionUi } from './ui/session-ui.js';
import { createBundleController } from './ui/bundle-controller.js';
import { hasComponentIcon, normalizeIconBadge } from './ui/component-icons.js';
import { createIconPicker } from './ui/icon-picker.js';
import { createWindowStateController } from './ui/window-state-controller.js';
import { createWorkbenchState } from './ui/workbench-state.js';

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lastOscillationPaint = -Infinity;
let simulationRafId = null;
let renderRafId = null;
let viewRenderRafId = null;
let lastPanelRenderKey = null;
let scheduledComponents = null;
let cachedBuzzerComponents = null;
let cachedBuzzerIds = [];

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Object.is(a, b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  let countA = 0;
  for (const k in a) {
    if (!Object.prototype.hasOwnProperty.call(a, k) || a[k] === undefined) continue;
    countA += 1;
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
  }
  let countB = 0;
  for (const k in b) {
    if (Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined) countB += 1;
  }
  return countA === countB;
}
const componentsElement = document.getElementById('components');
const componentBoxElement = document.getElementById('component-box');
const componentBoxToggleElement = document.getElementById('component-box-toggle');
const componentBoxTabsElement = document.getElementById('component-box-tabs');
const componentBoxTabsPrevElement = document.getElementById('component-box-tabs-prev');
const componentBoxTabsNextElement = document.getElementById('component-box-tabs-next');
const componentBoxPageElement = document.getElementById('component-box-page');
const toolsElement = document.getElementById('tools');
const bundleFileInput = document.getElementById('bundle-file-input');
const toastElement = document.getElementById('toast');
const placementHintElement = document.getElementById('placement-hint');
const menuElement = document.getElementById('menu');
const frameFormElement = document.getElementById('frame-form');
const pinTooltipElement = document.getElementById('pin-tooltip');
const pinTooltipName = document.getElementById('pin-tooltip-name');
const pinTooltipMeta = document.getElementById('pin-tooltip-meta');
const encapPanel = document.getElementById('encap-panel');
const encapBackdrop = document.getElementById('encap-backdrop');
const encapMainBlocker = document.getElementById('encap-main-blocker');
const encapMainNoteText = document.getElementById('encap-main-note-text');
const encapExpand = document.getElementById('encap-expand');
const encapWorkbench = document.getElementById('encap-workbench');
const encapTab = document.getElementById('encap-tab');
const sideTabs = document.getElementById('side-tabs');
const encapWorkbenchHeader = document.getElementById('encap-workbench-header');
const encapWorkbenchTitle = document.getElementById('encap-workbench-title');
const encapWorkbenchCrumb = document.getElementById('encap-workbench-crumb');
const encapWorkbenchFooter = document.getElementById('encap-workbench-footer');
const encapCanvasWindow = document.getElementById('encap-canvas-window');
const encapClose = document.getElementById('encap-close');
const encapCloseDialog = document.getElementById('encap-close-dialog');
const encapCloseCancel = document.getElementById('encap-close-cancel');
const encapCloseDiscard = document.getElementById('encap-close-discard');
const encapCloseSave = document.getElementById('encap-close-save');
const encapKind = document.getElementById('encap-kind');
const encapName = document.getElementById('encap-name');
const encapIconTrigger = document.getElementById('encap-icon-trigger');
const encapIconBadge = document.getElementById('encap-icon-badge');
const encapIconCurrent = document.getElementById('encap-icon-current');
const encapIconCurrentLabel = document.getElementById('encap-icon-current-label');
const encapIconMenu = document.getElementById('encap-icon-menu');
const encapRows = document.getElementById('encap-rows');
const encapCols = document.getElementById('encap-cols');
const encapAnnotate = document.getElementById('encap-annotate');
const encapRemovePort = document.getElementById('encap-remove-port');
const encapCopy = document.getElementById('encap-copy');
const encapEdit = document.getElementById('encap-edit');
const encapReadonly = document.getElementById('encap-readonly');
const encapSave = document.getElementById('encap-save');
const encapHint = document.getElementById('encap-hint');
const encapPorts = document.getElementById('encap-ports');
const encapInputs = document.getElementById('encap-inputs');
const encapReferences = document.getElementById('encap-references');
const encapPreview = document.getElementById('encap-preview');
const encapPortSection = document.getElementById('encap-port-section');
const encapPreviewTabs = [
  ['general', document.getElementById('encap-preview-general'), document.getElementById('encap-general-section')],
  ['layout', document.getElementById('encap-preview-layout'), encapPortSection],
  ['operation', document.getElementById('encap-preview-operation'), document.getElementById('encap-operation-section')],
  ['test', document.getElementById('encap-preview-test'), document.getElementById('encap-input-section')],
  ['references', document.getElementById('encap-preview-references'), document.getElementById('encap-reference-section')]
];

const toast = createToast(toastElement);
const menu = createMenu(menuElement);
const frameForm = createFrameForm(frameFormElement);
const dialog = createDialog(document.getElementById('app-dialog'));
let searchBar = null;

function hidePinTooltip() {
  if (!pinTooltipElement) {
    return;
  }
  pinTooltipElement.hidden = true;
  pinTooltipName.textContent = '';
  pinTooltipMeta.textContent = '';
  pinTooltipMeta.hidden = false;
}

function positionPinTooltip(screenPoint) {
  if (!pinTooltipElement) {
    return;
  }
  const rect = pinTooltipElement.getBoundingClientRect();
  const cursor = screenPoint || { x: 0, y: 0 };
  const maxX = Math.max(8, window.innerWidth - rect.width - 8);
  const maxY = Math.max(8, window.innerHeight - rect.height - 8);
  pinTooltipElement.style.left = Math.min(Math.max(8, cursor.x + 14), maxX) + 'px';
  pinTooltipElement.style.top = Math.min(Math.max(8, cursor.y + 14), maxY) + 'px';
}

function browserLocalStorage() {
  try {
    return window.localStorage;
  } catch (error) {
    return null;
  }
}

let shortcuts = loadShortcuts(browserLocalStorage());

function applyShortcuts(bindings) {
  shortcuts = bindings;
  try {
    saveShortcuts(browserLocalStorage(), shortcuts);
  } catch {
    toast.show(t('无法保存到浏览器，快捷键仅本次有效'));
  }
}

function activateShortcut(key) {
  if (Object.hasOwn(defaults, key)) return toolBar.activateTool(key);
  // 工作台可能临时隐藏元件。只激活当前可用项，保留完整配置。
  const items = key.startsWith('custom:') ? componentInventory.customs : componentInventory.systems;
  const item = items.find(candidate => candidate.key === key);
  if (item) activateItem(item.type, item.definitionId);
}

const toolbarLayoutStore = createToolbarLayoutStore(browserLocalStorage());
const boxController = createComponentBoxController({
  store: toolbarLayoutStore,
  systemSlots: COMPONENT_SLOTS,
  getDefinitions: () => app.getDefinitions(),
  getHiddenTypes: () => app.draft ? ['CLOCK'] : [],
  onChange: refreshComponentSurfaces
});

let componentBar = null;
let componentBox = null;
let componentInventory = null;
let iconPicker = null;
let toolBar = null;
let session = null;
let bundleController = null;
const mainTopology = createTopologyCache();
const runtimeValidationCache = createSnapshotValidationCache();

function isPackedCompactEvaluation(evaluation) {
  const internal = evaluation && typeof evaluation === 'object' ? evaluation.internal : null;
  if (!internal || typeof internal !== 'object') return false;
  for (const id of Object.keys(internal)) {
    if (isPackedInternalEntry(internal[id])) return true;
  }
  return false;
}

function cloneMainHistoryEntry(snapshot) {
  if (snapshot && isPackedCompactEvaluation(snapshot.evaluation)) {
    const { evaluation, ...rest } = snapshot;
    return { ...structuredClone(rest), evaluation };
  }
  return cloneReadonlySnapshot(snapshot);
}

const mainHistory = createEditHistory(10, { clone: cloneMainHistoryEntry });
let historyOwner = null;

// 主图纸常驻平坦 Arena 运行时（仅管理主图纸；封装草稿仍由 evaluateDraft 独立管理）。
let mainResidentRuntime = null;
let mainResidentLibrary = null;
let mainResidentPackedCache = new Map();

function invalidateMainResidentRuntime() {
  mainResidentRuntime = null;
  mainResidentLibrary = null;
  mainResidentPackedCache.clear();
}

function ensureMainResidentRuntime() {
  if (app.draft) return null;
  if (mainResidentRuntime && mainResidentLibrary === app.library) {
    return mainResidentRuntime;
  }
  if (!app.state || !app.evaluation || app.evaluation.ok !== true || !app.evaluation.pinValue) {
    return null;
  }
  const built = mainTopology.get(app.state, app.library, false).built;
  const rt = createResidentRuntime(app.state, {
    definitions: app.library,
    initialEvaluation: app.evaluation,
    built,
    shareStaticTables: true,
    sealResult: true
  });
  if (!rt) return null;
  mainResidentRuntime = rt;
  mainResidentLibrary = app.library;
  mainResidentPackedCache.clear();
  return rt;
}

function syncAppFromResident(nextState) {
  const prevComponents = app.state.components;
  app.state = nextState;
  scheduledComponents = nextState.components;
  if (cachedBuzzerComponents === prevComponents) {
    cachedBuzzerComponents = nextState.components;
  }
  const view = mainResidentRuntime.readLayerView([]);
  if (view) app.evaluation = view;
}

function materializeFullMainEvaluation() {
  if (!app.draft && mainResidentRuntime) {
    return mainResidentRuntime.materializeEvaluation();
  }
  return app.evaluation;
}

function captureMainCompactSnapshot(state) {
  if (!app.draft && mainResidentRuntime && mainResidentRuntime.status === 'stable') {
    const rootView = mainResidentRuntime.readLayerView([]);
    if (rootView) {
      const customIds = mainResidentRuntime.rootFlat.customIds;
      if (customIds.length === 0) {
        return { state: structuredClone(state), evaluation: rootView };
      }
      const internal = {};
      let allPacked = true;
      for (let i = 0; i < customIds.length; i += 1) {
        const id = customIds[i];
        const version = mainResidentRuntime.getTopCustomVersion(id);
        const cached = mainResidentPackedCache.get(id);
        if (cached && cached.version === version) {
          internal[id] = cached.packed;
          continue;
        }
        const packed = mainResidentRuntime.packTopCustomEntry(id);
        if (!packed) {
          allPacked = false;
          break;
        }
        Object.freeze(packed);
        mainResidentPackedCache.set(id, { version, packed });
        internal[id] = packed;
      }
      if (allPacked) {
        Object.freeze(internal);
        const compactEval = Object.freeze({ ...rootView, internal });
        return { state: structuredClone(state), evaluation: compactEval };
      }
    }
  }
  return cloneReadonlySnapshot({ state, evaluation: materializeFullMainEvaluation() });
}

const clockRuntime = createClockRuntime();
const clockRateMeter = createClockRateMeter();
const clockPulseCount = id => clockRuntime.schedule.get(id)?.pulseCount ?? 0;
const clockActualHz = id => clockRateMeter.getHz(id);
let clockAccumulatorMs = 0;
let lastFrameTime = null;
let lastRateMeterIds = [];

function clockScheduleKeysMatch(schedule, prevIds) {
  if (schedule.size !== prevIds.length) return false;
  for (let i = 0; i < prevIds.length; i += 1) {
    if (!schedule.has(prevIds[i])) return false;
  }
  return true;
}

function syncClockRateMeter(nowMs = performance.now()) {
  if (app.draft) return false;
  if (scheduledComponents !== app.state.components) {
    reconcileClockRuntime(clockRuntime, app.state);
    scheduledComponents = app.state.components;
  }
  const schedule = clockRuntime.schedule;
  if (schedule.size === 0) {
    if (lastRateMeterIds.length > 0) {
      clockRateMeter.clear();
      lastRateMeterIds = [];
    }
    return false;
  }
  const stable = !document.hidden &&
    app.evaluation?.ok === true &&
    app.evaluation.status === 'stable';
  const components = app.state.components;
  let frequencyDisplayChanged = false;
  for (const [id, entry] of schedule) {
    const component = components[id];
    if (!component || component.type !== 'CLOCK') continue;
    const active = stable &&
      entry.nextEdge !== null &&
      (!clockRuntime.paused || entry.manual);
    const changed = clockRateMeter.record(id, {
      pulseCount: entry.pulseCount ?? 0,
      period: entry.period ?? null,
      active,
      nowMs
    });
    if (changed && component.displayMode === 'frequency') {
      frequencyDisplayChanged = true;
    }
  }
  if (!clockScheduleKeysMatch(schedule, lastRateMeterIds)) {
    clockRateMeter.prune(schedule);
    lastRateMeterIds = Array.from(schedule.keys());
  }
  return frequencyDisplayChanged;
}

let windowState = null;
const scheduleWindowStateSave = () => windowState?.scheduleSave();

// 仅在当前视图会话显示，主图纸和各级工作台可有同名实例。
const visibleIdsByWorkspace = new WeakMap();
const app = {
  get visibleInstanceIds() {
    const workspace = this.draft || this;
    if (!visibleIdsByWorkspace.has(workspace)) visibleIdsByWorkspace.set(workspace, new Set());
    return visibleIdsByWorkspace.get(workspace);
  },
  state: createState(),
  library: { definitions: {} },
  showNetColors: readNetColorsVisible(browserLocalStorage()),
  perfMetricsEnabled: false,
  perfMetricsMode: '5s',
  perfMetricsWindowMs: 5000,
  perfMetricsEvaluation: null,
  signalDisplayLevel: readSignalDisplayLevel(browserLocalStorage()),
  placeDefinitionId: null,
  draft: null,
  view: { scale: 2, pan: { x: 100, y: 100 } },
  selection: { kind: null, id: null },
  mode: 'select',
  placeType: null,
  tool: null,
  overlay: {
    preview: null,
    hoverAnchor: null,
    hoverEndpoint: null,
    hoverPin: null,
    hoverPortId: null,
    dragGhost: null,
    wireStart: null,
    rubber: null,
    wireDrag: null,
    endpointDrag: null,
    marquee: null,
    groupDrag: null,
    copyGhost: null,
    placementConflict: null,
    frameDraw: null,
    frameDrag: null,
    portDrag: null,
    saveErrorHighlight: null
  },
  evaluation: { ok: true, lampOn: {} },
  session: null,

  getState() {
    return this.state;
  },
  getDefinitions() {
    return this.draft ? this.draft.library : this.library;
  },
  readLayerEvaluation(path) {
    if (this.draft || !mainResidentRuntime) return undefined;
    return mainResidentRuntime.readLayerView(path);
  },
  getLayerVersion(path) {
    if (this.draft || !mainResidentRuntime) return undefined;
    return mainResidentRuntime.getLayerVersion(path);
  },
  getClockStatus(id) {
    const entry = clockRuntime.schedule.get(id);
    return {
      pulseCount: clockPulseCount(id),
      actualHz: clockActualHz(id),
      remainingCycles: Math.ceil((entry?.remainingEdges ?? 0) / 2),
      blocked: app.evaluation?.status !== 'stable' || !app.evaluation.ok
    };
  },
  openClockWindow(id) {
    const clock = this.state.components[id];
    if (this.draft || !this.canEdit() || clock?.type !== 'CLOCK') return false;
    const bounds = componentBounds(clock);
    const point = worldToScreen({x: bounds.x + bounds.w, y: bounds.y}, this.view);
    const rect = canvas.getBoundingClientRect();
    clockWindows.open(id, {x: rect.left + point.x + 10, y: rect.top + point.y});
    syncClockWindows();
    return true;
  },
  openComponentHelp(type, definition) {
    return showComponentHelp(dialog, type, definition);
  },
  openDisplayWindow(id) {
    return devices.openDisplay(id);
  },
  openRomWindow(id) {
    return devices.openRom(id);
  },
  setRomContent(id, patch) {
    const rom = this.state.components[id];
    if (rom?.type !== 'ROM') return false;
    return this.commit(setRomContentCommand(this.state, id, patch), { inputOnly: true });
  },
  openToneWindow(id) {
    return devices.openTone(id);
  },
  setToneConfig(id, patch) {
    const comp = this.state.components[id];
    if (comp?.type !== 'TONE_GENERATOR') return false;
    return this.commit(setToneConfigCommand(this.state, id, patch));
  },
  previewTone(id) {
    const comp = this.state.components[id];
    if (comp?.type !== 'TONE_GENERATOR') return false;
    const decoded = decodeToneState(comp, this.evaluation && this.evaluation.pinValue, id);
    return audioEngine.previewNote(decoded.tone, decoded.volumePercent, 60);
  },
  openBuzzerWindow(id) {
    return devices.openBuzzer(id);
  },
  setBuzzerConfig(id, patch) {
    const comp = this.state.components[id];
    if (comp?.type !== 'BUZZER') return false;
    return this.commit(setBuzzerConfigCommand(this.state, id, patch));
  },
  previewBuzzer(id) {
    const comp = this.state.components[id];
    if (comp?.type !== 'BUZZER') return false;
    const decoded = decodeBuzzerState(comp, this.evaluation && this.evaluation.pinValue, id);
    return audioEngine.previewOscillator(decoded.frequency, decoded.waveform, decoded.volume);
  },
  audioEngine,
  toneSync,
  editClockPeriod(componentId) {
    return editClockPeriod(componentId);
  },
  setClockDisplayMode(componentId, displayMode) {
    if (this.draft || !this.canEdit()) return false;
    const clock = this.state.components[componentId];
    if (clock?.type !== 'CLOCK') return false;
    const current = clock.displayMode === 'frequency' ? 'frequency' : 'count';
    if (current === displayMode) return true;
    const ok = this.commit(setClockDisplayModeCommand(this.state, componentId, displayMode));
    if (ok) this.render();
    return ok;
  },
  openEncapsulationEditor(definitionId, options) {
    return openEncapsulationEditor(definitionId, options);
  },
  closeEncapsulationEditor() {
    closeEncapsulationEditor();
  },
  saveEncapsulationEditor() {
    return saveEncapsulationEditor();
  },
  setLibrary(library, change = {}) {
    const next = library && library.definitions ? library : { definitions: {} };
    if (change.mutationKind !== 'update-metadata' &&
        !deepEqual(this.library, next)) mainHistory.clear();
    invalidateMainResidentRuntime();
    runtimeValidationCache.clear();
    mainTopology.clear();
    this.library = next;
    syncHistoryTools();
  },
  getHistory() {
    return this.draft ? this.draft.history : mainHistory;
  },
  canMoveHistory() {
    return Boolean(session && session.canEdit() && (!this.draft || canEditDraftMetadata(this.draft)) &&
      !(encapCloseDialog && !encapCloseDialog.hidden) && !(encapSave && encapSave.disabled));
  },
  // 草稿属性与端口操作也属于编辑，但不经过电路 command 提交。
  editDraftHistory(edit) {
    const draft = this.draft;
    if (!draft || !this.canMoveHistory()) return false;
    const before = captureDraftHistory(draft);
    const result = edit();
    if (result === false || (result && result.ok === false)) return false;
    const changed = Object.keys(before).some(field => !deepEqual(before[field], draft[field]));
    if (changed) {
      draft.history.record(before);
      this.overlay.saveErrorHighlight = null;
      scheduleWindowStateSave();
    }
    syncHistoryTools();
    return result === undefined ? true : result;
  },
  moveHistory(direction) {
    syncHistoryTools();
    if (!this.canMoveHistory()) return false;
    const history = this.getHistory();
    if (!history) return false;
    const draft = this.draft;
    operationPanelWindows?.releaseAll();
    const current = draft ? captureDraftHistory(draft) : captureMainCompactSnapshot(this.state);
    const moved = history.move(direction, current, snapshot => {
      // 主图纸使用与首次 Session 加载相同的只读校验，先验证再替换。
      const candidate = draft
        ? null
        : (isPackedCompactEvaluation(snapshot.evaluation)
          ? { state: snapshot.state, evaluation: rehydrateEvaluation(snapshot.evaluation, this.library) }
          : snapshot);
      const prepared = draft ? null : prepareSnapshotRestore(candidate, { definitions: this.library, validationCache: runtimeValidationCache });
      if (prepared && !prepared.ok) {
        toast.show(t('历史快照无法恢复：{reason}', { reason: prepared.reason }));
        return false;
      }
      if (input) input.cancel({ discardButton: true });
      preview.resetInteraction();
      if (iconPicker) iconPicker.close();
      if (draft) {
        restoreDraftHistory(draft, snapshot);
        this.state = draft.state;
        this.evaluation = draft.evaluation;
        resetDisplayObservations(this.evaluation);
        this.overlay.saveErrorHighlight = null;
        releaseRestoredOperationButtons();
        this.selection = { kind: null, id: null };
        for (const key of Object.keys(this.overlay)) this.overlay[key] = null;
        this.setMode('select');
        menu.close();
        frameForm.close();
        hidePinTooltip();
        // 工具栏 pointerdown 不会自然提交/失焦文本框，强制同步恢复值。
        encapName.value = draft.name;
        encapIconBadge.value = draft.iconBadge || '';
        encapRows.value = String(draft.rows);
        encapCols.value = String(draft.cols);
        syncDraftPanel();
        updateRuntimeStatus();
        this.render();
      } else {
        this.applyWorkspace({ state: prepared.state, evaluation: prepared.evaluation, view: this.view }, {
          preserveHistory: true
        });
        session.notifyCommit();
      }
      // 原样恢复按住状态；由下一次 pointerup/cancel/blur 释放，避免永久卡住。
      if (input && input.trackRestoredButtons) input.trackRestoredButtons();
      return true;
    });
    syncHistoryTools();
    return moved;
  },
  isWorkbenchExpanded() { return workbenchPresentation.isExpanded(); },
  getView() {
    return this.view;
  },
  setView(view) {
    this.view = view;
    this.overlay.hoverPin = null;
    this.overlay.hoverPortId = null;
    hidePinTooltip();
    if (session && !this.draft) {
      session.notifyView();
    } else if (this.draft) {
      scheduleWindowStateSave();
    }
  },
  centerOnBounds(bounds) {
    if (!bounds || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.maxX) ||
        !Number.isFinite(bounds.minY) || !Number.isFinite(bounds.maxY)) {
      return;
    }
    const width = canvas && canvas.width ? canvas.width : window.innerWidth;
    const height = canvas && canvas.height ? canvas.height : window.innerHeight;
    const scale = this.view.scale;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    this.setView({
      scale,
      pan: {
        x: width / 2 - cx * scale,
        y: height / 2 - cy * scale
      }
    });
  },
  setHoverPort(portId) {
    const next = portId || null;
    if (this.overlay.hoverPortId === next) {
      return;
    }
    this.overlay.hoverPortId = next;
    this.render();
  },
  // 悬停管脚：只读取已有 evaluation.pinValue，不触发求值。
  setHoverPin(pin, screenPoint) {
    if (!pin) {
      this.overlay.hoverPin = null;
      hidePinTooltip();
      this.render();
      return;
    }
    const component = this.state.components[pin.componentId];
    const def = component
      ? (componentPins(component, this.getDefinitions()) || []).find(function (item) {
        return item.id === pin.pinId;
      })
      : null;
    if (!component || !def) {
      this.overlay.hoverPin = null;
      hidePinTooltip();
      this.render();
      return;
    }
    this.overlay.hoverPin = {
      componentId: pin.componentId,
      pinId: pin.pinId,
      point: { x: pin.point.x, y: pin.point.y }
    };
    if (!pinTooltipElement) {
      this.render();
      return;
    }
    const key = pin.componentId + ':' + pin.pinId;
    const hasValue = this.evaluation && this.evaluation.pinValue &&
      Object.prototype.hasOwnProperty.call(this.evaluation.pinValue, key);
    pinTooltipName.textContent = def.label || def.id;
    const pinKind = def.passive ? t('端子') : (def.dir === 'in' ? 'IN' : 'OUT');
    const pinSource = component.type === 'CUSTOM' ? (component.definitionId || 'CUSTOM') : component.type;
    pinTooltipMeta.textContent = hasValue
      ? t('{kind} · {source} · 值 {value}', { kind: pinKind, source: pinSource, value: this.evaluation.pinValue[key] })
      : `${pinKind} · ${pinSource}`;
    pinTooltipMeta.hidden = false;
    pinTooltipElement.hidden = false;
    positionPinTooltip(screenPoint || worldToScreen(pin.point, this.view));
    this.render();
  },
  // 悬停有图标的封装元件：图纸上不绘制名称，改用 tooltip 显示定义名称。
  setHoverComponent(componentId, screenPoint) {
    const component = componentId ? this.state.components[componentId] : null;
    const definition = component && component.type === 'CUSTOM'
      ? componentDefinition(component, this.getDefinitions())
      : null;
    if (!component || !definition || !hasComponentIcon(definition.icon) || !pinTooltipElement) {
      hidePinTooltip();
      return;
    }
    pinTooltipName.textContent = definition.name || definition.id || 'CUSTOM';
    pinTooltipMeta.textContent = '';
    pinTooltipMeta.hidden = true;
    pinTooltipElement.hidden = false;
    const bounds = componentBounds(component, this.getDefinitions());
    const point = bounds
      ? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
      : { x: component.cx * CELL, y: component.cy * CELL };
    positionPinTooltip(screenPoint || worldToScreen(point, this.view));
  },
  getSelection() {
    return this.selection;
  },
  setSelection(selection) {
    this.selection = selection || { kind: null, id: null };
    operationPanelEditor?.syncSelection(this.selection);
    if (this.draft) {
      syncDraftPortButtons();
      syncDraftPortSelectionHighlight();
      renderDraftPreview();
    }
  },
  hitPort(screen, raw) {
    if (!this.draft) {
      return null;
    }
    const hit = hitPortAnnotation(draftPortAnnotations(this.draft), this.view, screen, ctx);
    if (!hit || raw) {
      return hit;
    }
    const world = screenToWorld(screen, this.view);
    for (const component of Object.values(this.state.components || {})) {
      if (pointInBounds(world, componentBounds(component, this.draft.library), false)) {
        return null;
      }
    }
    return hit;
  },
  hitPortLabel(screen) {
    if (!this.draft) {
      return null;
    }
    return hitPortAnnotationLabel(draftPortAnnotations(this.draft), this.view, screen, ctx);
  },
  editPortLabel(portId) {
    return editDraftPortLabel(portId);
  },
  removePort(portId) {
    const draft = this.draft;
    if (!canEditDraftStructure(draft)) {
      return false;
    }
    if (!(draft.ports || []).some(function (port) { return port.id === portId; })) {
      return false;
    }
    if (!removeDraftPort(portId)) return false;
    if (this.selection.kind === 'port') {
      this.setSelection({ kind: null, id: null });
    }
    return true;
  },
  previewPortSlots() {
    if (!this.draft || !encapPreview) {
      return [];
    }
    const rect = encapPreview.getBoundingClientRect();
    return previewPortSlots(
      rect.width,
      rect.height,
      draftPreviewDefinition(this.draft),
      this.draft.previewZoom
    )
      .map(function (slot) {
        return Object.assign({}, slot, {
          clientX: rect.left + slot.point.x,
          clientY: rect.top + slot.point.y
        });
      });
  },
  previewPortLabels() {
    if (!this.draft || !encapPreview) {
      return [];
    }
    const rect = encapPreview.getBoundingClientRect();
    return previewPortLabelRects(
      rect.width,
      rect.height,
      draftPreviewDefinition(this.draft),
      ctx,
      this.draft.previewZoom
    ).map(function (label) {
      return Object.assign({}, label, {
        clientX: rect.left + label.rect.x,
        clientY: rect.top + label.rect.y
      });
    });
  },
  previewPortLabelAt(clientX, clientY) {
    if (!this.draft || !encapPreview) {
      return null;
    }
    const rect = encapPreview.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const labels = previewPortLabelRects(
      rect.width,
      rect.height,
      draftPreviewDefinition(this.draft),
      ctx,
      this.draft.previewZoom
    );
    for (let index = labels.length - 1; index >= 0; index -= 1) {
      const label = labels[index];
      const box = label.rect;
      if (localX >= box.x - 2 && localX <= box.x + box.width + 2 &&
          localY >= box.y - 2 && localY <= box.y + box.height + 2) {
        return label;
      }
    }
    return null;
  },
  previewPortTarget(clientX, clientY, portId) {
    return preview.previewPortTarget(this.draft, clientX, clientY, portId);
  },
  setPortDrag(portId, target) {
    this.overlay.portDrag = portId ? { portId, target: target || null } : null;
    if (this.draft) {
      renderDraftPreview();
    }
  },
  dropPortAt(clientX, clientY, portId) {
    const target = preview.hitPreviewPortSlot(this.draft, clientX, clientY);
    this.overlay.portDrag = null;
    const moved = target ? moveDraftPortToSlot(portId, target.side, target.slot) : false;
    if (this.draft) {
      renderDraftPreview();
    }
    app.render();
    return moved;
  },
  getMode() {
    return this.mode;
  },
  setMode(mode) {
    if (this.isDraftStructureLocked() && mode !== 'select') {
      mode = 'select';
    }
    const redrawCopy = input?.cancelCopyForModeChange(mode);
    const clearConflict = Boolean(this.overlay.placementConflict);
    this.overlay.placementConflict = null;
    this.mode = mode;
    if (mode === 'select' || mode === 'annotate' || mode === 'erase-port') {
      this.placeType = null;
      this.placeDefinitionId = null;
      this.tool = null;
    }
    const active = mode === 'select' ? null : this.tool;
    if (componentBar) {
      componentBar.setActive(active);
    }
    if (componentBox) {
      componentBox.setActive(active, this.placeDefinitionId);
    }
    if (toolBar) {
      toolBar.setActive(active);
      syncSimulationToolState();
    }
    updateCursor();
    updatePlacementHint();
    if (this.draft) {
      syncDraftPortButtons();
    }
    if (redrawCopy || clearConflict) this.render();
  },
  isReadOnlyDraft() {
    return Boolean(this.draft && this.draft.readOnly);
  },
  isDraftStructureLocked() {
    return Boolean(this.draft && !canEditDraftStructure(this.draft));
  },
  canEdit() {
    return this.draft ? canEditDraftMetadata(this.draft) : (session ? session.canEdit() : false);
  },
  // Session 恢复/New/导入/编辑历史：直接替换完整工作现场，不调用 app.commit。
  applyWorkspace(workspace, options) {
    if (!options?.preserveHistory && !options?.preserveClockRuntime) visibleIdsByWorkspace.delete(this);
    invalidateMainResidentRuntime();
    runtimeValidationCache.clear();
    mainTopology.clear();
    operationPanelWindows?.releaseAll();
    workspace = { ...workspace, state: normalizeNetColors(workspace.state, this.getDefinitions()) };
    if (!(options && options.preserveHistory)) mainHistory.clear();
    if (this.draft) {
      const root = rootDraftOf(this.draft);
      root.previous = Object.assign({}, root.previous, {
        state: workspace.state,
        evaluation: sealEvaluation(workspace.evaluation),
        view: workspace.view
      });
      return;
    }
    // 导入是结构合并，不应把现有主图纸的 CLOCK 相位和暂停状态一起重置。
    const isWorkspaceClear = options?.reason === 'new' || options?.reason === 'clear';
    const isLiveRestore = options?.reason === 'restore' && windowState !== null;
    if (isWorkspaceClear || isLiveRestore) {
      windowState?.suspend();
    }
    if (!options?.preserveClockRuntime) {
      clockWindows?.closeAll();
      devices.reset({ preserveHistory: options?.preserveHistory });
      if (isWorkspaceClear || isLiveRestore) {
        operationPanelWindows?.closeAll?.();
        instanceCircuitWindows?.closeAll?.();
        app.closeAllDevices?.();
      }
      resetDisplayObservations(workspace.evaluation);
      resetClockRuntime(clockRuntime);
      clockRateMeter.clear();
      scheduledComponents = null;
      clockRuntime.paused = false;
    }
    clockAccumulatorMs = 0;
    lastFrameTime = null;
    this.state = workspace.state;
    this.evaluation = workspace.evaluation;
    releaseRestoredOperationButtons();
    this.view = workspace.view;
    this.selection = { kind: null, id: null };
    this.mode = 'select';
    this.placeType = null;
    this.tool = null;
    for (const key of Object.keys(this.overlay)) {
      this.overlay[key] = null;
    }
    hidePinTooltip();
    if (input) {
      input.cancel({ discardButton: true });
    }
    menu.close();
    frameForm.close();
    toast.hide();
    if (componentBar) {
      componentBar.setActive(null);
    }
    if (componentBox) {
      componentBox.setActive(null);
    }
    if (toolBar) {
      toolBar.setActive(null);
      syncSimulationToolState();
    }
    updateCursor();
    updatePlacementHint();
    updateRuntimeStatus();
    this.render();
    if (isWorkspaceClear) {
      windowState?.clear();
    } else if (isLiveRestore) {
      void windowState.restore().catch(error => console.error('窗口恢复失败', error));
    }
  },
  // 事务式提交：先在运行策略层校验候选 state，成功后才替换 state/evaluation。
  // 失败时已提交电路与运行状态保持不变。
  setNetColor(wireId, color) {
    const result = setNetColorCommand(this.state, wireId, color, this.getDefinitions());
    if (!this.commit(result, { allowMetadataOnly: true })) return false;
    if (color !== null) {
      this.showNetColors = true;
      writeNetColorsVisible(browserLocalStorage(), true);
      syncSimulationToolState();
      this.render();
    }
    return true;
  },
  commit(result, options) {
    if (this.draft && !canEditDraftMetadata(this.draft)) {
      return false;
    }
    if (this.draft && this.draft.metadataOnly && !options?.allowMetadataOnly) {
      toast.show(t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局'));
      return false;
    }
    if ((!this.draft || options?.allowMetadataOnly) && session && !session.canEdit()) {
      return false;
    }
    if (result?.ok && result.state) {
      result = { ...result, state: normalizeNetColors(result.state, this.getDefinitions()) };
    }
    const previousConflict = this.overlay.placementConflict;
    this.overlay.placementConflict = null;

    // 主图纸常驻 Arena 快路径：纯几何改动保活 Arena，纯输入改动原地 step（零整树物化）。
    if (!this.draft && result?.ok && result.state) {
      const isGeomOnly = result.geometryOnly === true && Boolean(this.evaluation?.status);
      const isInputOnly = !isGeomOnly && (result.inputOnly === true || options?.inputOnly === true);
      if (isGeomOnly) {
        if (!(options && options.history === false) && !deepEqual(this.state, result.state)) {
          const history = this.getHistory();
          if (history) history.record(captureMainCompactSnapshot(this.state));
        }
        this.state = result.state;
        this.overlay.saveErrorHighlight = null;
        if (this.overlay.hoverPin) this.setHoverPin(this.overlay.hoverPin, null);
        toast.hide();
        updateRuntimeStatus();
        this.render(true);
        if (session) session.notifyCommit();
        return true;
      }
      if (isInputOnly) {
        const rt = ensureMainResidentRuntime();
        if (rt) {
          const historyBefore = !(options && options.history === false) && !deepEqual(this.state, result.state)
            ? captureMainCompactSnapshot(this.state)
            : null;
          const stepRes = rt.step(result.state, {
            profile: Boolean(app.perfMetricsEnabled),
            displayObserver,
            lightweightDisplayFinish: true
          });
          if (!stepRes || !stepRes.ok) {
            if (stepRes?.reason) toast.show(result?.conflictReason || stepRes.reason);
            if (previousConflict) this.render();
            return false;
          }
          if (historyBefore) {
            const history = this.getHistory();
            if (history) history.record(historyBefore);
          }
          syncAppFromResident(result.state);
          this.overlay.saveErrorHighlight = null;
          if (this.overlay.hoverPin) this.setHoverPin(this.overlay.hoverPin, null);
          toast.hide();
          updateRuntimeStatus();
          this.render(true);
          if (session) session.notifyCommit();
          return true;
        }
      }
    }

    let evaluationOptions = editorEvalOptions({ definitions: this.getDefinitions() });
    const preparedDraft = this.draft && result?.ok && result.state
      ? prepareDraftCommit(this.draft, result, this.getDefinitions()) : null;
    const removedPortIds = preparedDraft?.removedPortIds || [];
    if (this.draft && result?.ok && result.state && !(result.geometryOnly && this.evaluation?.status)) {
      if (result.state === this.draft.state) invalidateDraftRuntime(result.state);
      evaluationOptions = editorEvalOptions(draftRuntimeOptions({
        ...this.draft,
        state: result.state,
        ports: preparedDraft.ports
      }));
    }
    const baseEvaluation = this.draft ? this.evaluation : materializeFullMainEvaluation();
    const committed = commitResult(result, baseEvaluation, undefined, evaluationOptions);
    if (!committed.ok) {
      if (committed.reason) {
        toast.show(result?.conflictReason || committed.reason);
      }
      // 复制时由随鼠标更新的预览负责高亮。普通放置没有预览，短暂保留出错导线。
      if (result?.conflictWireId && this.mode !== 'copy') {
        const id = result.conflictWireId;
        const marker = { id, wire: this.state.wires[id] };
        this.overlay.placementConflict = marker;
        window.setTimeout(() => {
          if (this.overlay.placementConflict !== marker) return;
          this.overlay.placementConflict = null;
          this.render();
        }, 2500);
      }
      if (previousConflict || this.overlay.placementConflict) this.render();
      return false;
    }
    if (!(options && options.history === false) &&
        (removedPortIds.length > 0 ||
          !deepEqual(this.state, committed.state))) {
      const history = this.getHistory();
      if (history) history.record(this.draft
        ? captureDraftHistory(this.draft)
        : captureMainCompactSnapshot(this.state));
    }
    if (!this.draft) invalidateMainResidentRuntime();
    this.state = committed.state;
    this.evaluation = committed.evaluation;
    this.overlay.saveErrorHighlight = null;
    if (this.draft) {
      if (preparedDraft) {
        this.draft.operationPanel = preparedDraft.operationPanel;
        this.draft.ports = preparedDraft.ports;
        this.draft.inputs = preparedDraft.inputs;
      }
      this.draft.state = committed.state;
      this.draft.evaluation = committed.evaluation;
      scheduleWindowStateSave();
      if (removedPortIds.length > 0) {
        if (this.selection.kind === 'port' && removedPortIds.includes(this.selection.id)) {
          this.selection = { kind: null, id: null };
        }
        syncDraftPanel();
      } else {
        renderDraftTestPins();
        if (preview.getMode() === 'test') renderDraftPreview();
      }
    }
    if (!this.draft || removedPortIds.length === 0) syncOperationPanelEditor();
    if (this.overlay.hoverPin) {
      this.setHoverPin(this.overlay.hoverPin, null);
    }
    toast.hide();
    updateRuntimeStatus();
    this.render(true);
    if (session && !this.draft) {
      session.notifyCommit();
    }
    return true;
  },
  render(recordCommit = false, timestamp = performance.now()) {
    if (renderRafId !== null) {
      window.cancelAnimationFrame(renderRafId);
      renderRafId = null;
    }
    if (viewRenderRafId !== null) {
      window.cancelAnimationFrame(viewRenderRafId);
      viewRenderRafId = null;
    }
    syncHistoryTools();
    operationPanelEditor?.syncSelection(app.selection);
    renderFrame(timestamp);
    app.refreshDevice?.();
    gifRecording?.observe(recordingIdentity(), recordCommit);
    toolBar?.setItemActive('GIF_RECORD', gifRecording?.status().phase === 'recording');
  },
  requestRender() {
    if (viewRenderRafId !== null) {
      window.cancelAnimationFrame(viewRenderRafId);
      viewRenderRafId = null;
    }
    if (renderRafId !== null) return;
    renderRafId = window.requestAnimationFrame(ts => {
      renderRafId = null;
      app.render(false, ts);
    });
  },
  requestViewRender() {
    if (renderRafId !== null || viewRenderRafId !== null) return;
    viewRenderRafId = window.requestAnimationFrame(ts => {
      viewRenderRafId = null;
      renderCanvasOnly(ts);
    });
  }
};

let appEvaluation = sealEvaluation(app.evaluation);
Object.defineProperty(app, 'evaluation', {
  enumerable: true,
  get() { return appEvaluation; },
  set(value) { appEvaluation = sealEvaluation(value); }
});

function editorEvalOptions(extra) {
  const topologyCache = !app.draft && extra?.definitions === app.library && !extra.includeBarePins
    ? mainTopology : undefined;
  return {
    ...extra,
    topologyCache,
    displayObserver,
    shareStaticTables: true,
    sealResult: true,
    profile: extra && Object.prototype.hasOwnProperty.call(extra, 'profile')
      ? Boolean(extra.profile)
      : Boolean(app.perfMetricsEnabled)
  };
}

function releaseRestoredOperationButtons() {
  const deviceEvents = [];
  function collect(evaluation, prefix) {
    for (const [id, device] of Object.entries(evaluation?.devices || {})) {
      if (device.mask) deviceEvents.push({path: [...prefix, id], mask: 0});
    }
    for (const [id, child] of Object.entries(evaluation?.internal || {})) {
      collect(child.evaluation, [...prefix, id]);
    }
  }
  collect(app.evaluation, []);
  const result = releaseInstanceButtons(app.state, {definitions: app.getDefinitions()});
  if (!result.ok || (!result.changed && !deviceEvents.length)) return;
  const committed = commitResult(result.changed ? result : {ok:true, state:app.state}, app.evaluation, undefined, editorEvalOptions({
    ...(app.draft ? draftRuntimeOptions(app.draft) : { definitions: app.getDefinitions() }), deviceEvents
  }));
  if (!committed.ok) return;
  app.state = committed.state;
  app.evaluation = committed.evaluation;
  if (app.draft) { app.draft.state = committed.state; app.draft.evaluation = committed.evaluation; }
}

const workbenchPresentation = createWorkbenchPresentation({
  app, canvas, encapBackdrop, encapWorkbench, encapWorkbenchHeader,
  encapWorkbenchFooter, encapPanel, encapCanvasWindow, encapExpand,
  syncDraftPanel,
  closeIconPicker: () => iconPicker?.close(),
  onWorkbenchStateChange: scheduleWindowStateSave
});

const panel = createPanel({
  app,
  canvas,
  changePortSide,
  changePortSlot,
  encapAnnotate,
  encapBackdrop,
  encapClose,
  encapCols,
  encapCopy,
  encapEdit,
  encapHint,
  encapIconBadge,
  encapIconTrigger,
  encapInputs,
  encapKind,
  encapMainBlocker,
  encapMainNoteText,
  encapName,
  encapPanel,
  encapPortSection,
  encapPorts,
  encapPreviewHeader: document.getElementById('encap-preview-header'),
  encapReadonly,
  encapReferences,
  encapRemovePort,
  encapRows,
  encapSave,
  encapTab,
  encapWorkbench,
  encapWorkbenchCrumb,
  encapWorkbenchHeader,
  encapWorkbenchTitle,
  get iconPicker() { return iconPicker; },
  removeDraftPort,
  renderDraftPreview,
  get session() { return session; },
  sideTabs,
  toast,
  toggleDraftInput
});

operationPanelEditor = createOperationPanelEditor({app, onChange: () => { syncDraftPanel(); app.render(); }});
document.getElementById('encap-operation-section').appendChild(operationPanelEditor.element);
function updateClockConfig(id, mode, runCycles) {
  const clock = app.state.components[id];
  if (app.draft || !app.canEdit() || clock?.type !== 'CLOCK') return false;
  if ((clock.mode ?? 'auto') === mode && (clock.runCycles ?? 1) === runCycles) return true;
  return app.commit(setClockConfigCommand(app.state, id, {mode, runCycles}));
}

function saveManualCycles(id, cycles) {
  return app.state.components[id]?.mode === 'manual' &&
    !app.getClockStatus(id).remainingCycles && updateClockConfig(id, 'manual', cycles);
}

clockWindows = createClockWindows({
  onMode: (id, mode) => updateClockConfig(id, mode, app.state.components[id]?.runCycles ?? 1),
  onCycles: saveManualCycles,
  onRun(id, cycles) {
    if (app.getClockStatus(id).blocked || !saveManualCycles(id, cycles)) return false;
    if (!startManualClock(clockRuntime, app.state, id)) return false;
    app.render();
    return true;
  },
  onReset(id) {
    if (app.draft || !app.canEdit() || !resetClockPulseCount(clockRuntime, id)) return false;
    clockRateMeter.reset(id);
    app.render();
    return true;
  },
  onWindowStateChange: scheduleWindowStateSave
});

function syncClockWindows() {
  clockWindows?.sync(app.draft ? null : app.state, app.getClockStatus, app.canEdit());
}

const devices = createDeviceController({
  app,
  canvas,
  clockRuntime,
  ensureSimulationLoop,
  onWindowStateChange: scheduleWindowStateSave
});

operationPanelWindows = createOperationPanelWindows({
  app,
  getAnchor: path => {
    if (path.length !== 1) return null;
    const bounds = componentBounds(app.state.components[path[0]], app.getDefinitions());
    if (!bounds) return null;
    const rect = canvas.getBoundingClientRect();
    const topLeft = worldToScreen({x: bounds.x, y: bounds.y}, app.getView());
    const bottomRight = worldToScreen({x: bounds.x + bounds.w, y: bounds.y + bounds.h}, app.getView());
    return {left: rect.left + topLeft.x, top: rect.top + topLeft.y, right: rect.left + bottomRight.x};
  },
  canEdit: devices.canEdit,
  onInput: (path, componentId, action) => app.commit(setInstanceControl(app.getState(), path, componentId, action, {definitions: app.getDefinitions()}), action.type === 'set-button' && !action.pressed ? {history: false} : undefined),
  onWindowStateChange: scheduleWindowStateSave
});
app.panelDevices = () => operationPanelWindows.devicePaths();
app.resolveDevice = path => {
  const id = path.at(-1);
  const scene = path.length === 1 ? app :
    resolveControlScene(app.state, app.evaluation, path.slice(0, -1), app.getDefinitions(), {
      readLayer: targetPath => app.readLayerEvaluation(targetPath)
    });
  const component = scene.state?.components[id];
  if (!component || !['GAMEPAD8', 'KEYBOARD8'].includes(component.type)) return null;
  const mapping = scene.controlState?.sources?.[id];
  return {component: mapping ? {...component, mapping} : component, evaluation: scene.evaluation};
};
app.mapDevice = (path, mapping) => {
  if (!validMapping(mapping) || app.resolveDevice(path)?.component.type !== 'GAMEPAD8') return false;
  if (path.length > 1) {
    return app.commit(setInstanceControl(app.state, path.slice(0, -1), path.at(-1),
      {type: 'set-mapping', mapping}, {definitions: app.getDefinitions()}));
  }
  const state = structuredClone(app.state);
  state.components[path[0]].mapping = mapping.slice();
  return app.commit({ok: true, state, geometryOnly: true});
};
app.sendDevices = deviceEvents => {
  if (!deviceEvents.length || !session?.canEdit() ||
      (app.draft && (!canEditDraftStructure(app.draft) || app.draft.inspection))) return false;
  if (!app.draft) {
    const rt = ensureMainResidentRuntime();
    if (rt) {
      const stepRes = rt.step(app.state, {
        deviceEvents,
        profile: Boolean(app.perfMetricsEnabled),
        displayObserver,
        lightweightDisplayFinish: true
      });
      if (!stepRes || !stepRes.ok) return false;
      syncAppFromResident(app.state);
      session.notifyCommit();
      updateRuntimeStatus();
      app.requestRender();
      return true;
    }
  }
  const options = app.draft ? draftRuntimeOptions(app.draft) : {definitions: app.getDefinitions()};
  const result = commitResult({ok: true, state: app.state}, app.evaluation, undefined,
    editorEvalOptions({...options, deviceEvents}));
  if (!result.ok) return false;
  app.evaluation = result.evaluation;
  if (app.draft) {
    app.draft.evaluation = app.evaluation;
    if (preview.getMode() === 'test') renderDraftPreview();
  } else session.notifyCommit();
  updateRuntimeStatus();
  app.requestRender();
  return true;
};
app.releaseOperationButtons = () => operationPanelWindows.releaseAll();
app.canOpenOperationPanel = path => operationPanelWindows.canOpen(path);
app.openOperationPanel = path => operationPanelWindows.open(path);
instanceCircuitWindows = createInstanceCircuitWindows({
  app,
  layer: operationPanelWindows.layer,
  bringToFront: operationPanelWindows.bringToFront,
  menu: createMenu(document.getElementById('instance-circuit-menu')),
  ensureSimulationLoop,
  onWindowStateChange: scheduleWindowStateSave
});
app.openInstanceCircuit = path => instanceCircuitWindows.open(path);

const preview = createPreview({
  app,
  cancelBoardPortDrag: () => input?.cancelPortDrag(),
  encapPreview,
  revealDraftPort: panel.revealDraftPort,
  toggleDraftInput,
  updateMode(mode, draft) {
    for (const [tabMode, button, section] of encapPreviewTabs) {
      const active = mode === tabMode;
      button.setAttribute('aria-pressed', String(active));
      section.hidden = !active;
    }
    const description = mode === 'test'
      ? (draft.inspection ? t('元件测试预览，振荡现场输入已冻结') : t('元件测试预览，点击输入管脚切换 0 或 1'))
      : t('元件外观预览');
    encapPreview.setAttribute('aria-label', description);
    encapPreview.title = description;
    updateCursor();
    app.render();
    scheduleWindowStateSave();
  }
});

function effectiveSignalDisplayLevel() {
  return app.draft && preview?.getMode() === 'test' ? 4 : app.signalDisplayLevel;
}
app.getEffectiveSignalDisplayLevel = effectiveSignalDisplayLevel;

const controller = createController({
  resetPreviewInteraction: () => preview.resetInteraction(),
  app,
  captureWorkbenchSnapshot: workbenchPresentation.captureWorkbenchSnapshot,
  captureDraftView: workbenchPresentation.captureDraftView,
  initializeDraftView: workbenchPresentation.initializeDraftView,
  restoreDraftView: workbenchPresentation.restoreDraftView,
  clearWorkbenchPreview: workbenchPresentation.clearWorkbenchPreview,
  get componentBar() {
    return {
      setActive: function (type, definitionId) {
        if (componentBar) {
          componentBar.setActive(type, definitionId);
        }
        if (componentBox) {
          componentBox.setActive(type, definitionId);
        }
      }
    };
  },
  dialog,
  draftInitialView: workbenchPresentation.draftInitialView,
  refreshComponentSurfaces,
  encapClose,
  encapCloseCancel,
  encapCloseDialog,
  encapCloseDiscard,
  encapCloseSave,
  encapIconBadge,
  encapName,
  encapSave,
  clearSaveErrorHighlight,
  focusDraftSaveError,
  formatLibraryError,
  hidePinTooltip,
  onDefinitionSaved: markNewDefinition,
  get iconPicker() { return iconPicker; },
  get input() { return input; },
  revealWorkbenchCanvas: workbenchPresentation.revealWorkbenchCanvas,
  get session() { return session; },
  startWorkbenchPreview: workbenchPresentation.startWorkbenchPreview,
  syncDraftPanel,
  toast,
  get toolBar() { return toolBar; },
  updateCursor,
  updatePlacementHint,
  updateRuntimeStatus,
  onWorkbenchStateChange: scheduleWindowStateSave
});

iconPicker = createIconPicker({
  trigger: encapIconTrigger,
  menu: encapIconMenu,
  iconElement: encapIconCurrent,
  labelElement: encapIconCurrentLabel,
  onSelect: function (iconId) {
    const draft = app.draft;
    if (!canEditDraftMetadata(draft)) {
      return;
    }
    app.editDraftHistory(() => {
      draft.icon = iconId;
      if (!iconId) draft.iconBadge = null;
    });
    if (iconPicker) {
      iconPicker.setValue(iconId, draft.iconBadge);
    }
    syncDraftPanel();
    renderDraftPreview();
  }
});

const DEFAULT_PERF_METRICS_WINDOW_MS = 5000;
const perfMetricsPanel = document.getElementById('perf-metrics-panel');
const perfMetricModeButton = document.getElementById('perf-metric-mode');
const perfMetricNote = document.getElementById('perf-metric-note');
const perfMetricEvals = document.getElementById('perf-metric-evals');
const perfMetricTime = document.getElementById('perf-metric-time');
const perfMetricTransitions = document.getElementById('perf-metric-transitions');
const perfMetricEvalsChart = document.getElementById('perf-metric-evals-chart');
const perfMetricTimeChart = document.getElementById('perf-metric-time-chart');
const perfMetricTransitionsChart = document.getElementById('perf-metric-transitions-chart');
let perfMetricsTimer = null;
let perfMetricsLastPaintMs = -Infinity;
let perfMetricsAvgAcc = null;
let perfMetricsAvgCount = 0;
let perfMetricsLastAccumEval = null;
let perfMetricsLastDraft = null;
let perfMetricsWasVisible = false;
let perfMetricsPendingProfiledEval = null;

function currentPerfWindowMs() {
  if (app.perfMetricsMode === 'live') return 0;
  return Number.isFinite(app.perfMetricsWindowMs) && app.perfMetricsWindowMs >= 0
    ? app.perfMetricsWindowMs
    : DEFAULT_PERF_METRICS_WINDOW_MS;
}

function shouldProfileClockAdvance(nowMs = performance.now()) {
  if (!app.perfMetricsEnabled) return false;
  if (app.perfMetricsMode !== '5s') return true;
  if (!getEvalProfile(app.perfMetricsEvaluation)) return true;
  return (nowMs - perfMetricsLastPaintMs) >= currentPerfWindowMs();
}

function resetPerfMetricsAvg() {
  perfMetricsAvgAcc = null;
  perfMetricsAvgCount = 0;
  perfMetricsLastAccumEval = null;
}

function updatePerfMetricsModeUI() {
  const mode = app.perfMetricsMode;
  if (perfMetricModeButton) {
    const isLive = mode === 'live';
    const isAvg = mode === '5s-avg';
    perfMetricModeButton.textContent = isLive ? t('实时') : (isAvg ? t('5s 平均') : t('5s 采样'));
    perfMetricModeButton.title = isLive
      ? t('点击切换为 5s 采样（降低高频刷新开销）')
      : (isAvg
        ? t('点击切换为实时刷新（观察每次稳态）')
        : t('点击切换为 5s 平均（统计 5s 内平均开销）'));
    perfMetricModeButton.setAttribute('aria-label', perfMetricModeButton.title);
    perfMetricModeButton.setAttribute('aria-pressed', String(isLive || isAvg));
  }
  if (perfMetricNote) {
    perfMetricNote.textContent = getPerfMetricsModeNote(mode);
  }
}

perfMetricModeButton?.addEventListener('click', event => {
  event.stopPropagation();
  app.perfMetricsMode = nextPerfMetricsMode(app.perfMetricsMode);
  resetPerfMetricsAvg();
  updatePerfMetricsModeUI();
  updatePerfMetricsPanel(true);
});

function clearPerfMetricsTimer() {
  if (perfMetricsTimer !== null) {
    clearTimeout(perfMetricsTimer);
    perfMetricsTimer = null;
  }
}

function paintPerfMetricsSnapshot(evaluation, forceLayout = false) {
  app.perfMetricsEvaluation = evaluation;
  const profile = getEvalProfile(evaluation);
  const evalsText = profile ? formatPerfCount(profile.gateEvals) : '—';
  const timeText = profile ? profile.timeMs.toFixed(2) + ' ms' : '—';
  const transitionsText = profile ? formatPerfCount(profile.transitions) : '—';
  if (perfMetricEvals && perfMetricEvals.textContent !== evalsText) perfMetricEvals.textContent = evalsText;
  if (perfMetricTime && perfMetricTime.textContent !== timeText) perfMetricTime.textContent = timeText;
  if (perfMetricTransitions && perfMetricTransitions.textContent !== transitionsText) perfMetricTransitions.textContent = transitionsText;
  const state = app.getState();
  const definitions = app.getDefinitions();
  const chartOpts = { onSelectComponent: id => locateSheetObject({ kind: 'component', id }) };
  const c1 = renderPerfBreakdown(perfMetricEvalsChart, buildPerfBreakdown(profile, state, definitions, 'gateEvals'), chartOpts);
  const c2 = renderPerfBreakdown(perfMetricTimeChart, buildPerfBreakdown(profile, state, definitions, 'timeMs'), chartOpts);
  const c3 = renderPerfBreakdown(perfMetricTransitionsChart, buildPerfBreakdown(profile, state, definitions, 'transitions'), chartOpts);
  const layoutChanged = Boolean(c1 || c2 || c3);
  if (forceLayout || layoutChanged) {
    syncPerfScrolling(perfMetricsPanel);
    syncSideTabsTop();
  }
  instanceCircuitWindows?.refreshPerfMetrics?.();
}

function flushPerfMetricsAvg() {
  if (perfMetricsAvgCount <= 0) return;
  const avg = averageEvalProfile(perfMetricsAvgAcc, perfMetricsAvgCount);
  perfMetricsAvgAcc = null;
  perfMetricsAvgCount = 0;
  paintPerfMetricsSnapshot(avg ? { evalProfile: avg } : null);
  perfMetricsLastPaintMs = avg ? performance.now() : -Infinity;
}

function updatePerfMetricsPanel(force = false) {
  if (!perfMetricsPanel) return;
  const visible = Boolean(app.perfMetricsEnabled);
  if (!visible) {
    if (!perfMetricsWasVisible && !force && perfMetricsTimer === null &&
        app.perfMetricsEvaluation === null && perfMetricsAvgCount === 0 &&
        perfMetricsPendingProfiledEval === null) {
      return;
    }
    if (!perfMetricsPanel.hidden) perfMetricsPanel.hidden = true;
    clearPerfMetricsTimer();
    resetPerfMetricsAvg();
    perfMetricsPendingProfiledEval = null;
    perfMetricsLastDraft = null;
    perfMetricsLastPaintMs = -Infinity;
    perfMetricsWasVisible = false;
    if (app.perfMetricsEvaluation !== null) app.perfMetricsEvaluation = null;
    syncSideTabsTop();
    instanceCircuitWindows?.refreshPerfMetrics?.();
    return;
  }
  const justShown = !perfMetricsWasVisible;
  perfMetricsWasVisible = true;
  if (perfMetricsPanel.hidden) perfMetricsPanel.hidden = false;
  const draftChanged = app.draft !== perfMetricsLastDraft;
  if (draftChanged) {
    perfMetricsLastDraft = app.draft;
    resetPerfMetricsAvg();
    perfMetricsPendingProfiledEval = null;
  }
  const forceLayout = force || justShown || draftChanged;
  const current = app.evaluation;
  const hasCurrentProfile = Boolean(getEvalProfile(current));
  const hasPaintedProfile = Boolean(getEvalProfile(app.perfMetricsEvaluation));
  const now = performance.now();
  const windowMs = currentPerfWindowMs();
  const elapsed = now - perfMetricsLastPaintMs;
  if (app.perfMetricsMode === '5s-avg') {
    if (force || draftChanged || (!hasPaintedProfile && hasCurrentProfile)) {
      clearPerfMetricsTimer();
      resetPerfMetricsAvg();
      perfMetricsLastAccumEval = current;
      const target = (!hasCurrentProfile && hasPaintedProfile && !draftChanged)
        ? app.perfMetricsEvaluation
        : current;
      paintPerfMetricsSnapshot(target, forceLayout);
      perfMetricsLastPaintMs = getEvalProfile(target) ? now : -Infinity;
      return;
    }
    if (current !== perfMetricsLastAccumEval) {
      perfMetricsLastAccumEval = current;
      const profile = getEvalProfile(current);
      if (profile) {
        perfMetricsAvgAcc = accumulateEvalProfile(perfMetricsAvgAcc, profile);
        perfMetricsAvgCount += 1;
      }
    }
    if (perfMetricsAvgCount > 0 && elapsed >= windowMs) {
      clearPerfMetricsTimer();
      flushPerfMetricsAvg();
      return;
    }
    if (perfMetricsAvgCount > 0 && perfMetricsTimer === null) {
      const delay = Math.max(0, Math.ceil(windowMs - elapsed));
      perfMetricsTimer = setTimeout(() => {
        perfMetricsTimer = null;
        if (!app.perfMetricsEnabled || app.perfMetricsMode !== '5s-avg') return;
        flushPerfMetricsAvg();
      }, delay);
    }
    return;
  }
  if (app.perfMetricsMode === '5s' && !hasCurrentProfile && hasPaintedProfile && !draftChanged) {
    if (force || justShown) {
      paintPerfMetricsSnapshot(app.perfMetricsEvaluation, forceLayout);
    }
    return;
  }
  if (hasCurrentProfile) {
    perfMetricsPendingProfiledEval = current;
  }
  if (force || draftChanged || (!hasPaintedProfile && hasCurrentProfile) ||
      (current !== app.perfMetricsEvaluation && elapsed >= windowMs)) {
    clearPerfMetricsTimer();
    perfMetricsPendingProfiledEval = null;
    paintPerfMetricsSnapshot(current, forceLayout);
    perfMetricsLastPaintMs = hasCurrentProfile ? now : -Infinity;
    return;
  }
  if (current !== app.perfMetricsEvaluation && perfMetricsTimer === null) {
    const delay = Math.max(0, Math.ceil(windowMs - elapsed));
    perfMetricsTimer = setTimeout(() => {
      perfMetricsTimer = null;
      if (!app.perfMetricsEnabled || app.perfMetricsMode === '5s-avg') return;
      const nextEval = getEvalProfile(app.evaluation)
        ? app.evaluation
        : perfMetricsPendingProfiledEval;
      perfMetricsPendingProfiledEval = null;
      if (nextEval) {
        paintPerfMetricsSnapshot(nextEval);
        perfMetricsLastPaintMs = getEvalProfile(app.evaluation) ? performance.now() : -Infinity;
      } else {
        perfMetricsLastPaintMs = -Infinity;
      }
    }, delay);
  }
}

// 常驻运行状态独立于编辑错误 toast，下一次成功操作才更新。
const runtimeStatus = document.createElement('div');
runtimeStatus.id = 'runtime-status';
runtimeStatus.setAttribute('role', 'status');
runtimeStatus.setAttribute('aria-live', 'polite');
runtimeStatus.style.cssText = 'position:fixed;right:18px;top:64px;z-index:25;max-width:360px;padding:10px 14px;background:light-dark(#ffe3e3,#4a1515);color:light-dark(#811919,#ffe3e3);border:1px solid #ff6b6b;border-radius:6px;font:14px system-ui';
runtimeStatus.hidden = true;
document.body.appendChild(runtimeStatus);
function updateRuntimeStatus() {
  const status = app.evaluation.status;
  runtimeStatus.dataset.status = status || 'stable';
  runtimeStatus.hidden = status !== 'oscillating' && status !== 'budget';
  runtimeStatus.textContent = status === 'oscillating'
    ? (app.evaluation.cycle
      ? t('检测到周期振荡（周期 {period} 轮）。已暂停传播，可修改电路恢复。', { period: app.evaluation.cycle.period })
      : t('自定义元件内部检测到周期振荡。已暂停传播，可修改电路恢复。'))
    : status === 'budget' ? t('传播超出计算预算，暂未判定稳定性。已保留当前状态，可修改电路。') : '';
  if (status === 'oscillating' && Array.isArray(app.evaluation.oscillation?.componentIds) &&
      app.evaluation.oscillation.componentIds.some(id => app.state.components[id]?.type === 'CUSTOM')) {
    runtimeStatus.textContent += (currentLocale() === 'en' ? ' ' : '') + t('右键红色封装，选择“详细”可逐层定位。');
  }
}

function syncOperationPanelWindows(force = false) {
  if (!operationPanelWindows) return;
  const definitions = app.getDefinitions();
  const editable = Boolean(app.canEdit());
  const draftPanel = app.draft ? app.draft.operationPanel : null;
  if (!force && lastPanelRenderKey &&
      lastPanelRenderKey.state === app.state &&
      lastPanelRenderKey.evaluation === app.evaluation &&
      lastPanelRenderKey.draft === app.draft &&
      lastPanelRenderKey.draftPanel === draftPanel &&
      lastPanelRenderKey.definitions === definitions &&
      lastPanelRenderKey.editable === editable) {
    return;
  }
  lastPanelRenderKey = {
    state: app.state,
    evaluation: app.evaluation,
    draft: app.draft,
    draftPanel,
    definitions,
    editable
  };
  operationPanelWindows.render();
}

function paintMainCanvas(timestamp = performance.now()) {
  render(
    ctx,
    canvas.width,
    canvas.height,
    app.state,
    app.view,
    {
      definitions: app.getDefinitions(),
      topologyCache: app.draft ? undefined : mainTopology,
      clockPulseCount,
      clockActualHz,
      visibleInstanceIds: app.visibleInstanceIds,
      labelDrag: app.overlay.labelDrag,
      signalDisplayLevel: effectiveSignalDisplayLevel(), showNetColors: app.showNetColors,
      showWelcomeWatermark: !app.draft,
      oscillationTimeMs: timestamp,
      reducedMotion: reducedMotion.matches,
      paused: !app.draft && clockRuntime.paused,
      selection: app.selection,
      preview: app.overlay.preview,
      hoverAnchor: app.overlay.hoverAnchor,
      hoverEndpoint: app.overlay.hoverEndpoint,
      hoverPin: app.overlay.hoverPin,
      dragGhost: app.overlay.dragGhost,
      wireStart: app.overlay.wireStart,
      rubber: app.overlay.rubber,
      wireDrag: app.overlay.wireDrag,
      endpointDrag: app.overlay.endpointDrag,
      marquee: app.overlay.marquee,
      groupDrag: app.overlay.groupDrag,
      copyGhost: app.overlay.copyGhost,
      placementConflict: app.overlay.placementConflict,
      frameDraw: app.overlay.frameDraw,
      frameDrag: app.overlay.frameDrag,
      portAnnotations: draftPortAnnotations(app.draft),
      selectedPortId: app.selection.kind === 'port' ? app.selection.id : null,
      hoverPortId: app.overlay.hoverPortId,
      saveErrorHighlight: app.overlay.saveErrorHighlight,
      searchFlash: app.overlay.searchFlash
    },
    app.evaluation
  );
}

function renderCanvasOnly(timestamp = performance.now()) {
  paintMainCanvas(timestamp);
  ensureSimulationLoop();
}

function renderFrame(timestamp = performance.now()) {
  // 即使全部时钟暂停或手动待机，编辑、删除与导入后也要同步调度表。
  if (!app.draft && scheduledComponents !== app.state.components) {
    reconcileClockRuntime(clockRuntime, app.state);
    scheduledComponents = app.state.components;
  }
  syncClockRateMeter(timestamp);
  syncClockWindows();
  devices.sync();
  syncOperationPanelWindows();
  instanceCircuitWindows?.render(timestamp, reducedMotion.matches);
  paintMainCanvas(timestamp);
  updatePerfMetricsPanel();
  ensureSimulationLoop();
}

function updateCursor() {
  document.body.classList.toggle('inspect-mode', app.mode === 'inspect');
  if (app.mode === 'inspect') {
    canvas.style.cursor = inspectCursor;
    if (encapPreview) encapPreview.style.cursor = 'default';
    return;
  }
  if (app.mode === 'annotate') {
    canvas.style.cursor = 'crosshair';
    if (encapPreview) encapPreview.style.cursor = 'default';
    return;
  }
  if (app.mode === 'erase-port') {
    const cursor = eraserCursor();
    canvas.style.cursor = cursor;
    if (encapPreview) encapPreview.style.cursor = preview.getMode() === 'layout' ? cursor : 'default';
    return;
  }
  if (encapPreview) encapPreview.style.cursor = 'default';
  const spec = cursorSpec(app.mode, app.tool);
  canvas.style.cursor = spec.kind === 'tool' ? itemCursor(spec.type) : 'default';
}

// 只在放置/画线/画框模式下显示情境提示，避免常驻干扰。
function updatePlacementHint() {
  if (!placementHintElement) {
    return;
  }
  const frameMode = app.mode === 'frame';
  const wireMode = app.mode === 'wire';
  placementHintElement.hidden = !frameMode && !wireMode && app.mode !== 'place';
  if (frameMode) {
    placementHintElement.textContent = t('在图纸上拖动画出分组框（按住 Ctrl/Cmd 可连续画框）');
  } else if (wireMode) {
    placementHintElement.textContent = app.tool === 'WIRE4'
      ? t('4 位数据线只能与 4 位数据线相连，支持 T；按住 Ctrl/Cmd 可连续接线')
      : t('按住 Ctrl/Cmd 可连续接线');
  } else {
    placementHintElement.textContent = t('按住 Ctrl/Cmd 可连续放置同类型元件');
  }
}

function clearSaveErrorHighlight() {
  if (!app.overlay.saveErrorHighlight) return;
  app.overlay.saveErrorHighlight = null;
  app.render();
}

function saveErrorFocusPoint(draft, target) {
  if (!draft || !target) return null;
  if (target.portId) {
    const ann = draftPortAnnotations(draft).find(item => item.id === target.portId);
    if (ann && ann.point) return ann.point;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const wireId of target.wireIds || []) {
    const wire = draft.state && draft.state.wires ? draft.state.wires[wireId] : null;
    for (const point of (wire && wire.points) || []) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
  }
  for (const point of target.pinPoints || []) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

function focusDraftSaveError(target) {
  const draft = app.draft;
  if (!draft || !target) return;
  app.overlay.saveErrorHighlight = {
    portId: target.portId || null,
    wireIds: Array.isArray(target.wireIds) ? target.wireIds.slice() : [],
    pinPoints: Array.isArray(target.pinPoints) ? target.pinPoints.map(p => ({ x: p.x, y: p.y })) : []
  };
  if (target.portId && (draft.ports || []).some(port => port.id === target.portId)) {
    app.setSelection({ kind: 'port', id: target.portId });
  }
  const focusPoint = saveErrorFocusPoint(draft, target);
  if (focusPoint) {
    const canvasRect = canvas.getBoundingClientRect();
    const windowRect = encapCanvasWindow && encapCanvasWindow.getBoundingClientRect().width > 0
      ? encapCanvasWindow.getBoundingClientRect()
      : canvasRect;
    let left = Math.max(0, windowRect.left - canvasRect.left);
    let top = Math.max(0, windowRect.top - canvasRect.top);
    let right = Math.min(canvasRect.width, windowRect.right - canvasRect.left);
    let bottom = Math.min(canvasRect.height, windowRect.bottom - canvasRect.top);
    let width = right - left;
    let height = bottom - top;
    if (width <= 0 || height <= 0) {
      left = 0;
      top = 0;
      width = canvasRect.width;
      height = canvasRect.height;
    }
    if (width > 0 && height > 0) {
      const screen = worldToScreen(focusPoint, app.view);
      const marginX = Math.min(48, width * 0.2);
      const marginY = Math.min(48, height * 0.2);
      if (screen.x < left + marginX || screen.x > left + width - marginX ||
          screen.y < top + marginY || screen.y > top + height - marginY) {
        const scale = app.view.scale || 1;
        app.setView({
          scale,
          pan: {
            x: left + width / 2 - focusPoint.x * scale,
            y: top + height / 2 - focusPoint.y * scale
          }
        });
      }
    }
  }
  app.render();
  if (target.portId && panel && panel.revealDraftPort) {
    panel.revealDraftPort(target.portId);
  }
}

function portLabelForError(draft, result) {
  const portId = extractLibraryErrorPortId(result);
  if (!portId) return null;
  const port = draft && Array.isArray(draft.ports)
    ? draft.ports.find(item => item.id === portId)
    : null;
  return port && port.name ? port.name : portId;
}

function formatLibraryError(result, draft = app.draft) {
  if (!result) return t('未知错误');
  if (result.reason === 'REFERENCED') {
    return t('定义正被实例引用，不能删除或修改内部结构');
  }
  if (result.reason === 'DUPLICATE_NAME') return t('定义名称已存在');
  if (result.reason === 'DUPLICATE_ID') return t('定义 ID 已存在');
  if (result.reason === 'NOT_FOUND') return t('定义不存在');
  if (result.reason === 'NOT_OWNER' || result.reason === 'READ_ONLY') {
    return t('当前页面没有编辑权');
  }
  if (result.reason === 'REVISION') return t('元件库已被其他页面修改，请重试');
  if (result.reason === 'SESSION_FLUSH_FAILED') return t('主图纸保存失败，请先处理');
  const portName = portLabelForError(draft, result);
  if (result.reason === 'OUTPUT_PORT_UNDRIVEN') {
    return portName
      ? t('输出管脚「{name}」没有接到任何信号源，已标红该线路，请接上输出端后再保存', { name: portName })
      : t('存在未接信号源的输出管脚，请接上输出端后再保存');
  }
  if (result.reason === 'INPUT_PORT_DRIVEN') {
    return portName
      ? t('输入管脚「{name}」已接到内部输出端，不能再作外部输入，已标红冲突线路', { name: portName })
      : t('存在已接内部输出端的输入管脚，不能保存');
  }
  if (result.reason === 'DUPLICATE_PORT_NET') {
    return portName
      ? t('输入管脚「{name}」与其它输入管脚连在同一条线上，已标红该线路，请分开后再保存', { name: portName })
      : t('存在多个输入管脚连在同一条线上，请分开后再保存');
  }
  if (result.reason === 'PORT_UNBOUND') {
    return portName
      ? t('管脚「{name}」对应的连接已失效，请重新标注或移除该管脚', { name: portName })
      : t('存在失效的管脚标注，请重新标注或移除');
  }
  if (result.reason === 'INVALID_PORTS' && typeof result.detail === 'string' && result.detail.startsWith('width:')) {
    return portName
      ? t('管脚「{name}」不支持绑定 4 位数据线或插头，请改绑普通 1 位管脚或导线', { name: portName })
      : t('封装管脚不支持绑定 4 位数据线或插头');
  }
  if (result.reason === 'SECOND_DRIVER') {
    return t('标红的线路存在两个输出端同时驱动冲突，请断开其中一个后再保存');
  }
  if (result.reason === 'INITIAL_NOT_STABLE') {
    return t('当前电路仍在持续变化（存在振荡），请先消除振荡后再保存');
  }
  if (result.reason === 'INITIAL_INPUT_NONZERO') {
    return t('保存前所有输入端须为低电平（0），请检查输入状态');
  }
  if (result.reason === 'RECURSIVE_DEFINITION') {
    return t('存在循环嵌套引用，元件不能直接或间接包含自身');
  }
  if (result.status === 'unsat') {
    return t('电路存在无法稳定的反馈环路，部分输入组合没有稳定结果，不能保存');
  }
  if (result.status === 'undecided') {
    return t('电路反馈结构过于复杂，超出保存校验范围，请简化反馈环路或拆分封装');
  }
  return result.detail || result.reason || t('保存失败');
}

function changeDraftSize(rows, cols) {
  const draft = app.draft;
  if (!canEditDraftStructure(draft)) return;
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1 || rows > 32 || cols > 32) {
    toast.show(t('行数和列数必须是 1..32 的整数'));
    syncDraftPanel();
    return;
  }
  for (const port of draft.ports) {
    if (port.side && Number.isInteger(port.slot) &&
        !slotOffset(rows, cols, port.side, port.slot)) {
      toast.show(t('新尺寸放不下已安排的管脚，请先调整槽位'));
      syncDraftPanel();
      return;
    }
  }
  app.editDraftHistory(() => {
    draft.rows = rows;
    draft.cols = cols;
    normalizeDraftPorts(draft);
  });
  syncDraftPanel();
  app.render();
}

async function addPortFromPick(binding) {
  const draft = app.draft;
  if (!canEditDraftStructure(draft)) return;
  const { direction, reason, targetName } = checkPortPick(draft, binding);
  if (reason) {
    toast.show(t(reason));
    return;
  }
  const name = await dialog.prompt({
    title: t('标注管脚'),
    message: t('输入管脚名称'),
    label: t('名称'),
    value: suggestPortName(draft.ports, direction, targetName),
    maxLength: PORT_NAME_MAX_LENGTH,
    confirmLabel: t('确定'),
    cancelLabel: t('取消')
  });
  if (name === null) return;
  if (app.draft !== draft || !canEditDraftStructure(draft)) return;
  const current = checkPortPick(draft, binding);
  if (current.direction !== direction) {
    toast.show(current.reason ? t(current.reason) : t('连接点的管脚方向已变化，请重新标注'));
    return;
  }
  const trimmed = name.trim();
  if (!trimmed) {
    toast.show(t('管脚名称不能为空'));
    return;
  }
  const slot = freeSlotFor(draft, direction);
  if (!slot) {
    toast.show(t('当前尺寸没有空余槽位，请增加行数或列数'));
    return;
  }
  app.editDraftHistory(() => {
    addDraftPort(draft, binding, trimmed, direction, slot);
  });
  syncDraftPanel();
  app.render();
  toast.show(t('已标注 {name}（{dir}）', { name: trimmed, dir: direction === 'in' ? 'IN' : 'OUT' }));
}

function removeDraftPort(portId) {
  const draft = app.draft;
  if (!canEditDraftStructure(draft)) return false;
  const removed = app.editDraftHistory(() => {
    const ports = draft.ports.filter(port => port.id !== portId);
    const inputs = { ...draft.inputs };
    delete inputs[portId];
    const result = evaluateDraft({ ...draft, ports, inputs }, draft.evaluation);
    if (!result.ok) {
      toast.show(t('求值失败：{reason}', { reason: result.reason || t('未知错误') }));
      return false;
    }
    draft.ports = ports;
    draft.inputs = inputs;
    draft.evaluation = result;
    app.evaluation = result;
  });
  if (!removed) return false;
  syncDraftPanel();
  updateRuntimeStatus();
  app.render();
  return true;
}

function changePortSide(port, side) {
  const draft = app.draft;
  if (!canEditDraftStructure(draft)) return;
  const target = firstFreeSlotOnSide(draft, side, port);
  if (target === null) {
    toast.show(t('该边没有空余槽位'));
    syncDraftPanel();
    return;
  }
  moveDraftPortToSlot(port.id, side, target);
}

function changePortSlot(port, slot) {
  const draft = app.draft;
  if (!canEditDraftStructure(draft)) return;
  if (!moveDraftPortToSlot(port.id, port.side, slot)) {
    syncDraftPanel();
  }
}

async function editClockPeriod(componentId) {
  if (!app.canEdit()) {
    toast.show(t('当前为只读，不能修改时钟周期'));
    return false;
  }
  const component = app.getState().components[componentId];
  if (!component || component.type !== 'CLOCK') {
    return false;
  }
  const minHzText = formatClockHz(CLOCK_MAX_PERIOD);
  const maxHzText = formatClockHz(CLOCK_MIN_PERIOD);
  const defaultHzText = formatClockHz(CLOCK_DEFAULT_PERIOD);
  const value = await dialog.prompt({
    title: t('设置时钟周期'),
    message: t('输入时钟频率（Hz，赫兹），数值越大变化越快（有效范围 {min}～{max} Hz，默认 {default} Hz；超出范围也可保存，按边界速率运行）。', { min: minHzText, max: maxHzText, default: defaultHzText }),
    label: t('频率 (Hz)'),
    value: formatClockHz(component),
    maxLength: 16,
    confirmLabel: t('确定'),
    cancelLabel: t('取消')
  });
  if (value === null) {
    return false;
  }
  const parsed = parseClockHz(value);
  if (parsed === null) {
    toast.show(t('频率必须是大于 0 的数值'));
    return false;
  }
  const current = app.getState().components[componentId];
  if (!current || current.type !== 'CLOCK') {
    return false;
  }
  const result = setClockPeriodCommand(app.getState(), componentId, parsed.period, parsed.hz);
  if (!app.commit(result)) {
    return false;
  }
  app.setSelection({ kind: 'component', id: componentId });
  app.render();
  return true;
}

function toggleDraftInput(portId) {
  const draft = app.draft;
  // 测试只改变临时运行态，不写定义/Session；只读详情也允许测试。
  if (!draft || draft.inspection || !draft.ports.some(port => port.id === portId && port.direction === 'in') ||
      Object.hasOwn(draftTestValues(draft).pausedInputs, portId)) return;
  const change = () => {
    const next = { ...draft.inputs, [portId]: draft.inputs[portId] ? 0 : 1 };
    const result = evaluateDraft(Object.assign({}, draft, { inputs: next }), draft.evaluation);
    if (!result.ok) {
      toast.show(t('求值失败：{reason}', { reason: result.reason || t('未知错误') }));
      return false;
    }
    draft.inputs = next;
    draft.evaluation = result;
    app.evaluation = result;
    return true;
  };
  if (draft.readOnly) change();
  else app.editDraftHistory(change);
  updateRuntimeStatus();
  renderDraftTestPins();
  if (preview.getMode() === 'test') renderDraftPreview();
  app.render();
}

function syncDraftPortSelectionHighlight(...args) { return panel.syncDraftPortSelectionHighlight(...args); }

function renderDraftTestPins(...args) { return panel.renderDraftTestPins(...args); }

async function editDraftPortLabel(portId) {
  const draft = app.draft;
  if (!draft) {
    return false;
  }
  const port = (draft.ports || []).find(function (item) { return item.id === portId; });
  if (!port) {
    return false;
  }
  if (!canEditDraftStructure(draft)) {
    toast.show(t('当前不能修改管脚名称'));
    return false;
  }
  const value = await dialog.prompt({
    title: t('修改管脚名称'),
    message: t('输入新的管脚名称'),
    label: t('名称'),
    value: port.name,
    maxLength: PORT_NAME_MAX_LENGTH,
    confirmLabel: t('确定'),
    cancelLabel: t('取消')
  });
  if (value === null) {
    return false;
  }
  if (app.draft !== draft || !canEditDraftStructure(draft)) {
    return false;
  }
  const current = (draft.ports || []).find(function (item) { return item.id === portId; });
  if (!current) {
    return false;
  }
  const name = value.trim();
  if (!name) {
    toast.show(t('管脚名称不能为空'));
    return false;
  }
  app.editDraftHistory(() => { current.name = name; });
  syncDraftPanel();
  app.render();
  return true;
}

function draftPreviewDefinition(...args) { return preview.draftPreviewDefinition(...args); }

function handlePreviewPointerDown(...args) { return preview.handlePreviewPointerDown(...args); }

function handlePreviewPointerMove(...args) { return preview.handlePreviewPointerMove(...args); }

function handlePreviewPointerLeave(...args) { return preview.handlePreviewPointerLeave(...args); }

function handlePreviewPointerUp(...args) { return preview.handlePreviewPointerUp(...args); }

function handlePreviewPointerCancel(...args) { return preview.handlePreviewPointerCancel(...args); }

function handlePreviewWheel(...args) { return preview.handlePreviewWheel(...args); }

function handlePreviewDoubleClick(...args) { return preview.handlePreviewDoubleClick(...args); }

function moveDraftPortToSlot(portId, side, slot) {
  const moved = app.editDraftHistory(() => {
    const result = moveDraftPort(app.draft, portId, side, slot);
    if (result === 'occupied') toast.show(t('该槽位已被其他管脚占用'));
    return result === 'ok';
  });
  if (moved) syncDraftPanel();
  return moved;
}

function renderDraftPreview(...args) { return preview.renderDraftPreview(...args); }

function syncWorkbenchCrumb(...args) { return panel.syncWorkbenchCrumb(...args); }

function syncWorkbenchHeading(...args) { return panel.syncWorkbenchHeading(...args); }

function syncDraftPortButtons(...args) { return panel.syncDraftPortButtons(...args); }

// 侧签顶部与工作台图纸上边沿对齐（扣除工作台边框和标题栏）。
function syncSideTabsTop(...args) { return panel.syncSideTabsTop(...args); }

function syncOperationPanelVisibility() {
  const draft = app.draft;
  const available = Boolean(draft && synchronizeOperationPanel(undefined, draft.state, app.getDefinitions())?.items.length);
  const button = document.getElementById('encap-preview-operation');
  button.hidden = !available;
  if (!available) {
    if (draft && preview.getMode() === 'operation') preview.toggleMode('operation');
    document.getElementById('encap-operation-section').hidden = true;
  }
}

function syncOperationPanelEditor() {
  operationPanelEditor?.render(app.draft, app.getDefinitions());
  syncOperationPanelVisibility();
}

const descriptionView = document.getElementById('encap-description-view');
const descriptionEditor = document.getElementById('encap-description-editor');
let renderedDescription;
const descriptionField = document.getElementById('encap-description');

function syncDescription() {
  const draft = app.draft;
  if (!draft) return;
  const editable = canEditDraftMetadata(draft);
  descriptionEditor.hidden = !editable;
  descriptionView.hidden = editable;
  const source = draft.description || '';
  if (!editable) {
    if (renderedDescription !== source) {
      renderDescription(descriptionView, source);
      renderedDescription = source;
    }
    return;
  }
  if (descriptionField.value !== source) descriptionField.value = source;
}

descriptionField.addEventListener('input', () => {
  if (!canEditDraftMetadata(app.draft)) return;
  app.draft.description = descriptionField.value;
});

function syncDraftPanel(...args) {
  workbenchPresentation.syncExpansion();
  const result = panel.syncDraftPanel(...args);
  syncDescription();
  syncOperationPanelEditor();
  return result;
}

encapExpand.addEventListener('click', workbenchPresentation.toggleExpanded);

function openEncapsulationEditor(...args) {
  setBoxOnTop(false);
  if (!app.draft && mainResidentRuntime) {
    // 进入工作台/封装详情前物化完整主图纸快照，供 root.previous 与振荡钻取使用。
    app.evaluation = materializeFullMainEvaluation();
  }
  return controller.openEncapsulationEditor(...args);
}

function switchEncapsulationToEdit(...args) { return controller.switchEncapsulationToEdit(...args); }
function copyEncapsulationToNewDraft(...args) { return controller.copyEncapsulationToNewDraft(...args); }

function cancelEncapCloseDialog(...args) { return controller.cancelEncapCloseDialog(...args); }

function discardEncapCloseDialog(...args) { return controller.discardEncapCloseDialog(...args); }

function saveEncapCloseDialog(...args) { return controller.saveEncapCloseDialog(...args); }

function requestCloseEncapsulationEditor(...args) { return controller.requestCloseEncapsulationEditor(...args); }

function closeEncapsulationEditor(...args) { return controller.closeEncapsulationEditor(...args); }

function saveEncapsulationEditor(...args) { return controller.saveEncapsulationEditor(...args); }

app.onAnnotatePick = function (pick) {
  if (!canEditDraftStructure(app.draft)) return undefined;
  return addPortFromPick(pick.binding);
};

encapAnnotate.addEventListener('click', function () {
  if (!app.draft || app.isDraftStructureLocked()) return;
  app.setMode(app.mode === 'annotate' ? 'select' : 'annotate');
  syncDraftPanel();
});
encapRemovePort.addEventListener('click', function () {
  const draft = app.draft;
  if (!draft || app.isDraftStructureLocked()) return;
  if (app.selection.kind === 'port' &&
      (draft.ports || []).some(function (port) { return port.id === app.selection.id; })) {
    app.removePort(app.selection.id);
    app.render();
    return;
  }
  app.setMode(app.mode === 'erase-port' ? 'select' : 'erase-port');
  syncDraftPanel();
});
encapCopy.addEventListener('click', function () {
  void copyEncapsulationToNewDraft();
});
encapEdit.addEventListener('click', function () {
  void switchEncapsulationToEdit();
});
encapSave.addEventListener('click', function () { void saveEncapsulationEditor(); });
encapName.addEventListener('change', function () {
  if (!canEditDraftMetadata(app.draft)) return;
  const value = encapName.value.trim();
  if (!value) {
    encapName.value = app.draft.name;
    toast.show(t('定义名称不能为空'));
    return;
  }
  app.editDraftHistory(() => { app.draft.name = value; });
  syncWorkbenchHeading(app.draft);
  syncWorkbenchCrumb(app.draft);
  renderDraftPreview();
});
encapRows.addEventListener('change', function () {
  if (!canEditDraftStructure(app.draft)) return;
  changeDraftSize(Number(encapRows.value), app.draft.cols);
});
encapCols.addEventListener('change', function () {
  if (!canEditDraftStructure(app.draft)) return;
  changeDraftSize(app.draft.rows, Number(encapCols.value));
});
let composingIconBadge = false;
function normalizeIconBadgeInput() {
  const draft = app.draft;
  if (!canEditDraftMetadata(draft)) return;
  encapIconBadge.value = draft.icon ? (normalizeIconBadge(encapIconBadge.value) || '') : '';
}
encapIconBadge.addEventListener('compositionstart', function () {
  composingIconBadge = true;
});
encapIconBadge.addEventListener('compositionend', function () {
  composingIconBadge = false;
  normalizeIconBadgeInput();
});
encapIconBadge.addEventListener('input', function (event) {
  if (!composingIconBadge && !event.isComposing) normalizeIconBadgeInput();
});
encapIconBadge.addEventListener('change', function () {
  const draft = app.draft;
  if (composingIconBadge || !canEditDraftMetadata(draft)) return;
  const value = draft.icon ? normalizeIconBadge(encapIconBadge.value) : null;
  encapIconBadge.value = value || '';
  app.editDraftHistory(() => { draft.iconBadge = value; });
  if (iconPicker) {
    iconPicker.setValue(draft.icon, value);
  }
  renderDraftPreview();
});

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  componentBar.refreshCapacity();
  syncPerfScrolling(perfMetricsPanel);
  syncSideTabsTop();
  hidePinTooltip();
  app.render();
  renderDraftPreview();
}

let input = null;

// 点击元件图标或工具按钮后的统一状态切换。
function markNewDefinition(definition, isNew) {
  boxController.markNewDefinition(definition, isNew);
}

function setBoxOnTop(onTop) {
  if (!componentBoxElement) {
    return;
  }
  const next = Boolean(onTop);
  const was = componentBoxElement.classList.contains('box-on-top');
  componentBoxElement.classList.toggle('box-on-top', next);
  if (next && !was && componentBox) {
    componentBox.refresh();
  }
}

function refreshComponentSurfaces() {
  componentInventory = boxController.getInventory();
  componentBar?.setItems(componentInventory.toolbarItems);
  componentBox?.refresh();
}

async function renameBoxTab(pageIndex, currentLabel) {
  if (!Number.isInteger(pageIndex) || pageIndex < 1) {
    return;
  }
  const label = await dialog.prompt({
    title: t('重命名箱子页签'),
    message: t('修改自定义页签的显示名称。'),
    label: t('页签名称'),
    value: currentLabel,
    maxLength: 20,
    confirmLabel: t('保存')
  });
  if (label === null) {
    return;
  }
  const trimmed = label.trim();
  if (!trimmed) {
    toast.show(t('页签名称不能为空'));
    return;
  }
  if (trimmed === currentLabel) {
    return;
  }
  boxController.renameTab(pageIndex, trimmed);
}

function addBoxTab() { return boxController.addTab(); }
function deleteBoxTab(pageIndex) { return boxController.deleteTab(pageIndex); }
function moveBoxItemToTab(item, targetPage) {
  if (!item || item.kind !== 'custom') return false;
  const result = boxController.moveToTab(item.key, targetPage);
  if (result === 'unavailable') toast.show(t('目标页签已满，无法放入该元件'));
  return result === 'moved';
}
function moveBoxItem(item, page, cell) {
  return item && boxController.move(item.key, page, cell);
}
function canPinToolbarItem(item) {
  return boxController.canPin(item.key, componentBar.getCapacity(), componentInventory);
}

function pinToolbarItem(item) {
  const result = boxController.pin(item.key, componentBar.refreshCapacity());
  if (result === 'full') toast.show(t('元件栏已满'));
  return result === 'pinned';
}
function removeToolbarItem(type, definitionId) {
  boxController.unpin(itemKey(type, definitionId));
  if (input && input.cancelWire) {
    input.cancelWire();
  }
  if (app.getMode() !== 'select') {
    app.setMode('select');
  } else {
    if (componentBar) {
      componentBar.setActive(null);
    }
    if (componentBox) {
      componentBox.setActive(null);
    }
  }
}

const definitionMenu = createComponentDefinitionMenu({
  app, menu, openEncapsulationEditor, removeToolbarItem,
  deleteDefinition: definitionId => controller.deleteDefinition(definitionId)
});
app.getDoubleClickAction = definitionMenu.getDoubleClickAction;

const { activateItem, startComponentDragFromBar, isDropOnCanvas, placeFromBox } = createComponentPlacement({
  app, canvas, toast, updateCursor, updatePlacementHint, syncSimulationToolState, removeToolbarItem,
  getControls: () => ({ componentBar, componentBox, toolBar, input })
});

function applyClockAdvance(result, nowMs = performance.now()) {
  if (!result || result.ok !== true || !result.changed) {
    return false;
  }
  const prevComponents = app.state.components;
  app.state = result.state;
  scheduledComponents = result.state.components;
  if (cachedBuzzerComponents === prevComponents) {
    cachedBuzzerComponents = result.state.components;
  }
  app.evaluation = result.evaluation;
  if (app.draft) {
    app.draft.state = result.state;
    app.draft.evaluation = result.evaluation;
  }
  updateRuntimeStatus();
  app.render(false, nowMs);
  return true;
}

function syncSimulationToolState() {
  if (toolBar && toolBar.setItemActive) {
    toolBar.setItemActive('SIM_PAUSE', clockRuntime.paused);
    toolBar.setSignalDisplayLevel(app.signalDisplayLevel);
    toolBar.setNetColorsVisible(app.showNetColors);
    toolBar.setPerfMetricsEnabled(app.perfMetricsEnabled);
  }
}

function syncHistoryTools() {
  if (session) {
    const owner = session.getStatus().owner;
    if (historyOwner !== null && historyOwner !== owner) mainHistory.clear();
    historyOwner = owner;
  }
  if (!toolBar || !toolBar.setItemDisabled) return;
  const history = app.getHistory();
  const enabled = app.canMoveHistory();
  toolBar.setItemDisabled('UNDO', !enabled || !history || !history.canUndo());
  toolBar.setItemDisabled('REDO', !enabled || !history || !history.canRedo());
}

function toggleClockSimulation() {
  clockRuntime.paused = !clockRuntime.paused;
  clockAccumulatorMs = 0;
  lastFrameTime = null;
  syncClockRateMeter();
  if (clockRuntime.paused && session && !app.draft) {
    // 暂停是自然的保存点：把当前 CLOCK 相位写入 Session。
    session.notifyCommit();
  }
  syncSimulationToolState();
  app.render();
  ensureSimulationLoop();
}

function resetClockSimulation() {
  if (!app.canEdit()) {
    toast.show(t('当前为只读，不能重置仿真'));
    return false;
  }
  toneSync.stopAll();
  resetClockRuntime(clockRuntime);
  clockRateMeter.clear();
  clockAccumulatorMs = 0;
  lastFrameTime = null;
  const result = resetClocksCommand(app.state);
  app.commit(result, { history: false, inputOnly: true });
  app.render();
  ensureSimulationLoop();
  return true;
}

function needsOscillationPulse() {
  if (reducedMotion.matches || document.hidden) return false;
  if (instanceCircuitWindows?.needsPulse()) return true;
  if (app.evaluation?.status !== 'oscillating') return false;
  const definitions = app.getDefinitions();
  const topology = app.draft ? undefined : mainTopology.get(app.state, definitions);
  const highlight = getOscillationHighlight(app.state, app.evaluation, definitions, topology);
  return hasVisibleOscillationHighlight(app.state, app.view, canvas.width, canvas.height, highlight, definitions);
}

function getTopBuzzerIds(components) {
  if (components === cachedBuzzerComponents) return cachedBuzzerIds;
  const ids = [];
  if (components) {
    for (const id of Object.keys(components)) {
      if (components[id]?.type === 'BUZZER') ids.push(id);
    }
  }
  cachedBuzzerComponents = components || null;
  cachedBuzzerIds = ids;
  return ids;
}

function needsBuzzerWaveAnimation() {
  if (reducedMotion.matches || document.hidden) return false;
  if (!app.draft && clockRuntime.paused) return false;
  const components = app.state && app.state.components;
  const buzzerIds = getTopBuzzerIds(components);
  if (buzzerIds.length === 0) return false;
  const pinValue = app.evaluation && app.evaluation.pinValue;
  const definitions = app.getDefinitions();
  const view = app.view;
  const width = canvas.width;
  const height = canvas.height;
  const margin = 10;
  for (let i = 0; i < buzzerIds.length; i += 1) {
    const id = buzzerIds[i];
    const component = components[id];
    if (!component || component.type !== 'BUZZER') continue;
    if (!decodeBuzzerState(component, pinValue, id).sounding) continue;
    const bounds = componentBounds(component, definitions);
    if (!bounds) continue;
    const sx = bounds.x * view.scale + view.pan.x;
    const sy = bounds.y * view.scale + view.pan.y;
    if (sx + bounds.w * view.scale >= -margin && sy + bounds.h * view.scale >= -margin &&
        sx <= width + margin && sy <= height + margin) {
      return true;
    }
  }
  return false;
}

function needsClockLoop() {
  return !document.hidden &&
    !app.draft &&
    !(session && session.getStatus().busy) &&
    app.evaluation?.ok === true &&
    app.evaluation.status === 'stable' &&
    hasRunningClock(clockRuntime);
}

function ensureSimulationLoop() {
  const running = needsClockLoop();
  if (!running) {
    lastFrameTime = null;
    clockAccumulatorMs = 0;
  }
  if (simulationRafId === null && (running || needsOscillationPulse() || needsBuzzerWaveAnimation())) {
    simulationRafId = window.requestAnimationFrame(simulationFrame);
  }
}

function simulationFrame(timestamp) {
  simulationRafId = null;
  let rendered = false;
  const clockLoopActive = needsClockLoop();
  if (clockLoopActive) {
    if (lastFrameTime === null) {
      lastFrameTime = timestamp;
    } else {
      const elapsed = Math.max(0, timestamp - lastFrameTime);
      lastFrameTime = timestamp;

      const planned = planSimulationFrameTicks(clockAccumulatorMs, elapsed);
      clockAccumulatorMs = planned.nextAccumulatorMs;
      if (planned.ticks > 0) {
        const rt = ensureMainResidentRuntime();
        if (rt) {
          const result = rt.advanceClock(
            clockRuntime,
            app.state,
            clockRuntime.time + planned.ticks,
            {
              profile: shouldProfileClockAdvance(timestamp),
              displayObserver,
              maxDurationMs: SIMULATION_FRAME_BUDGET_MS
            }
          );
          if (result.budgetExceeded || result.blocked) {
            clockAccumulatorMs = 0;
          }
          if (result.ok === true && result.changed) {
            syncAppFromResident(result.state);
            updateRuntimeStatus();
            app.render(false, timestamp);
            rendered = true;
            lastOscillationPaint = timestamp;
          }
        } else {
          const result = advanceClockRuntime(
            clockRuntime,
            app.state,
            app.evaluation,
            clockRuntime.time + planned.ticks,
            undefined,
            editorEvalOptions({
              definitions: app.getDefinitions(),
              profile: shouldProfileClockAdvance(timestamp),
              maxDurationMs: SIMULATION_FRAME_BUDGET_MS
            })
          );
          if (result.budgetExceeded || result.blocked) {
            clockAccumulatorMs = 0;
          }
          if (result.ok === true) {
            rendered = applyClockAdvance(result, timestamp);
            if (rendered) lastOscillationPaint = timestamp;
          }
        }
      }
      if (!rendered && syncClockRateMeter(timestamp)) {
        app.render(false, timestamp);
        rendered = true;
        lastOscillationPaint = timestamp;
      }
    }
  }
  // 脉动只重绘画布，不求值、不创建编辑历史，也不触发Session保存。
  // 独立于时钟暂停和封装工作台；静态/屏外高亮不持续重绘。
  if (!rendered && !reducedMotion.matches && !document.hidden && timestamp - lastOscillationPaint >= 1000 / 30) {
    if (needsOscillationPulse() || needsBuzzerWaveAnimation()) {
      lastOscillationPaint = timestamp;
      renderFrame(timestamp);
    }
  }
  ensureSimulationLoop();
}

componentBar = createComponentBar(componentsElement, {
  onWireToggle: function (type) {
    activateItem(type === 'WIRE4' ? 'WIRE4' : 'WIRE');
  },
  onFrameToggle: function () {
    activateItem('FRAME');
  },
  onComponentDragStart: startComponentDragFromBar,
  onDefinitionDoubleClick: openEncapsulationEditor,
  onItemContextMenu: function (item, event) {
    definitionMenu.openDefinitionContextMenu(item, event, { allowUnpin: true, allowDelete: false });
  }
});
refreshComponentSurfaces();

componentBox = createComponentBox({
  toggle: componentBoxToggleElement,
  panel: componentBoxElement,
  tabs: componentBoxTabsElement,
  tabsPrev: componentBoxTabsPrevElement,
  tabsNext: componentBoxTabsNextElement,
  page: componentBoxPageElement,
  getInventory: () => componentInventory,
  getPendingItem: () => boxController.getLayout().pendingNewItem,
  canMarkSeen: function () {
    return !app.draft ||
      (componentBoxElement && componentBoxElement.classList.contains('box-on-top'));
  },
  onPendingItemSeen: key => boxController.markSeen(key),
  isActive: function (item) {
    return app.getMode() === 'place' && app.tool === item.type &&
      (item.type !== 'CUSTOM' || app.placeDefinitionId === (item.definitionId || null));
  },
  isOverCanvas: isDropOnCanvas,
  onActivate: function (item) {
    activateItem(item.type, item.definitionId);
  },
  onPlace: placeFromBox,
  canPin: canPinToolbarItem,
  onPin: pinToolbarItem,
  onMove: moveBoxItem,
  onMoveToTab: moveBoxItemToTab,
  onRenameTab: renameBoxTab,
  onAddTab: addBoxTab,
  onDeleteTab: deleteBoxTab,
  onItemContextMenu: function (item, event) {
    definitionMenu.openDefinitionContextMenu(item, event, {
      allowUnpin: item.pinned !== false,
      allowDelete: item.kind === 'custom'
    });
  },
  onDefinitionDoubleClick: openEncapsulationEditor,
  onViewStateChange: scheduleWindowStateSave
});
componentBox.setActive(null);

function applyBoxSize(size) {
  const next = size === 'large' ? 'large' : 'small';
  if (next === currentBoxSize()) return;
  document.documentElement.dataset.boxSize = next;
  if (!saveBoxSize(browserLocalStorage(), next)) {
    toast.show(t('无法保存到浏览器，箱子大小仅本次有效'));
  }
}

if (componentBoxToggleElement) {
  componentBoxToggleElement.addEventListener('contextmenu', function (event) {
    event.preventDefault();
    const size = currentBoxSize();
    menu.openAt(event.clientX, event.clientY, [{
      label: t('箱子大小'),
      children: [
        { label: t('小'), checked: size === 'small', onSelect: () => applyBoxSize('small') },
        { label: t('大'), checked: size === 'large', onSelect: () => applyBoxSize('large') }
      ]
    }]);
  });
}

if (componentBoxElement) {
  componentBoxElement.addEventListener('pointerdown', function () {
    setBoxOnTop(true);
  }, true);
}
if (componentBoxToggleElement) {
  componentBoxToggleElement.addEventListener('pointerdown', function () {
    setBoxOnTop(true);
  }, true);
}
if (encapWorkbench) {
  encapWorkbench.addEventListener('pointerdown', function () {
    setBoxOnTop(false);
  }, true);
}
if (sideTabs) {
  sideTabs.addEventListener('pointerdown', function () {
    setBoxOnTop(false);
  }, true);
}

function applyTheme(mode) {
  document.documentElement.dataset.themeMode = mode;
  const resolved = resolveTheme(mode);
  if (resolved === currentTheme()) return;
  document.documentElement.dataset.theme = resolved;
  updateCursor();
  app.render();
  if (app.draft) {
    renderDraftPreview();
    operationPanelEditor?.render(app.draft, app.getDefinitions());
  }
}

function syncAutoTheme() {
  if (currentThemeMode() !== 'auto') return;
  if (document.getElementById('shortcut-dialog')?.open) return;
  applyTheme('auto');
}

setInterval(syncAutoTheme, 60_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncAutoTheme();
});

toolBar = createToolBar(toolsElement, {
  onToggleNetColors: function () {
    app.showNetColors = !app.showNetColors;
    writeNetColorsVisible(browserLocalStorage(), app.showNetColors);
    syncSimulationToolState();
    app.render();
  },
  onTogglePerfMetrics: function () {
    app.perfMetricsEnabled = !app.perfMetricsEnabled;
    syncSimulationToolState();
    updatePerfMetricsModeUI();
    updatePerfMetricsPanel(true);
    app.render();
  },
  onSearch() {
    if (dialog.isOpen()) return;
    searchBar?.focus();
  },
  onSettings: function () {
    if (dialog.isOpen()) return;
    searchBar?.close();
    const initialLocale = currentLocale();
    openShortcutDialog({
      slots: shortcutSlots,
      getSlots: () => (typeof getShortcutSlots === 'function' ? getShortcutSlots() : shortcutSlots),
      bindings: shortcuts, defaults, readKey,
      getComponents: () => COMPONENT_SLOTS.filter(Boolean).map(({ type, label, icon }) => ({
        key: itemKey(type), kind: 'system', label: t(label), icon
      })).concat(buildCustomItems(app.library)),
      theme: currentThemeMode(),
      previewTheme: applyTheme,
      locale: initialLocale,
      previewLocale(nextLocale) {
        if (nextLocale === currentLocale()) return;
        refreshLocaleUI(nextLocale);
      },
      save(bindings, theme, nextLocale, localeTouched) {
        applyShortcuts(bindings);
        applyTheme(theme);
        if (!saveTheme(browserLocalStorage(), theme)) toast.show(t('无法保存到浏览器，主题仅本次有效'));
        if (localeTouched || hasSavedLocale(browserLocalStorage())) {
          if (!saveLocale(browserLocalStorage(), nextLocale)) {
            toast.show(t('无法保存到浏览器，语言仅本次有效'));
          }
        }
      }
    });
  },
  onGifRecord: chooseGifMode,
  onToggleFloatingSignals: function () {
    app.signalDisplayLevel = (app.signalDisplayLevel + 1) % 5;
    writeSignalDisplayLevel(browserLocalStorage(), app.signalDisplayLevel);
    syncSimulationToolState();
    app.render();
  },
  onUndo: function () { app.moveHistory('undo'); },
  onRedo: function () { app.moveHistory('redo'); },
  onExport: function () {
    if (!bundleController) {
      toast.show(t('Session 尚未就绪'));
      return;
    }
    // 工具栏在 pointerdown 阻止默认失焦，先让工作台输入框提交 change。
    if (app.draft && encapWorkbench.contains(document.activeElement)) document.activeElement.blur();
    void bundleController.exportBundle();
  },
  onImport: function () {
    if (!bundleController) {
      toast.show(t('Session 尚未就绪'));
      return;
    }
    bundleController.openImportPicker();
  },
  onNewSession: function () {
    if (app.draft) {
      toast.show(app.draft.readOnly ? t('请先关闭封装详情') : t('请先保存或取消封装编辑'));
      return;
    }
    if (session) {
      void session.requestNew();
    }
  },
  onToggleSimulation: function () {
    toggleClockSimulation();
  },
  onResetSimulation: function () {
    resetClockSimulation();
  },
  onCopyTool: function () {
    if (app.isDraftStructureLocked()) {
      toast.show(app.draft && app.draft.metadataOnly
        ? t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局')
        : t('只读详情不能编辑；请先点击“编辑”'));
      return;
    }
    if (input && input.toggleCopyTool) {
      input.toggleCopyTool();
    }
  },
  onDeleteTool: function () {
    if (app.isDraftStructureLocked()) {
      toast.show(app.draft && app.draft.metadataOnly
        ? t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局')
        : t('只读详情不能编辑；请先点击“编辑”'));
      return;
    }
    const selection = app.getSelection();
    const hasSelection = Boolean(selection) && (
      ((selection.kind === 'component' || selection.kind === 'wire' || selection.kind === 'frame') && selection.id) ||
      (selection.kind === 'multi' && (
        (Array.isArray(selection.components) && selection.components.length > 0) ||
        (Array.isArray(selection.wires) && selection.wires.length > 0) ||
        (Array.isArray(selection.frames) && selection.frames.length > 0)
      ))
    );
    // 已有选中对象时，“删”按钮直接删除它；没有选中时才进入删除工具。
    if (
      app.getMode() !== 'delete' &&
      hasSelection &&
      input &&
      input.deleteSelection
    ) {
      if (input.cancelWire) {
        input.cancelWire();
      }
      input.deleteSelection();
      return;
    }
    activateItem('DELETE');
  },
  onCutTool: function () {
    if (app.isDraftStructureLocked()) {
      toast.show(app.draft && app.draft.metadataOnly
        ? t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局')
        : t('只读详情不能编辑；请先点击“编辑”'));
      return;
    }
    activateItem('CUT');
  },
  onInspectTool: function () {
    activateItem('INSPECT');
  }
});
toolBar.setActive(null);
applyDomTranslations(document);
syncSimulationToolState();
updateCursor();
updatePlacementHint();
syncSideTabsTop();

function refreshLocaleUI(nextLocale) {
  setLocale(nextLocale, document);
  toolBar?.refreshLocale?.();
  searchBar?.refreshLocale?.();
  componentBar?.refreshLocale?.();
  componentBox?.refresh?.();
  syncSimulationToolState();
  updatePlacementHint();
  updateRuntimeStatus();
  updatePerfMetricsModeUI();
  updatePerfMetricsPanel(true);
  if (gifRecording) updateGifButton(gifRecording.status());
  if (app.draft) {
    panel?.refreshDraftUI?.();
    renderDraftPreview();
    operationPanelEditor?.render(app.draft, app.getDefinitions());
  }
  clockWindows?.refreshLocale?.();
  operationPanelWindows?.refreshLocale?.();
  instanceCircuitWindows?.refreshLocale?.();
  devices?.refreshLocale?.();
  session?.refreshLocale?.();
  app.render();
}

function getOrCreateTabId() {
  const key = 'my-circuit-tab-id';
  try {
    let id = window.sessionStorage.getItem(key);
    if (!id) {
      id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID()
        : 'tab-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
      window.sessionStorage.setItem(key, id);
    }
    return id;
  } catch (error) {
    return (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : 'tab-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
  }
}
const sessionUi = createSessionUi(document);
const sessionStore = createSessionStore({ indexedDB: window.indexedDB });
session = createSessionController({
  store: sessionStore,
  onDispose: () => { invalidateMainResidentRuntime(); runtimeValidationCache.clear(); mainTopology.clear(); },
  onStatusChange: () => {
    syncHistoryTools();
    syncOperationPanelWindows(true);
    syncClockWindows();
    devices.sync();
    ensureSimulationLoop();
  },
  captureSaveSnapshot: (state, evaluation) => (!app.draft && mainResidentRuntime && evaluation === app.evaluation)
    ? captureMainCompactSnapshot(state)
    : cloneReadonlySnapshot({ state, evaluation }),
  validateSaveSnapshot: (snapshot, options) => isPackedCompactEvaluation(snapshot?.evaluation)
    ? validatePackedSaveSnapshot(snapshot, { ...options, validationCache: runtimeValidationCache })
    : validateSnapshot(snapshot, { ...options, validationCache: runtimeValidationCache }),
  ui: sessionUi,
  tabId: getOrCreateTabId(),
  confirm: function (message, options) {
    const opts = options || {};
    return dialog.confirm({
      title: opts.title || t('请确认'),
      message,
      confirmLabel: opts.confirmLabel || t('确定'),
      cancelLabel: opts.cancelLabel || t('取消'),
      danger: Boolean(opts.danger)
    });
  },
  confirmNew: async function () {
    const result = await dialog.confirm({
      title: t('新建工作现场？'),
      message: t('新建会清空当前工作现场，且无法撤销。勾选后也会删除全部自定义元件及自定义 tab。'),
      confirmLabel: t('新建'),
      options: [{ id: 'clear-definitions', label: t('清空自定义元件'), description: t('同时清除自定义 tab，恢复默认空白页'), checked: false }]
    });
    return result ? { clearDefinitions: result.selected.includes('clear-definitions') } : null;
  },
  getWorkspace: (options) => {
    if (options?.fullEvaluation && !app.draft && mainResidentRuntime) {
      return { state: app.state, evaluation: materializeFullMainEvaluation(), view: app.view };
    }
    return mainWorkspace(app);
  },
  applyWorkspace: function (workspace, meta) {
    app.applyWorkspace(workspace, meta);
  },
  createBlankWorkspace: function () {
    const state = createState();
    return {
      state,
      evaluation: evaluateDynamic(state, undefined, undefined, editorEvalOptions({
        definitions: app.library
      })),
      view: { scale: 2, pan: { x: 100, y: 100 } }
    };
  },
  applyLibrary: function (library, { importedDefinitionIds, importTabLabel = t('导入元件'), mutationKind } = {}) {
    boxController.syncLayout();
    app.setLibrary(library, { mutationKind });
    const retained = pruneComponentShortcuts(shortcuts, library.definitions);
    if (retained !== shortcuts) applyShortcuts(retained);
    if (mutationKind === 'clear') {
      boxController.clearCustomLayout();
      definitionMenu.clearCustom();
    }
    if (importedDefinitionIds?.length &&
        boxController.addImportedDefinitions(importedDefinitionIds, importTabLabel)) return;
    refreshComponentSurfaces();
  }
});
app.session = session;

let sessionInitResult = null;
try {
  sessionInitResult = await session.initialize();
} catch (error) {
  console.error('Session initialization failed', error);
  sessionUi.showBlocker(t('Session 初始化失败'), String(error && error.message || error), [{
    label: t('重试'),
    primary: true,
    onClick: function () { window.location.reload(); }
  }]);
}

bundleController = createBundleController({
  app,
  session,
  isDraftSaving: () => encapSave.disabled,
  dialog,
  toast,
  fileInput: bundleFileInput
});
if (bundleFileInput) {
  bundleFileInput.addEventListener('change', function () {
    const file = bundleFileInput.files && bundleFileInput.files[0];
    bundleFileInput.value = '';
    if (bundleController) {
      void bundleController.handleFile(file);
    }
  });
}

function handleWorkbenchOutsidePointer(event) {
  const draft = app.draft;
  if (!draft || !encapWorkbench) return;
  // 只读详情和草稿都只响应主图纸，工具栏、元件箱和浮窗不触发关闭。
  if (!encapMainBlocker?.contains(event.target) && !encapBackdrop?.contains(event.target)) return;
  if (!draft.readOnly && draftHasChanges(draft, encapName ? encapName.value.trim() : draft.name)) {
    return;
  }
  const left = encapWorkbench.offsetLeft;
  const top = encapWorkbench.offsetTop;
  const right = left + encapWorkbench.offsetWidth;
  const bottom = top + encapWorkbench.offsetHeight;
  const inside = event.clientX >= left && event.clientX <= right &&
    event.clientY >= top && event.clientY <= bottom;
  if (!inside) {
    closeEncapsulationEditor();
  }
}

let searchFlashRaf = 0;

function stopSearchFlash() {
  if (searchFlashRaf) {
    window.cancelAnimationFrame(searchFlashRaf);
    searchFlashRaf = 0;
  }
  app.overlay.searchFlash = null;
}

function startSearchFlash(match) {
  stopSearchFlash();
  const draft = app.draft;
  const startTime = performance.now();
  app.overlay.searchFlash = {
    match,
    startTime,
    durationMs: SEARCH_FLASH_DURATION_MS,
    cycles: SEARCH_FLASH_CYCLES
  };
  function step(now) {
    const flash = app.overlay.searchFlash;
    if (!flash || app.draft !== draft || now - flash.startTime >= flash.durationMs) {
      searchFlashRaf = 0;
      app.overlay.searchFlash = null;
      app.render();
      return;
    }
    app.render();
    searchFlashRaf = window.requestAnimationFrame(step);
  }
  app.render();
  searchFlashRaf = window.requestAnimationFrame(step);
}

function locateSheetObject(match) {
  const bounds = searchResultBounds(app.getState(), match, app.getDefinitions(), {
    portAnnotations: draftPortAnnotations(app.draft)
  });
  if (!bounds) return toast.show(t('当前图纸未找到匹配对象'));
  input.cancelWire();
  app.setMode('select');
  app.setSelection(searchResultSelection(match));
  app.centerOnBounds(bounds);
  startSearchFlash(match);
}

searchBar = createSheetSearchBar(document.getElementById('sheet-search'), {
  getState: () => app.getState(),
  getDefinitions: () => app.getDefinitions(),
  getPortAnnotations: () => draftPortAnnotations(app.draft),
  onLocate: locateSheetObject
});

input = attachInput({
  canvas, app, toast, menu, frameForm, dialog, searchBar,
  getShortcuts: () => shortcuts,
  activateTool: activateShortcut,
  onWindowStateChange: scheduleWindowStateSave
});
windowState = createWindowStateController({
  storage: browserLocalStorage(), app, componentBox, devices, clockWindows,
  operationPanelWindows, instanceCircuitWindows, syncClockWindows,
  syncOperationPanelWindows, reducedMotion,
  ...createWorkbenchState({
    app, workbenchPresentation, preview, encapName, encapIconBadge, encapRows,
    encapCols, editorEvalOptions, openEncapsulationEditor, syncDraftPanel, updateRuntimeStatus
  })
});
if (!session.getStatus().blocked) {
  if (sessionInitResult?.cleared) windowState.clear();
  else await windowState.restore();
}
window.addEventListener('pagehide', () => windowState.flush());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) windowState.flush();
});
if (encapTab) {
  encapTab.addEventListener('click', function (event) {
    if (app.draft) {
      return;
    }
    // Ctrl/Cmd+点击「封装电路」：把当前选择作为复制源带入新封装工作台。
    if ((event.ctrlKey || event.metaKey) && input && input.captureCopySnapshot) {
      const copySnapshot = input.captureCopySnapshot(app.getSelection());
      if (copySnapshot) {
        if (copySnapshot.components.some(function (component) {
          return component && component.type === 'CLOCK';
        })) {
          toast.show(t('封装电路暂不支持 CLOCK'));
          return;
        }
        void openEncapsulationEditor(null, { copySnapshot });
        return;
      }
    }
    void openEncapsulationEditor(null);
  });
}
if (encapPreview) {
  for (const [mode, button] of encapPreviewTabs) {
    button.addEventListener('click', () => preview.toggleMode(mode));
  }
  encapPreview.addEventListener('pointerdown', handlePreviewPointerDown);
  encapPreview.addEventListener('pointermove', handlePreviewPointerMove);
  encapPreview.addEventListener('pointerup', handlePreviewPointerUp);
  encapPreview.addEventListener('pointercancel', handlePreviewPointerCancel);
  encapPreview.addEventListener('lostpointercapture', handlePreviewPointerCancel);
  encapPreview.addEventListener('pointerleave', handlePreviewPointerLeave);
  encapPreview.addEventListener('dblclick', handlePreviewDoubleClick);
  encapPreview.addEventListener('wheel', handlePreviewWheel, { passive: false });
}
document.addEventListener('pointerdown', handleWorkbenchOutsidePointer, true);
if (encapClose) {
  encapClose.addEventListener('click', function () {
    requestCloseEncapsulationEditor();
  });
}
if (encapCloseCancel) {
  encapCloseCancel.addEventListener('click', cancelEncapCloseDialog);
}
if (encapCloseDiscard) {
  encapCloseDiscard.addEventListener('click', discardEncapCloseDialog);
}
if (encapCloseSave) {
  encapCloseSave.addEventListener('click', function () {
    void saveEncapCloseDialog();
  });
}
if (encapCloseDialog) {
  encapCloseDialog.addEventListener('pointerdown', function (event) {
    if (event.target === encapCloseDialog) {
      cancelEncapCloseDialog();
    }
  });
  encapCloseDialog.addEventListener('keydown', function (event) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEncapCloseDialog();
      return;
    }
    if (event.key === 'Tab') {
      const buttons = [encapCloseCancel, encapCloseDiscard, encapCloseSave]
        .filter(button => button && !button.disabled);
      if (!buttons.length) {
        event.preventDefault();
        return;
      }
      const current = buttons.indexOf(document.activeElement);
      const next = event.shiftKey
        ? buttons[(current <= 0 ? buttons.length : current) - 1]
        : buttons[(current + 1) % buttons.length];
      event.preventDefault();
      next.focus();
    }
  });
}
function unlockAudioOnGesture() {
  if (audioEngine.getStatus().state === 'suspended') {
    void audioEngine.unlock();
  }
}
window.addEventListener('pointerdown', unlockAudioOnGesture, { capture: true, passive: true });
window.addEventListener('keydown', unlockAudioOnGesture, { capture: true, passive: true });

window.addEventListener('pagehide', function (event) {
  // 把 CLOCK 当前相位纳入正常 Session flush，避免刷新后回退到旧输出。
  if (session && !app.draft) {
    session.notifyCommit();
  }
  audioEngine.stopAll();
  audioEngine.suspend();
  runtimeValidationCache.clear();
  session.pagehide(event);
});
document.addEventListener('visibilitychange', function () {
  devices.visibilityChanged();
  clockRateMeter.clear();
  if (!document.hidden) {
    lastFrameTime = null;
    clockAccumulatorMs = 0;
    ensureSimulationLoop();
  }
});
window.addEventListener('pageshow', function (event) {
  if (event.persisted) {
    session.resume();
  }
});
reducedMotion.addEventListener('change', function () {
  renderFrame();
  ensureSimulationLoop();
});
window.addEventListener('resize', resize);
resize();

ensureSimulationLoop();

// 浏览器冒烟测试/调试入口；不参与产品逻辑。
export { app };

function chooseGifMode() {
  if (gifRecording.status().phase !== 'idle') {
    void gifRecording.toggle();
    return;
  }
  const button = toolsElement.querySelector('[data-type="GIF_RECORD"]');
  const rect = button.getBoundingClientRect();
  const supported = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  menu.openAt(rect.left, rect.bottom + 4, [
    { label: t('录图纸'), data: { gifMode: 'drawing' }, onSelect: () => gifRecording.toggle(recordingIdentity) },
    { label: supported ? t('录屏') : t('录屏（当前浏览器或页面不支持）'), disabled: !supported,
      data: { gifMode: 'screen' }, onSelect: () => gifRecording.toggle(recordingIdentity, 'screen') }
  ]);
}

function recordingIdentity() {
  const identity = [app.state, app.evaluation, app.draft, app.draft?.ports, app.draft?.inputs, app.isWorkbenchExpanded()];
  if (gifRecording.status().screen) identity.push(preview.getMode(), app.draft?.evaluation);
  return identity;
}
function captureRecordingFrame(width, height) {
  const boardRect = canvas.getBoundingClientRect();
  let area = boardRect;
  if (app.draft) {
    const rect = encapCanvasWindow.getBoundingClientRect();
    // Workbench slides using a parent transform; view coordinates use its final layout.
    const transform = getComputedStyle(encapWorkbench).transform;
    const dx = transform === 'none' ? 0 : new DOMMatrix(transform).m41;
    area = {left:rect.left-dx,right:rect.right-dx,top:rect.top,bottom:rect.bottom};
  }
  const x = Math.max(boardRect.left, area.left), y = Math.max(boardRect.top, area.top);
  const w = Math.min(boardRect.right, area.right) - x, h = Math.min(boardRect.bottom, area.bottom) - y;
  if (w <= 0 || h <= 0) throw new Error(t('当前绘图区不可见'));
  // 将可见区域对齐到画布像素。同尺寸帧直接取像素，避免缩放和亚像素插值。
  const scaleX = canvas.width / boardRect.width, scaleY = canvas.height / boardRect.height;
  const sx = Math.round((x - boardRect.left) * scaleX);
  const sy = Math.round((y - boardRect.top) * scaleY);
  const sw = Math.max(1, Math.round(w * scaleX)), sh = Math.max(1, Math.round(h * scaleY));
  const outputWidth = width || sw, outputHeight = height || sh;
  if (outputWidth * outputHeight * 4 > GIF_QUEUE_LIMIT) {
    throw new Error(t('单帧超过 64 MiB，请缩小浏览器窗口后重新录制'));
  }
  const source = document.createElement('canvas'); source.width = canvas.width; source.height = canvas.height;
  const ctx = source.getContext('2d');
  render(ctx, source.width, source.height, app.state, app.view, {
    topologyCache: app.draft ? undefined : mainTopology,
    definitions: app.getDefinitions(), signalDisplayLevel: effectiveSignalDisplayLevel(), showNetColors: app.showNetColors,
    clockPulseCount,
    clockActualHz,
    visibleInstanceIds: app.visibleInstanceIds,
    showWelcomeWatermark: !app.draft, reducedMotion: true,
    portAnnotations: draftPortAnnotations(app.draft)
  }, app.evaluation);
  if (outputWidth === sw && outputHeight === sh) return ctx.getImageData(sx, sy, sw, sh);
  // 录制中切换工作区域或调整窗口时，仍按首帧尺寸等比居中。
  const output = document.createElement('canvas'); output.width = outputWidth; output.height = outputHeight;
  const out = output.getContext('2d'), fit = Math.min(output.width/sw, output.height/sh);
  out.fillStyle = canvasBackground(); out.fillRect(0,0,output.width,output.height);
  out.drawImage(source, sx, sy, sw, sh,
    (output.width-sw*fit)/2,(output.height-sh*fit)/2,sw*fit,sh*fit);
  return out.getImageData(0,0,output.width,output.height);
}
gifRecording = createGifRecording({
  capture: captureRecordingFrame, dialog, toast,
  onChange: updateGifButton,
  waitForLayout() {
    const slides = encapWorkbench.getAnimations().filter(animation => animation.transitionProperty === 'transform');
    if (slides.length) return Promise.allSettled(slides.map(animation => animation.finished));
  }
});

function updateGifButton({phase, frames}) {
  const button = toolsElement.querySelector('[data-type="GIF_RECORD"]');
  toolBar.setItemActive('GIF_RECORD',phase === 'recording');
  toolBar.setItemDisabled('GIF_RECORD',phase !== 'idle' && phase !== 'recording');
  button.style.color = phase === 'recording' ? '#ff5a5a' : '';
  const titles = {
    recording: t('停止 GIF 录像（{frames}/300帧）', { frames }),
    requesting: t('正在等待共享授权…'),
    encoding: t('正在生成 GIF…')
  };
  button.title = titles[phase] || t('开始 GIF 录像');
  button.setAttribute('aria-label',button.title);
  let count = button.querySelector('.gif-frame-count');
  if (phase === 'recording') {
    if (!count) { count = document.createElement('span'); count.className='gif-frame-count'; button.append(count); }
    count.textContent=String(frames);
  } else count?.remove();
}
