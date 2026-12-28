// 职责：右下角红色错误提示；2.5 秒自动消失，悬停暂停，双击复制到剪贴板。
import { localizedReasonText, t } from './i18n.js';

const DISPLAY_MS = 2500;
const COPIED_MS = 1200;

async function defaultCopyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回退到 execCommand
    }
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = Boolean(document.execCommand && document.execCommand('copy'));
  } catch {
    ok = false;
  } finally {
    textarea.remove();
  }
  return ok;
}

export function createToast(element, options) {
  const copyText = options?.copyText || defaultCopyText;
  let timer = null;
  let currentText = '';
  let hovered = false;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleHide(delay) {
    clearTimer();
    if (hovered) return;
    timer = setTimeout(function () {
      timer = null;
      element.classList.remove('show', 'copied');
    }, delay);
  }

  function show(reason) {
    currentText = localizedReasonText(reason) || (typeof reason === 'string' ? reason : t('操作失败'));
    element.textContent = currentText;
    element.title = t('双击复制');
    element.classList.remove('copied');
    element.classList.add('show');
    scheduleHide(DISPLAY_MS);
  }

  function hide() {
    clearTimer();
    hovered = false;
    element.classList.remove('show', 'copied');
  }

  if (typeof element?.addEventListener === 'function') {
    element.addEventListener('pointerenter', function () {
      if (!element.classList.contains('show')) return;
      hovered = true;
      clearTimer();
    });
    element.addEventListener('pointerleave', function () {
      hovered = false;
      if (element.classList.contains('show')) {
        scheduleHide(element.classList.contains('copied') ? COPIED_MS : DISPLAY_MS);
      }
    });
    element.addEventListener('dblclick', async function (event) {
      event.stopPropagation?.();
      if (!element.classList.contains('show') || !currentText) return;
      const textToCopy = currentText;
      const ok = await copyText(textToCopy);
      if (ok && element.classList.contains('show') && currentText === textToCopy) {
        element.classList.add('copied');
        element.textContent = t('已复制到剪贴板');
        scheduleHide(COPIED_MS);
      }
    });
  }

  return { show, hide };
}
