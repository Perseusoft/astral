/**
 * POST/GET /v1/reports (#94). Named `v1-…` so it sorts after the suites that pin
 * config (see v1-open-paths.test.ts). Settings are read per call.
 */

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { Elysia } from "elysia";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "astral-reports-test-"));
process.env.GATEWAY_REPORTS_DIR = dir;
// Obviously fake, 32+ chars.
const ADMIN = "fake-reports-admin-token-for-tests-0000";

const { reportsRoutes } = await import("../src/routes/reports.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { tryReportStore, resetReportStore, ReportStore } = await import("../src/reports/store.js");
const { redactText } = await import("../src/reports/schema.js");
const { reportsBootLine } = await import("../src/routes/reports.js");
const getReportStore = () => tryReportStore()!;
const { getMeteringStore } = await import("../src/metering/meter.js");
const { issueInstallToken } = await import("../src/install/token.js");

const app = new Elysia().use(llmRoutes).use(reportsRoutes);

let n = 0;
const fp = () => (n++).toString(16).padStart(64, "0");
function report(over: Record<string, unknown> = {}) {
  return {
    schema: "astral-report/1",
    kind: "error",
    fingerprint: fp(),
    app_version: "0.0.0-test",
    os: "macos",
    os_version: "15.0",
    arch: "aarch64",
    session_id: crypto.randomUUID(),
    occurred_at: "2026-01-01T00:00:00Z",
    summary: "something failed",
    events: [{ ts: "2026-01-01T00:00:00Z", level: "ERROR", target: "t", message: "m" }],
    mcp: { clients: ["claude-code"], calls: [{ ts: "2026-01-01T00:00:00Z", tool: "x", outcome: "ok", ms: 12 }] },
    note: null,
    ...over,
  };
}

const post = (body: unknown, headers: Record<string, string> = {}, ip = "10.1.1.1") =>
  app.handle(
    new Request("http://localhost/v1/reports", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
const get = (path: string, auth?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, { headers: auth ? { authorization: auth } : {} })
  );

async function installToken() {
  const installId = crypto.randomUUID();
  getMeteringStore().createInstall({ installId, client: "reports test" });
  const { token } = await issueInstallToken(installId);
  return { installId, token };
}

beforeEach(() => {
  delete process.env.GATEWAY_INSTALL_MODE;
  delete process.env.GATEWAY_SIG_MODE;
  delete process.env.GATEWAY_API_KEYS;
  delete process.env.GATEWAY_REPORTS_ADMIN_TOKEN;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("POST /v1/reports", () => {
  it("accepts a valid report with 202 and stores it with 0600 / 0700", async () => {
    const { token } = await installToken();
    const res = await post(report(), { "x-astral-install": token });
    expect(res.status).toBe(202);
    const j = (await res.json()) as any;
    expect(j.duplicate).toBe(false);
    expect(j.id).toMatch(/^[0-9a-f-]{36}$/);
    const file = readdirSync(dir).find((f) => f.endsWith(".ndjson"))!;
    expect(statSync(join(dir, file)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("stores a duplicate (same install + fingerprint) once and counts it", async () => {
    const { token } = await installToken();
    const r = report();
    const a = (await (await post(r, { "x-astral-install": token })).json()) as any;
    const b = (await (await post(r, { "x-astral-install": token })).json()) as any;
    expect(a.duplicate).toBe(false);
    expect(b).toEqual({ id: a.id, duplicate: true });
    expect((await getReportStore().get(a.id))!.count).toBe(2);
  });

  it("rejects unknown top-level keys, oversize fields and a bad kind with 400", async () => {
    const h = { "x-astral-install": (await installToken()).token };
    expect((await post({ ...report(), extra: 1 }, h)).status).toBe(400);
    expect((await post(report({ summary: "x".repeat(501) }), h)).status).toBe(400);
    expect((await post(report({ kind: "nope" }), h)).status).toBe(400);
    expect((await post(report({ fingerprint: "abc" }), h)).status).toBe(400);
    expect((await post(report({ events: Array(501).fill(report().events[0]) }), h)).status).toBe(400);
    expect((await post(report({ events: [{ ts: "2026-01-01T00:00:00Z", level: "ERROR", target: "t", message: "m", x: 1 }] }), h)).status).toBe(400);
    expect((await post("{not json", h)).status).toBe(400);
  });

  it("answers 413 over 256 KiB, before parsing", async () => {
    const h = { "x-astral-install": (await installToken()).token };
    const res = await post("x".repeat(262_145), h);
    expect(res.status).toBe(413);
  });

  it("answers 429 on the 21st report from one install in an hour", async () => {
    const { token } = await installToken();
    for (let i = 0; i < 20; i++) {
      expect((await post(report(), { "x-astral-install": token })).status).toBe(202);
    }
    expect((await post(report(), { "x-astral-install": token })).status).toBe(429);
  });

  it("is gated like /v1/llm: same refusal for no signature and for a bad install token", async () => {
    process.env.GATEWAY_SIG_MODE = "required";
    process.env.GATEWAY_API_KEYS = "k1:fake-app-key-fake-app-key-fake-app-key-00";
    const a = await post(report());
    const b = await app.handle(
      new Request("http://localhost/v1/llm", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
    );
    expect(a.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());

    delete process.env.GATEWAY_SIG_MODE;
    delete process.env.GATEWAY_API_KEYS;
    process.env.GATEWAY_INSTALL_MODE = "required";
    const c = await post(report());
    const d = await app.handle(
      new Request("http://localhost/v1/llm", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
    );
    expect(c.status).toBe(401);
    expect(((await c.json()) as any).error).toBe(((await d.json()) as any).error);
    expect((await post(report(), { "x-astral-install": "not-a-token" })).status).toBe(401);
  });

  it("refuses an anonymous report with 401 install_required under default settings", async () => {
    const res = await post(report());
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).error).toBe("install_required");
    process.env.GATEWAY_INSTALL_MODE = "optional";
    expect((await post(report())).status).toBe(401);
    process.env.GATEWAY_INSTALL_MODE = "off";
    expect((await post(report())).status).toBe(404);
  });

  it("takes the install id from the verified proof, never from the body", async () => {
    const { installId, token } = await installToken();
    const res = await post({ ...report(), install_id: "spoofed" }, { "x-astral-install": token });
    expect(res.status).toBe(400); // the body key is unknown, so it cannot be smuggled in
    const ok = (await (await post(report(), { "x-astral-install": token })).json()) as any;
    expect((await getReportStore().get(ok.id))!.install_id).toBe(installId);
  });
});

describe("GET /v1/reports (operator)", () => {
  it("is 404 while the admin token is unset or shorter than 32 characters", async () => {
    expect((await get("/v1/reports")).status).toBe(404);
    process.env.GATEWAY_REPORTS_ADMIN_TOKEN = "short";
    expect((await get("/v1/reports", "Bearer short")).status).toBe(404);
    expect((await get(`/v1/reports/${crypto.randomUUID()}`, "Bearer short")).status).toBe(404);
  });

  it("is 401 with a wrong or missing token and 200 with the right one", async () => {
    process.env.GATEWAY_REPORTS_ADMIN_TOKEN = ADMIN;
    const { token } = await installToken();
    const id = ((await (await post(report({ kind: "crash" }), { "x-astral-install": token })).json()) as any).id;
    expect((await get("/v1/reports")).status).toBe(401);
    expect((await get("/v1/reports", "Bearer wrong-token-wrong-token-wrong-token-0")).status).toBe(401);
    const list = await get("/v1/reports?kind=crash&limit=5", `Bearer ${ADMIN}`);
    expect(list.status).toBe(200);
    expect(((await list.json()) as any).reports.some((r: any) => r.id === id)).toBe(true);
    const one = await get(`/v1/reports/${id}`, `Bearer ${ADMIN}`);
    expect(one.status).toBe(200);
    const body = (await one.json()) as any;
    expect(body.events).toHaveLength(1);
    expect(Object.keys(body)).not.toContain("os_version");
    expect((await get("/v1/reports?kind=bogus", `Bearer ${ADMIN}`)).status).toBe(400);
    expect((await get("/v1/reports?since=yesterday", `Bearer ${ADMIN}`)).status).toBe(400);
  });

  it("is not opened by an install credential", async () => {
    process.env.GATEWAY_REPORTS_ADMIN_TOKEN = ADMIN;
    const { token } = await installToken();
    const res = await app.handle(
      new Request("http://localhost/v1/reports", { headers: { "x-astral-install": token, authorization: `Bearer ${token}` } })
    );
    expect(res.status).toBe(401);
  });
});

describe("disk caps and robustness", () => {
  const caps = (o: Partial<{ d: number; t: number; i: number }>) => ({
    maxBytesPerDay: o.d ?? 1e9, maxBytesTotal: o.t ?? 1e9, maxBytesPerInstallDay: o.i ?? 1e9,
  });
  const tmp = () => mkdtempSync(join(tmpdir(), "astral-reports-cap-"));
  const now = Date.parse("2026-06-30T12:00:00Z");

  it("refuses with `full` once today's file reaches the per-day cap", () => {
    const d = tmp();
    const s = new ReportStore(d, 30, () => now, caps({ d: 300 }));
    expect(s.admit("a")).toBe("ok");
    s.submit("a", report() as any);
    expect(s.admit("b")).toBe("full");
    rmSync(d, { recursive: true, force: true });
  });

  it("refuses with `full` once the directory reaches the total cap, sized from stat at boot", () => {
    const d = tmp();
    writeFileSync(join(d, "2026-06-01.ndjson"), "x".repeat(5000));
    const s = new ReportStore(d, 365, () => now, caps({ t: 4000 }));
    expect(s.admit("a")).toBe("full");
    s.prune(); // nothing is old enough; still full
    expect(s.admit("a")).toBe("full");
    rmSync(d, { recursive: true, force: true });
  });

  it("caps one install's bytes per day without affecting another install", () => {
    const d = tmp();
    const s = new ReportStore(d, 30, () => now, caps({ i: 300 }));
    s.submit("a", report() as any);
    expect(s.admit("a")).toBe("install_cap");
    expect(s.admit("b")).toBe("ok");
    rmSync(d, { recursive: true, force: true });
  });

  it("maps the caps to 503 reports_full and 429 over HTTP, before parsing", async () => {
    const { token } = await installToken();
    process.env.GATEWAY_REPORTS_MAX_BYTES_PER_INSTALL_DAY = "300";
    const d2 = tmp();
    process.env.GATEWAY_REPORTS_DIR = d2;
    resetReportStore();
    expect((await post(report(), { "x-astral-install": token })).status).toBe(202);
    expect((await post("not even json", { "x-astral-install": token })).status).toBe(429);
    const other = await installToken();
    process.env.GATEWAY_REPORTS_MAX_BYTES_PER_DAY = "300";
    resetReportStore();
    const res = await post("not even json", { "x-astral-install": other.token });
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error).toBe("reports_full");
    delete process.env.GATEWAY_REPORTS_MAX_BYTES_PER_INSTALL_DAY;
    delete process.env.GATEWAY_REPORTS_MAX_BYTES_PER_DAY;
    process.env.GATEWAY_REPORTS_DIR = dir;
    resetReportStore();
    rmSync(d2, { recursive: true, force: true });
  });

  it("answers 503 and stops re-opening when the directory cannot be created", async () => {
    const { token } = await installToken();
    const blocker = join(dir, "blocker");
    writeFileSync(blocker, "a file, not a directory");
    process.env.GATEWAY_REPORTS_DIR = join(blocker, "sub");
    resetReportStore();
    const res = await post(report(), { "x-astral-install": token });
    expect(res.status).toBe(503);
    expect(tryReportStore()).toBeNull();
    process.env.GATEWAY_REPORTS_DIR = dir;
    resetReportStore();
  });

  it("drops expired dedupe entries and lets server fields win over report fields", async () => {
    const d = tmp();
    let t = now;
    const s = new ReportStore(d, 30, () => t, caps({}));
    const r = report() as any;
    const first = s.submit("a", r);
    t += 25 * 3_600_000;
    const second = s.submit("a", r);
    expect(second.duplicate).toBe(false);
    expect(second.id).not.toBe(first.id);
    expect((await s.get(second.id))!.install_id).toBe("a");
    rmSync(d, { recursive: true, force: true });
  });
});

describe("redaction and boot", () => {
  // Built by concatenation so no fake value looks like a real key in the source.
  const fakeKeys = [
    "sk-" + "A1b2C3d4E5f6G7h8",
    "gsk_" + "A1b2C3d4E5f6G7h8",
    "xai-" + "A1b2C3d4E5f6G7h8",
    "AIza" + "A1b2C3d4E5f6G7h8",
    "Bearer " + "abcdefgh12345678",
    "eyJ" + "hbGciOi" + "." + "eyJzdWIi" + "." + "c2lnbmF0dXJl",
    "token=" + "fakevalue123",
    "ab".repeat(20),
    "Qm9v".repeat(10),
  ];

  it("replaces key-shaped strings with [redacted]", () => {
    for (const k of fakeKeys) {
      const out = redactText(`before ${k} after`);
      expect(out).toContain("[redacted]");
      expect(out).not.toContain(k);
    }
    expect(redactText("plain message")).toBe("plain message");
  });

  it("stores redacted text for summary, event messages and note", async () => {
    const { token } = await installToken();
    const k = fakeKeys[0]!;
    const body = report({
      summary: `s ${k}`,
      note: `n ${k}`,
      events: [{ ts: "2026-01-01T00:00:00Z", level: "ERROR", target: "t", message: `m ${k}` }],
    });
    const id = ((await (await post(body, { "x-astral-install": token })).json()) as any).id;
    const stored = JSON.stringify(await getReportStore().get(id));
    expect(stored).not.toContain(k);
    expect(stored).toContain("[redacted]");
  });

  it("refuses to boot with a short admin token and reports enabled/disabled", () => {
    expect(() => reportsBootLine({ GATEWAY_REPORTS_ADMIN_TOKEN: "short" })).toThrow();
    expect(reportsBootLine({})).toContain("disabled");
    const line = reportsBootLine({ GATEWAY_REPORTS_ADMIN_TOKEN: ADMIN });
    expect(line).toContain("enabled");
    expect(line).not.toContain(ADMIN);
  });
});

describe("retention", () => {
  it("deletes day files older than the window and keeps newer ones", () => {
    const d = mkdtempSync(join(tmpdir(), "astral-reports-ret-"));
    const now = Date.parse("2026-06-30T12:00:00Z");
    const s = new ReportStore(d, 30, () => now);
    writeFileSync(join(d, "2026-05-01.ndjson"), "{}\n");
    writeFileSync(join(d, "2026-06-10.ndjson"), "{}\n");
    expect(s.prune()).toEqual(["2026-05-01"]);
    expect(readdirSync(d)).toEqual(["2026-06-10.ndjson"]);
    rmSync(d, { recursive: true, force: true });
  });

  it("rebuilds the dedupe index from the last day file on boot", () => {
    const d = mkdtempSync(join(tmpdir(), "astral-reports-idx-"));
    const now = Date.parse("2026-06-30T12:00:00Z");
    const r = report() as any;
    const first = new ReportStore(d, 30, () => now).submit("inst-1", r);
    const again = new ReportStore(d, 30, () => now + 1000).submit("inst-1", r);
    expect(again).toEqual({ id: first.id, duplicate: true });
    expect(readFileSync(join(d, "2026-06-30.ndjson"), "utf8").trim().split("\n")).toHaveLength(2);
    rmSync(d, { recursive: true, force: true });
  });
});
