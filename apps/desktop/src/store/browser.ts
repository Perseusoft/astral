import { createStore } from 'solid-js/store';
import { listen } from '@tauri-apps/api/event';
import {
  browserTabOpen,
  browserTabSetBounds,
  browserTabHide,
  browserTabNavigate,
  browserTabClose,
  browserTabToggleDevtools,
} from '../lib/commands';

export interface BrowserPanelState {
  history: string[];
  current: number;
  title: string;
  isLoading: boolean;
}

interface State {
  panels: Record<string, BrowserPanelState>;
}

const [state, setState] = createStore<State>({ panels: {} });

export function normalizeUserUrl(input: string): string {
  const t = input.trim();
  if (!t) return 'https://www.google.com';
  if (t.startsWith('http://') || t.startsWith('https://')) return t;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(t)) return 'https://' + t;
  return 'https://www.google.com/search?q=' + encodeURIComponent(t);
}

export const browserStore = {
  getPanel(id: string): BrowserPanelState | undefined {
    return state.panels[id];
  },

  /** Called by BrowserPanelBody onMount when bounds are first known. */
  async mount(panelId: string, initialUrl: string, bounds: { x: number; y: number; w: number; h: number }) {
    const url = normalizeUserUrl(initialUrl);
    if (!state.panels[panelId]) {
      setState('panels', panelId, {
        history: [url], current: 0, title: 'New Tab', isLoading: true,
      });
    }
    try {
      await browserTabOpen({ tabId: panelId, url, ...bounds });
    } catch (e) {
      console.error('[browser] mount failed:', e);
    }
  },

  async setBounds(panelId: string, bounds: { x: number; y: number; w: number; h: number }) {
    if (!state.panels[panelId]) return;
    await browserTabSetBounds({ tabId: panelId, ...bounds }).catch(() => {});
  },

  async navigate(panelId: string, rawUrl: string) {
    const url = normalizeUserUrl(rawUrl);
    const p = state.panels[panelId];
    if (!p) return;
    setState('panels', panelId, (prev) => ({
      ...prev,
      history: [...prev.history.slice(0, prev.current + 1), url],
      current: prev.current + 1,
      isLoading: true,
    }));
    await browserTabNavigate(panelId, url).catch(() => {});
  },

  async back(panelId: string) {
    const p = state.panels[panelId];
    if (!p || p.current <= 0) return;
    setState('panels', panelId, 'current', p.current - 1);
    setState('panels', panelId, 'isLoading', true);
    await browserTabNavigate(panelId, p.history[p.current - 1]).catch(() => {});
  },

  async forward(panelId: string) {
    const p = state.panels[panelId];
    if (!p || p.current >= p.history.length - 1) return;
    setState('panels', panelId, 'current', p.current + 1);
    setState('panels', panelId, 'isLoading', true);
    await browserTabNavigate(panelId, p.history[p.current + 1]).catch(() => {});
  },

  async reload(panelId: string) {
    const p = state.panels[panelId];
    if (!p) return;
    setState('panels', panelId, 'isLoading', true);
    await browserTabNavigate(panelId, p.history[p.current]).catch(() => {});
  },

  async toggleDevtools(panelId: string) {
    await browserTabToggleDevtools(panelId).catch(() => {});
  },

  async hide(panelId: string) {
    await browserTabHide(panelId).catch(() => {});
  },

  async close(panelId: string) {
    await browserTabClose(panelId).catch(() => {});
    setState('panels', (prev) => {
      const next = { ...prev };
      delete next[panelId];
      return next;
    });
  },
};

// Listen to Rust page-loaded events to update panel state
listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
  const { tab_id, url } = event.payload;
  if (!state.panels[tab_id]) return;
  setState('panels', tab_id, (prev) => {
    let history = prev.history;
    if (history[prev.current] !== url) {
      history = [...history.slice(0, prev.current), url, ...history.slice(prev.current + 1)];
    }
    let title = prev.title;
    try { title = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    return { ...prev, isLoading: false, history, title };
  });
}).catch(() => {});
