import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Elysia, t } from "elysia";
import { createHmac } from "node:crypto";
import vectors from "./fixtures/sig-v2-vectors.json";
import {
  canonicalString,
  hmacHex,
  isGatedRequest,
  parseAppSigHeader,
  resolveSigSettings,
  sha256Hex,
  verifyAppSig,
} from "./app-sig.js";
import { appGate } from "./app-gate.js";

const APP_KEY = vectors.appKey;
const KID = vectors.kid;
const SECOND_KEY = "second-app-key-second-app-key-second-app-key-0000";

describe("wire vectors (shared with the gateway)", () => {
  for (const c of vectors.cases) {
    test(`${c.name}: hash, canonical, header parse, HMAC verify`, () => {
      expect(sha256Hex(Buffer.from(c.body, "utf8"))).toBe(c.bodySha256);
      expect(
        canonicalString({
          method: c.method.toLowerCase(),
          pathAndQuery: c.path,
          tsMs: c.ts,
          bodySha256: c.bodySha256,
          installId: c.installId,
        })
      ).toBe(c.canonical);
      const header = c.headers["X-Gateway-Sig"];
      expect(parseAppSigHeader(header)).toEqual({ kid: KID, tsMs: c.ts, mac: header.split(".")[3] });
      expect(header.endsWith(hmacHex(APP_KEY, c.canonical))).toBe(true);
      expect(
        verifyAppSig({
          header,
          method: c.method,
          pathAndQuery: c.path,
          bodySha256: c.bodySha256,
          installId: c.installId,
          keys: [{ kid: KID, secret: APP_KEY }],
          nowMs: c.ts,
        })
      ).toEqual({ ok: true, kid: KID });
    });
  }
  test("rejects malformed headers", () => {
    for (const bad of ["", "v1.t1.1.aa", "v2.t1.1", "v2..1.aa", "v2.t1.x.aa", `v2.t1.1.${"g".repeat(64)}`]) {
      expect(parseAppSigHeader(bad), bad).toBeNull();
    }
  });
});

describe("settings", () => {
  test("off with no key; required by default with one; optional on request", () => {
    expect(resolveSigSettings({})).toEqual({ keys: [], mode: "off" });
    expect(resolveSigSettings({ SENTINEL_SIG_MODE: "required" }).mode).toBe("off");
    expect(resolveSigSettings({ SENTINEL_APP_KEYS: `a:${APP_KEY}` }).mode).toBe("required");
    expect(resolveSigSettings({ SENTINEL_APP_KEYS: `a:${APP_KEY}`, SENTINEL_SIG_MODE: "optional" }).mode).toBe("optional");
  });
  test("refuses malformed keys", () => {
    expect(() => resolveSigSettings({ SENTINEL_APP_KEYS: "a:short" })).toThrow();
    expect(() => resolveSigSettings({ SENTINEL_APP_KEYS: `bad kid:${APP_KEY}` })).toThrow();
    expect(() => resolveSigSettings({ SENTINEL_APP_KEYS: `a:${APP_KEY}`, SENTINEL_SIG_MODE: "x" })).toThrow();
  });
});

describe("gated paths", () => {
  test("the three auth POSTs, with or without the /v1 prefix", () => {
    for (const p of ["/v1/auth/register", "/v1/auth/challenge", "/v1/auth/verify", "/auth/verify"]) {
      expect(isGatedRequest("POST", p), p).toBe(true);
    }
    expect(isGatedRequest("GET", "/v1/auth/challenge")).toBe(false);
    expect(isGatedRequest("DELETE", "/v1/auth/session")).toBe(false);
    expect(isGatedRequest("GET", "/health")).toBe(false);
  });
});

function sign(opts: { path: string; body: string; ts?: number; kid?: string; secret?: string }) {
  const ts = opts.ts ?? Date.now();
  const canonical = canonicalString({
    method: "POST",
    pathAndQuery: opts.path,
    tsMs: ts,
    bodySha256: sha256Hex(Buffer.from(opts.body)),
    installId: "",
  });
  return `v2.${opts.kid ?? KID}.${ts}.${createHmac("sha256", opts.secret ?? APP_KEY).update(canonical).digest("hex")}`;
}

const app = new Elysia()
  .use(appGate)
  .group("/v1", (g) =>
    g
      .post("/auth/challenge", () => ({ ok: true }))
      .post("/auth/register", () => ({ ok: true }))
      .post("/auth/verify", () => ({ ok: true }))
      .post("/auth/session-ish", () => ({ ok: true }))
  );

function post(path: string, body: string, sigHeader?: string, sentBody?: string) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(sigHeader ? { "x-gateway-sig": sigHeader } : {}) },
      body: sentBody ?? body,
    })
  );
}

describe("the gate over HTTP", () => {
  beforeEach(() => {
    delete process.env.SENTINEL_APP_KEYS;
    delete process.env.SENTINEL_SIG_MODE;
  });
  afterEach(() => {
    delete process.env.SENTINEL_APP_KEYS;
    delete process.env.SENTINEL_SIG_MODE;
  });

  test("no keys configured: unchanged behaviour", async () => {
    expect((await post("/v1/auth/challenge", "{}")).status).toBe(200);
    expect((await post("/v1/auth/challenge", "{}", "garbage")).status).toBe(200);
  });

  test("keys + optional: absent passes, wrong fails", async () => {
    process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY}`;
    process.env.SENTINEL_SIG_MODE = "optional";
    expect((await post("/v1/auth/challenge", "{}")).status).toBe(200);
    expect((await post("/v1/auth/challenge", "{}", sign({ path: "/v1/auth/challenge", body: "{}" }))).status).toBe(200);
    const bad = await post("/v1/auth/challenge", "{}", sign({ path: "/v1/auth/challenge", body: "{}", secret: SECOND_KEY }));
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: "bad_signature", reason: "mismatch" });
  });

  describe("keys + required", () => {
    beforeEach(() => {
      process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY},t2:${SECOND_KEY}`;
    });

    test("absent header answers 401 missing on all three routes", async () => {
      for (const p of ["/v1/auth/register", "/v1/auth/challenge", "/v1/auth/verify"]) {
        const res = await post(p, "{}");
        expect(res.status, p).toBe(401);
        expect(await res.json()).toEqual({ error: "bad_signature", reason: "missing" });
      }
    });
    test("a route that is not gated is untouched", async () => {
      expect((await post("/v1/auth/session-ish", "{}")).status).toBe(200);
    });
    test("valid signature passes, with either kid", async () => {
      const p = "/v1/auth/verify";
      expect((await post(p, '{"a":1}', sign({ path: p, body: '{"a":1}' }))).status).toBe(200);
      expect((await post(p, '{"a":1}', sign({ path: p, body: '{"a":1}', kid: "t2", secret: SECOND_KEY }))).status).toBe(200);
    });
    test("unknown kid, malformed, tampered body and tampered path fail", async () => {
      const p = "/v1/auth/register";
      expect(((await (await post(p, "{}", sign({ path: p, body: "{}", kid: "zz" }))).json()) as any).reason).toBe("unknown_kid");
      expect(((await (await post(p, "{}", "v2.nope")).json()) as any).reason).toBe("malformed");
      expect(((await (await post(p, '{"a":1}', sign({ path: p, body: '{"a":1}' }), '{"a":2}')).json()) as any).reason).toBe("mismatch");
      expect(((await (await post("/v1/auth/challenge", "{}", sign({ path: p, body: "{}" }))).json()) as any).reason).toBe("mismatch");
    });
    test("121 s old and 121 s ahead give clock_skew with server_time", async () => {
      const p = "/v1/auth/challenge";
      for (const delta of [-121_000, 121_000]) {
        const before = Date.now();
        const res = await post(p, "{}", sign({ path: p, body: "{}", ts: Date.now() + delta }));
        expect(res.status).toBe(401);
        const body = (await res.json()) as any;
        expect(body.reason).toBe("clock_skew");
        expect(body.server_time).toBeGreaterThanOrEqual(before);
      }
      expect((await post(p, "{}", sign({ path: p, body: "{}", ts: Date.now() - 119_000 }))).status).toBe(200);
    });
    test("refuses before validation: an unsigned, invalid body is a 401, not a 422", async () => {
      const guarded = new Elysia().use(appGate).post("/v1/auth/verify", () => "ok", {
        body: t.Object({ must: t.String() }),
      });
      const res = await guarded.handle(
        new Request("http://localhost/v1/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      );
      expect(res.status).toBe(401);
    });
  });
});

describe("the real auth routes are covered", () => {
  test("every POST of authRoutes except the ungated one answers 401 unsigned under required", async () => {
    process.env.JWT_SECRET ??= "sentinel-gate-test-secret-0123456789abcdef";
    process.env.DATABASE_URL ??= "postgresql://gate:gate@127.0.0.1:1/gate";
    process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY}`;
    try {
      const { authRoutes } = await import("../routes/auth.js");
      const real = new Elysia().use(appGate).group("/v1", (g) => g.use(authRoutes));
      const routes = (real as unknown as { routes: Array<{ method: string; path: string }> }).routes;
      const posts = routes.filter((r) => r.method === "POST");
      const gatedPosts = posts.filter((r) => isGatedRequest("POST", r.path));
      expect(gatedPosts.map((r) => r.path).sort()).toEqual(["/v1/auth/challenge", "/v1/auth/register", "/v1/auth/verify"]);
      for (const r of gatedPosts) {
        const res = await real.handle(
          new Request(`http://localhost${r.path}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
        );
        expect(res.status, r.path).toBe(401);
      }
    } finally {
      delete process.env.SENTINEL_APP_KEYS;
    }
  });
});
