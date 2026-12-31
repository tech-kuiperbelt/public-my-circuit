import {
  ROM_BYTE_COUNT,
  ROM_DEFAULT_DATA,
  ROM_NOTE_MAX_LENGTH,
  deleteRomRows,
  formatByteBin,
  formatByteHex,
  formatRomText,
  insertRomRows,
  normalizeRomNotes,
  parseRomText,
  romByteAt,
  setRomByte
} from '../core/rom.js';
import { t } from './i18n.js';

const ROM_PARSE_ERROR_KEYS = {
  ROM_TEXT_NOT_STRING: 'ROM 文本必须是字符串',
  ROM_INVALID_ADDRESS: '第 {lineNo} 行地址格式无效：{token}',
  ROM_ADDRESS_OUT_OF_RANGE: '第 {lineNo} 行地址超出范围（0-255）：{token}',
  ROM_MISSING_DATA: '第 {lineNo} 行缺少数据字节',
  ROM_OVERFLOW: '第 {lineNo} 行数据超出 256 字节容量上限',
  ROM_INVALID_DATA: '第 {lineNo} 行数据格式无效：{token}',
  ROM_VALUE_OUT_OF_RANGE: '第 {lineNo} 行地址或数据超出范围（0-255）：{token}'
};

function formatRomParseError(parsed) {
  if (parsed?.errorCode && ROM_PARSE_ERROR_KEYS[parsed.errorCode]) {
    return t(ROM_PARSE_ERROR_KEYS[parsed.errorCode], parsed.errorParams);
  }
  return parsed?.error || t('导入格式无效');
}

const STYLE = `
.rom-windows{position:fixed;inset:0;pointer-events:none;z-index:40}
.rom-window{position:absolute;pointer-events:auto;width:640px;height:560px;max-width:calc(100vw - 18px);max-height:calc(100dvh - 18px);display:flex;flex-direction:column;background:var(--ui-panel, #141920);color:var(--ui-text, #e8eff6);border:1px solid var(--ui-edge, #485869);border-radius:8px;box-shadow:0 10px 34px var(--ui-shadow, #000a);font:15px/1.4 system-ui,-apple-system,sans-serif;overflow:hidden}
.rom-window header{display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--ui-control, #1e2733);border-bottom:1px solid var(--ui-border, #303d4d);cursor:move;touch-action:none;user-select:none;flex:none}
.rom-window header strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px}
.rom-live-badge{flex:none;font:bold 15px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--ui-accent-text, #ffd166);background:var(--ui-panel, #10161d);border:1px solid var(--ui-edge, #3c4d61);border-radius:4px;padding:3px 9px;white-space:nowrap}
.rom-window header button{background:transparent;border:0;color:inherit;font-size:24px;line-height:1;cursor:pointer;padding:0 5px;flex:none}
.rom-window header button:hover{color:var(--ui-focus, #fff)}
.rom-toolbar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--ui-control, #1e2733);border-bottom:1px solid var(--ui-border, #2b3746);flex:none;flex-wrap:wrap}
.rom-toolbar button,.rom-import-actions button{font:14px system-ui,-apple-system,sans-serif;color:var(--ui-text, #e4ecf4);background:var(--ui-control, #263242);border:1px solid var(--ui-edge, #485869);border-radius:5px;padding:5px 11px;cursor:pointer}
.rom-toolbar button:hover:enabled,.rom-import-actions button:hover:enabled{filter:brightness(1.2)}
.rom-toolbar .rom-follow[aria-pressed=true]{background:#295579;border-color:var(--ui-focus, #76b6ec);color:#fff}
.rom-toolbar .rom-clear:hover:enabled,.rom-toolbar .rom-delete:hover:enabled{background:#4f262a;border-color:#a24d54;color:#fff}
.rom-toolbar .rom-sel-clear{background:var(--ui-selected, #1d3550);border-color:var(--ui-focus, #58a6ff);color:var(--ui-link, #cfe7ff)}
.rom-toolbar .rom-sel-clear[hidden]{display:none}
.rom-status{margin-left:auto;font-size:13.5px;color:var(--ui-success, #93d6a9);white-space:nowrap}
.rom-status:empty{display:none}
.rom-import-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;background:var(--ui-panel, #10151c);border-bottom:1px solid var(--ui-border, #2b3746);flex:none}
.rom-import-panel[hidden]{display:none}
.rom-import-text{width:100%;box-sizing:border-box;min-height:110px;resize:vertical;background:var(--ui-panel, #0c1016);color:var(--ui-text, #e6edf5);border:1px solid var(--ui-edge, #3d4d60);border-radius:5px;padding:8px 10px;font:14.5px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.rom-import-actions{display:flex;align-items:center;gap:8px}
.rom-import-actions .rom-import-apply{background:#226854;border-color:#459f81;color:#fff}
.rom-import-error{display:block;color:var(--ui-accent-text, #f7be80);font-size:13.5px}
.rom-import-error:empty{display:none}
.rom-columns,.rom-row{display:grid;grid-template-columns:20px 36px 92px 176px 46px minmax(0,1fr);align-items:center;gap:8px;padding:0 12px}
.rom-columns{padding-top:6px;padding-bottom:6px;background:var(--ui-control, #18202a);border-bottom:1px solid var(--ui-border, #2b3746);color:var(--ui-secondary, #a5b6c9);font:600 13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;user-select:none;flex:none}
.rom-rows{flex:1;overflow-y:auto;overflow-x:hidden;font:15px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.rom-row{height:30px;border-bottom:1px solid var(--ui-border, #1c242e);position:relative}
.rom-row:nth-child(even){background:var(--ui-canvas, #161c24)}
.rom-row.is-selected{background:rgba(74,158,255,0.22);box-shadow:inset 3px 0 0 var(--ui-focus, #58a6ff)}
.rom-row:hover{background:rgba(118,182,236,0.11);outline:1.5px solid var(--ui-focus, #6cb4ee);outline-offset:-1.5px;z-index:1}
.rom-row.is-selected:hover{background:rgba(74,158,255,0.30);outline:1.5px solid var(--ui-focus, #6cb4ee);outline-offset:-1.5px;z-index:1}
.rom-row.is-active{background:rgba(255,209,102,0.16);box-shadow:inset 3px 0 0 var(--ui-accent-text, #ffd166)}
.rom-row.is-active.is-selected{background:rgba(155,190,185,0.26);box-shadow:inset 3px 0 0 var(--ui-accent-text, #ffd166)}
.rom-row.is-active:hover{background:rgba(255,209,102,0.22);outline:1.5px solid var(--ui-focus, #6cb4ee);outline-offset:-1.5px;z-index:1}
.rom-arrow{color:var(--ui-accent-text, #ffd166);font-size:14px;text-align:center;user-select:none;cursor:pointer}
.rom-addr-hex{color:var(--ui-text, #b6c8dc);font-weight:600;user-select:none;cursor:pointer}
.rom-row.is-active .rom-addr-hex{color:var(--ui-accent-text, #ffd166)}
.rom-addr-bin{color:var(--ui-secondary, #91a4ba);user-select:none;cursor:pointer}
.rom-row.is-active .rom-addr-bin{color:var(--ui-accent-text, #ffe08a)}
.rom-data-bin{display:flex;align-items:center;gap:2px}
.rom-bit{width:18px;height:24px;padding:0;border:1px solid var(--ui-edge, #2e3b4c);border-radius:3px;background:var(--ui-panel, #0e1319);color:var(--ui-secondary, #7f93a8);font:600 14px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;cursor:pointer;display:flex;align-items:center;justify-content:center;user-select:none}
.rom-bit[data-bit="4"]{margin-right:12px}
.rom-bit[aria-pressed="true"]{background:var(--ui-highlight-strong, #224c6b);border-color:var(--ui-focus, #6cb4ee);color:var(--ui-accent-text, #ffd166)}
.rom-bit:hover:enabled{border-color:var(--ui-focus, #93c5fd);filter:brightness(1.18)}
.rom-row input{box-sizing:border-box;width:100%;height:25px;padding:1px 6px;background:var(--ui-panel, #0e1319);color:var(--ui-text, #eef4fa);border:1px solid var(--ui-edge, #2e3b4c);border-radius:3px;font:inherit;outline:none}
.rom-row input:focus{border-color:var(--ui-focus, #76b6ec);background:var(--ui-panel, #0a0f15)}
.rom-row input.rom-data-hex{text-align:center;text-transform:uppercase}
.rom-row input.rom-note{font-family:system-ui,-apple-system,sans-serif;color:var(--ui-text, #cddae8)}
.rom-window :disabled{opacity:.55;cursor:default}
`;

const HEX_FULL_RE = /^[0-9a-fA-F]{2}$/;
const HEX_PARTIAL_RE = /^[0-9a-fA-F]{1,2}$/;
const CANONICAL_ROW_RE = /^([0-9a-fA-F]{2})\s+([01]{8})\s+([01]{8})\s+([0-9a-fA-F]{2})(?:\s+(.*))?$/;
const BIN_PAIR_ROW_RE = /^([01]{8})\s+([01]{8})(?:\s+(.*))?$/;
const ADDR_COLON_ROW_RE = /^(?:0[xX])?([0-9a-fA-F]{1,2}):\s+([01]{8}|(?:0[xX])?[0-9a-fA-F]{2})(?:\s+(.*))?$/;
const SEQ_TOKEN_ROW_RE = /^([01]{8}|(?:0[xX])?[0-9a-fA-F]{2})(?:\s+(.*))?$/;

function parseByteToken(token) {
  if (/^[01]{8}$/.test(token)) return parseInt(token, 2);
  if (/^(?:0[xX])?[0-9a-fA-F]{2}$/.test(token)) {
    return parseInt(token.startsWith('0x') || token.startsWith('0X') ? token.slice(2) : token, 16);
  }
  return -1;
}

function cleanCanonicalNote(raw) {
  if (!raw) return '';
  return String(raw).replace(/[\r\n]+/g, ' ').trim().slice(0, ROM_NOTE_MAX_LENGTH).trim();
}

function cleanPastedNote(raw) {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:--|\/\/|#|;)\s*/, '').trim();
  return text.replace(/[\r\n]+/g, ' ').slice(0, ROM_NOTE_MAX_LENGTH).trim();
}

function formatRomSliceText(data, notes, start, end) {
  const lines = [];
  for (let addr = start; addr <= end; addr += 1) {
    const byte = romByteAt(data, addr);
    const note = notes && typeof notes[String(addr)] === 'string' ? notes[String(addr)] : '';
    const base = `${formatByteHex(addr)}  ${formatByteBin(addr)}  ${formatByteBin(byte)}  ${formatByteHex(byte)}`;
    lines.push(note ? `${base}  ${note}` : base);
  }
  return lines.join('\n');
}

function parsePasteSlice(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const rows = [];
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('--') || line.startsWith(';')) continue;
    let m = CANONICAL_ROW_RE.exec(line);
    if (m) {
      rows.push({ byte: parseInt(m[4], 16), note: cleanCanonicalNote(m[5]) });
      continue;
    }
    m = BIN_PAIR_ROW_RE.exec(line);
    if (m) {
      rows.push({ byte: parseInt(m[2], 2), note: cleanPastedNote(m[3]) });
      continue;
    }
    m = ADDR_COLON_ROW_RE.exec(line);
    if (m) {
      const byte = parseByteToken(m[2]);
      if (byte >= 0) {
        rows.push({ byte, note: cleanPastedNote(m[3]) });
        continue;
      }
    }
    // Check if the line is a pure multi-byte hex/bin list (e.g., "00 1A 2B FF")
    const stripped = line.replace(/(?:--|\/\/|#|;).*$/, '').trim();
    const tokens = stripped.split(/[\s,]+/).filter(Boolean);
    if (tokens.length > 1 && tokens.every(tok => parseByteToken(tok) >= 0)) {
      for (const tok of tokens) {
        rows.push({ byte: parseByteToken(tok), note: '' });
      }
      continue;
    }
    m = SEQ_TOKEN_ROW_RE.exec(line);
    if (m) {
      const byte = parseByteToken(m[1]);
      if (byte >= 0) {
        rows.push({ byte, note: cleanPastedNote(m[2]) });
        continue;
      }
    }
    return null;
  }
  return rows.length > 0 ? rows : null;
}

function readClipboardText() {
  if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
    return navigator.clipboard.readText().catch(() => '');
  }
  return Promise.resolve('');
}

function setText(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

export function readRomAddress(evaluation, id) {
  const pv = evaluation && evaluation.pinValue;
  if (!pv) return 0;
  let addr = 0;
  for (let i = 0; i < 8; i += 1) {
    if (pv[id + ':a' + i] === 1) addr |= (1 << i);
  }
  return addr;
}

function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadRomTextFile(filename, text) {
  const blob = new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function romExportFilename(titleText, id) {
  const base = String(titleText || id || 'rom')
    .replace(/^ROM\s*·\s*/i, '')
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
    .replace(/^_+|_+$/g, '') || id || 'rom';
  return `rom-${base}.txt`;
}

export const ROM_ADDR_SAMPLE_WINDOW_MS = 1000;

export function createRomWindows({ onChange, onWindowStateChange, addrSampleWindowMs = ROM_ADDR_SAMPLE_WINDOW_MS } = {}) {
  const sampleWindowMs = Number.isFinite(addrSampleWindowMs) && addrSampleWindowMs >= 0
    ? addrSampleWindowMs
    : ROM_ADDR_SAMPLE_WINDOW_MS;
  const layer = document.createElement('div');
  layer.className = 'rom-windows';
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  document.body.appendChild(layer);

  const windows = new Map();
  let dragging = null;
  let selecting = null;
  let copiedSlice = null;
  let order = 0;

  function selectedRange(win) {
    if (win.selAnchor < 0 || win.selFocus < 0) return null;
    const start = Math.min(win.selAnchor, win.selFocus);
    const end = Math.max(win.selAnchor, win.selFocus);
    return { start, end, count: end - start + 1 };
  }

  function updateSelectionUi(win) {
    const range = selectedRange(win);
    for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
      const selected = Boolean(range && i >= range.start && i <= range.end);
      win.rows[i].el.classList.toggle('is-selected', selected);
    }
    if (range) {
      win.selClearBtn.hidden = false;
      setText(win.selClearBtn, t('已选 {count} 行 ×', { count: range.count }));
      setText(win.copyBtn, t('复制({count}行)', { count: range.count }));
      setText(win.insertBtn, t('插入({count}行)', { count: range.count }));
      setText(win.deleteBtn, t('删除({count}行)', { count: range.count }));
      setText(win.clearBtn, t('清零({count}行)', { count: range.count }));
    } else {
      win.selClearBtn.hidden = true;
      setText(win.copyBtn, t('复制'));
      setText(win.insertBtn, t('插入行'));
      setText(win.deleteBtn, t('删除行'));
      setText(win.clearBtn, t('清零'));
    }
  }

  function applyWinLocale(win) {
    win.closeBtn.setAttribute('aria-label', t('关闭'));
    setText(win.followBtn, t('跟随地址'));
    setText(win.importToggleBtn, t('导入'));
    setText(win.exportBtn, t('导出'));
    setText(win.selectAllBtn, t('全选'));
    setText(win.pasteBtn, t('粘贴'));
    win.insertBtn.title = t('在选中行前插入空行，后续行下移');
    win.deleteBtn.title = t('删除选中行，后续行上移');
    win.selClearBtn.title = t('取消行选择');
    win.importText.placeholder = t('支持：0E 70 NOT / 0E: 70 / 00001110 01110000 NOT / Hex 列表');
    setText(win.importApplyBtn, t('应用'));
    setText(win.importFileBtn, t('从文件读取…'));
    setText(win.importCancelBtn, t('取消'));
    setText(win.colAddrBin, t('地址(BIN)'));
    setText(win.colDataBin, t('数据(BIN)'));
    setText(win.colNote, t('注释'));
    for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
      const addrHex = formatByteHex(i);
      const row = win.rows[i];
      row.addrHex.title = t('地址 {dec} (0x{hex})', { dec: i, hex: addrHex });
      row.bin.setAttribute('aria-label', t('地址 {hex} 二进制', { hex: addrHex }));
      for (let b = 7; b >= 0; b -= 1) {
        row.bits[b].title = t('D{bit} (bit {bit}) · 点击切换 0/1', { bit: b });
        row.bits[b].setAttribute('aria-label', t('地址 {hex} D{bit}', { hex: addrHex, bit: b }));
      }
      row.hex.setAttribute('aria-label', t('地址 {hex} 十六进制', { hex: addrHex }));
      row.note.setAttribute('aria-label', t('地址 {hex} 注释', { hex: addrHex }));
    }
    updateSelectionUi(win);
  }

  function refreshLocale() {
    for (const win of windows.values()) applyWinLocale(win);
  }

  function setSelection(win, anchor, focus) {
    win.selAnchor = anchor;
    win.selFocus = focus;
    updateSelectionUi(win);
  }

  function clearSelection(win) {
    if (win.selAnchor < 0 && win.selFocus < 0) return;
    win.selAnchor = -1;
    win.selFocus = -1;
    updateSelectionUi(win);
  }

  function place(win, x, y) {
    win.x = Math.max(8, Math.min(x, window.innerWidth - win.element.offsetWidth - 8));
    win.y = Math.max(8, Math.min(y, window.innerHeight - win.element.offsetHeight - 8));
    win.element.style.left = win.x + 'px';
    win.element.style.top = win.y + 'px';
  }

  function clearAddrSampleTimer(win) {
    if (win.addrSampleTimer !== null) {
      clearTimeout(win.addrSampleTimer);
      win.addrSampleTimer = null;
    }
  }

  function updateLiveBadge(win, addr, data) {
    if (addr < 0) return;
    const byte = romByteAt(data, addr);
    setText(win.liveBadge, `${formatByteHex(addr)} → ${formatByteHex(byte)}`);
  }

  function applyActiveAddress(win, addr, data) {
    if (addr !== win.lastActiveAddr) {
      if (win.lastActiveAddr >= 0 && win.rows[win.lastActiveAddr]) {
        win.rows[win.lastActiveAddr].el.classList.remove('is-active');
        setText(win.rows[win.lastActiveAddr].arrow, '');
      }
      const activeRow = win.rows[addr];
      if (activeRow) {
        activeRow.el.classList.add('is-active');
        setText(activeRow.arrow, '▶');
        if (win.follow) {
          activeRow.el.scrollIntoView({ block: 'nearest' });
        }
      }
      win.lastActiveAddr = addr;
    }
    updateLiveBadge(win, addr, data);
  }

  function close(id) {
    const win = windows.get(id);
    if (!win) return;
    if (win.statusTimer) clearTimeout(win.statusTimer);
    clearAddrSampleTimer(win);
    if (dragging?.win === win) dragging = null;
    if (selecting?.win === win) selecting = null;
    windows.delete(id);
    win.element.remove();
    onWindowStateChange?.();
  }

  function closeAll() {
    for (const id of Array.from(windows.keys())) close(id);
  }

  function showStatus(win, text) {
    if (win.statusTimer) clearTimeout(win.statusTimer);
    setText(win.status, text);
    if (text) {
      win.statusTimer = setTimeout(() => {
        win.statusTimer = null;
        setText(win.status, '');
      }, 1500);
    }
  }

function syncRowBits(row, byte) {
  for (let b = 0; b < 8; b += 1) {
    const on = ((byte >>> b) & 1) === 1;
    const btn = row.bits[b];
    const label = on ? '1' : '0';
    if (btn.textContent !== label) btn.textContent = label;
    const pressed = on ? 'true' : 'false';
    if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
  }
}

  function revertRowInput(win, target, addr) {
    const byte = romByteAt(win.data, addr);
    if (target.classList.contains('rom-data-hex')) {
      target.value = formatByteHex(byte);
    } else if (target.classList.contains('rom-note')) {
      target.value = (win.notes && typeof win.notes[String(addr)] === 'string') ? win.notes[String(addr)] : '';
    }
  }

  function commitByte(win, addr, byte) {
    if (!win.editable || !windows.has(win.id)) return false;
    const nextData = setRomByte(win.data, addr, byte);
    if (nextData === win.data) return true;
    const ok = Boolean(onChange && onChange(win.id, { data: nextData }));
    if (ok) {
      win.data = nextData;
    }
    return ok;
  }

  function commitNote(win, addr, rawValue) {
    if (!win.editable || !windows.has(win.id)) return false;
    const cleaned = String(rawValue || '').replace(/[\r\n]+/g, ' ').trim().slice(0, ROM_NOTE_MAX_LENGTH).trim();
    const prev = (win.notes && typeof win.notes[String(addr)] === 'string') ? win.notes[String(addr)] : '';
    if (cleaned === prev) return true;
    const nextMap = win.notes ? { ...win.notes } : {};
    if (cleaned) {
      nextMap[String(addr)] = cleaned;
    } else {
      delete nextMap[String(addr)];
    }
    const normalized = normalizeRomNotes(nextMap);
    const ok = Boolean(onChange && onChange(win.id, { notes: normalized }));
    if (ok) {
      win.notes = normalized || null;
    }
    return ok;
  }

  function commitRowInput(win, target, { normalize = true } = {}) {
    const rowEl = target.closest('.rom-row');
    if (!rowEl) return;
    const addr = Number(rowEl.dataset.addr);
    if (!Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT) return;
    if (!win.editable) {
      revertRowInput(win, target, addr);
      return;
    }

    if (target.classList.contains('rom-data-hex')) {
      const val = target.value.trim();
      if (HEX_PARTIAL_RE.test(val)) {
        const padded = val.padStart(2, '0');
        const byte = parseInt(padded, 16);
        if (!commitByte(win, addr, byte)) {
          revertRowInput(win, target, addr);
        } else if (normalize) {
          target.value = formatByteHex(byte);
          const row = win.rows[addr];
          if (row) syncRowBits(row, byte);
        }
      } else {
        revertRowInput(win, target, addr);
      }
      return;
    }

    if (target.classList.contains('rom-note')) {
      if (!commitNote(win, addr, target.value)) {
        revertRowInput(win, target, addr);
      } else if (normalize) {
        target.value = (win.notes && typeof win.notes[String(addr)] === 'string') ? win.notes[String(addr)] : '';
      }
    }
  }

  function open(id, point) {
    const existing = windows.get(id);
    if (existing) {
      if (existing.z !== order) {
        existing.z = ++order;
        existing.element.style.zIndex = String(existing.z);
        onWindowStateChange?.();
      }
      return;
    }

    const element = document.createElement('section');
    element.className = 'rom-window';
    element.dataset.romId = id;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'false');
    element.tabIndex = -1;
    element.innerHTML = `
      <header>
        <strong class="rom-title"></strong>
        <span class="rom-live-badge">00 → 00</span>
        <button type="button" class="rom-close">×</button>
      </header>
      <div class="rom-toolbar">
        <button type="button" class="rom-follow" aria-pressed="true"></button>
        <button type="button" class="rom-import-toggle"></button>
        <button type="button" class="rom-export"></button>
        <button type="button" class="rom-select-all"></button>
        <button type="button" class="rom-copy"></button>
        <button type="button" class="rom-paste"></button>
        <button type="button" class="rom-insert"></button>
        <button type="button" class="rom-delete"></button>
        <button type="button" class="rom-clear"></button>
        <button type="button" class="rom-sel-clear" hidden></button>
        <span class="rom-status" role="status"></span>
      </div>
      <div class="rom-import-panel" hidden>
        <textarea class="rom-import-text" rows="5" spellcheck="false"></textarea>
        <div class="rom-import-actions">
          <button type="button" class="rom-import-apply"></button>
          <button type="button" class="rom-import-file"></button>
          <input type="file" class="rom-import-file-input" accept=".txt,.rom,.hex,text/plain" hidden>
          <button type="button" class="rom-import-cancel"></button>
        </div>
        <small class="rom-import-error" role="alert"></small>
      </div>
      <div class="rom-columns" aria-hidden="true">
        <span></span>
        <span>HEX</span>
        <span class="rom-col-addr-bin"></span>
        <span class="rom-col-data-bin"></span>
        <span>HEX</span>
        <span class="rom-col-note"></span>
      </div>
      <div class="rom-rows"></div>`;

    const find = selector => element.querySelector(selector);
    const rowsContainer = find('.rom-rows');
    const frag = document.createDocumentFragment();
    const rows = new Array(ROM_BYTE_COUNT);
    for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
      const addrHex = formatByteHex(i);
      const addrBin = formatByteBin(i);
      const rowEl = document.createElement('div');
      rowEl.className = 'rom-row';
      rowEl.dataset.addr = String(i);

      const arrow = document.createElement('span');
      arrow.className = 'rom-arrow';

      const hexSpan = document.createElement('span');
      hexSpan.className = 'rom-addr-hex';
      hexSpan.textContent = addrHex;

      const binSpan = document.createElement('span');
      binSpan.className = 'rom-addr-bin';
      binSpan.textContent = addrBin;

      const binGroup = document.createElement('div');
      binGroup.className = 'rom-data-bin';
      binGroup.setAttribute('role', 'group');
      const bits = new Array(8);
      for (let b = 7; b >= 0; b -= 1) {
        const bitBtn = document.createElement('button');
        bitBtn.type = 'button';
        bitBtn.className = 'rom-bit';
        bitBtn.dataset.bit = String(b);
        bitBtn.textContent = '0';
        bitBtn.setAttribute('aria-pressed', 'false');
        binGroup.appendChild(bitBtn);
        bits[b] = bitBtn;
      }

      const hexInput = document.createElement('input');
      hexInput.type = 'text';
      hexInput.className = 'rom-data-hex';
      hexInput.maxLength = 2;
      hexInput.spellcheck = false;
      hexInput.autocomplete = 'off';

      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.className = 'rom-note';
      noteInput.maxLength = ROM_NOTE_MAX_LENGTH;
      noteInput.spellcheck = false;
      noteInput.autocomplete = 'off';

      rowEl.append(arrow, hexSpan, binSpan, binGroup, hexInput, noteInput);
      frag.appendChild(rowEl);
      rows[i] = { el: rowEl, arrow, addrHex: hexSpan, bin: binGroup, bits, hex: hexInput, note: noteInput };
    }
    rowsContainer.appendChild(frag);

    const win = {
      id,
      element,
      title: find('.rom-title'),
      closeBtn: find('.rom-close'),
      liveBadge: find('.rom-live-badge'),
      followBtn: find('.rom-follow'),
      importToggleBtn: find('.rom-import-toggle'),
      exportBtn: find('.rom-export'),
      selectAllBtn: find('.rom-select-all'),
      copyBtn: find('.rom-copy'),
      pasteBtn: find('.rom-paste'),
      insertBtn: find('.rom-insert'),
      deleteBtn: find('.rom-delete'),
      clearBtn: find('.rom-clear'),
      selClearBtn: find('.rom-sel-clear'),
      status: find('.rom-status'),
      importPanel: find('.rom-import-panel'),
      importText: find('.rom-import-text'),
      importApplyBtn: find('.rom-import-apply'),
      importFileBtn: find('.rom-import-file'),
      importFileInput: find('.rom-import-file-input'),
      importCancelBtn: find('.rom-import-cancel'),
      importError: find('.rom-import-error'),
      colAddrBin: find('.rom-col-addr-bin'),
      colDataBin: find('.rom-col-data-bin'),
      colNote: find('.rom-col-note'),
      rowsContainer,
      rows,
      follow: true,
      editable: null,
      data: ROM_DEFAULT_DATA,
      notes: null,
      selAnchor: -1,
      selFocus: -1,
      lastActiveAddr: -1,
      latestAddr: -1,
      lastAddrSampleMs: -Infinity,
      addrSampleTimer: null,
      synced: false,
      statusTimer: null,
      x: 16,
      y: 16,
      z: 0,
      pendingScrollTop: null
    };
    applyWinLocale(win);

    find('.rom-close').addEventListener('click', () => close(id));

    element.addEventListener('pointerdown', event => {
      event.stopPropagation();
      if (win.z !== order) {
        win.z = ++order;
        element.style.zIndex = String(win.z);
        onWindowStateChange?.();
      }
    });

    find('header').addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button')) return;
      event.preventDefault();
      dragging = {
        win,
        pointerId: event.pointerId,
        dx: event.clientX - win.x,
        dy: event.clientY - win.y,
        startX: win.x,
        startY: win.y
      };
    });

    rowsContainer.addEventListener('scroll', () => {
      onWindowStateChange?.();
    }, { passive: true });

    function copyRows() {
      const range = selectedRange(win);
      let text;
      if (range) {
        copiedSlice = [];
        for (let addr = range.start; addr <= range.end; addr += 1) {
          copiedSlice.push({
            byte: romByteAt(win.data, addr),
            note: win.notes && typeof win.notes[String(addr)] === 'string' ? win.notes[String(addr)] : ''
          });
        }
        text = formatRomSliceText(win.data, win.notes, range.start, range.end);
      } else {
        text = formatRomText(win.data, win.notes);
        copiedSlice = parsePasteSlice(text);
      }
      void copyTextToClipboard(text).then(ok => {
        showStatus(win, ok ? (range ? t('已复制 {count} 行', { count: range.count }) : t('已复制')) : t('已复制(窗口内)'));
      });
    }

    async function pasteRows() {
      if (!win.editable) return;
      const clipText = await readClipboardText();
      const slice = parsePasteSlice(clipText) || copiedSlice;
      if (!slice || slice.length === 0) {
        showStatus(win, t('无可用粘贴内容'));
        return;
      }
      const range = selectedRange(win);
      const start = range ? range.start : 0;
      const count = Math.min(slice.length, ROM_BYTE_COUNT - start);
      if (count <= 0) return;
      let nextData = win.data;
      const nextNotes = win.notes ? { ...win.notes } : {};
      for (let offset = 0; offset < count; offset += 1) {
        const addr = start + offset;
        const item = slice[offset];
        nextData = setRomByte(nextData, addr, item.byte);
        if (item.note) {
          nextNotes[String(addr)] = item.note;
        } else {
          delete nextNotes[String(addr)];
        }
      }
      const normalized = normalizeRomNotes(nextNotes);
      if (onChange && onChange(id, { data: nextData, notes: normalized })) {
        setSelection(win, start, start + count - 1);
        showStatus(win, t('已粘贴 {count} 行', { count }));
      }
    }

    function insertRows() {
      if (!win.editable) return;
      const range = selectedRange(win);
      if (!range) {
        showStatus(win, t('请先点击地址选中行'));
        return;
      }
      const res = insertRomRows(win.data, win.notes, range.start, range.count);
      if (res.inserted <= 0) return;
      if (onChange && onChange(id, { data: res.data, notes: res.notes })) {
        setSelection(win, range.start, range.start + res.inserted - 1);
        showStatus(win, res.droppedNonEmpty
          ? t('已插入 {count} 行（末尾溢出已丢弃）', { count: res.inserted })
          : t('已插入 {count} 行', { count: res.inserted }));
      }
    }

    function deleteRows() {
      if (!win.editable) return;
      const range = selectedRange(win);
      if (!range) {
        showStatus(win, t('请先点击地址选中行'));
        return;
      }
      const res = deleteRomRows(win.data, win.notes, range.start, range.count);
      if (res.deleted <= 0) return;
      if (onChange && onChange(id, { data: res.data, notes: res.notes })) {
        setSelection(win, range.start, range.start);
        showStatus(win, t('已删除 {count} 行', { count: res.deleted }));
      }
    }

    function clearRows() {
      if (!win.editable) return;
      const range = selectedRange(win);
      if (!range) {
        if (onChange && onChange(id, { data: ROM_DEFAULT_DATA, notes: undefined })) {
          showStatus(win, t('已清零'));
        }
        return;
      }
      let nextData = win.data;
      const nextNotes = win.notes ? { ...win.notes } : {};
      for (let addr = range.start; addr <= range.end; addr += 1) {
        nextData = setRomByte(nextData, addr, 0);
        delete nextNotes[String(addr)];
      }
      const normalized = normalizeRomNotes(nextNotes);
      if (onChange && onChange(id, { data: nextData, notes: normalized })) {
        showStatus(win, t('已清零 {count} 行', { count: range.count }));
      }
    }

    rowsContainer.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      if (event.target.closest('button, input, textarea')) return;
      const rowEl = event.target.closest('.rom-row');
      if (!rowEl) return;
      const addr = Number(rowEl.dataset.addr);
      if (!Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT) return;
      event.preventDefault();
      element.focus({ preventScroll: true });
      if (event.shiftKey && win.selAnchor >= 0) {
        setSelection(win, win.selAnchor, addr);
      } else {
        setSelection(win, addr, addr);
      }
      selecting = { win, pointerId: event.pointerId };
    });

    element.addEventListener('keydown', event => {
      event.stopPropagation();
      const target = event.target;
      const isTextControl = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!win.importPanel.hidden) {
          win.importPanel.hidden = true;
          setText(win.importError, '');
        } else if (selectedRange(win)) {
          clearSelection(win);
        } else {
          close(id);
        }
        return;
      }
      if (!isTextControl && (event.ctrlKey || event.metaKey)) {
        const key = event.key.toLowerCase();
        if (key === 'a') {
          event.preventDefault();
          setSelection(win, 0, ROM_BYTE_COUNT - 1);
          return;
        }
        if (key === 'c') {
          event.preventDefault();
          copyRows();
          return;
        }
        if (key === 'v' && win.editable) {
          event.preventDefault();
          void pasteRows();
          return;
        }
      }
      if (!(target instanceof HTMLInputElement)) return;
      if (!target.classList.contains('rom-data-hex') &&
          !target.classList.contains('rom-note')) {
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        commitRowInput(win, target, { normalize: true });
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const rowEl = target.closest('.rom-row');
        if (!rowEl) return;
        const addr = Number(rowEl.dataset.addr);
        const nextAddr = addr + (event.key === 'ArrowUp' ? -1 : 1);
        if (nextAddr < 0 || nextAddr >= ROM_BYTE_COUNT) return;
        event.preventDefault();
        const col = target.classList.contains('rom-data-hex') ? 'hex' : 'note';
        const nextInput = win.rows[nextAddr]?.[col];
        if (nextInput) {
          nextInput.focus();
          nextInput.select?.();
        }
      }
    });

    rowsContainer.addEventListener('click', event => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement) || !target.classList.contains('rom-bit') || !win.editable) return;
      const rowEl = target.closest('.rom-row');
      if (!rowEl) return;
      const addr = Number(rowEl.dataset.addr);
      const bitIndex = Number(target.dataset.bit);
      if (!Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT ||
          !Number.isInteger(bitIndex) || bitIndex < 0 || bitIndex > 7) {
        return;
      }
      const nextByte = romByteAt(win.data, addr) ^ (1 << bitIndex);
      if (commitByte(win, addr, nextByte)) {
        const row = win.rows[addr];
        if (row) {
          syncRowBits(row, nextByte);
          if (row.hex !== document.activeElement) row.hex.value = formatByteHex(nextByte);
        }
      }
    });

    rowsContainer.addEventListener('input', event => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || !win.editable) return;
      const rowEl = target.closest('.rom-row');
      if (!rowEl) return;
      const addr = Number(rowEl.dataset.addr);
      if (!Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT) return;
      if (target.classList.contains('rom-data-hex')) {
        const val = target.value.trim();
        if (HEX_FULL_RE.test(val)) {
          const byte = parseInt(val, 16);
          if (commitByte(win, addr, byte)) {
            const row = win.rows[addr];
            if (row) syncRowBits(row, byte);
          }
        }
      }
    });

    rowsContainer.addEventListener('focusout', event => {
      const target = event.target;
      if (target instanceof HTMLInputElement) {
        commitRowInput(win, target, { normalize: true });
      }
    });

    rowsContainer.addEventListener('change', event => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.classList.contains('rom-note')) {
        commitRowInput(win, target, { normalize: true });
      }
    });

    win.followBtn.addEventListener('click', () => {
      win.follow = !win.follow;
      win.followBtn.setAttribute('aria-pressed', String(win.follow));
      if (win.follow && win.lastActiveAddr >= 0 && win.rows[win.lastActiveAddr]) {
        win.rows[win.lastActiveAddr].el.scrollIntoView({ block: 'nearest' });
      }
      onWindowStateChange?.();
    });

    win.importToggleBtn.addEventListener('click', () => {
      if (!win.editable) return;
      win.importPanel.hidden = !win.importPanel.hidden;
      setText(win.importError, '');
      if (!win.importPanel.hidden) {
        win.importText.focus();
      }
    });

    win.importCancelBtn.addEventListener('click', () => {
      win.importPanel.hidden = true;
      setText(win.importError, '');
    });

    win.importApplyBtn.addEventListener('click', () => {
      if (!win.editable) return;
      const parsed = parseRomText(win.importText.value);
      if (!parsed.ok) {
        setText(win.importError, formatRomParseError(parsed));
        return;
      }
      const ok = Boolean(onChange && onChange(id, { data: parsed.data, notes: parsed.notes }));
      if (!ok) {
        setText(win.importError, t('写入 ROM 失败'));
        return;
      }
      setText(win.importError, '');
      win.importPanel.hidden = true;
      showStatus(win, t('已导入'));
    });

    win.importFileBtn.addEventListener('click', () => {
      if (!win.editable) return;
      win.importFileInput.value = '';
      win.importFileInput.click();
    });

    win.importFileInput.addEventListener('change', () => {
      const file = win.importFileInput.files && win.importFileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        win.importText.value = typeof reader.result === 'string' ? reader.result : '';
        setText(win.importError, '');
        win.importText.focus();
      };
      reader.onerror = () => {
        setText(win.importError, t('读取文件失败'));
      };
      reader.readAsText(file);
    });

    win.exportBtn.addEventListener('click', () => {
      const text = formatRomText(win.data, win.notes);
      downloadRomTextFile(romExportFilename(win.title.textContent, id), text);
      showStatus(win, t('已导出'));
    });

    win.selectAllBtn.addEventListener('click', () => {
      element.focus({ preventScroll: true });
      setSelection(win, 0, ROM_BYTE_COUNT - 1);
    });
    win.copyBtn.addEventListener('click', copyRows);
    win.pasteBtn.addEventListener('click', () => { void pasteRows(); });
    win.insertBtn.addEventListener('click', insertRows);
    win.deleteBtn.addEventListener('click', deleteRows);
    win.clearBtn.addEventListener('click', clearRows);
    win.selClearBtn.addEventListener('click', () => clearSelection(win));

    windows.set(id, win);
    layer.appendChild(element);
    win.z = ++order;
    element.style.zIndex = String(win.z);
    const pt = point || { x: 24, y: 24 };
    if (point?.exact === true) {
      place(win, pt.x, pt.y);
    } else {
      const x = pt.x + element.offsetWidth + 8 > window.innerWidth ? pt.x - element.offsetWidth - 12 : pt.x;
      place(win, x, pt.y);
    }
    onWindowStateChange?.();
  }

  function sync(state, evaluation, editable) {
    const wasHidden = layer.hidden;
    if (wasHidden !== !state) layer.hidden = !state;
    if (!state) {
      dragging = null;
      for (const win of windows.values()) clearAddrSampleTimer(win);
      return;
    }
    const isEditable = Boolean(editable);
    for (const [id, win] of Array.from(windows.entries())) {
      const rom = state.components && state.components[id];
      if (rom?.type !== 'ROM') {
        close(id);
        continue;
      }
      const title = `ROM · ${rom.label?.text || id}`;
      if (win.title.textContent !== title) {
        win.title.textContent = title;
        win.element.setAttribute('aria-label', title);
      }

      const data = typeof rom.data === 'string' && rom.data.length === 512 ? rom.data : ROM_DEFAULT_DATA;
      const notes = rom.notes && typeof rom.notes === 'object' ? rom.notes : null;
      const activeAddr = readRomAddress(evaluation, id);
      win.latestAddr = activeAddr;

      if (win.lastActiveAddr < 0) {
        clearAddrSampleTimer(win);
        applyActiveAddress(win, activeAddr, data);
      } else if (activeAddr === win.lastActiveAddr) {
        clearAddrSampleTimer(win);
        updateLiveBadge(win, win.lastActiveAddr, data);
      } else {
        const now = performance.now();
        const elapsed = now - win.lastAddrSampleMs;
        if (elapsed >= sampleWindowMs) {
          clearAddrSampleTimer(win);
          applyActiveAddress(win, activeAddr, data);
          win.lastAddrSampleMs = now;
        } else {
          updateLiveBadge(win, win.lastActiveAddr, data);
          if (win.addrSampleTimer === null) {
            const delay = Math.max(0, Math.ceil(sampleWindowMs - elapsed));
            win.addrSampleTimer = setTimeout(() => {
              win.addrSampleTimer = null;
              if (!windows.has(win.id) || layer.hidden) return;
              if (win.latestAddr >= 0 && win.latestAddr !== win.lastActiveAddr) {
                applyActiveAddress(win, win.latestAddr, win.data);
                win.lastAddrSampleMs = performance.now();
              }
            }, delay);
          }
        }
      }

      if (!win.synced || data !== win.data || notes !== win.notes) {
        const activeEl = document.activeElement;
        for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
          const row = win.rows[i];
          const byte = romByteAt(data, i);
          syncRowBits(row, byte);
          if (row.hex !== activeEl) {
            const hexStr = formatByteHex(byte);
            if (row.hex.value !== hexStr) row.hex.value = hexStr;
          }
          if (row.note !== activeEl) {
            const noteStr = notes && typeof notes[String(i)] === 'string' ? notes[String(i)] : '';
            if (row.note.value !== noteStr) row.note.value = noteStr;
          }
        }
        win.data = data;
        win.notes = notes;
        win.synced = true;
      }

      if (win.pendingScrollTop !== null && win.synced) {
        if (!win.follow) {
          win.rowsContainer.scrollTop = win.pendingScrollTop;
        }
        win.pendingScrollTop = null;
      }

      if (win.editable !== isEditable) {
        win.editable = isEditable;
        win.importToggleBtn.disabled = !isEditable;
        win.pasteBtn.disabled = !isEditable;
        win.insertBtn.disabled = !isEditable;
        win.deleteBtn.disabled = !isEditable;
        win.clearBtn.disabled = !isEditable;
        win.importApplyBtn.disabled = !isEditable;
        win.importFileBtn.disabled = !isEditable;
        if (!isEditable && !win.importPanel.hidden) {
          win.importPanel.hidden = true;
          setText(win.importError, '');
        }
        for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
          const row = win.rows[i];
          for (let b = 0; b < 8; b += 1) {
            row.bits[b].disabled = !isEditable;
          }
          row.hex.disabled = !isEditable;
          row.note.disabled = !isEditable;
        }
      }

      if (wasHidden) place(win, win.x, win.y);
    }
  }

  window.addEventListener('pointermove', event => {
    if (dragging?.pointerId === event.pointerId) {
      place(dragging.win, event.clientX - dragging.dx, event.clientY - dragging.dy);
      return;
    }
    if (selecting?.pointerId === event.pointerId) {
      const el = document.elementFromPoint(event.clientX, event.clientY);
      const rowEl = el && el.closest ? el.closest('.rom-row') : null;
      if (rowEl && selecting.win.rowsContainer.contains(rowEl)) {
        const addr = Number(rowEl.dataset.addr);
        if (Number.isInteger(addr) && addr >= 0 && addr < ROM_BYTE_COUNT && addr !== selecting.win.selFocus) {
          setSelection(selecting.win, selecting.win.selAnchor, addr);
        }
      }
    }
  });

  function finishDrag() {
    if (!dragging) return;
    const { win, startX, startY } = dragging;
    dragging = null;
    if (win.x !== startX || win.y !== startY) onWindowStateChange?.();
  }

  function endDrag(event) {
    if (dragging?.pointerId === event.pointerId) finishDrag();
    if (selecting?.pointerId === event.pointerId) selecting = null;
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', () => { finishDrag(); selecting = null; });
  window.addEventListener('resize', () => {
    for (const win of windows.values()) place(win, win.x, win.y);
  });

  function exportState() {
    const result = [];
    for (const [id, win] of windows) {
      result.push({
        type: 'rom',
        id,
        x: win.x,
        y: win.y,
        z: win.z ?? 0,
        follow: Boolean(win.follow),
        scrollTop: Math.max(0, Math.round(win.rowsContainer.scrollTop || 0))
      });
    }
    return result;
  }

  function restoreState(entries, state) {
    if (!Array.isArray(entries)) return;
    const sorted = [...entries].sort((a, b) => (a?.z ?? 0) - (b?.z ?? 0));
    for (const entry of sorted) {
      if (state?.components?.[entry?.id]?.type !== 'ROM') continue;
      open(entry.id, { x: entry.x, y: entry.y, exact: true });
      const win = windows.get(entry.id);
      if (!win) continue;
      win.follow = entry.follow !== false;
      win.followBtn.setAttribute('aria-pressed', String(win.follow));
      if (Number.isFinite(entry.scrollTop) && entry.scrollTop >= 0) {
        win.rowsContainer.scrollTop = entry.scrollTop;
        win.pendingScrollTop = entry.scrollTop;
      }
    }
  }

  return { open, close, closeAll, sync, refreshLocale, exportState, restoreState };
}
