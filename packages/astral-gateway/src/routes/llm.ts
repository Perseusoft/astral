/**
 * /v1/llm — Universal LLM proxy endpoint.
 *
 * Security model (defense-in-depth, NOT real auth):
 *   1. Rate limiting per IP (the real control — caps abuse from any client).
 *   2. CORS allow-list (blocks browser calls from untrusted origins).
 *   3. Optional HMAC challenge-response via X-Gateway-Sig when GATEWAY_API_KEY
 *      is set. This is anti-bot — it forces an attacker to reverse-engineer
 *      the signing scheme, but since the shared secret lives inside every
 *      distributed Tauri binary, a determined attacker can extract it.
 *      Treat it as friction, not auth.
 *
 * TODO: once the Tauri client has a Sentinel-issued user JWT, gate this route
 * behind authMiddleware (like /v1/chat) and drop the HMAC.
 *
 * Header: X-Gateway-Sig: <timestamp>.<hmac_hex>
 */

import { Elysia, t } from "elysia";
import { llmComplete, getProviders } from "../llm/multi-provider.js";
import { providerCatalog } from "../llm/model-catalog.js";
import { validateSignature } from "../middleware/gateway-sig.js";
import { quotaGuard } from "../middleware/quota.js";
import { clampMaxTokens } from "../metering/meter.js";

// ─── Per-IP rate limit for /v1/llm (defense-in-depth) ─────────────────────
const LLM_WINDOW_MS = 60_000;
const LLM_LIMIT = parseInt(process.env.GATEWAY_LLM_RATE_LIMIT ?? "20", 10);
interface LlmRateEntry { count: number; resetAt: number }
const llmRateStore = new Map<string, LlmRateEntry>();
const llmRateTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of llmRateStore) if (now >= v.resetAt) llmRateStore.delete(k);
}, 60_000);
if (typeof llmRateTimer === "object" && "unref" in llmRateTimer) llmRateTimer.unref();

function clientIp(headers: Record<string, string | undefined>, fallback: string): string {
  const fwd = headers["x-forwarded-for"];
  if (fwd) return fwd.split(",").pop()!.trim();
  return headers["x-real-ip"] ?? fallback;
}

function enforceLlmRateLimit(ip: string): void {
  const now = Date.now();
  let e = llmRateStore.get(ip);
  if (!e || now >= e.resetAt) {
    e = { count: 0, resetAt: now + LLM_WINDOW_MS };
    llmRateStore.set(ip, e);
  }
  e.count++;
  if (e.count > LLM_LIMIT) {
    throw Object.assign(new Error("Too Many Requests"), { status: 429 });
  }
}

// X-Gateway-Sig validation lives in ../middleware/gateway-sig.ts (shared with
// /v1/agent/action and /v1/tts so every cost-bearing route enforces it).

const llmBody = t.Object({
  system: t.String({ maxLength: 8000 }),
  user: t.String({ minLength: 1, maxLength: 16000 }),
  max_tokens: t.Optional(t.Number({ minimum: 1, maximum: 4096 })),
  temperature: t.Optional(t.Number({ minimum: 0, maximum: 2 })),
  provider: t.Optional(t.String({ maxLength: 32 })),
  model: t.Optional(t.String()),
  tools: t.Optional(t.Array(t.Any())),
});

export const llmRoutes = new Elysia({ prefix: "/v1" })
  // ─── Spend quota ──────────────────────────────────────────────────────
  // This is the desktop client's main free-tier path: with no BYOK key it
  // sends every LLM call here, not to /v1/chat. Neither of this route's
  // existing controls is a spend control — `enforceLlmRateLimit` bounds
  // requests per MINUTE (not dollars per month) and `validateSignature` is a
  // no-op whenever GATEWAY_API_KEY is unset, which is the case on the
  // deployed gateway. So the quota guard runs independently of both, as an
  // onBeforeHandle hook, i.e. before the handler body and therefore before
  // llmComplete() can reach a provider.
  //
  // Metering is entirely transparent to the payload: `system`, `user` and the
  // response shape are untouched. The desktop parses `content` with a strict
  // JSON parser for its routing/classification prompts, so nothing may be
  // injected into either direction.
  .use(quotaGuard)

  // ─── LLM completion (quota-gated; rate-limited; HMAC optional) ────────
  .post(
    "/llm",
    async ({ body, headers, request }) => {
      const h = headers as Record<string, string | undefined>;
      enforceLlmRateLimit(clientIp(h, new URL(request.url).hostname));
      await validateSignature(h);

      const result = await llmComplete({
        system: body.system,
        user: body.user,
        // The body schema permits up to 4096 output tokens. Free-tier callers
        // are clamped to GATEWAY_FREE_MAX_TOKENS; authenticated paths keep the
        // existing default. Clamping only lowers the cap — it never rewrites
        // the prompt.
        max_tokens: clampMaxTokens(body.max_tokens),
        temperature: body.temperature,
        provider: body.provider,
        model: body.model,
        tools: body.tools,
      });

      return {
        content: result.content,
        model: result.model,
        provider: result.provider,
        usage: result.usage,
        raw_blocks: result.raw_blocks,
      };
    },
    { body: llmBody }
  )

  // ─── Provider info (rate-limited; HMAC optional) ──────────────────────
  .get("/llm/providers", async ({ headers, request }) => {
    const h = headers as Record<string, string | undefined>;
    enforceLlmRateLimit(clientIp(h, new URL(request.url).hostname));
    await validateSignature(h);
    return getProviders();
  })

  // ─── Model catalogue for the BYOK picker ──────────────────────────────
  // The settings panel used to fetch openrouter.ai directly from the webview,
  // which told OpenRouter that this user opened this menu — from their own IP,
  // whether or not they have an account there — and depended on someone else's
  // CORS policy staying permissive. The gateway asks once per half hour and
  // every client shares the answer.
  //
  // `provider` selects from a closed map of public catalogues; it never becomes
  // part of a URL. Anything else returns an empty list rather than an error,
  // because a provider with no public catalogue is the normal case, not a
  // fault: the client shows its curated list and its free-text field for those.
  .get(
    "/llm/models",
    async ({ query, headers, request }) => {
      const h = headers as Record<string, string | undefined>;
      enforceLlmRateLimit(clientIp(h, new URL(request.url).hostname));
      await validateSignature(h);
      return providerCatalog(query.provider);
    },
    { query: t.Object({ provider: t.String({ minLength: 1, maxLength: 32 }) }) }
  );
