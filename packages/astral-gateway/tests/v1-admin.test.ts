/**
 * /v1/admin read routes (#176), install client info, and the either-token rule
 * on GET /v1/reports. Named `v1-…` like the other route suites. Tokens are fake
 * and built at runtime.
 */

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { Elysia } from "elysia";
import { mkdtempSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "astral-admin-test-"));
process.env.GATEWAY_REPORTS_DIR = dir;
const ADMIN = "a".repeat(40);
const REPORTS = "r".repeat(40);

const { adminRoutes } = await import("../src/routes/admin.js");
const { reportsRoutes } = await import("../src/routes/reports.js");
const { installRoutes } = await import("../src/routes/install.js");
const { tryReportStore, resetReportStore } = await import("../src/reports/store.js");
const { getMeteringStore } = await import("../src/metering/meter.js");
const { MeteringStore } = await import("../src/metering/store.js");
const { parseAppHeader, parseClientString } = await import("../src/install/client-info.js");

const app = new Elysia().use(adminRoutes).use(reportsRoutes).use(installRoutes);
const DAY = 86_400_000;

const call = (path: string, headers: Record<string, string> = {}) =>
  app.handle(new Request(`http://localhost${path}`, { headers }));
const asAdmin = (path: string) => call(path, { authorization: `Bearer ${ADMIN}` });

let n = 0;
const fp = (i: number) => i.toString(16).padStart(64, "0");
function report(fingerprint: string, over: Record<string, unknown> = {}) {
  return {
    schema: "astral-report/1", kind: "error", fingerprint, app_version: "0.2.1", os: "macos",
    os_version: "15.0-secretish", arch: "aarch64", session_id: `s${n++}`,
    occurred_at: "2026-01-01T00:00:00Z", summary: "boom", events: [], mcp: null, note: null, ...over,
  };
}

function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) { out.add(k); keysOf(x, out); }
  }
  return out;
}
const FORBIDDEN = ["ip", "ip_hash", "created_ip_hash", "os_version", "user_agent", "ua", "client"];

beforeEach(() => {
  delete process.env.GATEWAY_ADMIN_TOKEN;
  delete process.env.GATEWAY_REPORTS_ADMIN_TOKEN;
  delete process.env.GATEWAY_INSTALL_MODE;
  delete process.env.GATEWAY_SIG_MODE;
  delete process.env.GATEWAY_API_KEYS;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("admin guard", () => {
  const paths = ["/v1/admin/reports/groups", "/v1/admin/installs/summary", "/v1/admin/installs",
    "/v1/admin/reports/00000000-0000-4000-8000-000000000000"];
  it("404 when no token is configured, 401 when wrong, 200 when right", async () => {
    for (const p of paths.slice(0, 3)) {
      expect((await call(p)).status).toBe(404);
      process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
      expect((await call(p)).status).toBe(401);
      expect((await call(p, { authorization: `Bearer ${"b".repeat(40)}` })).status).toBe(401);
      expect((await asAdmin(p)).status).toBe(200);
      expect((await call(p, { "x-astral-admin-token": ADMIN })).status).toBe(200);
      delete process.env.GATEWAY_ADMIN_TOKEN;
    }
    expect((await call(paths[3]!)).status).toBe(404);
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    expect((await call(paths[3]!)).status).toBe(401);
    expect((await asAdmin(paths[3]!)).status).toBe(404); // right token, no such report
  });
  it("the reports-only token does not open the admin routes", async () => {
    process.env.GATEWAY_REPORTS_ADMIN_TOKEN = REPORTS;
    expect((await call("/v1/admin/installs", { authorization: `Bearer ${REPORTS}` })).status).toBe(404);
  });
});

describe("GET /v1/reports accepts either token", () => {
  it("each works only while it is 32+ characters", async () => {
    expect((await call("/v1/reports")).status).toBe(404);
    process.env.GATEWAY_REPORTS_ADMIN_TOKEN = REPORTS;
    expect((await call("/v1/reports", { authorization: `Bearer ${REPORTS}` })).status).toBe(200);
    expect((await call("/v1/reports", { authorization: `Bearer ${ADMIN}` })).status).toBe(401);
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    expect((await call("/v1/reports", { authorization: `Bearer ${ADMIN}` })).status).toBe(200);
    expect((await call("/v1/reports", { "x-astral-admin-token": ADMIN })).status).toBe(200);
    delete process.env.GATEWAY_REPORTS_ADMIN_TOKEN;
    expect((await call("/v1/reports", { authorization: `Bearer ${ADMIN}` })).status).toBe(200);
    expect((await call("/v1/reports", { authorization: `Bearer ${REPORTS}` })).status).toBe(401);
    process.env.GATEWAY_ADMIN_TOKEN = "short";
    expect((await call("/v1/reports", { authorization: "Bearer short" })).status).toBe(404);
  });
});

describe("GET /v1/admin/reports/groups", () => {
  it("groups by fingerprint with correct aggregates and no personal keys", async () => {
    resetReportStore();
    let t = Date.parse("2026-03-01T10:00:00Z");
    const { ReportStore } = await import("../src/reports/store.js");
    const gdir = mkdtempSync(join(tmpdir(), "astral-admin-groups-"));
    const store = new ReportStore(gdir, 30, () => t);
    store.submit("inst-a", report(fp(1), { app_version: "0.2.1", os: "macos", summary: "  disk   full\nnow " }) as any);
    t += 1000;
    store.submit("inst-a", report(fp(1)) as any); // duplicate: bump, count 2
    t += 1000;
    store.submit("inst-b", report(fp(1), { app_version: "0.2.2", os: "linux", summary: "  disk   full\nnow " }) as any);
    t += 1000;
    store.submit("inst-c", report(fp(2), { kind: "crash", summary: "x".repeat(300) }) as any);

    const { groups, truncated } = await store.groups({ limit: 10 });
    expect(truncated).toBe(false);
    expect(groups.map((g) => g.fingerprint)).toEqual([fp(2), fp(1)]); // last_ts desc
    const g1 = groups[1]!;
    expect(g1.count).toBe(3);
    expect(g1.installs).toBe(2);
    expect(g1.title).toBe("disk full now");
    expect(g1.versions).toEqual([{ version: "0.2.1", count: 2 }, { version: "0.2.2", count: 1 }]);
    expect(g1.os).toEqual([{ os: "linux", count: 1 }, { os: "macos", count: 2 }].sort((a, b) => b.count - a.count));
    expect(Date.parse(g1.first_ts)).toBe(Date.parse("2026-03-01T10:00:00Z"));
    expect(Date.parse(g1.last_ts)).toBe(Date.parse("2026-03-01T10:00:02Z"));
    expect(groups[0]!.title.length).toBe(140);
    expect(groups[0]!.kind).toBe("crash");
    expect(await store.groups({ limit: 1 })).toMatchObject({ truncated: true });
    expect((await store.groups({ kind: "crash", limit: 10 })).groups).toHaveLength(1);
    expect((await store.groups({ since: "2026-03-02", limit: 10 })).groups).toHaveLength(0);
    const keys = keysOf(groups);
    for (const k of FORBIDDEN) expect(keys.has(k)).toBe(false);
    rmSync(gdir, { recursive: true, force: true });
  });

  it("is served over HTTP, validates its query, and never leaks personal keys", async () => {
    resetReportStore();
    const s = tryReportStore()!;
    s.submit("inst-z", report(fp(9), { os_version: "SECRET-OS-STRING" }) as any);
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    const res = await asAdmin("/v1/admin/reports/groups");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("SECRET-OS-STRING");
    const body = JSON.parse(text);
    expect(body.groups.length).toBeGreaterThan(0);
    for (const k of FORBIDDEN) expect(keysOf(body).has(k)).toBe(false);
    expect((await asAdmin("/v1/admin/reports/groups?limit=501")).status).toBe(400);
    expect((await asAdmin("/v1/admin/reports/groups?kind=nope")).status).toBe(400);
    expect((await asAdmin("/v1/admin/reports/groups?since=yesterday")).status).toBe(400);

    const id = body.groups[0].sample_id;
    const one = await asAdmin(`/v1/admin/reports/${id}`);
    expect(one.status).toBe(200);
    const detail = await one.text();
    expect(detail).not.toContain("SECRET-OS-STRING");
    expect(JSON.parse(detail).id).toBe(id);
  });
});

describe("installs summary and list", () => {
  const seed = (s: InstanceType<typeof MeteringStore>, id: string, ageDays: number, info: { appVersion?: string; os?: "macos" | "windows" | "linux" }, revoked = false) => {
    const created = new Date(Date.now() - 100 * DAY);
    s.createInstall({ installId: id, createdIpHash: "iphash-secret", client: "UA-ish", ...info }, created);
    s.touchInstall(id, new Date(Date.now() - ageDays * DAY));
    if (revoked) s.revokeInstall(id, "test");
  };

  it("counts active, stale and revoked, by version and OS", () => {
    const s = new MeteringStore({ path: ":memory:", autoCleanup: false });
    seed(s, "inst-0001-aaaa", 1, { appVersion: "0.2.1", os: "macos" });
    seed(s, "inst-0002-aaaa", 20, { appVersion: "0.2.1", os: "windows" });
    seed(s, "inst-0003-aaaa", 20, { appVersion: "0.2.0", os: "macos" });
    seed(s, "inst-0004-aaaa", 60, { appVersion: "0.2.0", os: "macos" }); // stale
    seed(s, "inst-0005-aaaa", 1, { appVersion: "0.2.1", os: "macos" }, true); // revoked
    seed(s, "inst-0006-aaaa", 2, {}); // never reported
    const sum = s.installSummary();
    expect(sum).toMatchObject({ total: 6, active_7d: 2, active_30d: 4, revoked: 1 });
    expect(sum.by_version).toEqual([
      { version: "0.2.1", active_30d: 2 }, { version: "unknown", active_30d: 1 }, { version: "0.2.0", active_30d: 1 },
    ].sort((a, b) => b.active_30d - a.active_30d || (a.version < b.version ? -1 : 1)));
    expect(sum.by_os).toEqual([{ os: "macos", active_30d: 2 }, { os: "unknown", active_30d: 1 }, { os: "windows", active_30d: 1 }]);
    s.close();
  });

  it("serves summary and a paged list without personal keys", async () => {
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    const store = getMeteringStore();
    for (let i = 0; i < 3; i++) {
      store.createInstall({ installId: `page-inst-${i}-xxxx`, createdIpHash: "iphash-secret", client: "UA-ish", appVersion: "0.9.9", os: "linux" }, new Date(Date.now() + 10_000 + i * 1000));
    }
    store.revokeInstall("page-inst-0-xxxx", "t");
    const sum = (await (await asAdmin("/v1/admin/installs/summary")).json()) as any;
    expect(typeof sum.generated_ts).toBe("string");
    expect(sum.revoked).toBeGreaterThanOrEqual(1);

    const p1 = (await (await asAdmin("/v1/admin/installs?limit=2")).json()) as any;
    expect(p1.items).toHaveLength(2);
    expect(p1.items[0]).toMatchObject({ install_id: "page-inst-2-xxxx", app_version: "0.9.9", os: "linux", revoked: false });
    expect(p1.next_cursor).toBeTruthy();
    const p2 = (await (await asAdmin(`/v1/admin/installs?limit=2&cursor=${p1.next_cursor}`)).json()) as any;
    expect(p2.items[0].install_id).toBe("page-inst-0-xxxx");
    expect(p2.items[0].revoked).toBe(true);
    const revoked = (await (await asAdmin("/v1/admin/installs?status=revoked&limit=200")).json()) as any;
    expect(revoked.items.every((i: any) => i.revoked)).toBe(true);
    const all = JSON.stringify([sum, p1, p2, revoked]);
    expect(all).not.toContain("iphash-secret");
    for (const k of FORBIDDEN) expect(keysOf([sum, p1, p2, revoked]).has(k)).toBe(false);
    expect((await asAdmin("/v1/admin/installs?status=x")).status).toBe(400);
    expect((await asAdmin("/v1/admin/installs?limit=201")).status).toBe(400);
    expect((await asAdmin("/v1/admin/installs?cursor=garbage")).status).toBe(400);
  });

  it("adds the version and os columns to a database that predates them", () => {
    const path = join(dir, "old.sqlite");
    const old = new Database(path, { create: true });
    old.exec(`CREATE TABLE installs (install_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
      created_ip_hash TEXT NOT NULL DEFAULT '', client TEXT NOT NULL DEFAULT '', token_issued_at INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER NOT NULL DEFAULT 0, request_count INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER, revoked_reason TEXT);
      INSERT INTO installs (install_id, created_at) VALUES ('legacy-install-1', 1);`);
    old.close();
    const s = new MeteringStore({ path, autoCleanup: false });
    expect(s.listInstalls({ status: "all", limit: 10 }).items[0]).toMatchObject({ install_id: "legacy-install-1", app_version: null, os: null });
    s.createInstall({ installId: "new-install-0001", appVersion: "1.0.0", os: "windows" });
    expect(s.listInstalls({ status: "all", limit: 10 }).items.map((i) => i.app_version)).toContain("1.0.0");
    s.close();
  });
});

describe("install client info", () => {
  it("parses the header and the client string, ignoring invalid values", () => {
    expect(parseAppHeader("0.2.13 macos")).toEqual({ appVersion: "0.2.13", os: "macos" });
    expect(parseAppHeader("0.2.13-rc.1 linux")).toEqual({ appVersion: "0.2.13-rc.1", os: "linux" });
    expect(parseAppHeader("evil; windows")).toEqual({ appVersion: null, os: "windows" });
    expect(parseAppHeader("0.2.13 freebsd")).toEqual({ appVersion: "0.2.13", os: null });
    expect(parseAppHeader("1.2.3 macos extra")).toEqual({ appVersion: null, os: null });
    expect(parseAppHeader(`${"1".repeat(40)}.0.0 macos`).appVersion).toBeNull();
    expect(parseAppHeader(undefined)).toEqual({ appVersion: null, os: null });
    expect(parseClientString("astral-desktop/0.2.1 windows")).toEqual({ appVersion: "0.2.1", os: "windows" });
    expect(parseClientString("something else")).toEqual({ appVersion: null, os: null });
  });

  it("enrol records it from the client string; header overrides; invalid is ignored; refresh updates", async () => {
    const enroll = async (body: unknown, headers: Record<string, string> = {}) =>
      (await (await app.handle(new Request("http://localhost/v1/install/enroll", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${n++}.1`, ...headers },
        body: JSON.stringify(body),
      }))).json()) as any;
    const row = (id: string) => getMeteringStore().listInstalls({ status: "all", limit: 200 }).items.find((i) => i.install_id === id)!;

    const a = await enroll({ client: "astral-desktop/0.2.5 linux" });
    expect(row(a.install_id)).toMatchObject({ app_version: "0.2.5", os: "linux" });
    const b = await enroll({ client: "astral-desktop/0.2.5 linux" }, { "x-astral-app": "0.3.0 macos" });
    expect(row(b.install_id)).toMatchObject({ app_version: "0.3.0", os: "macos" });
    const c = await enroll({ client: "garbage" }, { "x-astral-app": "not-a-version solaris" });
    expect(row(c.install_id)).toMatchObject({ app_version: null, os: null });

    const refresh = (token: string, headers: Record<string, string>) =>
      app.handle(new Request("http://localhost/v1/install/refresh", {
        method: "POST", headers: { "x-astral-install": token, ...headers },
      }));
    expect((await refresh(a.token, { "x-astral-app": "0.2.6 linux" })).status).toBe(200);
    expect(row(a.install_id)).toMatchObject({ app_version: "0.2.6", os: "linux" });
    expect((await refresh(a.token, { "x-astral-app": "junk" })).status).toBe(200);
    expect(row(a.install_id)).toMatchObject({ app_version: "0.2.6", os: "linux" });
  });
});

describe("bounded report scans (#176)", () => {
  const NOW = Date.parse("2026-03-20T12:00:00Z");
  const mk = async (now: () => number) => {
    const { ReportStore } = await import("../src/reports/store.js");
    const d = mkdtempSync(join(tmpdir(), "astral-admin-scan-"));
    return { store: new ReportStore(d, 90, now), d };
  };
  const writeDay = (d: string, day: string, lines: unknown[]) =>
    appendFileSync(join(d, `${day}.ndjson`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const rec = (i: number, at: string, over: Record<string, unknown> = {}) => ({
    ...report(fp(i % 50)), id: `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`,
    received_at: at, install_id: `inst-${i % 200}`, count: 1, ...over,
  });

  it("defaults since to 7 days and clamps to 31 days, saying so in `window`", async () => {
    const { store, d } = await mk(() => NOW);
    writeDay(d, "2026-03-19", [rec(1, "2026-03-19T01:00:00Z")]);
    writeDay(d, "2026-03-05", [rec(2, "2026-03-05T01:00:00Z", { fingerprint: fp(77) })]); // 15 days old
    writeDay(d, "2026-01-01", [rec(3, "2026-01-01T01:00:00Z", { fingerprint: fp(88) })]); // 78 days old
    const def = await store.groups({ limit: 10 });
    expect(def.groups.map((g) => g.fingerprint)).toEqual([fp(1)]);
    expect(def.window).toMatchObject({ default_days: 7, max_days: 31, clamped: false });
    expect(def.window.since).toBe(new Date(NOW - 7 * DAY).toISOString());
    const wide = await store.groups({ since: "2026-01-01", limit: 10 });
    expect(wide.window.clamped).toBe(true);
    expect(wide.window.since).toBe(new Date(NOW - 31 * DAY).toISOString());
    expect(wide.groups.map((g) => g.fingerprint).sort()).toEqual([fp(1), fp(77)].sort());
    expect((await store.list({ since: "2026-01-01", limit: 10 })).map((r) => r.id)).toHaveLength(2);
    expect((await store.list({ limit: 10 })).map((r) => r.id)).toHaveLength(1);
    rmSync(d, { recursive: true, force: true });
  });

  it("groups 5000 reports into per-fingerprint aggregates with bumps folded", async () => {
    const { store, d } = await mk(() => NOW);
    const lines: unknown[] = [];
    for (let i = 0; i < 5000; i++) lines.push(rec(i, new Date(NOW - 3_600_000 + i).toISOString()));
    lines.push({ bump: rec(0, "").id, count: 2, at: new Date(NOW - 1000).toISOString() });
    writeDay(d, "2026-03-20", lines);
    const t0 = performance.now();
    const res = await store.groups({ limit: 500 });
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(res.groups).toHaveLength(50);
    expect(res.approximate).toBe(false);
    expect(res.groups.reduce((n, g) => n + g.count, 0)).toBe(5001);
    const g0 = res.groups.find((g) => g.fingerprint === fp(0))!;
    expect(g0.count).toBe(101); // 100 reports + 1 bump
    expect(g0.installs).toBe(4); // install = i % 200, i multiple of 50
    expect(g0.versions).toEqual([{ version: "0.2.1", count: 101 }]);
    expect(Date.parse(g0.last_ts)).toBeGreaterThanOrEqual(NOW - 1000);
    rmSync(d, { recursive: true, force: true });
  });

  it("keeps at most 20 versions per group", async () => {
    const { store, d } = await mk(() => NOW);
    const lines = Array.from({ length: 40 }, (_, i) => rec(i * 50, new Date(NOW - 1000 + i).toISOString(), { app_version: `1.0.${i}` }));
    writeDay(d, "2026-03-20", lines);
    const { groups } = await store.groups({ limit: 10 });
    expect(groups[0]!.versions.length).toBeLessThanOrEqual(20);
    rmSync(d, { recursive: true, force: true });
  });

  it("list drops events and mcp, and keeps only the newest `limit`", async () => {
    const { store, d } = await mk(() => NOW);
    const lines = Array.from({ length: 300 }, (_, i) =>
      rec(i, new Date(NOW - 3_600_000 + i * 1000).toISOString(), { events: [{ level: "ERROR", message: "x".repeat(50) }], mcp: { calls: [{}, {}] } }));
    lines.push({ bump: lines[299]!.id, count: 2, at: "x" } as any);
    writeDay(d, "2026-03-20", lines);
    const out = await store.list({ limit: 5 });
    expect(out).toHaveLength(5);
    expect(out[0]!.id).toBe(lines[299]!.id);
    expect(out[0]!.count).toBe(2);
    expect(out[0]!.events).toBe(1);
    expect(out[0]!.mcp_calls).toBe(2);
    expect(JSON.stringify(out)).not.toContain("xxxxxxxx");
    rmSync(d, { recursive: true, force: true });
  });

  it("get answers a miss from the index without reading a day file, and a hit from one", async () => {
    const { store, d } = await mk(() => NOW);
    writeDay(d, "2026-03-19", [rec(1, "2026-03-19T01:00:00Z")]);
    writeDay(d, "2026-03-20", [rec(2, "2026-03-20T01:00:00Z")]);
    expect(await store.get("11111111-1111-4111-8111-111111111111")).toBeNull(); // builds the index
    const built = store.filesScanned;
    expect(built).toBe(2);
    expect(await store.get("22222222-2222-4222-8222-222222222222")).toBeNull();
    expect(store.filesScanned).toBe(built); // a miss reads nothing
    const hit = await store.get(rec(2, "").id);
    expect(hit?.id).toBe(rec(2, "").id);
    expect(store.filesScanned - built).toBe(1); // latest file, no next file
    const fresh = store.submit("inst-new", report(fp(999)) as any);
    expect((await store.get(fresh.id))?.id).toBe(fresh.id); // submit keeps the index current
    rmSync(d, { recursive: true, force: true });
  });

  it("by_version is the top 20 plus one `other` row", () => {
    const s = new MeteringStore({ path: ":memory:", autoCleanup: false });
    for (let i = 0; i < 30; i++) {
      s.createInstall({ installId: `ver-inst-${i}-xxxxxx`, appVersion: `9.0.${i}`, os: "linux" });
      s.touchInstall(`ver-inst-${i}-xxxxxx`, new Date());
    }
    const { by_version } = s.installSummary();
    expect(by_version).toHaveLength(21);
    expect(by_version[20]).toEqual({ version: "other", active_30d: 10 });
    s.close();
  });
});

describe("operator routes are off CORS (#176)", () => {
  it("no Access-Control-Allow-Origin and no approved preflight on admin and operator routes", async () => {
    const { gatewayCors } = await import("../src/cors-policy.js");
    const origin = "http://localhost:1420";
    const capp = new Elysia().use(gatewayCors([origin])).use(adminRoutes).use(reportsRoutes);
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    const h = (extra: Record<string, string> = {}) => ({ origin, ...extra });
    const get = await capp.handle(new Request("http://localhost/v1/admin/installs/summary", { headers: h({ authorization: `Bearer ${ADMIN}` }) }));
    expect(get.status).toBe(200);
    expect(get.headers.get("access-control-allow-origin")).toBeNull();
    const pre = await capp.handle(new Request("http://localhost/v1/admin/installs/summary", {
      method: "OPTIONS", headers: h({ "access-control-request-method": "GET", "access-control-request-headers": "authorization" }),
    }));
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    expect(pre.headers.get("access-control-allow-headers") ?? "").not.toContain("x-astral-admin-token");
    for (const p of ["/v1/reports", "/v1/reports/00000000-0000-4000-8000-000000000000"]) {
      const r = await capp.handle(new Request(`http://localhost${p}`, { headers: h({ authorization: `Bearer ${ADMIN}` }) }));
      expect(r.headers.get("access-control-allow-origin")).toBeNull();
      const o = await capp.handle(new Request(`http://localhost${p}`, { method: "OPTIONS", headers: h({ "access-control-request-method": "GET" }) }));
      expect(o.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("still approves an allowed origin on a non-operator route, and the client POST /v1/reports preflight", async () => {
    const { gatewayCors } = await import("../src/cors-policy.js");
    const origin = "http://localhost:1420";
    const capp = new Elysia().use(gatewayCors([origin])).get("/v1/ping", () => "ok").use(reportsRoutes);
    const r = await capp.handle(new Request("http://localhost/v1/ping", { headers: { origin } }));
    expect(r.headers.get("access-control-allow-origin")).toBe(origin);
    const o = await capp.handle(new Request("http://localhost/v1/reports", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } }));
    expect(o.headers.get("access-control-allow-origin")).toBe(origin);
    const other = await capp.handle(new Request("http://localhost/v1/ping", { headers: { origin: "http://evil.example" } }));
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});
