/**
 * Local services (#172): the snapshot the panel shows.
 *
 * Rust owns the scan. This store polls `local_services_scan` every 5 s, only
 * while the panel is mounted and the document is visible. The first scan asks
 * Rust to probe every row; afterwards a key not seen before is probed once
 * through `local_services_probe` (at most 3 at a time), and "Check" re-probes
 * one row. Probes are kept here by key so a later scan that carries none does
 * not blank the health dot.
 */

import { createSignal } from 'solid-js';
import {
  localServicesProbe,
  localServicesScan,
  type LocalServiceProbe,
  type LocalServicesSnapshot,
} from '../lib/commands';
import { t } from '../i18n';
import { dataStore } from './data';
import { devmcpEnabled } from './devmcp';

export const POLL_MS = 5000;
const PROBE_CONCURRENCY = 3;

const [snapshot, setSnapshot] = createSignal<LocalServicesSnapshot | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [probes, setProbes] = createSignal<Record<string, LocalServiceProbe>>({});
const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
const [showAll, setShowAllSignal] = createSignal(false);

export const localServicesSnapshot = snapshot;
export const localServicesError = error;
/** Probe results by service key, newest wins. */
export const localServicesProbes = probes;
export const localServicesChecking = checking;
export const localServicesShowAll = showAll;

let seen = new Set<string>();
let first = true;
let scanning = false;
/** Bumped on every stop and every "Show all" change, so a stale scan is dropped. */
let epoch = 0;

function setBusy(key: string, on: boolean) {
  const next = new Set(checking());
  if (on) next.add(key);
  else next.delete(key);
  setChecking(next);
}

/** Probe one row and remember the result. Never throws. */
export async function checkLocalService(key: string): Promise<void> {
  const mine = epoch;
  setBusy(key, true);
  try {
    const p = await localServicesProbe(key);
    if (mine === epoch) setProbes({ ...probes(), [key]: p });
  } catch (e) {
    // A row that vanished between scan and probe is not an error worth showing.
    if (mine === epoch) setError(String(e));
  } finally {
    setBusy(key, false);
  }
}

async function probeNew(keys: string[]) {
  const queue = [...keys];
  const worker = async () => {
    for (let k = queue.shift(); k !== undefined; k = queue.shift()) await checkLocalService(k);
  };
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, queue.length) }, worker));
}

/** One scan now. Skips when one is already running or Developer mode is off. */
export async function refreshLocalServices(): Promise<void> {
  if (scanning || !devmcpEnabled()) return;
  scanning = true;
  const mine = epoch;
  const probeAll = first;
  try {
    const snap = await localServicesScan({ probe: probeAll, includeAll: showAll() });
    if (mine !== epoch) return;
    first = false;
    setError(null);
    setSnapshot(snap);
    const fresh: string[] = [];
    const nextProbes = { ...probes() };
    const live = new Set<string>();
    for (const s of snap.services) {
      live.add(s.key);
      if (s.probe) nextProbes[s.key] = s.probe;
      if (!seen.has(s.key)) {
        seen.add(s.key);
        if (!s.probe) fresh.push(s.key);
      }
    }
    for (const k of Object.keys(nextProbes)) if (!live.has(k)) delete nextProbes[k];
    for (const k of [...seen]) if (!live.has(k)) seen.delete(k);
    setProbes(nextProbes);
    scanning = false;
    await probeNew(fresh);
  } catch (e) {
    if (mine === epoch) setError(String(e));
  } finally {
    scanning = false;
  }
}

export function setLocalServicesShowAll(on: boolean): void {
  if (showAll() === on) return;
  setShowAllSignal(on);
  epoch += 1;
  scanning = false;
  void refreshLocalServices();
}

/**
 * Start polling. Call from the panel's mount; returns the stop function for
 * its cleanup. Ticks are skipped while the document is hidden, and one scan
 * runs again as soon as it becomes visible.
 */
export function startLocalServices(): () => void {
  first = true;
  seen = new Set();
  void refreshLocalServices();
  const timer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') void refreshLocalServices();
  }, POLL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void refreshLocalServices();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    epoch += 1;
    scanning = false;
  };
}

/** Test hook: back to the empty state. */
export function resetLocalServicesForTests(): void {
  epoch += 1;
  scanning = false;
  first = true;
  seen = new Set();
  setSnapshot(null);
  setError(null);
  setProbes({});
  setChecking(new Set<string>());
  setShowAllSignal(false);
}

/** Open (or bring forward) the Local services panel. Developer mode only; returns '' when off. */
export function openServicesPanel(): string {
  if (!devmcpEnabled()) return '';
  return dataStore.openServicesPanel(t('services.title'));
}
