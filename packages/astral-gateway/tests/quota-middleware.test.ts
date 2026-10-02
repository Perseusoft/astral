/**
 * Integration tests for the free-tier quota plugin.
 *
 * These exercise the three things most likely to silently break:
 *   1. The `{ as: "global" }` hook scope — a hook without it is dropped when
 *      the plugin is `.use()`d into another instance, and the route ends up
 *      unprotected with no error anywhere.
 *   2. The exact 402 response contract the desktop client is being wired to.
 *   3. AsyncLocalStorage propagation from the hook into the route handler,
 *      which is how deep call sites learn they are on the free tier.
 *
 * No LLM provider is contacted: the probe routes below are plain functions.
 * Environment is pinned BEFORE the dynamic imports so config.ts reads these
 * values rather than anything in a local .env.
 */

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { Elysia } from "elysia";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmpDir = mkdtempSync(join(tmpdir(), "astral-quota-"));

process.env.JWT_SECRET = "quota-test-secret-0123456789abcdef0123456789";
process.env.GATEWAY_METERING_DB = join(tmpDir, "quota-test.sqlite");
process.env.GATEWAY_MONTHLY_BUDGET_USD = "1000";
process.env.GATEWAY_DEVICE_DAILY_LIMIT = "3";
process.env.GATEWAY_FREE_MAX_TOKENS = "800";
process.env.GATEWAY_FALLBACK_COST_PER_MTOK = "1.00";
process.env.LLM_PROVIDER_CHAIN = "";
delete process.env.NODE_ENV;

const { quotaGuard } = await import("../src/middleware/quota.js");
const {
  currentMeter,
  getMeteringStore,
  isFreeTierRequest,
  clampMaxTokens,
  budgetMicros,
  reserveMicros,
} = await import("../src/metering/meter.js");
const { quotaRoutes } = await import("../src/routes/quota.js");
const { buildTools } = await import("../src/agent/tools.js");
const { llmRoutes } = await import("../src/routes/llm.js");

const DEVICE_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const DEVICE_B = "bbbbbbbb-2222-4222-9222-bbbbbbbbbbbb";

/**
 * Production-shaped mount: the plugin is `.use()`d into a parent instance,
 * which is exactly the arrangement that silently drops a "local" hook.
 */
const app = new Elysia()
  .use(quotaGuard)
  .use(quotaRoutes)
  .post("/probe", () => {
    const meter = currentMeter();
    return {
      ran: true,
      // Proof that the AsyncLocalStorage context set in onBeforeHandle is
      // visible inside the handler.
      sawMeter: meter !== undefined,
      deviceKey: meter?.deviceKey ?? null,
      freeTier: isFreeTierRequest(),
      maxTokens: clampMaxTokens(2000),
    };
  });

/**
 * Elysia's onAfterResponse (where the reservation is refunded) fires after the
 * Response object is handed back, on a later tick. Tests that assert on the
 * settled month total have to let that tick run.
 */
const settle = () => Bun.sleep(1);

function post(deviceId?: string, headers: Record<string, string> = {}) {
  return app.handle(
    new Request("http://localhost/probe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(deviceId ? { "x-astral-device-id": deviceId } : {}),
        ...headers,
      },
      body: "{}",
    })
  );
}

/**
 * A composition shaped like src/index.ts: the guard lives inside a prefixed
 * route group, and OTHER route groups (plus a root-level /health) share the
 * same parent. `{ as: "global" }` propagates outward, so without the explicit
 * exemptions in the plugin these would all be metered.
 */
const meteredGroup = new Elysia({ prefix: "/v1" })
  .use(quotaGuard)
  .post("/costly", () => ({ ok: true }));
const productionShaped = new Elysia()
  .use(meteredGroup)
  .use(quotaRoutes)
  .get("/health", () => ({ status: "ok" }));

/** Wipe both tables so each test starts from a known state. */
function resetStore() {
  const store = getMeteringStore();
  store.releaseSpend(store.spentMicros());
  // Device rows: push the retention cutoff past today.
  store.cleanupOldDeviceRows(new Date(Date.now() + 10 * 86_400_000));
}

beforeEach(async () => {
  // Let any still-pending onAfterResponse settle land before wiping, so a
  // late refund from the previous test cannot bleed into this one.
  await settle();
  resetStore();
});

afterAll(async () => {
  // Deliberately do NOT close the store here: settles from the final requests
  // can still be in flight and would hit a closed database.
  await settle();
  rmSync(tmpDir, { recursive: true, force: true });
});

/* ────────────────────────────────────────────────────────────────── */

describe("hook scope + request context", () => {
  it("the guard actually runs when the plugin is .use()d into a parent", async () => {
    const res = await post(DEVICE_A);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ran).toBe(true);
    // If the hook had defaulted to "local" it would have been dropped and no
    // meter would exist — this assertion is the regression guard.
    expect(body.sawMeter).toBe(true);
  });

  it("propagates the meter into the handler with the right device key", async () => {
    const body = (await (await post(DEVICE_A)).json()) as Record<string, unknown>;
    expect(body.deviceKey).toBe(`dev:${DEVICE_A}`);
  });

  it("treats an unauthenticated caller as free tier and caps its output tokens", async () => {
    const body = (await (await post(DEVICE_A)).json()) as Record<string, unknown>;
    expect(body.freeTier).toBe(true);
    // Asked for 2000 (GATEWAY_LLM_MAX_TOKENS); free tier gets 800.
    expect(body.maxTokens).toBe(800);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("device identification", () => {
  it("falls back to the IP key when the header is absent", async () => {
    const body = (await (await post(undefined)).json()) as Record<string, unknown>;
    expect(String(body.deviceKey)).toStartWith("ip:");
  });

  it("falls back to the IP key when the header is malformed", async () => {
    // Not a uuid at all, a v1 uuid, and an empty string all fail closed.
    for (const bad of ["not-a-uuid", "aaaaaaaa-1111-1111-8111-aaaaaaaaaaaa", " "]) {
      const body = (await (await post(bad)).json()) as Record<string, unknown>;
      expect(String(body.deviceKey)).toStartWith("ip:");
      resetStore();
    }
  });

  it("header-less callers share one bucket, so dropping the header is not a free pass", async () => {
    // Device limit is 3. Three header-less calls from the same IP exhaust it.
    for (let i = 0; i < 3; i++) expect((await post(undefined)).status).toBe(200);
    const denied = await post(undefined);
    expect(denied.status).toBe(402);
    expect((await denied.json()).scope).toBe("device");

    // A *fourth* call with a garbage header lands in the same exhausted
    // bucket rather than a fresh one.
    const stillDenied = await post("garbage");
    expect(stillDenied.status).toBe(402);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("device daily quota — 402 contract", () => {
  it("allows exactly the configured number of requests per device", async () => {
    for (let i = 0; i < 3; i++) expect((await post(DEVICE_A)).status).toBe(200);
    expect((await post(DEVICE_A)).status).toBe(402);
  });

  it("returns the exact device-scope body", async () => {
    for (let i = 0; i < 3; i++) await post(DEVICE_A);
    const res = await post(DEVICE_A);

    expect(res.status).toBe(402);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("quota_exhausted");
    expect(body.scope).toBe("device");
    expect(body.byok_hint).toBe(true);
    expect(typeof body.message).toBe("string");
    expect((body.message as string).length).toBeGreaterThan(0);
    // Exactly four keys, no leakage.
    expect(Object.keys(body).sort()).toEqual(["byok_hint", "error", "message", "scope"]);
  });

  it("402, not 429 — the rate limiter's code must stay distinguishable", async () => {
    for (let i = 0; i < 3; i++) await post(DEVICE_A);
    expect((await post(DEVICE_A)).status).toBe(402);
  });

  it("one device exhausting its allowance does not affect another", async () => {
    for (let i = 0; i < 3; i++) await post(DEVICE_A);
    expect((await post(DEVICE_A)).status).toBe(402);
    expect((await post(DEVICE_B)).status).toBe(200);
  });

  it("refunds the monthly reservation when the device check rejects", async () => {
    for (let i = 0; i < 3; i++) await post(DEVICE_A);
    const before = getMeteringStore().spentMicros();
    await post(DEVICE_A); // rejected on the device check
    // A rejected request spends nothing, so it must not leave money reserved.
    expect(getMeteringStore().spentMicros()).toBe(before);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("global monthly budget — 402 contract", () => {
  it("returns the exact global-scope body once the month is spent", async () => {
    // Simulate a month's worth of recorded real spend.
    getMeteringStore().addSpend(budgetMicros());

    const res = await post(DEVICE_A);
    expect(res.status).toBe(402);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("quota_exhausted");
    expect(body.scope).toBe("global");
    expect(body.byok_hint).toBe(true);
    expect(Object.keys(body).sort()).toEqual(["byok_hint", "error", "message", "scope"]);
  });

  it("rejects before the device counter is touched — global is checked first", async () => {
    getMeteringStore().addSpend(budgetMicros());
    await post(DEVICE_B);
    // The device never consumed any of its daily allowance.
    expect(getMeteringStore().deviceCount(`dev:${DEVICE_B}`)).toBe(0);
  });

  it("stops admitting as soon as the remaining headroom is under one reservation", async () => {
    // Leave less headroom than a single request reserves.
    getMeteringStore().addSpend(budgetMicros() - reserveMicros() + 1);
    expect((await post(DEVICE_A)).status).toBe(402);
  });

  it("releases the reservation after a successful request", async () => {
    const before = getMeteringStore().spentMicros();
    expect((await post(DEVICE_A)).status).toBe(200);
    await settle();
    // The probe route makes no LLM call, so the month total must be back
    // exactly where it started — a leaked reservation would inflate it.
    expect(getMeteringStore().spentMicros()).toBe(before);
  });

  it("holds the reservation while the request is in flight", async () => {
    const before = getMeteringStore().spentMicros();
    let duringFlight = -1;
    const holding = new Elysia().use(quotaGuard).post("/hold", async () => {
      duringFlight = getMeteringStore().spentMicros();
      return { ok: true };
    });
    await holding.handle(
      new Request("http://localhost/hold", {
        method: "POST",
        headers: { "x-astral-device-id": DEVICE_A, "content-type": "application/json" },
        body: "{}",
      })
    );
    // While the handler runs, the money is committed to the month — that is
    // what stops N concurrent requests from all being admitted against the
    // same remaining headroom.
    expect(duringFlight).toBe(before + reserveMicros());
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("GET /v1/quota", () => {
  /** The money figures are operator-only, so this suite has to be the operator. */
  const ADMIN_TOKEN = "quota-test-admin-token-0123456789abcdef";

  it("reports month spend, ceiling, percentage and device allowance", async () => {
    await post(DEVICE_A); // consume one of the three daily requests
    await settle(); // let the reservation be refunded before measuring
    getMeteringStore().addSpend(budgetMicros() / 4); // 25%

    process.env.GATEWAY_ADMIN_TOKEN = ADMIN_TOKEN;
    let body: any;
    try {
      const res = await app.handle(
        new Request("http://localhost/v1/quota", {
          headers: {
            "x-astral-device-id": DEVICE_A,
            "x-astral-admin-token": ADMIN_TOKEN,
          },
        })
      );
      expect(res.status).toBe(200);
      body = await res.json();
    } finally {
      delete process.env.GATEWAY_ADMIN_TOKEN;
    }

    expect(body.budget_visible).toBe(true);
    expect(body.budget_usd).toBe(1000);
    expect(body.spend_usd).toBe(250);
    expect(body.percent_used).toBe(25);
    expect(body.exhausted).toBe(false);
    expect(body.device.id_kind).toBe("device");
    expect(body.device.used_today).toBe(1);
    expect(body.device.daily_limit).toBe(3);
    expect(body.device.remaining).toBe(2);
    expect(body.byok_hint).toBe(true);
  });

  it("withholds the money figures from a caller who is not the operator", async () => {
    getMeteringStore().addSpend(budgetMicros() / 4);

    const res = await app.handle(
      new Request("http://localhost/v1/quota", {
        headers: { "x-astral-device-id": DEVICE_A },
      })
    );
    const body = (await res.json()) as any;

    // An open readout of how much budget is left to drain serves exactly one
    // kind of caller, and it is not the user.
    expect(body.budget_visible).toBe(false);
    expect(body.spend_usd).toBeUndefined();
    expect(body.budget_usd).toBeUndefined();
    expect(body.percent_used).toBeUndefined();
    // What a client actually needs still comes back.
    expect(body.exhausted).toBe(false);
    expect(body.device.daily_limit).toBe(3);
  });

  it("keeps answering after the budget is exhausted", async () => {
    getMeteringStore().addSpend(budgetMicros());
    // Chat is now 402…
    expect((await post(DEVICE_A)).status).toBe(402);
    // …but the operator can still read where they stand.
    const res = await app.handle(new Request("http://localhost/v1/quota"));
    expect(res.status).toBe(200);
    expect((await res.json()).exhausted).toBe(true);
  });

  it("reading the quota does not itself consume the device allowance", async () => {
    for (let i = 0; i < 5; i++) {
      await app.handle(
        new Request("http://localhost/v1/quota", {
          headers: { "x-astral-device-id": DEVICE_A },
        })
      );
    }
    expect(getMeteringStore().deviceCount(`dev:${DEVICE_A}`)).toBe(0);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("global hook scope does not leak onto uncharged routes", () => {
  it("meters the cost-bearing POST inside the prefixed group", async () => {
    const res = await productionShaped.handle(
      new Request("http://localhost/v1/costly", {
        method: "POST",
        headers: { "x-astral-device-id": DEVICE_A, "content-type": "application/json" },
        body: "{}",
      })
    );
    expect(res.status).toBe(200);
    expect(getMeteringStore().deviceCount(`dev:${DEVICE_A}`)).toBe(1);
  });

  it("leaves /health alone even though the hook is global", async () => {
    getMeteringStore().addSpend(budgetMicros()); // month fully spent
    const res = await productionShaped.handle(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("ok");
  });

  it("leaves GET /v1/quota alone even though the hook is global", async () => {
    getMeteringStore().addSpend(budgetMicros());
    const res = await productionShaped.handle(new Request("http://localhost/v1/quota"));
    expect(res.status).toBe(200);
  });

  it("marks a header-less caller as anonymous", async () => {
    const res = await app.handle(new Request("http://localhost/v1/quota"));
    expect((await res.json()).device.id_kind).toBe("anonymous");
  });

  it("exposes no secrets", async () => {
    const res = await app.handle(new Request("http://localhost/v1/quota"));
    const text = await res.text();
    expect(text).not.toContain("secret");
    expect(text).not.toContain(process.env.JWT_SECRET!);
    expect(text).not.toContain("api_key");
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("/v1/llm — the desktop's free-tier path", () => {
  // llmRoutes mounts quotaGuard itself; this app has no other middleware, so
  // a 402 here proves the guard is active on that route specifically.
  const llmApp = new Elysia().use(llmRoutes);

  function postLlm(deviceId?: string) {
    return llmApp.handle(
      new Request("http://localhost/v1/llm", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(deviceId ? { "x-astral-device-id": deviceId } : {}),
        },
        body: JSON.stringify({
          system: "Return strict JSON.",
          user: "classify this",
          max_tokens: 4096,
        }),
      })
    );
  }

  it("rejects with 402 when the monthly budget is spent — before any provider call", async () => {
    getMeteringStore().addSpend(budgetMicros());
    const res = await postLlm(DEVICE_A);
    expect(res.status).toBe(402);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("quota_exhausted");
    expect(body.scope).toBe("global");
    expect(body.byok_hint).toBe(true);
  });

  it("rejects with 402 once the device's daily allowance is gone", async () => {
    for (let i = 0; i < 3; i++) await postLlm(DEVICE_A);
    const res = await postLlm(DEVICE_A);
    expect(res.status).toBe(402);
    expect((await res.json()).scope).toBe("device");
  });

  it("consumes the SAME per-device allowance as the chat path", async () => {
    // Two requests on /probe plus one on /v1/llm exhausts the limit of 3.
    await post(DEVICE_B);
    await post(DEVICE_B);
    await postLlm(DEVICE_B);
    expect(getMeteringStore().deviceCount(`dev:${DEVICE_B}`)).toBe(3);
    expect((await postLlm(DEVICE_B)).status).toBe(402);
  });

  it("does not 402 while budget and device allowance remain", async () => {
    // No provider is configured in this test env, so the call fails downstream
    // — but it must NOT fail with a quota error, which is the thing under test.
    const res = await postLlm(DEVICE_A);
    expect(res.status).not.toBe(402);
  });
});

/* ────────────────────────────────────────────────────────────────── */

describe("free-tier tool restriction", () => {
  it("withholds the expensive visualize tool from the free tier", () => {
    const free = buildTools("web", "graph bitcoin vs gold", true, false);
    expect(free.map((t) => t.function.name)).not.toContain("visualize");
    // …and still leaves it something useful to do.
    expect(free.map((t) => t.function.name)).toContain("web_search");
  });

  it("keeps visualize for non-free (authenticated) requests", () => {
    const paid = buildTools("web", "graph bitcoin vs gold", true, true);
    expect(paid.map((t) => t.function.name)).toContain("visualize");
  });

  it("defaults to allowing it, so authenticated callers are unaffected", () => {
    expect(buildTools("web", "graph bitcoin", true).map((t) => t.function.name)).toContain(
      "visualize"
    );
  });

  it("leaves the separate demoMode / PUBLIC_SAFE_TOOLS behaviour untouched", () => {
    // demoMode=false still restricts to PUBLIC_SAFE_TOOLS exactly as before.
    const names = buildTools("uadp", "show me my emails", false, true).map(
      (t) => t.function.name
    );
    expect(names).not.toContain("compose_email");
    expect(names).not.toContain("request_ride");
    // demoMode=true still exposes them.
    const demoNames = buildTools("uadp", "show me my emails", true, true).map(
      (t) => t.function.name
    );
    expect(demoNames).toContain("compose_email");
  });
});
