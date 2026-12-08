// Display preference only; wire annotations are persisted separately with the drawing.
export const NET_COLORS_STORAGE_KEY = 'my-circuit.showNetColors';
export function readNetColorsVisible(storage) {
  try { return storage?.getItem(NET_COLORS_STORAGE_KEY) === '1'; } catch { return false; }
}
export function writeNetColorsVisible(storage, visible) {
  try {
    if (!storage) return false;
    storage.setItem(NET_COLORS_STORAGE_KEY, visible ? '1' : '0');
    return true;
  } catch { return false; }
}
