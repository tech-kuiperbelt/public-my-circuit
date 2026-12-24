// 纯 L2 ROM 辅助模块：256×8 只读存储器的数据校验、查表、文本解析与格式化。
// 零 DOM / L3 依赖，可在 Node 与浏览器环境独立运行。

export const ROM_ADDRESS_BITS = 8;
export const ROM_DATA_BITS = 8;
export const ROM_BYTE_COUNT = 256;
export const ROM_HEX_LENGTH = 512;
export const ROM_NOTE_MAX_LENGTH = 64;
export const ROM_DEFAULT_DATA = '00'.repeat(ROM_BYTE_COUNT);

const HEX_512_RE = /^[0-9A-F]{512}$/;
const BIN8_RE = /^[01]{8}$/;
const HEX_BYTE_RE = /^(?:0[xX])?[0-9a-fA-F]{2}$/;
const LINE_BREAK_RE = /[\r\n]/;

function hexNibble(code) {
  if (code >= 48 && code <= 57) return code - 48; // '0'..'9'
  if (code >= 65 && code <= 70) return code - 55; // 'A'..'F'
  if (code >= 97 && code <= 102) return code - 87; // 'a'..'f'
  return 0;
}

export function isValidRomData(data) {
  return typeof data === 'string' && data.length === ROM_HEX_LENGTH && HEX_512_RE.test(data);
}

export function isValidRomNote(note) {
  return typeof note === 'string' &&
    note.length > 0 &&
    note.length <= ROM_NOTE_MAX_LENGTH &&
    !LINE_BREAK_RE.test(note) &&
    note.trim().length > 0;
}

export function isValidRomNotes(notes) {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) {
    return false;
  }
  const keys = Object.keys(notes);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const num = Number(key);
    if (String(num) !== key || !Number.isInteger(num) || num < 0 || num >= ROM_BYTE_COUNT) {
      return false;
    }
    if (!isValidRomNote(notes[key])) {
      return false;
    }
  }
  return true;
}

export function normalizeRomNotes(notes) {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) {
    return undefined;
  }
  const out = {};
  let count = 0;
  const keys = Object.keys(notes);
  for (let i = 0; i < keys.length; i += 1) {
    const rawKey = keys[i];
    const key = rawKey.trim();
    const num = Number(key);
    if (String(num) !== key || !Number.isInteger(num) || num < 0 || num >= ROM_BYTE_COUNT) {
      continue;
    }
    const rawValue = notes[rawKey];
    if (typeof rawValue !== 'string') continue;
    const cleaned = rawValue.replace(/[\r\n]+/g, ' ').trim().slice(0, ROM_NOTE_MAX_LENGTH).trim();
    if (!cleaned) continue;
    out[String(num)] = cleaned;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

export function romByteAt(data, address) {
  const index = (address & 0xff) << 1;
  return (hexNibble(data.charCodeAt(index)) << 4) | hexNibble(data.charCodeAt(index + 1));
}

export function romBitsAt(data, address) {
  const byte = romByteAt(data, address);
  return [
    byte & 1,
    (byte >>> 1) & 1,
    (byte >>> 2) & 1,
    (byte >>> 3) & 1,
    (byte >>> 4) & 1,
    (byte >>> 5) & 1,
    (byte >>> 6) & 1,
    (byte >>> 7) & 1
  ];
}

export function formatByteHex(byte) {
  const value = byte & 0xff;
  return (value < 16 ? '0' : '') + value.toString(16).toUpperCase();
}

export function formatByteBin(byte) {
  return (byte & 0xff).toString(2).padStart(8, '0');
}

export function setRomByte(data, address, byte) {
  const base = isValidRomData(data) ? data : ROM_DEFAULT_DATA;
  const index = (address & 0xff) << 1;
  const hex = formatByteHex(byte);
  return base.slice(0, index) + hex + base.slice(index + 2);
}

export function insertRomRows(data, notes, index, count = 1) {
  const base = isValidRomData(data) ? data : ROM_DEFAULT_DATA;
  const noteMap = notes && typeof notes === 'object' && !Array.isArray(notes) ? notes : null;
  if (!Number.isInteger(index) || index < 0 || index >= ROM_BYTE_COUNT) {
    return { data: base, notes: normalizeRomNotes(noteMap), inserted: 0, droppedNonEmpty: false };
  }
  const n = Number.isInteger(count) ? Math.max(0, Math.min(count, ROM_BYTE_COUNT - index)) : 0;
  if (n === 0) {
    return { data: base, notes: normalizeRomNotes(noteMap), inserted: 0, droppedNonEmpty: false };
  }

  let droppedNonEmpty = false;
  for (let addr = ROM_BYTE_COUNT - n; addr < ROM_BYTE_COUNT; addr += 1) {
    if (romByteAt(base, addr) !== 0 || (noteMap && typeof noteMap[String(addr)] === 'string' && noteMap[String(addr)].trim())) {
      droppedNonEmpty = true;
      break;
    }
  }

  const head = base.slice(0, index * 2);
  const blank = '00'.repeat(n);
  const shifted = base.slice(index * 2, (ROM_BYTE_COUNT - n) * 2);
  const nextData = head + blank + shifted;

  const nextNotes = {};
  if (noteMap) {
    for (const [rawKey, val] of Object.entries(noteMap)) {
      const addr = Number(rawKey);
      if (String(addr) !== rawKey || !Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT) continue;
      if (addr < index) {
        nextNotes[String(addr)] = val;
      } else if (addr + n < ROM_BYTE_COUNT) {
        nextNotes[String(addr + n)] = val;
      }
    }
  }

  return {
    data: nextData,
    notes: normalizeRomNotes(nextNotes),
    inserted: n,
    droppedNonEmpty
  };
}

export function deleteRomRows(data, notes, index, count = 1) {
  const base = isValidRomData(data) ? data : ROM_DEFAULT_DATA;
  const noteMap = notes && typeof notes === 'object' && !Array.isArray(notes) ? notes : null;
  if (!Number.isInteger(index) || index < 0 || index >= ROM_BYTE_COUNT) {
    return { data: base, notes: normalizeRomNotes(noteMap), deleted: 0 };
  }
  const n = Number.isInteger(count) ? Math.max(0, Math.min(count, ROM_BYTE_COUNT - index)) : 0;
  if (n === 0) {
    return { data: base, notes: normalizeRomNotes(noteMap), deleted: 0 };
  }

  const head = base.slice(0, index * 2);
  const shifted = base.slice((index + n) * 2);
  const tail = '00'.repeat(n);
  const nextData = head + shifted + tail;

  const nextNotes = {};
  if (noteMap) {
    for (const [rawKey, val] of Object.entries(noteMap)) {
      const addr = Number(rawKey);
      if (String(addr) !== rawKey || !Number.isInteger(addr) || addr < 0 || addr >= ROM_BYTE_COUNT) continue;
      if (addr < index) {
        nextNotes[String(addr)] = val;
      } else if (addr >= index + n) {
        nextNotes[String(addr - n)] = val;
      }
    }
  }

  return {
    data: nextData,
    notes: normalizeRomNotes(nextNotes),
    deleted: n
  };
}

function parseByteToken(token) {
  if (BIN8_RE.test(token)) {
    return parseInt(token, 2);
  }
  if (HEX_BYTE_RE.test(token)) {
    return parseInt(token.replace(/^0[xX]/, ''), 16);
  }
  return -1;
}

function parseAddressToken(token) {
  if (BIN8_RE.test(token)) {
    return parseInt(token, 2);
  }
  if (/^(?:0[xX])?[0-9a-fA-F]+$/.test(token)) {
    return parseInt(token.replace(/^0[xX]/, ''), 16);
  }
  return -1;
}

function isCommentPrefix(token) {
  return token.startsWith('#') || token.startsWith('//') || token.startsWith('--') || token.startsWith(';');
}

function stripCommentMarker(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('--')) {
    return trimmed.slice(2).trim();
  }
  if (trimmed.startsWith('#') || trimmed.startsWith(';')) {
    return trimmed.slice(1).trim();
  }
  return trimmed;
}

function cleanNoteText(text) {
  const cleaned = text.replace(/[\r\n]+/g, ' ').trim().slice(0, ROM_NOTE_MAX_LENGTH).trim();
  return cleaned || '';
}

function tokenizeLine(line) {
  const tokens = [];
  const re = /\S+/g;
  let match;
  while ((match = re.exec(line)) !== null) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length
    });
  }
  return tokens;
}

function stripTrailingComma(token) {
  return token.endsWith(',') && token.length > 1 ? token.slice(0, -1) : token;
}

function splitByteListTokens(tokens, startIndex) {
  const byteValues = [];
  let commentStartIndex = -1;
  for (let i = startIndex; i < tokens.length; i += 1) {
    const raw = tokens[i].text;
    if (isCommentPrefix(raw)) {
      commentStartIndex = i;
      break;
    }
    const parts = raw.split(',').filter(Boolean);
    if (parts.length === 0) return null;
    for (let j = 0; j < parts.length; j += 1) {
      const value = parseByteToken(parts[j]);
      if (value < 0) return null;
      byteValues.push(value);
    }
  }
  if (byteValues.length === 0) return null;
  return { byteValues, commentStartIndex };
}

export function parseRomText(text) {
  if (typeof text !== 'string') {
    return { ok: false, error: 'ROM 文本必须是字符串', errorCode: 'ROM_TEXT_NOT_STRING' };
  }
  const bytes = new Uint8Array(ROM_BYTE_COUNT);
  const notes = {};
  let hasNotes = false;
  let cursor = 0;

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const lineNo = lineIndex + 1;
    const trimmed = lines[lineIndex].trim();
    if (!trimmed || isCommentPrefix(trimmed)) {
      continue;
    }

    const tokens = tokenizeLine(trimmed);
    const t0 = tokens[0].text;

    // 1. 4-column canonical table format: HH  BBBBBBBB  BBBBBBBB  HH  [note]
    if (tokens.length >= 4 &&
        HEX_BYTE_RE.test(t0) &&
        BIN8_RE.test(tokens[1].text) &&
        BIN8_RE.test(tokens[2].text) &&
        HEX_BYTE_RE.test(tokens[3].text)) {
      const addrHex = parseInt(t0.replace(/^0[xX]/, ''), 16);
      const addrBin = parseInt(tokens[1].text, 2);
      const valBin = parseInt(tokens[2].text, 2);
      const valHex = parseInt(tokens[3].text.replace(/^0[xX]/, ''), 16);
      if (addrHex === addrBin && valBin === valHex) {
        bytes[addrHex] = valHex;
        const note = cleanNoteText(trimmed.slice(tokens[3].end));
        if (note) {
          notes[String(addrHex)] = note;
          hasNotes = true;
        }
        cursor = addrHex + 1;
        continue;
      }
    }

    // 2. Explicit colon address: 0E: 70 NOT / 0x0E: 0x70 NOT / 00: 1A 2B 3C # comment
    if (t0.endsWith(':')) {
      const addrRaw = t0.slice(0, -1);
      const addr = parseAddressToken(addrRaw);
      if (addr < 0) {
        return { ok: false, error: '第 ' + lineNo + ' 行地址格式无效：' + t0, errorCode: 'ROM_INVALID_ADDRESS', errorParams: { lineNo, token: t0 } };
      }
      if (addr >= ROM_BYTE_COUNT) {
        return { ok: false, error: '第 ' + lineNo + ' 行地址超出范围（0-255）：' + t0, errorCode: 'ROM_ADDRESS_OUT_OF_RANGE', errorParams: { lineNo, token: t0 } };
      }
      if (tokens.length < 2) {
        return { ok: false, error: '第 ' + lineNo + ' 行缺少数据字节', errorCode: 'ROM_MISSING_DATA', errorParams: { lineNo } };
      }
      const list = splitByteListTokens(tokens, 1);
      if (list) {
        if (addr + list.byteValues.length > ROM_BYTE_COUNT) {
          return { ok: false, error: '第 ' + lineNo + ' 行数据超出 256 字节容量上限', errorCode: 'ROM_OVERFLOW', errorParams: { lineNo } };
        }
        for (let i = 0; i < list.byteValues.length; i += 1) {
          bytes[addr + i] = list.byteValues[i];
        }
        if (list.byteValues.length === 1 && list.commentStartIndex !== -1) {
          const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[list.commentStartIndex].start)));
          if (note) {
            notes[String(addr)] = note;
            hasNotes = true;
          }
        }
        cursor = addr + list.byteValues.length;
        continue;
      }
      const firstVal = parseByteToken(stripTrailingComma(tokens[1].text));
      if (firstVal < 0) {
        return { ok: false, error: '第 ' + lineNo + ' 行数据格式无效：' + tokens[1].text, errorCode: 'ROM_INVALID_DATA', errorParams: { lineNo, token: tokens[1].text } };
      }
      bytes[addr] = firstVal;
      const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[1].end)));
      if (note) {
        notes[String(addr)] = note;
        hasNotes = true;
      }
      cursor = addr + 1;
      continue;
    }

    // 3. 8-bit binary address + 8-bit binary data (+ optional note): e.g. "00000011 00001000 8"
    if (tokens.length >= 2 && BIN8_RE.test(t0) && BIN8_RE.test(tokens[1].text) &&
        (tokens.length === 2 || !BIN8_RE.test(tokens[2].text))) {
      const addr = parseInt(t0, 2);
      const val = parseInt(tokens[1].text, 2);
      bytes[addr] = val;
      if (tokens.length > 2) {
        const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[1].end)));
        if (note) {
          notes[String(addr)] = note;
          hasNotes = true;
        }
      }
      cursor = addr + 1;
      continue;
    }

    // 4. Plain byte list / hex dump (all tokens before optional comment are bytes): e.g. "00 1A 2B FF # ..."
    const byteList = splitByteListTokens(tokens, 0);
    if (byteList) {
      if (cursor + byteList.byteValues.length > ROM_BYTE_COUNT) {
        return { ok: false, error: '第 ' + lineNo + ' 行数据超出 256 字节容量上限', errorCode: 'ROM_OVERFLOW', errorParams: { lineNo } };
      }
      for (let i = 0; i < byteList.byteValues.length; i += 1) {
        bytes[cursor + i] = byteList.byteValues[i];
      }
      if (byteList.byteValues.length === 1 && byteList.commentStartIndex !== -1) {
        const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[byteList.commentStartIndex].start)));
        if (note) {
          notes[String(cursor)] = note;
          hasNotes = true;
        }
      }
      cursor += byteList.byteValues.length;
      continue;
    }

    // 5. Space-separated hex address + byte + note: e.g. "0E 70 NOT" or "0x0E 0x70 NOT"
    if (tokens.length >= 3 && HEX_BYTE_RE.test(t0)) {
      const secondVal = parseByteToken(tokens[1].text);
      if (secondVal >= 0) {
        const addr = parseInt(t0.replace(/^0[xX]/, ''), 16);
        bytes[addr] = secondVal;
        const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[1].end)));
        if (note) {
          notes[String(addr)] = note;
          hasNotes = true;
        }
        cursor = addr + 1;
        continue;
      }
    }

    // 6. Sequential single byte + note: e.g. "00100000 ADD", "20 ADD", "0x20 ADD"
    const singleVal = parseByteToken(t0);
    if (singleVal >= 0) {
      if (cursor >= ROM_BYTE_COUNT) {
        return { ok: false, error: '第 ' + lineNo + ' 行数据超出 256 字节容量上限', errorCode: 'ROM_OVERFLOW', errorParams: { lineNo } };
      }
      bytes[cursor] = singleVal;
      if (tokens.length > 1) {
        const note = cleanNoteText(stripCommentMarker(trimmed.slice(tokens[0].end)));
        if (note) {
          notes[String(cursor)] = note;
          hasNotes = true;
        }
      }
      cursor += 1;
      continue;
    }

    // Check if t0 looks like an out-of-range hex/numeric address
    const maybeAddr = parseAddressToken(t0);
    if (maybeAddr >= ROM_BYTE_COUNT) {
      return { ok: false, error: '第 ' + lineNo + ' 行地址或数据超出范围（0-255）：' + t0, errorCode: 'ROM_VALUE_OUT_OF_RANGE', errorParams: { lineNo, token: t0 } };
    }
    return { ok: false, error: '第 ' + lineNo + ' 行数据格式无效：' + t0, errorCode: 'ROM_INVALID_DATA', errorParams: { lineNo, token: t0 } };
  }

  let data = '';
  for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
    data += formatByteHex(bytes[i]);
  }
  return {
    ok: true,
    data,
    notes: hasNotes ? notes : undefined
  };
}

export function formatRomText(data, notes) {
  const source = isValidRomData(data) ? data : ROM_DEFAULT_DATA;
  const noteMap = notes && typeof notes === 'object' && !Array.isArray(notes) ? notes : null;
  let lastRow = 15;
  for (let i = 0; i < ROM_BYTE_COUNT; i += 1) {
    if (romByteAt(source, i) !== 0 || (noteMap && typeof noteMap[String(i)] === 'string' && noteMap[String(i)].trim())) {
      if (i > lastRow) lastRow = i;
    }
  }
  const lines = [];
  for (let i = 0; i <= lastRow; i += 1) {
    const byte = romByteAt(source, i);
    let line = formatByteHex(i) + '  ' + formatByteBin(i) + '  ' + formatByteBin(byte) + '  ' + formatByteHex(byte);
    const note = noteMap && typeof noteMap[String(i)] === 'string' ? noteMap[String(i)].trim() : '';
    if (note) {
      line += '  ' + note;
    }
    lines.push(line);
  }
  return lines.join('\n');
}
