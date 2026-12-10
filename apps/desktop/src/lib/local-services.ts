/**
 * Local services (#172): pure helpers for the panel.
 *
 * Nothing here touches IPC. `title` and every other string from a probe is
 * untrusted page text; these helpers never build markup from it.
 */

import type { LocalService, LocalServiceProbe, LocalServiceProject } from './commands';
import type { PasswordEntry } from './passwords';

export type HealthTone = 'ok' | 'redirect' | 'client' | 'server' | 'unknown';

/** 2xx green, 3xx blue, 4xx amber, 5xx or an error red, anything unprobed grey. */
export function healthTone(probe: LocalServiceProbe | null | undefined): HealthTone {
  if (!probe || probe.skipped) return 'unknown';
  if (probe.error) return 'server';
  const s = probe.status;
  if (s === null || s === undefined) return 'unknown';
  if (s >= 200 && s < 300) return 'ok';
  if (s >= 300 && s < 400) return 'redirect';
  if (s >= 400 && s < 500) return 'client';
  if (s >= 500) return 'server';
  return 'unknown';
}

export const HEALTH_COLOR: Record<HealthTone, string> = {
  ok: 'var(--success)',
  redirect: 'var(--info, #4c8dff)',
  client: 'var(--amber)',
  server: 'var(--danger)',
  unknown: 'var(--text-muted)',
};

const stripBrackets = (a: string) => a.replace(/^\[|\]$/g, '');
const isV6Loopback = (a: string) => stripBrackets(a) === '::1';
const isWildcard = (a: string) => a === '*' || stripBrackets(a) === '::' || a === '0.0.0.0';

/**
 * The URL for a service on `port` bound to `addrs`, the same rule as Rust's `url_for`: `[::1]` when it listens only
 * there, `localhost` when it also listens on `::1` or on a wildcard, `127.0.0.1` otherwise (a browser may resolve
 * `localhost` to `::1` first, where an IPv4-only service does not answer).
 */
export function urlFor(addrs: readonly string[], port: number): string {
  if (addrs.length > 0 && addrs.every(isV6Loopback)) return `http://[::1]:${port}/`;
  if (addrs.some((a) => isWildcard(a) || isV6Loopback(a))) return `http://localhost:${port}/`;
  return `http://127.0.0.1:${port}/`;
}

/** The URL Open and Copy URL use: Rust's own when it sent one, https when the probe found TLS. */
export function serviceUrl(svc: LocalService, probe: LocalServiceProbe | null | undefined): string | null {
  if (svc.port === null || svc.port === undefined) return null;
  const base = svc.url ?? urlFor(svc.addrs, svc.port);
  if (probe?.scheme === 'https') return base.replace(/^http:/, 'https:');
  return base;
}

/** Last path segment, for a working directory. */
export function baseName(path: string | null | undefined): string {
  if (!path) return '';
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

function loopbackPort(origin: string): { port: number; host: string } | null {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') return null;
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  return { port, host };
}

export type LoginChip = { kind: 'exact'; username: string } | { kind: 'other'; count: number } | null;

/**
 * The saved-login chip for a service on `port`: the exact loopback origin
 * (`localhost` first, then `127.0.0.1`), else a count of logins saved on other
 * loopback ports. Only origin and username are read, never a password.
 */
export function loginChip(entries: readonly Pick<PasswordEntry, 'origin' | 'username'>[], port: number | null): LoginChip {
  if (port === null) return null;
  const here: { host: string; username: string }[] = [];
  let other = 0;
  for (const e of entries) {
    const lp = loopbackPort(e.origin);
    if (!lp) continue;
    if (lp.port === port) here.push({ host: lp.host, username: e.username });
    else other += 1;
  }
  if (here.length > 0) {
    const pick = here.find((h) => h.host === 'localhost') ?? here.find((h) => h.host === '127.0.0.1') ?? here[0];
    return { kind: 'exact', username: pick.username };
  }
  return other > 0 ? { kind: 'other', count: other } : null;
}

/** Case-insensitive match on port, title, process, container, image, project and cwd. */
export function matchesFilter(svc: LocalService, probe: LocalServiceProbe | null | undefined, needle: string): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  const hay = [
    svc.port === null ? '' : `:${svc.port}`,
    probe?.title ?? '',
    svc.process?.name ?? '',
    svc.process?.cwd ?? '',
    svc.container?.name ?? '',
    svc.container?.image ?? '',
    svc.container?.composeProject ?? '',
    svc.agent ?? '',
    svc.project?.name ?? '',
  ];
  return hay.some((h) => h.toLowerCase().includes(n));
}

/** Group id of the rows that have no project. */
export const OTHER_GROUP = '';

export interface ServiceGroup {
  /** The project root, or `OTHER_GROUP`. */
  id: string;
  project: LocalServiceProject | null;
  rows: LocalService[];
}

/** Astral projects first, then the others by name, then the rows without a project. Row order inside a group is kept. */
export function groupServices(rows: readonly LocalService[]): ServiceGroup[] {
  const byId = new Map<string, ServiceGroup>();
  for (const svc of rows) {
    const id = svc.project?.root ?? OTHER_GROUP;
    let g = byId.get(id);
    if (!g) {
      g = { id, project: svc.project ?? null, rows: [] };
      byId.set(id, g);
    }
    g.rows.push(svc);
  }
  const rank = (g: ServiceGroup) => (g.project === null ? 2 : g.project.kind === 'astral' ? 0 : 1);
  return [...byId.values()].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const n = (a.project?.name ?? '').localeCompare(b.project?.name ?? '', undefined, { sensitivity: 'base' });
    return n !== 0 ? n : a.id.localeCompare(b.id);
  });
}

/** Persisted identity of a row: project root, process (or container) name and port. A group is identified by its root. */
export function rowHideKey(svc: LocalService): string {
  const name = svc.process?.name ?? svc.container?.name ?? svc.key;
  return `${svc.project?.root ?? ''}\u0000${name}\u0000${svc.port ?? ''}`;
}

/** Can the Stop action be offered? Only process rows; the backend still decides and its refusals show inline. */
export function canStop(svc: LocalService): boolean {
  return svc.key.startsWith('p:') && svc.process !== null && svc.container === null;
}

// ── Manual layout: custom groups, assignments and order (drag and drop) ─────

/** Id prefix of a custom group; a detected group is its project root (or `OTHER_GROUP`). */
export const CUSTOM_PREFIX = 'c:';
export const MAX_GROUP_NAME = 60;

/**
 * What the user arranged by hand. Rows are identified by `rowHideKey` (so it survives rescans). Nothing here is ever
 * a secret; it is only ids and names the user typed.
 */
export interface Layout {
  /** Group ids in display order (detected roots, `OTHER_GROUP`, custom ids). Ids not listed follow the default order. */
  groupOrder: string[];
  custom: { id: string; name: string }[];
  /** Row id -> group id; overrides the detected project. An id of a group that no longer exists is ignored. */
  assign: Record<string, string>;
  /** Group id -> row ids in display order. Rows not listed follow, in scan order. */
  rowOrder: Record<string, string[]>;
}

export const emptyLayout = (): Layout => ({ groupOrder: [], custom: [], assign: {}, rowOrder: {} });

export const isCustomGroup = (id: string): boolean => id.startsWith(CUSTOM_PREFIX);

export const cleanGroupName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, MAX_GROUP_NAME);

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Parse the stored layout; anything malformed yields the empty layout or drops the bad part. Never throws. */
export function parseLayout(raw: string | null | undefined): Layout {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (typeof v !== 'object' || v === null) return emptyLayout();
    const o = v as Record<string, unknown>;
    const custom: Layout['custom'] = [];
    if (Array.isArray(o.custom)) {
      for (const c of o.custom) {
        if (typeof c !== 'object' || c === null) continue;
        const { id, name } = c as { id?: unknown; name?: unknown };
        if (typeof id !== 'string' || !isCustomGroup(id) || typeof name !== 'string') continue;
        const n = cleanGroupName(name);
        if (n && !custom.some((x) => x.id === id)) custom.push({ id, name: n });
      }
    }
    const assign: Layout['assign'] = {};
    if (typeof o.assign === 'object' && o.assign !== null && !Array.isArray(o.assign)) {
      for (const [k, g] of Object.entries(o.assign)) if (typeof g === 'string') assign[k] = g;
    }
    const rowOrder: Layout['rowOrder'] = {};
    if (typeof o.rowOrder === 'object' && o.rowOrder !== null && !Array.isArray(o.rowOrder)) {
      for (const [g, ids] of Object.entries(o.rowOrder)) rowOrder[g] = strings(ids);
    }
    return { groupOrder: strings(o.groupOrder), custom, assign, rowOrder };
  } catch {
    return emptyLayout();
  }
}

export const serializeLayout = (l: Layout): string => JSON.stringify(l);

export interface DisplayGroup extends ServiceGroup {
  /** Set on a custom group: its user-chosen name. */
  customName?: string;
}

const orderBy = <T,>(items: T[], idOf: (t: T) => string, order: readonly string[]): T[] => {
  const pos = new Map(order.map((id, i) => [id, i] as const));
  const listed = items.filter((x) => pos.has(idOf(x))).sort((a, b) => pos.get(idOf(a))! - pos.get(idOf(b))!);
  return [...listed, ...items.filter((x) => !pos.has(idOf(x)))];
};

/**
 * The groups to show: detected groups, with each row moved to its assigned group when that group exists (a custom
 * group of the layout, or a detected group of `all`), custom groups, then the stored order applied. `rows` is what is
 * visible (filtered); `all` is the whole scan, so an assignment to a group the filter emptied still counts.
 * Empty custom groups are kept only when `keepEmptyCustom` (no filter).
 */
export function applyLayout(
  rows: readonly LocalService[],
  layout: Layout,
  all: readonly LocalService[] = rows,
  keepEmptyCustom = true,
): DisplayGroup[] {
  const detectedIds = new Set(all.map((s) => s.project?.root ?? OTHER_GROUP));
  const customNames = new Map(layout.custom.map((c) => [c.id, c.name] as const));
  const projectOf = new Map<string, LocalServiceProject | null>();
  for (const s of all) if (!projectOf.has(s.project?.root ?? OTHER_GROUP)) projectOf.set(s.project?.root ?? OTHER_GROUP, s.project ?? null);

  const byId = new Map<string, DisplayGroup>();
  const ensure = (id: string): DisplayGroup => {
    let g = byId.get(id);
    if (!g) {
      g = { id, project: customNames.has(id) ? null : (projectOf.get(id) ?? null), rows: [] };
      if (customNames.has(id)) g.customName = customNames.get(id);
      byId.set(id, g);
    }
    return g;
  };
  for (const svc of rows) {
    const target = layout.assign[rowHideKey(svc)];
    const valid = target !== undefined && (customNames.has(target) || detectedIds.has(target));
    ensure(valid ? target : (svc.project?.root ?? OTHER_GROUP)).rows.push(svc);
  }
  if (keepEmptyCustom) for (const c of layout.custom) ensure(c.id);

  const rank = (g: DisplayGroup) => (g.customName !== undefined ? 2 : g.id === OTHER_GROUP ? 3 : g.project?.kind === 'astral' ? 0 : 1);
  // Custom groups sit in creation order, the others by name.
  const createdAt = new Map(layout.custom.map((c, i) => [c.id, i] as const));
  const base = [...byId.values()].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    if (rank(a) === 2) return (createdAt.get(a.id) ?? 0) - (createdAt.get(b.id) ?? 0);
    const n = (a.project?.name ?? '').localeCompare(b.project?.name ?? '', undefined, { sensitivity: 'base' });
    return n !== 0 ? n : a.id.localeCompare(b.id);
  });
  const ordered = orderBy(base, (g) => g.id, layout.groupOrder);
  for (const g of ordered) g.rows = orderBy(g.rows, rowHideKey, layout.rowOrder[g.id] ?? []);
  return ordered;
}

/** The ids shown now, in order: what a reducer needs to turn a drop position into a stored order. */
export type LayoutView = { id: string; rowIds: string[] }[];
export const viewOf = (groups: readonly ServiceGroup[]): LayoutView =>
  groups.map((g) => ({ id: g.id, rowIds: g.rows.map(rowHideKey) }));

function insertBefore(list: string[], id: string, before: string | null): string[] {
  const without = list.filter((x) => x !== id);
  const i = before === null ? -1 : without.indexOf(before);
  if (i < 0) return [...without, id];
  return [...without.slice(0, i), id, ...without.slice(i)];
}

const groupIds = (view: LayoutView) => view.map((g) => g.id);

/** Move row `rowId` to group `toGroup`, before row `beforeRow` (or last). The assignment overrides the detected project. */
export function moveRow(layout: Layout, view: LayoutView, rowId: string, toGroup: string, beforeRow: string | null = null): Layout {
  const order = groupIds(view);
  if (!order.includes(toGroup) && !layout.custom.some((c) => c.id === toGroup)) return layout;
  const rowOrder: Layout['rowOrder'] = { ...layout.rowOrder };
  for (const g of view) rowOrder[g.id] = g.rowIds.filter((x) => x !== rowId);
  rowOrder[toGroup] = insertBefore(rowOrder[toGroup] ?? [], rowId, beforeRow);
  return {
    ...layout,
    groupOrder: order.includes(toGroup) ? order : [...order, toGroup],
    assign: { ...layout.assign, [rowId]: toGroup },
    rowOrder,
  };
}

/** Move group `groupId` before group `beforeGroup` (or last). */
export function reorderGroups(layout: Layout, view: LayoutView, groupId: string, beforeGroup: string | null = null): Layout {
  const order = groupIds(view);
  if (!order.includes(groupId)) return layout;
  return { ...layout, groupOrder: insertBefore(order, groupId, beforeGroup) };
}

/** Create a custom group named `name` (trimmed, at most 60 chars) with the id `id`. An empty name changes nothing. */
export function createGroup(layout: Layout, view: LayoutView, id: string, name: string): Layout {
  const n = cleanGroupName(name);
  if (!n || !isCustomGroup(id) || layout.custom.some((c) => c.id === id)) return layout;
  return { ...layout, custom: [...layout.custom, { id, name: n }], groupOrder: [...groupIds(view).filter((x) => x !== id), id] };
}

export function renameGroup(layout: Layout, id: string, name: string): Layout {
  const n = cleanGroupName(name);
  if (!n || !layout.custom.some((c) => c.id === id)) return layout;
  return { ...layout, custom: layout.custom.map((c) => (c.id === id ? { ...c, name: n } : c)) };
}

/** Delete a custom group: its rows go back to their detected group. */
export function deleteGroup(layout: Layout, id: string): Layout {
  if (!layout.custom.some((c) => c.id === id)) return layout;
  const assign = Object.fromEntries(Object.entries(layout.assign).filter(([, g]) => g !== id));
  const rowOrder = { ...layout.rowOrder };
  delete rowOrder[id];
  return { groupOrder: layout.groupOrder.filter((g) => g !== id), custom: layout.custom.filter((c) => c.id !== id), assign, rowOrder };
}

export const resetLayout = (): Layout => emptyLayout();

export const isDefaultLayout = (l: Layout): boolean =>
  l.groupOrder.length === 0 && l.custom.length === 0 && Object.keys(l.assign).length === 0 && Object.keys(l.rowOrder).length === 0;

/** A fresh custom group id. */
export const newCustomGroupId = (): string => `${CUSTOM_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ── Stop a whole group ──────────────────────────────────────────────────────

export interface StopManyOutcome {
  /** Processes that exited. */
  stopped: number;
  /** Keys of processes that survived the signal (candidates for Force stop). */
  still: string[];
  /** Keys Rust refused or could not signal. */
  refused: number;
}

/** Only process rows are stopped from a group; containers and anything else are left out. */
export const stoppableKeys = (rows: readonly LocalService[]): string[] => rows.filter(canStop).map((r) => r.key);

/** Fold a `local_services_stop_many` answer into the numbers the group summary shows. */
export function summarizeStopMany(r: {
  results: readonly { key: string; stillRunning: boolean; error?: string | null }[];
  refused: readonly unknown[];
}): StopManyOutcome {
  const ok = r.results.filter((x) => !x.error);
  return {
    stopped: ok.filter((x) => !x.stillRunning).length,
    still: ok.filter((x) => x.stillRunning).map((x) => x.key),
    refused: r.refused.length + r.results.length - ok.length,
  };
}
