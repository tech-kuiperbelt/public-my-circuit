// Browser UI preference only; never part of the circuit or Session.
export const FLOATING_SIGNALS_STORAGE_KEY = 'my-circuit.showFloatingSignals';
export function readSignalDisplayLevel(storage) {
  try {
    const value = storage?.getItem(FLOATING_SIGNALS_STORAGE_KEY);
    return ['0', '1', '2', '3', '4'].includes(value) ? Number(value) : 0;
  } catch { return 0; }
}
export function writeSignalDisplayLevel(storage, level) {
  try {
    if (!storage) return false;
    storage.setItem(FLOATING_SIGNALS_STORAGE_KEY, String(Number.isInteger(level) && level >= 0 && level <= 4 ? level : 0));
    return true;
  } catch { return false; }
}
