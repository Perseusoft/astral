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

const GATEWAY_API_KEY = process.env.GATEWAY_API_KEY ?? "";
if (GATEWAY_API_KEY && GATEWAY_API_KEY.length < 32) {
  throw new Error("GATEWAY_API_KEY, when set, must be at least 32 characters");
}
const HMAC_ENABLED = GATEWAY_API_KEY.length >= 32;
const MAX_AGE_MS = 30_000; // Signatures valid for 30 seconds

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

/** Constant-time hex string comparison to prevent timing attacks. */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Compute HMAC-SHA256 hex digest. */
async function hmacSign(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Validate the X-Gateway-Sig header. Format: <unix_ms>.<hmac_hex>. No-op if HMAC disabled. */
async function validateSignature(headers: Record<string, string | undefined>): Promise<void> {
  if (!HMAC_ENABLED) return;

  const sig = headers["x-gateway-sig"];
  if (!sig) {
    throw Object.assign(new Error("Unauthorized — missing X-Gateway-Sig"), { status: 401 });
  }

  const dotIdx = sig.indexOf(".");
  if (dotIdx < 0) {
    throw Object.assign(new Error("Unauthorized — invalid signature format"), { status: 401 });
  }

  const timestamp = sig.slice(0, dotIdx);
  const clientHmac = sig.slice(dotIdx + 1);

  // Check timestamp freshness (reject if >30s old)
  const ts = parseInt(timestamp, 10);
  if (isNaN(ts) || Math.abs(Date.now() - ts) > MAX_AGE_MS) {
    throw Object.assign(new Error("Unauthorized — signature expired"), { status: 401 });
  }

  // Verify HMAC (timing-safe)
  const expectedHmac = await hmacSign(GATEWAY_API_KEY, timestamp);
  if (!timingSafeEqualHex(clientHmac, expectedHmac)) {
    throw Object.assign(new Error("Unauthorized — invalid signature"), { status: 401 });
  }
}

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

  // ─── LLM completion (rate-limited; HMAC optional) ─────────────────────
  .post(
    "/llm",
    async ({ body, headers, request }) => {
      const h = headers as Record<string, string | undefined>;
      enforceLlmRateLimit(clientIp(h, new URL(request.url).hostname));
      await validateSignature(h);

      const result = await llmComplete({
        system: body.system,
        user: body.user,
        max_tokens: body.max_tokens,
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
  });
