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
  localServicesStop,
  localServicesStopMany,
  type LocalServiceProbe,
  type LocalServicesSnapshot,
} from '../lib/commands';
import { t } from '../i18n';
import { emptyLayout, parseLayout, serializeLayout, summarizeStopMany, type Layout, type StopManyOutcome } from '../lib/local-services';
import { dataStore } from './data';
import { devmcpEnabled } from './devmcp';

export const POLL_MS = 5000;
const PROBE_CONCURRENCY = 3;

const [snapshot, setSnapshot] = createSignal<LocalServicesSnapshot | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [probes, setProbes] = createSignal<Record<string, LocalServiceProbe>>({});
const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
const [showAll, setShowAllSignal] = createSignal(false);

// Collapsed groups and hidden rows or groups live in localStorage (tolerant: a throwing or absent storage means
// "nothing remembered"). Hiding stops nothing; it only filters the list.
const COLLAPSED_KEY = 'astral.localServices.collapsed';
const HIDDEN_KEY = 'astral.localServices.hidden';

function readList(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
function writeList(key: string, v: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...v]));
  } catch {
    /* storage refused: the choice lasts until the panel closes */
  }
}

const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(readList(COLLAPSED_KEY));
const [hidden, setHidden] = createSignal<ReadonlySet<string>>(readList(HIDDEN_KEY));
const [showHidden, setShowHiddenSignal] = createSignal(false);

export const localServicesCollapsed = collapsed;
export const localServicesShowHidden = showHidden;
export const setLocalServicesShowHidden = setShowHiddenSignal;
/** Hidden entries: a row is `r:<hide key>`, a group is `g:<project root>`. */
export const localServicesHidden = hidden;

function toggleIn(set: ReadonlySet<string>, id: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
export function toggleLocalServicesGroup(groupId: string): void {
  const next = toggleIn(collapsed(), groupId, !collapsed().has(groupId));
  setCollapsed(next);
  writeList(COLLAPSED_KEY, next);
}
export function setLocalServicesHidden(id: string, on: boolean): void {
  const next = toggleIn(hidden(), id, on);
  setHidden(next);
  writeList(HIDDEN_KEY, next);
}

// The manual layout (custom groups, assignments, order): one JSON value, tolerant of a throwing storage.
const LAYOUT_KEY = 'astral.localServices.layout';
function readLayout(): Layout {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY));
  } catch {
    return emptyLayout();
  }
}
const [layout, setLayout] = createSignal<Layout>(readLayout());
export const localServicesLayout = layout;
/** Apply a pure layout reducer and persist the result. */
export function updateLocalServicesLayout(fn: (l: Layout) => Layout): void {
  const next = fn(layout());
  if (next === layout()) return;
  setLayout(next);
  try {
    localStorage.setItem(LAYOUT_KEY, serializeLayout(next));
  } catch {
    /* storage refused: the arrangement lasts until the panel closes */
  }
}

export type StopState = { phase: 'stopping' | 'still' } | { phase: 'error'; message: string };
const [stops, setStops] = createSignal<Readonly<Record<string, StopState>>>({});
export const localServicesStops = stops;
function setStop(key: string, st: StopState | null) {
  const next = { ...stops() };
  if (st) next[key] = st;
  else delete next[key];
  setStops(next);
}

/**
 * Stop the process behind a row. Rust asks for a native confirmation; declining is silent. After a confirmed stop the
 * list is rescanned, and a process that survived SIGTERM shows "Still running" so the user can force it. A refusal
 * (not your process, Astral itself, a container, Windows) shows inline on the row. Never throws.
 */
export async function stopLocalService(key: string, force = false): Promise<void> {
  if (stops()[key]?.phase === 'stopping') return;
  setStop(key, { phase: 'stopping' });
  try {
    const r = await localServicesStop(key, force);
    if (!r.confirmed) {
      setStop(key, null);
      return;
    }
    await refreshLocalServices();
    setStop(key, r.stillRunning ? { phase: 'still' } : null);
  } catch (e) {
    setStop(key, { phase: 'error', message: String(e) });
  }
}

export type GroupStopState =
  | { phase: 'stopping' }
  | { phase: 'done'; outcome: StopManyOutcome }
  | { phase: 'error'; message: string };
const [groupStops, setGroupStops] = createSignal<Readonly<Record<string, GroupStopState>>>({});
export const localServicesGroupStops = groupStops;
function setGroupStop(id: string, st: GroupStopState | null) {
  const next = { ...groupStops() };
  if (st) next[id] = st;
  else delete next[id];
  setGroupStops(next);
}

/**
 * Stop several process rows of a group with ONE native confirmation (`local_services_stop_many`). Declining is silent.
 * After a confirmed call the list is rescanned and the group shows a summary; the survivors are kept so "Force stop"
 * can call again with `force` and only those keys. Never throws.
 */
export async function stopLocalServicesMany(groupId: string, keys: string[], force = false): Promise<void> {
  if (keys.length === 0 || groupStops()[groupId]?.phase === 'stopping') return;
  setGroupStop(groupId, { phase: 'stopping' });
  try {
    const r = await localServicesStopMany(keys, force);
    if (!r.confirmed) {
      setGroupStop(groupId, null);
      return;
    }
    await refreshLocalServices();
    setGroupStop(groupId, { phase: 'done', outcome: summarizeStopMany(r) });
  } catch (e) {
    setGroupStop(groupId, { phase: 'error', message: String(e) });
  }
}
export function dismissGroupStop(groupId: string): void {
  setGroupStop(groupId, null);
}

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
    const staleStops = Object.keys(stops()).filter((k) => !live.has(k));
    if (staleStops.length > 0) {
      const next = { ...stops() };
      for (const k of staleStops) delete next[k];
      setStops(next);
    }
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
  setCollapsed(readList(COLLAPSED_KEY));
  setHidden(readList(HIDDEN_KEY));
  setShowHiddenSignal(false);
  setStops({});
  setGroupStops({});
  setLayout(readLayout());
}

/** Open (or bring forward) the Local services panel. Developer mode only; returns '' when off. */
export function openServicesPanel(): string {
  if (!devmcpEnabled()) return '';
  return dataStore.openServicesPanel(t('services.title'));
}
