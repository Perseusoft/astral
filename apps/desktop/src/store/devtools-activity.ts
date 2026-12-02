/**
 * DevTools drawer (GitHub #16) — the main window's mirror of what Rust keeps
 * per tab: network requests, console entries and navigations (`astral_mcp::
 * feed`). It is fed by the same drains as the MCP tools' log but kept apart
 * from it, and its `seq` is the agent's `seq`: a row the agent's log also
 * holds has the same number in `network_requests` / `console_messages`.
 *
 * Rust owns the history and keeps it across reloads; this module keeps what
 * an open drawer needs to draw:
 *
 *  • **Watching.** Opening a tab's drawer calls `devtools_watch({ on: true })`
 *    and then lists everything Rust has (`devtools_*_list`); closing it calls
 *    `devtools_watch({ on: false })`. Reopening lists only what came after the
 *    last `lastSeq`.
 *  • **Live.** `devtools:activity` batches are merged as they come. A request
 *    is re-sent when it completes, same `id`, new `seq`: the newest copy
 *    wins; late resource timing re-sends it with the same `seq`: it replaces.
 *  • **Performance (#33).** Records per document come with the same list /
 *    event / clear cycle (`devtools_perf_list`, `devtools:activity.perf`,
 *    `devtools_activity_clear('perf')`), keyed by record `id`. A backend
 *    without `devtools_perf_list` only leaves the Performance tab empty. A
 *    page's recent loads (`devtools_perf_history`, any tab) are fetched on
 *    demand by the tab and kept here per page.
 *  • **Preserve on reload.** A view setting, on by default. Off, the drawer
 *    only shows the latest navigation; nothing is thrown away, so turning it
 *    back on brings the history back.
 *
 *  • **Agent-driven (`devmcp:devtools-show`).** An agent's `devtools_show`
 *    opens (or closes) a tab's drawer and asks for a view and, in Network, a
 *    request with its Timing details: a one-shot `DrawerFocus` the drawer
 *    takes on mount or when it changes, then consumes. The panel is brought
 *    forward so the user (or a recording) sees it.
 *
 * The drawer is the browser panel's `<>` button and works whether or not
 * Developer mode is on: with it off, a watched tab runs a local-only capture
 * (no agent can read it), so recording starts when the drawer opens. Outside
 * Tauri, or against a backend without these commands (the first "command not
 * found" turns the live half off until the next start), there is nothing to
 * show.
 */

import { createEffect, createRoot, createSignal, on } from 'solid-js';

import {
  DEVMCP_DEVTOOLS_SHOW_EVENT,
  DEVTOOLS_ACTIVITY_EVENT,
  devtoolsActivityClear,
  devtoolsConsoleList,
  devtoolsNavigationsList,
  devtoolsNetworkList,
  devtoolsPerfHistory,
  devtoolsPerfList,
  devtoolsWatch,
  type DevMcpDevtoolsShowEvent,
  type DevtoolsActivityEvent,
  type DevtoolsClearWhat,
  type PerfPage,
  type PerfSample,
} from '../lib/commands';
import { EMPTY_ACTIVITY, applyActivity, type ActivityState } from '../lib/devtools';
import { pageKey } from '../lib/devtools-perf';
import { isTauri } from '../lib/platform';
import { dataStore } from './data';
import { devmcpEnabled, isTabReachable } from './devmcp';

/** How many items the first list asks for, per kind. */
export const INITIAL_LIMIT = 2_000;

/** Tabs, the AI strip, a toolbar and a few rows. */
export const DRAWER_MIN_HEIGHT = 180;
export const DRAWER_DEFAULT_HEIGHT = 340;
const HEIGHT_KEY = 'astral.devtools.drawerHeight';
const PRESERVE_KEY = 'astral.devtools.preserveLog';

const [tabs, setTabs] = createSignal<ReadonlyMap<string, ActivityState>>(new Map());
const [openTabs, setOpenTabs] = createSignal<ReadonlySet<string>>(new Set());
const [loading, setLoading] = createSignal<ReadonlySet<string>>(new Set());
const [unavailable, setUnavailable] = createSignal(false);
const [watchErrors, setWatchErrors] = createSignal<ReadonlyMap<string, string>>(new Map());
const [preserve, setPreserve] = createSignal(readBool(PRESERVE_KEY, true));
const [height, setHeight] = createSignal(readNumber(HEIGHT_KEY, DRAWER_DEFAULT_HEIGHT));
/** One-shot view requests from `devmcp:devtools-show`, per tab. */
const [focuses, setFocuses] = createSignal<ReadonlyMap<string, DrawerFocus>>(new Map());
let focusSeq = 0;
/** Recent loads per page (`pageKey`), newest first. */
const [histories, setHistories] = createSignal<ReadonlyMap<string, readonly PerfSample[]>>(new Map());

/** How many loads the Performance tab compares. */
export const PERF_HISTORY_LIMIT = 10;

const inFlight = new Map<string, Promise<void>>();
const historyInFlight = new Map<string, Promise<void>>();
const again = new Set<string>();

/* ── Persistence (localStorage may be missing or throw) ───────────────────── */

function readRaw(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    /* Private mode or a full quota: the setting just does not stick. */
  }
}

function readBool(key: string, fallback: boolean): boolean {
  const v = readRaw(key);
  return v === 'true' ? true : v === 'false' ? false : fallback;
}

function readNumber(key: string, fallback: number): number {
  const n = Number(readRaw(key));
  return Number.isFinite(n) && n >= DRAWER_MIN_HEIGHT ? n : fallback;
}

/* ── Reading ──────────────────────────────────────────────────────────────── */

/** The backend does not have the activity commands. Reactive. */
export const activityUnavailable = (): boolean => unavailable();

/** A tab's activity; empty before anything arrived. Reactive. */
export function activityOf(tabId: string): ActivityState {
  return tabs().get(tabId) ?? EMPTY_ACTIVITY;
}

/** Why `devtools_watch` refused this tab, if it did. Reactive. */
export function watchError(tabId: string): string | null {
  return watchErrors().get(tabId) ?? null;
}

/**
 * An MCP agent can read this tab's activity: Developer mode is on and the tab
 * is in scope (shared with AI, or the scope covers every browser tab). Only
 * then do prompts carry MCP tool hints. Reactive.
 */
export function agentCanReach(tabId: string): boolean {
  return devmcpEnabled() && isTabReachable(tabId);
}

export function activityLoading(tabId: string): boolean {
  return loading().has(tabId);
}

export function isDrawerOpen(tabId: string | null | undefined): boolean {
  return !!tabId && openTabs().has(tabId);
}

/** "Conservar al recargar". Reactive, remembered. */
export const preserveLog = (): boolean => preserve();

export function setPreserveLog(value: boolean): void {
  setPreserve(value);
  writeRaw(PRESERVE_KEY, String(value));
}

/** The drawer's height in px, remembered across launches. Reactive. */
export const drawerHeight = (): number => height();

/** Set (and remember, unless `persist` is false: mid-drag) the drawer height. */
export function setDrawerHeight(px: number, persist = true): void {
  const next = Math.max(DRAWER_MIN_HEIGHT, Math.round(px));
  setHeight(next);
  if (persist) writeRaw(HEIGHT_KEY, String(next));
}

/* ── Failures ─────────────────────────────────────────────────────────────── */

function isMissingCommand(error: unknown): boolean {
  return /not found|unknown command|no such command/i.test(String(error));
}

function failed(what: string, error: unknown): void {
  if (isMissingCommand(error)) {
    if (!unavailable()) console.info(`[devtools] ${what} is not available; the drawer has no live data.`);
    setUnavailable(true);
    return;
  }
  console.warn(`[devtools] ${what} failed:`, error);
}

/* ── Applying what Rust says ──────────────────────────────────────────────── */

function update(tabId: string, fn: (prev: ActivityState) => ActivityState): void {
  const prev = tabs().get(tabId) ?? EMPTY_ACTIVITY;
  const next = fn(prev);
  if (next === prev) return;
  const map = new Map(tabs());
  map.set(tabId, next);
  setTabs(map);
}

/** `devtools:activity`. */
export function applyActivityEvent(e: DevtoolsActivityEvent | null | undefined): void {
  if (!e || typeof e.tabId !== 'string' || !e.tabId) return;
  update(e.tabId, (prev) => applyActivity(prev, { requests: e.requests, entries: e.entries, navigations: e.navigations, perf: e.perf }));
}

/* ── Commands ─────────────────────────────────────────────────────────────── */

function canCall(): boolean {
  return typeof window !== 'undefined' && isTauri() && !unavailable();
}

async function fetchOnce(tabId: string): Promise<void> {
  const prev = tabs().get(tabId);
  const incremental = !!prev?.loaded;
  const [net, cons, navs, perf] = await Promise.all([
    devtoolsNetworkList(tabId, incremental ? prev!.netSeq : undefined, incremental ? undefined : INITIAL_LIMIT),
    devtoolsConsoleList(tabId, incremental ? prev!.consoleSeq : undefined, incremental ? undefined : INITIAL_LIMIT),
    devtoolsNavigationsList(tabId, incremental ? prev!.navSeq : undefined),
    listPerf(tabId, incremental ? prev!.perfSeq : undefined),
  ]);
  update(tabId, (p) =>
    applyActivity(p, {
      requests: net?.requests,
      entries: cons?.entries,
      navigations: Array.isArray(navs) ? navs : [],
      perf: perf?.records,
      netSeq: Number(net?.lastSeq) || 0,
      consoleSeq: Number(cons?.lastSeq) || 0,
      perfSeq: Number(perf?.lastSeq) || 0,
      loaded: true,
    }),
  );
}

/**
 * `devtools_perf_list`, on its own failure path: a backend from before #33
 * lacks it, and that must not take the network and console down with it.
 */
async function listPerf(tabId: string, sinceSeq: number | undefined): Promise<PerfPage | null> {
  try {
    return await devtoolsPerfList(tabId, sinceSeq || undefined);
  } catch (error) {
    if (!isMissingCommand(error)) console.warn('[devtools] devtools_perf_list failed:', error);
    return null;
  }
}

/* ── A page's recent loads ────────────────────────────────────────────────── */

/** The last loads of the page `url` is on (origin + path), newest first; empty until fetched. Reactive. */
export function perfHistoryOf(url: string | null | undefined): readonly PerfSample[] {
  if (!url) return [];
  return histories().get(pageKey(url)) ?? [];
}

/**
 * Fetch (again) the recent loads of the page `url` is on. Concurrent calls
 * for one page share the request. A backend without the command leaves the
 * history empty.
 */
export function loadPerfHistory(url: string, limit = PERF_HISTORY_LIMIT): Promise<void> {
  if (!url || !canCall()) return Promise.resolve();
  const key = pageKey(url);
  const running = historyInFlight.get(key);
  if (running) return running;
  const task = (async () => {
    try {
      const list = await devtoolsPerfHistory(url, limit);
      const map = new Map(histories());
      map.set(key, Array.isArray(list) ? list : []);
      setHistories(map);
    } catch (error) {
      if (!isMissingCommand(error)) console.warn('[devtools] devtools_perf_history failed:', error);
    } finally {
      historyInFlight.delete(key);
    }
  })();
  historyInFlight.set(key, task);
  return task;
}

/** List a tab's activity: all of it the first time, then what came after `lastSeq`. */
export function loadActivity(tabId: string): Promise<void> {
  if (!canCall()) return Promise.resolve();
  const running = inFlight.get(tabId);
  if (running) {
    again.add(tabId);
    return running;
  }
  const first = !tabs().get(tabId)?.loaded;
  if (first) setLoading(new Set([...loading(), tabId]));
  const task = (async () => {
    try {
      do {
        again.delete(tabId);
        await fetchOnce(tabId);
      } while (again.has(tabId) && canCall());
    } catch (error) {
      failed('devtools_*_list', error);
    } finally {
      inFlight.delete(tabId);
      if (loading().has(tabId)) {
        const next = new Set(loading());
        next.delete(tabId);
        setLoading(next);
      }
    }
  })();
  inFlight.set(tabId, task);
  return task;
}

/**
 * Forget a tab's network, console, performance records or all of them, here
 * and in Rust. Performance history (other loads of a page) is not the tab's
 * and stays.
 */
export async function clearActivity(tabId: string, what: DevtoolsClearWhat): Promise<void> {
  const all = what === 'all';
  update(tabId, (p) => ({
    ...p,
    requests: all || what === 'network' ? [] : p.requests,
    entries: all || what === 'console' ? [] : p.entries,
    perf: all || what === 'perf' ? [] : p.perf,
    navs: all ? [] : p.navs,
  }));
  if (!canCall()) return;
  try {
    await devtoolsActivityClear(tabId, what);
  } catch (error) {
    failed('devtools_activity_clear', error);
  }
}

function setWatchError(tabId: string, message: string | null): void {
  if ((watchErrors().get(tabId) ?? null) === message) return;
  const map = new Map(watchErrors());
  if (message === null) map.delete(tabId);
  else map.set(tabId, message);
  setWatchErrors(map);
}

async function watch(tabId: string, value: boolean): Promise<void> {
  if (!canCall()) return;
  try {
    await devtoolsWatch(tabId, value);
    if (value) setWatchError(tabId, null);
  } catch (error) {
    failed('devtools_watch', error);
    if (value && !isMissingCommand(error)) setWatchError(tabId, String(error));
  }
}

/* ── The drawer being open ────────────────────────────────────────────────── */

export function openDrawer(tabId: string): void {
  if (!tabId || openTabs().has(tabId)) return;
  setOpenTabs(new Set([...openTabs(), tabId]));
  void watch(tabId, true).then(() => loadActivity(tabId));
}

export function closeDrawer(tabId: string): void {
  if (!openTabs().has(tabId)) return;
  const next = new Set(openTabs());
  next.delete(tabId);
  setOpenTabs(next);
  void watch(tabId, false);
}

export function toggleDrawer(tabId: string | null | undefined): void {
  if (!tabId) return;
  if (openTabs().has(tabId)) closeDrawer(tabId);
  else openDrawer(tabId);
}

/** The tab is gone: stop watching and drop what we held for it. */
export function forgetTab(tabId: string): void {
  closeDrawer(tabId);
  if (!tabs().has(tabId)) return;
  const map = new Map(tabs());
  map.delete(tabId);
  setTabs(map);
}

/* ── Agent-driven views (`devmcp:devtools-show`) ──────────────────────────── */

/** The drawer's own tab keys. */
export type DrawerView = 'issues' | 'network' | 'console' | 'perf' | 'streams';

/** What an agent asked the drawer to show. `seq` tells two equal asks apart. */
export interface DrawerFocus {
  view: DrawerView;
  requestId?: string;
  detailTab?: 'timing' | 'response';
  seq: number;
}

const VIEW_OF: Record<string, DrawerView> = { issues: 'issues', network: 'network', console: 'console', performance: 'perf' };

/** The pending ask for this tab's drawer, if any. Reactive. */
export function drawerFocus(tabId: string | null | undefined): DrawerFocus | null {
  return (tabId && focuses().get(tabId)) || null;
}

/** The drawer took the ask: a later remount must not replay it. */
export function consumeDrawerFocus(tabId: string, seq: number): void {
  if (focuses().get(tabId)?.seq !== seq) return;
  const next = new Map(focuses());
  next.delete(tabId);
  setFocuses(next);
}

/**
 * An agent's `devtools_show`: bring the tab's panel forward and open its
 * drawer at the asked view (or close it). Rust already checked the agent may
 * reach the tab. Returns whether anything was done.
 */
export function applyDevtoolsShow(e: DevMcpDevtoolsShowEvent | null | undefined): boolean {
  if (!e || typeof e.tabId !== 'string' || !e.tabId) return false;
  if (e.close === true) {
    consumeDrawerFocus(e.tabId, focuses().get(e.tabId)?.seq ?? -1);
    closeDrawer(e.tabId);
    return true;
  }
  const view = typeof e.view === 'string' ? VIEW_OF[e.view] : undefined;
  if (!view) return false;
  const panel = dataStore.panels.find((p) => p.id === e.tabId);
  if (panel) {
    if (panel.hidden) dataStore.showPanel(panel.id);
    if (panel.minimized) dataStore.toggleMinimize(panel.id);
    dataStore.bringToFront(panel.id);
  }
  const focus: DrawerFocus = { view, seq: ++focusSeq };
  if (view === 'network' && typeof e.requestId === 'string' && e.requestId) {
    focus.requestId = e.requestId;
    if (e.detailTab === 'timing' || e.detailTab === 'response') focus.detailTab = e.detailTab;
  }
  const next = new Map(focuses());
  next.set(e.tabId, focus);
  setFocuses(next);
  openDrawer(e.tabId);
  return true;
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/**
 * Listen to `devtools:activity` and `devmcp:devtools-show`, and re-watch open drawers when Developer
 * mode turns on (Rust may only capture while it is on). Call once from the
 * app shell; returns the cleanup. The listener is a no-op outside Tauri.
 */
export function installDevtoolsActivityBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  let stop: (() => void) | null = null;

  const disposeRoot = createRoot((dispose) => {
    createEffect(
      on(
        devmcpEnabled,
        (enabled) => {
          if (enabled) for (const id of openTabs()) void watch(id, true).then(() => loadActivity(id));
        },
        { defer: true },
      ),
    );
    return dispose;
  });

  if (isTauri()) {
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stops = await Promise.all([
          listen<DevtoolsActivityEvent>(DEVTOOLS_ACTIVITY_EVENT, (e) => applyActivityEvent(e.payload)),
          listen<DevMcpDevtoolsShowEvent>(DEVMCP_DEVTOOLS_SHOW_EVENT, (e) => void applyDevtoolsShow(e.payload)),
        ]);
        const unlisten = () => stops.forEach((s) => s());
        if (disposed) unlisten();
        else stop = unlisten;
      } catch (error) {
        console.warn('[devtools] activity bridge unavailable:', error);
      }
    })();
  }

  return () => {
    disposed = true;
    disposeRoot();
    stop?.();
    stop = null;
  };
}

/** Cold start, for tests. */
export function resetDevtoolsActivityForTests(): void {
  inFlight.clear();
  again.clear();
  historyInFlight.clear();
  setHistories(new Map());
  setTabs(new Map());
  setOpenTabs(new Set<string>());
  setLoading(new Set<string>());
  setUnavailable(false);
  setWatchErrors(new Map());
  setFocuses(new Map());
  setPreserve(true);
  setHeight(DRAWER_DEFAULT_HEIGHT);
}
