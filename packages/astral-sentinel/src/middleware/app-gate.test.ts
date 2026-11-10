import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Elysia, t } from "elysia";
import { createHmac } from "node:crypto";
import vectors from "./fixtures/sig-v2-vectors.json";
import {
  canonicalString,
  hmacHex,
  isGatedRoute,
  OPEN_ROUTES,
  parseAppSigHeader,
  resolveSigSettings,
  sha256Hex,
  verifyAppSig,
} from "./app-sig.js";
import { appGate } from "./app-gate.js";

const APP_KEY = vectors.appKey;
const KID = vectors.kid;
const SECOND_KEY = "second-app-key-second-app-key-second-app-key-0000";

describe("wire vectors (Sentinel label, shared with the gateway)", () => {
  for (const c of vectors.sentinelCases) {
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

describe("gated routes", () => {
  test("every state-changing route is gated unless it is on the open list", () => {
    expect(isGatedRoute("POST", "/v1/auth/register")).toBe(true);
    expect(isGatedRoute("POST", "/v1/auth/challenge")).toBe(true);
    expect(isGatedRoute("POST", "/v1/auth/verify")).toBe(true);
    expect(isGatedRoute("POST", "/v1/something/new")).toBe(true);
    expect(isGatedRoute("PUT", "/v1/something/new")).toBe(true);
    expect(isGatedRoute("DELETE", "/v1/auth/session")).toBe(false);
    expect(isGatedRoute("GET", "/v1/auth/challenge")).toBe(false);
    expect(isGatedRoute("HEAD", "/v1/auth/challenge")).toBe(false);
    expect(isGatedRoute("OPTIONS", "/v1/auth/challenge")).toBe(false);
  });
  test("the service label separates Sentinel from the gateway", () => {
    const gw = vectors.cases[0]!;
    const result = verifyAppSig({
      header: gw.headers["X-Gateway-Sig"],
      method: gw.method,
      pathAndQuery: gw.path,
      bodySha256: gw.bodySha256,
      installId: gw.installId,
      keys: [{ kid: KID, secret: APP_KEY }],
      nowMs: gw.ts,
    });
    expect(result).toEqual({ ok: false, reason: "mismatch" });
    // A gateway-labelled signature over the SAME method, path, body, time and an
    // empty install id is still refused here.
    const ts = 1794300001000;
    const gwCanonical = ["astral-gw/2", "POST", "/v1/auth/challenge", String(ts), sha256Hex(Buffer.from("{}")), ""].join("\n");
    const gwHeader = `v2.${KID}.${ts}.${hmacHex(APP_KEY, gwCanonical)}`;
    expect(
      verifyAppSig({
        header: gwHeader,
        method: "POST",
        pathAndQuery: "/v1/auth/challenge",
        bodySha256: sha256Hex(Buffer.from("{}")),
        installId: "",
        keys: [{ kid: KID, secret: APP_KEY }],
        nowMs: ts,
      })
    ).toEqual({ ok: false, reason: "mismatch" });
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
      .delete("/auth/session", () => ({ ok: true }))
      .get("/profile/", () => ({ ok: true }))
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
    test("an open-list route and a GET are untouched", async () => {
      const del = await app.handle(new Request("http://localhost/v1/auth/session", { method: "DELETE" }));
      expect(del.status).toBe(200);
      expect((await app.handle(new Request("http://localhost/v1/profile/"))).status).toBe(200);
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

/** The assembled Sentinel route table, as `src/index.ts` mounts it (without listening). */
async function realApp() {
  process.env.JWT_SECRET ??= "sentinel-gate-test-secret-0123456789abcdef";
  process.env.DATABASE_URL ??= "postgresql://gate:gate@127.0.0.1:1/gate";
  const [auth, profile, connectors, config, agents, shortcuts, history] = await Promise.all([
    import("../routes/auth.js"),
    import("../routes/profile.js"),
    import("../routes/connectors.js"),
    import("../routes/config.js"),
    import("../routes/agents.js"),
    import("../routes/shortcuts.js"),
    import("../routes/history.js"),
  ]);
  return new Elysia().use(appGate).group("/v1", (g) =>
    g
      .use(auth.authRoutes)
      .use(profile.profileRoutes)
      .use(connectors.connectorRoutes)
      .use(config.configRoutes)
      .use(agents.agentRoutes)
      .use(shortcuts.shortcutRoutes)
      .use(history.historyRoutes)
  );
}

type RouteRow = { method: string; path: string };

describe("the real route table", () => {
  beforeEach(() => {
    process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY}`;
    delete process.env.SENTINEL_SIG_MODE;
  });
  afterEach(() => {
    delete process.env.SENTINEL_APP_KEYS;
  });

  test("every state-changing route answers 401 bad_signature unsigned, except the open list", async () => {
    const real = await realApp();
    const routes = (real as unknown as { routes: Array<RouteRow> }).routes;
    const unsafe = routes.filter((r) => !["GET", "HEAD", "OPTIONS"].includes(r.method));
    expect(unsafe.length).toBeGreaterThan(10);

    const gated = unsafe.filter((r) => isGatedRoute(r.method, r.path));
    // A new Sentinel POST that is not on the open list lands here, and is gated.
    expect(gated.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      "POST /v1/auth/challenge",
      "POST /v1/auth/register",
      "POST /v1/auth/verify",
    ]);
    for (const r of gated) {
      const res = await real.handle(
        new Request(`http://localhost${r.path}`, { method: r.method, headers: { "content-type": "application/json" }, body: "{}" })
      );
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "missing" });
    }
  });

  test("every open-list entry exists and is guarded by the account JWT instead", async () => {
    const real = await realApp();
    const routes = (real as unknown as { routes: Array<RouteRow> }).routes;
    const known = new Set(routes.map((r) => `${r.method} ${r.path}`));
    for (const entry of OPEN_ROUTES) {
      expect(known.has(entry), `${entry} is on the open list but is not a route`).toBe(true);
      const [method, path] = entry.split(" ") as [string, string];
      const res = await real.handle(
        new Request(`http://localhost${path.replace(/:\w+/g, "x")}`, {
          method,
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      );
      // No bearer token: the route's own auth refuses, not the app-signature gate.
      expect(res.status, entry).toBe(401);
      expect(await res.text(), entry).not.toContain("bad_signature");
    }
  });
});

/** One raw HTTP/1.1 request over TCP, so the path reaches the server exactly as written. */
async function rawRequest(port: number, method: string, rawPath: string, body = "{}"): Promise<{ status: number; text: string }> {
  const { connect } = await import("node:net");
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `${method} ${rawPath} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
          `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
      );
    });
    let data = "";
    socket.on("data", (d) => (data += d.toString("utf8")));
    socket.on("error", reject);
    socket.on("close", () => {
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0);
      resolve({ status, text: data.slice(data.indexOf("\r\n\r\n") + 4) });
    });
  });
}

describe("raw path variants on a real listening server", () => {
  let server: { stop: () => void; server: { port: number } | null } | null = null;
  let reached = 0;

  beforeEach(() => {
    process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY}`;
    delete process.env.SENTINEL_SIG_MODE;
    reached = 0;
    const app = new Elysia()
      .use(appGate)
      .group("/v1", (g) =>
        g.post("/auth/register", () => {
          reached++;
          return { ok: true };
        })
      )
      .listen(0);
    server = app as any;
  });
  afterEach(() => {
    server?.stop();
    delete process.env.SENTINEL_APP_KEYS;
  });

  // The router may or may not accept each spelling; either way an unsigned caller
  // must get 401 or 404 and the handler must never run.
  for (const path of [
    "/v1/auth/register",
    "//v1/auth/register",
    "/v1/auth/register//",
    "/v1/auth/register/",
    "/v1/auth/%72egister",
    "/v1/./auth/register",
    "/v1/auth/../auth/register",
    "/V1/AUTH/REGISTER",
  ]) {
    test(`unsigned POST ${path} is a 401 or 404 and never reaches the handler`, async () => {
      const res = await rawRequest(server!.server!.port, "POST", path);
      expect([401, 404], `${path} -> ${res.status}`).toContain(res.status);
      expect(reached).toBe(0);
    });
  }
});

describe("an unsigned caller costs nothing", () => {
  test("the body is not read for an unsigned request, and an oversized body is a 413", async () => {
    process.env.SENTINEL_APP_KEYS = `${KID}:${APP_KEY}`;
    delete process.env.SENTINEL_SIG_MODE;
    let handled = 0;
    const app = new Elysia()
      .use(appGate)
      .post("/v1/auth/register", () => {
        handled++;
        return "ok";
      })
      .listen({ port: 0, maxRequestBodySize: 1024 });
    try {
      const port = app.server!.port;
      const unsigned = await fetch(`http://127.0.0.1:${port}/v1/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(512) }),
      });
      expect(unsigned.status).toBe(401);
      const huge = await fetch(`http://127.0.0.1:${port}/v1/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(4096) }),
      });
      expect(huge.status).toBe(413);
      expect(handled).toBe(0);
    } finally {
      app.stop();
      delete process.env.SENTINEL_APP_KEYS;
    }
  });
});
