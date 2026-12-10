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
