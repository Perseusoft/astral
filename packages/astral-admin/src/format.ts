import type { Ts } from "./api";

/** Numbers are unix ms, strings are ISO. Null when it is neither or not a date. */
export function toDate(v: Ts | null | undefined): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "2026-12-04 13:05" (UTC by default, so two admins read the same time). */
export function formatTs(v: Ts | null | undefined, timeZone = "UTC"): string {
  const d = toDate(v);
  if (!d) return "-";
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}`;
}

/** YYYY-MM-DD of a date in UTC. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** The day `n` days before `from` (UTC), as YYYY-MM-DD. */
export function daysAgo(n: number, from: Date = new Date()): string {
  return isoDay(new Date(from.getTime() - n * 86_400_000));
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}
