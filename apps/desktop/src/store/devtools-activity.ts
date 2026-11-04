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
 *  • **Preserve on reload.** A view setting, on by default. Off, the drawer
 *    only shows the latest navigation; nothing is thrown away, so turning it
 *    back on brings the history back.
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
  DEVTOOLS_ACTIVITY_EVENT,
  devtoolsActivityClear,
  devtoolsConsoleList,
  devtoolsNavigationsList,
  devtoolsNetworkList,
  devtoolsWatch,
  type DevtoolsActivityEvent,
  type DevtoolsClearWhat,
} from '../lib/commands';
import { EMPTY_ACTIVITY, applyActivity, type ActivityState } from '../lib/devtools';
import { isTauri } from '../lib/platform';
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

const inFlight = new Map<string, Promise<void>>();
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
  update(e.tabId, (prev) => applyActivity(prev, { requests: e.requests, entries: e.entries, navigations: e.navigations }));
}

/* ── Commands ─────────────────────────────────────────────────────────────── */

function canCall(): boolean {
  return typeof window !== 'undefined' && isTauri() && !unavailable();
}

async function fetchOnce(tabId: string): Promise<void> {
  const prev = tabs().get(tabId);
  const incremental = !!prev?.loaded;
  const [net, cons, navs] = await Promise.all([
    devtoolsNetworkList(tabId, incremental ? prev!.netSeq : undefined, incremental ? undefined : INITIAL_LIMIT),
    devtoolsConsoleList(tabId, incremental ? prev!.consoleSeq : undefined, incremental ? undefined : INITIAL_LIMIT),
    devtoolsNavigationsList(tabId, incremental ? prev!.navSeq : undefined),
  ]);
  update(tabId, (p) =>
    applyActivity(p, {
      requests: net?.requests,
      entries: cons?.entries,
      navigations: Array.isArray(navs) ? navs : [],
      netSeq: Number(net?.lastSeq) || 0,
      consoleSeq: Number(cons?.lastSeq) || 0,
      loaded: true,
    }),
  );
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

/** Forget a tab's network, console or both, here and in Rust. */
export async function clearActivity(tabId: string, what: DevtoolsClearWhat): Promise<void> {
  update(tabId, (p) => ({
    ...p,
    requests: what === 'console' ? p.requests : [],
    entries: what === 'network' ? p.entries : [],
    navs: what === 'all' ? [] : p.navs,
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

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/**
 * Listen to `devtools:activity`, and re-watch open drawers when Developer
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
        const unlisten = await listen<DevtoolsActivityEvent>(DEVTOOLS_ACTIVITY_EVENT, (e) => applyActivityEvent(e.payload));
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
  setTabs(new Map());
  setOpenTabs(new Set<string>());
  setLoading(new Set<string>());
  setUnavailable(false);
  setWatchErrors(new Map());
  setPreserve(true);
  setHeight(DRAWER_DEFAULT_HEIGHT);
}
