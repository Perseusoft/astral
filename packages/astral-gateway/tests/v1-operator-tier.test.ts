/**
 * The operator tier is *emitted*, not merely read for.
 *
 * ── The bug this file exists to make impossible ──────────────────────────
 *
 * The desktop prints the user's picked model under every answer, and two
 * gateway routes cannot honour that pick: `/v1/llm` (the free tier) and
 * `/v1/chat` (the agentic loop). Both answer from the operator's chain. So the
 * client discloses it — "not ~deepseek/deepseek-flash-latest" next to the model
 * that did answer — and the condition it keys on is `usage.tier ===
 * "astral_free"`.
 *
 * That string existed only on the client. `mind.rs` read it; the gateway had
 * never written a `tier` field in its life, and the client synthesised the
 * value itself on the two paths it already assumed were operator-funded. A
 * constant read on one side and never written on the other is not a mechanism,
 * it is a coincidence that happens to hold — and the first operator-funded path
 * added without noticing would be silent by construction.
 *
 * So this suite asserts the field is in a REAL RESPONSE from both routes, taken
 * through the assembled route table the way `src/index.ts` assembles it. A unit
 * test on `OPERATOR_TIER` would pass with both routes returning nothing.
 *
 * And the negative half matters as much: `POST /v1/web/search` must NOT carry
 * it. That route returns a result list and no prose — if it stamped the
 * operator's tier, the client would announce a model substitution on a turn
 * where the user's own model is about to do the reasoning, which is the same
 * lie in the opposite direction.
 *
 * ── Why the filename starts with `v1-` ───────────────────────────────────
 *
 * `bun test` loads every file into one process in filename order, and
 * `src/config.ts` snapshots the environment at import — so the first file to
 * pull config in fixes the provider chain, the budget and the metering DB for
 * every file after it. This one therefore pins nothing it asserts on by
 * environment: it overwrites `config.providers` in place (the same technique
 * `content-language.test.ts` uses) so its stub provider is reached whether it
 * runs alone or last. `v1-operator-tier` sorts after `v1-open-paths`, so it is
 * last and pins nothing for anyone.
 */

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { afterAll, describe, expect, it } from "bun:test";
import { Elysia } from "elysia";

/* ── A provider that answers without a network, a key, or a bill ───────── */

const STUB_MODEL = "stub/operator-model";
// Not "stub": `llm/providers.ts` keeps a process-wide 60 s cooldown keyed by
// provider id, and `content-language.test.ts` also uses "stub" and deliberately
// fails it (timeout, HTTP error). Sharing the id inherits that cooldown and the
// route answers 503 "All LLM providers failed or are in cooldown".
const PROVIDER_ID = "operator-tier-stub";

const providerServer = Bun.serve({
  port: 0,
  async fetch() {
    return Response.json({
      // No `tool_calls`: the agent loop takes its first-iteration exit, so the
      // test never reaches a UADP service or a DuckDuckGo page.
      choices: [{ message: { role: "assistant", content: "The operator's chain answered." } }],
      model: STUB_MODEL,
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    });
  },
});

const endpoint = `http://127.0.0.1:${providerServer.port}/v1`;
process.env.LLM_PROVIDER_CHAIN = PROVIDER_ID;

const { config } = await import("../src/config.js");
(config as { providers: unknown[] }).providers = [
  { id: PROVIDER_ID, endpoint, model: STUB_MODEL, apiKey: "stub-key" },
];

// A private in-memory metering store. The process-wide one belongs to whichever
// file touched it first, usually in a temp dir that file removes in its own
// `afterAll`: when it ran before this file, the routes answered 500 "disk I/O
// error". The previous store goes back in `afterAll`.
const { MeteringStore } = await import("../src/metering/store.js");
const { swapMeteringStoreForTests } = await import("../src/metering/meter.js");
const previousStore = swapMeteringStoreForTests(
  new MeteringStore({ path: ":memory:", autoCleanup: false })
);

const { OPERATOR_TIER } = await import("../src/metering/tier.js");
const { chatRoutes } = await import("../src/routes/chat.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { webSearchOnly } = await import("../src/agent/web-executor.js");

/** Assembled as `src/index.ts` assembles it, so the hooks compose as they ship. */
const gateway = new Elysia().use(chatRoutes).use(llmRoutes);

afterAll(() => {
  providerServer.stop(true);
  swapMeteringStoreForTests(previousStore);
});

let caller = 0;

/**
 * Every call is a fresh caller. The free-tier allowance is 3 a day per device
 * and per address, kept in one metering DB for the whole process, and an
 * anonymous request lands in the shared header-less bucket that any earlier
 * file may already have emptied (402 `quota_exhausted`). A new device id and a
 * new address per request makes this file independent of file order.
 */
function freshCaller(): Record<string, string> {
  caller++;
  return {
    "x-astral-device-id": crypto.randomUUID(),
    "x-forwarded-for": `198.51.100.${caller}`,
  };
}

async function post(path: string, payload: unknown): Promise<Record<string, unknown>> {
  const res = await gateway.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...freshCaller() },
      body: JSON.stringify(payload),
    })
  );
  const text = await res.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { _text: text };
  }
  return { ...body, _status: res.status };
}

/* ────────────────────────────────────────────────────────────────────── */

describe("the routes that spend the operator's keys say so in the body", () => {
  it("names one string for the tier, so both ends can be pinned to it", () => {
    // The value travels to Rust (`AstralMind::TIER_ASTRAL_FREE`). Changing it is
    // a wire-format change and has to break a test on each side, not one.
    expect(OPERATOR_TIER).toBe("astral_free");
  });

  it("stamps POST /v1/llm — the free tier a BYOK-less client falls back to", async () => {
    const body = await post("/v1/llm", { system: "You are Astral.", user: "hello" });
    expect(body._status, JSON.stringify(body)).toBe(200);
    // THE ASSERTION THIS FILE IS FOR. Not `OPERATOR_TIER` — the literal, so a
    // test cannot agree with a typo on both sides at once.
    expect(body.tier).toBe("astral_free");
    expect(body.content).toBe("The operator's chain answered.");
  });

  it("stamps POST /v1/chat — the agentic loop, on the operator's chain", async () => {
    const body = await post("/v1/chat", { messages: [{ role: "user", content: "hello" }] });
    expect(body._status, JSON.stringify(body)).toBe(200);
    expect(body.tier).toBe("astral_free");
  });

  it("stamps the loop whichever exit it takes, because the type demands it", async () => {
    // `AgentResponse.tier` is non-optional, so neither return site in
    // `agent/agent.ts` compiles without it. This is the runtime half of that:
    // the web-mode request takes the same early exit (the stub returns no tool
    // calls) and still arrives stamped.
    const body = await post("/v1/chat", {
      mode: "web",
      messages: [{ role: "user", content: "hello" }],
    });
    expect(body._status, JSON.stringify(body)).toBe(200);
    expect(body.tier).toBe("astral_free");
  });
});

describe("the search route carries no tier, because no model answered", () => {
  it("returns results, a query and a searched flag — and nothing about a tier", async () => {
    const body = await post("/v1/web/search", { query: "macbook pro reviews" });
    // 200 with results, or 200 with `searched: false` if DuckDuckGo is
    // unreachable from wherever this runs. Either is a pass for the invariant
    // being asserted, which is about the absence of a field.
    expect(body._status, JSON.stringify(body)).toBe(200);
    expect(body.query).toBe("macbook pro reviews");
    expect(typeof body.searched).toBe("boolean");
    expect(Array.isArray(body.items)).toBe(true);
    // If this ever starts failing, the desktop has begun announcing a model
    // substitution on the one web turn where the user's own model answers.
    expect(body.tier).toBeUndefined();
  });

  it("refuses an empty query at the schema, before any fetch", async () => {
    const body = await post("/v1/web/search", {});
    expect(body._status).toBe(422);
  });
});

describe("webSearchOnly keeps 'nothing found' and 'nothing searched' apart", () => {
  it("reports a searched-but-empty page as searched", async () => {
    const result = await webSearchOnly("nothing matches this", async (q) => ({
      serviceId: "web",
      success: false,
      data: { items: [], type: "uadp:web_search", query: q },
      error: "No results found",
    }));
    expect(result.searched).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.error).toBeUndefined();
  });

  it("reports a thrown search as not searched, with a reason and no stack", async () => {
    const result = await webSearchOnly("anything", async () => {
      throw new Error("getaddrinfo ENOTFOUND html.duckduckgo.com");
    });
    expect(result.searched).toBe(false);
    expect(result.error).toBe("search_unavailable");
    expect(JSON.stringify(result)).not.toContain("duckduckgo");
  });

  it("passes the executor's items through untouched and trims the query", async () => {
    const item = { uadp_type: "uadp:web_result", label: "A result", url: "https://example.com" };
    const result = await webSearchOnly("  spaced  ", async (q) => ({
      serviceId: "web",
      success: true,
      data: { items: [item], type: "uadp:web_search", query: q },
    }));
    expect(result.query).toBe("spaced");
    expect(result.items).toEqual([item]);
  });
});
