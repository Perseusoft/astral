/**
 * /v1/llm — Universal LLM proxy endpoint.
 *
 * Security model, in descending order of what it is actually worth:
 *   1. The install credential (X-Astral-Install), enforced by the quota guard
 *      mounted below. The gateway issued it, so this route's spend is
 *      attributable to one install and that install can be revoked on its own.
 *      It does NOT prove the caller is Astral — enrolment is open, see
 *      routes/install.ts for what that costs an attacker.
 *   2. The monthly dollar ceiling, which is the only control that bounds money.
 *   3. Rate limiting per IP, and the per-install/per-address daily allowances.
 *   4. CORS allow-list (blocks browser calls from untrusted origins).
 *   5. Optional HMAC challenge-response via X-Gateway-Sig when GATEWAY_API_KEY
 *      is set. This is anti-bot — it forces an attacker to reverse-engineer
 *      the signing scheme, but since the shared secret lives inside every
 *      distributed Tauri binary, a determined attacker can extract it.
 *      Treat it as friction, not auth.
 *
 * A Sentinel-issued *user* JWT is accepted on the /v1/chat surface and raises
 * limits there; it is deliberately not required here, because the free tier has
 * to work for someone who has just downloaded the app.
 *
 * Headers: X-Astral-Install: <jwt>   X-Gateway-Sig: <timestamp>.<hmac_hex>
 */

import { Elysia, t } from "elysia";
import { llmComplete, getProviders } from "../llm/multi-provider.js";
import { providerCatalog } from "../llm/model-catalog.js";
import { validateSignature } from "../middleware/gateway-sig.js";
import { quotaGuard } from "../middleware/quota.js";
import { clampMaxTokens } from "../metering/meter.js";
import { OPERATOR_TIER } from "../metering/tier.js";
import {
  BAD_SIGNATURE,
  INTERNAL_ERROR,
  PAID_UNAUTHORIZED,
  QUOTA_EXHAUSTED,
  RATE_LIMITED,
  SIGNED,
  TAG,
} from "../openapi/document.js";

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
        // Whose model answered. This route has exactly one answer to that
        // question — the operator's — and it is the one the client cannot
        // derive: `model` and `provider` name whatever the chain served, not
        // whose key paid for it. See metering/tier.ts.
        tier: OPERATOR_TIER,
      };
    },
    {
      body: llmBody,
      detail: {
        tags: [TAG.llm],
        summary: "One completion on the operator's provider key",
        description:
          "A thin, universal proxy: system prompt, user prompt, optional provider and " +
          "model, optional tool definitions. This is the desktop client's main " +
          "free-tier path — a user with no BYOK key sends every LLM call here rather " +
          "than to `/v1/chat`.\n\n" +
          "**It spends real money, and there is no *user* authentication on it.** No " +
          "JWT is read. What identifies the caller is `X-Astral-Install`, a credential " +
          "this gateway issued at `/v1/install/enroll`: it says which install to " +
          "charge and lets the operator revoke that one install, which is what abuse " +
          "response needs. It does **not** say the caller is Astral — enrolment is one " +
          "open POST, limited per address and per day, and a determined attacker with " +
          "proxies can enrol. The honest price of draining a $40 month is on the order " +
          "of 60 IP-days.\n\n" +
          "Whether it is demanded is an operator setting: under " +
          "`GATEWAY_INSTALL_MODE=required` a call without a credential is 401; under " +
          "the default `optional` it is still served, which is the state that keeps a " +
          "client predating enrolment working.\n\n" +
          "`X-Gateway-Sig` is a timestamp HMAC whose secret ships inside every " +
          "distributed Tauri binary — friction, not a credential — *and* it is " +
          "skipped entirely when the operator set no `GATEWAY_API_KEY`, which is the " +
          "state of the deployed gateway.\n\n" +
          "What stands between this route and the bill, in the order it is checked:\n\n" +
          "1. the install credential, per `GATEWAY_INSTALL_MODE` — identity, not a " +
          "   limit, but it is what makes the limits below attributable and the " +
          "   abuser revocable.\n" +
          "2. `GATEWAY_LLM_RATE_LIMIT` requests per IP per minute (default 20), " +
          "   keyed on the **last** `X-Forwarded-For` entry so the first cannot be " +
          "   spoofed.\n" +
          "3. `GATEWAY_DEVICE_DAILY_LIMIT` per install per UTC day (default 20) and " +
          "   `GATEWAY_IP_DAILY_LIMIT` per address per UTC day (default 60), charged " +
          "   together so extra installs behind one address buy no extra allowance.\n" +
          "4. `GATEWAY_MONTHLY_BUDGET_USD` (default 40) — still the only control that " +
          "   bounds dollars rather than rate. Charged pessimistically at admission " +
          "   and reconciled when the request settles.\n\n" +
          "`max_tokens` accepts up to 4096, but free-tier callers are clamped down to " +
          "`GATEWAY_FREE_MAX_TOKENS` (default 800). Clamping only lowers the cap; the " +
          "prompt is never rewritten and the response shape never changes.",
        ...SIGNED,
        responses: {
          200: {
            description:
              "`{ content, model, provider, usage, raw_blocks, tier }`. `tier` is always " +
              "`\"astral_free\"` here: the answer came from the operator's chain, not from " +
              "any model the caller picked, and the client prints that next to the model " +
              "name.",
          },
          401: PAID_UNAUTHORIZED,
          402: QUOTA_EXHAUSTED,
          429: RATE_LIMITED,
          500: INTERNAL_ERROR,
        },
      },
    }
  )

  // ─── Provider info (rate-limited; HMAC optional) ──────────────────────
  .get(
    "/llm/providers",
    async ({ headers, request }) => {
      const h = headers as Record<string, string | undefined>;
      enforceLlmRateLimit(clientIp(h, new URL(request.url).hostname));
      await validateSignature(h);
      return getProviders();
    },
    {
      detail: {
        tags: [TAG.llm],
        summary: "Which providers this gateway can reach",
        description:
          "Introspection only — no provider is contacted and nothing is spent, so the " +
          "route is exempt from quota. It still consumes the `/v1/llm` per-IP minute " +
          "budget, since it shares that limiter with the completion route.\n\n" +
          "Signed in the same conditional, friction-only sense as `POST /v1/llm`: " +
          "anonymous whenever `GATEWAY_API_KEY` is unset.",
        ...SIGNED,
        responses: {
          200: { description: "The provider chain as the runtime sees it." },
          401: BAD_SIGNATURE,
          429: RATE_LIMITED,
          500: INTERNAL_ERROR,
        },
      },
    }
  )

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
    {
      query: t.Object({ provider: t.String({ minLength: 1, maxLength: 32 }) }),
      detail: {
        tags: [TAG.llm],
        summary: "Public model catalogue for the BYOK picker",
        description:
          "The settings panel used to fetch openrouter.ai straight from the webview, " +
          "which told OpenRouter that this user opened this menu, from their own IP, " +
          "and depended on someone else's CORS policy staying permissive. The gateway " +
          "asks once per half hour and every client shares the answer.\n\n" +
          "`provider` selects from a closed map of public catalogues and never becomes " +
          "part of a URL. An unknown value returns an **empty list, not an error** — a " +
          "provider with no public catalogue is the normal case, and the client falls " +
          "back to its curated list.",
        ...SIGNED,
        responses: {
          200: { description: "The provider's public models, or an empty list." },
          401: BAD_SIGNATURE,
          422: { description: "`provider` missing or outside 1–32 characters." },
          429: RATE_LIMITED,
          500: INTERNAL_ERROR,
        },
      },
    }
  );
