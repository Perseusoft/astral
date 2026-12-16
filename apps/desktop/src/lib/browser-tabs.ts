/**
 * Tabs inside a browser panel (#214) — the pure half.
 *
 * A browser panel holds one or more tabs; each tab is its own native webview
 * and its own `browserStore` entry, keyed by the tab id exactly as a one-tab
 * panel always was. A panel saved before tabs existed has no `browserTabs`: it
 * is one tab whose id is the panel id, at `browserUrl`. Every reader goes
 * through `panelTabs` / `activeTabOf`, so both shapes read the same.
 *
 * Nothing here touches a store or a webview: `store/browser-tabs.ts` applies
 * what these functions decide.
 */

import type { TabProfile } from './commands';
import { sameProfile } from './browser-profile';
import { isMac } from './platform';

/** One tab of a browser panel: its id (also its webview's) and the URL it opens on. */
export interface BrowserTabEntry {
  id: string;
  /** Where the webview starts. The live URL is `browserStore.currentUrl(id)`. */
  url: string;
}

/** The fields of a panel this module reads. */
export interface TabbedPanelLike {
  id: string;
  kind?: string;
  browserUrl?: string;
  browserTabs?: readonly BrowserTabEntry[];
  activeTabId?: string;
  browserProfile?: TabProfile;
}

/** The panel's tabs in order. A panel without `browserTabs` is one tab named like the panel. */
export function panelTabs(p: TabbedPanelLike): readonly BrowserTabEntry[] {
  if (p.browserTabs && p.browserTabs.length > 0) return p.browserTabs;
  return [{ id: p.id, url: p.browserUrl ?? '' }];
}

/** The ids of the panel's tabs, in order. */
export function panelTabIds(p: TabbedPanelLike): string[] {
  return panelTabs(p).map((t) => t.id);
}

/** The tab shown in the panel: `activeTabId` when it is one of its tabs, else the first. */
export function activeTabOf(p: TabbedPanelLike): string {
  const tabs = panelTabs(p);
  return p.activeTabId && tabs.some((t) => t.id === p.activeTabId) ? p.activeTabId : tabs[0]!.id;
}

/** Does this browser panel hold the tab? Only browser panels hold tabs. */
export function panelHasTab(p: TabbedPanelLike, tabId: string): boolean {
  return p.kind === 'browser' && panelTabs(p).some((t) => t.id === tabId);
}

/** The browser panel that holds `tabId`, if any. */
export function findPanelOfTab<P extends TabbedPanelLike>(panels: readonly P[], tabId: string): P | undefined {
  return panels.find((p) => panelHasTab(p, tabId));
}

/** Is `tabId` the shown tab of a browser panel? */
export function isActiveTab(panels: readonly TabbedPanelLike[], tabId: string): boolean {
  const p = findPanelOfTab(panels, tabId);
  return !!p && activeTabOf(p) === tabId;
}

/** Insert `tab` right after `afterId` (the end when absent or not found). */
export function insertTab(tabs: readonly BrowserTabEntry[], tab: BrowserTabEntry, afterId?: string): BrowserTabEntry[] {
  const without = tabs.filter((t) => t.id !== tab.id);
  const at = afterId ? without.findIndex((t) => t.id === afterId) : -1;
  if (at < 0) return [...without, tab];
  return [...without.slice(0, at + 1), tab, ...without.slice(at + 1)];
}

/**
 * Remove a tab. When it was the shown one, the tab to its right is shown next,
 * else the one to its left (what traditional browsers do). `tabs` empty means
 * the panel has nothing left and closes.
 */
export function removeTab(
  tabs: readonly BrowserTabEntry[],
  active: string,
  tabId: string,
): { tabs: BrowserTabEntry[]; active: string | null } {
  const at = tabs.findIndex((t) => t.id === tabId);
  if (at < 0) return { tabs: [...tabs], active };
  const next = tabs.filter((t) => t.id !== tabId);
  if (next.length === 0) return { tabs: next, active: null };
  if (active !== tabId) return { tabs: next, active };
  return { tabs: next, active: (next[at] ?? next[at - 1])!.id };
}

/** Move a tab to `toIndex` (clamped) of the list without it. */
export function moveTab(tabs: readonly BrowserTabEntry[], tabId: string, toIndex: number): BrowserTabEntry[] {
  const tab = tabs.find((t) => t.id === tabId);
  if (!tab) return [...tabs];
  const without = tabs.filter((t) => t.id !== tabId);
  const at = Math.max(0, Math.min(without.length, Math.round(toIndex)));
  return [...without.slice(0, at), tab, ...without.slice(at)];
}

/** The tab `step` places from `active`, wrapping around (Ctrl+Tab, ⌘⇧] / ⌘⇧[). */
export function cycleTab(tabs: readonly BrowserTabEntry[], active: string, step: 1 | -1): string {
  if (tabs.length === 0) return active;
  const at = Math.max(0, tabs.findIndex((t) => t.id === active));
  return tabs[(at + step + tabs.length) % tabs.length]!.id;
}

/** Why a drop of one browser panel onto another cannot group them, or `null` when it can. */
export type GroupRefusal = 'profile' | null;

/**
 * Can `source`'s tabs join `target`? Only browser panels on the same jar: a
 * private tab next to a normal one (or two project jars in one panel) would
 * make "which jar is this page on" depend on which tab is in front.
 */
export function groupRefusal(source: TabbedPanelLike, target: TabbedPanelLike): GroupRefusal {
  return sameProfile(source.browserProfile, target.browserProfile) ? null : 'profile';
}

/** Is this panel-on-panel drop a tab grouping (both browser panels) rather than the AI join? */
export function isTabGroupDrop(source: TabbedPanelLike | undefined, target: TabbedPanelLike | undefined): boolean {
  return source?.kind === 'browser' && target?.kind === 'browser';
}

/**
 * Which tab a pointer at `x` would land before, given the strip's tab boxes
 * (left and width, in order). Returns an insertion index in 0..boxes.length.
 */
export function dropIndexAt(x: number, boxes: readonly { left: number; width: number }[]): number {
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (x < b.left + b.width / 2) return i;
  }
  return boxes.length;
}

/** How far (px) a tab must be pulled below the strip before releasing it opens its own panel. */
export const TAB_TEAR_OFF_PX = 24;

/** Has a tab drag left the strip far enough to split the tab out? */
export function isTornOff(pointerY: number, strip: { top: number; bottom: number }): boolean {
  return pointerY > strip.bottom + TAB_TEAR_OFF_PX || pointerY < strip.top - TAB_TEAR_OFF_PX;
}

/**
 * Keyboard: what a key does to the tabs of the focused browser panel, or `null`.
 * ⌘T new tab, ⌘W close the shown tab (Ctrl+T / Ctrl+W on Windows and Linux; on macOS Ctrl+T and Ctrl+W are
 * text-editing keys, so only ⌘ counts there), ⌘⇧] / ⌘⇧[ and
 * Ctrl+Tab / Ctrl+Shift+Tab move between tabs. Physical keys are matched too,
 * since Shift turns `[` into `{` and layouts move brackets around. Alt is left
 * out so AltGr combinations never trigger them.
 */
export type TabShortcut = { kind: 'new' } | { kind: 'close' } | { kind: 'cycle'; step: 1 | -1 };

export function tabShortcutFor(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
  mac: boolean = isMac(),
): TabShortcut | null {
  if (e.altKey) return null;
  if (e.ctrlKey && !e.metaKey && (e.key === 'Tab' || e.code === 'Tab')) return { kind: 'cycle', step: e.shiftKey ? -1 : 1 };
  if (!(mac ? e.metaKey : e.ctrlKey)) return null;
  const key = e.key.toLowerCase();
  if (!e.shiftKey && (key === 't' || e.code === 'KeyT')) return { kind: 'new' };
  if (!e.shiftKey && (key === 'w' || e.code === 'KeyW')) return { kind: 'close' };
  if (e.shiftKey && (e.key === ']' || e.key === '}' || e.code === 'BracketRight')) return { kind: 'cycle', step: 1 };
  if (e.shiftKey && (e.key === '[' || e.key === '{' || e.code === 'BracketLeft')) return { kind: 'cycle', step: -1 };
  return null;
}

/**
 * A saved `browserTabs` value, checked: string ids and URLs, no duplicate ids,
 * no id another panel already holds (`taken`). `null` when nothing usable is
 * left (the panel then reads as the one tab it was before tabs).
 */
export function parseSavedTabs(raw: unknown, taken: ReadonlySet<string> = new Set()): BrowserTabEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: BrowserTabEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { id, url } = item as { id?: unknown; url?: unknown };
    if (typeof id !== 'string' || !id || typeof url !== 'string') continue;
    if (seen.has(id) || taken.has(id)) continue;
    seen.add(id);
    out.push({ id, url });
  }
  return out.length > 0 ? out : null;
}
