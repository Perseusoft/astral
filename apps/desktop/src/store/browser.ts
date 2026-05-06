import { createStore } from 'solid-js/store';
import { listen } from '@tauri-apps/api/event';
import {
  browserTabOpen,
  browserTabSetBounds,
  browserTabHide,
  browserTabsHideAll,
  browserTabNavigate,
  browserTabClose,
  browserTabToggleDevtools,
} from '../lib/commands';

export interface BrowserTab {
  id: string;
  history: string[];
  current: number;
  title: string;
  isLoading: boolean;
}

interface BrowserState {
  tabs: BrowserTab[];
  activeTabId: string | null;
  visible: boolean;
  bounds: { x: number; y: number; w: number; h: number } | null;
}

const [state, setState] = createStore<BrowserState>({
  tabs: [],
  activeTabId: null,
  visible: false,
  bounds: null,
});

let nextId = 1;

function normalizeUserUrl(input: string): string {
  const t = input.trim();
  if (!t) return 'https://www.google.com';
  if (t.startsWith('http://') || t.startsWith('https://')) return t;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(t)) return 'https://' + t;
  return 'https://www.google.com/search?q=' + encodeURIComponent(t);
}

export const browserStore = {
  get tabs(): BrowserTab[] {
    return state.tabs;
  },

  get activeTabId(): string | null {
    return state.activeTabId;
  },

  get activeTab(): BrowserTab | null {
    return state.tabs.find(t => t.id === state.activeTabId) ?? null;
  },

  get visible(): boolean {
    return state.visible;
  },

  setBounds(b: { x: number; y: number; w: number; h: number }): void {
    setState('bounds', b);
    const id = state.activeTabId;
    if (id && state.visible) {
      browserTabSetBounds({ tabId: id, ...b }).catch(() => {});
    }
  },

  async openHomepage(): Promise<void> {
    return this.openTab('https://www.google.com');
  },

  async openTab(rawUrl: string): Promise<void> {
    const url = normalizeUserUrl(rawUrl);
    const id = String(nextId++);
    setState('tabs', (prev) => [
      ...prev,
      { id, history: [url], current: 0, title: 'New Tab', isLoading: true },
    ]);
    setState('activeTabId', id);
    setState('visible', true);
    const b = state.bounds ?? { x: 0, y: 0, w: 800, h: 600 };
    try {
      await browserTabOpen({ tabId: id, url, ...b });
    } catch (e) {
      console.error('[browser] openTab failed:', e);
    }
    // Hide all other tabs
    for (const t of state.tabs) {
      if (t.id !== id) await browserTabHide(t.id).catch(() => {});
    }
  },

  async setActive(id: string): Promise<void> {
    const tab = state.tabs.find(t => t.id === id);
    if (!tab) return;
    setState('activeTabId', id);
    const b = state.bounds ?? { x: 0, y: 0, w: 800, h: 600 };
    // Bring this tab to the foreground bounds
    await browserTabOpen({ tabId: id, ...b }).catch(() => {});
    // Hide all others
    for (const t of state.tabs) {
      if (t.id !== id) await browserTabHide(t.id).catch(() => {});
    }
  },

  async closeTab(id: string): Promise<void> {
    const idx = state.tabs.findIndex(t => t.id === id);
    if (idx === -1) return;
    await browserTabClose(id).catch(() => {});
    setState('tabs', (prev) => prev.filter(t => t.id !== id));
    if (state.activeTabId === id) {
      const remaining = state.tabs;
      if (remaining.length === 0) {
        setState('activeTabId', null);
        setState('visible', false);
      } else {
        const next = remaining[Math.max(0, idx - 1)] ?? remaining[0];
        await this.setActive(next.id);
      }
    }
  },

  async navigate(rawUrl: string): Promise<void> {
    const url = normalizeUserUrl(rawUrl);
    const tab = this.activeTab;
    if (!tab) return;
    const tabIdx = state.tabs.findIndex(t => t.id === tab.id);
    setState('tabs', tabIdx, (t) => ({
      ...t,
      history: [...t.history.slice(0, t.current + 1), url],
      current: t.current + 1,
      isLoading: true,
    }));
    await browserTabNavigate(tab.id, url).catch(() => {});
  },

  async back(): Promise<void> {
    const tab = this.activeTab;
    if (!tab || tab.current <= 0) return;
    const tabIdx = state.tabs.findIndex(t => t.id === tab.id);
    setState('tabs', tabIdx, 'current', tab.current - 1);
    setState('tabs', tabIdx, 'isLoading', true);
    await browserTabNavigate(tab.id, tab.history[tab.current - 1]).catch(() => {});
  },

  async forward(): Promise<void> {
    const tab = this.activeTab;
    if (!tab || tab.current >= tab.history.length - 1) return;
    const tabIdx = state.tabs.findIndex(t => t.id === tab.id);
    setState('tabs', tabIdx, 'current', tab.current + 1);
    setState('tabs', tabIdx, 'isLoading', true);
    await browserTabNavigate(tab.id, tab.history[tab.current + 1]).catch(() => {});
  },

  async reload(): Promise<void> {
    const tab = this.activeTab;
    if (!tab) return;
    const tabIdx = state.tabs.findIndex(t => t.id === tab.id);
    setState('tabs', tabIdx, 'isLoading', true);
    await browserTabNavigate(tab.id, tab.history[tab.current]).catch(() => {});
  },

  async toggleDevtools(): Promise<void> {
    const tab = this.activeTab;
    if (!tab) return;
    await browserTabToggleDevtools(tab.id).catch(() => {});
  },

  async hide(): Promise<void> {
    setState('visible', false);
    await browserTabsHideAll().catch(() => {});
  },

  async show(): Promise<void> {
    if (!state.activeTabId) return;
    setState('visible', true);
    const b = state.bounds ?? { x: 0, y: 0, w: 800, h: 600 };
    await browserTabOpen({ tabId: state.activeTabId, ...b }).catch(() => {});
  },
};

// Listen for page-loaded events from Rust to update tab state
listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
  const { tab_id, url } = event.payload;
  const idx = state.tabs.findIndex(t => t.id === tab_id);
  if (idx === -1) return;
  setState('tabs', idx, (t) => {
    let hostname = url;
    try {
      hostname = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // malformed URL — keep raw string
    }
    const updatedHistory =
      t.history[t.current] !== url
        ? [...t.history.slice(0, t.current), url, ...t.history.slice(t.current + 1)]
        : t.history;
    return {
      ...t,
      isLoading: false,
      history: updatedHistory,
      title: hostname,
    };
  });
}).catch(() => {});
