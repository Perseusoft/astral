/**
 * Folders and order of the Requests panel (#212): pure logic, unit-tested in the root Vitest run.
 *
 * Rust owns the files and `_order.json`; these helpers arrange what `requests_list` and
 * `requests_order_get` return for display and build the order the drag and drop wants to save.
 */

import type { RequestBrief, RequestsOrder } from './commands';
import { matchesRequest } from './requests';

export const TOP = '';
/** Folders nest at most this deep (`a/b/c`); an id is the folder path plus the name. */
export const MAX_DEPTH = 3;

/** The folder of an id: everything before the last `/`, or '' at the top level. */
export const folderOfId = (id: string): string => (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : TOP);
export const baseOfId = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);
/** The parent of a folder path (`a/b` gives `a`, `a` gives the top level). */
export const parentOf = folderOfId;
/** The last segment of a folder path. */
export const lastOf = baseOfId;
/** How many levels a folder path has (`''` is 0, `a/b` is 2). */
export const depthOf = (folder: string): number => (folder === TOP ? 0 : folder.split('/').length);
export const joinPath = (parent: string, name: string): string => (parent === TOP ? name : `${parent}/${name}`);
/** The folder of an id for a narrow row: the last folder, with `…/` when it has parents (`a/b/x` gives `…/b`). */
export function compactFolder(id: string): string {
  const folder = folderOfId(id);
  if (folder === TOP) return '';
  return depthOf(folder) > 1 ? `…/${lastOf(folder)}` : folder;
}
/** `path` is `folder` or lies under it. */
export const isWithin = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/** A folder name (one segment) as Rust takes it: `a-z 0-9 -`, 1 to 64. Spaces and underscores become `-`. */
export function slugFolder(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 64);
}

/** One folder segment: 1 to 64 of `a-z 0-9 -`, never starting or ending with `-`. */
export const isValidFolder = (name: string): boolean => /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/.test(name);

/** Accepts only what the IPC could have produced: a malformed answer means "no saved order". */
export function normalizeOrder(raw: unknown): RequestsOrder | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<RequestsOrder>;
  if (!Array.isArray(o.folders) || !o.items || typeof o.items !== 'object') return null;
  const items: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(o.items)) items[k] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return { version: 1, folders: o.folders.filter((x): x is string => typeof x === 'string'), items };
}

/** One folder of the tree the panel draws. The root (`path` '') is the top level. */
export interface FolderNode {
  path: string;
  /** The last segment ('' for the root). */
  name: string;
  /** 0 for the root, 1 to 3 for folders. */
  depth: number;
  /** The requests directly in this folder, in display order (only those matching the filter). */
  items: RequestBrief[];
  children: FolderNode[];
  /** Every request of the subtree, filter ignored: what the folder row shows. */
  count: number;
}

/**
 * The tree as the panel draws it: requests at the top first, then folders under their parent. Among siblings
 * the saved order wins (`order.folders` lists every folder path in display order); what it does not know goes
 * last, A to Z. A folder implied by a deeper path exists even if nobody listed it. Inside a folder the saved
 * item order wins, then A to Z. While a filter is typed, only folders with a match below them are kept.
 */
export function buildTree(briefs: readonly RequestBrief[], order: RequestsOrder | null, needle = ''): FolderNode {
  const filtering = needle.trim() !== '';
  const byFolder = new Map<string, RequestBrief[]>();
  for (const r of briefs) {
    const f = folderOfId(r.id);
    (byFolder.get(f) ?? byFolder.set(f, []).get(f)!).push(r);
  }

  // Every folder path, with its ancestors; anything deeper than the limit is ignored (Rust ignores it too).
  const paths = new Set<string>();
  const add = (p: string) => {
    if (p === TOP || depthOf(p) > MAX_DEPTH) return;
    for (let q = p; q !== TOP; q = parentOf(q)) paths.add(q);
  };
  for (const f of order?.folders ?? []) add(f);
  for (const f of byFolder.keys()) add(f);

  const rank = new Map((order?.folders ?? []).map((f, i) => [f, i]));
  const bySiblings = (a: string, b: string) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.localeCompare(b);
  };

  const arranged = (folder: string): RequestBrief[] => {
    const have = byFolder.get(folder) ?? [];
    const itemRank = new Map((order?.items[folder] ?? []).map((id, i) => [id, i]));
    return [...have].sort((a, b) => {
      const ra = itemRank.get(a.id);
      const rb = itemRank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.id.localeCompare(b.id);
    });
  };

  const childrenOf = new Map<string, string[]>();
  for (const p of paths) (childrenOf.get(parentOf(p)) ?? childrenOf.set(parentOf(p), []).get(parentOf(p))!).push(p);

  const build = (path: string): FolderNode | null => {
    const items = arranged(path).filter((r) => matchesRequest(r, needle));
    const children = (childrenOf.get(path) ?? []).sort(bySiblings).map(build).filter((n): n is FolderNode => n !== null);
    const count = path === TOP ? briefs.length : briefs.filter((r) => r.id.startsWith(`${path}/`)).length;
    if (path !== TOP && filtering && items.length === 0 && children.length === 0) return null;
    return { path, name: lastOf(path), depth: depthOf(path), items, children, count };
  };
  return build(TOP)!;
}

/** Every folder path of the tree in display order, parents before their children. */
export function flattenFolders(root: FolderNode): string[] {
  const out: string[] = [];
  const walk = (n: FolderNode) => {
    for (const c of n.children) {
      out.push(c.path);
      walk(c);
    }
  };
  walk(root);
  return out;
}

/** The order the list shows right now, whole: what a drop starts from. */
export function orderOf(briefs: readonly RequestBrief[], order: RequestsOrder | null): RequestsOrder {
  const root = buildTree(briefs, order);
  const items: Record<string, string[]> = { [TOP]: root.items.map((r) => r.id) };
  const walk = (n: FolderNode) => {
    for (const c of n.children) {
      items[c.path] = c.items.map((r) => r.id);
      walk(c);
    }
  };
  walk(root);
  return { version: 1, folders: flattenFolders(root), items };
}

/** Why a folder cannot be dropped under a parent, or null when it can. 'same' is a no-op, not an error. */
export type FolderMoveRefusal = 'self' | 'depth' | 'exists' | 'same';

/** `from` moved under `toParent` (`''`: the top level) keeps its name; `folders` is every folder path. */
export function folderMoveRefusal(from: string, toParent: string, folders: readonly string[]): FolderMoveRefusal | null {
  if (isWithin(toParent, from)) return 'self';
  if (toParent === parentOf(from)) return 'same';
  const height = Math.max(...folders.filter((f) => isWithin(f, from)).map((f) => depthOf(f) - depthOf(from) + 1), 1);
  if (depthOf(toParent) + height > MAX_DEPTH) return 'depth';
  if (folders.includes(joinPath(toParent, lastOf(from)))) return 'exists';
  return null;
}

/** A path after the folder `from` was renamed or moved to `to`, or the same path. Works for ids and folders. */
export function pathAfterFolderRename(path: string, from: string, to: string): string {
  return isWithin(path, from) ? to + path.slice(from.length) : path;
}

/** `id` (already moved, so under its new folder's name) placed in `folder` before `before`, or last. */
export function placeRequest(order: RequestsOrder, id: string, folder: string, before: string | null): RequestsOrder {
  const items: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(order.items)) items[k] = v.filter((x) => x !== id);
  const list = items[folder] ?? [];
  const at = before === null ? -1 : list.indexOf(before);
  if (at < 0) list.push(id);
  else list.splice(at, 0, id);
  items[folder] = list;
  return { version: 1, folders: [...order.folders], items };
}

/**
 * `folder` (with its subfolders) placed before its sibling `before`, or last among its siblings. Only the
 * order of `folders` changes; the folder keeps its parent.
 */
export function placeFolder(order: RequestsOrder, folder: string, before: string | null): RequestsOrder {
  const block = order.folders.filter((f) => isWithin(f, folder));
  const rest = order.folders.filter((f) => !isWithin(f, folder));
  const parent = parentOf(folder);
  let at = before === null ? -1 : rest.indexOf(before);
  if (at < 0) {
    const last = rest.reduce((n, f, i) => (parent === TOP || isWithin(f, parent) ? i : n), parent === TOP ? rest.length - 1 : rest.indexOf(parent));
    at = last + 1;
  }
  rest.splice(at, 0, ...(block.length > 0 ? block : [folder]));
  return { version: 1, folders: rest, items: { ...order.items } };
}

/** The id a request has after its folder is renamed or moved, or the same id. */
export const idAfterFolderRename = pathAfterFolderRename;

/**
 * Would placing `id` before `before` (`null`: last) leave `siblings` (ids in display order) as they are?
 * Dropping a row on itself, or right after the row above it, is such a no-op: nothing must be sent.
 */
export function isOrderNoop(siblings: readonly string[], id: string, before: string | null): boolean {
  const at = siblings.indexOf(id);
  if (at < 0) return false;
  if (before === id) return true;
  return before === (siblings[at + 1] ?? null);
}

/** The node of folder `path` (`''`: the root) in a tree, or null. */
export function findFolderNode(root: FolderNode, path: string): FolderNode | null {
  if (root.path === path) return root;
  for (const c of root.children) {
    const hit = findFolderNode(c, path);
    if (hit) return hit;
  }
  return null;
}
