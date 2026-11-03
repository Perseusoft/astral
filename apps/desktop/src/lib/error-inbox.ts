/**
 * Error Inbox — the pure half: how a group is titled, filtered, and turned
 * into text for a model.
 *
 * Kept free of the DOM and of Solid so every rule here is a plain unit test
 * (`error-inbox.test.ts`). The store is `store/devtools-errors.ts`, the UI is
 * `components/dev/ErrorInbox.tsx`.
 *
 * ## Secrets
 *
 * Rust redacts cookie and authorization values before a group leaves it. The
 * report builders below drop those headers **again**, by name, whatever their
 * value: the report is meant to be pasted into a model, and a second check at
 * the last step costs nothing.
 */

import { t } from '../i18n';
import type { ErrorAction, ErrorGroup, ErrorKind, ErrorRequest, ErrorResolvedSource } from './commands';
import { formatDateTime, formatNumber } from './format-locale';

/* ── Filters ─────────────────────────────────────────────────────────────── */

export type ErrorFilter = 'all' | 'console' | 'api' | 'network' | 'slow';

export const ERROR_FILTERS: readonly ErrorFilter[] = ['all', 'console', 'api', 'network', 'slow'];

/** Which chip a kind falls under. JS-side errors are "console"; failed resources are "network". */
export function errorCategory(kind: ErrorKind): Exclude<ErrorFilter, 'all'> {
  switch (kind) {
    case 'console':
    case 'exception':
    case 'rejection':
      return 'console';
    case 'http':
      return 'api';
    case 'network':
    case 'resource':
      return 'network';
    case 'slow':
      return 'slow';
  }
}

export function matchesFilter(group: ErrorGroup, filter: ErrorFilter): boolean {
  return filter === 'all' || errorCategory(group.kind) === filter;
}

/** Groups per chip. */
export function filterCounts(groups: readonly ErrorGroup[]): Record<ErrorFilter, number> {
  const counts: Record<ErrorFilter, number> = { all: groups.length, console: 0, api: 0, network: 0, slow: 0 };
  for (const g of groups) counts[errorCategory(g.kind)]++;
  return counts;
}

/** Newest change first. */
export function sortGroups(groups: readonly ErrorGroup[]): ErrorGroup[] {
  return [...groups].sort((a, b) => b.lastTs - a.lastTs || b.seq - a.seq);
}

/* ── Titles ──────────────────────────────────────────────────────────────── */

/** `/api/checkout?x=1` from a full URL; the input itself when it does not parse. */
export function requestPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return url;
  }
}

/** `812 ms`, `2.4 s`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${formatNumber(ms / 1000, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`;
}

function firstLine(text: string): string {
  const line = (text ?? '').split('\n', 1)[0].trim();
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}

/**
 * The row's headline: the request for API kinds (`POST /api/checkout → 500`,
 * `GET /api/search · 2.5 s`), the message otherwise.
 */
export function errorTitle(group: ErrorGroup): string {
  const r = group.request;
  if (r && (group.kind === 'http' || group.kind === 'slow' || group.kind === 'network')) {
    const base = `${r.method.toUpperCase()} ${requestPath(r.url)}`;
    if (group.kind === 'http' && r.status != null) return `${base} → ${r.status}`;
    if (group.kind === 'slow' && r.durationMs != null) return `${base} · ${formatDuration(r.durationMs)}`;
    return base;
  }
  return firstLine(group.message) || t(`errors.kind.${group.kind}`);
}

/** The message under a request headline, when it says something the headline does not. */
export function errorSubtitle(group: ErrorGroup): string | null {
  if (!group.request || !['http', 'slow', 'network'].includes(group.kind)) return null;
  const msg = firstLine(group.message);
  return msg && msg !== errorTitle(group) ? msg : null;
}

/** "after a click on «Pay»". */
export function actionLine(action: ErrorAction): string {
  return t(`errors.action.${action.kind}`, { label: action.label });
}

/** "just now", "3m ago"… */
export function relativeTime(ts: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 10) return t('time.just_now');
  if (s < 60) return t('errors.time.seconds', { n: String(s) });
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.ago_m', { n: String(m) });
  const h = Math.floor(m / 60);
  if (h < 24) return t('time.ago_h', { n: String(h) });
  return t('time.ago_d', { n: String(Math.floor(h / 24)) });
}

/** Red for 5xx and JS errors, amber for 4xx and slow, blue for the network. */
export function kindColor(group: ErrorGroup): string {
  switch (group.kind) {
    case 'http':
      return (group.request?.status ?? 500) >= 500 ? 'var(--red)' : 'var(--amber)';
    case 'slow':
      return 'var(--amber)';
    case 'network':
    case 'resource':
      return 'var(--horizon)';
    case 'rejection':
      return 'var(--accent-text)';
    default:
      return 'var(--red)';
  }
}

/* ── Details ─────────────────────────────────────────────────────────────── */

const SENSITIVE_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie']);

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.has(name.trim().toLowerCase());
}

/** The headers with every cookie / authorization one removed. */
export function safeHeaders(headers: readonly [string, string][] | undefined): [string, string][] {
  return (headers ?? []).filter(([name]) => !isSensitiveHeader(name));
}

/** The body indented when it is JSON, as is otherwise. */
export function prettyBody(preview: string): { text: string; json: boolean } {
  const raw = preview ?? '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true };
    } catch {
      /* A truncated preview is not valid JSON: show it as it came. */
    }
  }
  return { text: raw, json: false };
}

/**
 * The line number of `snippet[0]`. The contract carries the lines without
 * their start, so they are taken as centred on `line` (clamped at line 1).
 */
export function snippetStartLine(resolved: ErrorResolvedSource): number {
  const n = resolved.snippet?.length ?? 0;
  return Math.max(1, resolved.line - Math.floor(n / 2));
}

/** `file:line:col` — the source-mapped position when there is one. */
export function sourceLocation(group: ErrorGroup): string | null {
  const s = group.source;
  if (!s) return null;
  if (s.resolved) return `${s.resolved.file}:${s.resolved.line}:${s.resolved.col}`;
  return `${s.url}:${s.line}:${s.col}`;
}

/** Server-Timing entries with a duration, and the longest, for bar widths. */
export function timingBars(request: ErrorRequest): { name: string; dur: number; desc?: string; pct: number }[] {
  const entries = (request.serverTiming ?? []).filter((e) => typeof e.dur === 'number' && e.dur >= 0) as {
    name: string;
    dur: number;
    desc?: string;
  }[];
  const max = Math.max(request.durationMs ?? 0, ...entries.map((e) => e.dur), 1);
  return entries.map((e) => ({ ...e, pct: Math.max(2, Math.min(100, (e.dur / max) * 100)) }));
}

/* ── Text for a model ────────────────────────────────────────────────────── */

const BODY_LIMIT = 2_000;
const STACK_LINES = 40;

function fence(text: string, lang = ''): string {
  // A body containing ``` would close the fence early.
  const ticks = text.includes('```') ? '````' : '```';
  return `${ticks}${lang}\n${text.replace(/\s+$/, '')}\n${ticks}`;
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n… (${t('errors.report.truncated')})` : text;
}

function headerLines(headers: [string, string][]): string {
  return headers.map(([k, v]) => `  - ${k}: ${v}`).join('\n');
}

/**
 * One group as compact Markdown: what happened, what the user did, the
 * request and response, and where in the code. Never carries cookie or
 * authorization headers.
 */
export function buildErrorReport(group: ErrorGroup): string {
  const out: string[] = [];
  const kind = t(`errors.kind.${group.kind}`);
  out.push(`### ${kind}: ${errorTitle(group)}`);
  const msg = (group.message ?? '').trim();
  if (msg && msg !== errorTitle(group)) out.push(fence(clip(msg, BODY_LIMIT)));

  const facts: string[] = [];
  facts.push(`- ${t('errors.report.page')}: ${group.pageUrl}`);
  facts.push(
    `- ${t('errors.report.occurrences')}: ${group.count} (${t('errors.report.first')} ${formatDateTime(group.firstTs)}, ${t('errors.report.last')} ${formatDateTime(group.lastTs)})`,
  );
  if (group.action) {
    const role = group.action.role ? ` (${group.action.role})` : '';
    facts.push(`- ${t('errors.report.action')}: ${actionLine(group.action)}${role}`);
  }
  out.push(facts.join('\n'));

  const r = group.request;
  if (r) {
    const lines: string[] = [`**${t('errors.report.request')}**`];
    const status = r.status != null ? ` → ${r.status}` : '';
    const dur = r.durationMs != null ? ` · ${formatDuration(r.durationMs)}` : '';
    lines.push(`- ${r.method.toUpperCase()} ${r.url}${status}${dur}`);
    const timing = (r.serverTiming ?? [])
      .map((e) => `${e.name}${e.dur != null ? ` ${formatDuration(e.dur)}` : ''}${e.desc ? ` (${e.desc})` : ''}`)
      .join(', ');
    if (timing) lines.push(`- Server-Timing: ${timing}`);
    const req = safeHeaders(r.requestHeaders);
    if (req.length) lines.push(`- ${t('errors.report.request_headers')}:\n${headerLines(req)}`);
    const res = safeHeaders(r.responseHeaders);
    if (res.length) lines.push(`- ${t('errors.report.response_headers')}:\n${headerLines(res)}`);
    out.push(lines.join('\n'));
    if (r.responseBodyPreview) {
      const body = prettyBody(r.responseBodyPreview);
      out.push(`**${t('errors.report.response_body')}**\n${fence(clip(body.text, BODY_LIMIT), body.json ? 'json' : '')}`);
    }
  }

  const s = group.source;
  if (s) {
    if (s.resolved) {
      const res = s.resolved;
      const head = `**${t('errors.report.source')}**: ${res.file}:${res.line}:${res.col}`;
      if (res.snippet?.length) {
        const start = snippetStartLine(res);
        const width = String(start + res.snippet.length - 1).length;
        const body = res.snippet
          .map((l, i) => `${start + i === res.line ? '>' : ' '}${String(start + i).padStart(width)} | ${l}`)
          .join('\n');
        out.push(`${head}\n${fence(body)}`);
      } else {
        out.push(head);
      }
      out.push(`${t('errors.report.bundle')}: ${s.url}:${s.line}:${s.col}`);
    } else {
      out.push(`**${t('errors.report.source')}**: ${s.url}:${s.line}:${s.col}`);
    }
  }

  if (group.stack?.trim()) {
    const lines = group.stack.trim().split('\n');
    const kept = lines.slice(0, STACK_LINES).join('\n');
    const more = lines.length > STACK_LINES ? `\n… (${t('errors.report.more_lines', { n: String(lines.length - STACK_LINES) })})` : '';
    out.push(`**Stack**\n${fence(kept + more)}`);
  }

  return out.join('\n\n');
}

/** Several groups, one after the other. */
export function buildReportForAll(groups: readonly ErrorGroup[]): string {
  if (groups.length === 1) return buildErrorReport(groups[0]);
  const head = t('errors.report.heading_many', { n: String(groups.length) });
  return [`## ${head}`, ...groups.map(buildErrorReport)].join('\n\n---\n\n');
}

/** What "Ask AI" sends: the question, then the report. */
export function buildAskPrompt(groups: readonly ErrorGroup[]): string {
  const what = groups.length === 1 ? errorTitle(groups[0]) : t('errors.ask.many', { n: String(groups.length) });
  return `${t('errors.ask.prompt', { what })}\n\n${buildReportForAll(groups)}`;
}
