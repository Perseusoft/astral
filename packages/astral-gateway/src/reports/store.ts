/**
 * Append-only storage for error reports (#94): one NDJSON file per UTC day.
 *
 * A record line is the report plus server fields. A repeat of the same
 * install + fingerprint within 24 h appends a small `{"bump":id,"count":n}`
 * line instead of a new record, so files are never rewritten. Readers fold the
 * bumps into the record's `count`. The dedupe index is in memory and rebuilt
 * from the last two day files at boot (the window spans a UTC midnight).
 *
 * Disk is bounded three ways, all tracked in memory (sized by stat at boot, then
 * by the bytes appended, never a stat per request): a per-day cap, a whole
 * directory cap, and a per-install per-day cap.
 */

import {
  appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync,
  statSync, unlinkSync,
} from "node:fs";
import { join } from "node:path";
import type { Report } from "./schema.js";

const DAY_MS = 86_400_000;
const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.ndjson$/;
export const REPORT_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 3_600_000;
const MIB = 1024 * 1024;

/** Read-window rules for the operator reads (list, groups): default and ceiling, in days. */
export const DEFAULT_WINDOW_DAYS = 7;
export const MAX_WINDOW_DAYS = 31;
/** Most bytes one list/groups call reads; older day files are skipped past it and the result is `approximate`. */
export const SCAN_BUDGET_BYTES = 512 * MIB;
/** Aggregation bounds for groups(): everything held while scanning is capped by these. */
const MAX_GROUPS = 20_000;
const MAX_INSTALLS_PER_GROUP = 10_000;
const MAX_INSTALLS_TOTAL = 500_000;
const MAX_KEYS_PER_COUNTER = 64;
const TOP_N = 20;
/** Bumps follow their record within 24 h, so only the last two day files can hold the target. */
const MAX_LIVE_IDS = 200_000;
/** get(): ids indexed in memory before a miss falls back to a scan. */
const MAX_ID_INDEX = 1_000_000;
const YIELD_EVERY_CHUNKS = 16;

export interface ReadWindow {
  /** ISO start of the window actually used. */
  since: string;
  default_days: number;
  max_days: number;
  /** True when the requested `since` was older than the ceiling and was moved up to it. */
  clamped: boolean;
}

/** A report as listed: the heavy fields are reduced to counts while scanning. */
export type ReportSummary = Omit<StoredReport, "events" | "mcp"> & { events: number; mcp_calls: number };

export interface StoredReport extends Report {
  id: string;
  received_at: string;
  /** From the verified install proof. */
  install_id: string;
  count: number;
}

/** One error, grouped by fingerprint, for the admin panel. Carries no address, no OS version. */
export interface ReportGroup {
  fingerprint: string;
  kind: string;
  title: string;
  count: number;
  installs: number;
  first_ts: string;
  last_ts: string;
  versions: { version: string; count: number }[];
  os: { os: string; count: number }[];
  sample_id: string;
}

export interface GroupsResult {
  groups: ReportGroup[];
  truncated: boolean;
  window: ReadWindow;
  /** True when a scan bound was hit (install set, fingerprint count, scan budget): counts are lower bounds. */
  approximate: boolean;
}

const TITLE_MAX = 140;
function titleOf(r: { summary?: unknown; events?: { level?: string; message?: string }[] }): string {
  let t = typeof r.summary === "string" ? r.summary : "";
  if (!t.trim()) t = r.events?.find((e) => e.level === "ERROR")?.message ?? r.events?.[0]?.message ?? "";
  t = t.replace(/\s+/g, " ").trim();
  return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX - 1) + "…" : t;
}

export interface ReportCaps {
  maxBytesPerDay: number;
  maxBytesTotal: number;
  maxBytesPerInstallDay: number;
}
export const DEFAULT_CAPS: ReportCaps = {
  maxBytesPerDay: 256 * MIB,
  maxBytesTotal: 2048 * MIB,
  maxBytesPerInstallDay: 2 * MIB,
};

export type Admission = "ok" | "full" | "install_cap";

interface IndexEntry { id: string; firstAt: number; count: number }

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Yield the parsed lines of a file one at a time, never holding the whole file. */
function* readLines(path: string): Generator<any> {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let rest = "";
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      const parts = (rest + buf.toString("utf8", 0, n)).split("\n");
      rest = parts.pop() ?? "";
      for (const line of parts) {
        if (!line) continue;
        try { yield JSON.parse(line); } catch { /* a torn line is skipped */ }
      }
    }
    if (rest) {
      try { yield JSON.parse(rest); } catch { /* torn last line */ }
    }
  } finally {
    closeSync(fd);
  }
}

/** Same as readLines, but yields to the event loop every ~1 MiB so a long scan never starves requests. */
async function* scanLines(path: string, onFile?: () => void): AsyncGenerator<any> {
  onFile?.();
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let rest = "";
    let chunks = 0;
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      const parts = (rest + buf.toString("utf8", 0, n)).split("\n");
      rest = parts.pop() ?? "";
      for (const line of parts) {
        if (!line) continue;
        try { yield JSON.parse(line); } catch { /* a torn line is skipped */ }
      }
      if (++chunks % YIELD_EVERY_CHUNKS === 0) await new Promise<void>((r) => setImmediate(r));
    }
    if (rest) {
      try { yield JSON.parse(rest); } catch { /* torn last line */ }
    }
  } finally {
    closeSync(fd);
  }
}

export class ReportStore {
  /** Day files opened by list/groups/get since boot (a test seam: proves a miss does not scan). */
  filesScanned = 0;
  private idDay: Map<string, string> | null = null;
  private idDayComplete = true;
  private idDayBuilding: Promise<void> | null = null;
  private index = new Map<string, IndexEntry>();
  private rate = new Map<string, { count: number; resetAt: number }>();
  private dayBytes = new Map<string, number>();
  private totalBytes = 0;
  private installBytes = new Map<string, number>(); // `${day}:${installId}`
  private lastSweep = 0;

  constructor(
    readonly dir: string,
    readonly retentionDays: number,
    private now: () => number = Date.now,
    private caps: ReportCaps = DEFAULT_CAPS
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* best effort (e.g. a mounted volume) */ }
    for (const f of this.files()) {
      const size = statSync(f.path).size;
      this.dayBytes.set(f.day, size);
      this.totalBytes += size;
    }
    this.rebuildIndex();
  }

  private files(): { day: string; path: string }[] {
    return readdirSync(this.dir)
      .map((f) => ({ m: FILE_RE.exec(f), f }))
      .filter((x) => x.m)
      .map((x) => ({ day: x.m![1]!, path: join(this.dir, x.f) }))
      .sort((a, b) => (a.day < b.day ? -1 : 1));
  }

  private rebuildIndex(): void {
    this.index.clear();
    this.installBytes.clear();
    const t = this.now();
    const cutoff = t - DAY_MS;
    const today = utcDay(t);
    const byId = new Map<string, IndexEntry>();
    for (const f of this.files().slice(-2)) {
      for (const l of readLines(f.path)) {
        if (l.bump) {
          const e = byId.get(l.bump);
          if (e) e.count = l.count;
        } else if (l.id && l.fingerprint && l.install_id) {
          const at = Date.parse(l.received_at);
          if (at < cutoff) continue;
          const e = { id: l.id, firstAt: at, count: l.count ?? 1 };
          byId.set(l.id, e);
          this.index.set(`${l.install_id}:${l.fingerprint}`, e);
        }
        if (f.day === today && l.install_id) {
          const k = `${today}:${l.install_id}`;
          this.installBytes.set(k, (this.installBytes.get(k) ?? 0) + Buffer.byteLength(JSON.stringify(l)) + 1);
        }
      }
    }
  }

  /** Hourly per-install limit. Returns false once the 21st report arrives. */
  allow(rateKey: string): boolean {
    const t = this.now();
    let e = this.rate.get(rateKey);
    if (!e || t >= e.resetAt) {
      e = { count: 0, resetAt: t + RATE_WINDOW_MS };
      this.rate.set(rateKey, e);
    }
    e.count++;
    for (const [k, v] of this.rate) if (t >= v.resetAt) this.rate.delete(k);
    return e.count <= REPORT_RATE_LIMIT;
  }

  /** Disk-cap verdict, from counters held in memory. Asked before the body is parsed. */
  admit(installId: string): Admission {
    const day = utcDay(this.now());
    if ((this.dayBytes.get(day) ?? 0) >= this.caps.maxBytesPerDay) return "full";
    if (this.totalBytes >= this.caps.maxBytesTotal) return "full";
    if ((this.installBytes.get(`${day}:${installId}`) ?? 0) >= this.caps.maxBytesPerInstallDay) {
      return "install_cap";
    }
    return "ok";
  }

  private append(day: string, installId: string, obj: unknown): void {
    const line = JSON.stringify(obj) + "\n";
    appendFileSync(join(this.dir, `${day}.ndjson`), line, { mode: 0o600 });
    const n = Buffer.byteLength(line);
    this.dayBytes.set(day, (this.dayBytes.get(day) ?? 0) + n);
    this.totalBytes += n;
    const k = `${day}:${installId}`;
    this.installBytes.set(k, (this.installBytes.get(k) ?? 0) + n);
  }

  private sweepIndex(t: number): void {
    if (t - this.lastSweep < 60_000) return;
    this.lastSweep = t;
    for (const [k, e] of this.index) if (t - e.firstAt >= DAY_MS) this.index.delete(k);
    const today = utcDay(t);
    for (const k of this.installBytes.keys()) if (!k.startsWith(today)) this.installBytes.delete(k);
  }

  submit(installId: string, report: Report): { id: string; duplicate: boolean } {
    const t = this.now();
    this.sweepIndex(t);
    const key = `${installId}:${report.fingerprint}`;
    const hit = this.index.get(key);
    if (hit && t - hit.firstAt < DAY_MS) {
      hit.count++;
      this.append(utcDay(t), installId, { bump: hit.id, count: hit.count, at: new Date(t).toISOString() });
      return { id: hit.id, duplicate: true };
    }
    const id = crypto.randomUUID();
    // Server fields last: nothing in the report can override them.
    const rec: StoredReport = {
      ...report, id, received_at: new Date(t).toISOString(), install_id: installId, count: 1,
    };
    this.append(utcDay(t), installId, rec);
    this.noteId(id, utcDay(t));
    this.index.set(key, { id, firstAt: t, count: 1 });
    return { id, duplicate: false };
  }

  /** The read window for list/groups: `since` (date or ISO) or 7 days ago, never older than 31 days. */
  resolveWindow(since?: string): { sinceMs: number; sinceDay: string; window: ReadWindow } {
    const t = this.now();
    const floor = t - MAX_WINDOW_DAYS * DAY_MS;
    const asked = since ? Date.parse(since) : t - DEFAULT_WINDOW_DAYS * DAY_MS;
    const clamped = !(asked >= floor);
    const sinceMs = clamped ? floor : asked;
    return {
      sinceMs,
      sinceDay: utcDay(sinceMs),
      window: { since: new Date(sinceMs).toISOString(), default_days: DEFAULT_WINDOW_DAYS, max_days: MAX_WINDOW_DAYS, clamped },
    };
  }

  /** Day files of the window, oldest first, minus the oldest ones past the scan budget. */
  private windowFiles(sinceDay: string): { files: { day: string; path: string }[]; partial: boolean } {
    let files = this.files().filter((f) => f.day >= sinceDay);
    let bytes = files.reduce((n, f) => n + (this.dayBytes.get(f.day) ?? 0), 0);
    let partial = false;
    while (files.length > 1 && bytes > SCAN_BUDGET_BYTES) {
      bytes -= this.dayBytes.get(files[0]!.day) ?? 0;
      files = files.slice(1);
      partial = true;
    }
    return { files, partial };
  }

  private onFile = () => { this.filesScanned++; };

  /**
   * Newest `limit` reports in the window, without their events or MCP calls (only
   * counts). Heap use is bounded by `limit`, not by the volume on disk.
   */
  async list(opts: { since?: string; kind?: string; limit: number }): Promise<ReportSummary[]> {
    const { sinceMs, sinceDay } = this.resolveWindow(opts.since);
    const kept: ReportSummary[] = [];
    const byId = new Map<string, ReportSummary>();
    for (const f of this.windowFiles(sinceDay).files) {
      for await (const l of scanLines(f.path, this.onFile)) {
        if (l.bump) {
          const r = byId.get(l.bump);
          if (r) r.count = l.count;
        } else if (l.id && (!opts.kind || l.kind === opts.kind)) {
          if (!(Date.parse(l.received_at) >= sinceMs)) continue;
          const { events, mcp, ...rest } = l as StoredReport;
          const slim: ReportSummary = {
            ...rest, events: Array.isArray(events) ? events.length : 0, mcp_calls: mcp?.calls?.length ?? 0,
          };
          kept.push(slim);
          byId.set(slim.id, slim);
          if (kept.length > opts.limit * 2) {
            for (const gone of kept.splice(0, kept.length - opts.limit)) byId.delete(gone.id);
          }
        }
      }
    }
    return kept
      .sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
      .slice(0, opts.limit);
  }

  /**
   * Reports folded by fingerprint. `since` is a date or an ISO timestamp (default
   * 7 days ago, at most 31). Only a per-fingerprint aggregate is kept while
   * scanning, never a per-report record; the id lookup that folds bumps holds
   * the last two day files' ids at most. Sorted by latest sighting, newest first.
   */
  async groups(opts: { since?: string; kind?: string; limit: number }): Promise<GroupsResult> {
    const { sinceMs, sinceDay, window } = this.resolveWindow(opts.since);
    interface Acc {
      g: ReportGroup; installs: Set<string>; v: Map<string, number>; o: Map<string, number>;
      latest: number; firstMs: number; lastMs: number;
    }
    interface Live { acc: Acc; version: string; os: string }
    const acc = new Map<string, Acc>();
    let installsHeld = 0;
    let approximate = false;
    // Ids that a later bump line can still point at: this day file's and the previous one's.
    let prevIds = new Map<string, Live>();
    let curIds = new Map<string, Live>();
    const bumpCounter = (m: Map<string, number>, k: string, by: number) => {
      if (m.has(k) || m.size < MAX_KEYS_PER_COUNTER) m.set(k, (m.get(k) ?? 0) + by);
      else approximate = true;
    };

    const win = this.windowFiles(sinceDay);
    if (win.partial) approximate = true;
    for (const f of win.files) {
      prevIds = curIds;
      curIds = new Map();
      for await (const l of scanLines(f.path, this.onFile)) {
        if (l.bump) {
          const r = curIds.get(l.bump) ?? prevIds.get(l.bump);
          if (r) {
            // Each bump line is exactly one more sighting (the stored count is cumulative).
            r.acc.g.count += 1;
            bumpCounter(r.acc.v, r.version, 1);
            bumpCounter(r.acc.o, r.os, 1);
            const at = Date.parse(l.at);
            if (Number.isFinite(at) && at > r.acc.lastMs) r.acc.lastMs = at;
          }
        } else if (l.id && l.fingerprint && (!opts.kind || l.kind === opts.kind)) {
          const at = Date.parse(l.received_at);
          if (!(at >= sinceMs)) continue;
          const fp = String(l.fingerprint);
          let a = acc.get(fp);
          if (!a) {
            if (acc.size >= MAX_GROUPS) { approximate = true; continue; }
            a = {
              g: {
                fingerprint: fp, kind: l.kind, title: titleOf(l), count: 0, installs: 0, first_ts: "", last_ts: "",
                versions: [], os: [], sample_id: l.id,
              },
              installs: new Set(), v: new Map(), o: new Map(), latest: -1, firstMs: at, lastMs: at,
            };
            acc.set(fp, a);
          }
          const version = String(l.app_version ?? "unknown");
          const os = String(l.os ?? "unknown");
          // A record's stored count already folds its bumps in later lines; those lines add 1 each
          // on top of the initial 1, so count the record itself once.
          a.g.count += 1;
          bumpCounter(a.v, version, 1);
          bumpCounter(a.o, os, 1);
          const install = String(l.install_id ?? "");
          if (!a.installs.has(install)) {
            if (a.installs.size < MAX_INSTALLS_PER_GROUP && installsHeld < MAX_INSTALLS_TOTAL) {
              a.installs.add(install);
              installsHeld++;
            } else approximate = true;
          }
          if (at < a.firstMs) a.firstMs = at;
          if (at > a.lastMs) a.lastMs = at;
          if (at >= a.latest) { a.latest = at; a.g.sample_id = l.id; a.g.kind = l.kind; a.g.title = titleOf(l); }
          if (curIds.size < MAX_LIVE_IDS) curIds.set(l.id, { acc: a, version, os });
          else approximate = true;
        }
      }
    }
    const rank = <K extends string>(m: Map<string, number>, key: K) =>
      [...m].map(([k, count]) => ({ [key]: k, count }) as { count: number } & Record<K, string>)
        .sort((a, b) => b.count - a.count || (a[key] < b[key] ? -1 : 1))
        .slice(0, TOP_N);
    const all = [...acc.values()]
      .map((a) => ({
        ...a.g, installs: a.installs.size, versions: rank(a.v, "version"), os: rank(a.o, "os"),
        first_ts: new Date(a.firstMs).toISOString(), last_ts: new Date(a.lastMs).toISOString(),
      }))
      .sort((a, b) => (a.last_ts < b.last_ts ? 1 : a.last_ts > b.last_ts ? -1 : 0));
    return { groups: all.slice(0, opts.limit), truncated: all.length > opts.limit, window, approximate };
  }

  /** Remember which day file holds an id, while the index exists and has room. */
  private noteId(id: string, day: string): void {
    if (!this.idDay) return;
    if (this.idDay.size >= MAX_ID_INDEX) { this.idDayComplete = false; return; }
    this.idDay.set(id, day);
  }

  /** One scan of the ids in the retained files (async, yields), then kept current by submit(). */
  private async ensureIdIndex(): Promise<void> {
    if (this.idDay) { await this.idDayBuilding; return; }
    this.idDay = new Map();
    this.idDayComplete = true;
    this.idDayBuilding = (async () => {
      for (const f of this.files()) {
        for await (const l of scanLines(f.path, this.onFile)) {
          if (l.id && !l.bump) this.noteId(String(l.id), f.day);
        }
      }
    })();
    await this.idDayBuilding;
  }

  /**
   * One report by id. A day index (built on first use) names the file, so an
   * unknown id reads nothing. Past MAX_ID_INDEX ids a miss falls back to a scan,
   * newest file first.
   */
  async get(id: string): Promise<StoredReport | null> {
    await this.ensureIdIndex();
    const files = this.files();
    const day = this.idDay!.get(id);
    if (!day && this.idDayComplete) return null;
    let order = files.map((_, i) => i).reverse();
    if (day) order = order.filter((i) => files[i]!.day === day);
    for (const i of order) {
      let found: StoredReport | null = null;
      for await (const l of scanLines(files[i]!.path, this.onFile)) {
        if (l.id === id) found = l as StoredReport;
        else if (found && l.bump === id) found.count = l.count;
      }
      if (found) {
        const next = files[i + 1];
        if (next) for await (const l of scanLines(next.path, this.onFile)) if (l.bump === id) found.count = l.count;
        return found;
      }
    }
    return null;
  }

  /** Delete day files older than the retention window. Returns the deleted names. */
  prune(): string[] {
    const cutoff = utcDay(this.now() - this.retentionDays * DAY_MS);
    const gone: string[] = [];
    for (const f of this.files()) {
      if (f.day < cutoff && existsSync(f.path)) {
        unlinkSync(f.path);
        this.totalBytes -= this.dayBytes.get(f.day) ?? 0;
        this.dayBytes.delete(f.day);
        gone.push(f.day);
      }
    }
    if (gone.length) { this.idDay = null; this.idDayBuilding = null; }
    return gone;
  }
}

function envInt(name: string, fallback: number, min = 1): number {
  const n = parseInt(process.env[name] ?? "", 10);
  return Number.isInteger(n) && n >= min ? n : fallback;
}

export function reportCapsFromEnv(): ReportCaps {
  return {
    maxBytesPerDay: envInt("GATEWAY_REPORTS_MAX_BYTES_PER_DAY", DEFAULT_CAPS.maxBytesPerDay),
    maxBytesTotal: envInt("GATEWAY_REPORTS_MAX_TOTAL_BYTES", DEFAULT_CAPS.maxBytesTotal),
    maxBytesPerInstallDay: envInt(
      "GATEWAY_REPORTS_MAX_BYTES_PER_INSTALL_DAY",
      DEFAULT_CAPS.maxBytesPerInstallDay
    ),
  };
}

let singleton: ReportStore | null = null;
let singletonDir = "";
let failedDir: string | null = null;

/**
 * Lazily opened so `GATEWAY_REPORTS_DIR` is read when first needed (tests set
 * it). A failure to open is logged ONCE per directory and remembered: later
 * requests get null at once instead of re-reading the disk every time.
 */
export function tryReportStore(): ReportStore | null {
  const dir = process.env.GATEWAY_REPORTS_DIR || "./data/reports";
  if (failedDir === dir) return null;
  if (!singleton || singletonDir !== dir) {
    try {
      singleton = new ReportStore(dir, envInt("GATEWAY_REPORTS_RETENTION_DAYS", 30), Date.now, reportCapsFromEnv());
      singletonDir = dir;
      failedDir = null;
    } catch (e) {
      singleton = null;
      failedDir = dir;
      console.error(`[reports] cannot open ${dir}; reports are refused with 503:`, (e as Error).message);
      return null;
    }
  }
  return singleton;
}

/** Test seam: forget a remembered failure and the open store. */
export function resetReportStore(): void {
  singleton = null;
  singletonDir = "";
  failedDir = null;
}

/** Prune now and then daily. Called once from index.ts. */
export function startReportsMaintenance(): void {
  const run = () => {
    try {
      const gone = tryReportStore()?.prune() ?? [];
      if (gone.length) console.log(`[reports] pruned ${gone.length} expired day file(s)`);
    } catch (e) {
      console.error("[reports] retention sweep failed:", e);
    }
  };
  run();
  const t = setInterval(run, DAY_MS);
  if (typeof t === "object" && "unref" in t) t.unref();
}
