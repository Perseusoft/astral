/**
 * DevTools drawer (GitHub #16) — the pure half: merging what Rust sends,
 * cutting it into one section per navigation, filtering, formatting, and the
 * text for cURL and for a model.
 *
 * Free of the DOM and of Solid so every rule here is a plain unit test
 * (`devtools.test.ts`). The store is `store/devtools-activity.ts`, the UI is
 * `components/dev/DevtoolsDrawer.tsx`.
 *
 * ## Secrets
 *
 * Rust redacts cookie and authorization values before anything leaves it.
 * "Copy as cURL" keeps headers exactly as Rust sent them (redacted values
 * included, so the command is honest about what is missing). The prompt for a
 * model drops those headers by name, whatever their value.
 */

import { t } from '../i18n';
import type { ConsoleEntry, ConsoleLevel, HeaderPair, NavMark, NetKind, NetRequest } from './commands';
import { formatDuration, isSensitiveHeader, prettyBody, requestPath } from './error-inbox';
import { formatNumber } from './format-locale';

export { formatDuration, requestPath };

/* ── State ───────────────────────────────────────────────────────────────── */

/** What the drawer knows about one tab. Arrays are replaced, never mutated. */
export interface ActivityState {
  /** Ordered by `startTs`, then `seq`. One entry per request `id`. */
  requests: NetRequest[];
  /** Ordered by `seq`. */
  entries: ConsoleEntry[];
  /** Ordered by `seq`. One per `navId`. */
  navs: NavMark[];
  /** Highest network `seq` seen: the next `sinceSeq`. */
  netSeq: number;
  /** Highest console `seq` seen: the next `sinceSeq`. */
  consoleSeq: number;
  /** Highest navigation `seq` seen: the next `sinceSeq`. */
  navSeq: number;
  /** A full list has come back at least once. */
  loaded: boolean;
}

export const EMPTY_ACTIVITY: ActivityState = Object.freeze({
  requests: [],
  entries: [],
  navs: [],
  netSeq: 0,
  consoleSeq: 0,
  navSeq: 0,
  loaded: false,
}) as ActivityState;

/** Kept in memory per tab; the oldest go first. */
export const MAX_REQUESTS = 3_000;
export const MAX_ENTRIES = 3_000;

export function isNetRequest(v: unknown): v is NetRequest {
  const r = v as NetRequest | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.id === 'string' &&
    typeof r.seq === 'number' &&
    typeof r.url === 'string' &&
    typeof r.method === 'string' &&
    typeof r.startTs === 'number'
  );
}

export function isConsoleEntry(v: unknown): v is ConsoleEntry {
  const e = v as ConsoleEntry | null;
  return !!e && typeof e === 'object' && typeof e.seq === 'number' && typeof e.text === 'string' && typeof e.level === 'string';
}

export function isNavMark(v: unknown): v is NavMark {
  const n = v as NavMark | null;
  return !!n && typeof n === 'object' && typeof n.seq === 'number' && typeof n.navId === 'number' && typeof n.ts === 'number';
}

function byStart(a: NetRequest, b: NetRequest): number {
  return a.startTs - b.startTs || a.seq - b.seq;
}

/**
 * Requests merged by `id`. A pending request is re-sent when it ends with the
 * same id and a newer `seq`: the copy with the highest `seq` wins. Resource
 * timing arriving later re-sends a row with the *same* `seq`, which replaces
 * it (so does a plain re-delivery). Over `cap`, the oldest by `seq` are
 * dropped.
 */
export function mergeRequests(prev: readonly NetRequest[], incoming: readonly unknown[], cap = MAX_REQUESTS): NetRequest[] {
  if (incoming.length === 0) return prev as NetRequest[];
  const byId = new Map(prev.map((r) => [r.id, r]));
  let changed = false;
  for (const r of incoming) {
    if (!isNetRequest(r)) continue;
    const old = byId.get(r.id);
    if (!old || old.seq <= r.seq) {
      byId.set(r.id, r);
      changed = true;
    }
  }
  if (!changed) return prev as NetRequest[];
  let list = [...byId.values()];
  if (list.length > cap) list = list.sort((a, b) => a.seq - b.seq).slice(list.length - cap);
  return list.sort(byStart);
}

/**
 * Console entries merged by `seq`. Rust never re-sends an entry (a folded one
 * keeps its first `seq`); a re-delivery, e.g. a list overlapping an event,
 * just replaces the copy.
 */
export function mergeEntries(prev: readonly ConsoleEntry[], incoming: readonly unknown[], cap = MAX_ENTRIES): ConsoleEntry[] {
  if (incoming.length === 0) return prev as ConsoleEntry[];
  const bySeq = new Map(prev.map((e) => [e.seq, e]));
  let changed = false;
  for (const e of incoming) {
    if (!isConsoleEntry(e)) continue;
    bySeq.set(e.seq, e);
    changed = true;
  }
  if (!changed) return prev as ConsoleEntry[];
  const list = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  return list.length > cap ? list.slice(list.length - cap) : list;
}

/** Navigations merged by `navId`, ordered by `seq`. */
export function mergeNavs(prev: readonly NavMark[], incoming: readonly unknown[]): NavMark[] {
  if (incoming.length === 0) return prev as NavMark[];
  const byId = new Map(prev.map((n) => [n.navId, n]));
  let changed = false;
  for (const n of incoming) {
    if (!isNavMark(n)) continue;
    byId.set(n.navId, n);
    changed = true;
  }
  if (!changed) return prev as NavMark[];
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

function maxSeq(items: readonly unknown[], floor: number): number {
  let m = floor;
  for (const i of items) {
    const s = (i as { seq?: unknown })?.seq;
    if (typeof s === 'number' && s > m) m = s;
  }
  return m;
}

/** Apply one batch (an event or a list response) to a tab's state. */
export function applyActivity(
  prev: ActivityState,
  batch: {
    requests?: readonly unknown[];
    entries?: readonly unknown[];
    navigations?: readonly unknown[];
    netSeq?: number;
    consoleSeq?: number;
    navSeq?: number;
    loaded?: boolean;
  },
): ActivityState {
  const requests = Array.isArray(batch.requests) ? batch.requests : [];
  const entries = Array.isArray(batch.entries) ? batch.entries : [];
  const navs = Array.isArray(batch.navigations) ? batch.navigations : [];
  return {
    requests: mergeRequests(prev.requests, requests),
    entries: mergeEntries(prev.entries, entries),
    navs: mergeNavs(prev.navs, navs),
    netSeq: Math.max(maxSeq(requests, prev.netSeq), Number(batch.netSeq) || 0),
    consoleSeq: Math.max(maxSeq(entries, prev.consoleSeq), Number(batch.consoleSeq) || 0),
    navSeq: Math.max(maxSeq(navs, prev.navSeq), Number(batch.navSeq) || 0),
    loaded: prev.loaded || !!batch.loaded,
  };
}

/* ── Sections (one per navigation) ───────────────────────────────────────── */

export interface Section<T> {
  navId: number;
  /** `null` for activity whose navigation Rust has not listed (yet). */
  nav: NavMark | null;
  /** ms epoch the section's relative times count from. */
  start: number;
  items: T[];
}

/**
 * Cut items into one section per navigation, in navigation order. Every known
 * navigation gets a section, even an empty one, so a reload shows its
 * separator before the first request arrives. With `preserve` off only the
 * latest section is kept: the view starts over on every navigation.
 */
export function sectionsByNav<T extends { navId: number; seq: number }>(
  items: readonly T[],
  navs: readonly NavMark[],
  startOf: (item: T) => number,
  preserve = true,
): Section<T>[] {
  const sections = new Map<number, Section<T> & { key: number }>();
  for (const nav of navs) sections.set(nav.navId, { navId: nav.navId, nav, start: nav.ts, items: [], key: nav.seq });
  for (const item of items) {
    let s = sections.get(item.navId);
    if (!s) {
      s = { navId: item.navId, nav: null, start: startOf(item), items: [], key: item.seq };
      sections.set(item.navId, s);
    }
    s.items.push(item);
    if (!s.nav) {
      s.key = Math.min(s.key, item.seq);
      s.start = Math.min(s.start, startOf(item));
    }
  }
  const list = [...sections.values()].sort((a, b) => a.key - b.key).map(({ key: _key, ...s }) => s);
  return preserve || list.length <= 1 ? list : list.slice(-1);
}

/** "Página recargada · 10:42:03 · /orders/42". */
export function navLabel(nav: NavMark): string {
  return `${t(`devtools.nav.${nav.kind}`)} · ${formatClock(nav.ts)} · ${requestPath(nav.url)}`;
}

/* ── Network ─────────────────────────────────────────────────────────────── */

export type NetTypeFilter = 'all' | 'fetch' | 'doc' | 'js' | 'css' | 'img';

export const NET_TYPE_FILTERS: readonly NetTypeFilter[] = ['all', 'fetch', 'doc', 'js', 'css', 'img'];

export function netTypeOf(kind: NetKind): Exclude<NetTypeFilter, 'all'> | null {
  switch (kind) {
    case 'fetch':
    case 'xhr':
      return 'fetch';
    case 'document':
      return 'doc';
    case 'script':
      return 'js';
    case 'stylesheet':
      return 'css';
    case 'image':
      return 'img';
    default:
      return null;
  }
}

export interface NetFilter {
  text: string;
  type: NetTypeFilter;
  errorsOnly: boolean;
  slowOnly: boolean;
  slowMs: number;
}

export const DEFAULT_NET_FILTER: NetFilter = { text: '', type: 'all', errorsOnly: false, slowOnly: false, slowMs: 1500 };

/** 4xx / 5xx, or the request never got an answer (CORS, DNS, aborted). */
export function isErrorRequest(r: NetRequest): boolean {
  return !!r.failed || (r.status != null && r.status >= 400);
}

export function isSlowRequest(r: NetRequest, slowMs: number): boolean {
  return r.durationMs != null && r.durationMs >= slowMs;
}

export function matchesNetFilter(r: NetRequest, f: NetFilter): boolean {
  if (f.type !== 'all' && netTypeOf(r.kind) !== f.type) return false;
  if (f.errorsOnly && !isErrorRequest(r)) return false;
  if (f.slowOnly && !isSlowRequest(r, f.slowMs)) return false;
  const q = f.text.trim().toLowerCase();
  if (q) {
    const hay = `${r.method} ${r.url} ${r.status ?? ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export type StatusTone = 'pending' | 'failed' | 'error' | 'warn' | 'redirect' | 'ok';

export function statusTone(r: NetRequest): StatusTone {
  if (r.failed) return 'failed';
  if (r.pending && r.status == null) return 'pending';
  const s = r.status ?? 0;
  if (s >= 500) return 'error';
  if (s >= 400) return 'warn';
  if (s >= 300) return 'redirect';
  return 'ok';
}

export function toneColor(tone: StatusTone): string {
  switch (tone) {
    case 'failed':
    case 'error':
      return 'var(--red)';
    case 'warn':
      return 'var(--amber)';
    case 'redirect':
      return 'var(--horizon)';
    case 'pending':
      return 'var(--text-muted)';
    default:
      return 'var(--green)';
  }
}

/** The status cell: `200`, `(pendiente)`, `(falló)`. */
export function statusLabel(r: NetRequest): string {
  if (r.failed) return t('devtools.net.failed');
  if (r.status == null) return r.pending ? t('devtools.net.pending') : '—';
  return String(r.status);
}

/** `812 B`, `14.2 kB`, `3.1 MB` (decimal units, like browsers show). */
export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return `${Math.round(n)} B`;
  if (n < 1_000_000) return `${formatNumber(n / 1000, { maximumFractionDigits: 1 })} kB`;
  return `${formatNumber(n / 1_000_000, { maximumFractionDigits: 1 })} MB`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** `10:42:03` in local time, 24h. */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** `10:42:03.120`, for hover titles. */
export function formatClockMs(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${formatClock(ts)}.${pad(d.getMilliseconds(), 3)}`;
}

/** `+120 ms`, `+1.2 s` from the start of the navigation. */
export function formatSinceNav(ts: number, navStart: number): string {
  const ms = ts - navStart;
  if (!Number.isFinite(ms)) return '';
  return ms < 0 ? `−${formatDuration(-ms)}` : `+${formatDuration(ms)}`;
}

/** A request's end, for the waterfall. A pending one has none yet. */
export function requestEnd(r: NetRequest): number {
  return r.startTs + Math.max(0, r.durationMs ?? 0);
}

/** The waterfall bar of a request, in % of `[start, end]`. Never thinner than 1%. */
export function waterfallBar(r: NetRequest, start: number, end: number): { left: number; width: number } {
  const span = Math.max(1, end - start);
  const left = Math.min(99, Math.max(0, ((r.startTs - start) / span) * 100));
  const width = Math.max(1, Math.min(100 - left, ((r.durationMs ?? 0) / span) * 100));
  return { left, width };
}

/** The `[start, end]` a section's waterfall spans. */
export function sectionSpan(section: Section<NetRequest>): { start: number; end: number } {
  let end = section.start;
  for (const r of section.items) end = Math.max(end, requestEnd(r));
  return { start: section.start, end };
}

/**
 * Headers as `[name, value]`, in the order they came, duplicates kept (two
 * `set-cookie`s are two rows). Malformed pairs are skipped.
 */
export function headerPairs(h: readonly HeaderPair[] | null | undefined): HeaderPair[] {
  if (!Array.isArray(h)) return [];
  const out: HeaderPair[] = [];
  for (const p of h) {
    if (Array.isArray(p) && typeof p[0] === 'string') out.push([p[0], String(p[1] ?? '')]);
  }
  return out;
}

/** Navigation-relative phases with a duration, for the "Tiempos" tab. */
export function timingPhases(r: NetRequest): { key: string; ms: number }[] {
  const t0 = r.timing;
  if (!t0) return [];
  const order: (keyof NonNullable<NetRequest['timing']>)[] = ['dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs'];
  return order.filter((k) => typeof t0[k] === 'number' && (t0[k] as number) >= 0).map((k) => ({ key: k, ms: t0[k] as number }));
}

/* ── cURL ────────────────────────────────────────────────────────────────── */

/** A POSIX-shell single-quoted string. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * The request as a `curl` command. Headers go as Rust sent them (redacted
 * values stay redacted); HTTP/2 pseudo-headers (`:authority`…) are skipped.
 */
export function buildCurl(r: NetRequest): string {
  const parts = [`curl ${shellQuote(r.url)}`];
  const method = r.method.toUpperCase();
  if (method !== 'GET') parts.push(`-X ${method}`);
  for (const [k, v] of headerPairs(r.requestHeaders)) {
    if (k.startsWith(':')) continue;
    parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  }
  if (r.requestBodyPreview) parts.push(`--data-raw ${shellQuote(r.requestBodyPreview)}`);
  return parts.join(' \\\n  ');
}

/* ── Console ─────────────────────────────────────────────────────────────── */

export type ConsoleLevelFilter = 'all' | ConsoleLevel;

export const CONSOLE_LEVEL_FILTERS: readonly ConsoleLevelFilter[] = ['all', 'error', 'warn', 'info', 'log', 'debug'];

export function matchesConsoleFilter(e: ConsoleEntry, level: ConsoleLevelFilter, text: string): boolean {
  if (level !== 'all' && e.level !== level) return false;
  const q = text.trim().toLowerCase();
  if (q && !`${e.text} ${e.source?.url ?? ''}`.toLowerCase().includes(q)) return false;
  return true;
}

/** One line of the console: an entry and every identical one right after it. */
export interface ConsoleRow {
  entry: ConsoleEntry;
  count: number;
  lastTs: number;
}

function sameMessage(a: ConsoleEntry, b: ConsoleEntry): boolean {
  return (
    a.level === b.level &&
    a.text === b.text &&
    a.navId === b.navId &&
    (a.source?.url ?? '') === (b.source?.url ?? '') &&
    (a.source?.line ?? 0) === (b.source?.line ?? 0)
  );
}

/** Fold consecutive identical entries, as browsers do. Counts add up. */
export function groupConsole(entries: readonly ConsoleEntry[]): ConsoleRow[] {
  const rows: ConsoleRow[] = [];
  for (const e of entries) {
    const last = rows[rows.length - 1];
    const n = Math.max(1, Number(e.count) || 1);
    if (last && sameMessage(last.entry, e)) {
      last.count += n;
      last.lastTs = Math.max(last.lastTs, e.ts);
    } else {
      rows.push({ entry: e, count: n, lastTs: e.ts });
    }
  }
  return rows;
}

/** Errors on the console, repeats included (the tab label badge). */
export function consoleErrorCount(entries: readonly ConsoleEntry[]): number {
  let n = 0;
  for (const e of entries) if (e.level === 'error') n += Math.max(1, Number(e.count) || 1);
  return n;
}

/** `app.js:42` — the file's last path segment and the line. */
export function sourceLabel(source: ConsoleEntry['source']): string | null {
  if (!source?.url) return null;
  let file = source.url;
  try {
    const u = new URL(source.url);
    file = u.pathname.split('/').filter(Boolean).pop() || u.host;
  } catch {
    file = source.url.split('/').pop() || source.url;
  }
  return `${file}:${source.line}`;
}

/* ── Text for a model ────────────────────────────────────────────────────── */

const BODY_LIMIT = 2_000;
const REQ_BODY_LIMIT = 1_000;
const STACK_LINES = 30;
const HEADER_LIMIT = 20;

function fence(text: string, lang = ''): string {
  const ticks = text.includes('```') ? '````' : '```';
  return `${ticks}${lang}\n${text.replace(/\s+$/, '')}\n${ticks}`;
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n… (${t('errors.report.truncated')})` : text;
}

/** Headers for a model: no cookie / authorization (by name, any case), no pseudo-headers. */
function safePairs(h: readonly HeaderPair[] | undefined): HeaderPair[] {
  return headerPairs(h)
    .filter(([k]) => !isSensitiveHeader(k) && !k.startsWith(':'))
    .slice(0, HEADER_LIMIT);
}

const ACTION_KINDS = new Set(['click', 'submit', 'key', 'navigate']);

export function actionText(a: NonNullable<NetRequest['action']>): string {
  return ACTION_KINDS.has(a.kind) ? t(`errors.action.${a.kind}`, { label: a.label }) : `${a.kind} «${a.label}»`;
}

/** `GET /api/orders/42 → 500 · 812 ms`. */
export function requestHeadline(r: NetRequest): string {
  const status = r.failed ? ` → ${t('devtools.net.failed')}` : r.status != null ? ` → ${r.status}` : '';
  const dur = r.durationMs != null ? ` · ${formatDuration(r.durationMs)}` : '';
  return `${r.method.toUpperCase()} ${requestPath(r.url)}${status}${dur}`;
}

/* MCP hints: the drawer's `seq` is the agent's `seq` (`astral_mcp::feed`),
 * so a prompt can name the exact call that fetches the row in full
 * (`network_requests({seq | id})`, `console_messages({seq})`, `error_detail
 * ({id})`; see `crates/astral-mcp/src/policy.rs`). Only added when an agent
 * can reach the tab — the caller decides. Tool and argument names are code
 * and stay untranslated. */

function call(tool: string, args: Record<string, unknown>): string {
  return `- \`${tool}(${JSON.stringify(args)})\``;
}

/**
 * How an agent finds this request in its own log. A fetch/XHR by `id` (that
 * holds while it is pending, whose `seq` the agent never sees); a finished
 * sub-resource by `seq`. A document row has no number an agent sees, so it
 * falls back to a URL + method filter.
 */
function requestLocator(r: NetRequest): Record<string, unknown> {
  if (r.kind === 'fetch' || r.kind === 'xhr') return { id: r.id };
  if (r.kind !== 'document' && !r.pending) return { seq: r.seq };
  return { urlContains: requestPath(r.url).slice(0, 200), method: r.method.toUpperCase() };
}

/** The MCP block for a request: where it is, and how to read it in full. */
export function requestMcpHint(r: NetRequest, tabId: string): string {
  const lines = [`**${t('devtools.mcp.heading')}**: ${t('devtools.mcp.request', { tab: tabId, seq: String(r.seq), id: r.id })}`];
  if (r.errorGroupId) lines.push(call('error_detail', { tabId, id: r.errorGroupId }));
  lines.push(call('network_requests', { tabId, ...requestLocator(r), verbose: true, includeBodies: true }));
  if (!r.errorGroupId && isErrorRequest(r)) lines.push(call('errors', { tabId, kinds: ['http', 'network', 'slow'] }));
  return lines.join('\n');
}

/** The MCP block for a console entry. */
export function consoleMcpHint(e: ConsoleEntry, tabId: string): string {
  const lines = [`**${t('devtools.mcp.heading')}**: ${t('devtools.mcp.entry', { tab: tabId, seq: String(e.seq) })}`];
  if (e.errorGroupId) lines.push(call('error_detail', { tabId, id: e.errorGroupId }));
  lines.push(call('console_messages', { tabId, seq: e.seq, verbose: true }));
  if (!e.errorGroupId && e.level === 'error') lines.push(call('errors', { tabId, kinds: ['console', 'exception', 'rejection'] }));
  return lines.join('\n');
}

/**
 * What "Ask AI" sends for a request: a question that fits what happened
 * (failed, slow, or just "explain"), then the facts. Never carries cookie or
 * authorization headers.
 */
export function buildRequestPrompt(r: NetRequest, opts: { nav?: NavMark | null; slowMs?: number; mcpTabId?: string | null } = {}): string {
  const what = `${r.method.toUpperCase()} ${requestPath(r.url)}`;
  const question = isErrorRequest(r)
    ? t('devtools.ask.request_failed', { what })
    : isSlowRequest(r, opts.slowMs ?? DEFAULT_NET_FILTER.slowMs)
      ? t('devtools.ask.request_slow', { what })
      : t('devtools.ask.request', { what });

  const facts: string[] = [];
  const status = r.status != null ? ` → ${r.status}${r.statusText ? ` ${r.statusText}` : ''}` : '';
  const dur = r.durationMs != null ? ` · ${formatDuration(r.durationMs)}` : '';
  const size = r.sizeBytes != null ? ` · ${formatBytes(r.sizeBytes)}` : '';
  facts.push(`- ${r.method.toUpperCase()} ${r.url}${status}${dur}${size}`);
  facts.push(`- ${t('devtools.report.kind')}: ${r.kind}`);
  if (r.failed) facts.push(`- ${t('devtools.report.failed')}: ${r.failed}`);
  if (r.pending) facts.push(`- ${t('devtools.report.pending')}`);
  if (opts.nav) facts.push(`- ${t('devtools.report.page')}: ${opts.nav.url} (${t(`devtools.nav.${opts.nav.kind}`)} ${formatClock(opts.nav.ts)})`);
  if (r.action) facts.push(`- ${t('errors.report.action')}: ${actionText(r.action)}${r.action.role ? ` (${r.action.role})` : ''}`);
  if (r.initiator) facts.push(`- ${t('devtools.detail.initiator')}: ${r.initiator}`);
  const st = (r.serverTiming ?? [])
    .map((e) => `${e.name}${e.dur != null ? ` ${formatDuration(e.dur)}` : ''}${e.desc ? ` (${e.desc})` : ''}`)
    .join(', ');
  if (st) facts.push(`- Server-Timing: ${st}`);
  const phases = timingPhases(r)
    .map((p) => `${t(`devtools.timing.${p.key}`)} ${formatDuration(p.ms)}`)
    .join(', ');
  if (phases) facts.push(`- ${t('devtools.report.timing')}: ${phases}`);

  const out = [question, facts.join('\n')];
  const reqH = safePairs(r.requestHeaders);
  if (reqH.length) out.push(`**${t('errors.report.request_headers')}**\n${reqH.map(([k, v]) => `- ${k}: ${v}`).join('\n')}`);
  const resH = safePairs(r.responseHeaders);
  if (resH.length) out.push(`**${t('errors.report.response_headers')}**\n${resH.map(([k, v]) => `- ${k}: ${v}`).join('\n')}`);
  if (r.requestBodyPreview) {
    const b = prettyBody(r.requestBodyPreview);
    out.push(`**${t('devtools.report.request_body')}**\n${fence(clip(b.text, REQ_BODY_LIMIT), b.json ? 'json' : '')}`);
  }
  if (r.responseBodyPreview) {
    const b = prettyBody(r.responseBodyPreview);
    out.push(`**${t('errors.report.response_body')}**\n${fence(clip(b.text, BODY_LIMIT), b.json ? 'json' : '')}`);
  }
  if (opts.mcpTabId) out.push(requestMcpHint(r, opts.mcpTabId));
  return out.join('\n\n');
}

/** What "Ask AI" sends for a console entry. */
export function buildConsolePrompt(e: ConsoleEntry, opts: { nav?: NavMark | null; count?: number; mcpTabId?: string | null } = {}): string {
  const out = [t(e.level === 'error' ? 'devtools.ask.console_error' : 'devtools.ask.console'), fence(clip(e.text, BODY_LIMIT))];
  const facts: string[] = [];
  facts.push(`- ${t('devtools.report.level')}: ${e.level}`);
  facts.push(`- ${t('devtools.report.page')}: ${e.pageUrl}${opts.nav ? ` (${t(`devtools.nav.${opts.nav.kind}`)} ${formatClock(opts.nav.ts)})` : ''}`);
  const count = opts.count ?? e.count;
  if (count > 1) facts.push(`- ${t('errors.report.occurrences')}: ${count}`);
  if (e.source) facts.push(`- ${t('errors.report.source')}: ${e.source.url}:${e.source.line}:${e.source.col}`);
  out.push(facts.join('\n'));
  if (e.stack?.trim()) {
    const lines = e.stack.trim().split('\n');
    const more = lines.length > STACK_LINES ? `\n… (${t('errors.report.more_lines', { n: String(lines.length - STACK_LINES) })})` : '';
    out.push(`**Stack**\n${fence(lines.slice(0, STACK_LINES).join('\n') + more)}`);
  }
  if (opts.mcpTabId) out.push(consoleMcpHint(e, opts.mcpTabId));
  return out.join('\n\n');
}
