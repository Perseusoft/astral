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

/**
 * Validated once at import, so a too-short key is a boot failure rather than a
 * surprise on the first signed request.
 */
if (process.env.GATEWAY_API_KEY && process.env.GATEWAY_API_KEY.length < 32) {
  throw new Error("GATEWAY_API_KEY, when set, must be at least 32 characters");
}

/**
 * The key, READ PER CALL rather than frozen at import.
 *
 * This used to be a module-level `const`, which made `HMAC_ENABLED` a snapshot
 * of whatever the environment happened to hold the first time any module pulled
 * this file in. In production that is harmless — the environment does not change
 * while the process runs — but it is a trap everywhere else, and it sprang:
 *
 *   - `bun test` auto-loads `packages/astral-gateway/.env`, which on a host that
 *     has ever deployed the gateway contains a real `GATEWAY_API_KEY`. Every
 *     test that posts to a signed route then got 401 "missing X-Gateway-Sig" and
 *     looked like a regression in whatever had just changed. That is exactly how
 *     20 of 21 `mark-resolve` tests went red with no code in that path touched.
 *   - Clearing the variable from a test did nothing, because the snapshot had
 *     already been taken by the first import in the process.
 *
 * Reading it here costs one environment lookup per signed request and makes the
 * test suite give the same answer on any host. `tests/setup.ts` clears it.
 */
function apiKey(): string {
  const key = process.env.GATEWAY_API_KEY ?? "";
  return key.length >= 32 ? key : "";
}

/** Is the HMAC challenge switched on right now? */
export function hmacEnabled(): boolean {
  return apiKey().length >= 32;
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

/** Validate the X-Gateway-Sig header. Format: <unix_ms>.<hmac_hex>. No-op if HMAC disabled. */
export async function validateSignature(headers: Record<string, string | undefined>): Promise<void> {
  const key = apiKey();
  if (!key) return;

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
  const expectedHmac = await hmacSign(key, timestamp);
  if (!timingSafeEqualHex(clientHmac, expectedHmac)) {
    throw Object.assign(new Error("Unauthorized — invalid signature"), { status: 401 });
  }
}
