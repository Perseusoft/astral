import type { D1Like } from "./env";
import type { CountEvent } from "./classify";

export const UPSERT_SQL =
  "INSERT INTO daily_counts (day, kind, platform, version, hits) VALUES (?, ?, ?, ?, 1) " +
  "ON CONFLICT (day, kind, platform, version) DO UPDATE SET hits = hits + 1";

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function record(db: D1Like, event: CountEvent, now: Date = new Date()): Promise<void> {
  await db
    .prepare(UPSERT_SQL)
    .bind(utcDay(now), event.kind, event.platform, event.version)
    .run();
}
