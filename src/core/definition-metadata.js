// 角标长度按 Unicode code point 计算；UI 规范化与持久化严格校验共用规则。
export const ICON_BADGE_MAX_LENGTH = 3;

export function normalizeIconBadge(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? Array.from(text).slice(0, ICON_BADGE_MAX_LENGTH).join('') : null;
}

export function isValidIconBadge(value, icon) {
  if (value === undefined || value === null) return true;
  return typeof value === 'string' && value.length > 0 &&
    value === value.trim() && Array.from(value).length <= ICON_BADGE_MAX_LENGTH && Boolean(icon);
}
