/**
 * /v1/llm — Universal LLM proxy endpoint.
 *
 * Security: HMAC challenge-response. The client proves it knows the secret
 * by signing a timestamp with HMAC-SHA256. The signature changes every 30 seconds
 * so even if captured in DevTools, it expires immediately.
 *
 * Header: X-Gateway-Sig: <timestamp>.<hmac_hex>
 *
 * The client computes: HMAC-SHA256(GATEWAY_API_KEY, timestamp) and sends
 * timestamp.signature. The server verifies it and rejects if >30s old.
 */

import { Elysia, t } from "elysia";
import { llmComplete, getProviders } from "../llm/multi-provider.js";

const GATEWAY_API_KEY = process.env.GATEWAY_API_KEY ?? "";
if (!GATEWAY_API_KEY || GATEWAY_API_KEY.length < 32) {
  throw new Error("GATEWAY_API_KEY must be set and be at least 32 characters");
}
const MAX_AGE_MS = 30_000; // Signatures valid for 30 seconds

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

/** Validate the X-Gateway-Sig header. Format: <unix_ms>.<hmac_hex> */
async function validateSignature(headers: Record<string, string | undefined>): Promise<void> {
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

  // ─── LLM completion (protected by HMAC signature) ─────────────────────
  .post(
    "/llm",
    async ({ body, headers }) => {
      await validateSignature(headers as Record<string, string | undefined>);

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

  // ─── Provider info (gated behind HMAC — not strictly secret but no need to advertise) ──
  .get("/llm/providers", async ({ headers }) => {
    await validateSignature(headers as Record<string, string | undefined>);
    return getProviders();
  });
