import { describe, expect, it } from "vitest";
import { daysAgo, formatTs, toDate } from "./format";

describe("timestamps", () => {
  it("reads numbers as unix ms and strings as ISO", () => {
    const ms = Date.UTC(2026, 11, 4, 13, 5);
    expect(formatTs(ms)).toBe("2026-12-04 13:05");
    expect(formatTs("2026-12-04T13:05:00Z")).toBe("2026-12-04 13:05");
    expect(formatTs("2026-12-04T14:05:00+01:00")).toBe("2026-12-04 13:05");
  });
  it("shows a dash for missing or invalid values", () => {
    expect(formatTs(null)).toBe("-");
    expect(formatTs(undefined)).toBe("-");
    expect(formatTs("not a date")).toBe("-");
    expect(toDate("")).toBeNull();
  });
  it("counts days back in UTC", () => {
    expect(daysAgo(6, new Date("2026-12-04T10:00:00Z"))).toBe("2026-11-28");
  });
});
