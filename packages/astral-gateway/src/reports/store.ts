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

export interface StoredReport extends Report {
  id: string;
  received_at: string;
  /** From the verified install proof. */
  install_id: string;
  count: number;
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

export class ReportStore {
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
    this.index.set(key, { id, firstAt: t, count: 1 });
    return { id, duplicate: false };
  }

  list(opts: { since?: string; kind?: string; limit: number }): StoredReport[] {
    const byId = new Map<string, StoredReport>();
    for (const f of this.files()) {
      if (opts.since && f.day < opts.since) continue;
      for (const l of readLines(f.path)) {
        if (l.bump) {
          const r = byId.get(l.bump);
          if (r) r.count = l.count;
        } else if (l.id && (!opts.kind || l.kind === opts.kind)) {
          byId.set(l.id, l as StoredReport);
        }
      }
    }
    return [...byId.values()]
      .sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
      .slice(0, opts.limit);
  }

  /** Newest file first; stops at the match (plus the bumps in that file and the next). */
  get(id: string): StoredReport | null {
    const files = this.files();
    for (let i = files.length - 1; i >= 0; i--) {
      let found: StoredReport | null = null;
      for (const l of readLines(files[i]!.path)) {
        if (l.id === id) found = l as StoredReport;
        else if (found && l.bump === id) found.count = l.count;
      }
      if (found) {
        const next = files[i + 1];
        if (next) for (const l of readLines(next.path)) if (l.bump === id) found.count = l.count;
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
