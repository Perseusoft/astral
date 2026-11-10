/**
 * The gate: app signature (X-Gateway-Sig), install proof (X-Astral-Install-Sig),
 * enrolment with proof of possession.
 *
 * Named `v1-…` for the reason in `v1-install-credential.test.ts`: it sorts after
 * every suite that pins `config.ts`, and pins nothing it asserts on. Settings are
 * read per call, so each case flips the environment in-process.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { Elysia } from "elysia";
import { createPrivateKey, generateKeyPairSync, createHmac, sign as edSign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vectors from "./fixtures/sig-v2-vectors.json";

let ownTmpDir: string | null = null;
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "gate-suite-secret-0123456789abcdefghijk";
if (!process.env.GATEWAY_METERING_DB) {
  ownTmpDir = mkdtempSync(join(tmpdir(), "astral-gate-"));
  process.env.GATEWAY_METERING_DB = join(ownTmpDir, "gate-test.sqlite");
}
process.env.LLM_PROVIDER_CHAIN ??= "";

const sig = await import("../src/middleware/gateway-sig.js");
const { installRoutes } = await import("../src/routes/install.js");
const { quotaGuard } = await import("../src/middleware/quota.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { chatRoutes } = await import("../src/routes/chat.js");
const { ttsRoutes } = await import("../src/routes/tts.js");
const { quotaRoutes } = await import("../src/routes/quota.js");
const { markRoutes } = await import("../src/routes/mark.js");
const { prismRoutes } = await import("../src/routes/prism.js");
const { healthRoutes } = await import("../src/routes/health.js");
const { ENROL_GLOBAL_KEY, enrolIpKey } = await import("../src/metering/identity.js");
const { resolveInstallSettings } = await import("../src/install/settings.js");
const { postureWarnings } = await import("../src/security-posture.js");
const { getMeteringStore, currentMeter } = await import("../src/metering/meter.js");
const { issueInstallToken } = await import("../src/install/token.js");

const store = getMeteringStore();

/* ────────────────────────────────────────────────────────────────────────
 * Helpers
 * ──────────────────────────────────────────────────────────────────────── */

const APP_KEY = vectors.appKey;
const KID = vectors.kid;
const SECOND_KEY = "second-app-key-second-app-key-second-app-key-0000";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

interface InstallKey {
  /** base64url of the 32 raw public-key bytes. */
  publicKey: string;
  sign: (canonical: string) => string;
}

function keyFromSeed(seed: Buffer): InstallKey {
  const priv = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const jwk = priv.export({ format: "jwk" }) as { x: string };
  return {
    publicKey: jwk.x,
    sign: (canonical) => edSign(null, Buffer.from(canonical), priv).toString("base64url"),
  };
}

function freshKey(): InstallKey {
  const { privateKey } = generateKeyPairSync("ed25519");
  const der = privateKey.export({ format: "der", type: "pkcs8" });
  return keyFromSeed(der.subarray(der.length - 32));
}

const fixtureKey = keyFromSeed(Buffer.from(vectors.ed25519SeedHex, "hex"));

interface Call {
  method?: string;
  path: string;
  body?: string;
  installId?: string;
  token?: string;
  ts?: number;
  /** App key: undefined = KID/APP_KEY, null = no X-Gateway-Sig header. */
  app?: { kid: string; secret: string } | null;
  /** Install key signing the proof; undefined = no proof header. */
  proofKey?: InstallKey;
  /** Install id the PROOF names (defaults to `installId`). */
  proofInstallId?: string;
  /** Override what is sent as the body vs what was signed. */
  sentBody?: string;
}

function build(call: Call): Request {
  const method = call.method ?? "POST";
  const body = call.body ?? (method === "GET" ? "" : "{}");
  const ts = call.ts ?? Date.now();
  const canonicalFor = (id: string) =>
    sig.canonicalString({
      method,
      pathAndQuery: call.path,
      tsMs: ts,
      bodySha256: sig.sha256Hex(Buffer.from(body)),
      installId: id,
    });
  // A fresh address and device per call, so the free-tier allowances (3 per
  // device, 60 per address per day) are never what a case ends up testing.
  const octet = () => Math.floor(Math.random() * 250) + 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}`,
    "x-astral-device-id": crypto.randomUUID(),
  };
  const app = call.app === undefined ? { kid: KID, secret: APP_KEY } : call.app;
  if (app) {
    headers["x-gateway-sig"] = `v2.${app.kid}.${ts}.${createHmac("sha256", app.secret)
      .update(canonicalFor(call.installId ?? ""))
      .digest("hex")}`;
  }
  if (call.token) headers["x-astral-install"] = call.token;
  if (call.proofKey) {
    headers["x-astral-install-sig"] = `v1.${ts}.${call.proofKey.sign(
      canonicalFor(call.proofInstallId ?? call.installId ?? "")
    )}`;
  }
  return new Request(`http://localhost${call.path}`, {
    method,
    headers,
    ...(method === "GET" ? {} : { body: call.sentBody ?? body }),
  });
}

const ENV_KEYS = [
  "GATEWAY_API_KEYS",
  "GATEWAY_API_KEY",
  "GATEWAY_SIG_MODE",
  "GATEWAY_INSTALL_MODE",
  "GATEWAY_INSTALL_POP",
  "GATEWAY_ENROLL_PER_IP_DAY",
  "GATEWAY_ENROLL_GLOBAL_DAY",
] as const;

const STRICT_ENV = {
  GATEWAY_SIG_MODE: "required",
  GATEWAY_INSTALL_MODE: "required",
  GATEWAY_INSTALL_POP: "required",
} as const;

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.GATEWAY_ENROLL_PER_IP_DAY = "100000";
  process.env.GATEWAY_ENROLL_GLOBAL_DAY = "100000";
});
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterAll(() => {
  if (ownTmpDir) rmSync(ownTmpDir, { recursive: true, force: true });
});

/** The assembled gateway, as `src/index.ts` mounts it. */
const gateway = new Elysia()
  .use(installRoutes)
  .use(chatRoutes)
  .use(llmRoutes)
  .use(ttsRoutes)
  .use(quotaRoutes)
  .use(markRoutes)
  .use(prismRoutes)
  .use(healthRoutes);

/** A metered probe, so install proofs are exercised through the real quota guard. */
const probe = new Elysia().use(
  new Elysia({ prefix: "/v1" }).use(quotaGuard).post("/probe", () => ({
    ok: true,
    installId: currentMeter()?.installId ?? null,
  }))
);

const settle = () => Bun.sleep(1);

async function enrol(opts: { key?: InstallKey; extra?: Partial<Call> } = {}) {
  const body = JSON.stringify({
    client: "astral-desktop/0.2.2 test",
    ...(opts.key ? { public_key: opts.key.publicKey } : {}),
  });
  const res = await gateway.handle(
    build({ path: "/v1/install/enroll", body, ...(opts.key ? { proofKey: opts.key } : {}), ...opts.extra })
  );
  return { res, json: (await res.json()) as any };
}

async function keyedInstall() {
  process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
  const key = freshKey();
  const { res, json } = await enrol({ key });
  expect(res.status).toBe(200);
  return { key, installId: json.install_id as string, token: json.token as string };
}

async function legacyInstall() {
  const installId = crypto.randomUUID();
  store.createInstall({ installId, client: "legacy" });
  const issued = await issueInstallToken(installId);
  return { installId, token: issued.token };
}

/* ────────────────────────────────────────────────────────────────────────
 * Vectors
 * ──────────────────────────────────────────────────────────────────────── */

describe("wire vectors", () => {
  for (const c of vectors.cases) {
    describe(c.name, () => {
      const body = Buffer.from(c.body, "utf8");
      it("hashes the raw body bytes", () => {
        expect(sig.sha256Hex(body)).toBe(c.bodySha256);
      });
      it("builds the canonical string", () => {
        expect(
          sig.canonicalString({
            method: c.method.toLowerCase(),
            pathAndQuery: c.path,
            tsMs: c.ts,
            bodySha256: c.bodySha256,
            installId: c.installId,
          })
        ).toBe(c.canonical);
      });
      it("parses the app-signature header", () => {
        const parsed = sig.parseAppSigHeader(c.headers["X-Gateway-Sig"]);
        expect(parsed).toEqual({
          kid: KID,
          tsMs: c.ts,
          mac: c.headers["X-Gateway-Sig"].split(".")[3],
        });
      });
      it("reproduces the HMAC and verifies it", () => {
        expect(c.headers["X-Gateway-Sig"].endsWith(sig.hmacHex(APP_KEY, c.canonical))).toBe(true);
        expect(
          sig.verifyAppSig({
            header: c.headers["X-Gateway-Sig"],
            method: c.method,
            pathAndQuery: c.path,
            bodySha256: c.bodySha256,
            installId: c.installId,
            keys: [{ kid: KID, secret: APP_KEY }],
            nowMs: c.ts + 1000,
          })
        ).toEqual({ ok: true, kid: KID });
      });
      it("parses and verifies the Ed25519 install proof", () => {
        const parsed = sig.parseInstallSigHeader(c.headers["X-Astral-Install-Sig"]);
        expect(parsed?.tsMs).toBe(c.ts);
        expect(sig.verifyEd25519(vectors.ed25519PublicKeyB64Url, c.canonical, parsed!.signature)).toBe(true);
        expect(sig.verifyEd25519(vectors.ed25519PublicKeyB64Url, c.canonical + "x", parsed!.signature)).toBe(false);
      });
    });
  }

  it("derives the fixture public key from the fixture seed", () => {
    expect(fixtureKey.publicKey).toBe(vectors.ed25519PublicKeyB64Url);
  });

  it("rejects malformed headers", () => {
    for (const bad of ["", "v1.t1.1.aa", "v2.t1.1", "v2..1.aa", "v2.t1.x.aa", `v2.t1.1.${"g".repeat(64)}`, `v2.${"k".repeat(17)}.1.${"a".repeat(64)}`]) {
      expect(sig.parseAppSigHeader(bad), bad).toBeNull();
    }
    expect(sig.parseInstallSigHeader("v2.1.abc")).toBeNull();
    expect(sig.parseInstallSigHeader("v1.1.short")).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Settings
 * ──────────────────────────────────────────────────────────────────────── */

describe("settings", () => {
  it("is off with no key configured", () => {
    expect(sig.resolveSigSettings({})).toEqual({ keys: [], mode: "off" });
    expect(sig.resolveSigSettings({ GATEWAY_SIG_MODE: "required" }).mode).toBe("off");
  });
  it("defaults to required once a key exists, and honours optional", () => {
    expect(sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY}` }).mode).toBe("required");
    expect(sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY}`, GATEWAY_SIG_MODE: "optional" }).mode).toBe("optional");
  });
  it("maps the legacy GATEWAY_API_KEY to kid 0", () => {
    expect(sig.resolveSigSettings({ GATEWAY_API_KEY: APP_KEY, GATEWAY_SIG_MODE: "optional" }).keys).toEqual([
      { kid: "0", secret: APP_KEY },
    ]);
    // The new variable wins when both are set.
    expect(sig.resolveSigSettings({ GATEWAY_API_KEY: APP_KEY, GATEWAY_API_KEYS: `b:${SECOND_KEY}` }).keys[0]?.kid).toBe("b");
  });
  it("refuses to boot on a legacy GATEWAY_API_KEY without an explicit GATEWAY_SIG_MODE", () => {
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEY: APP_KEY })).toThrow(/GATEWAY_API_KEY.*GATEWAY_SIG_MODE/);
    expect(sig.resolveSigSettings({ GATEWAY_API_KEY: APP_KEY, GATEWAY_SIG_MODE: "required" }).mode).toBe("required");
    // GATEWAY_API_KEYS keeps its default.
    expect(sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY}` }).mode).toBe("required");
    // When the new variable wins, the legacy one is ignored and needs no mode.
    expect(sig.resolveSigSettings({ GATEWAY_API_KEY: APP_KEY, GATEWAY_API_KEYS: `b:${SECOND_KEY}` }).mode).toBe("required");
  });
  it("refuses malformed keys", () => {
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEYS: "a:short" })).toThrow(/at least 32/);
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEYS: `bad kid:${APP_KEY}` })).toThrow(/kid/);
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY},a:${SECOND_KEY}` })).toThrow(/duplicate/);
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEY: "short", GATEWAY_SIG_MODE: "optional" })).toThrow();
    expect(() => sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY}`, GATEWAY_SIG_MODE: "bogus" })).toThrow();
  });
  it("accepts several kids", () => {
    expect(sig.resolveSigSettings({ GATEWAY_API_KEYS: `a:${APP_KEY},b:${SECOND_KEY}` }).keys.map((k) => k.kid)).toEqual(["a", "b"]);
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * App signature over HTTP
 * ──────────────────────────────────────────────────────────────────────── */

describe("app signature", () => {
  const ping = (call: Partial<Call> = {}) =>
    probe.handle(build({ path: "/v1/probe", ...call }));

  it("changes nothing when no key is configured", async () => {
    const res = await ping({ app: null });
    expect(res.status).toBe(200);
    // Even a garbage header is ignored: there is nothing to verify against.
    const junk = await probe.handle(
      new Request("http://localhost/v1/probe", { method: "POST", headers: { "x-gateway-sig": "garbage" } })
    );
    expect(junk.status).toBe(200);
  });

  describe("keys + optional", () => {
    beforeEach(() => {
      process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
      process.env.GATEWAY_SIG_MODE = "optional";
    });
    it("lets an absent header through", async () => {
      expect((await ping({ app: null })).status).toBe(200);
      await settle();
    });
    it("verifies a present header", async () => {
      expect((await ping()).status).toBe(200);
      await settle();
    });
    it("refuses a wrong one", async () => {
      const res = await ping({ app: { kid: KID, secret: SECOND_KEY } });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "mismatch" });
    });
  });

  describe("keys + required", () => {
    beforeEach(() => {
      process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    });
    it("answers 401 missing when absent", async () => {
      const res = await ping({ app: null });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "missing" });
    });
    it("answers unknown_kid", async () => {
      const res = await ping({ app: { kid: "zz", secret: APP_KEY } });
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "unknown_kid" });
    });
    it("answers malformed", async () => {
      const res = await probe.handle(
        new Request("http://localhost/v1/probe", { method: "POST", headers: { "x-gateway-sig": "v2.nope" }, body: "{}" })
      );
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "malformed" });
    });
    it("fails a tampered body", async () => {
      const res = await ping({ body: '{"a":1}', sentBody: '{"a":2}' });
      expect(await res.json()).toEqual({ error: "bad_signature", reason: "mismatch" });
    });
    it("fails a tampered path", async () => {
      const req = build({ path: "/v1/probe?x=1" });
      const moved = new Request("http://localhost/v1/probe?x=2", { method: "POST", headers: req.headers, body: "{}" });
      expect((await (await probe.handle(moved)).json()).reason).toBe("mismatch");
    });
    it("fails a tampered method", async () => {
      // Signed as a POST to a path that exists for GET: the method is covered.
      const signedAsPost = build({ path: "/v1/llm/providers", method: "POST" });
      const asGet = new Request("http://localhost/v1/llm/providers", { method: "GET", headers: signedAsPost.headers });
      const res = await gateway.handle(asGet);
      expect(res.status).toBe(401);
      expect((await res.json()).reason).toBe("mismatch");
    });
    it("covers the body bytes, not a re-serialisation", async () => {
      // Same JSON value, different bytes: whitespace is part of the signature.
      const res = await ping({ body: '{"a":1}', sentBody: '{ "a": 1 }' });
      expect((await res.json()).reason).toBe("mismatch");
    });
    it("signs non-ASCII bodies", async () => {
      const res = await ping({ body: '{"message":"¿qué hay de nuevo? 日本"}' });
      expect(res.status).toBe(200);
      await settle();
    });
    it("answers clock_skew with server_time for 121 s old and 121 s ahead", async () => {
      for (const delta of [-121_000, 121_000]) {
        const before = Date.now();
        const res = await ping({ ts: Date.now() + delta });
        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.error).toBe("bad_signature");
        expect(body.reason).toBe("clock_skew");
        expect(body.server_time).toBeGreaterThanOrEqual(before);
        expect(body.server_time).toBeLessThanOrEqual(Date.now());
      }
    });
    it("accepts 119 s of skew", async () => {
      expect((await ping({ ts: Date.now() - 119_000 })).status).toBe(200);
      await settle();
    });
    it("accepts two kids at once (rotation overlap)", async () => {
      process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY},t2:${SECOND_KEY}`;
      expect((await ping()).status).toBe(200);
      expect((await ping({ app: { kid: "t2", secret: SECOND_KEY } })).status).toBe(200);
      expect((await ping({ app: { kid: "t2", secret: APP_KEY } })).status).toBe(401);
      await settle();
    });
    it("maps the legacy GATEWAY_API_KEY to kid 0", async () => {
      delete process.env.GATEWAY_API_KEYS;
      process.env.GATEWAY_API_KEY = APP_KEY;
      process.env.GATEWAY_SIG_MODE = "required";
      expect((await ping({ app: { kid: "0", secret: APP_KEY } })).status).toBe(200);
      expect((await ping({ app: { kid: KID, secret: APP_KEY } })).status).toBe(401);
      await settle();
    });
    it("no longer accepts the old time-only v1 signature", async () => {
      const ts = String(Date.now());
      const old = `${ts}.${createHmac("sha256", APP_KEY).update(ts).digest("hex")}`;
      const res = await probe.handle(
        new Request("http://localhost/v1/probe", { method: "POST", headers: { "x-gateway-sig": old }, body: "{}" })
      );
      expect(res.status).toBe(401);
    });
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Which routes are gated
 * ──────────────────────────────────────────────────────────────────────── */

describe("gated routes", () => {
  /** The routes the spec names, as method + path. */
  const SPEC_ROUTES: Array<[string, string]> = [
    ["POST", "/v1/llm"],
    ["POST", "/v1/chat"],
    ["POST", "/v1/chat/simple"],
    ["POST", "/v1/chat/stream"],
    ["POST", "/v1/agent/action"],
    ["POST", "/v1/agent/chart-modify"],
    ["POST", "/v1/agent/readability"],
    ["POST", "/v1/uadp/translate"],
    ["POST", "/v1/tts"],
    ["POST", "/v1/prism/refract"],
    ["POST", "/v1/mark/resolve"],
    ["POST", "/v1/web/search"],
    ["POST", "/v1/install/enroll"],
    ["POST", "/v1/install/refresh"],
    ["GET", "/v1/llm/providers"],
    ["GET", "/v1/llm/models"],
  ];
  const ADMIN = new Set(["/v1/install/revoke", "/v1/install/restore"]);
  const OPEN_GETS = [
    "/health",
    "/v1/chat/providers",
    "/v1/tts/voices",
    "/v1/mark/nope",
    "/v1/quota",
    "/v1/llm/providers_not_gated_placeholder",
  ];

  const routes = (gateway as unknown as { routes: Array<{ method: string; path: string }> }).routes;
  const gated = routes
    .filter((r) => (r.method === "POST" && !ADMIN.has(r.path)) || (r.method === "GET" && sig.isGatedRequest("GET", r.path)))
    .map((r) => `${r.method} ${r.path}`);

  beforeEach(() => {
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    process.env.GATEWAY_INSTALL_MODE = "required";
  });
  afterEach(() => {
    delete process.env.GATEWAY_INSTALL_MODE;
  });

  it("covers every route the spec lists", () => {
    for (const [m, p] of SPEC_ROUTES) {
      expect(gated, `${m} ${p} must be a gated route of the assembled gateway`).toContain(`${m} ${p}`);
    }
  });

  it("answers 401 unsigned on every POST that is not an operator route", async () => {
    expect(gated.length).toBeGreaterThanOrEqual(SPEC_ROUTES.length);
    for (const entry of gated) {
      const [method, path] = entry.split(" ") as [string, string];
      const res = await gateway.handle(
        new Request(`http://localhost${path}`, {
          method,
          headers: { "content-type": "application/json" },
          ...(method === "POST" ? { body: "{}" } : {}),
        })
      );
      expect(res.status, `${entry} must refuse an unsigned request`).toBe(401);
      expect(((await res.json()) as any).reason, entry).toBe("missing");
    }
  });

  it("under the strict posture every gated POST answers an install refusal to a signed caller with no install", async () => {
    Object.assign(process.env, STRICT_ENV);
    // Exempt from the INSTALL check, each for its own stated reason:
    //   enroll  - there is no install yet (its proof of possession is checked in the handler)
    //   refresh - checks the token and install proof itself, in the handler
    // The admin routes are not in `gated` at all (admin token, not app signature).
    const INSTALL_EXEMPT = new Set(["POST /v1/install/enroll", "POST /v1/install/refresh"]);
    const checked: string[] = [];
    for (const entry of gated.filter((e) => e.startsWith("POST "))) {
      if (INSTALL_EXEMPT.has(entry)) continue;
      const [, path] = entry.split(" ") as [string, string];
      const res = await gateway.handle(build({ path }));
      expect(res.status, `${entry} must refuse a signed request that has no install`).toBe(401);
      expect(((await res.json()) as any).error, entry).toBe("install_required");
      checked.push(entry);
    }
    // The four fetch-bearing routes are in the walk, not skipped.
    for (const p of ["/v1/agent/readability", "/v1/mark/resolve", "/v1/web/search", "/v1/prism/refract"]) {
      expect(checked, p).toContain(`POST ${p}`);
    }
    // The exemptions really are the only ones: they answer something else.
    const enrolRes = await gateway.handle(build({ path: "/v1/install/enroll", body: "{}" }));
    expect(((await enrolRes.json()) as any).error).toBe("public_key_required");
    const refreshRes = await gateway.handle(build({ path: "/v1/install/refresh" }));
    expect(((await refreshRes.json()) as any).error).toBe("install_invalid");
  });

  it("refuses before validation: a signed, install-less request with an invalid body is a 401, not a 422", async () => {
    Object.assign(process.env, STRICT_ENV);
    const res = await gateway.handle(build({ path: "/v1/llm", body: '{"nonsense":true}' }));
    expect(res.status).toBe(401);
  });

  it("never gates the admin routes by app signature", async () => {
    for (const path of ADMIN) {
      const res = await gateway.handle(new Request(`http://localhost${path}`, { method: "POST", body: '{"install_id":"12345678"}', headers: { "content-type": "application/json" } }));
      // 404: no admin token configured. Not a bad_signature.
      expect(res.status).toBe(404);
    }
  });

  it("keeps the open GETs open, with no headers", async () => {
    for (const path of OPEN_GETS.filter((p) => !p.includes("placeholder"))) {
      const res = await gateway.handle(new Request(`http://localhost${path}`));
      expect(res.status, path).not.toBe(401);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Enrolment and install proof
 * ──────────────────────────────────────────────────────────────────────── */

describe("enrolment", () => {
  it("enrols with a public key and a valid proof, and stores the key", async () => {
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const key = freshKey();
    const { res, json } = await enrol({ key });
    expect(res.status).toBe(200);
    expect(json.install_id).toBeTruthy();
    expect(store.getInstall(json.install_id)?.public_key).toBe(key.publicKey);
  });

  it("verifies the enrol vector end to end", async () => {
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const c = vectors.cases[1]!;
    const req = new Request("http://localhost/v1/install/enroll", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-sig": c.headers["X-Gateway-Sig"], "x-astral-install-sig": c.headers["X-Astral-Install-Sig"] },
      body: c.body,
    });
    // The vector's timestamp is fixed, so pin the clock to it: the server then
    // verifies the generator's own bytes end to end (HMAC and Ed25519).
    setSystemTime(new Date(c.ts + 500));
    try {
      const res = await gateway.handle(req);
      expect(res.status).toBe(200);
      const json = (await res.json()) as any;
      expect(store.getInstall(json.install_id)?.public_key).toBe(vectors.ed25519PublicKeyB64Url);
    } finally {
      setSystemTime();
    }
  });

  it("refuses a proof signed by a different key", async () => {
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const claimed = freshKey();
    const other = freshKey();
    const body = JSON.stringify({ client: "x", public_key: claimed.publicKey });
    const res = await gateway.handle(build({ path: "/v1/install/enroll", body, proofKey: other }));
    expect(res.status).toBe(401);
    const json = (await res.json()) as any;
    expect(json.error).toBe("install_invalid");
    expect(json.reason).toBe("proof_mismatch");
    expect(json.retry).toBe("enrol");
  });

  it("refuses a public key with no proof", async () => {
    const claimed = freshKey();
    const body = JSON.stringify({ public_key: claimed.publicKey });
    const res = await gateway.handle(build({ path: "/v1/install/enroll", body }));
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).reason).toBe("proof_missing");
  });

  /** Today's count on an enrolment allowance, read without changing it. */
  const used = (key: string) => {
    const r = store.tryConsumeDevice(key, 1_000_000);
    store.releaseDevice(key);
    return r.count - 1;
  };

  it("the contract probe body is refused before any allowance or install row", async () => {
    // scripts/gateway-contract.mjs sends this exact body to production.
    const before = { rows: store.installCounts().total, global: used("enrol:global") };
    const res = await gateway.handle(build({ path: "/v1/install/enroll", body: JSON.stringify({ public_key: "x" }) }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toBe("invalid_public_key");
    expect(store.installCounts().total).toBe(before.rows);
    expect(used("enrol:global")).toBe(before.global);
  });

  it("refuses a public key that belongs to a revoked install, consuming nothing", async () => {
    const key = freshKey();
    const first = await enrol({ key });
    expect(first.res.status).toBe(200);
    store.revokeInstall(first.json.install_id, "abuse");

    const before = { rows: store.installCounts().total, global: used("enrol:global") };
    const again = await enrol({ key });
    expect(again.res.status).toBe(401);
    expect(again.json.error).toBe("install_invalid");
    expect(again.json.reason).toBe("revoked");
    expect(again.json.retry).toBe("never");
    expect(store.installCounts().total).toBe(before.rows);
    expect(used("enrol:global")).toBe(before.global);

    // Another key still enrols, and lifting the revocation lets the first back in.
    expect((await enrol({ key: freshKey() })).res.status).toBe(200);
    store.restoreInstall(first.json.install_id);
    expect((await enrol({ key })).res.status).toBe(200);
  });

  it("does not tell a caller without the key that it is revoked", async () => {
    const key = freshKey();
    const first = await enrol({ key });
    store.revokeInstall(first.json.install_id, "abuse");
    const body = JSON.stringify({ public_key: key.publicKey });
    const res = await gateway.handle(build({ path: "/v1/install/enroll", body, proofKey: freshKey() }));
    expect(((await res.json()) as any).reason).toBe("proof_mismatch");
  });

  it("refuses a malformed public key", async () => {
    const body = JSON.stringify({ public_key: "not-a-key" });
    const res = await gateway.handle(build({ path: "/v1/install/enroll", body, proofKey: freshKey() }));
    expect(res.status).toBe(400);
  });

  it("still enrols a keyless install by default", async () => {
    const { res } = await enrol();
    expect(res.status).toBe(200);
  });

  it("GATEWAY_INSTALL_POP=required refuses enrolment without a key", async () => {
    process.env.GATEWAY_INSTALL_POP = "required";
    const { res, json } = await enrol();
    expect(res.status).toBe(400);
    expect(json.error).toBe("public_key_required");
  });
});

describe("install proof on paid calls", () => {
  const paid = (call: Partial<Call>) => probe.handle(build({ path: "/v1/probe", ...call }));

  it("accepts a keyed install with a valid proof", async () => {
    const { key, installId, token } = await keyedInstall();
    const res = await paid({ token, installId, proofKey: key });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).installId).toBe(installId);
    await settle();
  });

  it("in optional, refuses a keyed install with no proof", async () => {
    const { installId, token } = await keyedInstall();
    const res = await paid({ token, installId });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).reason).toBe("proof_missing");
  });

  it("in optional, refuses a keyed install with the wrong key's proof", async () => {
    const { installId, token } = await keyedInstall();
    const res = await paid({ token, installId, proofKey: freshKey() });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).reason).toBe("proof_mismatch");
  });

  it("in optional, still passes the legacy keyless install", async () => {
    const { installId, token } = await legacyInstall();
    const res = await paid({ token, installId, app: null });
    expect(res.status).toBe(200);
    await settle();
  });

  it("refuses a token presented with another install's proof", async () => {
    const a = await keyedInstall();
    const b = await keyedInstall();
    // B signs a canonical string naming B, but presents A's token.
    const res = await paid({ token: a.token, installId: a.installId, proofKey: b.key, proofInstallId: b.installId });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).reason).toBe("proof_mismatch");
    // B's own key naming A is no better.
    const res2 = await paid({ token: a.token, installId: a.installId, proofKey: b.key });
    expect(((await res2.json()) as any).reason).toBe("proof_mismatch");
  });

  it("answers clock_skew when the proof is stale", async () => {
    const { key, installId, token } = await keyedInstall();
    process.env.GATEWAY_SIG_MODE = "optional";
    const res = await paid({ token, installId, proofKey: key, ts: Date.now() - 121_000, app: null });
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.reason).toBe("clock_skew");
    expect(typeof body.server_time).toBe("number");
  });

  it("GATEWAY_INSTALL_POP=required refuses a keyless install and an absent credential", async () => {
    process.env.GATEWAY_INSTALL_POP = "required";
    const legacy = await legacyInstall();
    const res = await paid({ token: legacy.token, installId: legacy.installId, app: null });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).reason).toBe("proof_missing");
    const bare = await paid({ app: null });
    expect(bare.status).toBe(401);
    expect(((await bare.json()) as any).error).toBe("install_required");
  });

  it("GATEWAY_INSTALL_POP=required still needs the proof from a keyed install", async () => {
    const { key, installId, token } = await keyedInstall();
    process.env.GATEWAY_INSTALL_POP = "required";
    expect((await paid({ token, installId })).status).toBe(401);
    expect((await paid({ token, installId, proofKey: key })).status).toBe(200);
    await settle();
  });

  it("a revoked install still answers retry:never", async () => {
    const { key, installId, token } = await keyedInstall();
    store.revokeInstall(installId, "test");
    const res = await paid({ token, installId, proofKey: key });
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.reason).toBe("revoked");
    expect(body.retry).toBe("never");
  });
});

describe("refresh", () => {
  it("keeps the install id and the public key, and needs a proof", async () => {
    const { key, installId, token } = await keyedInstall();
    const noProof = await gateway.handle(build({ path: "/v1/install/refresh", token, installId }));
    expect(noProof.status).toBe(401);
    expect(((await noProof.json()) as any).reason).toBe("proof_missing");

    const res = await gateway.handle(build({ path: "/v1/install/refresh", token, installId, proofKey: key }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.install_id).toBe(installId);
    expect(json.token).toBeTruthy();
    expect(store.getInstall(installId)?.public_key).toBe(key.publicKey);
  });

  it("refuses another install's proof", async () => {
    const a = await keyedInstall();
    const b = await keyedInstall();
    const res = await gateway.handle(
      build({ path: "/v1/install/refresh", token: a.token, installId: a.installId, proofKey: b.key })
    );
    expect(res.status).toBe(401);
  });

  it("refreshes a legacy keyless install without a proof", async () => {
    const { installId, token } = await legacyInstall();
    const res = await gateway.handle(build({ path: "/v1/install/refresh", token, installId, app: null }));
    expect(res.status).toBe(200);
  });
});

describe("raw body on streaming and chat routes", () => {
  it("verifies a signed /v1/chat/stream request before the handler, from the exact bytes", async () => {
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    // Signed but with the wrong bytes: refused by the gate, not by validation.
    const bad = await gateway.handle(build({ path: "/v1/chat/stream", body: '{"message":"a"}', sentBody: '{"message":"b"}' }));
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as any).reason).toBe("mismatch");
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Audit fixes (#46)
 * ──────────────────────────────────────────────────────────────────────── */

describe("enrolment caps (a refused request consumes nothing global)", () => {
  function enrolFrom(ip: string): Promise<Response> {
    const req = build({ path: "/v1/install/enroll", body: "{}" });
    const headers = new Headers(req.headers);
    headers.set("x-forwarded-for", ip);
    return gateway.handle(new Request(req.url, { method: "POST", headers, body: "{}" }));
  }

  it("600 attempts from one address leave the global counter at the per-address limit, and a second address still enrols", async () => {
    process.env.GATEWAY_ENROLL_PER_IP_DAY = "5";
    process.env.GATEWAY_ENROLL_GLOBAL_DAY = String(store.deviceCount(ENROL_GLOBAL_KEY) + 50);
    const before = store.deviceCount(ENROL_GLOBAL_KEY);

    let ok = 0;
    let refused = 0;
    for (let i = 0; i < 600; i++) {
      const res = await enrolFrom("203.0.113.7");
      if (res.status === 200) ok++;
      else {
        expect(res.status).toBe(429);
        expect(((await res.json()) as any).scope).toBe("ip");
        refused++;
      }
    }
    expect(ok).toBe(5);
    expect(refused).toBe(595);
    expect(store.deviceCount(ENROL_GLOBAL_KEY) - before).toBe(5);

    const other = await enrolFrom("203.0.113.8");
    expect(other.status).toBe(200);
  });

  it("a global refusal hands the per-address slot back", async () => {
    process.env.GATEWAY_ENROLL_PER_IP_DAY = "5";
    process.env.GATEWAY_ENROLL_GLOBAL_DAY = String(store.deviceCount(ENROL_GLOBAL_KEY));
    const ip = "203.0.113.50";
    const key = enrolIpKey(ip);
    const before = store.deviceCount(key);
    const res = await enrolFrom(ip);
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).scope).toBe("global");
    expect(store.deviceCount(key)).toBe(before);
  });
});

describe("impossible settings", () => {
  it("rejects GATEWAY_INSTALL_MODE=off with GATEWAY_INSTALL_POP=required at boot", () => {
    expect(() => resolveInstallSettings({ GATEWAY_INSTALL_MODE: "off", GATEWAY_INSTALL_POP: "required" })).toThrow(
      /INSTALL_MODE=off cannot be combined/
    );
    expect(resolveInstallSettings({ GATEWAY_INSTALL_MODE: "off" }).mode).toBe("off");
    expect(resolveInstallSettings({ GATEWAY_INSTALL_MODE: "optional", GATEWAY_INSTALL_POP: "required" }).pop).toBe("required");
  });

  it("warns when proof of possession is required without the app signature", () => {
    const keys = `${KID}:${APP_KEY}`;
    const warn = (env: Record<string, string>) => postureWarnings(env).join("\n");
    expect(warn({ GATEWAY_INSTALL_POP: "required" })).toContain("without GATEWAY_SIG_MODE=required");
    expect(warn({ GATEWAY_INSTALL_POP: "required", GATEWAY_API_KEYS: keys, GATEWAY_SIG_MODE: "optional" })).toContain(
      "without GATEWAY_SIG_MODE=required"
    );
    expect(warn({ GATEWAY_INSTALL_POP: "required", GATEWAY_API_KEYS: keys })).not.toContain("without GATEWAY_SIG_MODE=required");
    expect(warn({})).not.toContain("without GATEWAY_SIG_MODE=required");
  });
});

/** A call through the metered probe (the real quota guard). */
const paidProbe = (call: Partial<Call>) => probe.handle(build({ path: "/v1/probe", ...call }));

describe("work done for unsigned callers", () => {
  it("refuses a 1 MiB unsigned body without touching the install store", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const lookup = spyOn(store, "getInstall");
    try {
      const big = JSON.stringify({ message: "x".repeat(1024 * 1024) });
      // A syntactically valid install token: if the identity hook ran, it would
      // verify it and look the install up.
      const { token } = await legacyInstall();
      const res = await gateway.handle(
        new Request("http://localhost/v1/chat", {
          method: "POST",
          headers: { "content-type": "application/json", "x-astral-install": token },
          body: big,
        })
      );
      expect(res.status).toBe(401);
      expect(((await res.json()) as any).reason).toBe("missing");
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("does not buffer the body of an unsigned request (no clone, no read)", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const clone = spyOn(Request.prototype, "clone");
    try {
      const res = await gateway.handle(
        new Request("http://localhost/v1/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      );
      expect(res.status).toBe(401);
      expect(clone).not.toHaveBeenCalled();
    } finally {
      clone.mockRestore();
    }
  });

  it("buffers the body only when a signature is present", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const clone = spyOn(Request.prototype, "clone");
    try {
      await gateway.handle(build({ path: "/v1/chat/stream", body: '{"message":"a"}' }));
      expect(clone).toHaveBeenCalled();
    } finally {
      clone.mockRestore();
    }
  });

  it("still looks the install up for a signed request", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const { installId, token } = await legacyInstall();
    process.env.GATEWAY_INSTALL_POP = "optional";
    const lookup = spyOn(store, "getInstall");
    try {
      await paidProbe({ token, installId });
      expect(lookup).toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("answers 413 for a body over GATEWAY_MAX_BODY_BYTES on a real server", async () => {
    const { config } = await import("../src/config.js");
    expect(config.maxBodyBytes).toBe(6 * 1024 * 1024);
    const app = new Elysia()
      .use(chatRoutes)
      .listen({ port: 0, maxRequestBodySize: 4096 });
    try {
      const res = await fetch(`http://127.0.0.1:${app.server!.port}/v1/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "x".repeat(8192) }),
      });
      expect(res.status).toBe(413);
    } finally {
      app.stop();
    }
  });
});

describe("body cap versus the readability schema", () => {
  const limits = import("../src/limits.js");

  it("the default cap covers the worst-case JSON body of the largest legal html", async () => {
    const l = await limits;
    expect(l.READABILITY_WORST_CASE_BODY_BYTES).toBeLessThan(l.DEFAULT_MAX_BODY_BYTES);
    // And the real worst case, built rather than computed: control characters are
    // written \u0001 (6 bytes each) by JSON.stringify.
    const url = "https://example.com/" + "a".repeat(l.READABILITY_URL_MAX_CHARS - 20);
    const body = JSON.stringify({ url, html: "\u0001".repeat(l.READABILITY_HTML_MAX_CHARS) });
    expect(Buffer.byteLength(body)).toBeLessThan(l.DEFAULT_MAX_BODY_BYTES);
  });

  it("a real server at the default cap takes html at the schema limit and refuses one char more", async () => {
    const l = await limits;
    const { config } = await import("../src/config.js");
    const app = new Elysia().use(chatRoutes).listen({ port: 0, maxRequestBodySize: config.maxBodyBytes });
    const send = (html: string) =>
      fetch(`http://127.0.0.1:${app.server!.port}/v1/agent/readability`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/story", html }),
      });
    try {
      const atLimit = await send("\u0001".repeat(l.READABILITY_HTML_MAX_CHARS));
      expect(atLimit.status).not.toBe(413);
      expect(atLimit.status).not.toBe(422);
      expect((await send("a".repeat(l.READABILITY_HTML_MAX_CHARS + 1))).status).toBe(422);
    } finally {
      app.stop();
    }
  });
});

/** One raw HTTP/1.1 request over TCP, so the path reaches the server exactly as written. */
async function rawRequest(port: number, method: string, rawPath: string, extraHeaders = "", body = "{}") {
  const { connect } = await import("node:net");
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `${method} ${rawPath} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n${extraHeaders}` +
          `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
      );
    });
    let data = "";
    socket.on("data", (d) => (data += d.toString("utf8")));
    socket.on("error", reject);
    socket.on("close", () => {
      resolve({
        status: Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0),
        text: data.slice(data.indexOf("\r\n\r\n") + 4),
      });
    });
  });
}

describe("raw path variants of /v1/llm on a real listening server", () => {
  const variants = [
    "/v1/llm",
    "//v1/llm",
    "/v1/llm//",
    "/v1/llm/",
    "/v1/%6Clm",
    "/v1/./llm",
    "/v1/x/../llm",
    "/V1/LLM",
  ];

  it("answers every spelling 401 or 404 when unsigned, and never reaches a handler", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const app = new Elysia().use(installRoutes).use(llmRoutes).listen(0);
    try {
      for (const path of variants) {
        const res = await rawRequest(app.server!.port, "POST", path);
        expect([401, 404], `${path} -> ${res.status}`).toContain(res.status);
      }
    } finally {
      app.stop();
    }
  });

  it("answers HEAD on a signed GET route as the gate would answer the GET", async () => {
    Object.assign(process.env, STRICT_ENV);
    process.env.GATEWAY_API_KEYS = `${KID}:${APP_KEY}`;
    const app = new Elysia().use(installRoutes).use(llmRoutes).listen(0);
    try {
      for (const method of ["GET", "HEAD"]) {
        const res = await rawRequest(app.server!.port, method, "/v1/llm/providers", "", "");
        expect(res.status, `${method} /v1/llm/providers`).toBe(401);
      }
    } finally {
      app.stop();
    }
  });
});

describe("the service label", () => {
  it("a Sentinel-labelled signature is refused by the gateway (mismatch)", () => {
    for (const c of vectors.sentinelCases) {
      const result = sig.verifyAppSig({
        header: c.headers["X-Gateway-Sig"],
        method: c.method,
        pathAndQuery: c.path,
        bodySha256: c.bodySha256,
        installId: c.installId,
        keys: [{ kid: KID, secret: APP_KEY }],
        nowMs: c.ts,
      });
      expect(result, c.name).toEqual({ ok: false, reason: "mismatch" });
    }
  });

  it("the Sentinel canonical strings carry astral-sentinel/2 and the gateway ones astral-gw/2", () => {
    for (const c of vectors.sentinelCases) expect(c.canonical.startsWith("astral-sentinel/2\n")).toBe(true);
    for (const c of vectors.cases) expect(c.canonical.startsWith("astral-gw/2\n")).toBe(true);
  });
});
