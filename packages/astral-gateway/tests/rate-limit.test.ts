/**
 * Regression tests for the chat rate limiter's route scope.
 *
 * The limiter's hook is `{ as: "global" }` — mandatory, because a default
 * "local" hook is silently dropped when the plugin is `.use()`d into a route
 * group and the limiter never runs at all. The cost of "global" is that the
 * hook ALSO propagates outward to the parent app, so without a path filter it
 * sits in front of `/health` and every other route in index.ts. That was a
 * live regression: ten consecutive GETs to `/health` from one IP returned
 * 200,200,200,200,200,429,429,429,429,429.
 *
 * These tests pin both halves of the fix:
 *   1. Monitoring/introspection routes are NEVER throttled, no matter how
 *      often they are polled from one IP.
 *   2. The chat/agent/llm/tts POST surface IS still throttled.
 *
 * No LLM provider is contacted — the probe routes are plain functions.
 * Environment is pinned BEFORE the dynamic import so config.ts reads these
 * values rather than anything in a local .env.
 */

import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * `config.ts` is a module singleton built once, from whatever env exists the
 * first time anything imports it — and bun runs every test file in ONE
 * process. Whichever file imports it first therefore fixes the config for all
 * of them. So this file pins the SAME values as quota-middleware.test.ts
 * rather than only the two vars it needs; otherwise, depending on file
 * evaluation order, this file would silently hand the quota tests a config
 * built from defaults (device limit 20 instead of 3) and fail them.
 */
process.env.JWT_SECRET = "rate-limit-test-secret-0123456789abcdef0123";
process.env.GATEWAY_METERING_DB = join(
  mkdtempSync(join(tmpdir(), "astral-ratelimit-")),
  "rate-limit-test.sqlite"
);
process.env.GATEWAY_MONTHLY_BUDGET_USD = "1000";
process.env.GATEWAY_DEVICE_DAILY_LIMIT = "3";
process.env.GATEWAY_FREE_MAX_TOKENS = "800";
process.env.GATEWAY_FALLBACK_COST_PER_MTOK = "1.00";
process.env.LLM_PROVIDER_CHAIN = "";
delete process.env.NODE_ENV;

const { chatRateLimit, isRateLimitedRequest } = await import("../src/middleware/rate-limit.js");
const { config } = await import("../src/config.js");

/** Anonymous budget per minute (5 by default). */
const ANON_LIMIT = config.rateLimit.anonymous;

/**
 * Production-shaped mount: the plugin is `.use()`d into a parent instance,
 * with sibling routes that must not inherit the throttle.
 */
const app = new Elysia()
  .use(chatRateLimit)
  .get("/health", () => ({ status: "ok" }))
  .get("/v1/quota", () => ({ quota: true }))
  .get("/v1/chat/providers", () => ({ providers: [] }))
  .get("/v1/llm/providers", () => ({ providers: [] }))
  .get("/v1/tts/voices", () => ({ voices: [] }))
  .post("/v1/chat", () => ({ ran: true }))
  .post("/v1/llm", () => ({ ran: true }))
  .post("/v1/tts", () => ({ ran: true }))
  .post("/v1/agent/readability", () => ({ ran: true }));

/**
 * The limiter keys anonymous callers on the LAST entry of x-forwarded-for, and
 * its counter store is module-level. Every test uses its own IP so the cases
 * cannot bleed into each other.
 */
function req(path: string, ip: string, method: "GET" | "POST" = "GET") {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "x-forwarded-for": ip, "content-type": "application/json" },
      ...(method === "POST" ? { body: "{}" } : {}),
    })
  );
}

async function statuses(path: string, ip: string, times: number, method: "GET" | "POST" = "GET") {
  const out: number[] = [];
  for (let i = 0; i < times; i++) out.push((await req(path, ip, method)).status);
  return out;
}

describe("/health is never rate limited", () => {
  it("answers 200 to far more consecutive GETs than the anonymous budget", async () => {
    const codes = await statuses("/health", "10.0.0.1", ANON_LIMIT * 4);
    expect(codes.every((c) => c === 200)).toBe(true);
    expect(codes).not.toContain(429);
  });

  it("does not attach rate-limit headers to health responses", async () => {
    const res = await req("/health", "10.0.0.2");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
  });

  it("keeps answering after the same IP has exhausted the chat budget", async () => {
    const ip = "10.0.0.3";
    const chat = await statuses("/v1/chat", ip, ANON_LIMIT + 3, "POST");
    expect(chat).toContain(429);

    const health = await statuses("/health", ip, ANON_LIMIT * 3);
    expect(health.every((c) => c === 200)).toBe(true);
  });
});

describe("introspection GETs are never rate limited", () => {
  const exempt = ["/v1/quota", "/v1/chat/providers", "/v1/llm/providers", "/v1/tts/voices"];

  for (const [i, path] of exempt.entries()) {
    it(`allows unlimited GET ${path}`, async () => {
      const codes = await statuses(path, `10.0.1.${i + 1}`, ANON_LIMIT * 3);
      expect(codes.every((c) => c === 200)).toBe(true);
    });
  }
});

describe("the cost-bearing surface is still rate limited", () => {
  it("429s POST /v1/chat once the anonymous budget is spent", async () => {
    const codes = await statuses("/v1/chat", "10.0.2.1", ANON_LIMIT + 2, "POST");
    expect(codes.slice(0, ANON_LIMIT).every((c) => c === 200)).toBe(true);
    expect(codes.slice(ANON_LIMIT).every((c) => c === 429)).toBe(true);
  });

  it("returns the documented 429 body", async () => {
    const ip = "10.0.2.2";
    for (let i = 0; i < ANON_LIMIT; i++) await req("/v1/chat", ip, "POST");

    const res = await req("/v1/chat", ip, "POST");
    expect(res.status).toBe(429);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("Too Many Requests");
    expect(typeof body.retry_after).toBe("number");
    expect(res.headers.get("X-RateLimit-Limit")).toBe(String(ANON_LIMIT));
  });

  for (const [i, path] of ["/v1/llm", "/v1/tts", "/v1/agent/readability"].entries()) {
    it(`429s POST ${path} once the budget is spent`, async () => {
      const codes = await statuses(path, `10.0.3.${i + 1}`, ANON_LIMIT + 1, "POST");
      expect(codes.at(-1)).toBe(429);
    });
  }
});

describe("isRateLimitedRequest predicate", () => {
  const ask = (path: string, method = "GET") =>
    isRateLimitedRequest(new Request(`http://localhost${path}`, { method }));

  it("skips the exempt paths", () => {
    for (const p of [
      "/health",
      "/v1/quota",
      "/v1/chat/providers",
      "/v1/llm/providers",
      "/v1/tts/voices",
    ]) {
      expect(ask(p)).toBe(false);
    }
  });

  it("skips non-POST requests outside the chat/agent/llm/tts surface", () => {
    expect(ask("/")).toBe(false);
    expect(ask("/metrics")).toBe(false);
    expect(ask("/v1/something-else")).toBe(false);
    // Prefix matching must be segment-aware, not a bare startsWith.
    expect(ask("/v1/chatterbox")).toBe(false);
  });

  it("skips preflight and liveness probes", () => {
    expect(ask("/v1/chat", "OPTIONS")).toBe(false);
    expect(ask("/health", "HEAD")).toBe(false);
    expect(ask("/v1/llm", "HEAD")).toBe(false);
  });

  it("limits every POST that is not exempt", () => {
    for (const p of [
      "/v1/chat",
      "/v1/chat/simple",
      "/v1/chat/stream",
      "/v1/agent/action",
      "/v1/agent/chart-modify",
      "/v1/agent/readability",
      "/v1/llm",
      "/v1/tts",
    ]) {
      expect(ask(p, "POST")).toBe(true);
    }
  });

  it("limits non-POST requests on the chat/agent/llm/tts surface", () => {
    expect(ask("/v1/chat/stream")).toBe(true);
    expect(ask("/v1/agent/action")).toBe(true);
  });
});
