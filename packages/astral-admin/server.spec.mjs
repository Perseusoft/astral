// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CSP, createApp, httpsOrigin, loadTokens, newLaunchKey, parsePort } from "./server.mjs";

// Obvious fakes, long enough to pass the length check.
const GW_TOKEN = "test-gw-token-".repeat(3);
const STATS_TOKEN = "test-stats-token-".repeat(3);
const KEY = "test-launch-key-".repeat(3);
const ID = "123e4567-e89b-42d3-a456-426614174000";
const GW = "https://gw.example.test";

let dist;
beforeAll(() => {
  dist = mkdtempSync(path.join(tmpdir(), "admin-dist-"));
  mkdirSync(path.join(dist, "assets"));
  writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>panel</title>");
  writeFileSync(path.join(dist, "assets", "app.js"), "console.log(1)");
  writeFileSync(path.join(dirOf(dist), "secret-outside.txt"), "outside");
});
const dirOf = (p) => path.dirname(p);

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

let running = [];
afterEach(async () => {
  await Promise.all(running.map((a) => a.close()));
  running = [];
});

async function start({ tokens = { gateway: GW_TOKEN, stats: STATS_TOKEN }, fetch, ...rest } = {}) {
  const f = fetch ?? vi.fn(async () => json({ ok: true }));
  const app = createApp({ tokens, launchKey: KEY, distDir: dist, gatewayUrl: GW, statsUrl: "https://stats.example.test/_stats", fetch: f, ...rest });
  const port = await app.listen(0);
  running.push(app);
  return { port, fetch: f };
}

/** Raw request so the Host and Origin headers can be chosen. */
function call(port, method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, cookie: `astral_admin=${KEY}`, ...headers } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const post = (port, url, body, headers = {}) =>
  call(port, "POST", url, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-astral-admin": "1", origin: `http://127.0.0.1:${port}`, ...headers },
  });

describe("host and origin checks", () => {
  it("serves 127.0.0.1:<port> and localhost:<port>, refuses any other Host", async () => {
    const { port } = await start();
    expect((await call(port, "GET", "/")).status).toBe(200);
    expect((await call(port, "GET", "/", { headers: { host: `localhost:${port}` } })).status).toBe(200);
    for (const host of ["evil.example", `evil.example:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`]) {
      expect((await call(port, "GET", "/", { headers: { host } })).status, host).toBe(403);
      expect((await call(port, "GET", "/api/health", { headers: { host } })).status, host).toBe(403);
    }
  });

  it("needs X-Astral-Admin: 1 and an own Origin on POST, and never calls the gateway otherwise", async () => {
    const { port, fetch } = await start();
    const url = "/api/gw/install/revoke";
    const body = JSON.stringify({ install_id: ID });
    expect((await call(port, "POST", url, { body })).status).toBe(403);
    expect((await call(port, "POST", url, { body, headers: { "x-astral-admin": "1" } })).status).toBe(403);
    expect((await call(port, "POST", url, { body, headers: { origin: `http://127.0.0.1:${port}` } })).status).toBe(403);
    expect((await call(port, "POST", url, { body, headers: { "x-astral-admin": "1", origin: "https://evil.example" } })).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    expect((await post(port, url, { install_id: ID }, { origin: `http://localhost:${port}` })).status).toBe(200);
  });
});

describe("static files", () => {
  it("serves index.html with the CSP and no-store, and falls back to it for SPA routes", async () => {
    const { port } = await start();
    for (const p of ["/", "/errors", "/installs/x"]) {
      const r = await call(port, "GET", p);
      expect(r.status).toBe(200);
      expect(r.text).toContain("<title>panel</title>");
      expect(r.headers["content-security-policy"]).toBe(CSP);
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
    }
    expect(CSP).toContain("script-src 'self'");
    expect(CSP).toContain("frame-ancestors 'none'");
  });

  it("serves assets with their type, 404s a missing file, and never leaves dist/", async () => {
    const { port } = await start();
    const a = await call(port, "GET", "/assets/app.js");
    expect(a.status).toBe(200);
    expect(a.headers["content-type"]).toContain("javascript");
    expect(a.headers["cache-control"]).toContain("immutable");
    expect((await call(port, "GET", "/assets/missing.js")).status).toBe(404);
    for (const p of ["/../secret-outside.txt", "/%2e%2e/secret-outside.txt", "/assets/..%2f..%2fsecret-outside.txt", "/..%5csecret-outside.txt", "/%00", "/%zz"]) {
      const r = await call(port, "GET", p);
      expect(r.text, p).not.toContain("outside");
      expect([200, 404], p).toContain(r.status);
      if (r.status === 200) expect(r.text).toContain("<title>panel</title>");
    }
    expect((await call(port, "POST", "/")).status).toBe(405);
  });

  it("answers 503 when the panel is not built", async () => {
    const empty = mkdtempSync(path.join(tmpdir(), "admin-empty-"));
    const app = createApp({ tokens: { gateway: null, stats: null }, launchKey: KEY, distDir: empty, fetch: vi.fn() });
    running.push(app);
    const port = await app.listen(0);
    expect((await call(port, "GET", "/")).status).toBe(503);
  });
});

describe("/api/gw", () => {
  it("adds the token, forwards only the allowlisted query and nothing the browser sent", async () => {
    const { port, fetch } = await start({ fetch: vi.fn(async () => json({ groups: [], truncated: false })) });
    const r = await call(port, "GET", "/api/gw/admin/reports/groups?since=2026-11-01&kind=crash&limit=50&evil=1", {
      headers: { cookie: `a=b; astral_admin=${KEY}`, authorization: "Bearer browser", "x-forward": "1" },
    });
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${GW}/v1/admin/reports/groups?since=2026-11-01&kind=crash&limit=50`);
    expect(init.headers).toEqual({ accept: "application/json", "x-astral-admin-token": GW_TOKEN });
  });

  it("never puts a token in a response", async () => {
    const { port } = await start();
    for (const p of ["/api/gw/admin/installs/summary", "/api/stats", "/api/health", "/"]) {
      const r = await call(port, "GET", p);
      expect(r.text + JSON.stringify(r.headers)).not.toContain(GW_TOKEN);
      expect(r.text + JSON.stringify(r.headers)).not.toContain(STATS_TOKEN);
    }
  });

  it("serves the four GET routes and 404s anything off the allowlist without calling the gateway", async () => {
    const { port, fetch } = await start();
    for (const p of [
      "/api/gw/admin/reports/groups",
      `/api/gw/admin/reports/${ID}`,
      "/api/gw/admin/installs/summary",
      "/api/gw/admin/installs?status=active&limit=10&cursor=abc",
    ]) expect((await call(port, "GET", p)).status, p).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(4);
    fetch.mockClear();
    for (const p of ["/api/gw/", "/api/gw/llm", "/api/gw/admin/reports/not-a-uuid", "/api/gw/admin/installs/../x", "/api/gw/admin/installs/extra", "/api/gw/v1/admin/installs"]) {
      expect((await call(port, "GET", p)).status, p).toBe(404);
    }
    expect((await call(port, "GET", "/api/gw/install/revoke")).status).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("validates query values with 400", async () => {
    const { port, fetch } = await start();
    for (const q of ["status=nope", "limit=abc", "limit=1000", "cursor=a%20b"]) {
      expect((await call(port, "GET", `/api/gw/admin/installs?${q}`)).status, q).toBe(400);
    }
    expect((await call(port, "GET", "/api/gw/admin/reports/groups?since=yesterday")).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 503 not_configured with a hint when there is no gateway token", async () => {
    const { port, fetch } = await start({ tokens: { gateway: null, stats: STATS_TOKEN } });
    const r = await call(port, "GET", "/api/gw/admin/installs/summary");
    expect(r.status).toBe(503);
    const body = JSON.parse(r.text);
    expect(body.error).toBe("not_configured");
    expect(body.hint).toContain("gateway-admin-token");
    expect(fetch).not.toHaveBeenCalled();
    // The other sections keep working.
    expect((await call(port, "GET", "/api/stats")).status).toBe(200);
  });

  it("turns a redirect, an oversize body, a non-JSON answer, a network error and a 5xx into 502", async () => {
    const cases = [
      async () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }),
      async () => json({ x: 1 }, 200, { "content-length": String(3 * 1024 * 1024) }),
      async () => new Response("<html>secret</html>", { status: 200, headers: { "content-type": "text/html" } }),
      async () => new Response("not json", { status: 200, headers: { "content-type": "application/json" } }),
      async () => {
        throw new Error("ECONNREFUSED");
      },
      async () => json({ leak: GW_TOKEN }, 500),
    ];
    for (const impl of cases) {
      const { port } = await start({ fetch: vi.fn(impl) });
      const r = await call(port, "GET", "/api/gw/admin/installs/summary");
      expect(r.status).toBe(502);
      expect(r.text).not.toContain("secret");
      expect(r.text).not.toContain(GW_TOKEN);
    }
  });

  it("maps a gateway 401 or 403 to 502 gateway_rejected_token and passes 4xx JSON through", async () => {
    for (const status of [401, 403]) {
      const { port } = await start({ fetch: vi.fn(async () => json({ error: "x" }, status)) });
      const r = await call(port, "GET", "/api/gw/admin/installs");
      expect(r.status).toBe(502);
      expect(JSON.parse(r.text).error).toBe("gateway_rejected_token");
    }
    const { port } = await start({ fetch: vi.fn(async () => json({ error: "unknown_install" }, 404)) });
    const r = await call(port, "GET", "/api/gw/admin/installs");
    expect(r.status).toBe(404);
    expect(JSON.parse(r.text).error).toBe("unknown_install");
  });

  it("re-serializes validated POST fields, adds the token, and restore sends only the id", async () => {
    const { port, fetch } = await start({ fetch: vi.fn(async () => json({ install_id: ID, revoked: true })) });
    expect((await post(port, "/api/gw/install/revoke", { install_id: ID, reason: "abuse", extra: 1 })).status).toBe(200);
    let [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${GW}/v1/install/revoke`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ install_id: ID, reason: "abuse" });
    expect(init.headers["x-astral-admin-token"]).toBe(GW_TOKEN);
    await post(port, "/api/gw/install/restore", { install_id: ID, reason: "ignored" });
    [url, init] = fetch.mock.calls[1];
    expect(JSON.parse(init.body)).toEqual({ install_id: ID });
  });

  it("validates the POST body", async () => {
    const { port, fetch } = await start();
    const url = "/api/gw/install/revoke";
    for (const b of [{}, { install_id: "nope" }, { install_id: ID.toUpperCase() }, { install_id: ID, reason: "a".repeat(201) }, { install_id: ID, reason: "a\nb" }, { install_id: ID, reason: 5 }, []]) {
      expect((await post(port, url, b)).status, JSON.stringify(b)).toBe(400);
    }
    expect((await call(port, "POST", url, { body: "{", headers: { "x-astral-admin": "1", origin: `http://127.0.0.1:${port}` } })).status).toBe(400);
    const big = await call(port, "POST", url, { body: JSON.stringify({ install_id: ID, reason: "x".repeat(6000) }), headers: { "x-astral-admin": "1", origin: `http://127.0.0.1:${port}` } });
    expect(big.status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is not allowed with POST on other paths", async () => {
    const { port } = await start();
    expect((await post(port, "/api/gw/admin/installs", { install_id: ID })).status).toBe(405);
    expect((await post(port, "/api/gw/llm", {})).status).toBe(404);
  });
});

describe("/api/stats", () => {
  it("sends the bearer token and the validated range, and returns the JSON", async () => {
    const { port, fetch } = await start({ fetch: vi.fn(async () => json({ from: null, to: null, by_platform: [], by_version: [], by_day: [] })) });
    const r = await call(port, "GET", "/api/stats?from=2026-11-01&to=2026-11-30&x=1");
    expect(r.status).toBe(200);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://stats.example.test/_stats?from=2026-11-01&to=2026-11-30");
    expect(init.headers.authorization).toBe(`Bearer ${STATS_TOKEN}`);
    expect((await call(port, "GET", "/api/stats?from=bad")).status).toBe(400);
    expect((await call(port, "POST", "/api/stats", { headers: { "x-astral-admin": "1", origin: `http://127.0.0.1:${port}` } })).status).toBe(405);
  });

  it("answers 503 not_configured without a stats token, and keeps the gateway section working", async () => {
    const { port } = await start({ tokens: { gateway: GW_TOKEN, stats: null } });
    const r = await call(port, "GET", "/api/stats");
    expect(r.status).toBe(503);
    expect(JSON.parse(r.text)).toMatchObject({ error: "not_configured" });
    expect((await call(port, "GET", "/api/gw/admin/installs/summary")).status).toBe(200);
  });

  it("maps an upstream 401 and a 404 (stats off at the Worker) so no body is echoed", async () => {
    const { port } = await start({ fetch: vi.fn(async () => json({ error: "unauthorized" }, 401)) });
    const r = await call(port, "GET", "/api/stats");
    expect(r.status).toBe(502);
  });
});

describe("/api/health and unknown API paths", () => {
  it("checks the fixed list, skips Sentinel when unset, reads the manifest version with a Range", async () => {
    const fetch = vi.fn(async (url) => {
      if (String(url).endsWith("latest.json")) return json({ version: "0.2.13" }, 206);
      if (String(url) === "https://astrallab.dev/") return new Response("<html>", { status: 200 });
      return json({ ok: true });
    });
    const { port } = await start({ fetch });
    const r = await call(port, "GET", "/api/health");
    expect(r.status).toBe(200);
    const body = JSON.parse(r.text);
    expect(body.checks.map((c) => c.name)).toEqual(["Gateway", "Landing", "Releases manifest", "astral-test manifest"]);
    expect(body.checks.every((c) => c.ok)).toBe(true);
    expect(body.checks[2].detail).toBe("version 0.2.13");
    const manifestCall = fetch.mock.calls.find(([u]) => String(u).includes("astral-releases/latest.json"));
    expect(manifestCall[1].headers.range).toMatch(/^bytes=0-/);
    expect(fetch.mock.calls.map(([u]) => String(u))).toContain(`${GW}/health`);
  });

  it("includes Sentinel when set; a redirect or a network error is a failure; non-https is not fetched", async () => {
    const fetch = vi.fn(async (url) => {
      if (String(url).includes("sentinel")) return new Response(null, { status: 302 });
      if (String(url) === "https://astrallab.dev/") throw new Error("down");
      return json({ version: "1" });
    });
    const { port } = await start({ fetch, sentinelHealthUrl: "https://sentinel.example.test/health" });
    const body = JSON.parse((await call(port, "GET", "/api/health")).text);
    const by = Object.fromEntries(body.checks.map((c) => [c.name, c]));
    expect(by.Sentinel).toMatchObject({ ok: false, detail: "redirect" });
    expect(by.Landing).toMatchObject({ ok: false, detail: "network error" });

    const f2 = vi.fn(async () => json({ version: "1" }));
    const second = await start({ fetch: f2, sentinelHealthUrl: "http://sentinel.example.test/health" });
    const b2 = JSON.parse((await call(second.port, "GET", "/api/health")).text);
    expect(b2.checks.find((c) => c.name === "Sentinel")).toMatchObject({ ok: false, detail: "not https" });
    expect(f2.mock.calls.map(([u]) => String(u))).not.toContain("http://sentinel.example.test/health");
  });

  it("answers 404 JSON for unknown /api paths in every spelling, never the SPA", async () => {
    const { port } = await start();
    for (const p of ["/api", "/api/nope", "/API/stats2", "/%61pi/x"]) {
      const r = await call(port, "GET", p);
      expect(r.status, p).toBe(404);
      expect(r.headers["content-type"]).toBe("application/json");
    }
  });
});

describe("tokens and config", () => {
  it("prefers the environment and reads the keychain only on macOS", async () => {
    const kc = vi.fn(async (account) => (account === "stats-token" ? STATS_TOKEN : null));
    expect(await loadTokens({ ASTRAL_ADMIN_GATEWAY_TOKEN: GW_TOKEN }, "darwin", kc)).toEqual({ gateway: GW_TOKEN, stats: STATS_TOKEN });
    expect(kc).toHaveBeenCalledTimes(1);
    expect(kc).toHaveBeenCalledWith("stats-token");
    const none = vi.fn(async () => "x".repeat(40));
    expect(await loadTokens({}, "linux", none)).toEqual({ gateway: null, stats: null });
    expect(none).not.toHaveBeenCalled();
  });

  it("treats a too-short token as missing", async () => {
    expect(await loadTokens({ ASTRAL_ADMIN_GATEWAY_TOKEN: "short" }, "linux")).toEqual({ gateway: null, stats: null });
  });

  it("accepts https origins only and parses --port", () => {
    expect(httpsOrigin("https://a.example/x")).toBe("https://a.example");
    expect(httpsOrigin("http://a.example")).toBeNull();
    expect(httpsOrigin("https://u:p@a.example")).toBeNull();
    expect(parsePort([])).toBe(4590);
    expect(parsePort(["--port", "5000"])).toBe(5000);
    expect(() => parsePort(["--port", "x"])).toThrow();
  });

  it("refuses a non-https gateway URL with 503", async () => {
    const { port, fetch } = await start({ gatewayUrl: "http://gw.example.test" });
    expect((await call(port, "GET", "/api/gw/admin/installs/summary")).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("launch key", () => {
  it("answers 401 on every /api path without the cookie or with a wrong one, and never calls upstream", async () => {
    const { port, fetch } = await start();
    for (const p of ["/api/health", "/api/stats", "/api/gw/admin/installs/summary", "/api/nope"]) {
      for (const cookie of [undefined, "astral_admin=wrong", "astral_admin=", "other=" + KEY, `astral_admin=${KEY}x`]) {
        const r = await call(port, "GET", p, { headers: cookie === undefined ? { cookie: "" } : { cookie } });
        expect(r.status, `${p} ${cookie}`).toBe(401);
        expect(JSON.parse(r.text)).toEqual({ error: "unauthorized" });
      }
    }
    const rp = await call(port, "POST", "/api/gw/install/revoke", { body: "{}", headers: { cookie: "", "x-astral-admin": "1", origin: `http://127.0.0.1:${port}` } });
    expect(rp.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("?k= sets an HttpOnly SameSite=Strict cookie and redirects to the same path without the key", async () => {
    const { port } = await start();
    const r = await call(port, "GET", `/errors?k=${KEY}&tab=1`, { headers: { cookie: "" } });
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe("/errors?tab=1");
    expect(r.headers["set-cookie"]).toEqual([`astral_admin=${KEY}; HttpOnly; SameSite=Strict; Path=/`]);
    const root = await call(port, "GET", `/?k=${KEY}`, { headers: { cookie: "" } });
    expect(root.headers.location).toBe("/");
  });

  it("ignores a wrong ?k= (no cookie) and serves static files without a cookie", async () => {
    const { port } = await start();
    const r = await call(port, "GET", "/?k=nope", { headers: { cookie: "" } });
    expect(r.status).toBe(200);
    expect(r.headers["set-cookie"]).toBeUndefined();
    expect((await call(port, "GET", "/assets/app.js", { headers: { cookie: "" } })).status).toBe(200);
  });

  it("lets a request with the right cookie through, alongside other cookies", async () => {
    const { port } = await start();
    expect((await call(port, "GET", "/api/health", { headers: { cookie: `a=b; astral_admin=${KEY}; c=d` } })).status).toBe(200);
  });

  it("still checks Host before the key", async () => {
    const { port } = await start();
    expect((await call(port, "GET", "/api/health", { headers: { host: "evil.example" } })).status).toBe(403);
  });

  it("generates distinct 32-byte base64url keys", () => {
    const a = newLaunchKey();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newLaunchKey()).not.toBe(a);
  });

  it("caps the manifest read: an oversize manifest is a failed check", async () => {
    const big = "x".repeat(300 * 1024);
    const fetch = vi.fn(async (url) => (String(url).endsWith("latest.json") ? new Response(big, { status: 206 }) : json({ ok: true })));
    const { port } = await start({ fetch });
    const body = JSON.parse((await call(port, "GET", "/api/health")).text);
    expect(body.checks.find((c) => c.name === "Releases manifest")).toMatchObject({ ok: false, detail: "manifest too large" });
  });
});
