/**
 * The install credential itself: an HS256 JWT the gateway issues to itself.
 *
 * ── Why a JWT, and why a key derived from JWT_SECRET ─────────────────────
 *
 * `jose` is already a dependency, `/v1/chat` already verifies HS256 tokens
 * against `JWT_SECRET`, and `astral-sentinel` is already a JWT issuer — so the
 * mechanism is the house one rather than a new invention. What is NOT reused is
 * the key itself. The install signing key is
 *
 *     HMAC-SHA256(key = JWT_SECRET, message = "astral-install-credential-v1")
 *
 * which gives domain separation in both directions, and both directions matter:
 *
 *   - A Sentinel-issued *user* JWT must not work as an install credential. It
 *     is handed to a web client, has user scopes, and says nothing about an
 *     enrolled install.
 *   - An install credential must not work as a user JWT. `middleware/auth.ts`
 *     treats any token that verifies as `authenticated: true`, which takes the
 *     request OFF the free-tier daily allowance. If install tokens were signed
 *     with the bare `JWT_SECRET`, enrolling would have been a way to opt out of
 *     the very quota this change exists to enforce.
 *
 * Deriving rather than adding a new env var also means an operator deploying
 * this needs no new configuration for the credential to work — one less step
 * that can be skipped on a Friday.
 *
 * ── What the token proves ────────────────────────────────────────────────
 *
 * Only that this gateway minted it for this install id, and when. Whether that
 * install is still welcome is a question for the registry (`revoked_at`), asked
 * on every paid request — see `install/credential.ts`. The token is the bearer
 * proof; the database is the authority. That split is what makes revocation
 * take effect immediately instead of at the next expiry.
 */

import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { createHmac } from "node:crypto";
import { config } from "../config.js";
import { installSettings } from "./settings.js";

/** Header the client presents the credential in. */
export const INSTALL_HEADER = "x-astral-install";

/** Header the operator presents the admin token in. */
export const ADMIN_TOKEN_HEADER = "x-astral-admin-token";

/** `iss` claim, checked on verify. */
const ISSUER = "astral-gateway";

/**
 * `typ` claim, checked on verify. Versioned so a future change of shape can be
 * rejected explicitly rather than half-understood.
 */
const TOKEN_TYPE = "astral-install+v1";

/** Label fed to the key derivation. Changing it invalidates every credential. */
const KEY_LABEL = "astral-install-credential-v1";

let cachedKey: Uint8Array | null = null;

/**
 * The derived signing key.
 *
 * Lazy, never at module scope: `config.ts` pulls in `llm/providers.ts`, which
 * pulls in `metering/meter.ts`, so touching `config` during module evaluation
 * can land in its temporal dead zone. The same reason `budgetMicros()` is a
 * function.
 */
export function installSigningKey(): Uint8Array {
  if (!cachedKey) {
    cachedKey = new Uint8Array(
      createHmac("sha256", config.jwtSecret).update(KEY_LABEL).digest()
    );
  }
  return cachedKey;
}

/** Only for tests that change `JWT_SECRET` between cases. */
export function resetInstallSigningKey(): void {
  cachedKey = null;
}

export interface IssuedInstallToken {
  token: string;
  /** Unix seconds. */
  issuedAt: number;
  /** Unix seconds. */
  expiresAt: number;
  /** Unix seconds after which the client should refresh. 80% of the lifetime. */
  renewAfter: number;
}

/** Mint a credential for `installId`. */
export async function issueInstallToken(
  installId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<IssuedInstallToken> {
  const { ttlSeconds, renewAfterSeconds } = installSettings();
  const expiresAt = nowSeconds + ttlSeconds;

  const token = await new SignJWT({ typ: TOKEN_TYPE })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setSubject(installId)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(expiresAt)
    .sign(installSigningKey());

  return {
    token,
    issuedAt: nowSeconds,
    expiresAt,
    renewAfter: nowSeconds + renewAfterSeconds,
  };
}

/**
 * Why a presented credential was not accepted.
 *
 * Reported to the client so it knows whether to re-enrol (`expired`, `unknown`,
 * anything malformed) or to stop trying (`revoked`). Not detailed enough to help
 * an attacker: every one of these is "that token is not usable", and which flavour
 * it is cannot be turned into a forgery.
 */
export type InstallRefusalReason =
  | "malformed"
  | "bad_signature"
  | "expired"
  | "wrong_type"
  | "unknown"
  | "revoked"
  /** The install enrolled a key and the call carries no X-Astral-Install-Sig. */
  | "proof_missing"
  /** The proof does not verify against the install's public key. */
  | "proof_mismatch";

export type InstallTokenCheck =
  | { ok: true; installId: string; issuedAt: number; expiresAt: number }
  | { ok: false; reason: InstallRefusalReason };

/** Lower-cased header bag → the raw token, tolerating a `Bearer ` prefix. */
export function readInstallHeader(
  headers: Record<string, string | undefined>
): string | undefined {
  const raw = headers[INSTALL_HEADER]?.trim();
  if (!raw) return undefined;
  if (/^bearer\s+/i.test(raw)) {
    const stripped = raw.replace(/^bearer\s+/i, "").trim();
    return stripped || undefined;
  }
  return raw;
}

/**
 * Verify signature, issuer, type and expiry. Says nothing about whether the
 * install is still welcome — that is the registry's answer, see
 * `install/credential.ts`.
 */
export async function verifyInstallToken(raw: string): Promise<InstallTokenCheck> {
  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(raw, installSigningKey(), {
      // Pinned, not read from the header: an `alg` the caller chooses is how
      // "none" and HMAC-vs-RSA confusion get in.
      algorithms: ["HS256"],
      issuer: ISSUER,
      requiredClaims: ["sub", "iat", "exp"],
    });
    payload = verified.payload;
  } catch (e) {
    return { ok: false, reason: mapJoseError(e) };
  }

  if (payload.typ !== TOKEN_TYPE) return { ok: false, reason: "wrong_type" };

  const installId = typeof payload.sub === "string" ? payload.sub : "";
  if (!installId) return { ok: false, reason: "malformed" };

  return {
    ok: true,
    installId,
    issuedAt: typeof payload.iat === "number" ? payload.iat : 0,
    expiresAt: typeof payload.exp === "number" ? payload.exp : 0,
  };
}

/**
 * Collapse jose's error vocabulary into the three cases a client can act on.
 *
 * `expired` is singled out because it is the one failure that happens to an
 * honest client with an honest credential — a laptop that was closed for longer
 * than the renewal window — and the right answer there is "enrol again", not
 * "something is wrong with you".
 */
function mapJoseError(e: unknown): InstallRefusalReason {
  const code = (e as { code?: unknown })?.code;
  if (code === "ERR_JWT_EXPIRED") return "expired";
  if (code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") return "bad_signature";
  return "malformed";
}
