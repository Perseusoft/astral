/**
 * Append-only storage for error reports (#94): one NDJSON file per UTC day.
 *
 * A record line is the report plus server fields. A repeat of the same
 * install + fingerprint within 24 h appends a small `{"bump":id,"count":n}`
 * line instead of a new record, so files are never rewritten. Readers fold the
 * bumps into the record's `count`. The dedupe index is in memory and rebuilt
 * from the last two day files at boot (the window spans a UTC midnight).
 */

import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync,
} from "node:fs";
import { join } from "node:path";
import type { Report } from "./schema.js";

const DAY_MS = 86_400_000;
const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.ndjson$/;
export const REPORT_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 3_600_000;

export interface StoredReport extends Report {
  id: string;
  received_at: string;
  /** From the verified install proof; null when the request carried none. */
  install_id: string | null;
  count: number;
}

interface IndexEntry { id: string; firstAt: number; count: number; day: string }

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export class ReportStore {
  private index = new Map<string, IndexEntry>();
  private rate = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly dir: string,
    readonly retentionDays: number,
    private now: () => number = Date.now
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* best effort (e.g. a mounted volume) */ }
    this.rebuildIndex();
  }

  private files(): { day: string; path: string }[] {
    return readdirSync(this.dir)
      .map((f) => ({ m: FILE_RE.exec(f), f }))
      .filter((x) => x.m)
      .map((x) => ({ day: x.m![1]!, path: join(this.dir, x.f) }))
      .sort((a, b) => (a.day < b.day ? -1 : 1));
  }

  private readLines(path: string): any[] {
    const out: any[] = [];
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* a torn last line is skipped */ }
    }
    return out;
  }

  private rebuildIndex(): void {
    this.index.clear();
    const cutoff = this.now() - DAY_MS;
    for (const f of this.files().slice(-2)) {
      for (const l of this.readLines(f.path)) {
        if (l.bump) {
          for (const e of this.index.values()) if (e.id === l.bump) e.count = l.count;
        } else if (l.id && l.fingerprint) {
          const at = Date.parse(l.received_at);
          if (at < cutoff) continue;
          this.index.set(`${l.install_id ?? l.rate_key ?? "-"}:${l.fingerprint}`, {
            id: l.id, firstAt: at, count: l.count ?? 1, day: f.day,
          });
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

  private append(day: string, obj: unknown): void {
    appendFileSync(join(this.dir, `${day}.ndjson`), JSON.stringify(obj) + "\n", { mode: 0o600 });
  }

  /** `ownerKey` is the install id, or an address key when no install was verified. */
  submit(installId: string | null, ownerKey: string, report: Report): { id: string; duplicate: boolean } {
    const t = this.now();
    const key = `${ownerKey}:${report.fingerprint}`;
    const hit = this.index.get(key);
    if (hit && t - hit.firstAt < DAY_MS) {
      hit.count++;
      this.append(utcDay(t), { bump: hit.id, count: hit.count, at: new Date(t).toISOString() });
      return { id: hit.id, duplicate: true };
    }
    const id = crypto.randomUUID();
    const rec: StoredReport & { rate_key?: string } = {
      id, received_at: new Date(t).toISOString(), install_id: installId, count: 1, ...report,
      ...(installId ? {} : { rate_key: ownerKey }),
    };
    this.append(utcDay(t), rec);
    this.index.set(key, { id, firstAt: t, count: 1, day: utcDay(t) });
    return { id, duplicate: false };
  }

  private load(sinceDay?: string): StoredReport[] {
    const byId = new Map<string, StoredReport>();
    for (const f of this.files()) {
      if (sinceDay && f.day < sinceDay) continue;
      for (const l of this.readLines(f.path)) {
        if (l.bump) {
          const r = byId.get(l.bump);
          if (r) r.count = l.count;
        } else if (l.id) {
          byId.set(l.id, l as StoredReport);
        }
      }
    }
    return [...byId.values()];
  }

  list(opts: { since?: string; kind?: string; limit: number }): StoredReport[] {
    return this.load(opts.since)
      .filter((r) => (opts.kind ? r.kind === opts.kind : true))
      .sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
      .slice(0, opts.limit);
  }

  get(id: string): StoredReport | null {
    return this.load().find((r) => r.id === id) ?? null;
  }

  /** Delete day files older than the retention window. Returns the deleted names. */
  prune(): string[] {
    const cutoff = utcDay(this.now() - this.retentionDays * DAY_MS);
    const gone: string[] = [];
    for (const f of this.files()) {
      if (f.day < cutoff && existsSync(f.path)) {
        unlinkSync(f.path);
        gone.push(f.day);
      }
    }
    return gone;
  }
}

let singleton: ReportStore | null = null;
let singletonDir = "";

/** Lazily opened so `GATEWAY_REPORTS_DIR` is read when first needed (tests set it). */
export function getReportStore(): ReportStore {
  const dir = process.env.GATEWAY_REPORTS_DIR || "./data/reports";
  if (!singleton || singletonDir !== dir) {
    const days = parseInt(process.env.GATEWAY_REPORTS_RETENTION_DAYS ?? "30", 10);
    singleton = new ReportStore(dir, Number.isInteger(days) && days >= 1 ? days : 30);
    singletonDir = dir;
  }
  return singleton;
}

/** Prune now and then daily. Called once from index.ts. */
export function startReportsMaintenance(): void {
  const run = () => {
    try {
      const gone = getReportStore().prune();
      if (gone.length) console.log(`[reports] pruned ${gone.length} expired day file(s)`);
    } catch (e) {
      console.error("[reports] retention sweep failed:", e);
    }
  };
  run();
  const t = setInterval(run, DAY_MS);
  if (typeof t === "object" && "unref" in t) t.unref();
}
