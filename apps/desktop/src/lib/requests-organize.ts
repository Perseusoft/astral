/**
 * Folders and order of the Requests panel (#212): pure logic, unit-tested in the root Vitest run.
 *
 * Rust owns the files and `_order.json`; these helpers arrange what `requests_list` and
 * `requests_order_get` return for display and build the order the drag and drop wants to save.
 */

import type { RequestBrief, RequestsOrder } from './commands';
import { matchesRequest, type RequestFolder } from './requests';

export const TOP = '';

export const folderOfId = (id: string): string => (id.includes('/') ? id.slice(0, id.indexOf('/')) : TOP);
export const baseOfId = (id: string): string => (id.includes('/') ? id.slice(id.indexOf('/') + 1) : id);

/** A folder name as Rust takes it: `a-z 0-9 -`, 1 to 64. Spaces and underscores become `-`. */
export function slugFolder(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 64);
}

export const isValidFolder = (name: string): boolean => /^[a-z0-9-]{1,64}$/.test(name);

/** Accepts only what the IPC could have produced: a malformed answer means "no saved order". */
export function normalizeOrder(raw: unknown): RequestsOrder | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<RequestsOrder>;
  if (!Array.isArray(o.folders) || !o.items || typeof o.items !== 'object') return null;
  const items: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(o.items)) items[k] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return { version: 1, folders: o.folders.filter((x): x is string => typeof x === 'string'), items };
}

/**
 * The list as the panel draws it: the top level first, then the folders in the saved order (also empty ones,
 * unless a filter is typed). Inside a folder the saved order wins; what it does not know goes last, A to Z.
 */
export function arrangeList(briefs: readonly RequestBrief[], order: RequestsOrder | null, needle = ''): RequestFolder[] {
  const filtering = needle.trim() !== '';
  const byFolder = new Map<string, RequestBrief[]>();
  for (const r of briefs) (byFolder.get(folderOfId(r.id)) ?? byFolder.set(folderOfId(r.id), []).get(folderOfId(r.id))!).push(r);

  const names = [...(order?.folders ?? [])];
  for (const f of [...byFolder.keys()].filter((k) => k !== TOP).sort((a, b) => a.localeCompare(b))) if (!names.includes(f)) names.push(f);

  const arranged = (folder: string): RequestBrief[] => {
    const have = byFolder.get(folder) ?? [];
    const rank = new Map((order?.items[folder] ?? []).map((id, i) => [id, i]));
    return [...have].sort((a, b) => {
      const ra = rank.get(a.id);
      const rb = rank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.id.localeCompare(b.id);
    });
  };

  const out: RequestFolder[] = [];
  for (const folder of [TOP, ...names]) {
    const items = arranged(folder).filter((r) => matchesRequest(r, needle));
    if (items.length === 0 && (folder === TOP || filtering)) continue;
    out.push({ folder, items });
  }
  return out;
}

/** The order the list shows right now, whole: what a drop starts from. */
export function orderOf(briefs: readonly RequestBrief[], order: RequestsOrder | null): RequestsOrder {
  const groups = arrangeList(briefs, order);
  const items: Record<string, string[]> = { [TOP]: [] };
  for (const g of groups) items[g.folder] = g.items.map((r) => r.id);
  return { version: 1, folders: groups.filter((g) => g.folder !== TOP).map((g) => g.folder), items };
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

/** `folder` placed before `before`, or last. */
export function placeFolder(order: RequestsOrder, folder: string, before: string | null): RequestsOrder {
  const folders = order.folders.filter((f) => f !== folder);
  const at = before === null ? -1 : folders.indexOf(before);
  if (at < 0) folders.push(folder);
  else folders.splice(at, 0, folder);
  return { version: 1, folders, items: { ...order.items } };
}

/** The id a request has after its folder is renamed, or the same id. */
export function idAfterFolderRename(id: string, from: string, to: string): string {
  return folderOfId(id) === from ? `${to}/${baseOfId(id)}` : id;
}

/** How many requests a folder holds. */
export const folderCount = (briefs: readonly RequestBrief[], folder: string): number => briefs.filter((r) => folderOfId(r.id) === folder).length;
