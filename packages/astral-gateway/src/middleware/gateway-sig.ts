/**
 * Shared X-Gateway-Sig HMAC validation — the same challenge-response used by
 * /v1/llm, extracted so cost-bearing routes (/v1/agent/action, /v1/tts) can
 * enforce it too instead of being callable by anyone who finds the URL.
 *
 * Security model (defense-in-depth, NOT real auth): the shared secret ships
 * inside every distributed Tauri binary, so treat this as anti-bot friction.
 * No-op when GATEWAY_API_KEY is unset (e.g. local dev without a key).
 *
 * Header: X-Gateway-Sig: <unix_ms>.<hmac_sha256_hex_of_timestamp>
 */

const GATEWAY_API_KEY = process.env.GATEWAY_API_KEY ?? "";
if (GATEWAY_API_KEY && GATEWAY_API_KEY.length < 32) {
  throw new Error("GATEWAY_API_KEY, when set, must be at least 32 characters");
}
export const HMAC_ENABLED = GATEWAY_API_KEY.length >= 32;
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

/** Validate the X-Gateway-Sig header. Format: <unix_ms>.<hmac_hex>. No-op if HMAC disabled. */
export async function validateSignature(headers: Record<string, string | undefined>): Promise<void> {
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
