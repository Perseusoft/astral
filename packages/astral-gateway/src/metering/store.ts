/**
 * Durable spend + quota store for the free (keyless) gateway tier.
 *
 * Two concerns, one SQLite file:
 *   1. `monthly_spend`  — accumulated real USD cost for the current UTC month.
 *   2. `device_usage`   — request count per device key per UTC day.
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
    this.db
      .query("INSERT OR IGNORE INTO device_usage (device_key, day, count, updated_at) VALUES (?, ?, 0, ?)")
      .run(deviceKey, day, Date.now());

    const row = this.db
      .query<{ count: number }, [number, string, string, number]>(
        `UPDATE device_usage
            SET count = count + 1, updated_at = ?
          WHERE device_key = ? AND day = ? AND count < ?
        RETURNING count`
      )
      .get(Date.now(), deviceKey, day, limit);

    if (row) return { ok: true, count: row.count };
    return { ok: false, count: this.deviceCount(deviceKey, now) };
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
