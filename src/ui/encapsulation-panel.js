// 封装面板：DOM 展示与控件同步。
import { canEditDraftMetadata, canEditDraftStructure, rootDraftOf, draftChainOf, draftDisplayName, draftTestValues, PORT_NAME_MAX_LENGTH } from "./encapsulation-model.js";
import { slotCount, slotOffset } from '../core/geometry.js';
import { definitionReferenceTree } from './library.js';
import { t } from './i18n.js';

const PORT_LIST_SIDES = ['left', 'right', 'top', 'bottom'];
const NUMBERED_TEST_PORT = /^([a-z]+)\d+$/i;
const compareTestPortNames = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

function portsInPreviewOrder(draft) {
  return draft.ports.map(port => {
    // 交界槽位的编号追加在末尾，列表顺序以实际坐标为准。
    const point = slotOffset(draft.rows, draft.cols, port.side, port.slot);
    if (!point) return { port, edge: PORT_LIST_SIDES.length, position: 0 };
    const edge = PORT_LIST_SIDES.indexOf(port.side);
    const position = port.side === 'left' || port.side === 'right' ? point.y : point.x;
    return { port, edge, position };
  }).sort((a, b) => a.edge - b.edge || a.position - b.position)
    .map(entry => entry.port);
}

function testPortGroups(ports) {
  const groups = [];
  let current = null;
  for (const port of ports) {
    const prefix = NUMBERED_TEST_PORT.exec(port.name)?.[1].toUpperCase() ?? null;
    if (!current || current.prefix !== prefix) {
      current = { prefix, ports: [] };
      groups.push(current);
    }
    current.ports.push(port);
  }
  return groups.map(({ prefix, ports: groupPorts }) => {
    if (prefix) {
      groupPorts.sort((a, b) => compareTestPortNames(b.name, a.name));
    }
    return groupPorts;
  });
}

// context 显式注入所需的应用对象、元素、服务与跨模块回调。
export function createPanel(context) {
  const SIDE_LABELS = { top: '上', bottom: '下', left: '左', right: '右' };
  let renderedTestDraft = null;
  let renderedTestLayout = null;
  const testPins = new Map();
  let renderedReferenceDraft = null;
  let renderedReferenceKey = null;

  function syncDraftPortSelectionHighlight() {
    const selectedId = context.app.selection.kind === 'port' ? context.app.selection.id : null;
    for (const row of context.encapPorts.querySelectorAll('.encap-port')) {
      row.classList.toggle('selected', row.dataset.portId === selectedId);
    }
  }

  function revealDraftPort(portId) {
    const { encapPanel, encapPortSection, encapPorts, encapPreviewHeader } = context;
    const selection = context.app.selection;
    if (encapPortSection.hidden || selection.kind !== 'port' || selection.id !== portId) return;
    const row = Array.from(encapPorts.children).find(item => item.dataset.portId === portId);
    if (!row) return;

    const sticky = encapPreviewHeader.getClientRects().length
      ? encapPreviewHeader : encapPreviewHeader.querySelector('#encap-preview-tabs');
    const header = sticky.getBoundingClientRect();
    const panelTop = encapPanel.getBoundingClientRect().top + encapPanel.clientTop;
    const panelBottom = panelTop + encapPanel.clientHeight;
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= header.bottom && bounds.bottom <= panelBottom) return;

    // 滚动后预览和标签可能吸顶，将管脚行放到整个区域下方。
    const pinnedBottom = panelTop + header.height;
    const gap = Math.min(8, Math.max(0, Math.floor(panelBottom - pinnedBottom - bounds.height)));
    encapPanel.scrollTop += bounds.top - (pinnedBottom + gap);
  }

  function selectDraftPort(portId) {
    const draft = context.app.draft;
    if (!draft || !(draft.ports || []).some(function (port) { return port.id === portId; })) {
      return;
    }
    if (context.app.selection.kind === 'port' && context.app.selection.id === portId) {
      return;
    }
    context.app.setSelection({ kind: 'port', id: portId });
    context.app.render();
  }

  function renderDraftPorts() {
    const draft = context.app.draft;
    context.encapPorts.textContent = '';
    if (!draft) return;
    const locked = !canEditDraftStructure(draft);
    if (draft.ports.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'encap-hint';
      empty.textContent = t('尚未标注管脚。点击“标注管脚”，再点击元件管脚或悬空线端点。');
      context.encapPorts.appendChild(empty);
      return;
    }
    for (const port of portsInPreviewOrder(draft)) {
      const row = document.createElement('div');
      row.className = 'encap-port';
      row.dataset.portId = port.id;
      row.addEventListener('pointerdown', function () {
        selectDraftPort(port.id);
      });
      row.addEventListener('focusin', function () {
        selectDraftPort(port.id);
      });

      const main = document.createElement('div');
      main.className = 'encap-port-main';
      const name = document.createElement('input');
      name.type = 'text';
      name.value = port.name;
      name.maxLength = PORT_NAME_MAX_LENGTH;
      name.disabled = locked;
      name.addEventListener('change', function () {
        if (!canEditDraftStructure(draft)) return;
        const value = name.value.trim();
        if (!value) {
          name.value = port.name;
          context.toast.show(t('管脚名称不能为空'));
          return;
        }
        if (context.app.editDraftHistory) {
          context.app.editDraftHistory(() => { port.name = value; });
        } else {
          port.name = value;
        }
        syncDraftPanel();
        context.app.render();
      });
      const dir = document.createElement('span');
      dir.className = 'encap-port-dir';
      dir.textContent = port.direction === 'in' ? 'IN' : 'OUT';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = t('移除');
      remove.hidden = locked;
      remove.addEventListener('click', function () {
        context.removeDraftPort(port.id);
      });
      main.appendChild(name);
      main.appendChild(dir);
      main.appendChild(remove);
      row.appendChild(main);

      const slotRow = document.createElement('div');
      slotRow.className = 'encap-port-slot';
      const side = document.createElement('select');
      for (const key of ['top', 'bottom', 'left', 'right']) {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = t(SIDE_LABELS[key]);
        side.appendChild(option);
      }
      side.value = port.side || 'top';
      side.disabled = locked;
      side.addEventListener('change', function () { context.changePortSide(port, side.value); });
      const slot = document.createElement('select');
      const count = slotCount(draft.rows, draft.cols, side.value);
      for (let i = 0; i < count; i += 1) {
        const option = document.createElement('option');
        option.value = String(i);
        option.textContent = t('槽 {index}', { index: i });
        slot.appendChild(option);
      }
      slot.value = String(Number.isInteger(port.slot) ? port.slot : 0);
      slot.disabled = locked;
      slot.addEventListener('change', function () { context.changePortSlot(port, Number(slot.value)); });
      slotRow.appendChild(side);
      slotRow.appendChild(slot);
      row.appendChild(slotRow);
      context.encapPorts.appendChild(row);
    }
    syncDraftPortSelectionHighlight();
  }

  function createTestRow(label) {
    const row = document.createElement('div');
    row.className = 'encap-test-row';
    const tag = document.createElement('span');
    tag.className = 'encap-test-label';
    tag.textContent = label;
    const items = document.createElement('div');
    items.className = 'encap-test-groups';
    row.appendChild(tag);
    row.appendChild(items);
    return { row, items };
  }

  function createTestPin(port, group) {
    const isInput = port.direction === 'in';
    const pin = document.createElement(isInput ? 'button' : 'span');
    pin.dataset.portId = port.id;
    group.appendChild(pin);
    const note = isInput ? document.createElement('span') : null;
    if (note) {
      note.className = 'encap-hint encap-test-pause-reason';
      group.appendChild(note);
      pin.type = 'button';
      pin.addEventListener('click', () => {
        if (!pin.disabled) context.toggleDraftInput(port.id);
      });
    } else {
      pin.className = 'encap-output';
    }
    testPins.set(port.id, { pin, note });
  }

  function rebuildTestList(draft) {
    context.encapInputs.textContent = '';
    testPins.clear();
    if (draft.ports.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'encap-hint';
      empty.textContent = t('没有管脚。');
      context.encapInputs.appendChild(empty);
      return;
    }
    const ordered = portsInPreviewOrder(draft);
    for (const [direction, label] of [['in', 'IN'], ['out', 'OUT']]) {
      const ports = ordered.filter(port => port.direction === direction);
      if (ports.length === 0) continue;
      const { row, items } = createTestRow(label);
      for (const group of testPortGroups(ports)) {
        const pins = document.createElement('div');
        pins.className = 'encap-test-items';
        for (const port of group) createTestPin(port, pins);
        items.appendChild(pins);
      }
      context.encapInputs.appendChild(row);
    }
  }

  function renderDraftTestPins() {
    const draft = context.app.draft;
    if (!draft) return;
    const layout = JSON.stringify([draft.rows, draft.cols, draft.ports.map(port =>
      [port.id, port.name, port.direction, port.side, port.slot])]);
    if (draft !== renderedTestDraft || layout !== renderedTestLayout) {
      rebuildTestList(draft);
      renderedTestDraft = draft;
      renderedTestLayout = layout;
    }
    const { inputs, outputs, pausedInputs } = draftTestValues(draft);
    for (const port of draft.ports) {
      const { pin, note } = testPins.get(port.id);
      const reason = Object.hasOwn(pausedInputs, port.id) ? pausedInputs[port.id] : '';
      const value = reason ? '—' : (note ? inputs[port.id] : outputs[port.id]);
      const text = port.name + ': ' + value;
      if (pin.textContent !== text) pin.textContent = text;
      pin.dataset.value = String(value);
      pin.classList.toggle('on', value === 1);
      if (note) {
        pin.disabled = Boolean(draft.inspection || reason);
        pin.title = reason || (draft.inspection ? t('振荡现场输入已冻结') : '');
        note.hidden = !reason;
        if (note.textContent !== reason) note.textContent = reason;
      }
    }
  }

  function createReferenceLabel(node) {
    const badge = document.createElement('span');
    badge.className = 'encap-ref-badge encap-ref-badge-' + node.kind;
    badge.textContent = node.kind === 'session' ? t('图纸') : t('元件');
    const name = document.createElement('span');
    name.className = 'encap-ref-name';
    name.textContent = node.name;
    name.title = node.name;
    const label = document.createElement('span');
    label.className = 'encap-ref-label';
    label.appendChild(badge);
    label.appendChild(name);
    if (node.count > 1) {
      const count = document.createElement('span');
      count.className = 'encap-ref-count';
      count.textContent = '×' + node.count;
      label.appendChild(count);
    }
    return label;
  }

  function appendReferenceNode(parent, node) {
    const children = node.references || [];
    if (children.length === 0) {
      const leaf = document.createElement('div');
      leaf.className = 'encap-ref-leaf';
      leaf.appendChild(createReferenceLabel(node));
      parent.appendChild(leaf);
      return;
    }
    const details = document.createElement('details');
    details.className = 'encap-ref-node';
    const summary = document.createElement('summary');
    summary.appendChild(createReferenceLabel(node));
    details.appendChild(summary);
    const list = document.createElement('div');
    list.className = 'encap-ref-children';
    for (const child of children) appendReferenceNode(list, child);
    details.appendChild(list);
    parent.appendChild(details);
  }

  function renderDraftReferences() {
    const draft = context.app.draft;
    if (!context.encapReferences || !draft) return;
    // 引用关系来自已保存的定义库与主图纸；draft.library 会排除当前定义，不能用于此树。
    // 引用树共用一个容器，切换草稿时需要重新渲染。
    const session = context.session;
    const status = session?.getStatus();
    const renderedKey = status ? [
      status.libraryReady ? 'ready' : 'loading',
      status.libraryRevision,
      status.revision,
      draft.definitionId || ''
    ].join(':') : 'no-session';
    if (draft === renderedReferenceDraft && renderedKey === renderedReferenceKey) return;
    renderedReferenceDraft = draft;
    renderedReferenceKey = renderedKey;
    context.encapReferences.textContent = '';
    if (!session || !draft.definitionId) {
      const empty = document.createElement('div');
      empty.className = 'encap-hint';
      empty.textContent = session ? t('保存为元件后可查看引用关系。') : t('Session 尚未就绪。');
      context.encapReferences.appendChild(empty);
      return;
    }
    const tree = definitionReferenceTree(
      session.getLibrary(),
      rootDraftOf(draft).previous.state,
      draft.definitionId
    );
    if (tree.references.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'encap-hint';
      empty.textContent = t('暂无引用。');
      context.encapReferences.appendChild(empty);
      return;
    }
    for (const child of tree.references) appendReferenceNode(context.encapReferences, child);
  }

  function syncWorkbenchCrumb(draft) {
    if (!context.encapWorkbenchCrumb) {
      return;
    }
    if (!draft) {
      context.encapWorkbenchCrumb.textContent = t('主图纸 / 封装');
      context.encapWorkbenchCrumb.title = '';
      return;
    }
    const names = draftChainOf(draft).map(function (item) {
      const name = draftDisplayName(item);
      return item.inspection ? t('{name}（{id}）', { name, id: item.inspection.instanceId }) : name;
    });
    context.encapWorkbenchCrumb.textContent = [t('主图纸')].concat(names).join(' / ');
    context.encapWorkbenchCrumb.title = draft.inspection
      ? t('实例路径：{path}', { path: draft.inspection.path.join(' / ') }) : '';
  }

  function syncWorkbenchHeading(draft) {
    if (!context.encapWorkbenchTitle) {
      return;
    }
    if (!draft) {
      context.encapWorkbenchTitle.textContent = t('封装工作台');
      context.encapWorkbenchTitle.title = '';
      if (context.encapKind) {
        context.encapKind.textContent = '';
        context.encapKind.hidden = true;
      }
      return;
    }
    const displayName = draftDisplayName(draft);
    context.encapWorkbenchTitle.textContent = draft.inspection
      ? t('{name} · 振荡现场', { name: displayName }) : displayName;
    context.encapWorkbenchTitle.title = displayName;
    if (context.encapKind) {
      context.encapKind.hidden = Boolean(draft.readOnly) && !draft.inspection;
      context.encapKind.textContent = draft.inspection
        ? t('冻结现场')
        : draft.readOnly
          ? ''
          : draft.metadataOnly
            ? t('受限编辑')
            : (draft.definitionId ? t('编辑中') : t('新建'));
    }
  }

  function syncDraftPortButtons() {
    if (!context.encapRemovePort) {
      return;
    }
    const draft = context.app.draft;
    const hasSelectedPort = Boolean(draft &&
      context.app.selection.kind === 'port' &&
      (draft.ports || []).some(function (port) { return port.id === context.app.selection.id; }));
    const structureLocked = !canEditDraftStructure(draft);
    const eraseMode = Boolean(draft && !structureLocked && context.app.mode === 'erase-port');
    context.encapRemovePort.hidden = !draft || structureLocked;
    context.encapRemovePort.disabled = !draft || structureLocked;
    context.encapRemovePort.classList.toggle('active', eraseMode);
    context.encapRemovePort.title = eraseMode
      ? t('退出移除管脚模式')
      : hasSelectedPort ? t('移除选中的管脚') : t('进入移除管脚模式，点击管脚即可移除');
  }

  function syncSideTabsTop() {
    if (!context.sideTabs) {
      return;
    }
    const headerHeight = context.encapWorkbenchHeader
      ? context.encapWorkbenchHeader.offsetHeight
      : 58;
    const borderTop = context.encapWorkbench ? context.encapWorkbench.clientTop : 0;
    const baseTop = 'calc(var(--encap-workbench-top) + ' + (borderTop + headerHeight) + 'px)';
    const perfPanel = !context.app.draft && typeof document !== 'undefined'
      ? document.getElementById('perf-metrics-panel')
      : null;
    if (perfPanel && !perfPanel.hidden) {
      const bottom = Math.ceil(perfPanel.getBoundingClientRect().bottom + 12);
      context.sideTabs.style.top = 'max(' + baseTop + ', ' + bottom + 'px)';
      return;
    }
    context.sideTabs.style.top = baseTop;
  }

  function syncDraftPanel() {
    const draft = context.app.draft;
    const open = Boolean(draft);
    context.encapPanel.hidden = !open || Boolean(context.app.isWorkbenchExpanded?.());
    if (context.encapWorkbench) {
      context.encapWorkbench.classList.toggle('open', open);
      context.encapWorkbench.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
    if (context.sideTabs) {
      context.sideTabs.classList.toggle('open', open);
    }
    if (context.encapTab) {
      context.encapTab.disabled = open;
    }
    if (context.encapBackdrop) {
      context.encapBackdrop.hidden = !open;
      if (!open) {
        context.encapBackdrop.style.backgroundImage = 'none';
      }
    }
    if (context.encapMainBlocker) {
      context.encapMainBlocker.hidden = !open;
    }
    context.canvas.classList.toggle('encap-board', open);
    if (!open) {
      renderedTestDraft = null;
      renderedTestLayout = null;
      testPins.clear();
      context.encapInputs.textContent = '';
      renderedReferenceDraft = null;
      if (context.iconPicker) context.iconPicker.close();
      context.canvas.classList.remove('encap-board-revealed');
      syncWorkbenchHeading(null);
      syncWorkbenchCrumb(null);
      if (context.encapMainNoteText) context.encapMainNoteText.textContent = t('封装编辑中 · 暂不可操作');
      syncSideTabsTop();
      return;
    }
    const readOnly = Boolean(draft.readOnly);
    const metadataEditable = canEditDraftMetadata(draft);
    const structureLocked = !canEditDraftStructure(draft);
    syncWorkbenchHeading(draft);
    syncWorkbenchCrumb(draft);
    if (context.encapMainNoteText) {
      context.encapMainNoteText.textContent = readOnly
        ? draft.inspection ? t('振荡现场中 · 原图纸暂不可操作') : t('封装详情中 · 暂不可操作')
        : draft.metadataOnly
          ? t('受限编辑中 · 内部电路暂不可操作')
          : t('封装编辑中 · 暂不可操作');
    }
    if (document.activeElement !== context.encapName) context.encapName.value = draft.name;
    if (document.activeElement !== context.encapRows) context.encapRows.value = String(draft.rows);
    if (document.activeElement !== context.encapCols) context.encapCols.value = String(draft.cols);
    if (context.encapIconBadge && document.activeElement !== context.encapIconBadge) {
      context.encapIconBadge.value = draft.iconBadge || '';
    }
    context.encapName.disabled = !metadataEditable;
    context.encapRows.disabled = structureLocked;
    context.encapCols.disabled = structureLocked;
    if (context.encapIconTrigger) context.encapIconTrigger.disabled = !metadataEditable;
    if (context.encapIconBadge) {
      context.encapIconBadge.disabled = !metadataEditable || !draft.icon;
      context.encapIconBadge.title = draft.icon
        ? t('显示在图标右上角的角标，最多 4 个字符')
        : t('请先选择图标');
    }
    if (context.iconPicker) {
      context.iconPicker.setValue(draft.icon || null, draft.iconBadge || null);
    }
    context.encapReadonly.hidden = !readOnly;
    context.encapAnnotate.hidden = structureLocked;
    context.encapAnnotate.classList.toggle('active', !structureLocked && context.app.mode === 'annotate');
    context.encapSave.hidden = !metadataEditable;
    if (context.encapClose) {
      if (draft.parent) {
        context.encapClose.title = t('返回上一层封装');
        context.encapClose.setAttribute('aria-label', t('返回上一层封装'));
      } else {
        context.encapClose.title = readOnly ? t('关闭封装详情') : t('关闭封装工作台；有修改时会提示保存');
        context.encapClose.setAttribute('aria-label', readOnly ? t('关闭封装详情') : t('关闭封装工作台'));
      }
    }
    if (context.encapCopy) {
      const canEditSession = !context.session || context.session.canEdit();
      const copyBlockedReason = draft.parent
        ? t('请返回主图纸后再另存为新元件')
        : (!canEditSession ? t('当前页面没有编辑权') : null);
      context.encapCopy.hidden = Boolean(draft.inspection);
      context.encapCopy.disabled = Boolean(draft.inspection || copyBlockedReason);
      context.encapCopy.title = copyBlockedReason || t('另存为新元件并切换到编辑');
    }
    const blockedReason = draft.editBlockedReason ? t(draft.editBlockedReason) : t('当前不能编辑该定义');
    context.encapEdit.hidden = Boolean(draft.inspection) || !readOnly || !draft.definitionId;
    context.encapEdit.disabled = Boolean(draft.inspection) || (readOnly && !draft.canEditDefinition);
    context.encapEdit.title = readOnly && !draft.canEditDefinition
      ? blockedReason
      : draft.metadataOnly
        ? t('受限编辑：只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局')
        : t('进入编辑模式');
    if (draft.inspection) {
      const path = draft.inspection.path.join(' / ');
      context.encapHint.textContent = draft.inspection.kind === 'outer-feedback'
        ? t('内部当前稳定，振荡反馈在上一层；OUT 为内部已提交状态。现场只读，IN 已冻结，不能编辑或保存；可右键红色封装“详细”继续逐层定位。实例路径：{path}。', { path })
        : t('显示本次内部振荡尝试；OUT 为现场值，尚未向上一层提交。现场只读，IN 已冻结，不能编辑或保存；可右键红色封装“详细”继续逐层定位。实例路径：{path}。', { path });
    } else if (readOnly) {
      context.encapHint.textContent = draft.canEditDefinition
        ? draft.metadataOnly
          ? t('只读查看；该定义正被引用，点击“编辑”只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局；内部电路与管脚保持锁定。')
          : t('只读查看；可在“测试”区临时切换 IN 观察 OUT，不会保存；点击“编辑”可修改定义。')
        : t('只读查看；可在“测试”区临时切换 IN 观察 OUT，不会保存；{reason}。', { reason: blockedReason });
    } else if (draft.metadataOnly) {
      context.encapHint.textContent = t('该定义正在使用中，只能修改名称、图标、角标、使用说明、net 染色，或调整操作面板布局；内部电路、管脚、尺寸与初态已锁定。');
    } else {
      context.encapHint.textContent = t('画内部电路；切到“测试”可切换 IN 并查看 OUT。保存时会把所有 IN 归零并重新求值，保留内部非零记忆。');
    }
    if (context.app.selection.kind === 'port' &&
        !(draft.ports || []).some(function (port) { return port.id === context.app.selection.id; })) {
      context.app.selection = { kind: null, id: null };
    }
    syncDraftPortButtons();
    renderDraftPorts();
    renderDraftTestPins();
    renderDraftReferences();
    context.renderDraftPreview();
    syncSideTabsTop();
  }

  function refreshDraftUI() {
    renderedTestDraft = null;
    renderedTestLayout = null;
    renderedReferenceDraft = null;
    renderedReferenceKey = null;
    if (context.iconPicker) context.iconPicker.refreshLocale?.();
    syncDraftPanel();
  }

  return { refreshDraftUI, renderDraftTestPins, revealDraftPort, syncDraftPanel, syncDraftPortButtons, syncDraftPortSelectionHighlight, syncSideTabsTop, syncWorkbenchCrumb, syncWorkbenchHeading };
}
