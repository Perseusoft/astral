/**
 * Request collections (#212): ordered lists of saved requests (each with an optional scenario) that run in
 * sequence, like a Postman collection.
 *
 * Rust owns the files (`_collections/<id>.json`) and the run. Every edit is written at once, so the file a run
 * reads is always what the panel shows; the run reports each item through the `requests:collection-progress`
 * event, and the final result replaces the live rows. Nothing secret passes through here.
 */

import { listen } from '@tauri-apps/api/event';
import { createSignal } from 'solid-js';

import {
  REQUESTS_COLLECTION_PROGRESS_EVENT,
  requestsCollectionCancel,
  requestsCollectionDelete,
  requestsCollectionGet,
  requestsCollectionRun,
  requestsCollectionSave,
  requestsCollectionsList,
  type RequestCollection,
  type RequestCollectionBrief,
  type RequestCollectionItemResult,
  type RequestCollectionProgress,
  type RequestCollectionRun,
} from '../lib/commands';
import { openRequest, openRun, requestsEnv, requestsProjectRoot, selectScenario } from './requests';

export const MAX_COLLECTION_ITEMS = 200;

export type ItemPhase = 'pending' | 'running' | 'done';
export interface ItemState {
  phase: ItemPhase;
  result?: RequestCollectionItemResult;
}

export interface CollectionRunState {
  /** The collection's id. */
  collection: string;
  running: boolean;
  cancelling: boolean;
  items: ItemState[];
  /** Set when the run is over. */
  summary: RequestCollectionRun | null;
  error: string | null;
}

/** Which list the left column and the main pane show. */
const [view, setView] = createSignal<'requests' | 'collections'>('requests');
const [list, setList] = createSignal<RequestCollectionBrief[]>([]);
const [selected, setSelected] = createSignal<string | null>(null);
const [current, setCurrent] = createSignal<RequestCollection | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [run, setRun] = createSignal<CollectionRunState | null>(null);

export const requestsView = view;
export const setRequestsView = setView;
export const requestCollections = list;
export const requestCollectionId = selected;
export const requestCollection = current;
export const requestCollectionError = error;
export const requestCollectionRun = run;

const message = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

/** Writes in flight: a reload from disk waits for them so it cannot undo an edit. */
let writes: Promise<unknown> = Promise.resolve();
let pending = 0;

export async function loadCollections(): Promise<void> {
  const root = requestsProjectRoot();
  if (!root) {
    setList([]);
    return;
  }
  try {
    const next = await requestsCollectionsList(root);
    setList(Array.isArray(next) ? next : []);
    if (selected() && !list().some((c) => c.id === selected())) closeCollection();
  } catch (e) {
    setError(message(e));
  }
}

/** Re-read the open collection (a folder rename or a move rewrote its items). Skipped while an edit is being written. */
export async function refreshCollection(): Promise<void> {
  const root = requestsProjectRoot();
  const id = selected();
  if (!root || !id || pending > 0 || run()?.running) return;
  try {
    const fresh = await requestsCollectionGet(root, id);
    if (pending === 0 && selected() === id) setCurrent(fresh);
  } catch {
    /* the list reload reports a collection that is gone */
  }
}

export function closeCollection(): void {
  setSelected(null);
  setCurrent(null);
}

export async function openCollection(id: string): Promise<void> {
  const root = requestsProjectRoot();
  if (!root) return;
  setError(null);
  try {
    const c = await requestsCollectionGet(root, id);
    setSelected(id);
    setCurrent(c);
  } catch (e) {
    setError(message(e));
  }
}

export async function createCollection(name: string): Promise<boolean> {
  const root = requestsProjectRoot();
  const n = name.trim();
  if (!root || n === '') return false;
  setError(null);
  try {
    const saved = await requestsCollectionSave(root, { version: 1, name: n, items: [], stopOnFailure: false });
    await loadCollections();
    await openCollection(saved.id);
    return true;
  } catch (e) {
    setError(message(e));
    return false;
  }
}

export async function deleteCollection(id: string): Promise<void> {
  const root = requestsProjectRoot();
  if (!root) return;
  setError(null);
  try {
    await requestsCollectionDelete(root, id);
    if (selected() === id) closeCollection();
    if (run()?.collection === id && !run()?.running) setRun(null);
  } catch (e) {
    setError(message(e));
  }
  await loadCollections();
}

/** Show `next` and write it. Writes run one after the other, so the last edit is the file's content. */
function persist(next: RequestCollection): void {
  const root = requestsProjectRoot();
  const id = selected();
  if (!root || !id) return;
  setCurrent(next);
  setError(null);
  pending += 1;
  writes = writes
    .then(() => requestsCollectionSave(root, next, { id, replace: true }))
    .catch((e) => setError(message(e)))
    .finally(() => {
      pending -= 1;
      void loadCollections();
    });
}

const edit = (fn: (c: RequestCollection) => RequestCollection) => {
  const c = current();
  if (c && !run()?.running) persist(fn(c));
};

export const renameCollection = (name: string) => {
  if (name.trim() !== '') edit((c) => ({ ...c, name: name.trim() }));
};
export const setStopOnFailure = (stop: boolean) => edit((c) => ({ ...c, stopOnFailure: stop }));

export const addCollectionItem = (id: string, scenario?: string) =>
  edit((c) => (c.items.length >= MAX_COLLECTION_ITEMS ? c : { ...c, items: [...c.items, { id, ...(scenario ? { scenario } : {}) }] }));

export const removeCollectionItem = (index: number) => edit((c) => ({ ...c, items: c.items.filter((_, i) => i !== index) }));

export const setCollectionItemScenario = (index: number, scenario: string | undefined) =>
  edit((c) => ({ ...c, items: c.items.map((it, i) => (i === index ? { id: it.id, ...(scenario ? { scenario } : {}) } : it)) }));

/** Move the item at `from` to sit before the item at `before` (`null`: last). */
export const moveCollectionItem = (from: number, before: number | null) =>
  edit((c) => {
    const items = [...c.items];
    const [it] = items.splice(from, 1);
    if (!it) return c;
    const at = before === null ? items.length : before > from ? before - 1 : before;
    items.splice(at, 0, it);
    return { ...c, items };
  });

function applyProgress(p: RequestCollectionProgress): void {
  const r = run();
  if (!r || r.collection !== p.collection) return;
  const items = r.items.map((s, i) => (i === p.index ? { phase: 'done' as const, result: p.item } : s));
  const nextAt = items.findIndex((s) => s.phase === 'pending');
  if (nextAt >= 0 && !r.cancelling) items[nextAt] = { phase: 'running' };
  setRun({ ...r, items });
}

/** Run the open collection in order on the panel's environment, showing each item as it finishes. */
export async function runCollection(): Promise<void> {
  const root = requestsProjectRoot();
  const id = selected();
  const c = current();
  if (!root || !id || !c || run()?.running || c.items.length === 0) return;
  await writes;
  setRun({
    collection: id, running: true, cancelling: false, summary: null, error: null,
    items: c.items.map((_, i) => ({ phase: i === 0 ? ('running' as const) : ('pending' as const) })),
  });
  let unlisten: (() => void) | undefined;
  try {
    unlisten = await listen<RequestCollectionProgress>(REQUESTS_COLLECTION_PROGRESS_EVENT, (e) => applyProgress(e.payload));
    const res = await requestsCollectionRun(root, id, requestsEnv());
    setRun({
      collection: id, running: false, cancelling: false, summary: res, error: null,
      items: res.items.map((result) => ({ phase: 'done' as const, result })),
    });
  } catch (e) {
    const r = run();
    if (r) setRun({ ...r, running: false, cancelling: false, error: message(e), items: r.items.map((s) => (s.phase === 'running' ? { phase: 'pending' as const } : s)) });
  } finally {
    unlisten?.();
    void loadCollections();
  }
}

/** Stop after the item in flight. */
export async function cancelCollection(): Promise<void> {
  const root = requestsProjectRoot();
  const r = run();
  if (!root || !r?.running || r.cancelling) return;
  setRun({ ...r, cancelling: true });
  try {
    await requestsCollectionCancel(root, r.collection);
  } catch (e) {
    const now = run();
    if (now) setRun({ ...now, cancelling: false, error: message(e) });
  }
}

/** Open an item's result: its stored run in the response view when there is one, else the request. */
export async function openCollectionItem(index: number): Promise<void> {
  const item = current()?.items[index];
  const result = run()?.items[index]?.result;
  const id = result?.id ?? item?.id;
  if (!id) return;
  setView('requests');
  await openRequest(id);
  if (result?.scenario ?? item?.scenario) selectScenario(result?.scenario ?? item?.scenario ?? null);
  if (result?.runId) await openRun(result.runId);
}

export function resetCollectionsForTests(): void {
  setView('requests');
  setList([]);
  setSelected(null);
  setCurrent(null);
  setError(null);
  setRun(null);
  writes = Promise.resolve();
  pending = 0;
}
