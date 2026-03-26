import { Elysia } from "elysia";
import { jwtVerify } from "jose";
import type { JwtPayload } from "../types.js";

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET ?? "dev-secret-change-in-production-minimum-32-chars!!"
);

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
