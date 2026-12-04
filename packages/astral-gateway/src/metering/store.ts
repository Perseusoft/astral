/**
 * Durable spend + quota store for the free (keyless) gateway tier.
 *
 * Three concerns, one SQLite file:
 *   1. `monthly_spend`  — accumulated real USD cost for the current UTC month.
 *   2. `device_usage`   — request count per quota key per UTC day. The key is a
 *                         plain string, so the same atomic counter serves
 *                         per-install, per-device, per-IP and per-day-enrolment
 *                         allowances without a second mechanism.
 *   3. `installs`       — one row per install the gateway has issued a
 *                         credential to, and whether it is still welcome.
 *                         This is the authority on revocation: the credential
 *                         is only bearer proof of an id, and every paid request
 *                         asks this table whether that id may still spend.
 *
 * Money is stored as INTEGER micro-USD (1 USD = 1_000_000 micros), never as
 * REAL. Float accumulation over tens of thousands of sub-cent increments
 * drifts, and drift in the *downward* direction is exactly what would let the
 * operator's ceiling be overshot. Integers make `spend + delta <= ceiling` an
 * exact comparison.
 *
 * Concurrency: every mutation is a SINGLE SQL statement with its guard in the
 * WHERE clause and `RETURNING` to report success. bun:sqlite statements are
 * synchronous, so there is no `await` between the read and the write — a
 * conditional increment is therefore atomic even with hundreds of in-flight
 * requests. This is what makes the ceiling a hard ceiling rather than a
 * check-then-act race.
 *
 * Durability: WAL + `synchronous = FULL` means each autocommitted statement is
 * fsynced before it returns. A crash or restart can lose at most the statement
 * that was in flight, never the month's accumulated total.
 *
 * This module deliberately imports NOTHING from ../config.js so it can be
 * unit-tested without a full gateway environment.
 */

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** 1 USD expressed in the integer unit used on disk. */
export const MICROS_PER_USD = 1_000_000;

/**
 * USD → integer micro-USD, rounded UP.
 *
 * Always ceil: a fraction of a micro-dollar dropped on every one of a million
 * requests is a real amount of the operator's money. Rounding up can only ever
 * make us stop spending slightly early.
 */
export function usdToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.ceil(usd * MICROS_PER_USD);
}

/** Integer micro-USD → USD, rounded to 6 decimals for display. */
export function microsToUsd(micros: number): number {
  return Math.round(micros) / MICROS_PER_USD;
}

/** Ceiling in micros. Floor here, for the same "stop early" reason. */
export function budgetToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.floor(usd * MICROS_PER_USD);
}

/** Current calendar month in UTC, `YYYY-MM`. */
export function utcMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/** Current calendar day in UTC, `YYYY-MM-DD`. */
export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export interface MeteringStoreOptions {
  /** Filesystem path, or `:memory:` for tests. */
  path: string;
  /**
   * Days of `device_usage` history to keep. Counters are only ever read for
   * "today", so anything older is dead weight; a handful of days is kept so an
   * operator can eyeball recent activity.
   */
  retainDeviceDays?: number;
  /** Set false in tests to skip the background cleanup timer. */
  autoCleanup?: boolean;
}

export interface ReserveResult {
  /** True when the amount was charged to the month. */
  ok: boolean;
  /** Month total in micro-USD after the attempt (unchanged when `ok` is false). */
  spentMicros: number;
}

export interface DeviceResult {
  ok: boolean;
  /** Count for this device/day after the attempt (unchanged when `ok` is false). */
  count: number;
}

export interface MonthSnapshot {
  month: string;
  spentMicros: number;
  spentUsd: number;
}

/** What `createInstall` needs. Everything but the id is for the operator's eyes. */
export interface NewInstall {
  installId: string;
  /** Hash of the enrolling IP — never the address itself. */
  createdIpHash?: string;
  /** Self-reported client string, e.g. `astral-desktop/0.4.1 macos`. Untrusted. */
  client?: string;
  /** Ed25519 public key, base64url (32 raw bytes). Absent for legacy installs. */
  publicKey?: string;
  /** Validated app version (see install/client-info.ts), or absent. */
  appVersion?: string | null;
  /** OS family, or absent. */
  os?: "macos" | "windows" | "linux" | null;
}

/** A row of `installs`, in SQLite's own column names. */
export interface InstallRow {
  install_id: string;
  created_at: number;
  created_ip_hash: string;
  client: string;
  token_issued_at: number;
  last_seen_at: number;
  request_count: number;
  revoked_at: number | null;
  revoked_reason: string | null;
  /** base64url Ed25519 public key, or null for an install enrolled without one. */
  public_key: string | null;
  app_version?: string | null;
  os?: string | null;
}

/** What the admin panel gets of an install: no address hash, no client string. */
export interface AdminInstallRow {
  install_id: string;
  created_at: number;
  last_seen_at: number;
  app_version: string | null;
  os: string | null;
  revoked: boolean;
}

export interface InstallSummary {
  total: number;
  active_7d: number;
  active_30d: number;
  revoked: number;
  by_version: { version: string; active_30d: number }[];
  by_os: { os: string; active_30d: number }[];
}

const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h

export class MeteringStore {
  private readonly db: Database;
  private readonly retainDeviceDays: number;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: MeteringStoreOptions) {
    this.retainDeviceDays = opts.retainDeviceDays ?? 3;

    if (opts.path !== ":memory:") {
      // The default path is ./data/metering.sqlite — the directory will not
      // exist on a fresh host, and SQLite will not create it for us.
      mkdirSync(dirname(opts.path), { recursive: true });
    }

    this.db = new Database(opts.path, { create: true });

    // WAL: concurrent readers (the /v1/quota route) never block the writer.
    // synchronous=FULL: fsync per commit. Slower than NORMAL, but the whole
    // point of this table is that it survives an unclean restart.
    if (opts.path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
    }
    this.db.exec("PRAGMA busy_timeout = 5000");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS monthly_spend (
        month       TEXT    PRIMARY KEY,
        spend_micros INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS device_usage (
        device_key TEXT    NOT NULL,
        day        TEXT    NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (device_key, day)
      );
    `);
    // Lookups are always (device_key, day) — served by the primary key — but
    // the cleanup sweep scans by day alone, so it gets its own index.
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_device_usage_day ON device_usage(day);`);

    /*
     * One row per enrolled install.
     *
     * `created_ip_hash` is a hash, never the address. The operator's real need
     * is "did these forty installs come from one place?", which a stable hash
     * answers; keeping the address itself would mean this file holds personal
     * data for a question nobody asks. The hashing happens in the caller so this
     * module stays free of config (it needs a secret salt) — see
     * `routes/install.ts`.
     *
     * Revoked rows are never pruned. Dropping one would turn its live
     * credential from "revoked" back into "unknown" — both are refused, so it
     * would still be safe, but the operator would lose the record of why.
     */
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS installs (
        install_id      TEXT    PRIMARY KEY,
        created_at      INTEGER NOT NULL,
        created_ip_hash TEXT    NOT NULL DEFAULT '',
        client          TEXT    NOT NULL DEFAULT '',
        token_issued_at INTEGER NOT NULL DEFAULT 0,
        last_seen_at    INTEGER NOT NULL DEFAULT 0,
        request_count   INTEGER NOT NULL DEFAULT 0,
        revoked_at      INTEGER,
        revoked_reason  TEXT
      );
    `);
    // Databases created before install keys existed lack the column.
    const installCols = this.db
      .query<{ name: string }, []>("PRAGMA table_info(installs)")
      .all()
      .map((c) => c.name);
    if (!installCols.includes("public_key")) {
      this.db.exec(`ALTER TABLE installs ADD COLUMN public_key TEXT;`);
    }
    if (!installCols.includes("app_version")) {
      this.db.exec(`ALTER TABLE installs ADD COLUMN app_version TEXT;`);
    }
    if (!installCols.includes("os")) {
      this.db.exec(`ALTER TABLE installs ADD COLUMN os TEXT;`);
    }
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_installs_created ON installs(created_at);`);
    this.db.exec(
      `CREATE INDEX IF NOT EXISTS idx_installs_ip_hash ON installs(created_ip_hash);`
    );
    // Enrolment looks a key up to refuse one that belongs to a revoked install.
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_installs_public_key ON installs(public_key);`);

    if (opts.autoCleanup !== false) {
      this.cleanupTimer = setInterval(() => {
        try {
          this.cleanupOldDeviceRows();
        } catch (e) {
          console.warn("[metering] device_usage cleanup failed:", e);
        }
      }, CLEANUP_INTERVAL_MS);
      if (typeof this.cleanupTimer === "object" && "unref" in this.cleanupTimer) {
        this.cleanupTimer.unref();
      }
    }
  }

  /* ── Monthly spend ───────────────────────────────────────────────── */

  private ensureMonth(month: string): void {
    this.db
      .query("INSERT OR IGNORE INTO monthly_spend (month, spend_micros, updated_at) VALUES (?, 0, ?)")
      .run(month, Date.now());
  }

  /** Month total in micro-USD. Never throws; a missing row reads as 0. */
  spentMicros(now: Date = new Date()): number {
    const row = this.db
      .query<{ spend_micros: number }, [string]>(
        "SELECT spend_micros FROM monthly_spend WHERE month = ?"
      )
      .get(utcMonth(now));
    return row?.spend_micros ?? 0;
  }

  /** Month snapshot for the observability route. */
  monthSnapshot(now: Date = new Date()): MonthSnapshot {
    const micros = this.spentMicros(now);
    return { month: utcMonth(now), spentMicros: micros, spentUsd: microsToUsd(micros) };
  }

  /**
   * Conditionally add `micros` to the month, but ONLY if the result stays at
   * or below `ceilingMicros`. Atomic: the guard lives in the WHERE clause of
   * the same UPDATE that performs the increment.
   *
   * Used for two things:
   *   - the admission-time reservation (the concurrency guard), and
   *   - as the hard ceiling backstop inside the provider chokepoint.
   */
  tryAddSpend(micros: number, ceilingMicros: number, now: Date = new Date()): ReserveResult {
    const month = utcMonth(now);
    const amount = Math.max(0, Math.round(micros));
    this.ensureMonth(month);

    if (amount === 0) {
      const spent = this.spentMicros(now);
      return { ok: spent <= ceilingMicros, spentMicros: spent };
    }

    // Named parameters because `$amount` appears twice (once in the SET, once
    // in the guard) — they must be the same value or the ceiling is not a
    // ceiling.
    const row = this.db
      .query<
        { spend_micros: number },
        { $amount: number; $now: number; $month: string; $ceiling: number }
      >(
        `UPDATE monthly_spend
            SET spend_micros = spend_micros + $amount, updated_at = $now
          WHERE month = $month AND spend_micros + $amount <= $ceiling
        RETURNING spend_micros`
      )
      .get({ $amount: amount, $now: Date.now(), $month: month, $ceiling: ceilingMicros });

    if (row) return { ok: true, spentMicros: row.spend_micros };
    return { ok: false, spentMicros: this.spentMicros(now) };
  }

  /**
   * Unconditionally add real, already-incurred cost to the month.
   *
   * This is the authoritative accounting path and must never be skipped or
   * made conditional: the money has already left the operator's account by the
   * time we get here. Going over the ceiling is recorded honestly; admission
   * control is what stops the NEXT request.
   */
  addSpend(micros: number, now: Date = new Date()): number {
    const month = utcMonth(now);
    const amount = Math.round(micros);
    if (amount === 0) return this.spentMicros(now);
    this.ensureMonth(month);
    const row = this.db
      .query<{ spend_micros: number }, [number, number, string]>(
        `UPDATE monthly_spend
            SET spend_micros = MAX(0, spend_micros + ?), updated_at = ?
          WHERE month = ?
        RETURNING spend_micros`
      )
      .get(amount, Date.now(), month);
    return row?.spend_micros ?? 0;
  }

  /** Release a previously-reserved amount (refund). Floored at zero. */
  releaseSpend(micros: number, now: Date = new Date()): number {
    return this.addSpend(-Math.max(0, Math.round(micros)), now);
  }

  /* ── Per-device daily counters ───────────────────────────────────── */

  /** Requests this device has made today (UTC). */
  deviceCount(deviceKey: string, now: Date = new Date()): number {
    const row = this.db
      .query<{ count: number }, [string, string]>(
        "SELECT count FROM device_usage WHERE device_key = ? AND day = ?"
      )
      .get(deviceKey, utcDay(now));
    return row?.count ?? 0;
  }

  /**
   * Atomically consume one unit of the device's daily allowance.
   * Returns ok=false (and leaves the counter untouched) when the device has
   * already used `limit` requests today.
   *
   * The row is keyed on (device_key, UTC day), so the counter rolls over on
   * its own at 00:00 UTC — there is no reset job to miss.
   */
  tryConsumeDevice(deviceKey: string, limit: number, now: Date = new Date()): DeviceResult {
    const day = utcDay(now);
    // One transaction: the INSERT OR IGNORE and the conditional UPDATE commit
    // (or fail) together, so a crash between them cannot leave a zero row and
    // the pair costs one fsync instead of two.
    const consume = this.db.transaction((): { count: number } | null => {
      this.db
        .query("INSERT OR IGNORE INTO device_usage (device_key, day, count, updated_at) VALUES (?, ?, 0, ?)")
        .run(deviceKey, day, Date.now());

      return this.db
        .query<{ count: number }, [number, string, string, number]>(
          `UPDATE device_usage
              SET count = count + 1, updated_at = ?
            WHERE device_key = ? AND day = ? AND count < ?
          RETURNING count`
        )
        .get(Date.now(), deviceKey, day, limit);
    });
    const row = consume();

    if (row) return { ok: true, count: row.count };
    return { ok: false, count: this.deviceCount(deviceKey, now) };
  }

  /**
   * Give one unit of a daily allowance back.
   *
   * Needed because admission consumes several counters in sequence and a later
   * one can still refuse: without this, a request stopped by the per-address
   * ceiling would silently burn one of the user's own daily requests. Floored at
   * zero, so a stray refund cannot manufacture allowance.
   */
  releaseDevice(deviceKey: string, now: Date = new Date()): number {
    const row = this.db
      .query<{ count: number }, [number, string, string]>(
        `UPDATE device_usage
            SET count = MAX(0, count - 1), updated_at = ?
          WHERE device_key = ? AND day = ?
        RETURNING count`
      )
      .get(Date.now(), deviceKey, utcDay(now));
    return row?.count ?? 0;
  }

  /* ── Installs ────────────────────────────────────────────────────── */

  /**
   * Record a newly enrolled install.
   *
   * `INSERT OR IGNORE` rather than a plain INSERT only so a retried enrolment
   * with a re-used id cannot 500; ids come from the gateway's own CSPRNG, so a
   * collision is not a real case.
   */
  createInstall(row: NewInstall, now: Date = new Date()): void {
    const ts = now.getTime();
    this.db
      .query(
        `INSERT OR IGNORE INTO installs
           (install_id, created_at, created_ip_hash, client, token_issued_at, last_seen_at, request_count, public_key, app_version, os)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        row.installId, ts, row.createdIpHash ?? "", row.client ?? "", ts, ts,
        row.publicKey ?? null, row.appVersion ?? null, row.os ?? null
      );
  }

  /**
   * Record the app version and OS family an install reported. A null half keeps
   * what is stored, so a partial or invalid report never erases a known value.
   */
  setInstallClientInfo(installId: string, info: { appVersion: string | null; os: string | null }): void {
    if (!info.appVersion && !info.os) return;
    this.db
      .query(
        `UPDATE installs SET app_version = COALESCE(?, app_version), os = COALESCE(?, os)
          WHERE install_id = ?`
      )
      .run(info.appVersion, info.os, installId);
  }

  /** Counts for the admin panel. "Active" = seen in the window and not revoked. */
  installSummary(now: Date = new Date()): InstallSummary {
    const t = now.getTime();
    const d7 = t - 7 * 86_400_000;
    const d30 = t - 30 * 86_400_000;
    const row = this.db
      .query<{ total: number; revoked: number; a7: number; a30: number }, [number, number]>(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(revoked_at IS NOT NULL), 0) AS revoked,
                COALESCE(SUM(revoked_at IS NULL AND last_seen_at >= ?), 0) AS a7,
                COALESCE(SUM(revoked_at IS NULL AND last_seen_at >= ?), 0) AS a30
           FROM installs`
      )
      .get(d7, d30);
    const by = (col: "app_version" | "os") =>
      this.db
        .query<{ k: string; n: number }, [number]>(
          `SELECT COALESCE(${col}, 'unknown') AS k, COUNT(*) AS n FROM installs
            WHERE revoked_at IS NULL AND last_seen_at >= ?
            GROUP BY k ORDER BY n DESC, k ASC`
        )
        .all(d30);
    return {
      total: row?.total ?? 0,
      active_7d: row?.a7 ?? 0,
      active_30d: row?.a30 ?? 0,
      revoked: row?.revoked ?? 0,
      // Self-reported, so unbounded: the top 20 by active_30d, the rest summed as "other".
      by_version: (() => {
        const all = by("app_version").map((r) => ({ version: r.k, active_30d: r.n }));
        if (all.length <= 20) return all;
        const rest = all.slice(20).reduce((n, r) => n + r.active_30d, 0);
        return [...all.slice(0, 20), { version: "other", active_30d: rest }];
      })(),
      by_os: by("os").map((r) => ({ os: r.k, active_30d: r.n })),
    };
  }

  /**
   * Newest enrolments first, keyset-paged by (created_at, install_id). `after`
   * is the last row of the previous page.
   */
  listInstalls(opts: {
    status: "active" | "revoked" | "all";
    limit: number;
    after?: { createdAt: number; installId: string } | null;
  }): { items: AdminInstallRow[]; hasMore: boolean } {
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit)));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.status === "active") where.push("revoked_at IS NULL");
    if (opts.status === "revoked") where.push("revoked_at IS NOT NULL");
    if (opts.after) {
      where.push("(created_at < ? OR (created_at = ? AND install_id < ?))");
      params.push(opts.after.createdAt, opts.after.createdAt, opts.after.installId);
    }
    const rows = this.db
      .query<InstallRow, (string | number)[]>(
        `SELECT install_id, created_at, last_seen_at, revoked_at, app_version, os
           FROM installs ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY created_at DESC, install_id DESC LIMIT ?`
      )
      .all(...params, limit + 1);
    return {
      hasMore: rows.length > limit,
      items: rows.slice(0, limit).map((r) => ({
        install_id: r.install_id,
        created_at: r.created_at,
        last_seen_at: r.last_seen_at,
        app_version: r.app_version ?? null,
        os: r.os ?? null,
        revoked: r.revoked_at !== null,
      })),
    };
  }

  /** The install row, or null when the gateway has no record of that id. */
  getInstall(installId: string): InstallRow | null {
    const row = this.db
      .query<InstallRow, [string]>(
        `SELECT install_id, created_at, created_ip_hash, client, token_issued_at,
                last_seen_at, request_count, revoked_at, revoked_reason, public_key
           FROM installs WHERE install_id = ?`
      )
      .get(installId);
    return row ?? null;
  }

  /** Note that this install just made a paid request. */
  touchInstall(installId: string, now: Date = new Date()): void {
    this.db
      .query(
        `UPDATE installs
            SET last_seen_at = ?, request_count = request_count + 1
          WHERE install_id = ?`
      )
      .run(now.getTime(), installId);
  }

  /** Record a freshly rotated credential. */
  noteTokenIssued(installId: string, now: Date = new Date()): void {
    this.db
      .query("UPDATE installs SET token_issued_at = ? WHERE install_id = ?")
      .run(now.getTime(), installId);
  }

  /**
   * Cut this install off. Idempotent, and returns false for an id the gateway
   * never issued — so the operator can tell "done" from "you typed it wrong".
   *
   * `revoked_at` is only set on the first call, so the record keeps the moment
   * the decision was actually made.
   */
  revokeInstall(installId: string, reason: string, now: Date = new Date()): boolean {
    const row = this.db
      .query<{ install_id: string }, [number, string, string]>(
        `UPDATE installs
            SET revoked_at = COALESCE(revoked_at, ?), revoked_reason = COALESCE(revoked_reason, ?)
          WHERE install_id = ?
        RETURNING install_id`
      )
      .get(now.getTime(), reason, installId);
    return row !== null;
  }

  /**
   * Does this Ed25519 public key belong to a revoked install? Enrolment refuses
   * such a key, so revocation cannot be undone by enrolling the same key again.
   */
  isPublicKeyRevoked(publicKey: string): boolean {
    const row = this.db
      .query<{ one: number }, [string]>(
        `SELECT 1 AS one FROM installs WHERE public_key = ? AND revoked_at IS NOT NULL LIMIT 1`
      )
      .get(publicKey);
    return row !== null;
  }

  /** Undo a revocation, for the case where the operator cut off the wrong id. */
  restoreInstall(installId: string): boolean {
    const row = this.db
      .query<{ install_id: string }, [string]>(
        `UPDATE installs SET revoked_at = NULL, revoked_reason = NULL
          WHERE install_id = ? RETURNING install_id`
      )
      .get(installId);
    return row !== null;
  }

  /**
   * Busiest installs first, so the operator looking for an abuser finds it at
   * the top rather than paging through a month of quiet ones.
   */
  recentInstalls(limit = 50): InstallRow[] {
    const bounded = Math.max(1, Math.min(500, Math.floor(limit)));
    return this.db
      .query<InstallRow, [number]>(
        `SELECT install_id, created_at, created_ip_hash, client, token_issued_at,
                last_seen_at, request_count, revoked_at, revoked_reason, public_key
           FROM installs
          ORDER BY request_count DESC, created_at DESC
          LIMIT ?`
      )
      .all(bounded);
  }

  /** How many installs exist, and how many of those are cut off. */
  installCounts(): { total: number; revoked: number } {
    const row = this.db
      .query<{ total: number; revoked: number }, []>(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN revoked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS revoked
           FROM installs`
      )
      .get();
    return { total: row?.total ?? 0, revoked: row?.revoked ?? 0 };
  }

  /**
   * Drop installs that were never used again and whose credential is long dead.
   * Revoked rows stay (see the schema comment); anything still in use is kept by
   * the `last_seen_at` guard.
   */
  cleanupStaleInstalls(olderThanMs: number, now: Date = new Date()): number {
    const cutoff = now.getTime() - Math.max(0, olderThanMs);
    const res = this.db
      .query("DELETE FROM installs WHERE revoked_at IS NULL AND last_seen_at < ? AND created_at < ?")
      .run(cutoff, cutoff);
    return Number(res.changes ?? 0);
  }

  /* ── Maintenance ─────────────────────────────────────────────────── */

  /**
   * Drop device rows older than the retention window so the table cannot grow
   * without bound (one row per device per day, forever, otherwise).
   * Monthly spend rows are tiny (12/year) and are never deleted.
   */
  cleanupOldDeviceRows(now: Date = new Date()): number {
    const cutoff = utcDay(new Date(now.getTime() - this.retainDeviceDays * 86_400_000));
    const res = this.db.query("DELETE FROM device_usage WHERE day < ?").run(cutoff);
    return Number(res.changes ?? 0);
  }

  close(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    this.db.close();
  }
}
