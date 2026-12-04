import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { resetAccessKeyCache } from "../src/access";
import type { Env } from "../src/env";

const TEAM = "astral-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const KID = "test-kid-1";
const TOKEN = "t".repeat(40);
const ORIGIN = "https://admin.astrallab.dev";
const UUID = "123e4567-e89b-42d3-a456-426614174000";

const b64u = (b: ArrayBuffer | string): string => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let key: CryptoKeyPair;
let jwk: JsonWebKey;
let jwt: string;

beforeAll(async () => {
  key = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  jwk = await crypto.subtle.exportKey("jwk", key.publicKey);
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
  const p = b64u(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}`, email: "owner@example.com", exp: now + 3600, nbf: now - 60 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(`${h}.${p}`));
  jwt = `${h}.${p}.${b64u(sig)}`;
});

const files: Record<string, { body: string; type: string }> = {
  "/index.html": { body: "<!doctype html><div id=app></div>", type: "text/html" },
  "/assets/app-abc.js": { body: "console.log(1)", type: "text/javascript" },
};
const assetsFetch = vi.fn(async (req: Request) => {
  const f = files[new URL(req.url).pathname];
  return f ? new Response(req.method === "HEAD" ? null : f.body, { headers: { "content-type": f.type } }) : new Response("nf", { status: 404 });
});

const upstream = vi.fn();
const env = (over: Partial<Env> = {}): Env => ({
  DB: { prepare: () => ({ bind() { return this; }, run: async () => ({}), all: async () => ({ results: [] }) }) } as unknown as Env["DB"],
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
  ADMIN_EMAILS: "owner@example.com",
  GATEWAY_ADMIN_TOKEN: TOKEN,
  ASSETS: { fetch: assetsFetch },
  ...over,
});

async function call(path: string, init: RequestInit = {}, e: Env = env(), withJwt = true) {
  const headers = new Headers(init.headers);
  if (withJwt) headers.set("cf-access-jwt-assertion", jwt);
  return worker.fetch(new Request(ORIGIN + path, { ...init, headers }), e, { waitUntil() {}, passThroughOnException() {} });
}

const jsonRes = (body: unknown, status = 200, type = "application/json") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": type } });

beforeEach(() => {
  resetAccessKeyCache();
  assetsFetch.mockClear();
  upstream.mockReset();
  upstream.mockImplementation(async (u: string | Request) => {
    if (String(u).includes("/cdn-cgi/access/certs")) return new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] }));
    return jsonRes({ ok: true });
  });
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const gwCalls = () => upstream.mock.calls.filter(([u]) => !String(u).includes("/cdn-cgi/"));

describe("static panel", () => {
  it("never reads a different asset host from //evil paths", async () => {
    for (const path of ["/admin//evil.com/x.js", "/admin///x.js", "/admin/assets//x.js"]) {
      expect((await call(path)).status, path).toBe(404);
    }
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it("sends a restrictive CSP on JSON and error responses", async () => {
    const csp = "default-src 'none'; frame-ancestors 'none'";
    expect((await call("/admin/api/gw/admin/installs")).headers.get("content-security-policy")).toBe(csp);
    expect((await call("/admin/api/gw/nope")).headers.get("content-security-policy")).toBe(csp);
    expect((await call("/admin/api/health")).headers.get("content-security-policy")).toBe(csp);
    expect((await call("/admin/", {}, env(), false)).headers.get("content-security-policy")).toBe(csp);
  });

  it("serves no asset and no API without a valid Access token", async () => {
    for (const path of ["/admin/", "/admin/assets/app-abc.js", "/admin/api/health", "/admin/api/gw/admin/installs", "/admin/errors"]) {
      expect((await call(path, {}, env(), false)).status).toBe(403);
    }
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(gwCalls()).toHaveLength(0);
  });

  it("answers 404 for everything when Access is not configured", async () => {
    const e = env({ ACCESS_AUD: "" });
    for (const path of ["/admin/", "/admin/assets/app-abc.js", "/admin/api/gw/admin/installs"]) {
      expect((await call(path, {}, e)).status).toBe(404);
    }
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it("maps /admin/assets/x to the asset /assets/x with immutable private caching", async () => {
    const res = await call("/admin/assets/app-abc.js");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log(1)");
    expect(new URL(assetsFetch.mock.calls[0][0].url).pathname).toBe("/assets/app-abc.js");
    expect(res.headers.get("cache-control")).toContain("private");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("falls back to index.html for SPA routes, with the CSP and no-store", async () => {
    for (const path of ["/admin/", "/admin/errors", "/admin/downloads", "/admin"]) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('id=app');
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const csp = res.headers.get("content-security-policy")!;
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("form-action 'none'");
      expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    }
  });

  it("does not fall back to index.html for a missing file", async () => {
    expect((await call("/admin/assets/missing.js")).status).toBe(404);
  });

  it("refuses encoded separators and non-GET methods", async () => {
    expect((await call("/admin/assets/..%2f..%2fsecret")).status).toBe(404);
    expect((await call("/admin/x%5cy")).status).toBe(404);
    expect((await call("/admin/", { method: "POST" })).status).toBe(405);
  });

  it("answers 503 when the panel is not built", async () => {
    const res = await call("/admin/", {}, env({ ASSETS: undefined }));
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("admin panel not built");
    const empty = env({ ASSETS: { fetch: async () => new Response("", { status: 404 }) } });
    expect((await call("/admin/", {}, empty)).status).toBe(503);
  });
});

describe("gateway proxy: GET", () => {
  it("adds the token, forwards only the allowlisted query and never the Access JWT or cookies", async () => {
    upstream.mockImplementation(async (u: string | Request) =>
      String(u).includes("/cdn-cgi/") ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] })) : jsonRes({ groups: [], truncated: false }),
    );
    const res = await call("/admin/api/gw/admin/reports/groups?since=2026-11-01&kind=panic&limit=50&evil=1&status=x", {
      headers: { cookie: "CF_Authorization=secret", authorization: "Bearer user" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const [url, init] = gwCalls()[0];
    const u = new URL(String(url));
    expect(u.origin + u.pathname).toBe("https://astral-gateway.perseusoft.tech/v1/admin/reports/groups");
    expect([...u.searchParams.keys()].sort()).toEqual(["kind", "limit", "since"]);
    const h = new Headers(init.headers);
    expect(h.get("x-astral-admin-token")).toBe(TOKEN);
    expect(h.get("cf-access-jwt-assertion")).toBeNull();
    expect(h.get("cookie")).toBeNull();
    expect(h.get("authorization")).toBeNull();
    expect(init.redirect).toBe("manual");
  });

  it("serves the four GET routes, including a uuid report", async () => {
    for (const p of ["admin/reports/groups", `admin/reports/${UUID}`, "admin/installs/summary", "admin/installs?status=active&limit=10&cursor=abc_-="]) {
      expect((await call(`/admin/api/gw/${p}`)).status).toBe(200);
    }
    expect(gwCalls()).toHaveLength(4);
    expect(String(gwCalls()[3][0])).toContain("status=active&limit=10&cursor=abc_-%3D");
  });

  it("rejects anything off the allowlist with 404 and never calls the gateway", async () => {
    const bad = [
      "admin/other",
      "admin/reports/not-a-uuid",
      `admin/reports/${UUID.toUpperCase()}`,
      `admin/reports/${UUID}/extra`,
      "admin/../install/revoke",
      "admin/%2e%2e/install/revoke",
      "admin%2finstalls",
      "admin/installs/",
      "install/revoke/",
      "v1/admin/installs",
      "",
      "admin/installs%00",
    ];
    for (const p of bad) {
      const res = await call(`/admin/api/gw/${p}`);
      // URL normalisation turns the traversal spellings into the real POST-only path: a GET is refused.
      expect([404, 405], p).toContain(res.status);
    }
    expect(gwCalls()).toHaveLength(0);
  });

  it("answers 405 for the wrong method on a known path", async () => {
    expect((await call("/admin/api/gw/admin/installs", { method: "DELETE" })).status).toBe(405);
    expect((await call("/admin/api/gw/install/revoke")).status).toBe(405);
  });

  it("validates query values (400) instead of forwarding them", async () => {
    for (const q of ["since=yesterday", "kind=a%20b", "limit=abc", "limit=1000"]) {
      expect((await call(`/admin/api/gw/admin/reports/groups?${q}`)).status, q).toBe(400);
    }
    expect((await call("/admin/api/gw/admin/installs?status=bogus")).status).toBe(400);
    expect((await call("/admin/api/gw/admin/installs?cursor=a%2Fb")).status).toBe(400);
    expect(gwCalls()).toHaveLength(0);
  });

  it("answers 503 without a long enough admin token, 503 for a non-https gateway URL", async () => {
    for (const t of [undefined, "short"]) {
      const res = await call("/admin/api/gw/admin/installs", {}, env({ GATEWAY_ADMIN_TOKEN: t }));
      expect(res.status).toBe(503);
      expect((await res.json()).message).toBe("gateway admin token not configured");
    }
    expect((await call("/admin/api/gw/admin/installs", {}, env({ GATEWAY_URL: "http://gw.example.com" }))).status).toBe(503);
    expect(gwCalls()).toHaveLength(0);
  });

  it("uses GATEWAY_URL when set (origin only)", async () => {
    await call("/admin/api/gw/admin/installs", {}, env({ GATEWAY_URL: "https://gw.example.com/ignored" }));
    expect(String(gwCalls()[0][0])).toMatch(/^https:\/\/gw\.example\.com\/v1\/admin\/installs/);
  });

  it("turns a redirect into 502", async () => {
    upstream.mockImplementation(async (u: string | Request) =>
      String(u).includes("/cdn-cgi/") ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] })) : new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    );
    const res = await call("/admin/api/gw/admin/installs");
    expect(res.status).toBe(502);
    expect(res.headers.get("location")).toBeNull();
  });

  it("turns an oversize body (declared or streamed) into 502", async () => {
    const big = "x".repeat(2 * 1024 * 1024 + 10);
    for (const mk of [
      () => new Response(JSON.stringify({ a: big }), { headers: { "content-type": "application/json" } }),
      () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } }), { headers: { "content-type": "application/json" } }),
    ]) {
      upstream.mockImplementation(async (u: string | Request) => (String(u).includes("/cdn-cgi/") ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] })) : mk()));
      expect((await call("/admin/api/gw/admin/installs")).status).toBe(502);
      resetAccessKeyCache();
    }
  });

  it("refuses a non-JSON answer and maps a gateway 401 to 502, not a session error", async () => {
    const answer = (r: Response) =>
      upstream.mockImplementation(async (u: string | Request) => (String(u).includes("/cdn-cgi/") ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] })) : r));
    answer(new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect((await call("/admin/api/gw/admin/installs")).status).toBe(502);
    resetAccessKeyCache();
    answer(jsonRes({ error: "unauthorized" }, 401));
    expect((await call("/admin/api/gw/admin/installs")).status).toBe(502);
  });

  it("passes the gateway status and JSON through (404, 400, 503)", async () => {
    for (const status of [404, 400, 503]) {
      resetAccessKeyCache();
      upstream.mockImplementation(async (u: string | Request) => (String(u).includes("/cdn-cgi/") ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] })) : jsonRes({ error: "NOT_FOUND" }, status)));
      const res = await call("/admin/api/gw/admin/installs");
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: "NOT_FOUND" });
    }
  });
});

describe("gateway proxy: POST", () => {
  const post = (path: string, body: unknown, headers: Record<string, string> = { "x-astral-admin": "1", origin: ORIGIN }) =>
    call(`/admin/api/gw/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

  it("needs X-Astral-Admin: 1 and the exact Origin", async () => {
    for (const headers of [{}, { "x-astral-admin": "1" }, { origin: ORIGIN }, { "x-astral-admin": "1", origin: "https://evil.example" }, { "x-astral-admin": "0", origin: ORIGIN }, { "x-astral-admin": "1", origin: "https://astrallab.dev.evil.example" }]) {
      expect((await post("install/revoke", { install_id: UUID }, headers)).status, JSON.stringify(headers)).toBe(403);
    }
    expect(gwCalls()).toHaveLength(0);
  });

  it("logs CSRF refusals and 400/413 on POST with the user and action, never a token", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await post("install/revoke", { install_id: UUID }, {});
    await post("install/revoke", "{not json");
    await post("install/revoke", { install_id: "x".repeat(5000) });
    const lines = log.mock.calls.map((c) => JSON.parse(String(c[0])));
    expect(lines.map((l) => [l.status, l.refused])).toEqual([[403, "csrf_check_failed"], [400, "invalid_body"], [413, "body_too_large"]]);
    for (const l of lines) expect(l).toMatchObject({ audit: "admin-gw", user: "owner@example.com", action: "revoke" });
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
  });

  it("accepts only the UUID install ids the gateway mints", async () => {
    for (const id of ["install-123", "ABCDEFGH", "123E4567-E89B-42D3-A456-426614174000", `${UUID}0`]) {
      expect((await post("install/revoke", { install_id: id })).status, id).toBe(400);
    }
    expect((await post("install/revoke", { install_id: UUID })).status).toBe(200);
  });

  it("re-serializes validated fields, adds the token and logs who did it, without a token", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const res = await post("install/revoke", { install_id: UUID, reason: "abuse", extra: "dropped" });
    expect(res.status).toBe(200);
    const [url, init] = gwCalls()[0];
    expect(String(url)).toBe("https://astral-gateway.perseusoft.tech/v1/install/revoke");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ install_id: UUID, reason: "abuse" }));
    const h = new Headers(init.headers);
    expect(h.get("x-astral-admin-token")).toBe(TOKEN);
    expect(h.get("cf-access-jwt-assertion")).toBeNull();
    const line = String(log.mock.calls[0][0]);
    expect(JSON.parse(line)).toMatchObject({ audit: "admin-gw", user: "owner@example.com", action: "revoke", install_id: UUID, status: 200 });
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain(jwt);
  });

  it("restores with only the install id", async () => {
    await post("install/restore", { install_id: UUID, reason: "dropped" });
    expect(gwCalls()[0][1].body).toBe(JSON.stringify({ install_id: UUID }));
  });

  it("validates the body", async () => {
    const bad: unknown[] = [
      "not json",
      "[]",
      {},
      { install_id: 5 },
      { install_id: "short" },
      { install_id: "has space 123" },
      { install_id: "../../etc/passwd" },
      { install_id: UUID, reason: "x".repeat(201) },
      { install_id: UUID, reason: "line\nbreak" },
      { install_id: UUID, reason: 5 },
    ];
    for (const b of bad) expect((await post("install/revoke", b)).status, JSON.stringify(b)).toBe(400);
    expect((await post("install/revoke", { install_id: UUID, reason: "y".repeat(5000) })).status).toBe(413);
    expect(gwCalls()).toHaveLength(0);
  });

  it("is not allowed on other paths", async () => {
    expect((await post("admin/installs", { install_id: UUID })).status).toBe(405);
    expect((await post("install/enroll", { install_id: UUID })).status).toBe(404);
  });
});

describe("health", () => {
  const answers: Record<string, () => Response> = {
    "https://astral-gateway.perseusoft.tech/health": () => jsonRes({ status: "ok" }),
    "https://astrallab.dev/": () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    "https://downloads.astrallab.dev/astral-releases/latest.json": () => new Response(JSON.stringify({ version: "0.2.12" }), { status: 206 }),
    "https://downloads.astrallab.dev/astral-test/latest.json": () => new Response("nope", { status: 404 }),
  };
  beforeEach(() => {
    upstream.mockImplementation(async (u: string | Request) => {
      if (String(u).includes("/cdn-cgi/")) return new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID }] }));
      const f = answers[String(u)];
      if (!f) throw new Error(`unexpected ${String(u)}`);
      return f();
    });
  });

  it("checks the fixed list, skips Sentinel when unset, parses the manifest version", async () => {
    const res = await call("/admin/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(typeof body.ts).toBe("string");
    const by = Object.fromEntries(body.checks.map((c: { name: string }) => [c.name, c]));
    expect(Object.keys(by)).toEqual(["Gateway", "Landing", "Releases manifest", "astral-test manifest"]);
    expect(by.Gateway).toMatchObject({ ok: true, status: 200 });
    expect(by["Releases manifest"]).toMatchObject({ ok: true, status: 206, detail: "version 0.2.12" });
    expect(by["astral-test manifest"]).toMatchObject({ ok: false, status: 404 });
    expect(typeof by.Gateway.ms).toBe("number");
    for (const [, init] of gwCalls()) expect(init.redirect).toBe("manual");
    // The routed manifest is read with a small range so the counter does not count the check.
    const manifestCall = gwCalls().find(([u]) => String(u).endsWith("astral-releases/latest.json"))!;
    expect(new Headers(manifestCall[1].headers).get("range")).toMatch(/^bytes=0-\d+$/);
  });

  it("includes Sentinel when SENTINEL_HEALTH_URL is set; a redirect or a network error is a failure", async () => {
    answers["https://sentinel.example.com/health"] = () => new Response(null, { status: 301 });
    answers["https://astrallab.dev/"] = () => {
      throw new Error("boom");
    };
    const body = await (await call("/admin/api/health", {}, env({ SENTINEL_HEALTH_URL: "https://sentinel.example.com/health" }))).json();
    const by = Object.fromEntries(body.checks.map((c: { name: string }) => [c.name, c]));
    expect(by.Sentinel).toMatchObject({ ok: false, status: 301, detail: "redirect" });
    expect(by.Landing).toMatchObject({ ok: false, status: 0, detail: "network error" });
  });

  it("refuses a non-https Sentinel URL without fetching it", async () => {
    const body = await (await call("/admin/api/health", {}, env({ SENTINEL_HEALTH_URL: "http://sentinel.example.com/health" }))).json();
    expect(body.checks.find((c: { name: string }) => c.name === "Sentinel")).toMatchObject({ ok: false, detail: "not https" });
    expect(gwCalls().some(([u]) => String(u).startsWith("http://"))).toBe(false);
  });

  it("is not reachable without Access, and only by GET", async () => {
    expect((await call("/admin/api/health", {}, env(), false)).status).toBe(403);
    expect((await call("/admin/api/health", { method: "POST" })).status).toBe(405);
  });
});
