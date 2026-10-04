/**
 * The install credential: enrolment, enforcement, metering, refusal, revocation.
 *
 * ── Why the file is named `v1-…` ─────────────────────────────────────────
 *
 * `bun test` loads every file into one process in filename order, and
 * `src/config.ts` snapshots the environment at import. The first test file to
 * pull config in therefore pins the budget, the device limit and the metering
 * database for all the others — which is exactly how a well-named new file
 * breaks nine assertions in `quota-middleware.test.ts` with no apparent
 * connection to it. The `v1-` prefix sorts this file last, after every existing
 * suite, so it inherits whatever config is already live instead of imposing one.
 *
 * Everything this suite needs is therefore read, not pinned: no assertion here
 * depends on a particular budget or daily limit. The one thing it does change is
 * `GATEWAY_INSTALL_MODE`, which `install/settings.ts` deliberately reads per call
 * rather than freezing — see the note at the top of that file.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Fill the gaps only.
 *
 * Run as part of the suite, an earlier file has already pinned these and
 * `config.ts` is frozen with its values — assigning over them would do nothing
 * except confuse a reader. Run on its own (`bun test tests/v1-…`), nothing has,
 * and config would throw on a missing `JWT_SECRET`. `??=` covers both.
 */
let ownTmpDir: string | null = null;
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "install-suite-secret-0123456789abcdefghij";
}
if (!process.env.GATEWAY_METERING_DB) {
  ownTmpDir = mkdtempSync(join(tmpdir(), "astral-install-"));
  process.env.GATEWAY_METERING_DB = join(ownTmpDir, "install-test.sqlite");
}
process.env.LLM_PROVIDER_CHAIN ??= "";

const { installRoutes } = await import("../src/routes/install.js");
const { quotaGuard } = await import("../src/middleware/quota.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { chatRoutes } = await import("../src/routes/chat.js");
const { ttsRoutes } = await import("../src/routes/tts.js");
const { quotaRoutes } = await import("../src/routes/quota.js");
const { getMeteringStore, currentMeter } = await import("../src/metering/meter.js");
const { issueInstallToken, installSigningKey } = await import("../src/install/token.js");
const { authMiddleware } = await import("../src/middleware/auth.js");
const { config } = await import("../src/config.js");

const store = getMeteringStore();

/** Elysia settles the quota reservation on a later tick. */
const settle = () => Bun.sleep(1);

/* ────────────────────────────────────────────────────────────────────────
 * Harness
 * ──────────────────────────────────────────────────────────────────────── */

const enrolApp = new Elysia().use(installRoutes);

/**
 * A metered probe mounted the way production mounts things: the guard inside a
 * prefixed group, so the hooks are exercised in the composition that actually
 * ships. The handler reaches no provider, so "allowed" means 200 here.
 */
const probeApp = new Elysia()
  .use(new Elysia({ prefix: "/v1" }).use(quotaGuard).post("/probe", () => ({
    ok: true,
    deviceKey: currentMeter()?.deviceKey ?? null,
    installId: currentMeter()?.installId ?? null,
  })))
  .use(quotaRoutes);

/** Every real paid route, mounted together as in index.ts. */
const paidApp = new Elysia().use(llmRoutes).use(chatRoutes).use(ttsRoutes);

function setMode(mode: "off" | "optional" | "required"): void {
  process.env.GATEWAY_INSTALL_MODE = mode;
}

function post(
  app: Elysia,
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<Response> {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
}

function probe(headers: Record<string, string> = {}): Promise<Response> {
  return post(probeApp, "/v1/probe", {}, headers);
}

function withToken(token: string): Record<string, string> {
  return { "x-astral-install": token };
}

/** Enrol through the real route and return the parsed credential. */
async function enrol(ip = "203.0.113.7"): Promise<{
  install_id: string;
  token: string;
  issued_at: number;
  expires_at: number;
  renew_after: number;
  header: string;
}> {
  const res = await post(enrolApp, "/v1/install/enroll", { client: "test-suite" }, {
    "x-forwarded-for": ip,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as any;
}

/**
 * Wipe the counters (daily allowances AND the enrolment allowances, which share
 * the same table) so each test starts from a known state. The month is reset too,
 * since the suite does not know what budget it inherited.
 */
function resetCounters(): void {
  store.releaseSpend(store.spentMicros());
  store.cleanupOldDeviceRows(new Date(Date.now() + 10 * 86_400_000));
}

beforeEach(async () => {
  await settle();
  resetCounters();
  setMode("required");
});

afterAll(async () => {
  // Settles from the last requests can still be in flight, so the store is
  // deliberately left open — only our own temp directory is cleaned up.
  await settle();
  if (ownTmpDir) rmSync(ownTmpDir, { recursive: true, force: true });
});

afterEach(async () => {
  await settle();
  delete process.env.GATEWAY_INSTALL_MODE;
  delete process.env.GATEWAY_ENROLL_PER_IP_DAY;
  delete process.env.GATEWAY_ENROLL_GLOBAL_DAY;
  delete process.env.GATEWAY_ADMIN_TOKEN;
});

/* ────────────────────────────────────────────────────────────────────────
 * Enrolment
 * ──────────────────────────────────────────────────────────────────────── */

describe("enrolment", () => {
  it("issues an install id and a credential with no user involved", async () => {
    const body = await enrol();

    expect(body.install_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(body.token.split(".")).toHaveLength(3);
    expect(body.expires_at).toBeGreaterThan(body.issued_at);
    // The renewal point leaves real slack before anything breaks.
    expect(body.renew_after).toBeGreaterThan(body.issued_at);
    expect(body.renew_after).toBeLessThan(body.expires_at);
    // Named in the response so a client never hard-codes it.
    expect(body.header).toBe("X-Astral-Install");
  });

  it("records the install, and the enrolling address only as a hash", async () => {
    const { install_id } = await enrol("198.51.100.4");
    const row = store.getInstall(install_id);

    expect(row).not.toBeNull();
    expect(row!.revoked_at).toBeNull();
    expect(row!.client).toBe("test-suite");
    // A hash, not an address: the operator needs "same origin?", not the IP.
    expect(row!.created_ip_hash).toMatch(/^[0-9a-f]{16}$/);
    expect(row!.created_ip_hash).not.toContain("198.51.100.4");
  });

  it("mints a different install id every time", async () => {
    const a = await enrol();
    const b = await enrol();
    expect(a.install_id).not.toBe(b.install_id);
    expect(a.token).not.toBe(b.token);
  });

  it("is rate-limited per address — this is the price of a fresh identity", async () => {
    process.env.GATEWAY_ENROLL_PER_IP_DAY = "3";

    for (let i = 0; i < 3; i++) {
      expect((await post(enrolApp, "/v1/install/enroll", {}, { "x-forwarded-for": "1.2.3.4" })).status).toBe(200);
    }

    const refused = await post(enrolApp, "/v1/install/enroll", {}, {
      "x-forwarded-for": "1.2.3.4",
    });
    expect(refused.status).toBe(429);
    const body = (await refused.json()) as any;
    expect(body.error).toBe("enroll_rate_limited");
    expect(body.scope).toBe("ip");
    expect(body.retry_after).toBeGreaterThan(0);

    // Another address is unaffected — the limit is per origin, not global panic.
    expect((await post(enrolApp, "/v1/install/enroll", {}, { "x-forwarded-for": "5.6.7.8" })).status).toBe(200);
  });

  it("is also capped gateway-wide, so a distributed loop is bounded too", async () => {
    process.env.GATEWAY_ENROLL_GLOBAL_DAY = "2";

    expect((await post(enrolApp, "/v1/install/enroll", {}, { "x-forwarded-for": "9.9.9.1" })).status).toBe(200);
    expect((await post(enrolApp, "/v1/install/enroll", {}, { "x-forwarded-for": "9.9.9.2" })).status).toBe(200);

    // A third, from a third address that has its own untouched per-IP budget.
    const refused = await post(enrolApp, "/v1/install/enroll", {}, {
      "x-forwarded-for": "9.9.9.3",
    });
    expect(refused.status).toBe(429);
    expect((await refused.json()).scope).toBe("global");
  });

  it("takes the enrolling address from the LAST x-forwarded-for hop", async () => {
    process.env.GATEWAY_ENROLL_PER_IP_DAY = "1";
    // A client-controlled first entry must not buy a fresh bucket.
    const first = await post(enrolApp, "/v1/install/enroll", {}, {
      "x-forwarded-for": "11.11.11.11, 70.70.70.70",
    });
    expect(first.status).toBe(200);

    const second = await post(enrolApp, "/v1/install/enroll", {}, {
      "x-forwarded-for": "22.22.22.22, 70.70.70.70",
    });
    expect(second.status).toBe(429);
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Enforcement on the paid paths
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * Every POST that can reach a paid provider (or Edge TTS), with a body that
 * passes schema validation — otherwise the 422 from validation would hide the
 * 401 under test.
 */
const PAID_PATHS: ReadonlyArray<{ path: string; body: unknown }> = [
  { path: "/v1/llm", body: { system: "s", user: "u" } },
  { path: "/v1/chat", body: { messages: [{ role: "user", content: "hello" }] } },
  { path: "/v1/chat/simple", body: { messages: [{ role: "user", content: "hello" }] } },
  { path: "/v1/chat/stream", body: { messages: [{ role: "user", content: "hello" }] } },
  {
    path: "/v1/agent/action",
    body: { action: "summarize", items: [{ id: "1", title: "t", body: "b" }] },
  },
  { path: "/v1/agent/chart-modify", body: { current_spec: {}, prompt: "add gold" } },
  {
    path: "/v1/uadp/translate",
    // Same language on purpose, and the object carries no `lang` of its own, so
    // it inherits `from` and every object in the batch is already in `to`: in
    // optional mode this body returns early with `skipped: "not_needed"` instead
    // of resolving a service manifest over the network. The subject here is the
    // credential check, not the translator.
    body: {
      service_id: "demo",
      from: "en",
      to: "en",
      objects: [{ uadp_type: "uadp:post", id: "1" }],
    },
  },
  { path: "/v1/tts", body: { text: "hola" } },
];

describe("required mode — an anonymous call to a paid path is refused", () => {
  for (const { path, body } of PAID_PATHS) {
    it(`refuses ${path} with no credential`, async () => {
      const res = await post(paidApp, path, body);
      expect(res.status).toBe(401);
      const json = (await res.json()) as any;
      expect(json.error).toBe("install_required");
      // The refusal has to tell a client what to do about it.
      expect(json.retry).toBe("enrol");
      expect(json.enroll.endpoint).toBe("/v1/install/enroll");
      expect(json.enroll.header).toBe("X-Astral-Install");
    });
  }

  it("refuses before any provider is contacted — no spend is recorded", async () => {
    const before = store.spentMicros();
    await post(paidApp, "/v1/llm", { system: "s", user: "u" });
    await settle();
    expect(store.spentMicros()).toBe(before);
  });

  it("does not consume any daily allowance for a request it refused", async () => {
    await post(paidApp, "/v1/llm", { system: "s", user: "u" });
    expect(store.deviceCount("ip:localhost")).toBe(0);
  });

  it("leaves the free routes alone — /health, /v1/quota and the listings", async () => {
    const health = new Elysia().use(quotaGuard).get("/health", () => ({ status: "ok" }));
    expect((await health.handle(new Request("http://localhost/health"))).status).toBe(200);

    const quota = await probeApp.handle(new Request("http://localhost/v1/quota"));
    expect(quota.status).toBe(200);

    const providers = await paidApp.handle(new Request("http://localhost/v1/chat/providers"));
    expect(providers.status).toBe(200);
  });

  it("leaves enrolment itself reachable — a credential cannot be its own prerequisite", async () => {
    expect((await post(enrolApp, "/v1/install/enroll", {})).status).toBe(200);
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * A valid credential is allowed, and metered to its install
 * ──────────────────────────────────────────────────────────────────────── */

describe("a valid credential is allowed and metered to that install", () => {
  it("admits the request and keys the meter on the install", async () => {
    const { install_id, token } = await enrol();

    const res = await probe(withToken(token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.installId).toBe(install_id);
    expect(body.deviceKey).toBe(`inst:${install_id}`);
  });

  it("charges the install's own daily counter, not an IP bucket", async () => {
    const { install_id, token } = await enrol();

    await probe(withToken(token));
    expect(store.deviceCount(`inst:${install_id}`)).toBe(1);

    await probe(withToken(token));
    expect(store.deviceCount(`inst:${install_id}`)).toBe(2);
  });

  it("outranks the device header, so one install is one bucket", async () => {
    const { install_id, token } = await enrol();
    const DEVICE = "cccccccc-3333-4333-8333-cccccccccccc";

    await probe({ ...withToken(token), "x-astral-device-id": DEVICE });
    expect(store.deviceCount(`inst:${install_id}`)).toBe(1);
    // Rotating the forgeable header buys nothing while the credential is what counts.
    expect(store.deviceCount(`dev:${DEVICE}`)).toBe(0);
  });

  it("records the activity against the install, for the operator's readout", async () => {
    const { install_id, token } = await enrol();
    await probe(withToken(token));
    await probe(withToken(token));
    expect(store.getInstall(install_id)!.request_count).toBe(2);
  });

  it("two installs do not share an allowance", async () => {
    const a = await enrol();
    const b = await enrol();

    await probe(withToken(a.token));
    expect(store.deviceCount(`inst:${a.install_id}`)).toBe(1);
    expect(store.deviceCount(`inst:${b.install_id}`)).toBe(0);
  });

  it("reaches the real paid route rather than being refused there", async () => {
    const { token } = await enrol();
    const res = await post(paidApp, "/v1/llm", { system: "s", user: "u" }, withToken(token));
    // No provider is configured in this environment, so the call fails
    // downstream — what matters is that identity no longer stops it.
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(402);
  });

  it("accepts the credential with a Bearer prefix too", async () => {
    const { token } = await enrol();
    const res = await probe({ "x-astral-install": `Bearer ${token}` });
    expect(res.status).toBe(200);
  });

  it("reports the install as the quota identity in GET /v1/quota", async () => {
    const { token } = await enrol();
    const res = await probeApp.handle(
      new Request("http://localhost/v1/quota", { headers: withToken(token) })
    );
    expect((await res.json()).device.id_kind).toBe("install");
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Refusals
 * ──────────────────────────────────────────────────────────────────────── */

describe("a forged, expired or unknown credential is refused", () => {
  it("refuses a token signed with the wrong key", async () => {
    const forged = await new SignJWT({ typ: "astral-install+v1" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("astral-gateway")
      .setSubject(crypto.randomUUID())
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("a".repeat(48)));

    const res = await probe(withToken(forged));
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.error).toBe("install_invalid");
    expect(body.reason).toBe("bad_signature");
    expect(body.retry).toBe("enrol");
  });

  it("refuses an expired credential, and says so, so the client re-enrols", async () => {
    const { install_id } = await enrol();
    // Issued far enough in the past that any configured TTL has elapsed.
    const stale = await issueInstallToken(
      install_id,
      Math.floor(Date.now() / 1000) - 10 * 365 * 86_400
    );

    const res = await probe(withToken(stale.token));
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.reason).toBe("expired");
    expect(body.retry).toBe("enrol");
  });

  it("refuses a credential for an install it has no record of", async () => {
    // Correctly signed by this gateway, but naming an id that was never enrolled
    // — which is also what happens after the operator wipes the database.
    const orphan = await issueInstallToken(crypto.randomUUID());
    const res = await probe(withToken(orphan.token));
    expect((await res.json()).reason).toBe("unknown");
  });

  it("refuses a token of the wrong type even when the signature is ours", async () => {
    const wrongType = await new SignJWT({ typ: "something-else" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("astral-gateway")
      .setSubject(crypto.randomUUID())
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(installSigningKey());

    expect((await (await probe(withToken(wrongType.toString()))).json()).reason).toBe(
      "wrong_type"
    );
  });

  it("refuses an unsigned `alg: none` token", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
      "base64url"
    );
    const payload = Buffer.from(
      JSON.stringify({
        typ: "astral-install+v1",
        iss: "astral-gateway",
        sub: crypto.randomUUID(),
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString("base64url");

    const res = await probe(withToken(`${header}.${payload}.`));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("install_invalid");
  });

  it("refuses garbage", async () => {
    for (const junk of ["", "   ", "not-a-token", "a.b.c", "Bearer "]) {
      const res = await probe({ "x-astral-install": junk });
      // An empty or whitespace-only header reads as "nothing presented", which in
      // required mode is refused for the other reason. Either way: 401.
      expect(res.status).toBe(401);
      expect(["install_invalid", "install_required"]).toContain(
        (await res.json()).error
      );
    }
  });

  it("refuses a forged credential even in optional mode", async () => {
    setMode("optional");
    const forged = await new SignJWT({ typ: "astral-install+v1" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("astral-gateway")
      .setSubject(crypto.randomUUID())
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("b".repeat(48)));

    // Back-compat tolerates an ABSENT credential. Tolerating a forged one would
    // make the whole mechanism decorative, and no honest client sends one.
    const res = await probe(withToken(forged));
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("bad_signature");
  });

  it("does not leak the signing key or the secret in a refusal", async () => {
    const res = await probe({ "x-astral-install": "a.b.c" });
    const text = await res.text();
    expect(text).not.toContain(config.jwtSecret);
    expect(text).not.toContain("secret");
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Domain separation from the Sentinel user JWT
 * ──────────────────────────────────────────────────────────────────────── */

describe("install credentials and user JWTs are not interchangeable", () => {
  it("a Sentinel-shaped user JWT is not an install credential", async () => {
    const userJwt = await new SignJWT({ user_id: "u1", scopes: ["sentinel:read"] })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      // Signed with the RAW shared secret, exactly as astral-sentinel does.
      .sign(new TextEncoder().encode(config.jwtSecret));

    const res = await probe(withToken(userJwt));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("install_invalid");
  });

  it("an install credential does not authenticate a user", async () => {
    const { token } = await enrol();

    // If install tokens were signed with the bare JWT_SECRET, presenting one as
    // a Bearer token would make the caller "authenticated" — and authenticated
    // callers are off the free-tier allowance this whole change exists to
    // enforce. The derived key is what stops that.
    const app = new Elysia()
      .use(authMiddleware)
      .get("/who", ({ auth }) => ({ authenticated: auth.authenticated }));

    const res = await app.handle(
      new Request("http://localhost/who", { headers: { authorization: `Bearer ${token}` } })
    );
    expect((await res.json()).authenticated).toBe(false);
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Revocation
 * ──────────────────────────────────────────────────────────────────────── */

describe("revocation", () => {
  const ADMIN = "install-suite-admin-token-0123456789abcdef";

  it("a revoked install is refused on its next request, not at its next expiry", async () => {
    const { install_id, token } = await enrol();

    // Working before.
    expect((await probe(withToken(token))).status).toBe(200);

    store.revokeInstall(install_id, "abuse");

    const res = await probe(withToken(token));
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.error).toBe("install_invalid");
    expect(body.reason).toBe("revoked");
    // The one case where a client must NOT loop on enrolment.
    expect(body.retry).toBe("never");
  });

  it("refuses a revoked install on the real paid routes too", async () => {
    const { install_id, token } = await enrol();
    store.revokeInstall(install_id, "abuse");

    const res = await post(paidApp, "/v1/llm", { system: "s", user: "u" }, withToken(token));
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("revoked");
  });

  it("revoking one install leaves the others working", async () => {
    const a = await enrol();
    const b = await enrol();
    store.revokeInstall(a.install_id, "abuse");

    expect((await probe(withToken(a.token))).status).toBe(401);
    expect((await probe(withToken(b.token))).status).toBe(200);
  });

  it("cannot be rotated away: refresh refuses a revoked credential", async () => {
    const { install_id, token } = await enrol();
    store.revokeInstall(install_id, "abuse");

    const res = await post(enrolApp, "/v1/install/refresh", {}, withToken(token));
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("revoked");
  });

  it("is reversible, because operators revoke the wrong id", async () => {
    const { install_id, token } = await enrol();
    store.revokeInstall(install_id, "mistake");
    expect((await probe(withToken(token))).status).toBe(401);

    store.restoreInstall(install_id);
    expect((await probe(withToken(token))).status).toBe(200);
  });

  it("the admin route revokes, and 404s when no admin token is configured", async () => {
    const { install_id, token } = await enrol();

    // No GATEWAY_ADMIN_TOKEN: the route answers as an unknown path would.
    const unconfigured = await post(enrolApp, "/v1/install/revoke", { install_id });
    expect(unconfigured.status).toBe(404);

    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;

    // Configured but not presented.
    expect((await post(enrolApp, "/v1/install/revoke", { install_id })).status).toBe(401);
    // Configured and wrong.
    expect(
      (
        await post(enrolApp, "/v1/install/revoke", { install_id }, {
          "x-astral-admin-token": "x".repeat(ADMIN.length),
        })
      ).status
    ).toBe(401);

    const ok = await post(enrolApp, "/v1/install/revoke", { install_id, reason: "abuse" }, {
      "x-astral-admin-token": ADMIN,
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).revoked).toBe(true);
    expect((await probe(withToken(token))).status).toBe(401);
  });

  it("the admin route reports an id it never issued rather than pretending", async () => {
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    const res = await post(
      enrolApp,
      "/v1/install/revoke",
      { install_id: crypto.randomUUID() },
      { "x-astral-admin-token": ADMIN }
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("unknown_install");
  });

  it("lists installs busiest-first for the operator, with no addresses in it", async () => {
    process.env.GATEWAY_ADMIN_TOKEN = ADMIN;
    const quiet = await enrol("203.0.113.1");
    const busy = await enrol("203.0.113.2");
    await probe(withToken(busy.token));
    await probe(withToken(busy.token));
    await probe(withToken(quiet.token));

    const res = await enrolApp.handle(
      new Request("http://localhost/v1/install/recent", {
        headers: { "x-astral-admin-token": ADMIN },
      })
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("203.0.113.1");

    const body = JSON.parse(text) as any;
    expect(body.installs[0].install_id).toBe(busy.install_id);
    expect(body.installs[0].requests).toBe(2);
    expect(body.counts.total).toBeGreaterThanOrEqual(2);
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Refresh
 * ──────────────────────────────────────────────────────────────────────── */

describe("refresh", () => {
  it("rotates the credential and keeps the install id", async () => {
    const first = await enrol();
    await Bun.sleep(1100); // a JWT's iat/exp resolution is one second

    const res = await post(enrolApp, "/v1/install/refresh", {}, withToken(first.token));
    expect(res.status).toBe(200);
    const next = (await res.json()) as any;

    expect(next.install_id).toBe(first.install_id);
    expect(next.token).not.toBe(first.token);
    expect(next.expires_at).toBeGreaterThan(first.expires_at);

    // Both credentials still name the same install, so the allowance does not
    // reset on rotation.
    await probe(withToken(next.token));
    expect(store.deviceCount(`inst:${first.install_id}`)).toBe(1);
  });

  it("does not consume the enrolment allowance — rotating mints no install", async () => {
    process.env.GATEWAY_ENROLL_PER_IP_DAY = "1";
    const first = await post(enrolApp, "/v1/install/enroll", {}, {
      "x-forwarded-for": "44.44.44.44",
    });
    const body = (await first.json()) as any;

    for (let i = 0; i < 3; i++) {
      const res = await post(enrolApp, "/v1/install/refresh", {}, {
        ...withToken(body.token),
        "x-forwarded-for": "44.44.44.44",
      });
      expect(res.status).toBe(200);
    }
  });

  it("refuses to rotate nothing", async () => {
    const res = await post(enrolApp, "/v1/install/refresh", {});
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("install_invalid");
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * Staging: the client that has not shipped enrolment yet
 * ──────────────────────────────────────────────────────────────────────── */

describe("optional mode keeps the current client working", () => {
  it("serves a request with no credential at all", async () => {
    setMode("optional");
    const DEVICE = "dddddddd-4444-4444-8444-dddddddddddd";

    const res = await probe({ "x-astral-device-id": DEVICE });
    expect(res.status).toBe(200);
    // …and meters it exactly as it did before this change.
    expect((await res.json()).deviceKey).toBe(`dev:${DEVICE}`);
  });

  it("still honours a valid credential when one is sent", async () => {
    setMode("optional");
    const { install_id, token } = await enrol();
    const res = await probe(withToken(token));
    expect((await res.json()).deviceKey).toBe(`inst:${install_id}`);
  });

  it("serves the paid routes with no credential, as the shipped client calls them", async () => {
    setMode("optional");
    for (const { path, body } of PAID_PATHS) {
      const res = await post(paidApp, path, body);
      expect(res.status).not.toBe(401);
    }
  });

  it("off mode ignores even a revoked credential, for local dev", async () => {
    const { install_id, token } = await enrol();
    store.revokeInstall(install_id, "abuse");

    setMode("off");
    const res = await probe(withToken(token));
    expect(res.status).toBe(200);
    // Metering falls back to the IP key: nothing was trusted, nothing was read.
    expect((await res.json()).installId).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * The per-address ceiling — what stops minting installs in a loop
 * ──────────────────────────────────────────────────────────────────────── */

describe("per-address daily ceiling", () => {
  it("extra installs behind one address do not multiply the allowance", async () => {
    const limit = config.metering.ipDailyLimit;
    // Only meaningful when the operator left the ceiling on; it is the default.
    if (limit <= 0) return;

    const ip = "192.0.2.55";
    const headers = { "x-forwarded-for": ip };

    // Enrol more installs than the address's ceiling can pay for, if the
    // ceiling is low enough to reach within the per-IP enrolment allowance.
    const credentials: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await post(enrolApp, "/v1/install/enroll", {}, headers);
      if (res.status !== 200) break;
      credentials.push(((await res.json()) as any).token);
    }
    expect(credentials.length).toBeGreaterThan(1);

    // Spend the address's day, whichever install is holding the request.
    let allowed = 0;
    let refusal: any = null;
    for (let i = 0; i < limit + 5; i++) {
      const token = credentials[i % credentials.length]!;
      const res = await probe({ ...withToken(token), ...headers });
      if (res.status === 200) {
        allowed++;
        continue;
      }
      refusal = { status: res.status, body: await res.json() };
      break;
    }

    expect(refusal).not.toBeNull();
    expect(refusal.status).toBe(402);
    expect(refusal.body.error).toBe("quota_exhausted");
    // The honest scope: it is the network that is out, not this install.
    expect(["ip", "device"]).toContain(refusal.body.scope);
    // Rotating installs did not buy more than the address's own ceiling.
    expect(allowed).toBeLessThanOrEqual(limit);
  });

  it("gives an install its request back when the address ceiling is what refused", async () => {
    const limit = config.metering.ipDailyLimit;
    if (limit <= 0) return;

    const ip = "192.0.2.77";
    const { install_id, token } = await enrol(ip);
    // Pre-spend the address's day under a different identity.
    store.tryConsumeDevice(`ipd:${ip}`, limit + 1_000);
    for (let i = 1; i < limit; i++) store.tryConsumeDevice(`ipd:${ip}`, limit + 1_000);

    const res = await probe({ ...withToken(token), "x-forwarded-for": ip });
    expect(res.status).toBe(402);
    // The user's own daily allowance must not be burned by a call that never ran.
    expect(store.deviceCount(`inst:${install_id}`)).toBe(0);
  });
});
