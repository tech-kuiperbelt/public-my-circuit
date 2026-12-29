import { placeComponent } from '../core/commands.js';
import { CELL } from '../core/geometry.js';
import { resolveComponentDropTarget } from './component-drop-target.js';
import { nextMode } from './toolbar.js';
import { screenToWorld } from './view.js';
import { t } from './i18n.js';

// 元件栏和元件箱共享工具激活与画布放置。控件分批创建，使用时再读取。
export function createComponentPlacement({
  app, canvas, toast, getControls, updateCursor, updatePlacementHint,
  syncSimulationToolState, removeToolbarItem
}) {
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;

  function placementBlocked() {
    if (!app.isDraftStructureLocked()) return false;
    toast.show(app.draft?.metadataOnly
      ? t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局')
      : t('只读详情不能编辑；请先点击“编辑”'));
    return true;
  }

  function activateItem(type, definitionId) {
    if (type !== 'INSPECT' && placementBlocked()) return;
    const switchingCustom = type === 'CUSTOM' && app.mode === 'place' &&
      app.tool === 'CUSTOM' && app.placeDefinitionId !== (definitionId || null);
    const next = switchingCustom
      ? { mode: 'place', type: 'CUSTOM' }
      : nextMode({ mode: app.mode, type: app.tool }, type);
    app.mode = next.mode;
    app.placeType = next.mode === 'place' ? next.type : null;
    app.placeDefinitionId = next.mode === 'place' && type === 'CUSTOM' ? definitionId : null;
    app.tool = next.type;
    const active = next.mode === 'select' ? null : next.type;
    const { componentBar, componentBox, toolBar, input } = getControls();
    componentBar?.setActive(active, app.placeDefinitionId);
    componentBox?.setActive(active, app.placeDefinitionId);
    if (toolBar) {
      toolBar.setActive(active);
      syncSimulationToolState();
    }
    updateCursor();
    updatePlacementHint();
    app.overlay.preview = null;
    app.overlay.hoverAnchor = null;
    app.overlay.wireStart = null;
    app.overlay.rubber = null;
    app.overlay.wireDrag = null;
    app.overlay.endpointDrag = null;
    app.overlay.marquee = null;
    app.overlay.groupDrag = null;
    app.overlay.copyGhost = null;
    app.overlay.frameDraw = null;
    app.overlay.frameDrag = null;
    input?.cancelWire?.();
    app.render();
  }

  function isDropOnCanvas(clientX, clientY) {
    return resolveComponentDropTarget(doc, clientX, clientY).kind === 'canvas';
  }

  function placeAt(type, clientX, clientY, keepActive, definitionId) {
    const rect = canvas.getBoundingClientRect();
    const screen = { x: clientX - rect.left, y: clientY - rect.top };
    const world = screenToWorld(screen, app.view);
    const cx = Math.floor(world.x / CELL);
    const cy = Math.floor(world.y / CELL);
    const result = placeComponent(app.state, type, cx, cy, {
      definitionId: definitionId || app.placeDefinitionId,
      definitions: app.getDefinitions()
    });
    if (!app.commit(result)) return;
    app.setSelection({ kind: 'component', id: result.id });
    if (!keepActive) app.setMode('select');
    app.render();
  }

  function placeFromBox(item, clientX, clientY, keepActive) {
    if (placementBlocked()) return;
    placeAt(item.type, clientX, clientY, keepActive, item.definitionId);
  }

  function startComponentDragFromBar(type, event, definitionId) {
    if (placementBlocked()) return;
    const pointerId = event?.pointerId;
    // 按下即激活，Ctrl/Cmd 连续放置同一元件时避免再次切换。
    const keepActive = (event?.ctrlKey || event?.metaKey) && app.getMode() === 'place' &&
      app.tool === type && app.placeDefinitionId === (definitionId || null);
    if (!keepActive) activateItem(type, definitionId);

    function cleanup() {
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onCancel);
      win.removeEventListener('blur', cleanup);
    }

    function onUp(event) {
      if (event.pointerId !== pointerId) return;
      cleanup();
      const { clientX, clientY } = event;
      const { kind } = resolveComponentDropTarget(doc, clientX, clientY);
      if (['box', 'cell', 'tab'].includes(kind)) {
        removeToolbarItem(type, definitionId);
      } else if (kind === 'canvas') {
        placeAt(type, clientX, clientY, event.ctrlKey || event.metaKey, definitionId);
      }
    }

    function onCancel(event) {
      if (event.pointerId === pointerId) cleanup();
    }

    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onCancel);
    win.addEventListener('blur', cleanup);
  }

  return { activateItem, startComponentDragFromBar, isDropOnCanvas, placeFromBox };
}
