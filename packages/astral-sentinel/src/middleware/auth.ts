import { Elysia } from "elysia";
import { jwtVerify } from "jose";
import type { JwtPayload } from "../types.js";
import { JWT_SECRET, JWT_REQUIRE_ISS_AUD } from "../config.js";
import { checkIssAud, hashJwt } from "./claims.js";
import { db, schema } from "../db/index.js";
import { and, eq, gt } from "drizzle-orm";

/**
 * Elysia plugin that extracts and verifies JWT from Authorization header.
 * Attaches decoded payload to the derive context as `auth`.
 */
export const authMiddleware = new Elysia({ name: "auth-middleware" }).derive(
  { as: "scoped" },
  async ({ headers, set }): Promise<{ auth: JwtPayload }> => {
    const authorization = headers["authorization"];

    if (!authorization || !authorization.startsWith("Bearer ")) {
      set.status = 401;
      throw new Error("Missing or invalid Authorization header");
    }

    const token = authorization.slice(7);

    try {
      const { payload } = await jwtVerify(token, JWT_SECRET, {
        algorithms: ["HS256"],
      });

      if (!checkIssAud(payload, JWT_REQUIRE_ISS_AUD)) {
        set.status = 401;
        throw new Error("Invalid or expired token");
      }

      // Logout must be effective: the token is only valid while its session
      // row exists (DELETE /v1/auth/session removes it).
      const [session] = await db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(and(eq(schema.sessions.jwtHash, hashJwt(token)), gt(schema.sessions.expiresAt, new Date())))
        .limit(1);
      if (!session) {
        set.status = 401;
        throw new Error("Invalid or expired token");
      }

      const auth: JwtPayload = {
        user_id: payload.user_id as string,
        scopes: payload.scopes as string[],
        device_id: payload.device_id as string,
        iat: payload.iat as number,
        exp: payload.exp as number,
      };

      return { auth };
    } catch {
      set.status = 401;
      throw new Error("Invalid or expired token");
    }
  }
);

/**
 * Check if the authenticated user has the required scope.
 * Throws 403 if the scope is missing.
 */
export function requireScope(auth: JwtPayload, scope: string): void {
  if (!auth.scopes.includes(scope)) {
    throw Object.assign(new Error(`Missing required scope: ${scope}`), {
      status: 403,
    });
  }
}
