import { applyNetColors, extractNetColors, normalizeNetColors } from '../core/net-colors.js';
import {
  canEditDraftStructure, cloneValue, draftHasChanges, draftRuntimeOptions,
  evaluateDraft, normalizeDraftPorts
} from './encapsulation-model.js';

export function createWorkbenchState({
  app, workbenchPresentation, preview,
  encapName, encapIconBadge, encapRows, encapCols,
  editorEvalOptions, openEncapsulationEditor, syncDraftPanel, updateRuntimeStatus
}) {
  function captureWorkbenchState() {
    const draft = app.draft;
    if (!draft) return null;
    const stack = [];
    for (let cur = draft; cur; cur = cur.parent) {
      const item = {
        definitionId: cur.definitionId || null,
        edit: !cur.readOnly
      };
      if (cur.inspection?.instanceId) item.instanceId = cur.inspection.instanceId;
      stack.unshift(item);
    }
    const workbench = {
      stack,
      expanded: Boolean(workbenchPresentation?.isExpanded?.()),
      previewTab: preview?.getMode?.() ?? null,
      view: app.view ? { scale: app.view.scale, pan: { x: app.view.pan.x, y: app.view.pan.y } } : null
    };
    const liveName = encapName ? encapName.value.trim() : draft.name;
    if (!draft.readOnly && draftHasChanges(draft, liveName)) {
      const unsaved = {
        name: liveName || draft.name || '',
        description: typeof draft.description === 'string' ? draft.description : '',
        icon: draft.icon || null,
        iconBadge: draft.icon ? (draft.iconBadge || null) : null,
        rows: draft.rows,
        cols: draft.cols,
        ports: draft.ports || [],
        state: draft.state
      };
      if (draft.operationPanel) unsaved.operationPanel = draft.operationPanel;
      workbench.unsaved = unsaved;
    }
    return workbench;
  }

  async function restoreWorkbenchState(workbench) {
    if (!workbench || !Array.isArray(workbench.stack) || !workbench.stack.length) return;
    for (const frame of workbench.stack) {
      if (frame.definitionId && !app.library?.definitions?.[frame.definitionId]) break;
      const opts = { edit: Boolean(frame.edit) };
      if (frame.instanceId) opts.instanceId = frame.instanceId;
      const beforeDraft = app.draft;
      await openEncapsulationEditor(frame.definitionId, opts);
      if (!app.draft || app.draft === beforeDraft) break;
    }
    const draft = app.draft;
    if (!draft) return;
    if (workbench.unsaved && !draft.readOnly) {
      const u = workbench.unsaved;
      if (typeof u.name === 'string' && u.name) draft.name = u.name;
      if (typeof u.description === 'string') draft.description = u.description;
      draft.icon = u.icon || null;
      draft.iconBadge = draft.icon ? (u.iconBadge || null) : null;
      if (u.operationPanel) draft.operationPanel = cloneValue(u.operationPanel);
      if (canEditDraftStructure(draft)) {
        draft.rows = u.rows;
        draft.cols = u.cols;
        draft.ports = cloneValue(u.ports || []);
        draft.state = normalizeNetColors(cloneValue(u.state), draft.library.definitions);
        draft.inputs = {};
        for (const port of draft.ports) {
          if (port.direction === 'in') draft.inputs[port.id] = 0;
        }
        for (const port of draft.ports) {
          const match = /^p(\d+)$/.exec(port.id);
          if (match) draft.nextPortNumber = Math.max(draft.nextPortNumber, Number(match[1]) + 1);
        }
        normalizeDraftPorts(draft);
        const evaluated = evaluateDraft(draft, editorEvalOptions(draftRuntimeOptions(draft)));
        if (evaluated) draft.evaluation = evaluated;
        app.state = draft.state;
        app.evaluation = draft.evaluation;
      } else if (u.state?.wires) {
        const filtered = {};
        for (const [wireId, value] of Object.entries(extractNetColors(u.state))) {
          if (Object.hasOwn(draft.state.wires || {}, wireId)) filtered[wireId] = value;
        }
        const colored = applyNetColors(draft.state, filtered, draft.library.definitions);
        if (colored) {
          draft.state = colored;
          app.state = draft.state;
        }
      }
      if (encapName) encapName.value = draft.name;
      if (encapIconBadge) encapIconBadge.value = draft.iconBadge || '';
      if (encapRows) encapRows.value = String(draft.rows);
      if (encapCols) encapCols.value = String(draft.cols);
      syncDraftPanel();
    }
    if (workbench.expanded && !workbenchPresentation.isExpanded()) {
      workbenchPresentation.toggleExpanded();
    }
    if (workbench.previewTab !== undefined) {
      preview.setMode(workbench.previewTab);
    }
    if (workbench.view) {
      app.setView({
        scale: workbench.view.scale,
        pan: { x: workbench.view.pan.x, y: workbench.view.pan.y }
      });
    }
    workbenchPresentation.clearWorkbenchPreview();
    workbenchPresentation.revealWorkbenchCanvas();
    updateRuntimeStatus();
    app.render();
  }

  return { captureWorkbenchState, restoreWorkbenchState };
}
