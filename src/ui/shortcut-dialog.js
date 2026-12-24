import { t } from './i18n.js';

// 两个分区共用录制和冲突检查，保存时才将草稿行转换为绑定映射。
export function openShortcutDialog({
  slots,
  getSlots,
  components = [],
  getComponents,
  bindings,
  defaults,
  readKey,
  save,
  theme,
  previewTheme,
  locale = 'zh',
  previewLocale
}) {
  const dialog = document.getElementById('shortcut-dialog');
  if (dialog.open) return;
  let selectedTheme = theme;
  let selectedLocale = locale === 'en' ? 'en' : 'zh';
  let localeTouched = false;

  const body = dialog.querySelector('.shortcut-list tbody');
  const componentBody = dialog.querySelector('#component-shortcuts tbody');
  const add = dialog.querySelector('#component-shortcut-add');
  const hint = dialog.querySelector('#shortcut-hint');
  let rows = [];
  let recording = null;

  function resolveSlots() {
    return typeof getSlots === 'function' ? getSlots() : slots;
  }

  function resolveComponents() {
    return typeof getComponents === 'function' ? getComponents() : components;
  }

  function currentDraftState() {
    const toolBindings = {};
    const componentRows = [];
    for (const row of rows) {
      if (row.select) componentRows.push({ type: row.type, value: row.value });
      else toolBindings[row.type] = row.value;
    }
    return { toolBindings, componentRows };
  }

  function refresh(message) {
    for (const row of rows) {
      const active = row === recording;
      row.key.textContent = active ? t('请按键…') : row.value || t('未设置');
      row.key.setAttribute('aria-pressed', String(active));
      row.key.setAttribute('aria-label', t('设置快捷键：{label}', { label: row.label }));
      if (row.clear) row.clear.disabled = !row.value;
    }
    hint.classList.toggle('error', Boolean(message));
    hint.textContent = message || (recording
      ? t('按字母或数字，可组合 Ctrl/Cmd、Shift、Alt。按 Esc 取消录制。')
      : t('点击快捷键后按字母或数字，可组合 Ctrl/Cmd、Shift、Alt。保存后生效。'));
  }

  function addBinding(cell, type, label, value) {
    const key = document.createElement('button');
    key.className = 'shortcut-key';
    const row = { type, label, value, key };
    key.onclick = () => {
      recording = recording === row ? null : row;
      refresh();
    };
    key.onblur = () => {
      if (recording === row) {
        recording = null;
        refresh();
      }
    };
    cell.append(key);
    rows.push(row);
    return row;
  }

  let choicesTemplate = null;
  function buildChoicesTemplate(currentComponents) {
    const choices = document.createElement('select');
    choices.setAttribute('aria-label', t('元件名称'));
    const showIcons = CSS.supports('appearance', 'base-select') && 'HTMLSelectedContentElement' in window;
    if (showIcons) {
      choices.innerHTML = '<button type="button"><selectedcontent></selectedcontent></button>';
    }
    choices.add(new Option(t('请选择元件'), ''));
    for (const [kind, label] of [['system', t('系统元件')], ['custom', t('自定义元件')]]) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const item of currentComponents) {
        if (item.kind !== kind) continue;
        const option = new Option(item.label, item.key);
        if (showIcons) {
          const icon = document.createElement('span');
          icon.dataset.type = kind === 'custom' ? 'CUSTOM' : item.key.slice('system:'.length);
          icon.setAttribute('aria-hidden', 'true');
          icon.innerHTML = item.icon || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M1 9h4M1 15h4M19 9h4M19 15h4"/></svg>';
          option.prepend(icon);
        }
        group.append(option);
      }
      if (group.childElementCount) choices.append(group);
    }
    return choices;
  }

  function addComponent(type = '', value = '') {
    const tr = componentBody.insertRow();
    const select = choicesTemplate.cloneNode(true);
    select.value = type;
    tr.insertCell().append(select);
    const labelText = select.selectedOptions[0]?.lastChild?.textContent || '';
    const row = addBinding(tr.insertCell(), type, labelText, value);
    row.select = select;
    select.onchange = () => {
      if (select.value && rows.some(other => other !== row && other.type === select.value)) {
        const label = select.selectedOptions[0].lastChild.textContent;
        select.value = row.type;
        return refresh(t('「{label}」已有配置，请修改原有行。', { label }));
      }
      row.type = select.value;
      row.label = select.selectedOptions[0].lastChild.textContent;
      refresh();
    };
    const remove = document.createElement('button');
    remove.textContent = t('删除');
    remove.onclick = () => {
      if (recording === row) recording = null;
      rows.splice(rows.indexOf(row), 1);
      tr.remove();
      refresh();
    };
    tr.insertCell().append(remove);
    return select;
  }

  function renderTables(toolBindings, componentRows) {
    rows = [];
    recording = null;
    body.replaceChildren();
    for (const { type, label, icon, description } of resolveSlots()) {
      const tr = body.insertRow();
      tr.dataset.type = type;
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = label;
      tr.append(name);
      tr.insertCell().innerHTML = icon;
      tr.insertCell().textContent = description;
      const cell = tr.insertCell();
      const row = addBinding(cell, type, label, toolBindings[type] ?? '');
      const clear = document.createElement('button');
      clear.className = 'shortcut-clear';
      clear.textContent = t('清除');
      clear.setAttribute('aria-label', t('清除快捷键：{label}', { label }));
      clear.onclick = () => {
        row.value = '';
        recording = null;
        refresh();
        row.key.focus();
      };
      cell.append(clear);
      row.clear = clear;
    }

    const currentComponents = resolveComponents();
    choicesTemplate = buildChoicesTemplate(currentComponents);
    componentBody.replaceChildren();
    for (const entry of componentRows) {
      addComponent(entry.type, entry.value);
    }
    refresh();
  }

  for (const radio of dialog.querySelectorAll('input[name="theme"]')) {
    radio.checked = radio.value === theme;
    radio.onchange = () => {
      recording = null;
      refresh();
      selectedTheme = radio.value;
      previewTheme(selectedTheme);
    };
  }
  for (const radio of dialog.querySelectorAll('input[name="language"]')) {
    radio.checked = radio.value === selectedLocale;
    radio.onchange = () => {
      const draftState = currentDraftState();
      selectedLocale = radio.value === 'en' ? 'en' : 'zh';
      localeTouched = true;
      previewLocale?.(selectedLocale);
      renderTables(draftState.toolBindings, draftState.componentRows);
    };
  }
  dialog.onclose = () => {
    previewTheme(theme);
    previewLocale?.(locale);
  };

  const initialComponents = resolveComponents();
  const available = new Set(initialComponents.map(item => item.key));
  const initialComponentRows = [];
  for (const [type, value] of Object.entries(bindings)) {
    if (available.has(type) && value) initialComponentRows.push({ type, value });
  }
  renderTables(bindings, initialComponentRows);

  add.onclick = () => {
    const select = addComponent();
    refresh();
    select.focus();
    select.scrollIntoView({ block: 'nearest' });
  };

  dialog.onkeydown = event => {
    event.stopPropagation();
    if (!recording || event.key === 'Tab') return;
    event.preventDefault();
    if (event.repeat || event.isComposing) return;
    if (event.key === 'Escape') {
      recording = null;
      refresh();
      return;
    }
    if (['Control', 'Alt', 'Meta', 'Shift'].includes(event.key)) return;
    const value = readKey(event);
    if (!value) return refresh(t('此按键不可用，请换一个组合。'));
    const conflict = rows.find(row => row !== recording && row.value?.split(' / ').includes(value));
    if (conflict) return refresh(t('{value} 已用于「{label}」，请先解除绑定或换一个组合。', { value, label: conflict.label }));
    recording.value = value;
    recording = null;
    refresh();
  };
  dialog.onpointerdown = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
  dialog.querySelector('#shortcut-defaults').onclick = () => {
    recording = null;
    const keys = new Set(Object.values(defaults).flatMap(value => value.split(' / ')));
    const conflict = rows.find(row => row.select && row.value && keys.has(row.value));
    if (conflict) return refresh(t('{value} 已用于「{label}」，请先换键或删除该行。', { value: conflict.value, label: conflict.label }));
    for (const row of rows) {
      if (!row.select) row.value = defaults[row.type];
    }
    refresh();
  };
  dialog.querySelector('#shortcut-cancel').onclick = () => dialog.close();
  dialog.querySelector('#shortcut-save').onclick = () => {
    const draft = {};
    for (const row of rows) {
      if (row.select && !row.type && !row.value) continue;
      if (row.select && (!row.type || !row.value)) {
        (row.type ? row.key : row.select).focus();
        return refresh(t('请补全元件名称和快捷键，或删除该行。'));
      }
      draft[row.type] = row.value;
    }
    save(draft, selectedTheme, selectedLocale, localeTouched);
    dialog.onclose = null;
    dialog.close();
  };
  dialog.showModal();
  dialog.querySelector('.settings-sections').scrollTop = 0;
}
