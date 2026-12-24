import { componentHelpItem } from './component-help.js';
import { getDefinition } from '../core/definition-source.js';
import { operationPanelItems } from './operation-panel-layout.js';
import { t } from './i18n.js';
import {
  createDoubleClickActionStore,
  doubleClickActionLabel,
  doubleClickActionOptions,
  supportsDoubleClickAction
} from './double-click-action.js';

// 元件箱和元件栏共用偏好。每次读取时按当前定义判断操作面板是否可用。
export function createComponentDefinitionMenu({
  app, menu, openEncapsulationEditor, deleteDefinition, removeToolbarItem,
  store = createDoubleClickActionStore()
}) {
  function actionContext(type, definitionId) {
    if (type !== 'CUSTOM' || !definitionId) return { hasOperationPanel: false };
    const definitions = app.getDefinitions();
    const definition = getDefinition(definitions, definitionId);
    return { hasOperationPanel: operationPanelItems(definition, definitions).length > 0 };
  }

  function getDoubleClickAction(type, definitionId) {
    return store.get(type, definitionId, actionContext(type, definitionId));
  }

  function buildDoubleClickActionMenuItem({ type, definitionId }) {
    if (!supportsDoubleClickAction(type)) return null;
    if (type === 'CUSTOM' && !definitionId) return null;
    const id = type === 'CUSTOM' ? definitionId : null;
    const context = actionContext(type, id);
    const current = store.get(type, id, context);
    return {
      label: t('双击默认动作（{action}）', { action: doubleClickActionLabel(type, current, context) }),
      children: doubleClickActionOptions(type, context).map(option => ({
        label: option.label,
        checked: option.id === current,
        onSelect() { store.set(type, id, option.id); }
      }))
    };
  }

  function openDefinitionContextMenu(item, event, { allowDelete = false, allowUnpin = false } = {}) {
    const { type, definitionId } = item;
    const items = [];
    if (type === 'CUSTOM') {
      items.push({ label: t('详细'), onSelect() { openEncapsulationEditor(definitionId); } });
    }
    const help = componentHelpItem(app, type);
    if (help) items.push(help);
    const action = buildDoubleClickActionMenuItem(item);
    if (action) items.push(action);
    if (allowUnpin) {
      items.push({ label: t('从元件栏移除'), onSelect() { removeToolbarItem(type, definitionId); } });
    }
    if (type === 'CUSTOM' && allowDelete) {
      items.push({
        label: t('删除定义'),
        onSelect() {
          // 取消或删除失败也会完成 Promise，只有定义确实移除后才清理偏好。
          void deleteDefinition(definitionId).then(() => {
            if (!app.library?.definitions?.[definitionId]) store.removeDefinition(definitionId);
          });
        }
      });
    }
    if (items.length) menu.openAt(event.clientX, event.clientY, items);
    else menu.close();
  }

  return { getDoubleClickAction, openDefinitionContextMenu, clearCustom: () => store.clearCustom() };
}
