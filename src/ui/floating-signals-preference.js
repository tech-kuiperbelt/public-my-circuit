// Browser UI preference only; never part of the circuit or Session.
export const FLOATING_SIGNALS_STORAGE_KEY = 'my-circuit.showFloatingSignals';
export function readFloatingSignalsPreference(storage) {
  try { return storage?.getItem(FLOATING_SIGNALS_STORAGE_KEY) === '1'; }
  catch { return false; }
}
export function writeFloatingSignalsPreference(storage, value) {
  try {
    if (!storage) return false;
    storage.setItem(FLOATING_SIGNALS_STORAGE_KEY, value ? '1' : '0');
    return true;
  } catch { return false; }
}
