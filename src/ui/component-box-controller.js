// 元件箱布局的唯一可变状态；DOM、图纸和对话框由调用方协调。
import {
  BOX_PAGE_SIZE, buildCustomItems, buildInventory, applyBoxMove, applyBoxMoveToPage, removeCustomPage, customItemKey
} from './component-inventory.js';

function remainingCapacity(capacity, pinnedCount) {
  return Math.max(0, capacity - pinnedCount);
}

function pinStatus(key, capacity, inventory) {
  const position = inventory.positions[key];
  if (!inventory.hiddenSet.has(key) || !position || !inventory.pages[position.page]?.cells[position.cell]) {
    return 'unchanged';
  }
  return remainingCapacity(capacity, inventory.toolbarItems.length) > 0 ? 'available' : 'full';
}

export function createComponentBoxController(options) {
  const { store, systemSlots, getDefinitions, getHiddenTypes, onChange } = options;
  let layout = store.loadLayout();
  let unsavedLayout = false;
  const snapshot = () => JSON.parse(JSON.stringify(layout));
  function getInventory(definitions = getDefinitions()) {
    return buildInventory({ systemSlots, definitions,
      hiddenTypes: getHiddenTypes ? getHiddenTypes() : [], hiddenKeys: layout.hidden,
      positions: layout.positions, tabLabels: layout.tabLabels, customPages: layout.customPages });
  }
  function syncLayout() {
    if (unsavedLayout) return false;
    const latest = store.readLatestLayout();
    if (!latest || JSON.stringify(latest) === JSON.stringify(layout)) return false;
    layout = latest;
    return true;
  }
  function commit(next) {
    if (JSON.stringify(next) === JSON.stringify(layout)) return false;
    layout = next;
    unsavedLayout = !store.saveLayout(snapshot());
    if (onChange) onChange();
    return true;
  }
  function withLatestLayout(change) {
    return (...args) => {
      const synced = syncLayout();
      const previous = layout;
      const result = change(...args);
      if (synced && layout === previous && onChange) onChange();
      return result;
    };
  }
  return {
    getLayout: snapshot,
    getInventory,
    syncLayout,
    canPin: (key, capacity, inventory) => pinStatus(key, capacity, inventory) === 'available',
    addImportedDefinitions: withLatestLayout((definitionIds, tabLabel) => {
      if (!definitionIds.length) return false;
      const importedIds = new Set(definitionIds);
      const library = getDefinitions();
      const importedKeys = buildCustomItems(library)
        .filter(item => importedIds.has(item.definitionId)).map(item => item.key);
      if (!importedKeys.length) return false;

      const existingDefinitions = Object.fromEntries(Object.entries(library.definitions)
        .filter(([id]) => !importedIds.has(id)));
      const firstPage = getInventory({ definitions: existingDefinitions }).pages.length;
      const importedPages = Math.ceil(importedKeys.length / BOX_PAGE_SIZE);
      const positions = { ...layout.positions };
      const tabLabels = { ...layout.tabLabels };
      for (const [index, key] of importedKeys.entries()) {
        positions[key] = { page: firstPage + Math.floor(index / BOX_PAGE_SIZE), cell: index % BOX_PAGE_SIZE };
      }
      for (let offset = 0; offset < importedPages; offset += 1) {
        tabLabels[firstPage + offset] = offset === 0 ? tabLabel : `${tabLabel}（${offset + 1}）`;
      }
      return commit({ ...layout, positions, tabLabels, customPages: firstPage + importedPages - 1,
        hidden: Array.from(new Set([...layout.hidden, ...importedKeys])), pendingNewItem: importedKeys[0] });
    }),
    pin: withLatestLayout((key, capacity) => {
      const status = pinStatus(key, capacity, getInventory());
      if (status !== 'available') return status;
      commit({ ...layout, hidden: layout.hidden.filter(hiddenKey => hiddenKey !== key) });
      return 'pinned';
    }),
    unpin: withLatestLayout(key => {
      const inventory = getInventory();
      if (!Object.hasOwn(inventory.positions, key) || inventory.hiddenSet.has(key)) return false;
      return commit({ ...layout, hidden: [...layout.hidden, key] });
    }),
    move: withLatestLayout((key, page, cell) => {
      const positions = applyBoxMove(getInventory(), key, page, cell);
      return positions ? commit({ ...layout, positions }) : false;
    }),
    moveToTab: withLatestLayout((key, page) => {
      const inventory = getInventory();
      if (inventory.positions[key]?.page === page) return 'unchanged';
      const positions = applyBoxMoveToPage(inventory, key, page);
      if (!positions) return 'unavailable';
      commit({ ...layout, positions });
      return 'moved';
    }),
    addTab: withLatestLayout(() => {
      const page = getInventory().pages.length;
      commit({ ...layout, customPages: page });
      return page;
    }),
    deleteTab: withLatestLayout(page => {
      const inv = getInventory();
      const target = inv.pages[page];
      if (!Number.isInteger(page) || page < 1 || !target || target.items.length) return false;
      const removed = removeCustomPage(inv.positions, layout.tabLabels, page);
      return commit({ ...layout, ...removed, customPages: Math.max(1, inv.pages.length - 2) });
    }),
    renameTab: withLatestLayout((page, label) => {
      if (!Number.isInteger(page) || page < 1 || typeof label !== 'string' || !label.trim()) return false;
      const target = getInventory().pages[page];
      if (!target || target.label === label.trim()) return false;
      return commit({ ...layout, tabLabels: { ...layout.tabLabels, [page]: label.trim() } });
    }),
    markNewDefinition: withLatestLayout((definition, isNew) => {
      if (!isNew || !definition || !definition.id) return false;
      const key = customItemKey(definition.id);
      return commit({ ...layout, hidden: Array.from(new Set([...layout.hidden, key])), pendingNewItem: key });
    }),
    markSeen: withLatestLayout(key => {
      if (!key || layout.pendingNewItem !== key) return false;
      return commit({ ...layout, pendingNewItem: null });
    })
  };
}
