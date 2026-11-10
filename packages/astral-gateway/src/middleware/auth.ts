import { Elysia } from "elysia";
import { jwtVerify } from "jose";
import { config } from "../config.js";

export interface GatewayAuth {
  authenticated: boolean;
  userId?: string;
  scopes?: string[];
  /**
   * Server-side verdict that this account is paid/trusted. A valid Sentinel JWT
   * alone is NOT enough (registration is free and unauthenticated): the user id
   * must be listed in GATEWAY_TRUSTED_USER_IDS. Only trusted accounts leave the
   * free tier (quota, per-address ceiling, token clamp, per-user rate limit).
   */
  trusted?: boolean;
}

/**
 * Validate `iss` / `aud`. When present they must match; when absent the token
 * is accepted unless JWT_REQUIRE_ISS_AUD=true (tokens issued before the claims
 * existed live at most one hour).
 */
export function checkIssAud(
  payload: { iss?: string; aud?: string | string[] },
  requireClaims: boolean,
  issuer: string = config.jwt.issuer,
  audience: string = config.jwt.audience
): boolean {
  if (payload.iss === undefined) {
    if (requireClaims) return false;
  } else if (payload.iss !== issuer) {
    return false;
  }
  if (payload.aud === undefined) {
    if (requireClaims) return false;
  } else {
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) return false;
  }
  return true;
}

const JWT_SECRET = new TextEncoder().encode(config.jwtSecret);

/**
 * Optional auth middleware: extracts JWT if present, but does not reject
 * unauthenticated requests (an anonymous caller is served on the free tier).
 */
export const authMiddleware = new Elysia({ name: "gateway-auth" }).derive(
  { as: "scoped" },
  async ({ headers }): Promise<{ auth: GatewayAuth }> => {
    const authorization = headers["authorization"];

    if (!authorization || !authorization.startsWith("Bearer ")) {
      return { auth: { authenticated: false } };
    }

    try {
      const token = authorization.slice(7);
      const { payload } = await jwtVerify(token, JWT_SECRET, {
        algorithms: ["HS256"],
      });

      if (!checkIssAud(payload, config.jwt.requireIssAud)) {
        return { auth: { authenticated: false } };
      }

      const userId = payload.user_id as string;
      return {
        auth: {
          authenticated: true,
          userId,
          scopes: payload.scopes as string[],
          trusted: typeof userId === "string" && config.trustedUserIds.has(userId),
        },
      };
    } catch {
      return { auth: { authenticated: false } };
    }
  }
);
