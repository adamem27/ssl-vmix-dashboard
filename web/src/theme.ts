import { useSyncExternalStore } from 'react';

/** Light, dark, or whatever the computer uses. Kept in this browser. */
export type Theme = 'light' | 'dark' | 'system';
const KEY = 'theme';
const media = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set<() => void>();

function read(): Theme {
  // the commentator link starts dark, or as the commentator left it before the dashboard had themes
  const start = (document.documentElement.dataset.themeDefault as Theme | undefined) ?? 'system';
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' || v === 'system' ? v : start === 'dark' && localStorage.getItem('commentator.light') === '1' ? 'light' : start; } catch { return start; }
}
let theme: Theme = read();
const isLight = () => theme === 'light' || (theme === 'system' && media.matches);
function apply() { document.documentElement.classList.toggle('theme-light', isLight()); listeners.forEach((f) => f()); }

export function setTheme(t: Theme) {
  theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* storage unavailable */ }
  apply();
}
apply();
media.addEventListener('change', apply);
window.addEventListener('storage', (e) => { if (e.key === KEY) { theme = read(); apply(); } });

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useTheme = () => useSyncExternalStore(subscribe, () => theme);
export const useIsLight = () => useSyncExternalStore(subscribe, isLight);
