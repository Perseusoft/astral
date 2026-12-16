/**
 * Tabs inside a browser panel (#214) — the store half.
 *
 * A browser panel holds tabs (`FloatingPanel.browserTabs`, read through
 * `lib/browser-tabs.ts`); each tab is its own native webview and its own
 * `browserStore` entry keyed by the tab id, so everything that was keyed by
 * "panel id = tab id" (Developer-mode sharing, the DevTools drawer, zoom,
 * find, bookmarks, tab windows) keeps its key and only has to find the tab's
 * panel through `panelOfTab`.
 *
 * Moving a tab between panels (grouping two panels, pulling a tab out) never
 * reloads it: the tab is handed off (`browserStore.handOff`), the body in the
 * old panel unmounts without closing the webview, and the body in the new
 * panel finds it open and only moves it.
 */

import { listen } from '@tauri-apps/api/event';
import { batch } from 'solid-js';
import {
  activeTabOf,
  cycleTab,
  findPanelOfTab,
  groupRefusal,
  insertTab,
  isTabGroupDrop,
  moveTab,
  panelTabs,
  removeTab,
  tabShortcutFor,
  type BrowserTabEntry,
  type TabShortcut,
  type GroupRefusal,
} from '../lib/browser-tabs';
import { canvasSize } from '../lib/canvas-bounds';
import { isTauri } from '../lib/platform';
import { clampToRegion } from '../lib/panel-layout';
import { browserStore, type PageMeta } from './browser';
import { dataStore, newBrowserTabId, type FloatingPanel } from './data';
import { focusedPanelId, focusPanel } from './panel-focus';
import { searchHome } from './search-engine';
import { detachPanel, isDetached } from './tabwin';

/** The browser panel holding `tabId`. Reactive. */
export function panelOfTab(tabId: string): FloatingPanel | undefined {
  return findPanelOfTab(dataStore.panels, tabId);
}

/** Is `tabId` an open tab of some browser panel? Reactive. */
export function tabExists(tabId: string): boolean {
  return !!panelOfTab(tabId);
}

/** The URL a tab is on now, else the one it was opened on, else `null`. */
export function tabUrl(tabId: string): string | null {
  const live = browserStore.currentUrl(tabId);
  if (live) return live;
  const panel = panelOfTab(tabId);
  return panel ? panelTabs(panel).find((t) => t.id === tabId)?.url || null : null;
}

/** Each tab as it is now: at its live URL, so a tab that moves (or is saved) opens where it was. */
function liveTabs(panel: FloatingPanel): BrowserTabEntry[] {
  return panelTabs(panel).map((t) => ({ id: t.id, url: browserStore.currentUrl(t.id) || t.url }));
}

/**
 * Open a new tab in `panelId`, right after the shown one, and show it. Returns
 * the tab id, or `null` when the panel is not a browser panel. The tab inherits
 * the panel's profile: in a private panel it is private too (its own ephemeral
 * jar), and it keeps the violet look (#213).
 */
export function newTab(panelId: string, url: string = searchHome(), opts: { activate?: boolean } = {}): string | null {
  const panel = dataStore.panels.find((p) => p.id === panelId && p.kind === 'browser');
  if (!panel) return null;
  // A panel whose only tab lives in its own window has no page here to add a tab next to.
  if (isDetached(activeTabOf(panel)) && panelTabs(panel).length === 1) return null;
  const id = newBrowserTabId();
  const active = activeTabOf(panel);
  const tabs = insertTab(liveTabs(panel), { id, url }, active);
  dataStore.setBrowserTabs(panel.id, tabs, opts.activate === false ? active : id);
  return id;
}

/** Show `tabId` in its panel. Returns whether the tab was found. */
export function activateTab(tabId: string): boolean {
  const panel = panelOfTab(tabId);
  if (!panel) return false;
  if (activeTabOf(panel) !== tabId) dataStore.setBrowserTabs(panel.id, liveTabs(panel), tabId);
  return true;
}

/**
 * Bring a tab in front of the user: its panel shown, restored, on top, and the
 * tab the one shown. For an agent's `activate_tab`, a test run, the DevTools
 * drawer. Returns the panel, or `undefined` when no panel holds the tab.
 */
export function revealTab(tabId: string): FloatingPanel | undefined {
  const panel = panelOfTab(tabId);
  if (!panel) return undefined;
  if (panel.hidden) dataStore.showPanel(panel.id);
  if (panel.minimized) dataStore.toggleMinimize(panel.id);
  activateTab(tabId);
  dataStore.bringToFront(panel.id);
  return panel;
}

/**
 * Close one tab. The last tab closes its panel. The webview is closed by the
 * tab's body when it unmounts (`BrowserPanelBody`), as for a closed panel.
 */
export function closeTab(tabId: string): boolean {
  const panel = panelOfTab(tabId);
  if (!panel) return false;
  const { tabs, active } = removeTab(liveTabs(panel), activeTabOf(panel), tabId);
  if (active === null) dataStore.closePanel(panel.id);
  else dataStore.setBrowserTabs(panel.id, tabs, active);
  return true;
}

/** Close every tab of the panel but `tabId`, which is then shown. */
export function closeOtherTabs(tabId: string): boolean {
  const panel = panelOfTab(tabId);
  if (!panel) return false;
  const keep = liveTabs(panel).filter((t) => t.id === tabId);
  dataStore.setBrowserTabs(panel.id, keep, tabId);
  return true;
}

/** Move a tab to `toIndex` within its panel's strip. */
export function reorderTab(tabId: string, toIndex: number): boolean {
  const panel = panelOfTab(tabId);
  if (!panel) return false;
  dataStore.setBrowserTabs(panel.id, moveTab(liveTabs(panel), tabId, toIndex), activeTabOf(panel));
  return true;
}

/** Show the next (`1`) or previous (`-1`) tab of the panel, wrapping around. */
export function cycleActiveTab(panelId: string, step: 1 | -1): string | null {
  const panel = dataStore.panels.find((p) => p.id === panelId && p.kind === 'browser');
  if (!panel) return null;
  const tabs = panelTabs(panel);
  if (tabs.length < 2) return null;
  const next = cycleTab(tabs, activeTabOf(panel), step);
  activateTab(next);
  return next;
}

/** Why `sourceId` cannot be dropped onto `targetId` as tabs, `null` when it can. */
export function groupRefusalFor(sourceId: string, targetId: string): GroupRefusal {
  const src = dataStore.panels.find((p) => p.id === sourceId);
  const dst = dataStore.panels.find((p) => p.id === targetId);
  if (!src || !dst) return null;
  return groupRefusal(src, dst);
}

/** Is dropping `sourceId` onto `targetId` a tab grouping (two browser panels)? */
export function isGroupDrop(sourceId: string | null, targetId: string): boolean {
  if (!sourceId || sourceId === targetId) return false;
  return isTabGroupDrop(
    dataStore.panels.find((p) => p.id === sourceId),
    dataStore.panels.find((p) => p.id === targetId),
  );
}

export type GroupResult = 'grouped' | 'refused-profile' | 'not-browser';

/**
 * Drop a browser panel onto another (owner's decision, #214): the source's tabs
 * join the target after its own, the source's shown tab becomes the shown one,
 * and the source panel closes. No webview is reloaded. Refused when the two are
 * on different profiles (private and normal, two project jars).
 */
export function groupPanels(sourceId: string, targetId: string): GroupResult {
  const src = dataStore.panels.find((p) => p.id === sourceId);
  const dst = dataStore.panels.find((p) => p.id === targetId);
  if (!src || !dst || src.id === dst.id || !isTabGroupDrop(src, dst)) return 'not-browser';
  if (groupRefusal(src, dst)) return 'refused-profile';
  const moving = liveTabs(src);
  const shown = activeTabOf(src);
  const tabs = [...liveTabs(dst), ...moving.filter((t) => !panelTabs(dst).some((d) => d.id === t.id))];
  batch(() => {
    for (const t of moving) browserStore.handOff(t.id);
    dataStore.setBrowserTabs(dst.id, tabs, shown);
    dataStore.closePanel(src.id);
  });
  // A body that never unmounted (the source was not on screen) must not keep the flag.
  for (const t of moving) browserStore.takeHandOff(t.id);
  dataStore.bringToFront(dst.id);
  focusPanel(dst.id);
  return 'grouped';
}

/** A panel id for a tab pulled out of a panel that already uses the tab's id as its own. */
function freePanelId(tabId: string): string {
  if (!dataStore.panels.some((p) => p.id === tabId)) return tabId;
  let id = '';
  do id = `browser-panel-${Date.now()}-${Math.floor(Math.random() * 100_000)}`;
  while (dataStore.panels.some((p) => p.id === id));
  return id;
}

/**
 * Pull a tab out of its panel into a panel of its own, without reloading it.
 * `at` is the canvas point (px) the new panel's header goes under (the drop
 * point of a drag); without it the new panel sits a step down and right of the
 * old one. Returns the new panel's id, or `null` when the tab is its panel's
 * only one (nothing to split).
 */
export function splitTab(tabId: string, at?: { x: number; y: number }): string | null {
  const src = panelOfTab(tabId);
  if (!src) return null;
  const all = liveTabs(src);
  if (all.length < 2) return null;
  const tab = all.find((t) => t.id === tabId)!;
  const { tabs, active } = removeTab(all, activeTabOf(src), tabId);
  const box = at
    ? { x: at.x - 80, y: at.y - 18, width: src.width, height: src.height }
    : { x: src.x + 32, y: src.y + 32, width: src.width, height: src.height };
  const rect = clampToRegion(box, canvasSize());
  const panelId = freePanelId(tabId);
  batch(() => {
    browserStore.handOff(tabId);
    dataStore.setBrowserTabs(src.id, tabs, active!);
    dataStore.spawnBrowserPanel(tab.url, { id: panelId, profile: src.browserProfile, rect });
    if (panelId !== tabId) dataStore.setBrowserTabs(panelId, [tab], tabId);
  });
  browserStore.takeHandOff(tabId);
  focusPanel(panelId);
  return panelId;
}

/**
 * "Open in new window" / a panel dragged out of Astral's window (#165) acts on
 * the shown tab: a panel with several tabs first gives that tab a panel of its
 * own (where the old one is), and that panel's page moves to the window.
 */
export async function detachTab(tabId: string): Promise<void> {
  const panel = panelOfTab(tabId);
  if (panel && panelTabs(panel).length > 1) {
    const id = splitTab(tabId);
    if (id) dataStore.movePanel(id, panel.x, panel.y);
  }
  await detachPanel(tabId);
}

/** The browser panel the keyboard acts on: the focused one, if it is a visible browser panel. */
function focusedBrowserPanel(): FloatingPanel | undefined {
  const id = focusedPanelId();
  const panel = id ? dataStore.panels.find((p) => p.id === id) : undefined;
  if (!panel || panel.kind !== 'browser' || panel.hidden || panel.minimized) return undefined;
  // The shown tab is in its own window: the keys belong to that window, not to this panel.
  return isDetached(activeTabOf(panel)) ? undefined : panel;
}

/**
 * Apply a tab shortcut. ⌘T opens a tab in the focused browser panel, else a new
 * browser panel (what ⌘T always did). The others only act on a focused browser
 * panel. Returns whether the key was used.
 */
export function handleTabShortcut(e: KeyboardEvent): boolean {
  const action = tabShortcutFor(e);
  if (!action) return false;
  return applyTabShortcut(action, 'dom');
}

// On macOS the native menu owns these keys (so ⌘W closes a tab, not Astral's window, and the keys work while a
// page has focus); a press that reaches both routes is applied once.
let lastApplied: { key: string; route: 'dom' | 'menu'; at: number } | null = null;
const SAME_PRESS_MS = 80;

/** Apply a tab action from the keyboard (`dom`) or the native menu (`menu`). Returns whether it was used. */
export function applyTabShortcut(action: TabShortcut, route: 'dom' | 'menu' = 'dom'): boolean {
  const key = action.kind === 'cycle' ? `cycle${action.step}` : action.kind;
  const now = Date.now();
  if (lastApplied && lastApplied.key === key && lastApplied.route !== route && now - lastApplied.at < SAME_PRESS_MS) return true;
  lastApplied = { key, route, at: now };
  const panel = focusedBrowserPanel();
  if (action.kind === 'new') {
    if (panel) newTab(panel.id);
    else {
      const id = dataStore.spawnBrowserPanel();
      focusPanel(id);
    }
    return true;
  }
  if (!panel) return false;
  if (action.kind === 'close') closeTab(activeTabOf(panel));
  else cycleActiveTab(panel.id, action.step);
  return true;
}

/** Installs the tab keyboard shortcuts; returns the cleanup. Called once from App. */
export function installTabShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (handleTabShortcut(e)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  let unlisten: (() => void) | null = null;
  let disposed = false;
  if (isTauri()) {
    listen<{ action: string }>('browser:tab-shortcut', (e) => {
      const action = menuTabAction(e.payload?.action);
      if (action) applyTabShortcut(action, 'menu');
    })
      .then((u) => (disposed ? u() : (unlisten = u)))
      .catch(() => {});
  }
  return () => {
    window.removeEventListener('keydown', onKey);
    disposed = true;
    unlisten?.();
  };
}

/** The native menu's tab action names (`zoom_menu.rs`). */
export function menuTabAction(name: unknown): TabShortcut | null {
  switch (name) {
    case 'new': return { kind: 'new' };
    case 'close': return { kind: 'close' };
    case 'next': return { kind: 'cycle', step: 1 };
    case 'prev': return { kind: 'cycle', step: -1 };
    default: return null;
  }
}

function hostWithoutWww(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.replace(/^www\./, '') || null : null;
  } catch {
    return null;
  }
}

/**
 * What a panel is called wherever it is listed: the panel header, the
 * Workspace sidebar row and its filter. A browser panel is named by its shown
 * tab's page (the `<title>`, else the host without `www.`), else the panel's
 * own title. Reactive.
 */
export function panelDisplayTitle(panel: FloatingPanel): string {
  if (panel.kind !== 'browser') return panel.title;
  const tab = activeTabOf(panel);
  return browserStore.title(tab) ?? hostWithoutWww(tabUrl(tab)) ?? panel.title;
}

/** The standard metadata of the page `tabId` shows (favicon, theme colour, site name, description). Reactive. */
export function tabMeta(tabId: string): PageMeta | undefined {
  return browserStore.meta(tabId);
}

/**
 * The page metadata of a panel's shown tab, for every place that lists an "object" that is a web page: the
 * tab strip, the panel header, the Workspace row, and later bookmarks and history rows. `undefined` for a
 * panel that is not a browser panel or whose page has not been read (the caller falls back to a letter or its
 * generic icon). Reactive.
 */
export function panelMeta(panel: FloatingPanel): PageMeta | undefined {
  return panel.kind === 'browser' ? browserStore.meta(activeTabOf(panel)) : undefined;
}

/** Title, host and (when short) description, one per line: the tooltip of a tab or a Workspace row. Reactive. */
export function panelTooltip(panel: FloatingPanel): string {
  return tooltipFor(panelDisplayTitle(panel), hostWithoutWww(tabUrl(activeTabOf(panel))), panelMeta(panel)?.description);
}

/** See [`panelTooltip`]; also used for one tab of the strip. */
export function tooltipFor(title: string, host: string | null, description: string | undefined): string {
  const lines = [title];
  if (host && host !== title) lines.push(host);
  if (description && description.length <= 140) lines.push(description);
  return lines.join('\n');
}
