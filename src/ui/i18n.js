// 零依赖 L3 国际化运行时：浏览器语言探测、本地偏好存储、模板插值与静态 DOM 翻译。
// 兼容无 document/navigator 的纯 Node 测试环境（默认回退为 'zh'）。
import { EN_MESSAGES } from './locales/en.js';
import { REASON_TEXT } from '../core/reasons.js';
import { NET_COLORS } from '../core/net-colors.js';

export const SUPPORTED_LOCALES = Object.freeze(['zh', 'en']);
export const LOCALE_STORAGE_KEY = 'my-circuit.locale';

let fallbackLocale = 'zh';

export function normalizeLocale(value) {
  return value === 'en' ? 'en' : value === 'zh' ? 'zh' : null;
}

export function detectBrowserLocale(nav = globalThis.navigator) {
  if (!nav || typeof nav !== 'object') return 'zh';
  const raw = Array.isArray(nav.languages) && nav.languages.length
    ? nav.languages
    : (typeof nav.language === 'string' && nav.language ? [nav.language] : []);
  if (!raw.length) return 'zh';
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim();
    if (!tag) continue;
    if (/^zh(?:\b|[-_])/i.test(tag)) return 'zh';
    if (/^en(?:\b|[-_])/i.test(tag)) return 'en';
  }
  return 'en';
}

export function hasSavedLocale(storage) {
  try {
    return normalizeLocale(storage?.getItem(LOCALE_STORAGE_KEY)) !== null;
  } catch {
    return false;
  }
}

export function resolveInitialLocale(storage, nav = globalThis.navigator) {
  try {
    const saved = normalizeLocale(storage?.getItem(LOCALE_STORAGE_KEY));
    if (saved) return saved;
  } catch {}
  return detectBrowserLocale(nav);
}

export function currentLocale() {
  const fromDom = normalizeLocale(globalThis.document?.documentElement?.dataset?.locale);
  return fromDom || fallbackLocale;
}

export function saveLocale(storage, locale) {
  try {
    storage.setItem(LOCALE_STORAGE_KEY, locale === 'en' ? 'en' : 'zh');
    return true;
  } catch {
    return false;
  }
}

export function formatReleaseCommitText(revision, locale = currentLocale()) {
  const shortRev = String(revision || '').slice(0, 7);
  return locale === 'en'
    ? 'by kuiperbelt.tech, commit version: ' + shortRev
    : 'kuiperbelt.tech 出品， commit version: ' + shortRev;
}

export function t(key, params = null, context = undefined) {
  if (typeof key !== 'string') return '';
  let template = key;
  if (currentLocale() === 'en') {
    if (context && Object.hasOwn(EN_MESSAGES, context + '\0' + key)) {
      template = EN_MESSAGES[context + '\0' + key];
    } else if (Object.hasOwn(EN_MESSAGES, key)) {
      template = EN_MESSAGES[key];
    }
  }
  if (!params || typeof params !== 'object') return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (
    Object.hasOwn(params, name) && params[name] !== undefined && params[name] !== null
      ? String(params[name])
      : match
  ));
}

export function applyDomTranslations(root = globalThis.document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const ctx = el.dataset.i18nCtx || undefined;
    el.textContent = t(el.dataset.i18n, null, ctx);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    const ctx = el.dataset.i18nCtx || undefined;
    el.title = t(el.dataset.i18nTitle, null, ctx);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria-label]')) {
    const ctx = el.dataset.i18nCtx || undefined;
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel, null, ctx));
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    const ctx = el.dataset.i18nCtx || undefined;
    el.placeholder = t(el.dataset.i18nPlaceholder, null, ctx);
  }
  const releaseCommit = typeof root.getElementById === 'function'
    ? root.getElementById('release-commit')
    : root.querySelector?.('#release-commit');
  if (releaseCommit && /^[0-9a-f]{40}$/.test(releaseCommit.dataset?.revision || '')) {
    releaseCommit.textContent = formatReleaseCommitText(releaseCommit.dataset.revision);
  }
}

export function setLocale(locale, root = globalThis.document) {
  const next = locale === 'en' ? 'en' : 'zh';
  fallbackLocale = next;
  if (root?.documentElement) {
    if (root.documentElement.dataset) root.documentElement.dataset.locale = next;
    root.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
  }
  applyDomTranslations(root);
  return next;
}

export function localizedReasonText(reason) {
  const zh = REASON_TEXT[reason] || '';
  return zh ? t(zh) : '';
}

const NET_COLOR_BY_HEX = new Map(NET_COLORS.map((entry) => [entry.color, entry.label]));

export function localizedNetColorLabel(color, fallbackLabel = '') {
  const zh = NET_COLOR_BY_HEX.get(color) || fallbackLabel;
  return zh ? t(zh) : '';
}
