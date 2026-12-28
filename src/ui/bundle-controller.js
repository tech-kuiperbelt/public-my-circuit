// 导入导出编排：文件读取/下载、导出/导入对话框、Session 调用与结果提示。
// 纯数据规则在 src/core/bundle.js；本模块只处理浏览器交互。
import {
  MAX_BUNDLE_BYTES,
  buildExportBundle,
  collectImportDefinitionScope,
  countState,
  parseBundle,
  previewExportDefinitionScope
} from '../core/bundle.js';
import { createBundleDefinitionSelection } from './bundle-definition-options.js';
import { draftDisplayName, draftHasChanges, mainWorkspace } from './encapsulation-model.js';
import { LIBRARY_SCHEMA_VERSION, SESSION_SCHEMA_VERSION } from './session-store.js';
import { t } from './i18n.js';

const EXPORT_SUFFIX = '.json';
const EXPORT_SELECTION_KEY = 'my-circuit.exportDefinitionIds.v1';

function loadExportSelection() {
  try {
    const ids = JSON.parse(globalThis.localStorage.getItem(EXPORT_SELECTION_KEY));
    return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? ids : null;
  } catch {
    return null;
  }
}

function readFileText(file) {
  if (file && typeof file.text === 'function') {
    return file.text();
  }
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { reject(reader.error || new Error('read failed')); };
    reader.readAsText(file);
  });
}

function formatCounts(counts) {
  return t('元件 {components}，导线 {wires}，分组框 {frames}', counts);
}

function formatReferrer(referrer) {
  if (!referrer) {
    return t('导入内容');
  }
  if (referrer.kind === 'drawing') {
    return t('主图纸');
  }
  if (referrer.kind === 'definition') {
    return t('定义「{name}」', { name: referrer.name || referrer.id || '?' });
  }
  return t('导入内容');
}

function formatError(result) {
  if (!result) {
    return t('未知错误');
  }
  switch (result.reason) {
    case 'INVALID_JSON':
      return t('文件不是有效的 JSON。');
    case 'INVALID_BUNDLE':
      return t('文件结构不完整，不是有效的 my-circuit 导出文件。');
    case 'INVALID_FORMAT':
      return t('文件格式不正确，不是 my-circuit 导出文件。');
    case 'UNSUPPORTED_VERSION':
      return t('文件版本不兼容：{detail}（当前支持 1、2、3）。', { detail: result.detail || t('未知') });
    case 'INITIAL_TOO_LARGE':
      return t('所选元件展开后的初态超过 100 MiB，请减少所选元件。');
    case 'INVALID_DRAWING':
      return t('文件中的主图纸结构无效：{detail}', { detail: result.detail || t('未知') });
    case 'INVALID_DEFINITIONS':
      return t('文件中的自定义元件结构无效：{detail}', { detail: result.detail || t('未知') });
    case 'NOTHING_SELECTED':
      return t('请至少选择主图纸或自定义元件。');
    case 'MISSING_DEFINITION':
      return result.referrer
        ? t('缺少定义「{id}」，文件不完整。（被{referrer}使用）', {
          id: result.detail || '?',
          referrer: formatReferrer(result.referrer)
        })
        : t('缺少定义「{id}」，文件不完整。', { id: result.detail || '?' });
    case 'CONFLICT_REQUIRED': {
      const conflict = result.conflict || {};
      const type = conflict.conflictKind === 'NAME' ? t('名称冲突') : t('内容冲突');
      return t('定义「{name}」{type}，且被{referrer}使用，已取消导入。', {
        name: conflict.name || conflict.id || '?',
        type,
        referrer: formatReferrer(result.referrer)
      });
    }
    case 'DEFINITION_INVALID': {
      const definition = result.definition || {};
      return t('定义「{name}」校验失败：{detail}', {
        name: definition.name || definition.id || '?',
        detail: result.detail || t('未知错误')
      });
    }
    case 'RECURSIVE_DEFINITION':
      return t('定义存在循环引用：{detail}', { detail: result.detail || t('未知') });
    case 'DRAWING_INVALID': {
      if (result.errorCode === 'SOURCE_WIRE_CONFLICT' && result.errorParams) {
        const p = result.errorParams;
        const ids = p.wireIds.join(t('、'));
        const wires = p.wireCount > 3 ? t('{ids} 等 {count} 条', { ids, count: p.wireCount }) : ids;
        const detail = t('文件中的元件 {componentId}（{componentType}，格坐标 {cx}, {cy}）与导线 {wires} 重叠，请移开元件或调整导线后重新导出。', {
          componentId: p.componentId,
          componentType: p.componentType,
          cx: p.cx,
          cy: p.cy,
          wires
        });
        return t('主图纸结构或求值无效：{detail}', { detail });
      }
      return t('主图纸结构或求值无效：{detail}', { detail: result.detail || t('未知') });
    }
    case 'DRAWING_COMPONENTS_OVERLAP':
      return t('主图纸内部元件重叠：{detail}', { detail: result.detail || t('未知') });
    case 'NO_FREE_AREA':
      return t('找不到足够的主图纸空白区域，未导入任何内容。');
    case 'READ_ONLY':
      return t('当前页面没有编辑权，不能导入。');
    case 'NOT_OWNER':
      return t('编辑权已被其他页面接管，导入未保存。');
    case 'REVISION':
      return t('主图纸或元件库已被其他页面修改，请重试。');
    case 'SESSION_FLUSH_FAILED':
      return t('主图纸保存失败，请先处理。');
    case 'INCOMPATIBLE_LIBRARY':
    case 'INCOMPATIBLE_SESSION':
    case 'CORRUPT_LIBRARY':
    case 'CORRUPT_SESSION':
      return t('本地数据不可用，导入未执行。');
    default:
      if (result.error) {
        return t('{name}：{message}', {
          name: result.error.name || t('错误'),
          message: result.error.message || t('未知错误')
        });
      }
      return result.detail || result.reason || t('操作失败');
  }
}

function timestampName() {
  const date = new Date();
  const pad = value => String(value).padStart(2, '0');
  return 'my-circuit-' + date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) +
    '-' + pad(date.getHours()) + pad(date.getMinutes()) + EXPORT_SUFFIX;
}

export function createBundleController(options) {
  const app = options.app;
  const session = options.session;
  const dialog = options.dialog;
  const toast = options.toast;
  const fileInput = options.fileInput;
  let busy = false;
  let unsavedSelection = null;

  function rememberExportSelection(ids) {
    try {
      globalThis.localStorage.setItem(EXPORT_SELECTION_KEY, JSON.stringify(ids));
      unsavedSelection = null;
    } catch {
      // 禁用存储或超出配额时，本页仍记住最近一次导出。
      unsavedSelection = ids;
    }
  }

  function sessionReady() {
    return Boolean(session && session.getStatus && session.getStatus().ready);
  }

  function canImport() {
    if (!sessionReady()) {
      toast.show(t('Session 尚未就绪'));
      return false;
    }
    if (app.draft) {
      toast.show(app.draft.readOnly ? t('请先关闭封装详情') : t('请先保存或取消封装编辑'));
      return false;
    }
    if (!session.canEdit()) {
      toast.show(t('当前页面没有编辑权，不能导入'));
      return false;
    }
    return true;
  }

  function downloadJson(bundle, filename) {
    const text = JSON.stringify(bundle);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  async function exportBundle() {
    if (busy) {
      return;
    }
    if (!sessionReady()) {
      toast.show(t('Session 尚未就绪'));
      return;
    }
    if (app.draft && options.isDraftSaving()) {
      toast.show(t('正在保存，请稍后再试'));
      return;
    }
    for (let draft = app.draft; draft; draft = draft.parent) {
      if (!draftHasChanges(draft)) continue;
      toast.show(draft === app.draft
        ? t('请先保存当前元件')
        : t('请先保存父级元件「{name}」', { name: draftDisplayName(draft) }));
      return;
    }
    const library = session.getLibrary();
    const definitions = library && library.definitions ? library.definitions : {};
    const state = mainWorkspace(app).state;
    const drawingCounts = countState(state);
    const drawingTotal = drawingCounts.components + drawingCounts.wires + drawingCounts.frames;
    const definitionCount = Object.keys(definitions).length;
    if (drawingTotal === 0 && definitionCount === 0) {
      toast.show(t('没有可导出的内容'));
      return;
    }
    const defaultFilename = timestampName();
    const exportDefinitions = createBundleDefinitionSelection({
      mode: 'export',
      initialIds: unsavedSelection ?? loadExportSelection(),
      definitions,
      resolveSelection: (drawing, definitionIds) =>
        previewExportDefinitionScope(drawing ? state : null, library, definitionIds)
    });
    const selection = await dialog.checks({
      title: t('导出'),
      message: t('选择要写入文件的内容。'),
      options: [
        {
          id: 'drawing',
          label: t('主图纸'),
          description: drawingTotal > 0 ? formatCounts(drawingCounts) : t('当前主图纸为空'),
          checked: drawingTotal > 0
        },
        {
          id: 'definitions',
          label: t('自定义元件'),
          description: definitionCount > 0 ? t('共 {count} 个定义', { count: definitionCount }) : t('当前没有自定义元件'),
          checked: exportDefinitions.getSelectedIds().length > 0,
          disabled: definitionCount === 0
        }
      ],
      setupOptions: exportDefinitions.setupOptions,
      field: { label: t('文件名'), value: defaultFilename },
      confirmLabel: t('导出'),
      cancelLabel: t('取消')
    });
    if (!selection) {
      return;
    }
    const { selected, value } = selection;
    const includeDrawing = selected.indexOf('drawing') !== -1;
    // 只记显式选择，自动依赖由当前主图纸和元件引用重新计算。
    const definitionIds = exportDefinitions.getSelectedIds();
    const built = buildExportBundle({
      library,
      state: mainWorkspace(app).state,
      includeDrawing,
      definitionIds,
      now: function () { return new Date().toISOString(); },
      schema: { session: SESSION_SCHEMA_VERSION, library: LIBRARY_SCHEMA_VERSION }
    });
    if (!built.ok) {
      await dialog.confirm({
        title: t('无法导出'),
        message: formatError(built),
        confirmLabel: t('知道了'),
        hideCancel: true
      });
      return;
    }
    const filename = value.trim() || defaultFilename;
    try {
      downloadJson(built.bundle, /\.json$/i.test(filename) ? filename : filename + EXPORT_SUFFIX);
      if (definitionCount > 0) rememberExportSelection(definitionIds);
      toast.show(t('已导出文件'));
    } catch (error) {
      await dialog.confirm({
        title: t('无法导出'),
        message: t('浏览器拒绝下载文件：{error}', { error: error && error.message || error }),
        confirmLabel: t('知道了'),
        hideCancel: true
      });
    }
  }

  function openImportPicker() {
    if (busy || !canImport()) {
      return;
    }
    if (!fileInput) {
      toast.show(t('文件选择不可用'));
      return;
    }
    fileInput.value = '';
    fileInput.click();
  }

  async function handleFile(file) {
    if (busy || !file || !canImport()) {
      return;
    }
    if (file.size > MAX_BUNDLE_BYTES) {
      await dialog.confirm({
        title: t('无法导入'),
        message: t('文件过大（超过 {mb} MB）。', { mb: Math.round(MAX_BUNDLE_BYTES / 1024 / 1024) }),
        confirmLabel: t('知道了'),
        hideCancel: true
      });
      return;
    }
    let text;
    try {
      text = await readFileText(file);
    } catch (error) {
      await dialog.confirm({
        title: t('无法读取文件'),
        message: String(error && error.message || error),
        confirmLabel: t('知道了'),
        hideCancel: true
      });
      return;
    }
    const inspected = parseBundle(text);
    if (!inspected.ok) {
      await dialog.confirm({
        title: t('无法导入'),
        message: formatError(inspected),
        confirmLabel: t('知道了'),
        hideCancel: true
      });
      return;
    }
    const bundle = inspected.bundle;
    const drawingCounts = bundle.drawing && bundle.drawing.state
      ? countState(bundle.drawing.state)
      : { components: 0, wires: 0, frames: 0 };
    const drawingTotal = drawingCounts.components + drawingCounts.wires + drawingCounts.frames;
    const definitionCount = Object.keys(bundle.definitions || {}).length;
    const availableDrawing = Boolean(bundle.drawing && bundle.drawing.state);
    const availableDefinitions = definitionCount > 0;
    if (!availableDrawing && !availableDefinitions) {
      toast.show(t('文件中没有可导入的内容'));
      return;
    }

    let lastError = '';
    let includeDrawing = availableDrawing;
    const tabLabel = file.name.replace(/(?:\.mycircuit)?\.json$/i, '').trim() || t('导入元件');
    const importDefinitions = createBundleDefinitionSelection({
      mode: 'import',
      definitions: bundle.definitions,
      resolveSelection: (drawing, definitionIds) => collectImportDefinitionScope(
        bundle, session.getLibrary(), { drawing, definitionIds })
    });
    for (;;) {
      const defSummary = !availableDefinitions
        ? t('无')
        : (bundle.includes && bundle.includes.definitions === 'used'
          ? t('{count} 个（按导出范围附带）', { count: definitionCount })
          : t('{count} 个', { count: definitionCount }));
      const fileDescription = [
        file.name,
        t('主图纸：{summary}', { summary: availableDrawing ? formatCounts(drawingCounts) : t('无') }),
        t('自定义元件：{summary}', { summary: defSummary })
      ].join('\n');
      const selected = await dialog.checks({
        title: t('导入'),
        message: fileDescription + (lastError ? '\n\n' + lastError : ''),
        options: [
          {
            id: 'drawing',
            label: t('主图纸'),
            description: availableDrawing
              ? (drawingTotal > 0 ? t('导入到当前图纸的空白区域，不覆盖现有内容') : t('文件主图纸为空'))
              : t('文件不含主图纸'),
            checked: includeDrawing,
            disabled: !availableDrawing
          },
          {
            id: 'definitions',
            label: t('自定义元件'),
            description: availableDefinitions
              ? t('导入不冲突的定义；被引用且冲突时整次取消')
              : t('文件不含自定义元件'),
            checked: availableDefinitions,
            disabled: !availableDefinitions
          }
        ],
        setupOptions: importDefinitions.setupOptions,
        confirmLabel: t('导入'),
        cancelLabel: t('取消')
      });
      if (!selected || selected.length === 0) {
        return;
      }
      includeDrawing = selected.includes('drawing');
      const selection = { drawing: includeDrawing, definitionIds: importDefinitions.getSelectedIds() };
      busy = true;
      let result;
      try {
        result = await session.importBundle(bundle, selection, { tabLabel });
      } catch (error) {
        result = {
          ok: false,
          reason: 'IMPORT_FAILED',
          detail: String(error && error.message || error)
        };
      } finally {
        busy = false;
      }
      if (!result.ok) {
        lastError = t('导入未完成：{error}', { error: formatError(result) });
        continue;
      }
      if (result.focusBounds && typeof app.centerOnBounds === 'function') {
        app.centerOnBounds(result.focusBounds);
      }
      await showResult(result);
      return;
    }
  }

  async function showResult(result) {
    const lines = [];
    if (result.noop) {
      lines.push(t('没有需要导入的内容。'));
    } else {
      if (result.addedDefinitionIds && result.addedDefinitionIds.length > 0) {
        lines.push(t('新增自定义元件：{count} 个（已加入元件箱）', { count: result.addedDefinitionIds.length }));
      }
      if (result.identicalDefinitionIds && result.identicalDefinitionIds.length > 0) {
        lines.push(t('已存在、未重复导入：{count} 个', { count: result.identicalDefinitionIds.length }));
      }
      if (result.drawing) {
        lines.push(t('主图纸已导入，并放置在当前图纸的空白区域。'));
      } else if (result.drawingEmpty) {
        lines.push(t('文件主图纸为空，未改动当前主图纸。'));
      }
    }
    if (result.skippedDefinitions && result.skippedDefinitions.length > 0) {
      lines.push(t('跳过冲突定义（未被引用）：{names}', {
        names: result.skippedDefinitions.map(function (item) { return item.name; }).join(t('、'))
      }));
    }
    if (lines.length === 0) {
      toast.show(t('导入完成'));
      return;
    }
    const shouldShow = lines.length > 1 ||
      (result.skippedDefinitions && result.skippedDefinitions.length > 0) ||
      result.noop;
    if (!shouldShow) {
      toast.show(lines[0]);
      return;
    }
    await dialog.confirm({
      title: t('导入完成'),
      message: lines.join('\n'),
      confirmLabel: t('知道了'),
      hideCancel: true
    });
  }

  return { exportBundle, openImportPicker, handleFile };
}
