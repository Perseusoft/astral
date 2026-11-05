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
import type { ConsoleEntry, ConsoleLevel, ErrorAction, ErrorGroup, ErrorKind, HeaderPair, NavMark, NetKind, NetRequest, NetTiming, PerfRecord, PerfSample } from './commands';
import { errorTitle, formatDuration, isSensitiveHeader, prettyBody, requestPath } from './error-inbox';
import { formatBytes, formatClock, formatClockMs } from './devtools-format';
import { latestRecord, mergePerf, perfMcpCall, perfSummaryLines } from './devtools-perf';
import { formatNumber } from './format-locale';

export { formatBytes, formatClock, formatClockMs, formatDuration, requestPath };

/* ── State ───────────────────────────────────────────────────────────────── */

/** What the drawer knows about one tab. Arrays are replaced, never mutated. */
export interface ActivityState {
  /** Ordered by `startTs`, then `seq`. One entry per request `id`. */
  requests: NetRequest[];
  /** Ordered by `seq`. */
  entries: ConsoleEntry[];
  /** Ordered by `seq`. One per `navId`. */
  navs: NavMark[];
  /** Performance records (#33), ordered by navigation start. One per document `id`. */
  perf: PerfRecord[];
  /** Highest network `seq` seen: the next `sinceSeq`. */
  netSeq: number;
  /** Highest console `seq` seen: the next `sinceSeq`. */
  consoleSeq: number;
  /** Highest navigation `seq` seen: the next `sinceSeq`. */
  navSeq: number;
  /** Highest performance-record `seq` seen: the next `sinceSeq`. */
  perfSeq: number;
  /** A full list has come back at least once. */
  loaded: boolean;
}

export const EMPTY_ACTIVITY: ActivityState = Object.freeze({
  requests: [],
  entries: [],
  navs: [],
  perf: [],
  netSeq: 0,
  consoleSeq: 0,
  navSeq: 0,
  perfSeq: 0,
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
    perf?: readonly unknown[];
    netSeq?: number;
    consoleSeq?: number;
    navSeq?: number;
    perfSeq?: number;
    loaded?: boolean;
  },
): ActivityState {
  const requests = Array.isArray(batch.requests) ? batch.requests : [];
  const entries = Array.isArray(batch.entries) ? batch.entries : [];
  const navs = Array.isArray(batch.navigations) ? batch.navigations : [];
  const perf = Array.isArray(batch.perf) ? batch.perf : [];
  // Older states (and tests) may lack the perf fields.
  const prevPerf = prev.perf ?? [];
  return {
    requests: mergeRequests(prev.requests, requests),
    entries: mergeEntries(prev.entries, entries),
    navs: mergeNavs(prev.navs, navs),
    perf: mergePerf(prevPerf, perf),
    netSeq: Math.max(maxSeq(requests, prev.netSeq), Number(batch.netSeq) || 0),
    consoleSeq: Math.max(maxSeq(entries, prev.consoleSeq), Number(batch.consoleSeq) || 0),
    navSeq: Math.max(maxSeq(navs, prev.navSeq), Number(batch.navSeq) || 0),
    perfSeq: Math.max(maxSeq(perf, prev.perfSeq ?? 0), Number(batch.perfSeq) || 0),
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

type PhaseKey = 'queueMs' | 'dnsMs' | 'connectMs' | 'tlsMs' | 'ttfbMs' | 'downloadMs';
const PHASE_ORDER: readonly PhaseKey[] = ['queueMs', 'dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs'];

/** The phases of a request with a duration, for the "Tiempos" tab. `connectMs` includes TLS, as the browser reports it. */
export function timingPhases(r: NetRequest): { key: string; ms: number }[] {
  const t0 = r.timing;
  if (!t0) return [];
  return PHASE_ORDER.filter((k) => typeof t0[k] === 'number' && (t0[k] as number) >= 0).map((k) => ({ key: k, ms: t0[k] as number }));
}

/** The browser withheld this request's phases: cross-origin without `Timing-Allow-Origin`. */
export function timingRestricted(r: Pick<NetRequest, 'timing'>): boolean {
  return !!r.timing?.restricted;
}

/** One segment of a request's stacked timing bar. */
export interface TimingSegment {
  key: PhaseKey;
  ms: number;
  /** % of the bar. */
  pct: number;
  color: string;
}

export const PHASE_COLORS: Record<PhaseKey, string> = {
  queueMs: 'var(--text-ghost)',
  dnsMs: 'var(--tangerine)',
  connectMs: 'var(--amber)',
  tlsMs: 'var(--accent)',
  ttfbMs: 'var(--green)',
  downloadMs: 'var(--horizon)',
};

/**
 * The phases laid end to end, Chrome-style: queue, DNS, connection (TLS
 * taken out, it is its own segment), TLS, waiting for the first byte,
 * download. Empty when the phases are unknown or all zero.
 */
export function timingSegments(timing: NetTiming | undefined): TimingSegment[] {
  if (!timing || timing.restricted) return [];
  const val = (k: PhaseKey) => {
    const v = timing[k];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  };
  const tls = Math.min(val('tlsMs'), val('connectMs'));
  const parts: { key: PhaseKey; ms: number }[] = PHASE_ORDER.map((key) => ({ key, ms: key === 'connectMs' ? val('connectMs') - tls : key === 'tlsMs' ? tls : val(key) }));
  const total = parts.reduce((n, p) => n + p.ms, 0);
  if (total <= 0) return [];
  return parts.filter((p) => p.ms > 0).map((p) => ({ ...p, pct: (p.ms / total) * 100, color: PHASE_COLORS[p.key] }));
}

/** `Cola 4 ms · DNS 2 ms · …`, for a hover title. */
export function timingTitle(r: NetRequest): string | null {
  if (timingRestricted(r)) return t('devtools.timing.restricted_short');
  const parts = timingPhases(r).map((p) => `${t(`devtools.timing.${p.key}`)} ${formatDuration(p.ms)}`);
  return parts.length ? parts.join(' · ') : null;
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
  else if (timingRestricted(r)) facts.push(`- ${t('devtools.report.timing')}: ${t('devtools.timing.restricted')}`);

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


/* ── Readability helpers (drawer UX pass) ────────────────────────────────── */

/** The standard reason phrase, for a status Rust sent without `statusText`. */
const HTTP_REASONS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

/** `t(\`${key}_one\`)` for 1, `t(\`${key}_other\`)` otherwise, with `{n}`. */
export function countLabel(key: string, n: number): string {
  return t(`${key}_${n === 1 ? 'one' : 'other'}`, { n: formatNumber(n) });
}

export function httpReason(status: number): string {
  return HTTP_REASONS[status] ?? '';
}

/**
 * The status pill's text: `500 Internal Server Error`, `404 Not Found`,
 * `(falló)`, `(pendiente)`. The server's own reason phrase wins.
 */
export function statusPillText(r: NetRequest): string {
  if (r.failed || r.status == null) return statusLabel(r);
  const reason = (r.statusText ?? '').trim() || httpReason(r.status);
  return reason ? `${r.status} ${reason}` : String(r.status);
}

export type DurationTone = 'normal' | 'slow' | 'very-slow';

/** Slow from the user's `slowApiMs`; very slow from twice that. */
export function durationTone(ms: number | null | undefined, slowMs: number): DurationTone {
  if (ms == null || !Number.isFinite(ms)) return 'normal';
  if (ms >= slowMs * 2) return 'very-slow';
  if (ms >= slowMs) return 'slow';
  return 'normal';
}

export function durationColor(tone: DurationTone): string {
  return tone === 'very-slow' ? 'var(--red)' : tone === 'slow' ? 'var(--amber)' : 'var(--text-secondary)';
}

export interface NetSummary {
  count: number;
  errors: number;
  slow: number;
  pending: number;
  bytes: number;
  /** First start to last end, ms; 0 with no requests. */
  spanMs: number;
}

/** What the summary bar above the request table says about `requests`. */
export function netSummary(requests: readonly NetRequest[], slowMs: number): NetSummary {
  let errors = 0;
  let slow = 0;
  let pending = 0;
  let bytes = 0;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const r of requests) {
    if (isErrorRequest(r)) errors++;
    else if (isSlowRequest(r, slowMs)) slow++;
    if (r.pending) pending++;
    if (r.sizeBytes != null && Number.isFinite(r.sizeBytes) && r.sizeBytes > 0) bytes += r.sizeBytes;
    start = Math.min(start, r.startTs);
    end = Math.max(end, requestEnd(r));
  }
  return { count: requests.length, errors, slow, pending, bytes, spanMs: requests.length ? Math.max(0, end - start) : 0 };
}

/* ── Navigation separators with nothing under them ───────────────────────── */

export type SectionRun<T> = { kind: 'section'; section: Section<T> } | { kind: 'gap'; navs: NavMark[]; key: string };

/**
 * Sections, with every run of two or more consecutive *empty* ones folded
 * into one `gap` ("3 recargas sin mensajes · última 20:06:27"). A lone empty
 * section stays a section, so the current page keeps its own separator.
 * Sections whose navigation Rust has not listed are never empty (they only
 * exist because of an item).
 */
export function collapseEmptySections<T>(sections: readonly Section<T>[]): SectionRun<T>[] {
  const out: SectionRun<T>[] = [];
  let run: Section<T>[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const navs = run.map((s) => s.nav).filter((n): n is NavMark => !!n);
      out.push({ kind: 'gap', navs, key: `gap:${run[0].navId}-${run[run.length - 1].navId}` });
    } else {
      for (const s of run) out.push({ kind: 'section', section: s });
    }
    run = [];
  };
  for (const s of sections) {
    if (s.items.length === 0 && s.nav) {
      run.push(s);
      continue;
    }
    flush();
    out.push({ kind: 'section', section: s });
  }
  flush();
  return out;
}

/**
 * "3 recargas sin peticiones · última 20:06:27". Reloads when every one of
 * them was a reload, navigations otherwise. `what` names what is missing.
 * A single navigation reads as its own separator ("Página cargada · … · sin
 * peticiones").
 */
export function gapLabel(navs: readonly NavMark[], what: 'network' | 'console'): string {
  const n = navs.length;
  if (n === 1) return emptySectionLabel(navs[0], what);
  const allReloads = n > 0 && navs.every((x) => x.kind === 'reload');
  const last = navs[navs.length - 1];
  const head = t(`devtools.gap.${allReloads ? 'reloads' : 'navs'}_${what}`, { n: String(n) });
  return last ? `${head} · ${t('devtools.gap.last', { time: formatClock(last.ts) })}` : head;
}

/** A separator for one section with nothing under it: its label, then "sin peticiones". */
export function emptySectionLabel(nav: NavMark, what: 'network' | 'console'): string {
  return `${navLabel(nav)} · ${t(`devtools.gap.none_${what}`)}`;
}

/* ── What preceded a console entry ───────────────────────────────────────── */

/** How far back a user action may be to count as what led to an entry (Rust's rule for errors). */
export const ACTION_WINDOW_MS = 5_000;

/**
 * The user action that came right before a console entry: the action of its
 * Error Inbox group when it has one, otherwise the newest request action on
 * the same navigation no more than {@link ACTION_WINDOW_MS} before it.
 */
export function precedingAction(
  e: ConsoleEntry,
  requests: readonly NetRequest[],
  groups: readonly ErrorGroup[] = [],
): ErrorAction | null {
  if (e.errorGroupId) {
    const g = groups.find((x) => x.id === e.errorGroupId);
    if (g?.action) return g.action;
  }
  let best: ErrorAction | null = null;
  for (const r of requests) {
    const a = r.action;
    if (!a || r.navId !== e.navId) continue;
    if (a.ts > e.ts || e.ts - a.ts > ACTION_WINDOW_MS) continue;
    if (!best || a.ts > best.ts) best = a;
  }
  return best;
}

/* ── Problems from the drawer's own capture ──────────────────────────────── */

/** Prefix of the ids of groups built here rather than by Rust's Error Inbox. */
export const LOCAL_ISSUE_PREFIX = 'local:';

const API_KINDS: readonly NetKind[] = ['fetch', 'xhr'];

function pathOnly(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url.split('?')[0];
  }
}

function requestIssueKind(r: NetRequest, slowMs: number): ErrorKind | null {
  const api = API_KINDS.includes(r.kind);
  if (r.failed) return api ? 'network' : 'resource';
  if (r.status != null && r.status >= 400) return api ? 'http' : 'resource';
  if (api && isSlowRequest(r, slowMs)) return 'slow';
  return null;
}

/** The message Rust would have written (`errors.rs` `request_message`), so titles and subtitles read the same. */
function requestIssueMessage(r: NetRequest, kind: ErrorKind): string {
  const base = `${r.method} ${requestPath(r.url)}`;
  if (kind === 'slow') return `${base} took ${Math.round(r.durationMs ?? 0)} ms`;
  if (r.failed) return `${base} failed: ${r.failed}`;
  const reason = (r.statusText ?? '').trim() || httpReason(r.status ?? 0);
  return `${base} → ${r.status ?? 0}${reason ? ` ${reason}` : ''}`;
}

/**
 * The tab's problems as Error Inbox groups, built from the drawer's own
 * capture: for when Rust's inbox is not running (Developer mode off) or has
 * not answered yet. Failed and slow requests grouped by kind, method, host +
 * path and status; console errors by text and source. Newest first.
 *
 * Ids are `local:req:<request id>` / `local:con:<seq>` of the newest
 * occurrence, so a card can point at its row.
 */
export function localIssues(state: Pick<ActivityState, 'requests' | 'entries' | 'navs'>, slowMs: number): ErrorGroup[] {
  const navUrl = new Map(state.navs.map((n) => [n.navId, n.url]));
  const groups = new Map<string, ErrorGroup>();
  for (const r of state.requests) {
    if (r.pending && !r.failed) continue;
    const kind = requestIssueKind(r, slowMs);
    if (!kind) continue;
    const key = `r|${kind}|${r.method.toUpperCase()}|${pathOnly(r.url)}|${r.status ?? ''}`;
    const end = requestEnd(r);
    const old = groups.get(key);
    const group: ErrorGroup = {
      id: `${LOCAL_ISSUE_PREFIX}req:${r.id}`,
      seq: r.seq,
      kind,
      message: requestIssueMessage(r, kind),
      count: (old?.count ?? 0) + 1,
      firstTs: Math.min(old?.firstTs ?? end, r.startTs),
      lastTs: Math.max(old?.lastTs ?? 0, end),
      pageUrl: navUrl.get(r.navId) ?? '',
      request: {
        method: r.method,
        url: r.url,
        status: r.status,
        durationMs: r.durationMs,
        requestHeaders: headerPairs(r.requestHeaders),
        responseHeaders: headerPairs(r.responseHeaders),
        responseBodyPreview: r.responseBodyPreview,
        serverTiming: r.serverTiming,
      },
      action: r.action,
    };
    // Keep the newest occurrence's details, the oldest's first time.
    groups.set(key, !old || old.seq <= r.seq ? group : { ...old, count: group.count, firstTs: group.firstTs, lastTs: group.lastTs });
  }
  for (const e of state.entries) {
    if (e.level !== 'error') continue;
    const key = `c|${e.text}|${e.source?.url ?? ''}|${e.source?.line ?? 0}`;
    const n = Math.max(1, Number(e.count) || 1);
    const old = groups.get(key);
    const group: ErrorGroup = {
      id: `${LOCAL_ISSUE_PREFIX}con:${e.seq}`,
      seq: e.seq,
      kind: 'console',
      message: e.text,
      count: (old?.count ?? 0) + n,
      firstTs: Math.min(old?.firstTs ?? e.ts, e.ts),
      lastTs: Math.max(old?.lastTs ?? 0, e.ts),
      pageUrl: e.pageUrl || navUrl.get(e.navId) || '',
      source: e.source ? { url: e.source.url, line: e.source.line, col: e.source.col } : undefined,
      stack: e.stack,
      action: precedingAction(e, state.requests) ?? undefined,
    };
    groups.set(key, !old || old.seq <= e.seq ? group : { ...old, count: group.count, firstTs: group.firstTs, lastTs: group.lastTs });
  }
  return [...groups.values()].sort((a, b) => b.lastTs - a.lastTs || b.seq - a.seq);
}

export type IssueTarget = { tab: 'network'; id: string } | { tab: 'console'; seq: number };

/**
 * The drawer row an issue card can jump to: the request or console entry it
 * was built from (local groups), or the newest one Rust linked to the group
 * (`errorGroupId`).
 */
export function issueTarget(group: Pick<ErrorGroup, 'id'>, state: Pick<ActivityState, 'requests' | 'entries'>): IssueTarget | null {
  const id = group.id;
  if (id.startsWith(`${LOCAL_ISSUE_PREFIX}req:`)) {
    const rid = id.slice(`${LOCAL_ISSUE_PREFIX}req:`.length);
    return state.requests.some((r) => r.id === rid) ? { tab: 'network', id: rid } : null;
  }
  if (id.startsWith(`${LOCAL_ISSUE_PREFIX}con:`)) {
    const seq = Number(id.slice(`${LOCAL_ISSUE_PREFIX}con:`.length));
    return state.entries.some((e) => e.seq === seq) ? { tab: 'console', seq } : null;
  }
  let req: NetRequest | null = null;
  for (const r of state.requests) if (r.errorGroupId === id && (!req || r.seq > req.seq)) req = r;
  if (req) return { tab: 'network', id: req.id };
  let entry: ConsoleEntry | null = null;
  for (const e of state.entries) if (e.errorGroupId === id && (!entry || e.seq > entry.seq)) entry = e;
  return entry ? { tab: 'console', seq: entry.seq } : null;
}

/**
 * The MCP block for Problems cards: `error_detail` for each of Rust's groups
 * (local ones have no id an agent knows), then `errors` for the whole inbox.
 */
export function issuesMcpHint(groups: readonly Pick<ErrorGroup, 'id'>[], tabId: string): string {
  const lines = [`**${t('devtools.mcp.heading')}**: ${t('devtools.mcp.tab', { tab: tabId })}`];
  for (const g of groups.filter((x) => !x.id.startsWith(LOCAL_ISSUE_PREFIX)).slice(0, 5)) lines.push(call('error_detail', { tabId, id: g.id }));
  lines.push(call('errors', { tabId }));
  return lines.join('\n');
}

/* ── The whole tab, for a model ──────────────────────────────────────────── */

const SUMMARY_ISSUES = 8;
const SUMMARY_FAILED = 10;
const SUMMARY_SLOW = 5;
const SUMMARY_CONSOLE = 10;
const SUMMARY_NAVS = 6;

function oneLine(text: string, max = 200): string {
  const line = (text ?? '').split('\n', 1)[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function requestRef(r: NetRequest): string {
  return `seq ${r.seq} · id ${r.id}`;
}

function requestSummaryLine(r: NetRequest): string {
  const status = r.failed ? `${t('devtools.net.failed')} ${oneLine(r.failed, 120)}` : r.status != null ? statusPillText(r) : t('devtools.net.pending');
  const parts = [`${r.method.toUpperCase()} ${requestPath(r.url)} → ${status}`];
  if (r.durationMs != null) parts.push(formatDuration(r.durationMs));
  if (r.action) parts.push(actionText(r.action));
  parts.push(requestRef(r));
  return `- ${parts.join(' · ')}`;
}

export interface TabSummaryInput {
  state: Pick<ActivityState, 'requests' | 'entries' | 'navs'> & { perf?: readonly PerfRecord[] };
  /** Recent loads of the current page (`devtools_perf_history`), newest first, when known. */
  perfHistory?: readonly PerfSample[];
  /** The Problems tab's cards. */
  issues: readonly ErrorGroup[];
  slowMs: number;
  /** The tab id when an agent can read it (MCP hints are added), `null` otherwise. */
  mcpTabId?: string | null;
}

/**
 * Everything the drawer knows about the tab, compact enough for one chat
 * turn: problems, failing and slow requests (with the `seq` / `id` an agent
 * uses to fetch them), recent console errors and warnings, and the
 * navigations. Never carries headers or bodies (those are one "Ask AI" on
 * the row away).
 */
export function buildTabSummary(input: TabSummaryInput): string {
  const { state, issues, slowMs } = input;
  const out: string[] = [t('devtools.summary.question')];

  const lastNav = state.navs[state.navs.length - 1];
  const page = lastNav?.url ?? state.entries[state.entries.length - 1]?.pageUrl ?? '';
  const facts: string[] = [];
  if (page) facts.push(`- ${t('devtools.report.page')}: ${page}`);
  const net = netSummary(state.requests, slowMs);
  const consoleErrors = consoleErrorCount(state.entries);
  let consoleWarns = 0;
  for (const e of state.entries) if (e.level === 'warn') consoleWarns += Math.max(1, Number(e.count) || 1);
  const totals = [
    countLabel('devtools.net.sum.requests', net.count),
    countLabel('devtools.net.sum.errors', net.errors),
    countLabel('devtools.net.sum.slow', net.slow),
    countLabel('devtools.summary.console_errors', consoleErrors),
    countLabel('devtools.summary.warnings', consoleWarns),
    countLabel('devtools.summary.navs', state.navs.length),
  ];
  facts.push(`- ${totals.join(' · ')}`);
  facts.push(`- ${t('devtools.summary.slow_threshold', { ms: formatDuration(slowMs) })}`);
  out.push(facts.join('\n'));

  if (issues.length) {
    const lines = issues.slice(0, SUMMARY_ISSUES).map((g) => {
      const parts = [`[${t(`errors.kind.${g.kind}`)}] ${errorTitle(g)}`];
      if (g.count > 1) parts.push(`×${g.count}`);
      if (g.action) parts.push(actionText(g.action));
      const src = g.source?.resolved ? `${g.source.resolved.file}:${g.source.resolved.line}` : g.source ? sourceLabel(g.source) : null;
      if (src) parts.push(src);
      if (!g.id.startsWith(LOCAL_ISSUE_PREFIX)) parts.push(`id ${g.id}`);
      return `- ${parts.join(' · ')}`;
    });
    if (issues.length > SUMMARY_ISSUES) lines.push(`- … ${t('devtools.summary.more', { n: String(issues.length - SUMMARY_ISSUES) })}`);
    out.push(`**${t('devtools.summary.issues', { n: String(issues.length) })}**\n${lines.join('\n')}`);
  } else {
    out.push(`**${t('devtools.summary.no_issues')}**`);
  }

  const failed = state.requests.filter(isErrorRequest);
  if (failed.length) {
    const shown = failed.slice(-SUMMARY_FAILED);
    const lines = shown.map(requestSummaryLine);
    if (failed.length > shown.length) lines.unshift(`- … ${t('devtools.summary.more_earlier', { n: String(failed.length - shown.length) })}`);
    out.push(`**${t('devtools.summary.failed', { n: String(failed.length) })}**\n${lines.join('\n')}`);
  }

  const slow = state.requests.filter((r) => !isErrorRequest(r) && isSlowRequest(r, slowMs)).sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0));
  if (slow.length) {
    const lines = slow.slice(0, SUMMARY_SLOW).map(requestSummaryLine);
    if (slow.length > SUMMARY_SLOW) lines.push(`- … ${t('devtools.summary.more', { n: String(slow.length - SUMMARY_SLOW) })}`);
    out.push(`**${t('devtools.summary.slow', { n: String(slow.length) })}**\n${lines.join('\n')}`);
  }

  const noisy = groupConsole(state.entries.filter((e) => e.level === 'error' || e.level === 'warn'));
  if (noisy.length) {
    const shown = noisy.slice(-SUMMARY_CONSOLE);
    const lines = shown.map(({ entry: e, count }) => {
      const parts = [`${e.level}: ${oneLine(e.text)}`];
      const src = sourceLabel(e.source);
      if (src) parts.push(src);
      if (count > 1) parts.push(`×${count}`);
      parts.push(`seq ${e.seq}`);
      return `- ${parts.join(' · ')}`;
    });
    if (noisy.length > shown.length) lines.unshift(`- … ${t('devtools.summary.more_earlier', { n: String(noisy.length - shown.length) })}`);
    out.push(`**${t('devtools.summary.console')}**\n${lines.join('\n')}`);
  }

  const perf = latestRecord(state.perf ?? []);
  if (perf) out.push(`**${t('devtools.summary.perf')}**\n${perfSummaryLines(perf, input.perfHistory ?? []).join('\n')}`);

  if (state.navs.length) {
    const shown = state.navs.slice(-SUMMARY_NAVS);
    const lines = shown.map((n) => `- ${formatClock(n.ts)} ${t(`devtools.nav.${n.kind}`)} ${requestPath(n.url)}`);
    if (state.navs.length > shown.length) lines.unshift(`- … ${t('devtools.summary.more_earlier', { n: String(state.navs.length - shown.length) })}`);
    out.push(`**${t('devtools.summary.navs')}**\n${lines.join('\n')}`);
  }

  const tabId = input.mcpTabId;
  if (tabId) {
    const lines = [`**${t('devtools.mcp.heading')}**: ${t('devtools.mcp.tab', { tab: tabId })}`];
    lines.push(call('errors', { tabId }));
    const firstInbox = issues.find((g) => !g.id.startsWith(LOCAL_ISSUE_PREFIX));
    if (firstInbox) lines.push(call('error_detail', { tabId, id: firstInbox.id }));
    if (failed.length) lines.push(call('network_requests', { tabId, status: 'error' }));
    if (slow.length) lines.push(call('network_requests', { tabId, kind: 'api', minDurationMs: slowMs }));
    if (noisy.length) lines.push(call('console_messages', { tabId, level: ['error', 'warn'] }));
    if (perf) lines.push(perfMcpCall(tabId));
    lines.push(t('devtools.summary.mcp_seq'));
    out.push(lines.join('\n'));
  }
  return out.join('\n\n');
}
