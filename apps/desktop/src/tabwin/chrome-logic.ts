/**
 * The pure parts of the tab window's chrome (#165): what the address field
 * sends, which tab is active, how the agent banner reads. `TabwinApp.tsx` only
 * renders what these and Rust's `tabwin:state` say.
 */

import { searchHome, searchUrlFor } from '../store/search-engine';
import type { TabWinState, TabWinTab } from './types';

/** How often the chrome re-reads `tabwin_info` for an SPA's URL (ms). */
export const POLL_MS = 1000;

/** Same rule as the canvas address bar (`normalizeUserUrl`): a URL, a host, or a search. */
export function normalizeAddress(input: string): string {
  const raw = input.trim();
  if (!raw) return searchHome();
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(raw)) return 'https://' + raw;
  return searchUrlFor(raw);
}

/** The tab the window shows: the one marked active, else the one `activeTabId` names, else the first. */
export function activeTabOf(state: TabWinState | null): TabWinTab | null {
  if (!state) return null;
  return (
    state.tabs.find((t) => t.active) ??
    state.tabs.find((t) => t.tabId === state.activeTabId) ??
    state.tabs[0] ??
    null
  );
}

/** What a tab's chip says: its title, else its address, else a placeholder from the caller. */
export function tabLabel(tab: Pick<TabWinTab, 'title' | 'url'>, untitled: string): string {
  return tab.title.trim() || tab.url || untitled;
}
