// 封装预览：独立画布命中、缩放、管脚布局与测试。
import { canEditDraftStructure, checkDraftPortPlacement, draftDisplayName, draftTestValues } from "./encapsulation-model.js";
import { drawDefinitionPreview, previewPortSlots, previewZoomBounds } from './view.js';

const PREVIEW_PORT_REVEAL_DELAY_MS = 500;

// context 显式注入所需的应用对象、元素、服务与跨模块回调。
export function createPreview(context) {
  let previewPortDrag = null;
  let testPress = null;
  let previewHoverPortId = null;
  let active = { draft: null, readOnly: undefined, mode: null };
  let revealTimer = null;

  function getMode() {
    return active.draft === context.app?.draft ? active.mode : null;
  }

  function updateMode(draft, mode) {
    active = { draft, readOnly: draft?.readOnly, mode };
    context.updateMode?.(mode, draft);
  }

  function resetInteraction() {
    cancelPortReveal();
    const gesture = previewPortDrag || testPress;
    previewPortDrag = null;
    testPress = null;
    previewHoverPortId = null;
    if (gesture) releasePreviewCapture(gesture);
  }

  function cancelPortReveal() {
    if (revealTimer === null) return;
    clearTimeout(revealTimer);
    revealTimer = null;
  }

  function setMode(tabMode) {
    const draft = context.app.draft;
    if (!draft) return;
    resetInteraction();
    context.cancelBoardPortDrag?.();
    updateMode(draft, tabMode || null);
    context.app.setPortDrag(null);
  }

  function toggleMode(tabMode) {
    const draft = context.app.draft;
    if (!draft) return;
    const nextMode = getMode() === tabMode ? null : tabMode;
    resetInteraction();
    context.cancelBoardPortDrag?.();
    updateMode(draft, nextMode);
    context.app.setPortDrag(null);
  }

  function draftPreviewDefinition(draft) {
    return {
      id: '__draft_preview__',
      name: draftDisplayName(draft),
      icon: draft.icon || null,
      iconBadge: draft.icon ? (draft.iconBadge || null) : null,
      size: { rows: draft.rows, cols: draft.cols },
      ports: draft.ports
    };
  }

  function hitPreviewPortSlot(draft, clientX, clientY) {
    if (!canEditDraftStructure(draft) || !context.encapPreview || getMode() !== 'layout') {
      return null;
    }
    const rect = context.encapPreview.getBoundingClientRect();
    if (clientX < rect.left - 8 || clientX > rect.right + 8 ||
        clientY < rect.top - 8 || clientY > rect.bottom + 8 ||
        rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const slots = previewPortSlots(rect.width, rect.height, draftPreviewDefinition(draft), draft.previewZoom);
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    let best = null;
    for (const slot of slots) {
      const dx = localX - slot.point.x;
      const dy = localY - slot.point.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 16) continue;
      if (!best || distance < best.distance) {
        best = {
          side: slot.side,
          slot: slot.slot,
          portId: slot.portId,
          distance,
          point: slot.point
        };
      }
    }
    return best;
  }

  function previewPortTarget(draft, clientX, clientY, portId) {
    const target = hitPreviewPortSlot(draft, clientX, clientY);
    if (!target) return null;
    const valid = checkDraftPortPlacement(draft, portId, target.side, target.slot) === 'ok';
    return { ...target, valid };
  }

  function previewPinAt(clientX, clientY) {
    const slots = context.app.previewPortSlots();
    let best = null;
    for (const slot of slots) {
      if (!slot.portId) continue;
      const distance = Math.hypot(clientX - slot.clientX, clientY - slot.clientY);
      if (distance > 10) continue;
      if (!best || distance < best.distance) {
        best = Object.assign({}, slot, { distance });
      }
    }
    return best;
  }

  function releasePreviewCapture(event) {
    try {
      if (context.encapPreview.hasPointerCapture && context.encapPreview.hasPointerCapture(event.pointerId)) {
        context.encapPreview.releasePointerCapture(event.pointerId);
      }
    } catch (error) {
      // 忽略。
    }
  }

  function handlePreviewPointerDown(event) {
    const draft = context.app.draft;
    if (event.button !== 0 || !draft || previewPortDrag || testPress) {
      return;
    }
    cancelPortReveal();
    const currentMode = getMode();
    if (currentMode === 'test') {
      const pin = previewPinAt(event.clientX, event.clientY);
      const port = pin && draft.ports.find(item => item.id === pin.portId);
      if (draft.inspection || port?.direction !== 'in' ||
          Object.hasOwn(draftTestValues(draft).pausedInputs, port.id)) return;
      testPress = {
        portId: port.id,
        start: { x: event.clientX, y: event.clientY },
        pointerId: event.pointerId
      };
      capturePreviewPointer(event);
      event.preventDefault();
      return;
    }
    if (currentMode !== 'layout') return;
    if (canEditDraftStructure(draft) && context.app.getMode() === 'erase-port') {
      const erasePin = previewPinAt(event.clientX, event.clientY);
      if (erasePin) {
        context.app.removePort(erasePin.portId);
        context.app.render();
      }
      return;
    }
    const pin = previewPinAt(event.clientX, event.clientY);
    if (!pin) {
      if (context.app.selection.kind === 'port') {
        context.app.setSelection({ kind: null, id: null });
        context.app.render();
      }
      return;
    }
    event.preventDefault();
    context.app.setSelection({ kind: 'port', id: pin.portId });
    context.app.render();
    previewPortDrag = {
      portId: pin.portId,
      start: { x: event.clientX, y: event.clientY },
      moved: false,
      pointerId: event.pointerId
    };
    capturePreviewPointer(event);
  }

  function capturePreviewPointer(event) {
    try {
      context.encapPreview.setPointerCapture(event.pointerId);
    } catch (error) {
      // 忽略。
    }
  }

  function movedFromStart(event, gesture) {
    return Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) >= 4;
  }

  function handlePreviewPointerMove(event) {
    if (testPress) {
      if (event.pointerId !== testPress.pointerId) return;
      if (movedFromStart(event, testPress)) testPress.moved = true;
    }
    if (!previewPortDrag) {
      updatePreviewHover(event.clientX, event.clientY);
      return;
    }
    if (event.pointerId !== previewPortDrag.pointerId) return;
    if (movedFromStart(event, previewPortDrag)) {
      previewPortDrag.moved = true;
    }
    if (!previewPortDrag.moved || !canEditDraftStructure(context.app.draft)) {
      return;
    }
    const target = context.app.previewPortTarget(event.clientX, event.clientY, previewPortDrag.portId);
    context.app.setPortDrag(previewPortDrag.portId, target);
    event.preventDefault();
  }

  function updatePreviewHover(clientX, clientY) {
    if (!context.app.draft) {
      return;
    }
    const pin = previewPinAt(clientX, clientY);
    const portId = pin ? pin.portId : null;
    if (portId === previewHoverPortId) {
      return;
    }
    previewHoverPortId = portId;
    renderDraftPreview();
  }

  function handlePreviewPointerLeave() {
    if (previewHoverPortId === null) {
      return;
    }
    previewHoverPortId = null;
    renderDraftPreview();
  }

  function handlePreviewPointerUp(event) {
    if (testPress && testPress.pointerId === event.pointerId) {
      const press = testPress;
      testPress = null;
      releasePreviewCapture(event);
      if (getMode() !== 'test' || press.moved || movedFromStart(event, press)) return;
      const pin = previewPinAt(event.clientX, event.clientY);
      if (pin?.portId !== press.portId) return;
      context.toggleDraftInput(pin.portId);
      return;
    }
    if (!previewPortDrag || previewPortDrag.pointerId !== event.pointerId) {
      return;
    }
    const drag = previewPortDrag;
    previewPortDrag = null;
    if (drag.moved && canEditDraftStructure(context.app.draft)) {
      context.app.dropPortAt(event.clientX, event.clientY, drag.portId);
    } else {
      context.app.setPortDrag(null);
      const pin = previewPinAt(event.clientX, event.clientY);
      if (!drag.moved && !movedFromStart(event, drag) && pin?.portId === drag.portId) {
        // 等待双击改名，避免第一次点击的滚动移动第二次点击的目标。
        revealTimer = setTimeout(() => {
          revealTimer = null;
          context.revealDraftPort?.(drag.portId);
        }, PREVIEW_PORT_REVEAL_DELAY_MS);
      }
    }
    releasePreviewCapture(event);
    context.app.render();
  }

  function handlePreviewPointerCancel(event) {
    if (testPress && testPress.pointerId === event.pointerId) {
      testPress = null;
      releasePreviewCapture(event);
      return;
    }
    if (!previewPortDrag || previewPortDrag.pointerId !== event.pointerId) {
      return;
    }
    previewPortDrag = null;
    context.app.setPortDrag(null);
    releasePreviewCapture(event);
    context.app.render();
  }

  function handlePreviewWheel(event) {
    if (!context.app.draft) {
      return;
    }
    event.preventDefault();
    const draft = context.app.draft;
    const factor = Math.exp(-event.deltaY * 0.0015);
    const current = Number.isFinite(draft.previewZoom) ? draft.previewZoom : 1;
    draft.previewZoom = Math.max(0.1, current * factor);
    renderDraftPreview();
  }

  function handlePreviewDoubleClick(event) {
    const draft = context.app.draft;
    if (event.button !== 0 || !canEditDraftStructure(draft) || getMode() !== 'layout' || context.app.getMode() === 'erase-port') {
      return;
    }
    cancelPortReveal();
    const label = context.app.previewPortLabelAt ? context.app.previewPortLabelAt(event.clientX, event.clientY) : null;
    const pin = label ? null : previewPinAt(event.clientX, event.clientY);
    const portId = label ? label.portId : (pin ? pin.portId : null);
    if (!portId) {
      return;
    }
    event.preventDefault();
    void context.app.editPortLabel(portId);
  }

  function renderDraftPreview() {
    if (!context.encapPreview) {
      return;
    }
    const draft = context.app.draft;
    if (draft !== active.draft || draft?.readOnly !== active.readOnly) {
      resetInteraction();
      const mode = draft === active.draft ? active.mode : 'general';
      updateMode(draft, draft ? mode : null);
    }
    const rect = context.encapPreview.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (draft) {
      const bounds = previewZoomBounds(width, height, draftPreviewDefinition(draft));
      const current = Number.isFinite(draft.previewZoom) ? draft.previewZoom : 1;
      draft.previewZoom = Math.max(bounds.min, Math.min(bounds.max, current));
    }
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (context.encapPreview.width !== pixelWidth || context.encapPreview.height !== pixelHeight) {
      context.encapPreview.width = pixelWidth;
      context.encapPreview.height = pixelHeight;
    }
    const ctx = context.encapPreview.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!draft) {
      ctx.clearRect(0, 0, width, height);
      return;
    }
    const layout = active.mode === 'layout';
    const testing = active.mode === 'test';
    const values = testing ? draftTestValues(draft) : null;
    const pinValues = values ? { ...values.inputs, ...values.outputs } : null;
    if (values) {
      for (const id of Object.keys(values.pausedInputs)) pinValues[id] = null;
    }
    drawDefinitionPreview(
      ctx,
      width,
      height,
      draftPreviewDefinition(draft),
      layout && context.app.selection.kind === 'port' ? context.app.selection.id : null,
      layout ? context.app.overlay.portDrag : null,
      layout && canEditDraftStructure(draft),
      draft.previewZoom,
      previewHoverPortId,
      pinValues
    );
  }

  return { draftPreviewDefinition, getMode, handlePreviewDoubleClick, handlePreviewPointerCancel, handlePreviewPointerDown, handlePreviewPointerLeave, handlePreviewPointerMove, handlePreviewPointerUp, handlePreviewWheel, hitPreviewPortSlot, previewPortTarget, renderDraftPreview, resetInteraction, setMode, toggleMode };
}
