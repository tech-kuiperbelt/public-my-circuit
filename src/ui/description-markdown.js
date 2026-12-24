// 说明可来自导入的元件。仅构造固定标签，原始 HTML 和图片均不作为资源解析。
import { t } from './i18n.js';

function child(parent, tag) {
  const element = parent.ownerDocument.createElement(tag);
  parent.append(element);
  return element;
}

function inline(parent, text) {
  const tokens = /`([^`]+)`|\*\*([^*]+)\*\*|(?<!\w)__([^_]+)__(?!\w)|\*([^*]+)\*|(?<!\w)_([^_]+)_(?!\w)|(?<!!)\[([^\[\]]+)\]\((https?:\/\/[^\s()]+)\)/gi;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    const [raw, code, bold, strong, italic, emphasis, label, href] = match;
    parent.append(text.slice(offset, match.index));
    offset = match.index + raw.length;
    if (href) {
      let url;
      try {
        url = new URL(href);
      } catch {
        parent.append(raw);
        continue;
      }
      const link = child(parent, 'a');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.append(label);
    } else {
      const tag = code ? 'code' : bold || strong ? 'strong' : 'em';
      child(parent, tag).append(code || bold || strong || italic || emphasis);
    }
  }
  parent.append(text.slice(offset));
}

export function renderDescription(element, source) {
  element.replaceChildren();
  if (!source?.trim()) {
    element.append(t('暂无使用说明'));
    return;
  }
  const lines = source.split(/\r\n?|\n/);
  let block;
  let kind;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    const heading = /^ {0,3}(#{1,6})\s+(.+)/.exec(line);
    if (fence) {
      const end = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      const start = ++i;
      while (i < lines.length && !end.test(lines[i])) i++;
      child(child(element, 'pre'), 'code').append(lines.slice(start, i).join('\n'));
    } else if (heading) {
      inline(child(element, 'h' + heading[1].length), heading[2]);
    } else if (line.trim()) {
      const list = /^ {0,3}(?:[-+*]|(\d{1,9})[.)])\s+(.+)/.exec(line);
      const quote = /^ {0,3}> ?(.*)/.exec(line);
      const tag = list ? (list[1] ? 'ol' : 'ul') : quote ? 'blockquote' : 'p';
      if (kind !== tag) {
        block = child(element, tag);
        kind = tag;
        if (tag === 'ol') block.start = Number(list[1]);
      } else if (!list) {
        child(block, 'br');
      }
      if (list) inline(child(block, 'li'), list[2]);
      else inline(block, quote ? quote[1] : line);
      continue;
    }
    kind = null;
  }
}
