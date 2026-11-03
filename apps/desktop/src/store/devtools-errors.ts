/**
 * Error Inbox — the main window's mirror of what Rust collected per tab.
 *
 * Rust owns the errors (capture, grouping, redaction, the seen marker). This
 * module keeps just enough to draw a panel's badge and its list:
 *
 *  • **Summary.** `devtools_errors_summary` once Developer mode is on (at
 *    boot, or when the user turns it on), then `devtools:errors` keeps each
 *    tab's `{ total, unseen }` current.
 *  • **Lists.** Fetched when a panel's inbox opens (`devtools_errors_list`),
 *    then incrementally with `sinceSeq` = the last `nextSeq`; a group that
 *    comes back replaces the one with its id. While a list is loaded, each
 *    event's `latest` is merged at once and an incremental fetch follows.
 *  • **Seen.** Opening a tab's inbox calls `devtools_errors_mark_seen`, and
 *    the badge drops to the total.
 *
 * Everything degrades to "no errors": outside Tauri, with Developer mode off,
 * or against a backend that does not have these commands yet (the first
 * "command not found" turns the store off until the next start).
 *
 * Plain signals replaced whole, like `store/devmcp.ts`.
 */

import { createEffect, createRoot, createSignal, on } from 'solid-js';

import {
  DEVTOOLS_ERRORS_EVENT,
  devtoolsErrorsClear,
  devtoolsErrorsList,
  devtoolsErrorsMarkSeen,
  devtoolsErrorsSummary,
  type DevtoolsErrorsEvent,
  type ErrorGroup,
  type ErrorList,
  type ErrorSummary,
} from '../lib/commands';
import { sortGroups } from '../lib/error-inbox';
import { isTauri } from '../lib/platform';
import { devmcpEnabled } from './devmcp';

/** How long a badge pulses after a new error. */
export const PULSE_MS = 900;

export interface TabErrorCounts {
  total: number;
  unseen: number;
}

export interface TabErrorList {
  groups: ErrorGroup[];
  nextSeq: number;
}

const [counts, setCounts] = createSignal<ReadonlyMap<string, TabErrorCounts>>(new Map());
const [lists, setLists] = createSignal<ReadonlyMap<string, TabErrorList>>(new Map());
const [loading, setLoading] = createSignal<ReadonlySet<string>>(new Set());
const [pulses, setPulses] = createSignal<ReadonlyMap<string, number>>(new Map());
const [unavailable, setUnavailable] = createSignal(false);

const pulseTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** One list request at a time per tab; a second asks for another round. */
const inFlight = new Map<string, Promise<void>>();
const again = new Set<string>();

/** The inbox works here: Developer mode is on and the backend has the commands. */
export const errorsActive = (): boolean => devmcpEnabled() && !unavailable();

/** A tab's counts. `{0, 0}` when there are none or the inbox is off. Reactive. */
export function errorCounts(tabId: string | null | undefined): TabErrorCounts {
  if (!tabId || !errorsActive()) return { total: 0, unseen: 0 };
  return counts().get(tabId) ?? { total: 0, unseen: 0 };
}

/** A tab's loaded groups, newest first, or `null` before the first fetch. Reactive. */
export function errorList(tabId: string): TabErrorList | null {
  return lists().get(tabId) ?? null;
}

export function errorsLoading(tabId: string): boolean {
  return loading().has(tabId);
}

/** A new error arrived on this tab within the last `PULSE_MS`. Reactive. */
export function errorPulse(tabId: string | null | undefined): number | null {
  return tabId ? pulses().get(tabId) ?? null : null;
}

/* ── Failures ─────────────────────────────────────────────────────────────── */

/** Tauri's answer for a command the backend was not built with. */
function isMissingCommand(error: unknown): boolean {
  return /not found|unknown command|no such command/i.test(String(error));
}

function failed(what: string, error: unknown): void {
  if (isMissingCommand(error)) {
    if (!unavailable()) console.info(`[errors] ${what} is not available; the Error Inbox is off.`);
    setUnavailable(true);
    return;
  }
  console.warn(`[errors] ${what} failed:`, error);
}

/* ── Applying what Rust says ──────────────────────────────────────────────── */

function setCount(tabId: string, next: TabErrorCounts): void {
  const prev = counts().get(tabId);
  if (prev && prev.total === next.total && prev.unseen === next.unseen) return;
  const map = new Map(counts());
  map.set(tabId, next);
  setCounts(map);
}

function isGroup(g: unknown): g is ErrorGroup {
  const v = g as ErrorGroup | null;
  return !!v && typeof v === 'object' && typeof v.id === 'string' && typeof v.seq === 'number' && typeof v.kind === 'string';
}

function mergeGroups(tabId: string, incoming: readonly ErrorGroup[], nextSeq?: number): void {
  const prev = lists().get(tabId);
  if (!prev) return;
  const byId = new Map(prev.groups.map((g) => [g.id, g]));
  for (const g of incoming) {
    if (!isGroup(g)) continue;
    const old = byId.get(g.id);
    if (!old || old.seq <= g.seq) byId.set(g.id, g);
  }
  const map = new Map(lists());
  map.set(tabId, { groups: sortGroups([...byId.values()]), nextSeq: Math.max(prev.nextSeq, nextSeq ?? 0) });
  setLists(map);
}

function pulse(tabId: string): void {
  const map = new Map(pulses());
  map.set(tabId, Date.now());
  setPulses(map);
  const old = pulseTimers.get(tabId);
  if (old) clearTimeout(old);
  pulseTimers.set(
    tabId,
    setTimeout(() => {
      pulseTimers.delete(tabId);
      const next = new Map(pulses());
      next.delete(tabId);
      setPulses(next);
    }, PULSE_MS),
  );
}

/** `devtools_errors_summary`. Replaces every tab's counts. */
export function applyErrorSummary(summary: ErrorSummary | null | undefined): void {
  if (!summary || !Array.isArray(summary.tabs)) return;
  const map = new Map<string, TabErrorCounts>();
  for (const s of summary.tabs) {
    if (s && typeof s.tabId === 'string') map.set(s.tabId, { total: Number(s.total) || 0, unseen: Number(s.unseen) || 0 });
  }
  setCounts(map);
}

/** `devtools:errors`. */
export function applyErrorsEvent(e: DevtoolsErrorsEvent | null | undefined): void {
  if (!e || typeof e.tabId !== 'string' || !e.tabId) return;
  setCount(e.tabId, { total: Number(e.total) || 0, unseen: Number(e.unseen) || 0 });
  // Every event is one more occurrence, new group or repeat.
  pulse(e.tabId);
  if (lists().has(e.tabId)) {
    if (isGroup(e.latest)) mergeGroups(e.tabId, [e.latest]);
    void loadErrors(e.tabId);
    if (openTabs.has(e.tabId)) void markErrorsSeen(e.tabId);
  }
}

/* ── Commands ─────────────────────────────────────────────────────────────── */

function canCall(): boolean {
  return typeof window !== 'undefined' && isTauri() && errorsActive();
}

/** Ask Rust for every tab's counts. */
export async function refreshErrorSummary(): Promise<void> {
  if (!canCall()) return;
  try {
    applyErrorSummary(await devtoolsErrorsSummary());
  } catch (error) {
    failed('devtools_errors_summary', error);
  }
}

async function fetchOnce(tabId: string): Promise<void> {
  const prev = lists().get(tabId);
  const next: ErrorList = await devtoolsErrorsList(tabId, prev ? prev.nextSeq : undefined);
  if (!next || !Array.isArray(next.groups)) return;
  if (!prev || !lists().has(tabId)) {
    const map = new Map(lists());
    map.set(tabId, { groups: sortGroups(next.groups.filter(isGroup)), nextSeq: Number(next.nextSeq) || 0 });
    setLists(map);
  } else {
    mergeGroups(tabId, next.groups, Number(next.nextSeq) || 0);
  }
}

/**
 * Fetch a tab's list: the whole of it the first time, then only what changed
 * since the last `nextSeq`.
 */
export function loadErrors(tabId: string): Promise<void> {
  if (!canCall()) return Promise.resolve();
  const running = inFlight.get(tabId);
  if (running) {
    again.add(tabId);
    return running;
  }
  const first = !lists().has(tabId);
  if (first) setLoading(new Set([...loading(), tabId]));
  const task = (async () => {
    try {
      do {
        again.delete(tabId);
        await fetchOnce(tabId);
      } while (again.has(tabId) && errorsActive());
    } catch (error) {
      failed('devtools_errors_list', error);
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

/** Forget a tab's errors, here and in Rust. */
export async function clearErrors(tabId: string): Promise<void> {
  if (!canCall()) return;
  try {
    await devtoolsErrorsClear(tabId);
    setCount(tabId, { total: 0, unseen: 0 });
    const map = new Map(lists());
    map.set(tabId, { groups: [], nextSeq: lists().get(tabId)?.nextSeq ?? 0 });
    setLists(map);
  } catch (error) {
    failed('devtools_errors_clear', error);
  }
}

/** The user has looked: the badge stops counting these as new. */
export async function markErrorsSeen(tabId: string): Promise<void> {
  if (!canCall()) return;
  const prev = counts().get(tabId);
  if (prev && prev.unseen > 0) setCount(tabId, { total: prev.total, unseen: 0 });
  try {
    await devtoolsErrorsMarkSeen(tabId);
  } catch (error) {
    failed('devtools_errors_mark_seen', error);
  }
}

/* ── An inbox being open ──────────────────────────────────────────────────── */

const openTabs = new Set<string>();

/**
 * A panel's inbox opened: load (or refresh) its list and mark it seen.
 * Returns the matching close; while open, new errors are marked seen as they come.
 */
export function openErrorInbox(tabId: string): () => void {
  openTabs.add(tabId);
  void loadErrors(tabId);
  void markErrorsSeen(tabId);
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    openTabs.delete(tabId);
  };
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/**
 * Listen to `devtools:errors` and ask for the summary whenever Developer mode
 * turns on. Call once from the app shell; returns the cleanup. A no-op
 * outside Tauri.
 */
export function installDevtoolsErrorsBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  let stop: (() => void) | null = null;

  const disposeRoot = createRoot((dispose) => {
    createEffect(
      on(devmcpEnabled, (enabled) => {
        if (enabled) void refreshErrorSummary();
      }),
    );
    return dispose;
  });

  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<DevtoolsErrorsEvent>(DEVTOOLS_ERRORS_EVENT, (e) => applyErrorsEvent(e.payload));
      if (disposed) unlisten();
      else stop = unlisten;
    } catch (error) {
      console.warn('[errors] Error Inbox bridge unavailable:', error);
    }
  })();

  return () => {
    disposed = true;
    disposeRoot();
    stop?.();
    stop = null;
  };
}

/** Cold start, for tests. */
export function resetDevtoolsErrorsForTests(): void {
  for (const timer of pulseTimers.values()) clearTimeout(timer);
  pulseTimers.clear();
  inFlight.clear();
  again.clear();
  openTabs.clear();
  setCounts(new Map());
  setLists(new Map());
  setLoading(new Set<string>());
  setPulses(new Map());
  setUnavailable(false);
}
