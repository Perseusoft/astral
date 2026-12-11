/**
 * Folders and order of the saved requests (#212): create, rename, delete, move, reorder.
 *
 * Rust owns the files and `_order.json`; every action here is one IPC call followed by a reload of the list
 * and the order, so what the panel shows is always what is on disk. A refusal (a name collision, a folder that
 * is not empty) is shown as text in `requestsOrganizeError`, never swallowed.
 */

import { createSignal } from 'solid-js';

import {
  requestsFolderCreate,
  requestsFolderDelete,
  requestsFolderRename,
  requestsMove,
  requestsOrderSet,
} from '../lib/commands';
import {
  folderOfId,
  idAfterFolderRename,
  isWithin,
  joinPath,
  lastOf,
  normalizeOrder,
  orderOf,
  placeFolder,
  placeRequest,
} from '../lib/requests-organize';
import {
  loadRequestsList,
  remapDraftId,
  requestsDraft,
  requestsBriefs,
  requestsOrder,
  requestsProjectRoot,
  setRequestsOrder,
} from './requests';

const [organizeError, setOrganizeError] = createSignal<string | null>(null);
export const requestsOrganizeError = organizeError;
export const clearOrganizeError = () => setOrganizeError(null);

const message = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

// Collapsed folders are remembered per project in localStorage (tolerant: no storage, nothing remembered).
const collapsedKey = (root: string) => `astral.requests.collapsed.${root}`;

function readCollapsed(root: string | null): Set<string> {
  if (!root) return new Set();
  try {
    const raw = localStorage.getItem(collapsedKey(root));
    const v: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

const [rev, setRev] = createSignal(0);
/** Choices made this session; localStorage may refuse, and these still hold. */
const memory = new Map<string, Set<string>>();

/** The collapsed folders of the current project. */
export function collapsedFolders(): ReadonlySet<string> {
  rev();
  const root = requestsProjectRoot();
  return (root && memory.get(root)) || readCollapsed(root);
}

function saveCollapsed(root: string, next: Set<string>): void {
  memory.set(root, next);
  setRev(rev() + 1);
  try {
    localStorage.setItem(collapsedKey(root), JSON.stringify([...next]));
  } catch {
    /* storage refused: the choice lasts until the panel closes */
  }
}

/** Collapse state is per folder path; a path saved before nesting (one segment) is the same path today. */
export function toggleFolder(folder: string): void {
  const root = requestsProjectRoot();
  if (!root) return;
  const next = new Set(collapsedFolders());
  if (next.has(folder)) next.delete(folder);
  else next.add(folder);
  saveCollapsed(root, next);
}

/** A folder renamed or moved keeps its collapsed state, and so do its subfolders. */
function remapCollapsed(from: string, to: string): void {
  const root = requestsProjectRoot();
  if (!root) return;
  const before = collapsedFolders();
  if (![...before].some((p) => isWithin(p, from))) return;
  saveCollapsed(root, new Set([...before].map((p) => idAfterFolderRename(p, from, to))));
}

/** Run one organizing action: errors become the visible message, the list is reloaded either way. */
async function act(fn: (root: string) => Promise<void>): Promise<boolean> {
  const root = requestsProjectRoot();
  if (!root) return false;
  setOrganizeError(null);
  try {
    await fn(root);
    return true;
  } catch (e) {
    setOrganizeError(message(e));
    return false;
  } finally {
    await loadRequestsList();
  }
}

export const createFolder = (folder: string): Promise<boolean> => act((root) => requestsFolderCreate(root, folder));

/** Renames a folder or moves it under another (`to` is its whole new path); its subtree follows. */
export const renameFolder = (from: string, to: string): Promise<boolean> =>
  act(async (root) => {
    await requestsFolderRename(root, from, to);
    remapDraftId((id) => idAfterFolderRename(id, from, to));
    remapCollapsed(from, to);
  });

/** Moves a folder, with its subfolders, under `parent` (`''`: the top level), keeping its name. */
export const moveFolder = (from: string, parent: string): Promise<boolean> => renameFolder(from, joinPath(parent, lastOf(from)));

/**
 * Deletes the folder and its subfolders; with `withRequests` also the requests in them (the UI has already
 * asked the user). Rust can fail after it removed the requests, when other files keep a folder in place: the
 * list is reloaded either way and an open request that is gone is closed.
 */
export const deleteFolder = async (folder: string, withRequests: boolean): Promise<boolean> => {
  const ok = await act(async (root) => {
    await requestsFolderDelete(root, folder, withRequests);
    remapDraftId((id) => (isWithin(id, folder) ? null : id));
  });
  if (!ok && withRequests) {
    const open = requestsDraft().id;
    if (open && isWithin(open, folder) && !requestsBriefs().some((b) => b.id === open)) remapDraftId(() => null);
  }
  return ok;
};

/**
 * Move a request into a folder (`''` is the top level), before `before` (a request id there) or last, and
 * save the order. A move to the folder it is already in only reorders.
 */
export const moveRequest = (id: string, folder: string, before: string | null = null): Promise<boolean> =>
  act(async (root) => {
    let target = id;
    if (folderOfId(id) !== folder) {
      target = await requestsMove(root, id, folder === '' ? null : folder);
      remapDraftId((open) => (open === id ? target : open));
    }
    if (before !== null || target === id) {
      const base = orderOf(requestsBriefs(), requestsOrder());
      // The briefs still hold the old id: the moved request is placed under its new one.
      const without = { ...base, items: Object.fromEntries(Object.entries(base.items).map(([k, v]) => [k, v.filter((x) => x !== id)])) };
      setRequestsOrder(normalizeOrder(await requestsOrderSet(root, placeRequest(without, target, folder, before))));
    }
  });

/** Put a folder before another (`null`: last) and save the order. */
export const reorderFolder = (folder: string, before: string | null): Promise<boolean> =>
  act(async (root) => {
    const base = orderOf(requestsBriefs(), requestsOrder());
    setRequestsOrder(normalizeOrder(await requestsOrderSet(root, placeFolder(base, folder, before))));
  });

export function resetFoldersForTests(): void {
  setOrganizeError(null);
  memory.clear();
  setRev(rev() + 1);
}
