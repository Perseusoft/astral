/**
 * DevTools drawer, "Performance" tab (GitHub #33) — the pure half: merging
 * the performance records Rust sends, rating and formatting vitals, the load
 * timeline, comparing a page's loads, plain-language hints and the text for
 * a model.
 *
 * Free of the DOM and of Solid (`devtools-perf.test.ts`). The contract is the
 * "Page performance" section of `src-tauri/src/devmcp/mod.rs`; the types are
 * in `lib/commands.ts`.
 *
 * Two rules from that contract shape everything here:
 *
 *  • A record is one *document*, re-sent with a new `seq` on every change, and
 *    its `navId` can change once (a record that beat its navigation mark).
 *    Rows are keyed by `id`; the newest `seq` wins.
 *  • What the engine cannot measure is `'unsupported'` and what it has not
 *    seen yet is `'pending'`. Neither is ever shown or reported as 0.
 */

import { t } from '../i18n';
import type { NavTiming, PerfRating, PerfRecord, PerfSample, Vital, VitalKey } from './commands';
import { formatBytes, formatClock } from './devtools-format';
import { formatDuration, requestPath } from './error-inbox';
import { formatNumber } from './format-locale';

/** Rust keeps at most 50 per tab; so does the drawer. */
export const MAX_PERF_RECORDS = 50;

/** Display order of the vitals. */
export const VITAL_KEYS: readonly VitalKey[] = ['ttfb', 'fcp', 'lcp', 'inp', 'cls'];

/** web-vitals thresholds: good ≤ `good`, poor > `poor` (the same as `perf.rs`). */
export const VITAL_THRESHOLDS: Record<VitalKey, { good: number; poor: number }> = {
  ttfb: { good: 800, poor: 1800 },
  fcp: { good: 1800, poor: 3000 },
  lcp: { good: 2500, poor: 4000 },
  cls: { good: 0.1, poor: 0.25 },
  inp: { good: 200, poor: 500 },
};

/* ── Merging ─────────────────────────────────────────────────────────────── */

export function isPerfRecord(v: unknown): v is PerfRecord {
  const r = v as PerfRecord | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.id === 'string' &&
    typeof r.seq === 'number' &&
    typeof r.ts === 'number' &&
    typeof r.url === 'string' &&
    !!r.vitals &&
    typeof r.vitals === 'object'
  );
}

/** Oldest navigation first. */
function byStart(a: PerfRecord, b: PerfRecord): number {
  return a.ts - b.ts || a.seq - b.seq;
}

/**
 * Records merged by `id`: the copy with the highest `seq` wins (a re-delivery
 * with the same `seq` replaces). Ordered by navigation start; over `cap`, the
 * oldest documents go.
 */
export function mergePerf(prev: readonly PerfRecord[], incoming: readonly unknown[], cap = MAX_PERF_RECORDS): PerfRecord[] {
  if (incoming.length === 0) return prev as PerfRecord[];
  const byId = new Map(prev.map((r) => [r.id, r]));
  let changed = false;
  for (const r of incoming) {
    if (!isPerfRecord(r)) continue;
    const old = byId.get(r.id);
    if (!old || old.seq <= r.seq) {
      byId.set(r.id, r);
      changed = true;
    }
  }
  if (!changed) return prev as PerfRecord[];
  const list = [...byId.values()].sort(byStart);
  return list.length > cap ? list.slice(list.length - cap) : list;
}

/** The tab's current document: the newest navigation. */
export function latestRecord(records: readonly PerfRecord[]): PerfRecord | null {
  return records.length ? records[records.length - 1] : null;
}

/** Origin + path: what Rust groups a page's loads by (`devtools_perf_history`). */
export function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

/* ── Vitals ──────────────────────────────────────────────────────────────── */

export function rateValue(key: VitalKey, value: number): PerfRating {
  const th = VITAL_THRESHOLDS[key];
  if (value <= th.good) return 'good';
  if (value > th.poor) return 'poor';
  return 'needs-improvement';
}

/** The vital's rating: Rust's, or the thresholds' for a measured value without one. */
export function vitalRating(key: VitalKey, v: Vital | undefined): PerfRating | null {
  if (!v || v.status !== 'measured' || typeof v.value !== 'number' || !Number.isFinite(v.value)) return null;
  return v.rating ?? rateValue(key, v.value);
}

export function ratingColor(r: PerfRating | null): string {
  if (r === 'good') return 'var(--green)';
  if (r === 'needs-improvement') return 'var(--amber)';
  if (r === 'poor') return 'var(--red)';
  return 'var(--text-muted)';
}

/** `1,2 s`, `180 ms`; CLS (unitless) as `0,05`. */
export function formatVitalValue(key: VitalKey, value: number): string {
  if (key === 'cls') return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return formatDuration(value);
}

/** The engine's name for "not supported by …": WebKit (macOS, Linux) or a neutral "this engine". */
export function engineName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return 'WebKit';
  return t('devtools.perf.this_engine');
}

/** What a tile or a summary line says instead of a number. */
export function vitalText(key: VitalKey, v: Vital | undefined): string {
  if (!v || v.status === 'unsupported') return t('devtools.perf.unsupported', { engine: engineName() });
  if (v.status === 'pending' || typeof v.value !== 'number') return t(key === 'inp' ? 'devtools.perf.pending_inp' : 'devtools.perf.pending');
  return formatVitalValue(key, v.value);
}

export function ratingLabel(r: PerfRating): string {
  return t(`devtools.perf.rating.${r}`);
}

/** The value of a measured vital, `null` otherwise. */
export function vitalValue(v: Vital | undefined): number | null {
  return v && v.status === 'measured' && typeof v.value === 'number' && Number.isFinite(v.value) ? v.value : null;
}

/** Poor vitals of a record (the tab badge). */
export function poorVitalCount(r: PerfRecord | null): number {
  if (!r) return 0;
  return VITAL_KEYS.filter((k) => vitalRating(k, r.vitals[k]) === 'poor').length;
}

/* ── The LCP element ─────────────────────────────────────────────────────── */

function fileName(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.host);
  } catch {
    return url.split(/[?#]/)[0].split('/').filter(Boolean).pop() || url;
  }
}

const IMAGE_TAGS = new Set(['img', 'image', 'svg', 'picture']);

/**
 * `"img https://cdn/x/hero.png"` → "la imagen hero.png"; `"h1"` → "el
 * elemento <h1>"; `"div https://…/bg.jpg"` (a background) → "el elemento
 * <div> (bg.jpg)". `null` without an element.
 */
export function describeLcpElement(el: string | null | undefined): string | null {
  const s = (el ?? '').trim();
  if (!s) return null;
  const space = s.indexOf(' ');
  const tag = (space < 0 ? s : s.slice(0, space)).toLowerCase();
  const rest = space < 0 ? '' : s.slice(space + 1).trim();
  const url = /^(https?:|data:|blob:|\/)/.test(rest) ? rest : '';
  if (url && IMAGE_TAGS.has(tag)) return t('devtools.perf.lcp_el.image', { name: url.startsWith('data:') ? 'data:' : fileName(url) });
  if (url && tag === 'video') return t('devtools.perf.lcp_el.video', { name: fileName(url) });
  if (url) return t('devtools.perf.lcp_el.tag_with', { tag, name: fileName(url) });
  return t('devtools.perf.lcp_el.tag', { tag: rest && !url ? `${tag} ${rest}`.slice(0, 60) : tag });
}

/* ── The load timeline ───────────────────────────────────────────────────── */

export type TimelinePhaseKey = 'redirect' | 'dns' | 'connect' | 'tls' | 'wait' | 'download';
export type TimelineMarkKey = 'fp' | 'fcp' | 'domInteractive' | 'domContentLoaded' | 'lcp' | 'load';

export interface Timeline {
  /** ms from navigation start the axis spans. */
  span: number;
  /** Network phases, in order; only those with a duration. */
  phases: { key: TimelinePhaseKey; start: number; ms: number }[];
  /** Moments, ordered by time; only those that happened. */
  marks: { key: TimelineMarkKey; at: number }[];
}

const num = (v: number | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/**
 * The navigation as a waterfall. Navigation Timing gives durations (redirect,
 * DNS, connect with TLS inside, wait, download) and offsets (first byte,
 * DOM interactive, DCL, load); the phases are laid out backwards from the
 * first byte, so the bars line up with the markers even when the engine left
 * a gap (cache lookup, queueing) it does not name.
 */
export function navTimeline(r: PerfRecord): Timeline {
  const n: NavTiming | undefined = r.navigation;
  const phases: Timeline['phases'] = [];
  const marks: Timeline['marks'] = [];
  if (n) {
    const redirect = num(n.redirectMs) ?? 0;
    const dns = num(n.dnsMs) ?? 0;
    const connect = num(n.connectMs) ?? 0;
    const tls = Math.min(num(n.tlsMs) ?? 0, connect);
    const wait = num(n.waitMs) ?? 0;
    const download = num(n.downloadMs) ?? 0;
    const firstByte = num(n.ttfbMs) ?? redirect + dns + connect + wait;
    const requestStart = Math.max(0, firstByte - wait);
    const connectStart = Math.max(0, requestStart - connect);
    const dnsStart = Math.max(0, connectStart - dns);
    const push = (key: TimelinePhaseKey, start: number, ms: number) => {
      if (ms > 0) phases.push({ key, start, ms });
    };
    push('redirect', 0, redirect);
    push('dns', dnsStart, dns);
    push('connect', connectStart, connect - tls);
    push('tls', connectStart + (connect - tls), tls);
    push('wait', requestStart, wait);
    push('download', firstByte, download);
    const at = (key: TimelineMarkKey, v: number | undefined) => {
      const x = num(v);
      if (x != null) marks.push({ key, at: x });
    };
    at('domInteractive', n.domInteractiveMs);
    at('domContentLoaded', n.domContentLoadedMs);
    at('load', n.loadMs);
  }
  const fp = num(r.fpMs);
  if (fp != null) marks.push({ key: 'fp', at: fp });
  const fcp = vitalValue(r.vitals.fcp);
  if (fcp != null) marks.push({ key: 'fcp', at: fcp });
  const lcp = vitalValue(r.vitals.lcp);
  if (lcp != null) marks.push({ key: 'lcp', at: lcp });
  marks.sort((a, b) => a.at - b.at);
  let span = 1;
  for (const p of phases) span = Math.max(span, p.start + p.ms);
  for (const m of marks) span = Math.max(span, m.at);
  return { span, phases, marks };
}

/* ── Weight ──────────────────────────────────────────────────────────────── */

const KNOWN_TYPES = new Set(['script', 'link', 'css', 'img', 'image', 'fetch', 'xmlhttprequest', 'font', 'other', 'iframe', 'video', 'audio', 'beacon', 'navigation']);

/** `img` → "Imágenes"; an `initiatorType` we have no name for stays as is. */
export function resourceTypeLabel(initiatorType: string): string {
  const k = initiatorType.toLowerCase();
  return KNOWN_TYPES.has(k) ? t(`devtools.perf.type.${k}`) : initiatorType;
}

/** The record's resource types, heaviest first (by transfer, then decoded size, then count). */
export function resourcesByWeight(r: PerfRecord): PerfRecord['resources']['byType'] {
  const list = Array.isArray(r.resources?.byType) ? [...r.resources.byType] : [];
  return list.sort((a, b) => b.transferBytes - a.transferBytes || b.decodedBytes - a.decodedBytes || b.count - a.count);
}

/** Document + sub-resources, bytes over the wire. */
export function totalTransfer(r: PerfRecord): number {
  return (r.navigation?.transferBytes ?? 0) + (r.resources?.transferBytes ?? 0);
}

/* ── Comparing loads ─────────────────────────────────────────────────────── */

export type HistoryMetric = 'lcp' | 'fcp' | 'load';
export const HISTORY_METRICS: readonly HistoryMetric[] = ['lcp', 'fcp', 'load'];

export function sampleValue(s: PerfSample, m: HistoryMetric): number | null {
  if (m === 'load') return num(s.loadMs);
  return vitalValue(s.vitals?.[m]);
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export type Trend = 'faster' | 'slower' | 'same';

/** Within 10% (or 50 ms) of the reference reads as the same. */
export function trendOf(value: number, reference: number): Trend {
  const diff = value - reference;
  if (Math.abs(diff) < Math.max(50, reference * 0.1)) return 'same';
  return diff < 0 ? 'faster' : 'slower';
}

export function trendColor(tr: Trend): string {
  return tr === 'faster' ? 'var(--green)' : tr === 'slower' ? 'var(--red)' : 'var(--text-muted)';
}

/** `↓ 18%` (faster), `↑ 40%` (slower), `=`. */
export function trendText(value: number, reference: number): string {
  const tr = trendOf(value, reference);
  if (tr === 'same') return '=';
  const pct = reference > 0 ? Math.round((Math.abs(value - reference) / reference) * 100) : null;
  return `${tr === 'faster' ? '↓' : '↑'}${pct != null ? ` ${pct}%` : ''}`;
}

/** Is this sample the load of that record? */
export function sampleIsRecord(s: PerfSample, r: PerfRecord, tabId: string): boolean {
  return s.tabId === tabId && s.navId === r.navId;
}

export interface LoadComparison {
  metric: HistoryMetric;
  value: number;
  /** Median of the loads before it (up to 5). */
  median: number;
  /** How many earlier loads the median is over. */
  over: number;
  trend: Trend;
}

/**
 * The load at `index` of `samples` (newest first) against the median of the
 * up to 5 loads before it, for each metric both have. Empty when there is
 * nothing earlier to compare with.
 */
export function compareLoad(samples: readonly PerfSample[], index: number): LoadComparison[] {
  const cur = samples[index];
  if (!cur) return [];
  const earlier = samples.slice(index + 1, index + 6);
  const out: LoadComparison[] = [];
  for (const metric of HISTORY_METRICS) {
    const value = sampleValue(cur, metric);
    if (value == null) continue;
    const prev = earlier.map((s) => sampleValue(s, metric)).filter((x): x is number => x != null);
    const m = median(prev);
    if (m == null) continue;
    out.push({ metric, value, median: m, over: prev.length, trend: trendOf(value, m) });
  }
  return out;
}

/* ── Hints ───────────────────────────────────────────────────────────────── */

export type HintTone = 'poor' | 'warn' | 'info' | 'good';

export interface PerfHint {
  key: string;
  tone: HintTone;
  text: string;
}

/** Heavier than this, the page's weight gets a hint. */
export const HEAVY_PAGE_BYTES = 2_000_000;
/** More sub-resources than this, too. */
export const MANY_RESOURCES = 100;

const toneOf = (r: PerfRating | null): HintTone | null => (r === 'poor' ? 'poor' : r === 'needs-improvement' ? 'warn' : null);

/**
 * Short, plain-language observations about one document, worst first:
 * "LCP lento: la imagen hero.png tarda 3,2 s en aparecer." Only from what
 * was measured — a pending or unsupported metric never produces a hint.
 */
export function perfHints(r: PerfRecord): PerfHint[] {
  const hints: PerfHint[] = [];
  const v = r.vitals;
  const val = (k: VitalKey) => formatVitalValue(k, vitalValue(v[k]) ?? 0);

  const lcpTone = toneOf(vitalRating('lcp', v.lcp));
  if (lcpTone) {
    const what = describeLcpElement(r.lcpElement) ?? t('devtools.perf.lcp_el.unknown');
    hints.push({ key: 'lcp', tone: lcpTone, text: t('devtools.perf.hint.lcp', { what, value: val('lcp') }) });
  }
  const ttfbTone = toneOf(vitalRating('ttfb', v.ttfb));
  if (ttfbTone) hints.push({ key: 'ttfb', tone: ttfbTone, text: t('devtools.perf.hint.ttfb', { value: val('ttfb') }) });
  const fcpTone = toneOf(vitalRating('fcp', v.fcp));
  const ttfb = vitalValue(v.ttfb);
  const fcp = vitalValue(v.fcp);
  // A slow FCP that is mostly the server's wait is the TTFB hint's story.
  if (fcpTone && fcp != null && (ttfb == null || fcp - ttfb > 1000)) {
    hints.push({ key: 'fcp', tone: fcpTone, text: t('devtools.perf.hint.fcp', { value: val('fcp') }) });
  }
  const inpTone = toneOf(vitalRating('inp', v.inp));
  if (inpTone) hints.push({ key: 'inp', tone: inpTone, text: t('devtools.perf.hint.inp', { value: val('inp') }) });
  const clsTone = toneOf(vitalRating('cls', v.cls));
  if (clsTone) hints.push({ key: 'cls', tone: clsTone, text: t('devtools.perf.hint.cls', { value: val('cls') }) });

  const lt = r.support?.longTasks ? r.longTasks : undefined;
  if (lt && lt.blockingMs >= 300) {
    hints.push({ key: 'long_tasks', tone: lt.blockingMs >= 600 ? 'poor' : 'warn', text: t('devtools.perf.hint.long_tasks', { value: formatDuration(lt.blockingMs), n: String(lt.count) }) });
  }

  const redirect = num(r.navigation?.redirectMs);
  if (redirect != null && redirect >= 100) hints.push({ key: 'redirect', tone: 'warn', text: t('devtools.perf.hint.redirect', { value: formatDuration(redirect) }) });

  const total = totalTransfer(r);
  if (total >= HEAVY_PAGE_BYTES) {
    const top = resourcesByWeight(r)[0];
    hints.push({
      key: 'heavy',
      tone: 'warn',
      text: top
        ? t('devtools.perf.hint.heavy_top', { bytes: formatBytes(total), type: resourceTypeLabel(top.initiatorType), type_bytes: formatBytes(top.transferBytes) })
        : t('devtools.perf.hint.heavy', { bytes: formatBytes(total) }),
    });
  }
  const count = r.resources?.count ?? 0;
  if (count > MANY_RESOURCES) hints.push({ key: 'many', tone: 'warn', text: t('devtools.perf.hint.many', { n: formatNumber(count) }) });

  const restricted = r.resources?.restricted ?? 0;
  if (restricted > 0) hints.push({ key: 'restricted', tone: 'info', text: t('devtools.perf.hint.restricted', { n: formatNumber(restricted) }) });

  const order: Record<HintTone, number> = { poor: 0, warn: 1, info: 2, good: 3 };
  hints.sort((a, b) => order[a.tone] - order[b.tone]);
  const measured = VITAL_KEYS.some((k) => vitalValue(v[k]) != null);
  if (r.phase !== 'loading' && measured && !hints.some((h) => h.tone === 'poor' || h.tone === 'warn')) {
    hints.unshift({ key: 'good', tone: 'good', text: t('devtools.perf.hint.good') });
  }
  return hints;
}

/* ── Labels ──────────────────────────────────────────────────────────────── */

/** `10:42:03 · /orders/42`. */
export function recordLabel(r: Pick<PerfRecord, 'ts' | 'url'>): string {
  return `${formatClock(r.ts)} · ${requestPath(r.url)}`;
}

export function phaseLabel(phase: PerfRecord['phase']): string {
  return t(`devtools.perf.phase.${phase}`);
}

/* ── Text for a model ────────────────────────────────────────────────────── */

/** `LCP 3,2 s (malo)`, `INP pendiente`, `CLS no soportado por WebKit`. */
export function vitalSummary(key: VitalKey, v: Vital | undefined): string {
  const r = vitalRating(key, v);
  const label = t(`devtools.perf.vital.${key}`);
  if (r == null) return `${label} ${vitalText(key, v)}`;
  return `${label} ${vitalText(key, v)} (${ratingLabel(r)})`;
}

const SUMMARY_HINTS = 4;
const SUMMARY_HISTORY = 6;

/**
 * The performance of a tab's current document, compact enough for the tab
 * summary: page and phase, the vitals (with the LCP element), the load
 * milestones and weight, the hints, and — when given — the LCP of the page's
 * last loads. Lines only, no heading.
 */
export function perfSummaryLines(r: PerfRecord, history: readonly PerfSample[] = []): string[] {
  const lines: string[] = [];
  const n = r.navigation;
  const head = [r.url, phaseLabel(r.phase)];
  if (n?.navType) head.push(n.navType);
  if (n?.protocol) head.push(n.protocol);
  lines.push(`- ${head.join(' · ')}`);
  const vitals = VITAL_KEYS.map((k) => {
    const s = vitalSummary(k, r.vitals[k]);
    return k === 'lcp' && r.lcpElement && vitalValue(r.vitals.lcp) != null ? `${s} [${r.lcpElement.slice(0, 160)}]` : s;
  });
  lines.push(`- ${vitals.join(' · ')}`);
  const load: string[] = [];
  if (num(n?.domContentLoadedMs) != null) load.push(`DOMContentLoaded ${formatDuration(n!.domContentLoadedMs!)}`);
  if (num(n?.loadMs) != null) load.push(`load ${formatDuration(n!.loadMs!)}`);
  const res = r.resources;
  if (res) {
    const restricted = res.restricted > 0 ? ` (${t('devtools.perf.summary.restricted', { n: String(res.restricted) })})` : '';
    load.push(`${t('devtools.perf.summary.weight', { bytes: formatBytes(totalTransfer(r)), n: String(res.count) })}${restricted}`);
  }
  if (load.length) lines.push(`- ${load.join(' · ')}`);
  const hints = perfHints(r).filter((h) => h.tone !== 'good').slice(0, SUMMARY_HINTS);
  for (const h of hints) lines.push(`- ${h.text}`);
  const lcps = history
    .slice(0, SUMMARY_HISTORY)
    .map((s) => sampleValue(s, 'lcp'))
    .filter((x): x is number => x != null);
  if (lcps.length > 1) lines.push(`- ${t('devtools.perf.summary.history', { values: lcps.map((x) => formatDuration(x)).join(', ') })}`);
  return lines;
}

/** The MCP line for performance: `page_performance` reads the same records (network group). */
export function perfMcpCall(tabId: string): string {
  return `- \`page_performance(${JSON.stringify({ tabId })})\``;
}

/**
 * What "Ask AI" on the Performance tab sends: a question, the document's
 * summary and, when an agent can read the tab, how to fetch it itself.
 */
export function buildPerfPrompt(r: PerfRecord, opts: { history?: readonly PerfSample[]; mcpTabId?: string | null } = {}): string {
  const out = [t('devtools.perf.ask_question', { page: requestPath(r.url) }), perfSummaryLines(r, opts.history ?? []).join('\n')];
  if (opts.mcpTabId) out.push(`**${t('devtools.mcp.heading')}**: ${t('devtools.mcp.tab', { tab: opts.mcpTabId })}\n${perfMcpCall(opts.mcpTabId)}`);
  return out.join('\n\n');
}
