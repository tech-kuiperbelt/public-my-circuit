// The head script restores data-theme and data-theme-mode before first paint.
export const THEME_STORAGE_KEY = 'my-circuit.theme';

export function resolveAutoTheme(date = new Date()) {
  const hour = date.getHours();
  return hour >= 6 && hour < 18 ? 'light' : 'polar';
}

export function resolveTheme(mode, date = new Date()) {
  return mode === 'dark' || mode === 'light' || mode === 'candy' || mode === 'polar'
    ? mode
    : resolveAutoTheme(date);
}

export function currentThemeMode() {
  const mode = globalThis.document?.documentElement?.dataset?.themeMode;
  if (mode === 'auto' || mode === 'dark' || mode === 'light' || mode === 'candy' || mode === 'polar') return mode;
  const theme = globalThis.document?.documentElement?.dataset?.theme;
  return theme === 'dark' || theme === 'light' || theme === 'candy' || theme === 'polar' ? theme : 'auto';
}

export function currentTheme() {
  const theme = globalThis.document?.documentElement?.dataset?.theme;
  return theme === 'light' || theme === 'candy' || theme === 'polar' ? theme : 'dark';
}

export function isLightTheme(theme = currentTheme()) {
  return theme === 'light' || theme === 'candy';
}

export function themeColor(dark, light, polar = dark) {
  const theme = currentTheme();
  return theme === 'polar' ? polar : isLightTheme(theme) ? light : dark;
}

export function saveTheme(storage, theme) {
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function canvasBackground() {
  return themeColor('#1b1b1b', '#FAFAF7', '#17191D');
}

// Shared by drawing and operation-panel previews. The casing never encodes signal state.
const candyBlocks = {
  logic:   { fill: '#C8E3FF', edge: '#5799ED' },
  input:   { fill: '#BAF4D8', edge: '#39B98C' },
  output:  { fill: '#FFE0B3', edge: '#EF9946' },
  timing:  { fill: '#FFEEA3', edge: '#E1B535' },
  memory:  { fill: '#E5D5FF', edge: '#A47CE7' },
  custom:  { fill: '#D7D9FF', edge: '#8486E2' },
  adapter: { fill: '#E1EAF6', edge: '#96A9C2' }
};

export const polarBlocks = {
  logic:   { fill: '#192B38', edge: '#3977A0', ink: '#56B6E9' },
  input:   { fill: '#182E27', edge: '#408461', ink: '#65C497' },
  output:  { fill: '#33251D', edge: '#B16E3C', ink: '#F49554' },
  timing:  { fill: '#302B1C', edge: '#997A38', ink: '#E6B84D' },
  memory:  { fill: '#28243B', edge: '#8777C9', ink: '#A99AF5' },
  custom:  { fill: '#22263D', edge: '#757DBD', ink: '#9298ED' },
  adapter: { fill: '#173034', edge: '#35837D', ink: '#62C8BF' }
};

export function blockPalette(theme) {
  return theme === 'candy' ? candyBlocks : theme === 'polar' ? polarBlocks : null;
}
