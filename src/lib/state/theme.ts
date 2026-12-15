export type Theme = 'light' | 'dark';
const KEY = 'smartreader-next.theme.v1';
const MATERIAL = 'smartreader-next.glass';
export type Glass = 'regular' | 'clear' | 'solid';

export function readGlass(): Glass {
  try {
    const value = localStorage.getItem(MATERIAL);
    if (value === 'clear' || value === 'solid') return value;
  } catch {
    /* Use the default in private windows. */
  }
  return 'regular';
}

export function applyGlass(value: Glass) {
  document.documentElement.dataset.glass = value;
  try {
    localStorage.setItem(MATERIAL, value);
  } catch {
    /* Session only. */
  }
}

export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* Private / unavailable storage. */
  }
}
