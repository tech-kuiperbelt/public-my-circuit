import { extractNetColors, normalizeNetColors } from '../core/net-colors.js';
// 封装生命周期：打开、编辑、保存、关闭与工作区恢复。
import { initializeDraftOperationPanel, cloneValue, canEditDraftMetadata, draftPathHasDefinition, normalizeDraftPorts, validateDraftPorts, resolveDraftSaveErrorTarget, captureDraftBaseline, captureEditorWorkspace, restoreEditorWorkspace, draftHasChanges, createDraftDefinitionCandidate, suggestCopiedDefinitionName } from "./encapsulation-model.js";
import { normalizeIconBadge } from "./component-icons.js";
import { createState } from '../core/state.js';
import { evaluateDynamic } from '../core/dynamic.js';
import { createEditHistory } from './edit-history.js';

import { definitionEditEligibility } from './library.js';
import { resolveInstanceInspection } from './instance-inspection.js';
import { t } from './i18n.js';

// context 显式注入所需的应用对象、元素、服务与跨模块回调。
export function createController(context) {
  let encapCloseDialogSaving = false;

  async function openEncapsulationEditor(definitionId, options) {
    const instanceId = options && options.instanceId;
    const parentDraft = context.app.draft;
    if (parentDraft && (!definitionId || (options && options.edit))) {
      context.toast.show(t('请先关闭当前封装详情或编辑'));
      return;
    }
    if (!context.session) {
      context.toast.show(t('Session 尚未就绪'));
      return;
    }
    if (parentDraft && definitionId && draftPathHasDefinition(parentDraft, definitionId)) {
      context.toast.show(t('该定义已在当前封装路径中，不能重复打开'));
      return;
    }
    if (instanceId && (!definitionId || (options && options.edit))) {
      context.toast.show(t('振荡现场只能只读查看'));
      return;
    }
    const wantsEdit = !definitionId || Boolean(options && options.edit);
    if (wantsEdit) {
      const flushed = await context.session.flush();
      if (!flushed.ok) {
        const reason = flushed.saveError ? t(flushed.saveError) : (flushed.reason ? t(flushed.reason) : t('未知错误'));
        context.toast.show(t('主图纸尚未保存：{reason}', { reason }));
        return;
      }
    }
    const library = context.session.getLibrary();
    let inspection = null;
    let resolved = null;
    if (instanceId) {
      const instance = context.app.state.components[instanceId];
      if (!instance || instance.type !== 'CUSTOM' || instance.definitionId !== definitionId) {
        context.toast.show(t('封装实例与定义不匹配，无法打开现场'));
        return;
      }
      resolved = resolveInstanceInspection(context.app.state, context.app.evaluation, instanceId, library);
      if (!resolved.ok) {
        context.toast.show(resolved.reason);
        return;
      }
      inspection = {
        instanceId,
        path: (parentDraft && parentDraft.inspection ? parentDraft.inspection.path : []).concat(instanceId),
        kind: resolved.kind
      };
    }
    let state;
    let evaluation;
    let ports = [];
    let rows = 1;
    let cols = 1;
    let name = t('新元件');
    let icon = null;
    let iconBadge = null;
    let inputs = {};
    let operationPanel;
    let editingId = null;
    let readOnly = false;
    let canEditDefinition = true;
    let metadataOnly = false;
    let editBlockedReason = null;
    if (definitionId) {
      const definition = library.definitions[definitionId];
      if (!definition || !definition.circuit || !definition.initialEvaluation) {
        context.toast.show(t('定义数据不完整，无法打开'));
        return;
      }
      readOnly = !wantsEdit;
      const eligibility = definitionEditEligibility(
        library,
        context.app.state,
        definitionId,
        context.session.canEdit()
      );
      canEditDefinition = eligibility.allowed;
      metadataOnly = eligibility.metadataOnly;
      editBlockedReason = eligibility.reason;
      if (parentDraft && canEditDefinition && !metadataOnly) {
        canEditDefinition = false;
        editBlockedReason = '请返回主图纸后再编辑该定义';
      }
      if (!readOnly && !canEditDefinition) {
        context.toast.show(editBlockedReason ? t(editBlockedReason) : t('当前不能编辑该定义'));
        return;
      }
      editingId = definitionId;
      state = normalizeNetColors(cloneValue(definition.circuit), library.definitions);
      evaluation = cloneValue(inspection ? resolved.evaluation : definition.initialEvaluation);
      operationPanel = definition.operationPanel ? cloneValue(definition.operationPanel) : undefined;
      ports = cloneValue(definition.ports || []);
      rows = definition.size && definition.size.rows ? definition.size.rows : 1;
      cols = definition.size && definition.size.cols ? definition.size.cols : 1;
      name = definition.name || '';
      icon = definition.icon || null;
      iconBadge = definition.icon ? (definition.iconBadge || null) : null;
      for (const port of ports) {
        if (port.direction === 'in') inputs[port.id] = 0;
      }
      if (inspection) {
        inputs = cloneValue(resolved.inputs);
        canEditDefinition = false;
        editBlockedReason = '振荡现场已冻结，不能编辑定义或切换输入';
      }
    } else {
      state = createState();
      evaluation = evaluateDynamic(state, undefined, undefined, { definitions: library });
    }
    if (context.input && context.input.cancel) {
      context.input.cancel();
    }
    context.resetPreviewInteraction();
    context.hidePinTooltip();
    const draftLibrary = { definitions: Object.assign({}, library.definitions) };
    if (editingId) delete draftLibrary.definitions[editingId];
    context.app.releaseOperationButtons?.();
    const draft = {
      history: createEditHistory(10),
      definitionId: editingId,
      description: library.definitions[editingId]?.description || '',
      name,
      icon,
      iconBadge,
      rows,
      cols,
      ports,
      operationPanel,
      inputs,
      state,
      evaluation,
      library: draftLibrary,
      readOnly,
      canEditDefinition,
      metadataOnly,
      editBlockedReason,
      inspection,
      nextPortNumber: 1,
      previewZoom: 1,
      parent: parentDraft || null,
      previous: captureEditorWorkspace(context.app)
    };
    for (const port of draft.ports) {
      const match = /^p(\d+)$/.exec(port.id);
      if (match) draft.nextPortNumber = Math.max(draft.nextPortNumber, Number(match[1]) + 1);
    }
    normalizeDraftPorts(draft);
    draft.baseline = captureDraftBaseline(draft);
    if (!draft.readOnly) initializeDraftOperationPanel(draft, library);
    if (!parentDraft) {
      context.captureWorkbenchSnapshot();
    }
    context.captureDraftView?.();
    context.app.draft = draft;
    context.app.state = draft.state;
    context.app.evaluation = draft.evaluation;
    context.app.selection = { kind: null, id: null };
    context.app.mode = 'select';
    context.app.placeType = null;
    context.app.placeDefinitionId = null;
    context.app.tool = null;
    for (const key of Object.keys(context.app.overlay)) context.app.overlay[key] = null;
    context.refreshComponentSurfaces();
    context.componentBar.setActive(null);
    context.toolBar.setActive(null);
    if (!context.initializeDraftView) context.syncDraftPanel();
    context.app.view = context.initializeDraftView
      ? context.initializeDraftView(parentDraft)
      : context.draftInitialView(draft);
    context.updateCursor();
    context.updatePlacementHint();
    context.updateRuntimeStatus();
    context.app.render();
    if (parentDraft) {
      context.clearWorkbenchPreview();
      context.revealWorkbenchCanvas();
    } else {
      context.startWorkbenchPreview();
    }
    // Ctrl/Cmd+点击「封装电路」时，主图纸选择已提前拍成复制快照；
    // 工作台初始化完成后在内部图纸继续复制放置流程。
    if (!definitionId && options && options.copySnapshot &&
        context.input && context.input.startCopySnapshot) {
      context.input.startCopySnapshot(options.copySnapshot);
    }
    context.onWorkbenchStateChange?.();
  }

  async function switchEncapsulationToEdit() {
    const draft = context.app.draft;
    if (draft && draft.inspection) {
      context.toast.show(t('振荡现场已冻结，不能进入编辑模式'));
      return;
    }
    if (!draft || !draft.readOnly || !draft.definitionId || !context.session) {
      return;
    }
    if (!context.session.canEdit()) {
      draft.canEditDefinition = false;
      draft.editBlockedReason = '当前页面没有编辑权';
      context.toast.show(t(draft.editBlockedReason));
      context.syncDraftPanel();
      return;
    }
    const flushed = await context.session.flush();
    if (!flushed.ok) {
      const reason = flushed.saveError ? t(flushed.saveError) : (flushed.reason ? t(flushed.reason) : t('未知错误'));
      context.toast.show(t('主图纸尚未保存：{reason}', { reason }));
      return;
    }
    const library = context.session.getLibrary();
    const definition = library.definitions[draft.definitionId];
    if (!definition || !definition.circuit || !definition.initialEvaluation) {
      draft.canEditDefinition = false;
      draft.editBlockedReason = '定义数据不完整';
      context.toast.show(t('定义数据不完整，无法编辑'));
      context.syncDraftPanel();
      return;
    }
    const eligibility = definitionEditEligibility(
      library,
      draft.previous.state,
      draft.definitionId,
      context.session.canEdit()
    );
    draft.canEditDefinition = eligibility.allowed;
    draft.metadataOnly = eligibility.metadataOnly;
    draft.editBlockedReason = eligibility.reason;
    if (!eligibility.allowed) {
      context.toast.show(eligibility.reason ? t(eligibility.reason) : t('当前不能编辑该定义'));
      context.syncDraftPanel();
      return;
    }
    if (draft.parent && !eligibility.metadataOnly) {
      context.toast.show(t('请返回主图纸后再编辑该定义'));
      context.syncDraftPanel();
      return;
    }
    draft.readOnly = false;
    draft.history = createEditHistory(10);
    draft.editBlockedReason = null;
    draft.state = normalizeNetColors(cloneValue(definition.circuit), library.definitions);
    draft.evaluation = cloneValue(definition.initialEvaluation);
    draft.ports = cloneValue(definition.ports || []);
    draft.rows = definition.size && definition.size.rows ? definition.size.rows : 1;
    draft.cols = definition.size && definition.size.cols ? definition.size.cols : 1;
    draft.name = definition.name || '';
    draft.description = definition.description || '';
    draft.icon = definition.icon || null;
    draft.iconBadge = definition.icon ? (definition.iconBadge || null) : null;
    draft.operationPanel = definition.operationPanel ? cloneValue(definition.operationPanel) : undefined;
    draft.inputs = {};
    for (const port of draft.ports) {
      if (port.direction === 'in') draft.inputs[port.id] = 0;
    }
    draft.library = { definitions: Object.assign({}, library.definitions) };
    delete draft.library.definitions[draft.definitionId];
    normalizeDraftPorts(draft);
    draft.baseline = captureDraftBaseline(draft);
    initializeDraftOperationPanel(draft, library);
    context.app.state = draft.state;
    context.app.evaluation = draft.evaluation;
    context.refreshComponentSurfaces();
    context.componentBar.setActive(null);
    context.syncDraftPanel();
    context.clearWorkbenchPreview();
    context.revealWorkbenchCanvas();
    context.updateRuntimeStatus();
    context.app.render();
    context.onWorkbenchStateChange?.();
    context.toast.show(t('已进入编辑模式'));
  }

  async function copyEncapsulationToNewDraft() {
    const draft = context.app.draft;
    if (!draft || !context.session) {
      return;
    }
    if (draft.inspection) {
      context.toast.show(t('振荡现场已冻结，不能另存为新元件'));
      return;
    }
    if (draft.parent) {
      context.toast.show(t('请返回主图纸后再另存为新元件'));
      return;
    }
    if (!context.session.canEdit()) {
      context.toast.show(t('当前页面没有编辑权'));
      context.syncDraftPanel();
      return;
    }
    const flushed = await context.session.flush();
    if (!flushed.ok) {
      const reason = flushed.saveError ? t(flushed.saveError) : (flushed.reason ? t(flushed.reason) : t('未知错误'));
      context.toast.show(t('主图纸尚未保存：{reason}', { reason }));
      return;
    }
    const library = context.session.getLibrary();
    let sourceName;
    let state;
    let evaluation;
    let ports;
    let rows;
    let cols;
    let icon;
    let iconBadge;
    let operationPanel;
    let inputs = {};
    if (draft.readOnly && draft.definitionId) {
      const definition = library.definitions[draft.definitionId];
      if (!definition || !definition.circuit || !definition.initialEvaluation) {
        context.toast.show(t('定义数据不完整，无法复制'));
        return;
      }
      sourceName = definition.name || t('新元件');
      state = normalizeNetColors(cloneValue(definition.circuit), library.definitions);
      evaluation = cloneValue(definition.initialEvaluation);
      ports = cloneValue(definition.ports || []);
      rows = definition.size && definition.size.rows ? definition.size.rows : 1;
      cols = definition.size && definition.size.cols ? definition.size.cols : 1;
      icon = definition.icon || null;
      iconBadge = definition.icon ? (definition.iconBadge || null) : null;
      operationPanel = definition.operationPanel ? cloneValue(definition.operationPanel) : undefined;
      for (const port of ports) {
        if (port.direction === 'in') inputs[port.id] = 0;
      }
    } else {
      sourceName = (context.encapName && context.encapName.value.trim()) || draft.name || t('新元件');
      state = normalizeNetColors(cloneValue(draft.state), library.definitions);
      evaluation = cloneValue(draft.evaluation);
      ports = cloneValue(draft.ports || []);
      rows = draft.rows || 1;
      cols = draft.cols || 1;
      icon = draft.icon || null;
      iconBadge = icon
        ? (context.encapIconBadge ? normalizeIconBadge(context.encapIconBadge.value) : (draft.iconBadge || null))
        : null;
      operationPanel = draft.operationPanel ? cloneValue(draft.operationPanel) : undefined;
      inputs = cloneValue(draft.inputs || {});
      for (const port of ports) {
        if (port.direction === 'in' && !Object.prototype.hasOwnProperty.call(inputs, port.id)) {
          inputs[port.id] = 0;
        }
      }
    }
    const name = suggestCopiedDefinitionName(sourceName, library);
    if (context.iconPicker) context.iconPicker.close();
    context.clearSaveErrorHighlight?.();
    if (context.input && context.input.cancel) {
      context.input.cancel();
    }
    context.resetPreviewInteraction();
    context.hidePinTooltip();
    context.app.releaseOperationButtons?.();
    const draftLibrary = { definitions: Object.assign({}, library.definitions) };
    const nextDraft = {
      history: createEditHistory(10),
      definitionId: null,
      description: draft.description || '',
      name,
      icon,
      iconBadge,
      rows,
      cols,
      ports,
      operationPanel,
      inputs,
      state,
      evaluation,
      library: draftLibrary,
      readOnly: false,
      canEditDefinition: true,
      metadataOnly: false,
      editBlockedReason: null,
      inspection: null,
      nextPortNumber: 1,
      previewZoom: draft.previewZoom || 1,
      parent: null,
      previous: draft.previous
    };
    for (const port of nextDraft.ports) {
      const match = /^p(\d+)$/.exec(port.id);
      if (match) nextDraft.nextPortNumber = Math.max(nextDraft.nextPortNumber, Number(match[1]) + 1);
    }
    normalizeDraftPorts(nextDraft);
    nextDraft.baseline = captureDraftBaseline(nextDraft);
    initializeDraftOperationPanel(nextDraft, library);
    context.app.draft = nextDraft;
    context.app.state = nextDraft.state;
    context.app.evaluation = nextDraft.evaluation;
    context.app.selection = { kind: null, id: null };
    context.app.mode = 'select';
    context.app.placeType = null;
    context.app.placeDefinitionId = null;
    context.app.tool = null;
    for (const key of Object.keys(context.app.overlay || {})) context.app.overlay[key] = null;
    if (context.encapName) context.encapName.value = nextDraft.name;
    context.refreshComponentSurfaces();
    context.componentBar.setActive(null);
    context.toolBar.setActive(null);
    if (!context.initializeDraftView) context.syncDraftPanel();
    context.app.view = context.initializeDraftView
      ? context.initializeDraftView(null)
      : context.draftInitialView(nextDraft);
    context.clearWorkbenchPreview();
    context.revealWorkbenchCanvas();
    context.updateCursor();
    context.updatePlacementHint();
    context.updateRuntimeStatus();
    context.app.render();
    context.onWorkbenchStateChange?.();
    context.toast.show(t('已切换为新元件「{name}」，点击“保存”后写入元件库', { name }));
  }

  function resetEncapCloseDialogButtons() {
    if (context.encapCloseSave) {
      context.encapCloseSave.textContent = t('保存并关闭');
    }
    [context.encapCloseCancel, context.encapCloseDiscard, context.encapCloseSave].forEach(function (button) {
      if (button) button.disabled = false;
    });
  }

  function hideEncapCloseDialog(options) {
    if (!context.encapCloseDialog) {
      return;
    }
    context.encapCloseDialog.hidden = true;
    resetEncapCloseDialogButtons();
    if (options && options.restoreFocus && context.encapClose) {
      context.encapClose.focus();
    }
  }

  function showEncapCloseDialog() {
    if (!context.encapCloseDialog) {
      return;
    }
    resetEncapCloseDialogButtons();
    context.encapCloseDialog.hidden = false;
    if (context.encapCloseCancel) {
      context.encapCloseCancel.focus();
    }
  }

  function cancelEncapCloseDialog() {
    if (encapCloseDialogSaving) {
      return;
    }
    hideEncapCloseDialog({ restoreFocus: true });
  }

  function discardEncapCloseDialog() {
    if (encapCloseDialogSaving) {
      return;
    }
    hideEncapCloseDialog();
    closeEncapsulationEditor();
  }

  async function saveEncapCloseDialog() {
    if (encapCloseDialogSaving) {
      return;
    }
    encapCloseDialogSaving = true;
    if (context.encapCloseCancel) context.encapCloseCancel.disabled = true;
    if (context.encapCloseDiscard) context.encapCloseDiscard.disabled = true;
    if (context.encapCloseSave) {
      context.encapCloseSave.disabled = true;
      context.encapCloseSave.textContent = t('保存中…');
    }
    try {
      await saveEncapsulationEditor({ close: true });
    } finally {
      encapCloseDialogSaving = false;
      if (context.encapCloseDialog && !context.encapCloseDialog.hidden) {
        hideEncapCloseDialog({ restoreFocus: true });
      } else {
        resetEncapCloseDialogButtons();
      }
    }
  }

  function requestCloseEncapsulationEditor() {
    const draft = context.app.draft;
    if (!draft) {
      return;
    }
    if (draftHasChanges(draft, context.encapName ? context.encapName.value.trim() : draft.name)) {
      showEncapCloseDialog();
      return;
    }
    closeEncapsulationEditor();
  }

  function restoreParentDraft(draft) {
    const parent = draft.parent;
    const previous = draft.previous;
    context.app.releaseOperationButtons?.();
    context.app.draft = parent;
    restoreEditorWorkspace(context.app, previous);
    context.restoreDraftView?.();
    context.refreshComponentSurfaces();
    context.componentBar.setActive(
      context.app.mode === 'place' ? context.app.placeType : null,
      context.app.placeDefinitionId
    );
    context.toolBar.setActive(context.app.mode === 'select' ? null : context.app.tool);
    context.syncDraftPanel();
    context.updateCursor();
    context.updatePlacementHint();
    context.updateRuntimeStatus();
    context.app.render();
    context.onWorkbenchStateChange?.();
  }

  function closeEncapsulationEditor() {
    const draft = context.app.draft;
    if (!draft) return;
    if (context.iconPicker) context.iconPicker.close();
    hideEncapCloseDialog();
    context.resetPreviewInteraction();
    if (context.input && context.input.cancel) context.input.cancel();
    context.hidePinTooltip();
    if (draft.parent) {
      restoreParentDraft(draft);
      return;
    }
    context.clearWorkbenchPreview();
    context.app.releaseOperationButtons?.();
    context.app.draft = null;
    restoreEditorWorkspace(context.app, draft.previous);
    context.refreshComponentSurfaces();
    context.componentBar.setActive(
      context.app.mode === 'place' ? context.app.placeType : null,
      context.app.placeDefinitionId
    );
    context.toolBar.setActive(context.app.mode === 'select' ? null : context.app.tool);
    context.syncDraftPanel();
    context.updateCursor();
    context.updatePlacementHint();
    context.updateRuntimeStatus();
    context.app.render();
    context.onWorkbenchStateChange?.();
  }

  function generateDefinitionId() {
    const base = 'u' + Date.now().toString(36);
    let id = base;
    let suffix = 0;
    while (context.app.library.definitions[id]) {
      suffix += 1;
      id = base + '-' + suffix;
    }
    return id;
  }

  function syncAncestorDefinitions(draft, definition) {
    if (!definition || !definition.id) return;
    for (let ancestor = draft.parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor.library && ancestor.library.definitions &&
          ancestor.library.definitions[definition.id]) {
        ancestor.library.definitions[definition.id] = definition;
      }
    }
  }

  // 保存成功后留在工作台继续编辑：更新定义身份、依赖库与已保存基线，
  // 这样再次保存走更新分支，关闭时也不会误判为未保存修改。
  function applySavedDraft(draft, definition) {
    if (definition && definition.id) draft.definitionId = definition.id;
    draft.operationPanel = definition?.operationPanel ? cloneValue(definition.operationPanel) : undefined;
    syncAncestorDefinitions(draft, definition);
    const library = context.session.getLibrary();
    draft.library = { definitions: Object.assign({}, library.definitions) };
    if (draft.definitionId) delete draft.library.definitions[draft.definitionId];
    draft.baseline = captureDraftBaseline(draft);
    draft.editBlockedReason = null;
  }

  function finishSave(draft, definition, closeAfter) {
    applySavedDraft(draft, definition);
    if (closeAfter) {
      closeEncapsulationEditor();
      return;
    }
    context.refreshComponentSurfaces();
    context.syncDraftPanel();
    context.updateRuntimeStatus();
    context.app.render();
    context.onWorkbenchStateChange?.();
  }

  async function saveEncapsulationEditor(options) {
    const closeAfter = Boolean(options && options.close);
    const draft = context.app.draft;
    if (!draft) return;
    if (draft.inspection) {
      context.toast.show(t('振荡现场已冻结，不能保存'));
      return;
    }
    if (!canEditDraftMetadata(draft)) {
      context.toast.show(t('只读详情不能保存；请先点击“编辑”'));
      return;
    }
    const name = (context.encapName.value || '').trim();
    if (!name) {
      context.toast.show(t('请填写定义名称'));
      return;
    }
    draft.name = name;
    if (context.encapIconBadge) {
      draft.iconBadge = draft.icon ? normalizeIconBadge(context.encapIconBadge.value) : null;
      context.encapIconBadge.value = draft.iconBadge || '';
    }
    if (draft.metadataOnly) {
      if (!draft.definitionId) {
        context.toast.show(t('受限编辑缺少定义 ID'));
        return;
      }
      context.encapSave.disabled = true;
      const previousText = context.encapSave.textContent;
      context.encapSave.textContent = t('保存中…');
      try {
        const result = await context.session.updateDefinitionMetadata(draft.definitionId, {
          name,
          description: draft.description || '',
          operationPanel: draft.operationPanel || null,
          icon: draft.icon || null,
          iconBadge: draft.icon ? (draft.iconBadge || null) : null,
          netColors: extractNetColors(draft.state)
        });
        if (!result.ok) {
          context.toast.show(context.formatLibraryError(result));
          return;
        }
        context.toast.show(t('定义展示信息已更新'));
        if (context.onDefinitionSaved) {
          context.onDefinitionSaved(result.definition, false);
        }
        finishSave(draft, result.definition, closeAfter);
      } finally {
        context.encapSave.disabled = false;
        context.encapSave.textContent = previousText;
      }
      return;
    }
    const hasClock = Object.values(draft.state.components || {}).some(function (component) {
      return component && component.type === 'CLOCK';
    });
    context.clearSaveErrorHighlight?.();
    if (hasClock) {
      context.toast.show(t('封装电路暂不支持 CLOCK；请先从内部电路移除'));
      return;
    }
    const layout = validateDraftPorts(draft);
    if (!layout.ok) {
      context.toast.show(layout.reason);
      if (layout.portId) {
        context.focusDraftSaveError?.({ portId: layout.portId, wireIds: [], pinPoints: [] });
      }
      return;
    }
    const zeroInputs = draft.ports.filter(function (port) {
      return port.direction === 'in';
    }).map(function (port) {
      return { portId: port.id, binding: port.binding, value: 0 };
    });
    const initial = evaluateDynamic(draft.state, draft.evaluation, undefined, {
      definitions: draft.library,
      includeBarePins: true,
      externalInputs: zeroInputs
    });
    if (!initial.ok) {
      context.toast.show(t('初态求值失败：{reason}', { reason: initial.reason ? t(initial.reason) : t('未知错误') }));
      return;
    }
    if (initial.status !== 'stable' || (initial.pending && initial.pending.length > 0)) {
      context.toast.show(t('当前电路仍在持续变化（存在振荡），请先消除振荡后再保存'));
      return;
    }
    const isNew = !draft.definitionId;
    const candidate = createDraftDefinitionCandidate(
      draft, draft.definitionId || generateDefinitionId(), name, initial
    );
    context.encapSave.disabled = true;
    const previousText = context.encapSave.textContent;
    context.encapSave.textContent = t('校验中…');
    try {
      const result = draft.definitionId
        ? await context.session.updateDefinition(candidate)
        : await context.session.createDefinition(candidate);
      if (!result.ok) {
        context.toast.show(context.formatLibraryError(result, draft));
        const target = resolveDraftSaveErrorTarget(draft, result);
        if (target) {
          context.focusDraftSaveError?.(target);
        }
        return;
      }
      context.toast.show(draft.definitionId ? t('定义已更新') : t('定义已保存'));
      if (context.onDefinitionSaved) {
        context.onDefinitionSaved(result.definition || candidate, isNew);
      }
      finishSave(draft, result.definition || candidate, closeAfter);
    } finally {
      context.encapSave.disabled = false;
      context.encapSave.textContent = previousText;
    }
  }

  async function deleteDefinition(definitionId) {
    if (context.app.draft) {
      context.toast.show(context.app.draft.readOnly ? t('请先关闭封装详情') : t('请先保存或取消封装编辑'));
      return;
    }
    const session = context.session;
    if (!session) return;
    const name = session.getLibrary().definitions[definitionId]?.name || definitionId;
    const confirmed = await context.dialog.confirm({
      title: t('删除定义'),
      message: t('确定删除自定义元件「{name}」？', { name }),
      confirmLabel: t('删除'),
      danger: true
    });
    if (!confirmed || context.app.draft) return;

    const result = await session.deleteDefinition(definitionId);
    if (result.ok) {
      context.toast.show(t('定义已删除'));
    } else {
      context.toast.show(context.formatLibraryError(result));
    }
  }

  return { cancelEncapCloseDialog, closeEncapsulationEditor, copyEncapsulationToNewDraft, deleteDefinition, discardEncapCloseDialog, openEncapsulationEditor, requestCloseEncapsulationEditor, saveEncapCloseDialog, saveEncapsulationEditor, switchEncapsulationToEdit };
}
