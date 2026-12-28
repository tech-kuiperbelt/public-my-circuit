import { t } from './i18n.js';

export function createBundleDefinitionSelection({ definitions: source, mode, initialIds, resolveSelection }) {
  const definitions = Object.entries(source || {}).sort(([id, definition], [otherId, other]) =>
    (definition.name || id).localeCompare(other.name || otherId));
  // 未记录时默认全选；显式空数组表示上次未手选任何元件。
  const selectedIds = new Set(initialIds == null
    ? definitions.map(([id]) => id)
    : initialIds.filter(id => Object.hasOwn(source, id)));
  let expanded = false;

  function setupOptions(inputs, syncConfirmState) {
    if (!definitions.length) return;
    const drawing = inputs.find(input => input.value === 'drawing');
    const master = inputs.find(input => input.value === 'definitions');
    const masterLabel = master.closest('label');
    const count = masterLabel.querySelector('.app-dialog-option-description');

    const header = document.createElement('div');
    header.className = 'bundle-definitions-header';
    masterLabel.before(header);
    header.appendChild(masterLabel);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.setAttribute(`data-${mode}-definitions-toggle`, '');
    toggle.setAttribute('aria-controls', `${mode}-definition-list`);
    header.appendChild(toggle);

    const list = document.createElement('div');
    list.id = `${mode}-definition-list`;
    list.className = 'bundle-definition-list';
    list.setAttribute(`data-${mode}-definition-list`, '');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', t('自定义元件'));
    header.after(list);

    function setExpanded(next) {
      expanded = next;
      list.hidden = !expanded;
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.textContent = expanded ? t('收起') : t('展开');
      toggle.setAttribute('aria-label', expanded ? t('收起自定义元件') : t('展开自定义元件'));
    }

    const rows = new Map();

    function updateSelection() {
      const { scope, required } = resolveSelection(drawing.checked, [...selectedIds]);
      let includedCount = 0;
      for (const [id, { input, status }] of rows) {
        input.checked = scope.has(id);
        input.disabled = input.checked && required.has(id);
        status.hidden = !input.disabled;
        if (input.checked) includedCount += 1;
      }
      master.checked = selectedIds.size > 0;
      master.indeterminate = master.checked && selectedIds.size < definitions.length;
      count.textContent = t('已选 {selected} / {total}', { selected: includedCount, total: definitions.length });
      syncConfirmState();
    }

    for (const [id, definition] of definitions) {
      const row = document.createElement('label');
      row.className = 'bundle-definition-row';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = id;
      input.setAttribute(`data-${mode}-definition`, '');
      const name = document.createElement('span');
      name.textContent = definition.name || id;
      const status = document.createElement('span');
      status.className = 'bundle-definition-status';
      status.textContent = t('依赖必选');
      row.append(input, name, status);
      list.appendChild(row);
      rows.set(id, { input, status });
      input.addEventListener('change', () => {
        if (input.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        updateSelection();
      });
    }

    toggle.addEventListener('click', () => setExpanded(list.hidden));
    master.addEventListener('change', () => {
      selectedIds.clear();
      if (master.checked) {
        for (const [id] of definitions) selectedIds.add(id);
      }
      updateSelection();
    });
    drawing.addEventListener('change', updateSelection);
    setExpanded(expanded);
    updateSelection();
  }

  return { setupOptions, getSelectedIds: () => [...selectedIds] };
}
