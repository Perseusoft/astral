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
  const root = document.documentElement;
  if (t === 'light') {
    root.style.setProperty('--bg', '#f5f5f7');
    root.style.setProperty('--surface-1', 'rgba(0,0,0,0.03)');
    root.style.setProperty('--surface-2', 'rgba(0,0,0,0.06)');
    root.style.setProperty('--border-subtle', 'rgba(0,0,0,0.06)');
    root.style.setProperty('--border-default', 'rgba(0,0,0,0.12)');
    root.style.setProperty('--text-primary', 'rgba(0,0,0,0.87)');
    root.style.setProperty('--text-secondary', 'rgba(0,0,0,0.55)');
    root.style.setProperty('--text-muted', 'rgba(0,0,0,0.35)');
    root.style.setProperty('--text-ghost', 'rgba(0,0,0,0.18)');
    root.style.setProperty('--accent', '#6B63CC');
    root.style.setProperty('--accent-bg', 'rgba(107,99,204,0.10)');
    root.style.setProperty('--accent-text', '#5B52B8');
    root.style.setProperty('--green', '#0D8A5E');
    root.style.setProperty('--red', '#D43030');
  } else {
    root.style.setProperty('--bg', '#080810');
    root.style.setProperty('--surface-1', 'rgba(255,255,255,0.04)');
    root.style.setProperty('--surface-2', 'rgba(255,255,255,0.07)');
    root.style.setProperty('--border-subtle', 'rgba(255,255,255,0.06)');
    root.style.setProperty('--border-default', 'rgba(255,255,255,0.10)');
    root.style.setProperty('--text-primary', 'rgba(255,255,255,0.85)');
    root.style.setProperty('--text-secondary', 'rgba(255,255,255,0.50)');
    root.style.setProperty('--text-muted', 'rgba(255,255,255,0.25)');
    root.style.setProperty('--text-ghost', 'rgba(255,255,255,0.15)');
    root.style.setProperty('--accent', '#7F77DD');
    root.style.setProperty('--accent-bg', 'rgba(127,119,221,0.12)');
    root.style.setProperty('--accent-text', '#AFA9EC');
    root.style.setProperty('--green', '#1D9E75');
    root.style.setProperty('--red', '#E24B4A');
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
