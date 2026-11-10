import type { JWTPayload } from "jose";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export const DEFAULT_ISSUER = "astral-sentinel";
export const DEFAULT_AUDIENCE = "astral";

export function hashJwt(jwt: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(jwt)));
}

/**
 * Validate `iss` / `aud`. When present they must match; when absent the token
 * is accepted unless `require` is set (legacy tokens issued before the claims
 * existed live at most one hour).
 */
export function checkIssAud(
  payload: JWTPayload,
  require: boolean,
  issuer: string = process.env.JWT_ISSUER ?? DEFAULT_ISSUER,
  audience: string = process.env.JWT_AUDIENCE ?? DEFAULT_AUDIENCE
): boolean {
  if (payload.iss === undefined) {
    if (require) return false;
  } else if (payload.iss !== issuer) {
    return false;
  }

  if (payload.aud === undefined) {
    if (require) return false;
  } else {
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) return false;
  }
  return true;
}
