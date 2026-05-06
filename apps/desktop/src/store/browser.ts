import { createStore } from 'solid-js/store';
import {
  browserOpen,
  browserContentNavigate,
  browserWindowClose,
  browserRequestNewTab,
  browserListTabs,
  type BrowserTab,
} from '../lib/commands';

interface BrowserState {
  /** True when the browser window is known to be open. */
  windowOpen: boolean;
  /**
   * Snapshot of tabs reported by the Rust backend.
   * In the new architecture this is always 0 or 1 entries
   * (the single window), but kept for backward compat.
   */
  tabs: BrowserTab[];
}

const [state, setState] = createStore<BrowserState>({
  windowOpen: false,
  tabs: [],
});

export const browserStore = {
  get windowOpen() {
    return state.windowOpen;
  },

  /** @deprecated Use tabs from the chrome webview internal state instead. */
  get tabs() {
    return state.tabs;
  },

  /**
   * Open the browser window (creates it if not open, focuses it if open).
   * The chrome webview starts with google.com by default.
   */
  async openWindow(): Promise<void> {
    try {
      await browserOpen();
      setState('windowOpen', true);
    } catch (e) {
      console.error('[browser] openWindow failed:', e);
      throw e;
    }
  },

  /**
   * Open the browser window and navigate to a URL.
   * If the window is already open a new tab request is emitted.
   */
  async openTab(url: string): Promise<void> {
    const finalUrl = url.trim() || 'https://www.google.com';
    try {
      await browserOpen();
      setState('windowOpen', true);
      await browserContentNavigate(finalUrl);
    } catch (e) {
      console.error('[browser] openTab failed:', e);
      throw e;
    }
  },

  /** Open the browser window and load Google. */
  async openHomepage(): Promise<void> {
    return this.openTab('https://www.google.com');
  },

  /** Request the chrome webview to open a new empty tab. */
  async newTab(): Promise<void> {
    try {
      await browserRequestNewTab();
      setState('windowOpen', true);
    } catch (e) {
      console.error('[browser] newTab failed:', e);
    }
  },

  /** Close the browser window entirely. */
  async closeWindow(): Promise<void> {
    try {
      await browserWindowClose();
    } catch (e) {
      console.error('[browser] closeWindow failed:', e);
    }
    setState('windowOpen', false);
    setState('tabs', []);
  },

  /**
   * Refresh window state from Rust.
   * In the new architecture returns 0 or 1 entries.
   */
  async refresh(): Promise<void> {
    try {
      const tabs = await browserListTabs();
      setState('tabs', tabs);
      setState('windowOpen', tabs.length > 0);
    } catch (e) {
      console.warn('[browser] refresh failed:', e);
    }
  },

  // ── Legacy shim ──────────────────────────────────────────────────────────────
  // Kept so components that call browserStore.closeTab() don't break.
  async closeTab(_label: string): Promise<void> {
    return this.closeWindow();
  },

  async focusTab(_label: string): Promise<void> {
    if (state.windowOpen) {
      await browserOpen(); // focuses the existing window
    }
  },
};
