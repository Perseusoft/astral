/**
 * Which canvas panels are in a window of their own (#165). A leaf module with
 * no imports from the rest of the app, so `store/browser.ts` can ask
 * `isDetached` without a cycle; the Tauri side (events, commands) is
 * `store/tabwin.ts`.
 *
 * A detached panel stays in the data store: it keeps its place and its tab id,
 * it is only not drawn and its page is not positioned by the canvas.
 */

import { createSignal } from 'solid-js';
import type { TabWinSummary } from '../tabwin/types';

export interface DetachedInfo {
  windowLabel: string;
  /** It was in its window before the last restart. */
  restored: boolean;
}

const [detached, setDetached] = createSignal<ReadonlyMap<string, DetachedInfo>>(new Map());
const [windows, setWindows] = createSignal<readonly TabWinSummary[]>([]);

/** Tracked: true while the panel's page lives in its own window. */
export function isDetached(tabId: string): boolean {
  return detached().has(tabId);
}

export function detachedInfo(tabId: string): DetachedInfo | undefined {
  return detached().get(tabId);
}

/** Every open tab window (detached and agent), as the last `tabwin:windows` said. */
export function tabWindows(): readonly TabWinSummary[] {
  return windows();
}

/** The window an agent tab is in, if it is in one. */
export function windowOfTab(tabId: string): TabWinSummary | undefined {
  return windows().find((w) => w.tabIds.includes(tabId));
}

export function markDetached(tabId: string, windowLabel: string, restored = false): void {
  setDetached((prev) => new Map(prev).set(tabId, { windowLabel, restored }));
}

/** Returns whether the panel was detached. */
export function markAttached(tabId: string): boolean {
  if (!detached().has(tabId)) return false;
  setDetached((prev) => {
    const next = new Map(prev);
    next.delete(tabId);
    return next;
  });
  return true;
}

/**
 * Replaces the detached set from a window list: the source of truth after a
 * restart or a missed event. Detached windows hold one tab each.
 */
export function applyWindows(list: readonly TabWinSummary[]): void {
  setWindows(list);
  const next = new Map<string, DetachedInfo>();
  for (const w of list) {
    if (w.kind !== 'detached') continue;
    for (const id of w.tabIds) next.set(id, { windowLabel: w.windowLabel, restored: detached().get(id)?.restored ?? false });
  }
  setDetached(next);
}

/** Tests. */
export function resetTabwinState(): void {
  setDetached(new Map());
  setWindows([]);
}
