/** Sample API answers: used by the dev mock server and the tests, never bundled in production. */
import type {
  DayRow, Health, InstallItem, InstallsSummary, ReportDetail, ReportGroups, Stats,
} from "./api";
import { daysAgo } from "./format";

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

export function fixtureStats(from?: string, to?: string, now = new Date(NOW)): Stats {
  const by_day: DayRow[] = [];
  for (let i = 0; i < 30; i++) {
    const day = daysAgo(i, now);
    by_day.push({ day, kind: "check", hits: 40 + ((i * 7) % 13) });
    by_day.push({ day, kind: "download", hits: 8 + ((i * 5) % 9) });
    if (i % 3 === 0) by_day.push({ day, kind: "update", hits: 4 + (i % 4) });
  }
  const rows = (kind: "download" | "check", k: number) =>
    [
      ["macos-arm64", 5], ["macos-x64", 2], ["windows-msi", 1], ["windows-nsis", 3],
      ["linux-appimage", 1], ["linux-deb", 1], ["unknown", 0],
    ].map(([platform, w]) => ({ platform: platform as string, kind, hits: (w as number) * k }));
  return {
    from: from ?? null,
    to: to ?? null,
    by_platform: [...rows("download", 20), ...rows("check", 90)].filter((r) => r.hits > 0),
    by_version: [
      { version: "v0.2.9", kind: "download", hits: 31 },
      { version: "v0.2.10", kind: "download", hits: 120 },
      { version: "v0.2.10", kind: "check", hits: 800 },
      { version: "v0.2.12", kind: "download", hits: 64 },
      { version: "-", kind: "check", hits: 12 },
    ],
    by_day,
  };
}

const fp = (c: string) => c.repeat(64);

export const fixtureGroups: ReportGroups = {
  truncated: false,
  groups: [
    {
      fingerprint: fp("a"), kind: "crash", title: "panic in devmcp engine: index out of bounds",
      count: 14, installs: 6, first_ts: NOW - 5 * 86_400_000, last_ts: NOW - 3_600_000,
      versions: [{ version: "0.2.12", count: 10 }, { version: "0.2.10", count: 4 }],
      os: [{ os: "macos", count: 9 }, { os: "linux", count: 5 }], sample_id: "rep_fixture_0001",
    },
    {
      fingerprint: fp("b"), kind: "error", title: "uadp fetch failed: timeout",
      count: 3, installs: 3, first_ts: "2026-12-01T09:30:00Z", last_ts: "2026-12-03T18:00:00Z",
      versions: [{ version: "0.2.12", count: 3 }], os: [{ os: "windows", count: 3 }],
      sample_id: "rep_fixture_0002",
    },
    {
      fingerprint: fp("c"), kind: "abnormal_exit", title: "abnormal exit after sleep",
      count: 1, installs: 1, first_ts: "2026-11-20T08:00:00Z", last_ts: "2026-11-20T08:00:00Z",
      versions: [{ version: "0.2.10", count: 1 }], os: [{ os: "macos", count: 1 }],
      sample_id: "rep_fixture_0003",
    },
  ],
};

export const fixtureReport: ReportDetail = {
  schema: "astral-report/1",
  kind: "crash",
  fingerprint: fp("a"),
  app_version: "0.2.12",
  os: "macos",
  os_version: "15.1",
  arch: "aarch64",
  session_id: "sess_fixture",
  occurred_at: "2026-12-04T10:58:00Z",
  summary: "panic in devmcp engine: index out of bounds",
  events: [
    { ts: "2026-12-04T10:57:59Z", level: "ERROR", target: "devmcp::engine", message: "index out of bounds: the len is 2 but the index is 5" },
  ],
  mcp: null,
  note: null,
};

export const fixtureSummary: InstallsSummary = {
  total: 412, active_7d: 131, active_30d: 268, revoked: 3,
  by_version: [{ version: "0.2.12", active_30d: 140 }, { version: "0.2.10", active_30d: 98 }, { version: "0.2.9", active_30d: 30 }],
  by_os: [{ os: "macos", active_30d: 170 }, { os: "windows", active_30d: 60 }, { os: "linux", active_30d: 38 }],
  generated_ts: NOW,
};

export function fixtureInstalls(status: string, cursor: string | null): { items: InstallItem[]; next_cursor: string | null } {
  const page = cursor ? Number(cursor) : 0;
  const all: InstallItem[] = Array.from({ length: 45 }, (_, i) => ({
    install_id: `inst_fixture_${String(i).padStart(4, "0")}`,
    created_at: NOW - (i + 10) * 86_400_000,
    last_seen_at: i % 2 ? NOW - i * 3_600_000 : new Date(NOW - i * 3_600_000).toISOString(),
    app_version: i % 5 ? "0.2.12" : "0.2.10",
    os: ["macos", "windows", "linux"][i % 3],
    revoked: i % 15 === 14,
  }));
  const filtered = all.filter((x) => status === "all" || (status === "revoked") === x.revoked);
  const items = filtered.slice(page * 20, page * 20 + 20);
  return { items, next_cursor: (page + 1) * 20 < filtered.length ? String(page + 1) : null };
}

export const fixtureHealth: Health = {
  ts: NOW,
  checks: [
    { name: "Gateway", url: "https://gateway.example.test/health", ok: true, status: 200, ms: 112 },
    { name: "Sentinel", url: "https://sentinel.example.test/health", ok: true, status: 200, ms: 98 },
    { name: "Downloads", url: "https://downloads.example.test/latest.json", ok: false, status: 503, ms: 2003, detail: "upstream unavailable" },
  ],
};
