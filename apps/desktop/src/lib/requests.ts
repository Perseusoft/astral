/**
 * Saved API requests (#173): the pure logic behind the Requests panel.
 *
 * Nothing here touches IPC or the DOM, so it is unit-tested in the root Vitest run. The Rust side
 * owns resolution, sending and redaction; these helpers only prepare what the editor shows and
 * turn the editor's state back into the shape the commands take.
 */

import type {
  RequestBody,
  RequestBrief,
  RequestExpect,
  RequestHistoryEntry,
  RequestJsonPathCheck,
  RequestShownTimings,
  RequestStatusSpec,
  RequestVarInfo,
  SavedRequest,
} from './commands';

// ── {{variables}} ───────────────────────────────────────────────────────────

const VAR_RE = /\{\{\s*([A-Za-z_$][\w$.-]*)\s*\}\}/g;

/** Variables Rust always provides. */
export const BUILTIN_VARS: readonly string[] = ['baseUrl', 'env', '$uuid', '$timestamp', '$randomInt'];

export interface VarSegment {
  text: string;
  /** Set when the segment is a `{{name}}` reference. */
  name?: string;
}

/** Splits text into plain and `{{name}}` segments, for highlighting. Lossless: the texts join back. */
export function splitVars(text: string): VarSegment[] {
  const out: VarSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(VAR_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: m[0], name: m[1] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Distinct variable names in the order they first appear, across all the given texts. */
export function varNames(...texts: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(VAR_RE)) seen.add(m[1]);
  }
  return [...seen];
}

/** Names used but neither built in nor in `known`. Never values. */
export function unresolvedVars(used: readonly string[], known: ReadonlySet<string>): string[] {
  return used.filter((n) => !BUILTIN_VARS.includes(n) && !known.has(n));
}

/**
 * The names that have a value right now: plain variables and secrets that are set. A secret that
 * is not set counts as unresolved, since sending would fail.
 */
export function knownVarNames(lists: ReadonlyArray<readonly RequestVarInfo[] | undefined>, runVars: Record<string, string> = {}): Set<string> {
  const known = new Set<string>();
  for (const list of lists) {
    for (const v of list ?? []) {
      if (v.source === 'plain' || v.set) known.add(v.name);
    }
  }
  for (const [k, v] of Object.entries(runVars)) if (v !== '') known.add(k);
  return known;
}

// ── JSON validation ─────────────────────────────────────────────────────────

export type JsonCheck = { ok: true } | { ok: false; message: string; line: number; col: number };

/** 1-based line and column of a 0-based offset. */
export function offsetToLineCol(text: string, offset: number): { line: number; col: number } {
  const at = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < at; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      col = 1;
    } else col += 1;
  }
  return { line, col };
}

/**
 * Validates a JSON body. A `{{variable}}` is accepted anywhere (inside a string or as a bare
 * value): it is swapped for a same-length run of digits first, so positions stay exact.
 */
export function validateJson(text: string): JsonCheck {
  if (text.trim() === '') return { ok: true };
  const probe = text.replace(VAR_RE, (m) => '1'.repeat(m.length));
  const err = scanJson(probe);
  if (!err) return { ok: true };
  return { ok: false, message: err.message, ...offsetToLineCol(probe, err.offset) };
}

/**
 * A strict JSON scanner that returns where the text first stops being JSON. `JSON.parse` messages
 * differ between engines (some give no position), so the position is found here.
 */
function scanJson(src: string): { offset: number; message: string } | null {
  let i = 0;
  const fail = (message: string, offset = i) => ({ offset, message });
  const ws = () => {
    while (i < src.length && ' \t\n\r'.includes(src[i])) i++;
  };
  type Err = { offset: number; message: string };
  const value = (depth: number): Err | null => {
    if (depth > 200) return fail('Nested too deeply');
    ws();
    if (i >= src.length) return fail('Unexpected end of input');
    const c = src[i];
    if (c === '{') {
      i++;
      ws();
      if (src[i] === '}') { i++; return null; }
      for (;;) {
        ws();
        if (src[i] !== '"') return fail(i >= src.length ? 'Unexpected end of input' : 'Expected a property name in double quotes');
        const k = string();
        if (k) return k;
        ws();
        if (src[i] !== ':') return fail(i >= src.length ? 'Unexpected end of input' : "Expected ':'");
        i++;
        const v = value(depth + 1);
        if (v) return v;
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === '}') { i++; return null; }
        return fail(i >= src.length ? 'Unexpected end of input' : "Expected ',' or '}'");
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (src[i] === ']') { i++; return null; }
      for (;;) {
        const v = value(depth + 1);
        if (v) return v;
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === ']') { i++; return null; }
        return fail(i >= src.length ? 'Unexpected end of input' : "Expected ',' or ']'");
      }
    }
    if (c === '"') return string();
    for (const lit of ['true', 'false', 'null']) {
      if (src.startsWith(lit, i)) { i += lit.length; return null; }
    }
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { i += num[0].length; return null; }
    return fail(`Unexpected token '${c}'`);
  };
  const string = (): Err | null => {
    i++; // opening quote
    while (i < src.length) {
      const c = src[i];
      if (c === '"') { i++; return null; }
      if (c === '\\') {
        const n = src[i + 1];
        if (n === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) return fail('Bad unicode escape', i);
          i += 6;
        } else if (n !== undefined && '"\\/bfnrt'.includes(n)) i += 2;
        else return fail('Bad escape', i);
        continue;
      }
      if (c < ' ') return fail('Bad control character in string');
      i++;
    }
    return fail('Unterminated string');
  };
  const first = value(0);
  if (first) return first;
  ws();
  return i < src.length ? fail('Unexpected content after the JSON value') : null;
}

/** Pretty-prints JSON text, or null when it is not JSON. */
export function prettyJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

// ── Status, size, time ──────────────────────────────────────────────────────

export type StatusFamily = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'none';

export function statusFamily(status: number | null | undefined): StatusFamily {
  if (status == null || status < 100 || status > 599) return 'none';
  return `${Math.floor(status / 100)}xx` as StatusFamily;
}

export const STATUS_COLOR: Record<StatusFamily, string> = {
  '1xx': 'var(--info)',
  '2xx': 'var(--green)',
  '3xx': 'var(--info)',
  '4xx': 'var(--amber)',
  '5xx': 'var(--red)',
  none: 'var(--red)',
};

export function formatMs(ms: number | null | undefined): string {
  if (ms == null || Number.isNaN(ms)) return '–';
  if (ms >= 10000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 100) return `${Math.round(ms)} ms`;
  if (ms >= 10) return `${ms.toFixed(0)} ms`;
  return `${ms.toFixed(1).replace(/\.0$/, '')} ms`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

export interface TimingBar {
  key: 'dns' | 'ttfb' | 'download';
  ms: number;
  /** 0..1 share of the bar. The shares add up to 1 unless there is nothing to show. */
  fraction: number;
}

/**
 * The dns / ttfb / download split of one request. A phase Rust could not measure (null) is left
 * out; when none was measured the whole bar is the total, drawn as `ttfb`.
 */
export function timingBars(t: RequestShownTimings | null | undefined): TimingBar[] {
  if (!t) return [];
  const parts: Array<[TimingBar['key'], number | null]> = [
    ['dns', t.dns_ms],
    ['ttfb', t.ttfb_ms],
    ['download', t.download_ms],
  ];
  const measured = parts.filter((p): p is [TimingBar['key'], number] => p[1] != null && p[1] > 0);
  if (measured.length === 0) return t.total_ms > 0 ? [{ key: 'ttfb', ms: t.total_ms, fraction: 1 }] : [];
  const sum = measured.reduce((s, [, ms]) => s + ms, 0);
  return measured.map(([key, ms]) => ({ key, ms, fraction: ms / sum }));
}

export interface HistogramBucket {
  from: number;
  to: number;
  count: number;
}

/** Equal-width buckets over the samples (at most `buckets`). Empty input gives no buckets. */
export function histogramBuckets(samples: readonly number[], buckets = 8): HistogramBucket[] {
  const xs = samples.filter((n) => Number.isFinite(n));
  if (xs.length === 0) return [];
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  if (min === max) return [{ from: min, to: max, count: xs.length }];
  const n = Math.max(1, Math.min(buckets, xs.length));
  const width = (max - min) / n;
  const out: HistogramBucket[] = Array.from({ length: n }, (_, i) => ({ from: min + i * width, to: min + (i + 1) * width, count: 0 }));
  for (const x of xs) {
    const i = Math.min(n - 1, Math.floor((x - min) / width));
    out[i].count += 1;
  }
  return out;
}

// ── History ─────────────────────────────────────────────────────────────────

export interface RunDiff {
  /** `200 → 500`, or null when the status is the same. */
  status: string | null;
  /** Signed ms difference of the median, or null when either side has none. */
  deltaMs: number | null;
  /** The pass/fail verdict flipped. */
  verdictChanged: boolean;
}

/** How `current` differs from the run before it. */
export function diffRuns(current: RequestHistoryEntry, previous: RequestHistoryEntry | undefined): RunDiff | null {
  if (!previous) return null;
  const status =
    current.status !== previous.status ? `${previous.status ?? '–'} → ${current.status ?? '–'}` : null;
  const deltaMs = current.ms != null && previous.ms != null ? Math.round(current.ms - previous.ms) : null;
  return { status, deltaMs, verdictChanged: current.passed !== previous.passed };
}

// ── The list ────────────────────────────────────────────────────────────────

export interface RequestFolder {
  /** '' for requests that sit at the top level. */
  folder: string;
  items: RequestBrief[];
}

/** Case-insensitive match on id, name, method, url and ticket. */
export function matchesRequest(r: RequestBrief, needle: string): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  return [r.id, r.name, r.method, r.url, r.ticket ?? ''].some((s) => s.toLowerCase().includes(n));
}

/** Groups by the first segment of the id (one folder level). Top level first, then folders A to Z. */
export function groupByFolder(list: readonly RequestBrief[], needle = ''): RequestFolder[] {
  const map = new Map<string, RequestBrief[]>();
  for (const r of list) {
    if (!matchesRequest(r, needle)) continue;
    const slash = r.id.indexOf('/');
    const folder = slash < 0 ? '' : r.id.slice(0, slash);
    (map.get(folder) ?? map.set(folder, []).get(folder)!).push(r);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
    .map(([folder, items]) => ({ folder, items: items.sort((a, b) => a.id.localeCompare(b.id)) }));
}

// ── The editor's draft ──────────────────────────────────────────────────────

export interface Row {
  key: string;
  value: string;
}

export interface JsonPathRow {
  path: string;
  op: 'exists' | 'equals' | 'notEquals';
  /** Text of the expected value (parsed as JSON when it is, else a string). Unused for `exists`. */
  value: string;
}

export interface RequestDraft {
  /** Set when the draft came from (or was saved as) a file. */
  id?: string;
  name: string;
  ticket: string;
  method: string;
  url: string;
  query: Row[];
  headers: Row[];
  bodyType: 'none' | 'json' | 'text' | 'form';
  /** The JSON or text body. */
  bodyText: string;
  contentType: string;
  form: Row[];
  transport: 'auto' | 'direct' | 'tab';
  expectStatus: string;
  expectMaxMs: string;
  expectContains: string;
  expectJsonPath: JsonPathRow[];
  notes: string;
}

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const isWriteMethod = (method: string): boolean => WRITE_METHODS.has(method.toUpperCase());

export function emptyDraft(): RequestDraft {
  return {
    name: '', ticket: '', method: 'GET', url: '{{baseUrl}}/', query: [], headers: [], bodyType: 'none', bodyText: '',
    contentType: '', form: [], transport: 'auto', expectStatus: '', expectMaxMs: '', expectContains: '', expectJsonPath: [], notes: '',
  };
}

export const rowsFromRecord = (rec: Record<string, string> | undefined): Row[] =>
  Object.entries(rec ?? {}).map(([key, value]) => ({ key, value: String(value) }));

/** Drops rows with an empty key. A later row with the same key wins. */
export function recordFromRows(rows: readonly Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) if (r.key.trim() !== '') out[r.key.trim()] = r.value;
  return out;
}

/** `201`, `2xx`, `200, 204` to the spec Rust takes; empty gives undefined. */
export function parseStatusSpec(text: string): RequestStatusSpec | undefined {
  const parts = text.split(/[,\s]+/).filter(Boolean);
  const specs: Array<number | string> = [];
  for (const p of parts) {
    if (/^[1-5]xx$/i.test(p)) specs.push(p.toLowerCase());
    else if (/^\d{3}$/.test(p)) specs.push(Number(p));
  }
  if (specs.length === 0) return undefined;
  return specs.length === 1 ? specs[0] : specs;
}

export function statusSpecText(spec: RequestStatusSpec | undefined): string {
  if (spec === undefined) return '';
  return Array.isArray(spec) ? spec.join(', ') : String(spec);
}

function parseValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function valueText(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v);
}

export function draftFromSaved(req: SavedRequest, id?: string): RequestDraft {
  const body: RequestBody = req.body ?? { type: 'none' };
  const jsonPath: JsonPathRow[] = (req.expect?.jsonPath ?? []).map((c) => {
    if (c.equals !== undefined) return { path: c.path, op: 'equals', value: valueText(c.equals) };
    if (c.notEquals !== undefined) return { path: c.path, op: 'notEquals', value: valueText(c.notEquals) };
    return { path: c.path, op: 'exists', value: '' };
  });
  return {
    id,
    name: req.name ?? '',
    ticket: req.ticket ?? '',
    method: (req.method ?? 'GET').toUpperCase(),
    url: req.url ?? '',
    query: rowsFromRecord(req.query),
    headers: rowsFromRecord(req.headers),
    bodyType: body.type,
    bodyText: body.type === 'json' ? JSON.stringify(body.json, null, 2) : body.type === 'text' ? body.text : '',
    contentType: body.type === 'text' ? body.contentType ?? '' : '',
    form: body.type === 'form' ? rowsFromRecord(body.form) : [],
    transport: req.transport ?? 'auto',
    expectStatus: statusSpecText(req.expect?.status),
    expectMaxMs: req.expect?.maxMs !== undefined ? String(req.expect.maxMs) : '',
    expectContains: req.expect?.contains ?? '',
    expectJsonPath: jsonPath,
    notes: req.notes ?? '',
  };
}

function bodyOf(d: RequestDraft): RequestBody | undefined {
  switch (d.bodyType) {
    case 'json': {
      if (d.bodyText.trim() === '') return undefined;
      try {
        return { type: 'json', json: JSON.parse(d.bodyText) };
      } catch {
        // A bare `{{variable}}` value is not JSON until it is resolved: keep it as text.
        return { type: 'text', text: d.bodyText, contentType: 'application/json' };
      }
    }
    case 'text':
      return d.bodyText === '' ? undefined : { type: 'text', text: d.bodyText, ...(d.contentType.trim() ? { contentType: d.contentType.trim() } : {}) };
    case 'form': {
      const form = recordFromRows(d.form);
      return Object.keys(form).length ? { type: 'form', form } : undefined;
    }
    default:
      return undefined;
  }
}

export function expectOf(d: RequestDraft): RequestExpect | undefined {
  const expect: RequestExpect = {};
  const status = parseStatusSpec(d.expectStatus);
  if (status !== undefined) expect.status = status;
  const maxMs = Number(d.expectMaxMs);
  if (d.expectMaxMs.trim() !== '' && Number.isFinite(maxMs) && maxMs > 0) expect.maxMs = maxMs;
  if (d.expectContains !== '') expect.contains = d.expectContains;
  const jp: RequestJsonPathCheck[] = d.expectJsonPath
    .filter((r) => r.path.trim() !== '')
    .map((r) =>
      r.op === 'exists' ? { path: r.path.trim(), exists: true } : { path: r.path.trim(), [r.op]: parseValue(r.value) },
    );
  if (jp.length) expect.jsonPath = jp;
  return Object.keys(expect).length ? expect : undefined;
}

/** The editor's state as the file / run shape. Empty optional parts are left out. */
export function draftToRequest(d: RequestDraft): SavedRequest {
  const query = recordFromRows(d.query);
  const headers = recordFromRows(d.headers);
  const body = bodyOf(d);
  const expect = expectOf(d);
  return {
    version: 1,
    name: d.name.trim() || 'Untitled request',
    ...(d.ticket.trim() ? { ticket: d.ticket.trim() } : {}),
    method: d.method.toUpperCase(),
    url: d.url.trim(),
    ...(Object.keys(query).length ? { query } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(body ? { body } : {}),
    ...(d.transport !== 'auto' ? { transport: d.transport } : {}),
    ...(expect ? { expect } : {}),
    ...(d.notes.trim() ? { notes: d.notes } : {}),
  };
}

/** Every text of the draft that can carry a `{{variable}}`. */
export function draftVarNames(d: RequestDraft): string[] {
  return varNames(
    d.url,
    ...d.query.map((r) => r.value),
    ...d.headers.map((r) => r.value),
    ...d.form.map((r) => r.value),
    d.bodyType === 'json' || d.bodyType === 'text' ? d.bodyText : undefined,
  );
}

/** A transport the run command accepts: `tab` is refused there, so it runs as `auto`. */
export const runTransport = (d: RequestDraft): 'auto' | 'direct' => (d.transport === 'direct' ? 'direct' : 'auto');

export const clampRepeat = (n: number): number => (Number.isFinite(n) ? Math.max(1, Math.min(50, Math.round(n))) : 1);

/** The folder of an id (`orders/create-order` gives `orders`), or ''. */
export const folderOf = (id: string | undefined): string => (id && id.includes('/') ? id.slice(0, id.indexOf('/')) : '');

/** The last path segment, for showing a file name. */
export const lastSegment = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
