// 按物理键位保存，避免 Caps Lock 和输入法改变手柄映射。
export const DEFAULT_MAPPING = Object.freeze([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyB', 'KeyC', 'KeyD'
]);

export function validMapping(mapping) {
  return Array.isArray(mapping) && mapping.length === 8 && new Set(mapping).size === 8 &&
    Array.from(mapping).every(code => typeof code === 'string' &&
      /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(code) && code !== 'Escape' && code !== 'Unidentified');
}
