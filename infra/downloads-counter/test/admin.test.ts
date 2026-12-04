import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { resetAccessKeyCache } from "../src/access";
import type { D1Like, D1Statement, Env } from "../src/env";

const TEAM = "astral-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const URL_DASH = "https://admin.astrallab.dev/";
const URL_API = "https://admin.astrallab.dev/api/stats";
const KID = "test-kid-1";

const b64u = (b: ArrayBuffer | Uint8Array | string): string => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };

let good: CryptoKeyPair;
let other: CryptoKeyPair;
let goodJwk: JsonWebKey;

beforeAll(async () => {
  good = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  other = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  goodJwk = await crypto.subtle.exportKey("jwk", good.publicKey);
});

async function sign(claims: Record<string, unknown>, key = good.privateKey, header: Record<string, unknown> = {}) {
  const h = b64u(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT", ...header }));
  const p = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

const nowS = () => Math.floor(Date.now() / 1000);
const claims = (over: Record<string, unknown> = {}) => ({
  aud: [AUD],
  iss: `https://${TEAM}`,
  email: "owner@example.com",
  exp: nowS() + 600,
  nbf: nowS() - 60,
  ...over,
});

const certsFetch = vi.fn();

function fakeDb(): D1Like {
  return {
    prepare(sql: string): D1Statement {
      const st: D1Statement = {
        bind: () => st,
        run: async () => ({}),
        all: async <T>() => {
          const col = /GROUP BY (\w+), kind/.exec(sql)![1];
          return { results: [{ [col]: col === "day" ? "2026-11-01" : col === "version" ? "v0.2.10" : "linux-deb", kind: "download", hits: 4 }] as T[] };
        },
      };
      return st;
    },
  };
}

const ASSETS = { fetch: async () => new Response("<!doctype html><title>x</title>", { headers: { "content-type": "text/html" } }) };
const CONFIGURED: Partial<Env> = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_EMAILS: "owner@example.com", ASSETS };

async function call(url: string, jwt: string | null, env: Partial<Env> = CONFIGURED, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (jwt) headers.set("cf-access-jwt-assertion", jwt);
  return worker.fetch(
    new Request(url, { ...init, headers }),
    { DB: fakeDb(), ...env },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

beforeEach(() => {
  resetAccessKeyCache();
  certsFetch.mockReset();
  certsFetch.mockImplementation(async (u: string) => {
    expect(u).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: [{ ...goodJwk, kid: KID }] }));
  });
  vi.stubGlobal("fetch", certsFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("admin access control", () => {
  it("serves the dashboard and the API for a valid Access token", async () => {
    const jwt = await sign(claims());
    const dash = await call(URL_DASH, jwt);
    expect(dash.status).toBe(200);
    expect(dash.headers.get("content-type")).toContain("text/html");
    expect(dash.headers.get("content-security-policy")).toContain("default-src 'self'");
    const api = await call(`${URL_API}?from=2026-11-01`, jwt);
    expect(api.status).toBe(200);
    const body = await api.json();
    expect(body.by_platform[0]).toMatchObject({ platform: "linux-deb", kind: "download", hits: 4 });
    expect(api.headers.get("access-control-allow-origin")).toBeNull();
    expect(api.headers.get("cache-control")).toBe("no-store");
  });

  it("caches the certs between requests", async () => {
    const jwt = await sign(claims());
    await call(URL_DASH, jwt);
    await call(URL_API, jwt);
    expect(certsFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts aud as a plain string", async () => {
    expect((await call(URL_DASH, await sign(claims({ aud: AUD })))).status).toBe(200);
  });

  const rejected: [string, () => Promise<string | null>][] = [
    ["no token", async () => null],
    ["garbage", async () => "not.a.jwt"],
    ["expired", async () => sign(claims({ exp: nowS() - 3600 }))],
    ["not yet valid", async () => sign(claims({ nbf: nowS() + 3600 }))],
    ["wrong aud", async () => sign(claims({ aud: ["b".repeat(64)] }))],
    ["wrong iss", async () => sign(claims({ iss: "https://evil.cloudflareaccess.com" }))],
    ["bad signature (another key, same kid)", async () => sign(claims(), other.privateKey)],
    ["unknown kid", async () => sign(claims(), good.privateKey, { kid: "nope" })],
    ["alg none", async () => sign(claims(), good.privateKey, { alg: "none" })],
    ["no exp", async () => sign(claims({ exp: undefined }))],
  ];
  for (const [name, make] of rejected) {
    it(`answers 403 for ${name}, on both paths`, async () => {
      const jwt = await make();
      expect((await call(URL_DASH, jwt)).status).toBe(403);
      expect((await call(URL_API, jwt)).status).toBe(403);
    });
  }

  it("never trusts the authenticated-email header on its own", async () => {
    const res = await call(URL_DASH, null, CONFIGURED, { headers: { "cf-access-authenticated-user-email": "owner@example.com" } });
    expect(res.status).toBe(403);
  });

  it("fails closed with 403 when the certs cannot be fetched", async () => {
    certsFetch.mockImplementation(async () => {
      throw new Error("network");
    });
    expect((await call(URL_DASH, await sign(claims()))).status).toBe(403);
  });

  it("enforces the email allowlist when set", async () => {
    const env = { ...CONFIGURED, ADMIN_EMAILS: "Owner@Example.com, other@example.com" };
    expect((await call(URL_DASH, await sign(claims()), env)).status).toBe(200);
    expect((await call(URL_DASH, await sign(claims({ email: "intruder@example.com" })), env)).status).toBe(403);
    expect((await call(URL_DASH, await sign(claims({ email: undefined })), env)).status).toBe(403);
  });

  it("fails closed when ADMIN_EMAILS is empty or blank: 404 and no certs fetch", async () => {
    const jwt = await sign(claims());
    for (const emails of [undefined, "", " , ,"]) {
      const env = { ...CONFIGURED, ADMIN_EMAILS: emails };
      expect((await call(URL_DASH, jwt, env)).status).toBe(404);
      expect((await call(URL_API, jwt, env)).status).toBe(404);
    }
    expect(certsFetch).not.toHaveBeenCalled();
  });

  it("refuses a valid Access identity without an email claim (service token)", async () => {
    const res = await call(URL_API, await sign(claims({ email: undefined, common_name: "svc.access" })));
    expect(res.status).toBe(403);
  });

  it("answers 404 on both paths when the configuration is unset or invalid", async () => {
    const jwt = await sign(claims());
    for (const env of [{}, { ACCESS_AUD: AUD }, { ACCESS_TEAM_DOMAIN: TEAM }, { ACCESS_TEAM_DOMAIN: "evil.example.com", ACCESS_AUD: AUD }]) {
      expect((await call(URL_DASH, jwt, env)).status).toBe(404);
      expect((await call(URL_API, jwt, env)).status).toBe(404);
    }
    expect(certsFetch).not.toHaveBeenCalled();
  });

  it("covers encoded and upper-case spellings of /api, and unknown API paths are 404 JSON after auth, never the SPA", async () => {
    expect((await call("https://admin.astrallab.dev/%41pi/stats", null)).status).toBe(403);
    expect((await call("https://admin.astrallab.dev/API/x", null)).status).toBe(403);
    const jwt = await sign(claims());
    for (const path of ["/api/other", "/API/other", "/api", "/api/"]) {
      const res = await call(`https://admin.astrallab.dev${path}`, jwt);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type")).toContain("json");
    }
  });

  it("answers 405 to non-GET after auth", async () => {
    expect((await call(URL_API, await sign(claims()), CONFIGURED, { method: "POST" })).status).toBe(405);
  });
});

describe("hosts", () => {
  it("does not serve the panel or the API on the apex (astrallab.dev): it is passed through", async () => {
    const origin = new Response("site", { status: 404 });
    const fetchMock = vi.fn(async () => origin);
    vi.stubGlobal("fetch", fetchMock);
    const jwt = await sign(claims());
    for (const path of ["/", "/api/stats", "/api/gw/admin/installs"]) {
      expect(await call(`https://astrallab.dev${path}`, jwt)).toBe(origin);
    }
    expect(certsFetch).not.toHaveBeenCalled();
  });

  it("admin host: every path is Access-checked first, nothing is passed through", async () => {
    const passThrough = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    certsFetch.mockImplementation(async () => new Response(JSON.stringify({ keys: [{ ...goodJwk, kid: KID }] })));
    fetchMock.mockImplementation((u: string | Request) => certsFetch(u));
    const run = (path: string, jwt: string | null) =>
      worker.fetch(
        new Request(`https://admin.astrallab.dev${path}`, { headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} }),
        { DB: fakeDb(), ...CONFIGURED } as Env,
        { waitUntil() {}, passThroughOnException: passThrough },
      );
    expect((await run("/", null)).status).toBe(403);
    expect((await run("/other", null)).status).toBe(403);
    const jwt = await sign(claims());
    // The root is the SPA itself, not a redirect.
    const root = await run("/", jwt);
    expect(root.status).toBe(200);
    expect(root.headers.get("location")).toBeNull();
    expect((await run("/api/nope", jwt)).status).toBe(404);
    expect(passThrough).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(([u]) => String(u).includes("/cdn-cgi/access/certs"))).toBe(true);
  });

  it("registers passThroughOnException only on the downloads hosts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("o")));
    const passThrough = vi.fn();
    await worker.fetch(new Request("https://downloads.astrallab.dev/astral-releases/latest.json"), { DB: fakeDb() } as Env, { waitUntil() {}, passThroughOnException: passThrough });
    expect(passThrough).toHaveBeenCalledTimes(1);
  });

  it("does not serve the API on the downloads host: the origin answers, no data", async () => {
    const origin = new Response("origin says no", { status: 404 });
    const fetchMock = vi.fn(async () => origin);
    vi.stubGlobal("fetch", fetchMock);
    const init = await sign(claims());
    for (const [i, host] of ["downloads.astrallab.dev", "downloads.perseusoft.tech"].entries()) {
      const res = await call(`https://${host}/api/stats`, init);
      expect(res).toBe(origin);
      expect(fetchMock).toHaveBeenCalledTimes(i + 1);
    }
  });

  it("does not serve _stats on astrallab.dev: it is passed through", async () => {
    const origin = new Response("site", { status: 404 });
    vi.stubGlobal("fetch", vi.fn(async () => origin));
    const res = await call("https://astrallab.dev/astral-releases/_stats", null, { ...CONFIGURED, STATS_TOKEN: "t".repeat(40) }, { headers: { authorization: `Bearer ${"t".repeat(40)}` } });
    expect(res).toBe(origin);
  });
});

describe("Access keys and time", () => {
  const T0 = 1_800_000_000_000;
  const at = (ms: number) => vi.spyOn(Date, "now").mockReturnValue(ms);
  const secs = (ms: number) => Math.floor(ms / 1000);
  const tokenAt = (ms: number, over: Record<string, unknown> = {}, key = good.privateKey, header: Record<string, unknown> = {}) =>
    sign({ aud: [AUD], iss: `https://${TEAM}`, email: "owner@example.com", exp: secs(ms) + 600, nbf: secs(ms) - 60, ...over }, key, header);

  it("refetches an unknown kid at most once a minute, then picks up a rotated key", async () => {
    at(T0);
    expect((await call(URL_DASH, await tokenAt(T0))).status).toBe(200);
    expect(certsFetch).toHaveBeenCalledTimes(1);

    // The certs now carry a second key; a token signed with it is unknown to the cache.
    const otherJwk = await crypto.subtle.exportKey("jwk", other.publicKey);
    certsFetch.mockImplementation(async () => new Response(JSON.stringify({ keys: [{ ...goodJwk, kid: KID }, { ...otherJwk, kid: "kid-2" }] })));
    const rotated = await tokenAt(T0, {}, other.privateKey, { kid: "kid-2" });

    at(T0 + 10_000);
    expect((await call(URL_DASH, rotated)).status).toBe(403);
    expect(certsFetch).toHaveBeenCalledTimes(1);

    at(T0 + 61_000);
    expect((await call(URL_DASH, await tokenAt(T0 + 61_000, {}, other.privateKey, { kid: "kid-2" }))).status).toBe(200);
    expect(certsFetch).toHaveBeenCalledTimes(2);
  });

  it("refetches the certs once the cache is older than its TTL", async () => {
    at(T0);
    await call(URL_DASH, await tokenAt(T0));
    at(T0 + 5 * 60_000);
    await call(URL_DASH, await tokenAt(T0 + 5 * 60_000));
    expect(certsFetch).toHaveBeenCalledTimes(1);
    at(T0 + 11 * 60_000);
    expect((await call(URL_DASH, await tokenAt(T0 + 11 * 60_000))).status).toBe(200);
    expect(certsFetch).toHaveBeenCalledTimes(2);
  });

  it("answers 403 when the certs endpoint is not 200, and throttles retries too", async () => {
    certsFetch.mockImplementation(async () => new Response("nope", { status: 500 }));
    at(T0);
    expect((await call(URL_DASH, await tokenAt(T0))).status).toBe(403);
    at(T0 + 5_000);
    expect((await call(URL_DASH, await tokenAt(T0 + 5_000))).status).toBe(403);
    expect(certsFetch).toHaveBeenCalledTimes(1);
    certsFetch.mockImplementation(async () => new Response(JSON.stringify({ keys: [{ ...goodJwk, kid: KID }] })));
    at(T0 + 61_000);
    expect((await call(URL_DASH, await tokenAt(T0 + 61_000))).status).toBe(200);
    expect(certsFetch).toHaveBeenCalledTimes(2);
  });

  it("rejects an iss without https:// and a token with no aud", async () => {
    expect((await call(URL_DASH, await sign(claims({ iss: TEAM })))).status).toBe(403);
    expect((await call(URL_DASH, await sign(claims({ aud: undefined })))).status).toBe(403);
  });

  it("allows 30 s of clock skew on exp and nbf and no more", async () => {
    at(T0);
    const ok = async (over: Record<string, unknown>) => (await call(URL_DASH, await tokenAt(T0, over))).status;
    expect(await ok({ exp: secs(T0) - 30 })).toBe(200);
    expect(await ok({ exp: secs(T0) - 31 })).toBe(403);
    expect(await ok({ nbf: secs(T0) + 30 })).toBe(200);
    expect(await ok({ nbf: secs(T0) + 31 })).toBe(403);
  });

  it("answers 405 to HEAD after auth", async () => {
    expect((await call(URL_API, await sign(claims()), CONFIGURED, { method: "HEAD" })).status).toBe(405);
  });

  it("sends nosniff and noindex on errors and JSON", async () => {
    for (const res of [await call(URL_DASH, null), await call(URL_DASH, null, {}), await call(URL_API, await sign(claims()))]) {
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-robots-tag")).toContain("noindex");
    }
  });
});
