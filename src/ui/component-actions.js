import { defaultDoubleClickAction } from './double-click-action.js';
import { getOscillationHighlight } from './oscillation-highlight.js';
import { canCopySelection, canRotateSelection } from './selection.js';
import { t } from './i18n.js';

export function createComponentActions({
  app, toast, canEditLabels, editObjectLabel, startCopy, rotateSelection, deleteSelection
}) {
  // 不可用时返回 null，右键隐藏该项，双击则不拦截事件。
  function operationPanel(component, id) {
    if (component?.type !== 'CUSTOM' || !app.canOpenOperationPanel?.([id])) return null;
    return () => app.openOperationPanel([id]);
  }

  function instanceCircuit(component, id) {
    if (component?.type !== 'CUSTOM' || !app.openInstanceCircuit) return null;
    return () => app.openInstanceCircuit([id]);
  }

  // 右键在菜单打开时固定现场，双击在选中并渲染后取现场。
  function details(state, id, definitionId) {
    const highlight = getOscillationHighlight(state, app.evaluation, app.getDefinitions());
    const instanceId = highlight?.componentIds.includes(id) ? id : null;
    return () => {
      void app.openEncapsulationEditor(definitionId, instanceId ? { instanceId } : undefined);
    };
  }

  function doubleClick(state, id, accept) {
    const component = state.components[id];
    if (!component) return;
    const action = app.getDoubleClickAction
      ? app.getDoubleClickAction(component.type, component.definitionId)
      : defaultDoubleClickAction(component.type);
    if (!action || action === 'none') return;
    const selection = { kind: 'component', id };

    if (action === 'operation-panel' || action === 'instance-circuit') {
      const open = action === 'operation-panel'
        ? operationPanel(component, id)
        : instanceCircuit(component, id);
      if (open) {
        accept(selection, true);
        open();
      }
      return;
    }
    if (action === 'details') {
      if (component.type !== 'CUSTOM') return;
      if (!component.definitionId) {
        toast.show(t('定义数据不完整，无法打开'));
        return;
      }
      accept(selection, true);
      details(state, id, component.definitionId)();
      return;
    }
    if (action === 'view-display' && app.openDisplayWindow) {
      accept(selection, true);
      app.openDisplayWindow(id);
      return;
    }
    if (action === 'edit-rom') {
      if (component.type !== 'ROM' || !app.openRomWindow) return;
      accept(selection, true);
      app.openRomWindow(id);
      return;
    }
    if (action === 'configure-tone') {
      if (component.type !== 'TONE_GENERATOR' || !app.openToneWindow) return;
      accept(selection, true);
      app.openToneWindow(id);
      return;
    }
    if (action === 'configure-buzzer') {
      if (component.type !== 'BUZZER' || !app.openBuzzerWindow) return;
      accept(selection, true);
      app.openBuzzerWindow(id);
      return;
    }

    if (app.isDraftStructureLocked()) return;
    if (component.type === 'CLOCK' && action === 'clock-mode' && app.openClockWindow) {
      if (app.canEdit && !app.canEdit()) return;
      accept();
      app.openClockWindow(id);
      return;
    }
    if (action === 'clock-period' && component.type === 'CLOCK' && app.editClockPeriod) {
      accept();
      void app.editClockPeriod(id);
    } else if (action === 'edit-label' && canEditLabels()) {
      accept();
      void editObjectLabel(selection);
    } else if (action === 'copy' && canCopySelection(state, selection)) {
      accept(selection, true);
      startCopy(selection);
    } else if ((action === 'rotate-left' || action === 'rotate-right') && canRotateSelection(state, selection)) {
      accept(selection);
      rotateSelection(selection, action === 'rotate-left' ? 3 : 1);
    } else if (action === 'delete') {
      accept(selection);
      deleteSelection();
    }
  }

  return { operationPanel, instanceCircuit, details, doubleClick };
}
