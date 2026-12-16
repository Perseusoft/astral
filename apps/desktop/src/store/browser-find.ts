/**
 * Find in page for browser panels (#156). Rust owns the search (`browser_find*`
 * run a script in the tab's isolated world and paint the highlights); this
 * mirrors the last result per panel for the find strip and the match rail.
 *
 * Triggers: `browser:find-shortcut` from the native menu (works while the page
 * has focus), and a window keydown for Cmd/Ctrl+F/G pressed in a panel's chrome
 * (the only route on Windows and Linux, which have no menu). Both can fire for
 * one key press, so `shouldHandle` drops the second.
 *
 * Which panel: the one the user last used (`lastUsedBrowserPanel`), else the
 * frontmost visible browser panel. With no browser panel nothing happens.
 */

import { createStore } from 'solid-js/store';
import { listen } from '@tauri-apps/api/event';
import {
  browserFind, browserFindClear, browserFindGo,
  type FindOptions, type FindResult, type FindTarget,
} from '../lib/commands';
import { clampIndex, findActionForKey, isFindAction, type FindAction } from '../lib/browser-find';
import { dataStore, frontmostBrowserTabId } from './data';
import { resolveZoomTarget } from '../lib/browser-zoom';
import { lastUsedBrowserPanel, panelIdOf } from './browser-zoom';

export const FIND_DEBOUNCE_MS = 150;

export interface FindState {
  open: boolean;
  query: string;
  options: Required<FindOptions>;
  result: FindResult | null;
  /** Bumped each time the strip must take focus and select its text. */
  focusTick: number;
}

const [findStates, setFindStates] = createStore<Record<string, FindState>>({});

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Per panel: a result older than the newest request is dropped. */
const seqs = new Map<string, number>();

const moveSeqs = new Map<string, number>();

function nextSeq(panelId: string): number {
  const n = (seqs.get(panelId) ?? 0) + 1;
  seqs.set(panelId, n);
  return n;
}

/** The find state of a panel, or undefined before the first open. */
export function findState(panelId: string): FindState | undefined {
  return findStates[panelId];
}

export function isFindOpen(panelId: string): boolean {
  return findStates[panelId]?.open === true;
}

function cancelTimer(panelId: string): void {
  const t = timers.get(panelId);
  if (t) clearTimeout(t);
  timers.delete(panelId);
}

/** Opens (or refocuses) the strip; a remembered query is searched again. */
export function openFind(panelId: string): void {
  const existing = findStates[panelId];
  if (!existing) {
    setFindStates(panelId, { open: true, query: '', options: { matchCase: false, wholeWord: false }, result: null, focusTick: 1 });
    return;
  }
  setFindStates(panelId, { open: true, focusTick: existing.focusTick + 1 });
  if (existing.query && !existing.open) void runSearch(panelId);
}

/** Closes the strip and clears the page's highlights. */
export function closeFind(panelId: string): void {
  if (!findStates[panelId]?.open) return;
  cancelTimer(panelId);
  nextSeq(panelId);
  setFindStates(panelId, { open: false, result: null });
  void browserFindClear(panelId).catch((e) => console.warn('[find] clear failed:', e));
}

/** The tab closed: drop what was held for it. */
export function forgetTabFind(panelId: string): void {
  cancelTimer(panelId);
  seqs.delete(panelId);
  moveSeqs.delete(panelId);
  setFindStates(panelId, undefined as never);
}

async function runSearch(panelId: string): Promise<void> {
  cancelTimer(panelId);
  const s = findStates[panelId];
  if (!s?.open) return;
  const seq = nextSeq(panelId);
  try {
    const result = await browserFind(panelId, s.query, { ...s.options });
    if (seqs.get(panelId) === seq && findStates[panelId]?.open) setFindStates(panelId, { result: s.query ? result : null });
  } catch (e) {
    console.warn('[find] search failed:', e);
    if (seqs.get(panelId) === seq) setFindStates(panelId, { result: null });
  }
}

/** Types into the query: searched after a short pause, at once when emptied. */
export function setFindQuery(panelId: string, query: string): void {
  if (!findStates[panelId]) return;
  setFindStates(panelId, { query });
  cancelTimer(panelId);
  if (query === '') {
    void runSearch(panelId);
    return;
  }
  timers.set(panelId, setTimeout(() => void runSearch(panelId), FIND_DEBOUNCE_MS));
}

/** Whether a typed query has not been searched yet. */
export function hasPendingSearch(panelId: string): boolean {
  return timers.has(panelId);
}

/** Searches now, without waiting for the debounce. */
export function flushFindSearch(panelId: string): Promise<void> {
  return runSearch(panelId);
}

export function toggleFindOption(panelId: string, key: keyof FindOptions): void {
  const s = findStates[panelId];
  if (!s) return;
  setFindStates(panelId, 'options', key, !s.options[key]);
  void runSearch(panelId);
}

/** Moves to a match and records where it landed. A changed count means the page changed: search again. */
export async function findGo(panelId: string, target: FindTarget): Promise<void> {
  const s = findStates[panelId];
  if (!s?.open || !s.result || s.result.count === 0) return;
  const seq = (moveSeqs.get(panelId) ?? 0) + 1;
  moveSeqs.set(panelId, seq);
  const searchSeq = seqs.get(panelId);
  try {
    const move = await browserFindGo(panelId, target);
    // Dropped when a newer move or a newer search started meanwhile.
    if (moveSeqs.get(panelId) !== seq || seqs.get(panelId) !== searchSeq || !findStates[panelId]?.open) return;
    if (move.count !== s.result.count) {
      void runSearch(panelId);
      return;
    }
    setFindStates(panelId, 'result', { current: move.current, count: move.count });
  } catch (e) {
    console.warn('[find] go failed:', e);
  }
}

export function findNext(panelId: string): Promise<void> {
  return findGo(panelId, 'next');
}

export function findPrev(panelId: string): Promise<void> {
  return findGo(panelId, 'prev');
}

/** ArrowDown/ArrowUp: one match further or back, stopping at the ends (no wrap). */
export function findStep(panelId: string, delta: 1 | -1): Promise<void> {
  const r = findStates[panelId]?.result;
  if (!r) return Promise.resolve();
  const to = clampIndex(r.current, delta, r.count);
  return to < 0 || to === r.current ? Promise.resolve() : findGo(panelId, to);
}

// ── Shortcuts ────────────────────────────────────────────────────────────────

const DUPLICATE_WINDOW_MS = 80;
let lastKeyboard: { source: 'dom' | 'menu'; action: FindAction; at: number } | null = null;

/** False when the other keyboard source just delivered this same action. */
export function shouldHandle(source: 'dom' | 'menu', action: FindAction, now = Date.now()): boolean {
  const last = lastKeyboard;
  lastKeyboard = { source, action, at: now };
  return !(last && last.source !== source && last.action === action && now - last.at < DUPLICATE_WINDOW_MS);
}

export function resetFindGuard(): void {
  lastKeyboard = null;
}

/** The panel a find shortcut acts on, or null when there is no browser panel. */
export function findTargetPanel(): string | null {
  return lastUsedBrowserPanel() ?? frontmostBrowserTabId(dataStore.panels);
}

function perform(panelId: string, action: FindAction): void {
  if (action === 'open') {
    openFind(panelId);
    return;
  }
  // Next and previous only mean something while the strip is open.
  if (!isFindOpen(panelId)) return;
  void (action === 'next' ? findNext(panelId) : findPrev(panelId));
}

function onKeyDown(e: KeyboardEvent): void {
  const action = findActionForKey(e);
  if (!action) return;
  // The shown tab of the visible browser panel the key was pressed in (#214).
  const id = resolveZoomTarget(panelIdOf(e.target), dataStore.panels);
  if (!id) return;
  e.preventDefault();
  if (shouldHandle('dom', action)) perform(id, action);
}

/** Installs the Tauri listeners; returns the cleanup. Called once from App. */
export function installBrowserFindBridge(): () => void {
  const unlisten: Array<() => void> = [];
  let disposed = false;
  const add = (p: Promise<() => void>) =>
    p.then((u) => (disposed ? u() : unlisten.push(u))).catch(() => {});

  add(listen<{ action: FindAction }>('browser:find-shortcut', (event) => {
    const action = event.payload.action;
    if (!isFindAction(action)) return;
    const id = findTargetPanel();
    if (!id || !shouldHandle('menu', action)) return;
    perform(id, action);
  }));
  // The page finished loading: the matches Rust last returned belong to the
  // previous document, so search again while the strip is open.
  add(listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
    const id = event.payload.tab_id;
    if (isFindOpen(id) && findStates[id]?.query) void runSearch(id);
  }));
  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    disposed = true;
    unlisten.splice(0).forEach((u) => u());
  };
}
