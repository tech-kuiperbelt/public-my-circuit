// 工作台布局与临时视口：不负责草稿生命周期或属性/端口编辑。
import { componentBounds } from '../core/geometry.js';
import { clampScale } from './view.js';
import { t } from './i18n.js';

export function createWorkbenchPresentation(context) {
  const { app, canvas, encapBackdrop, encapWorkbench, encapWorkbenchHeader,
    encapWorkbenchFooter, encapPanel, encapCanvasWindow, encapExpand } = context;
  const document = context.document || globalThis.document;
  const window = context.window || globalThis.window;
  let expanded = false;
  let activeDraft = null;
  let draftViews = new WeakMap();
  let compactWorkbenchView = null;
  function isExpanded() { return Boolean(app.draft && expanded); }

  function captureWorkbenchSnapshot() {
    if (!encapBackdrop) {
      return;
    }
    try {
      encapBackdrop.style.backgroundImage = 'url("' + canvas.toDataURL('image/png') + '")';
    } catch (error) {
      encapBackdrop.style.backgroundImage = 'none';
    }
  }

  const WORKBENCH_PREVIEW_DELAY_MS = 380;
  let workbenchPreviewTimer = null;
  let workbenchPreview = null;

  function clearWorkbenchPreview() {
    if (workbenchPreviewTimer !== null) {
      window.clearTimeout(workbenchPreviewTimer);
      workbenchPreviewTimer = null;
    }
    if (workbenchPreview && workbenchPreview.parentNode) {
      workbenchPreview.parentNode.removeChild(workbenchPreview);
    }
    workbenchPreview = null;
  }

  function revealWorkbenchCanvas() {
    canvas.classList.add('encap-board-revealed');
  }

  function workbenchMetrics() {
    const drawerWidth = encapWorkbench && encapWorkbench.offsetWidth
      ? encapWorkbench.offsetWidth
      : window.innerWidth * 0.66666;
    const contentLeft = Math.max(0, window.innerWidth - drawerWidth) +
      (encapWorkbench ? encapWorkbench.clientLeft : 0);
    const headerHeight = encapWorkbenchHeader && encapWorkbenchHeader.offsetHeight
      ? encapWorkbenchHeader.offsetHeight
      : 58;
    const workbenchTop = encapWorkbench
      ? encapWorkbench.getBoundingClientRect().top + encapWorkbench.clientTop
      : 52;
    return { contentLeft, contentTop: workbenchTop + headerHeight, headerHeight };
  }

  function startWorkbenchPreview() {
    clearWorkbenchPreview();
    canvas.classList.remove('encap-board-revealed');
    if (!encapCanvasWindow || !canvas.width || !canvas.height) {
      revealWorkbenchCanvas();
      return;
    }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      revealWorkbenchCanvas();
      return;
    }
    try {
      const preview = document.createElement('canvas');
      preview.className = 'encap-canvas-preview';
      preview.width = canvas.width;
      preview.height = canvas.height;
      const previewContext = preview.getContext('2d');
      previewContext.drawImage(canvas, 0, 0);
      const metrics = workbenchMetrics();
      preview.style.left = (-metrics.contentLeft) + 'px';
      preview.style.top = (-metrics.contentTop) + 'px';
      preview.style.width = window.innerWidth + 'px';
      preview.style.height = window.innerHeight + 'px';
      encapCanvasWindow.appendChild(preview);
      workbenchPreview = preview;
      workbenchPreviewTimer = window.setTimeout(function () {
        workbenchPreviewTimer = null;
        clearWorkbenchPreview();
        revealWorkbenchCanvas();
      }, WORKBENCH_PREVIEW_DELAY_MS);
    } catch (error) {
      revealWorkbenchCanvas();
    }
  }

  function draftContentBounds(draft) {
    if (!draft) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let found = false;
    function include(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      found = true;
    }
    for (const component of Object.values(draft.state.components || {})) {
      const bounds = componentBounds(component, draft.library);
      if (!bounds) continue;
      include(bounds.x, bounds.y);
      include(bounds.x + bounds.w, bounds.y + bounds.h);
    }
    for (const wire of Object.values(draft.state.wires || {})) {
      for (const point of wire.points || []) {
        include(point.x, point.y);
      }
    }
    for (const frame of Object.values(draft.state.frames || {})) {
      include(frame.x, frame.y);
      include(frame.x + frame.w, frame.y + frame.h);
    }
    if (!found) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function draftInitialView(draft) {
    const metrics = workbenchMetrics();
    const drawerWidth = encapWorkbench && encapWorkbench.offsetWidth
      ? encapWorkbench.offsetWidth
      : window.innerWidth * 0.66666;
    const panelWidth = encapPanel && !encapPanel.hidden ? encapPanel.offsetWidth : 0;
    const footerHeight = encapWorkbenchFooter && !encapWorkbenchFooter.hidden
      ? encapWorkbenchFooter.offsetHeight
      : 0;
    const workbenchHeight = encapWorkbench && encapWorkbench.offsetHeight
      ? encapWorkbench.offsetHeight
      : window.innerHeight - metrics.contentTop - 40;
    const content = {
      x: metrics.contentLeft,
      y: metrics.contentTop,
      w: encapCanvasWindow && encapCanvasWindow.clientWidth
        ? encapCanvasWindow.clientWidth
        : Math.max(1, drawerWidth - panelWidth),
      h: encapCanvasWindow && encapCanvasWindow.clientHeight
        ? encapCanvasWindow.clientHeight
        : Math.max(1, workbenchHeight - metrics.headerHeight - footerHeight)
    };
    const bounds = draftContentBounds(draft);
    if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
      return {
        scale: 2,
        pan: { x: content.x + 120, y: content.y + 120 }
      };
    }
    const padding = Math.min(80, Math.max(24, Math.min(content.w, content.h) * 0.1));
    const availableWidth = Math.max(1, content.w - padding * 2);
    const availableHeight = Math.max(1, content.h - padding * 2);
    const scale = clampScale(Math.min(
      availableWidth / Math.max(1, bounds.w),
      availableHeight / Math.max(1, bounds.h)
    ));
    const worldCenterX = bounds.x + bounds.w / 2;
    const worldCenterY = bounds.y + bounds.h / 2;
    const screenCenterX = content.x + content.w / 2;
    const screenCenterY = content.y + content.h / 2;
    return {
      scale,
      pan: {
        x: screenCenterX - worldCenterX * scale,
        y: screenCenterY - worldCenterY * scale
      }
    };
  }

  function syncExpansion() {
    if (!app.draft || (activeDraft !== app.draft && !app.draft.parent)) {
      expanded = false;
      compactWorkbenchView = null;
      draftViews = new WeakMap();
    }
    activeDraft = app.draft;
    const showingExpanded = isExpanded();
    document.documentElement.classList.toggle('workbench-expanded', showingExpanded);
    encapExpand.title = showingExpanded ? t('恢复工作台图纸') : t('展开工作台图纸');
    encapExpand.setAttribute('aria-label', encapExpand.title);
    encapExpand.setAttribute('aria-pressed', String(showingExpanded));
  }

  function captureDraftView() {
    if (!app.draft) return;
    draftViews.set(app.draft, {
      expanded: isExpanded(), view: app.view,
      compact: compactWorkbenchView,
      rect: encapCanvasWindow.getBoundingClientRect()
    });
  }

  function initializeDraftView(parent) {
    const inheritExpanded = Boolean(parent && expanded);
    activeDraft = app.draft;
    if (!parent) draftViews = new WeakMap();
    expanded = false;
    compactWorkbenchView = null;
    context.syncDraftPanel();
    const compact = draftInitialView(app.draft);
    expanded = inheritExpanded;
    compactWorkbenchView = inheritExpanded ? compact : null;
    context.syncDraftPanel();
    return inheritExpanded ? draftInitialView(app.draft) : compact;
  }

  function restoreDraftView() {
    const saved = draftViews.get(app.draft);
    activeDraft = app.draft;
    compactWorkbenchView = saved && saved.compact;
    context.syncDraftPanel();
    if (!saved) return;
    if (saved.expanded === expanded) {
      app.setView(saved.view);
    } else if (!expanded) {
      app.setView(saved.compact);
      compactWorkbenchView = null;
    } else {
      compactWorkbenchView = saved.view;
      const after = encapCanvasWindow.getBoundingClientRect();
      app.setView({ scale: saved.view.scale, pan: {
        x: saved.view.pan.x + after.x + after.width / 2 - saved.rect.x - saved.rect.width / 2,
        y: saved.view.pan.y + after.y + after.height / 2 - saved.rect.y - saved.rect.height / 2
      } });
    }
    draftViews.delete(app.draft);
  }

  function toggleExpanded() {
    if (!app.draft) return;
    activeDraft = app.draft;
    clearWorkbenchPreview();
    if (isExpanded()) {
      const savedView = compactWorkbenchView;
      expanded = false;
      compactWorkbenchView = null;
      context.syncDraftPanel();
      app.setView(savedView);
    } else {
      const before = encapCanvasWindow.getBoundingClientRect();
      compactWorkbenchView = { scale: app.view.scale, pan: { ...app.view.pan } };
      expanded = true;
      context.closeIconPicker();
      context.syncDraftPanel();
      const after = encapCanvasWindow.getBoundingClientRect();
      app.setView({ scale: app.view.scale, pan: {
        x: app.view.pan.x + after.x + after.width / 2 - before.x - before.width / 2,
        y: app.view.pan.y + after.y + after.height / 2 - before.y - before.height / 2
      } });
    }
    revealWorkbenchCanvas();
    app.render();
    context.onWorkbenchStateChange?.();
  }

  return { captureDraftView, initializeDraftView, restoreDraftView, isExpanded, syncExpansion, toggleExpanded, captureWorkbenchSnapshot,
    clearWorkbenchPreview, revealWorkbenchCanvas, startWorkbenchPreview, draftInitialView };
}
