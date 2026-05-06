import { createStore } from 'solid-js/store';
import {
  browserOpenTab,
  browserCloseTab,
  browserFocusTab,
  browserListTabs,
  type BrowserTab,
} from '../lib/commands';

interface BrowserState {
  tabs: BrowserTab[];
}

const [state, setState] = createStore<BrowserState>({ tabs: [] });

export const browserStore = {
  get tabs() {
    return state.tabs;
  },

  async openTab(url: string): Promise<void> {
    const finalUrl = url.trim() || 'https://www.google.com';
    try {
      const tab = await browserOpenTab(finalUrl);
      setState('tabs', (prev) => [...prev, tab]);
    } catch (e) {
      console.error('[browser] openTab failed:', e);
      throw e;
    }
  },

  async openHomepage(): Promise<void> {
    return this.openTab('https://www.google.com');
  },

  async closeTab(label: string): Promise<void> {
    try {
      await browserCloseTab(label);
    } catch (e) {
      console.error('[browser] closeTab failed:', e);
    }
    setState('tabs', (prev) => prev.filter((t) => t.label !== label));
  },

  async focusTab(label: string): Promise<void> {
    try {
      await browserFocusTab(label);
    } catch (e) {
      console.error('[browser] focusTab failed:', e);
    }
  },

  async refresh(): Promise<void> {
    try {
      const tabs = await browserListTabs();
      setState('tabs', tabs);
    } catch (e) {
      console.warn('[browser] refresh failed:', e);
    }
  },
};
