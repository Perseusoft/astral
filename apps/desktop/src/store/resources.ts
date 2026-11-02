/**
 * Resources (RAM/CPU) — one shared subscription to Rust's sampler.
 *
 * Rust (`commands/resources.rs`) runs **one** watch for the whole main window:
 * `resources_watch(intervalMs)` replaces any earlier one, and it keeps
 * emitting `resources:update` until `resources_unwatch()` — Rust cannot tell
 * that nobody is looking any more. So every consumer here (each panel's RAM
 * chip, the Resources view) takes a lease with `acquireResources`, and:
 *
 *  • the first lease starts the watch (listen, `resources_watch`, plus one
 *    `resources_snapshot` so a number shows without waiting a whole interval);
 *  • a lease with a shorter interval than the running one re-issues
 *    `resources_watch` with it (the view wants 2 s, the chips 5 s), and the
 *    interval goes back up when that lease is released;
 *  • the last release calls `resources_unwatch` and stops listening.
 *
 * Numbers are shown exactly as Rust computed them. In particular the totals
 * are Rust's, computed over de-duplicated processes: several tabs can share
 * one WebContent process (`sharedWith`), so a sum over tabs would count that
 * process once per tab. Nothing in the UI sums tabs.
 */

import { createSignal, onCleanup, onMount } from 'solid-js';

import {
  RESOURCES_UPDATE_EVENT,
  resourcesSnapshot,
  resourcesUnwatch,
  resourcesWatch,
  type ResourcesSnapshot,
  type TabUsage,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/** What a panel's RAM chip asks for. */
export const CHIP_INTERVAL_MS = 5_000;
/** What the open Resources view asks for. */
export const VIEW_INTERVAL_MS = 2_000;

const [snapshot, setSnapshot] = createSignal<ResourcesSnapshot | null>(null);
const [lastError, setLastError] = createSignal<string | null>(null);

/** The latest sample, or `null` before the first one. Reactive. */
export const resourcesSnapshotSignal = snapshot;
/** Why the last start failed, if it did. Reactive. */
export const resourcesError = lastError;

/* ── Leases ───────────────────────────────────────────────────────────── */

const leases = new Map<number, number>();
let nextLease = 0;
/** Bumped by every start and stop; an async start that sees it move gives up. */
let generation = 0;
let running = false;
let runningInterval = 0;
let unlisten: (() => void) | null = null;

function wantedInterval(): number {
  let min = Infinity;
  for (const ms of leases.values()) min = Math.min(min, ms);
  return Number.isFinite(min) ? min : CHIP_INTERVAL_MS;
}

/** Only well-formed samples replace the current one. */
function apply(next: ResourcesSnapshot | null | undefined): void {
  if (!next || typeof next !== 'object' || !Array.isArray(next.tabs) || !Array.isArray(next.processes)) return;
  setSnapshot(next);
}

async function start(gen: number): Promise<void> {
  try {
    const { listen } = await import('@tauri-apps/api/event');
    const stopListening = await listen<ResourcesSnapshot>(RESOURCES_UPDATE_EVENT, (e) => apply(e.payload));
    if (gen !== generation) {
      stopListening();
      return;
    }
    unlisten = stopListening;
    await resourcesWatch(runningInterval);
    if (gen !== generation) {
      // Released while the watch was being set up: the stop's unwatch may
      // have reached Rust first, so say it again.
      await resourcesUnwatch().catch(() => {});
      return;
    }
    setLastError(null);
    const first = await resourcesSnapshot();
    if (gen === generation) apply(first);
  } catch (error) {
    if (gen === generation) setLastError(String(error));
    console.warn('[resources] watch failed:', error);
  }
}

function stop(): void {
  running = false;
  generation++;
  unlisten?.();
  unlisten = null;
  void resourcesUnwatch().catch((error) => console.warn('[resources] resources_unwatch failed:', error));
}

function sync(): void {
  if (leases.size === 0) {
    if (running) stop();
    return;
  }
  const want = wantedInterval();
  if (!running) {
    running = true;
    runningInterval = want;
    void start(++generation);
    return;
  }
  if (want !== runningInterval) {
    runningInterval = want;
    void resourcesWatch(want).catch((error) => console.warn('[resources] resources_watch failed:', error));
  }
}

/**
 * Ask for live samples every `intervalMs` until the returned release is
 * called. Releasing twice is harmless. A no-op outside Tauri.
 */
export function acquireResources(intervalMs: number = CHIP_INTERVAL_MS): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  const id = ++nextLease;
  leases.set(id, intervalMs);
  sync();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    leases.delete(id);
    sync();
  };
}

/** `acquireResources` for the lifetime of the calling component. */
export function useResources(intervalMs: number = CHIP_INTERVAL_MS): void {
  onMount(() => {
    const release = acquireResources(intervalMs);
    onCleanup(release);
  });
}

/** How many leases are out. For tests. */
export function resourcesLeaseCount(): number {
  return leases.size;
}

/* ── Reading a sample ─────────────────────────────────────────────────── */

/** The usage row of a tab id (`browser_tab_*` id), or `null`. Reactive. */
export function tabUsage(tabId: string | null | undefined): TabUsage | null {
  if (!tabId) return null;
  return snapshot()?.tabs.find((t) => t.tabId === tabId) ?? null;
}

/** The main web view (every in-app panel's DOM and JS). Reactive. */
export function mainUsage(): TabUsage | null {
  return snapshot()?.tabs.find((t) => t.kind === 'main') ?? null;
}

/* ── The Resources view ───────────────────────────────────────────────── */

const [viewOpen, setViewOpen] = createSignal(false);
const [focusTab, setFocusTab] = createSignal<string | null>(null);

export const resourcesViewOpen = viewOpen;
/** The tab the view was opened from (its chip), highlighted there. */
export const resourcesFocusTab = focusTab;

export function openResourcesView(tabId: string | null = null): void {
  setFocusTab(tabId);
  setViewOpen(true);
}

export function closeResourcesView(): void {
  setViewOpen(false);
  setFocusTab(null);
}

/** Cold start, for tests. Drops leases without calling Rust. */
export function resetResourcesForTests(): void {
  leases.clear();
  generation++;
  running = false;
  runningInterval = 0;
  unlisten?.();
  unlisten = null;
  setSnapshot(null);
  setLastError(null);
  setViewOpen(false);
  setFocusTab(null);
}

/** Feed a sample directly, for tests. */
export function applyResourcesSnapshotForTests(next: ResourcesSnapshot): void {
  apply(next);
}
