import { createSignal } from 'solid-js';

export type Theme = 'dark' | 'light';

function detectTheme(): Theme {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

const [theme, setThemeSignal] = createSignal<Theme>(detectTheme());

function applyTheme(t: Theme) {
  // Guarded because this runs at module scope, and module scope is reached by
  // anything that imports anything that imports this — including a Vitest run,
  // which has no DOM. A theme store that cannot be imported outside a browser
  // makes every store downstream of it untestable.
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (t === 'light') {
    root.setAttribute('data-theme', 'light');
  } else {
    root.removeAttribute('data-theme');
  }
}

// Apply on init
applyTheme(theme());

export function setTheme(t: Theme) {
  setThemeSignal(t);
  applyTheme(t);
}

export function toggleTheme() {
  setTheme(theme() === 'dark' ? 'light' : 'dark');
}

export { theme };
