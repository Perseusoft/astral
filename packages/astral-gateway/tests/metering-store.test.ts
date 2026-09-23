/**
 * Focused tests for the durable spend + quota store.
 *
 * The property under test is the operator's wallet: it must be impossible for
 * the month's accumulated spend to exceed the configured ceiling, and the
 * accumulated total must survive a process restart.
 *
 * No provider is contacted anywhere in this file — the store is pure SQLite.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MeteringStore,
  budgetToMicros,
  microsToUsd,
  usdToMicros,
  utcDay,
  utcMonth,
} from "../src/metering/store.js";

const tmpDirs: string[] = [];
const openStores: MeteringStore[] = [];

function memStore(): MeteringStore {
  const s = new MeteringStore({ path: ":memory:", autoCleanup: false });
  openStores.push(s);
  return s;
}

/** A real on-disk database, inside a throwaway directory. */
function diskPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "astral-metering-"));
  tmpDirs.push(dir);
  // Deliberately one level deeper than the temp dir so we also exercise the
  // "create the parent directory" path used by the ./data default.
  return join(dir, "nested", "metering.sqlite");
}

afterEach(() => {
  while (openStores.length) openStores.pop()!.close();
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

/* ────────────────────────────────────────────────────────────────── */

describe("micro-USD conversion", () => {
  it("rounds cost UP so fractions are never silently dropped", () => {
    // $0.0000004 is below one micro-dollar. Rounding down would make a
    // sufficiently cheap-per-call provider free forever.
    expect(usdToMicros(0.0000004)).toBe(1);
    expect(usdToMicros(0.000001)).toBe(1);
    expect(usdToMicros(1.5)).toBe(1_500_000);
    expect(usdToMicros(0)).toBe(0);
    expect(usdToMicros(-5)).toBe(0);
    expect(usdToMicros(NaN)).toBe(0);
  });

  it("rounds the ceiling DOWN so we stop early rather than late", () => {
    expect(budgetToMicros(40)).toBe(40_000_000);
    expect(budgetToMicros(0)).toBe(0);
  });

  it("round-trips whole dollars", () => {
    expect(microsToUsd(40_000_000)).toBe(40);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("monthly accumulation", () => {
  it("accumulates cost across many simulated LLM calls", () => {
    const store = memStore();

    // 250 calls at $0.004 each = $1.00 exactly.
    for (let i = 0; i < 250; i++) store.addSpend(usdToMicros(0.004));

    expect(store.spentMicros()).toBe(1_000_000);
    expect(store.monthSnapshot().spentUsd).toBe(1);
  });

  it("adds every call rather than overwriting — a multi-call request pays for all of them", () => {
    const store = memStore();
    // One agent request that made 4 LLM calls of differing size.
    for (const usd of [0.0021, 0.0008, 0.0013, 0.0044]) store.addSpend(usdToMicros(usd));
    expect(store.spentMicros()).toBe(2100 + 800 + 1300 + 4400);
  });

  it("keeps months separate", () => {
    const store = memStore();
    const jan = new Date("2026-01-15T10:00:00.000Z");
    const feb = new Date("2026-02-01T00:00:00.000Z");

    store.addSpend(5_000_000, jan);
    store.addSpend(2_000_000, feb);

    expect(store.spentMicros(jan)).toBe(5_000_000);
    expect(store.spentMicros(feb)).toBe(2_000_000);
    expect(utcMonth(jan)).toBe("2026-01");
    expect(utcMonth(feb)).toBe("2026-02");
  });

  it("never lets a refund drive the month negative", () => {
    const store = memStore();
    store.addSpend(1000);
    store.releaseSpend(5000);
    expect(store.spentMicros()).toBe(0);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("ceiling enforcement at the boundary", () => {
  const CEILING = budgetToMicros(1); // $1.00 => 1_000_000 micros

  it("admits spend up to and including the ceiling, and refuses the next micro", () => {
    const store = memStore();

    // Land exactly one micro-dollar short of the ceiling.
    expect(store.tryAddSpend(CEILING - 1, CEILING).ok).toBe(true);
    expect(store.spentMicros()).toBe(999_999);

    // The micro that lands exactly ON the ceiling is allowed.
    const onBoundary = store.tryAddSpend(1, CEILING);
    expect(onBoundary.ok).toBe(true);
    expect(onBoundary.spentMicros).toBe(CEILING);

    // The very next one is not, and it must not mutate the total.
    const over = store.tryAddSpend(1, CEILING);
    expect(over.ok).toBe(false);
    expect(over.spentMicros).toBe(CEILING);
    expect(store.spentMicros()).toBe(CEILING);
  });

  it("refuses an amount that would straddle the ceiling, leaving the total untouched", () => {
    const store = memStore();
    store.tryAddSpend(900_000, CEILING);

    // 200_000 would take us to 1_100_000 — rejected wholesale, not partially
    // applied. A partial application would be the classic overspend bug.
    expect(store.tryAddSpend(200_000, CEILING).ok).toBe(false);
    expect(store.spentMicros()).toBe(900_000);

    // …but an amount that fits exactly still goes through.
    expect(store.tryAddSpend(100_000, CEILING).ok).toBe(true);
    expect(store.spentMicros()).toBe(CEILING);
  });

  it("holds the ceiling under a burst of concurrent reservations", () => {
    const store = memStore();
    // 100 "requests" each reserving 1/10th of the budget. Only 10 can fit.
    const reserve = CEILING / 10;
    let admitted = 0;
    for (let i = 0; i < 100; i++) {
      if (store.tryAddSpend(reserve, CEILING).ok) admitted++;
    }
    expect(admitted).toBe(10);
    expect(store.spentMicros()).toBe(CEILING);
    expect(store.spentMicros()).toBeLessThanOrEqual(CEILING);
  });

  it("releasing a reservation frees exactly that much headroom and no more", () => {
    const store = memStore();
    expect(store.tryAddSpend(CEILING, CEILING).ok).toBe(true);
    expect(store.tryAddSpend(1, CEILING).ok).toBe(false);

    store.releaseSpend(100);
    expect(store.tryAddSpend(100, CEILING).ok).toBe(true);
    expect(store.tryAddSpend(1, CEILING).ok).toBe(false);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("per-device daily counters", () => {
  const DAY_1 = new Date("2026-03-10T23:59:59.000Z");
  const DAY_2 = new Date("2026-03-11T00:00:01.000Z");

  it("consumes the allowance and then refuses", () => {
    const store = memStore();
    const key = "dev:11111111-1111-4111-8111-111111111111";

    for (let i = 1; i <= 3; i++) {
      const r = store.tryConsumeDevice(key, 3, DAY_1);
      expect(r.ok).toBe(true);
      expect(r.count).toBe(i);
    }

    const denied = store.tryConsumeDevice(key, 3, DAY_1);
    expect(denied.ok).toBe(false);
    expect(denied.count).toBe(3); // counter not inflated by the refusal
    expect(store.deviceCount(key, DAY_1)).toBe(3);
  });

  it("rolls over across a UTC day change without any reset job", () => {
    const store = memStore();
    const key = "dev:22222222-2222-4222-9222-222222222222";

    // Burn the whole allowance one second before midnight UTC.
    store.tryConsumeDevice(key, 2, DAY_1);
    store.tryConsumeDevice(key, 2, DAY_1);
    expect(store.tryConsumeDevice(key, 2, DAY_1).ok).toBe(false);

    expect(utcDay(DAY_1)).toBe("2026-03-10");
    expect(utcDay(DAY_2)).toBe("2026-03-11");

    // One second later it is a new UTC day: fresh allowance, and yesterday's
    // count is still on record.
    const next = store.tryConsumeDevice(key, 2, DAY_2);
    expect(next.ok).toBe(true);
    expect(next.count).toBe(1);
    expect(store.deviceCount(key, DAY_1)).toBe(2);
    expect(store.deviceCount(key, DAY_2)).toBe(1);
  });

  it("keeps devices isolated from each other", () => {
    const store = memStore();
    const a = "dev:33333333-3333-4333-a333-333333333333";
    const b = "ip:203.0.113.7";

    store.tryConsumeDevice(a, 1, DAY_1);
    expect(store.tryConsumeDevice(a, 1, DAY_1).ok).toBe(false);
    // A different key (here, the anonymous IP fallback) has its own bucket.
    expect(store.tryConsumeDevice(b, 1, DAY_1).ok).toBe(true);
  });

  it("a zero limit refuses everything", () => {
    const store = memStore();
    expect(store.tryConsumeDevice("dev:x", 0, DAY_1).ok).toBe(false);
  });

  it("cleanup drops rows outside the retention window and keeps recent ones", () => {
    const store = new MeteringStore({
      path: ":memory:",
      autoCleanup: false,
      retainDeviceDays: 3,
    });
    openStores.push(store);

    const today = new Date("2026-03-20T12:00:00.000Z");
    const old = new Date("2026-03-01T12:00:00.000Z");

    store.tryConsumeDevice("dev:old", 10, old);
    store.tryConsumeDevice("dev:new", 10, today);

    const removed = store.cleanupOldDeviceRows(today);
    expect(removed).toBe(1);
    expect(store.deviceCount("dev:old", old)).toBe(0);
    expect(store.deviceCount("dev:new", today)).toBe(1);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("durability across a restart", () => {
  it("reopening the database preserves the month total", () => {
    const path = diskPath();

    const first = new MeteringStore({ path, autoCleanup: false });
    for (let i = 0; i < 37; i++) first.addSpend(usdToMicros(0.0123));
    const beforeRestart = first.spentMicros();
    expect(beforeRestart).toBe(37 * 12_300);
    // Simulate a process exit.
    first.close();

    // Fresh process, same file.
    const second = new MeteringStore({ path, autoCleanup: false });
    openStores.push(second);
    expect(second.spentMicros()).toBe(beforeRestart);

    // And the ceiling is still enforced against the restored total.
    const ceiling = beforeRestart + 500;
    expect(second.tryAddSpend(500, ceiling).ok).toBe(true);
    expect(second.tryAddSpend(1, ceiling).ok).toBe(false);
  });

  it("preserves device counters across a restart too", () => {
    const path = diskPath();
    const day = new Date("2026-04-02T08:00:00.000Z");

    const first = new MeteringStore({ path, autoCleanup: false });
    first.tryConsumeDevice("dev:abc", 5, day);
    first.tryConsumeDevice("dev:abc", 5, day);
    first.close();

    const second = new MeteringStore({ path, autoCleanup: false });
    openStores.push(second);
    expect(second.deviceCount("dev:abc", day)).toBe(2);
    // A restart must not hand the device a fresh allowance.
    expect(second.tryConsumeDevice("dev:abc", 2, day).ok).toBe(false);
  });

  it("creates the parent directory when it does not exist", () => {
    const path = diskPath(); // includes a ./nested segment that does not exist
    const store = new MeteringStore({ path, autoCleanup: false });
    openStores.push(store);
    store.addSpend(1);
    expect(store.spentMicros()).toBe(1);
  });
});
