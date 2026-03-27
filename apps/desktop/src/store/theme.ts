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
    root.style.setProperty('--accent', '#D96A2F');
    root.style.setProperty('--accent-bg', 'rgba(255,122,61,0.10)');
    root.style.setProperty('--accent-text', '#C05820');
    root.style.setProperty('--amber', '#D9952E');
    root.style.setProperty('--tangerine', '#D96A2F');
    root.style.setProperty('--horizon', '#0098A8');
    root.style.setProperty('--green', '#0D8A5E');
    root.style.setProperty('--red', '#D43030');
    // --c-* tokens for components using that prefix
    root.style.setProperty('--c-base', '#f5f5f7');
    root.style.setProperty('--c-surface', 'rgba(0,0,0,0.03)');
    root.style.setProperty('--c-accent', '#D96A2F');
    root.style.setProperty('--c-primary', 'rgba(0,0,0,0.87)');
    root.style.setProperty('--c-muted', 'rgba(0,0,0,0.35)');
    root.style.setProperty('--c-dim', 'rgba(0,0,0,0.18)');
    root.style.setProperty('--c-edge', 'rgba(0,0,0,0.10)');
    root.style.setProperty('--c-edge-hover', 'rgba(0,0,0,0.18)');
    root.style.setProperty('--c-hover', 'rgba(0,0,0,0.05)');
    root.style.setProperty('--c-ok', '#0D8A5E');
    root.style.setProperty('--c-err', '#D43030');
  } else {
    root.style.setProperty('--bg', '#0a0a14');
    root.style.setProperty('--surface-1', 'rgba(255,255,255,0.04)');
    root.style.setProperty('--surface-2', 'rgba(255,255,255,0.07)');
    root.style.setProperty('--border-subtle', 'rgba(255,255,255,0.06)');
    root.style.setProperty('--border-default', 'rgba(255,255,255,0.10)');
    root.style.setProperty('--text-primary', 'rgba(255,255,255,0.85)');
    root.style.setProperty('--text-secondary', 'rgba(255,255,255,0.50)');
    root.style.setProperty('--text-muted', 'rgba(255,255,255,0.25)');
    root.style.setProperty('--text-ghost', 'rgba(255,255,255,0.15)');
    root.style.setProperty('--accent', '#FF7A3D');
    root.style.setProperty('--accent-bg', 'rgba(255,122,61,0.12)');
    root.style.setProperty('--accent-text', '#FFB84D');
    root.style.setProperty('--amber', '#FFB84D');
    root.style.setProperty('--tangerine', '#FF7A3D');
    root.style.setProperty('--horizon', '#00C9DB');
    root.style.setProperty('--green', '#1D9E75');
    root.style.setProperty('--red', '#E24B4A');
    // --c-* tokens for components using that prefix
    root.style.setProperty('--c-base', '#0a0a14');
    root.style.setProperty('--c-surface', 'rgba(255,255,255,0.04)');
    root.style.setProperty('--c-accent', '#FF7A3D');
    root.style.setProperty('--c-primary', 'rgba(255,255,255,0.85)');
    root.style.setProperty('--c-muted', 'rgba(255,255,255,0.25)');
    root.style.setProperty('--c-dim', 'rgba(255,255,255,0.15)');
    root.style.setProperty('--c-edge', 'rgba(255,255,255,0.10)');
    root.style.setProperty('--c-edge-hover', 'rgba(255,255,255,0.18)');
    root.style.setProperty('--c-hover', 'rgba(255,255,255,0.06)');
    root.style.setProperty('--c-ok', '#1D9E75');
    root.style.setProperty('--c-err', '#E24B4A');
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
