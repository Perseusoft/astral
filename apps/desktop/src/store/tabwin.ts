/**
 * The main window's side of tab windows (#165): the events Rust sends when a
 * panel's page moves to its own window and back, the first sync at startup, and
 * the two actions (`detachPanel`, `attachPanel`). The state itself is
 * `store/tabwin-state.ts`; the contract is the doc comment of
 * `src-tauri/src/tabwin/mod.rs`.
 *
 * What a detached panel is, here: still in `dataStore` (so it keeps its place,
 * and comes back where it was), not drawn, and never positioned by the canvas.
 * `browser:attached` with `closed` means the tab died in its window: the panel
 * is removed.
 */

import { listen } from '@tauri-apps/api/event';
import { browserAttach, browserDetach, tabwinList } from '../lib/commands';
import {
  BROWSER_ATTACHED_EVENT, BROWSER_DETACHED_EVENT, TABWIN_WINDOWS_EVENT,
  type BrowserAttachedEvent, type BrowserDetachedEvent, type TabWinSummary,
} from '../tabwin/types';
import { dataStore } from './data';
import { activeTabOf as activeTabOfPanel, findPanelOfTab, panelTabs } from '../lib/browser-tabs';
import { clearPanelFocus } from './panel-focus';
import { applyWindows, isDetached, markAttached, markDetached } from './tabwin-state';

export { detachedInfo, isDetached, tabWindows, windowOfTab } from './tabwin-state';

export function handleDetached(e: BrowserDetachedEvent): void {
  markDetached(e.tabId, e.windowLabel, e.restored === true);
  // The page left the panel: the tab keys must not act on it any more.
  const panel = findPanelOfTab(dataStore.panels, e.tabId);
  if (panel && activeTabOfPanel(panel) === e.tabId) clearPanelFocus(panel.id);
}

export function handleAttached(e: BrowserAttachedEvent): void {
  markAttached(e.tabId);
  // The tab closed in its window: there is no page to show, so no panel either.
  // A tab of a panel with others (#214) leaves only itself.
  if (e.closed !== true) return;
  const panel = findPanelOfTab(dataStore.panels, e.tabId);
  if (!panel) return;
  const rest = panelTabs(panel).filter((t) => t.id !== e.tabId);
  if (rest.length === 0) dataStore.closePanel(panel.id);
  else dataStore.setBrowserTabs(panel.id, rest, panel.activeTabId && panel.activeTabId !== e.tabId ? panel.activeTabId : rest[0]!.id);
}

/** Asks Rust for the open tab windows and takes that as the truth. */
export async function syncTabWindows(): Promise<void> {
  try {
    applyWindows(await tabwinList());
  } catch (e) {
    // An older backend, or Linux where windows are off: no windows is the answer.
    console.warn('[tabwin] list failed:', e);
  }
}

/** Moves a canvas panel's page into a window of its own. Rejects with Rust's message. */
export async function detachPanel(tabId: string): Promise<void> {
  if (isDetached(tabId)) return;
  const { windowLabel } = await browserDetach(tabId);
  // The event normally arrives first; this covers it being late.
  if (!isDetached(tabId)) markDetached(tabId, windowLabel);
}

/** "Return to canvas". The `browser:attached` event does the rest. */
export async function attachPanel(tabId: string): Promise<void> {
  await browserAttach(tabId);
}

/** Installs the listeners and syncs once. Returns the cleanup. Called once from App. */
export function installTabwinBridge(): () => void {
  const unlisten: Array<() => void> = [];
  let disposed = false;
  const add = (p: Promise<() => void>) => p.then((u) => (disposed ? u() : unlisten.push(u))).catch(() => {});
  add(listen<BrowserDetachedEvent>(BROWSER_DETACHED_EVENT, (e) => handleDetached(e.payload)));
  add(listen<BrowserAttachedEvent>(BROWSER_ATTACHED_EVENT, (e) => handleAttached(e.payload)));
  add(listen<TabWinSummary[]>(TABWIN_WINDOWS_EVENT, (e) => applyWindows(e.payload)));
  void syncTabWindows();
  return () => {
    disposed = true;
    unlisten.splice(0).forEach((u) => u());
  };
}
