import { Elysia } from "elysia";
import { jwtVerify } from "jose";
import { config } from "../config.js";

export interface GatewayAuth {
  authenticated: boolean;
  userId?: string;
  scopes?: string[];
}

const JWT_SECRET = new TextEncoder().encode(config.jwtSecret);

/**
 * Optional auth middleware: extracts JWT if present, but does not reject
 * unauthenticated requests (playground uses anonymous access).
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

      return {
        auth: {
          authenticated: true,
          userId: payload.user_id as string,
          scopes: payload.scopes as string[],
        },
      };
    } catch {
      return { auth: { authenticated: false } };
    }
  }
);
