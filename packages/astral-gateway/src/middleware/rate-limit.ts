import { Elysia } from "elysia";
import { config } from "../config.js";
import type { GatewayAuth } from "./auth.js";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000;
const store = new Map<string, RateLimitEntry>();

// Periodic cleanup
const timer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (now >= entry.resetAt) store.delete(key);
  }
}, 60_000);
if (typeof timer === "object" && "unref" in timer) timer.unref();

/**
 * Chat-specific rate limiter.
 * Authenticated users: 30 req/min, anonymous: 5 req/min.
 */
export const chatRateLimit = new Elysia({ name: "chat-rate-limit" }).onBeforeHandle(
  { as: "global" },
  ({ set, request, auth }: { set: any; request: Request; auth?: GatewayAuth }) => {
    const url = new URL(request.url);
    // Use the LAST entry of x-forwarded-for (the closest proxy) to prevent
    // IP spoofing via a client-controlled first entry.
    const forwarded = request.headers.get("x-forwarded-for");
    const ip =
      (forwarded ? forwarded.split(",").pop()?.trim() : undefined) ??
      request.headers.get("x-real-ip") ??
      url.hostname;

    const key = auth?.authenticated ? `user:${auth.userId}` : `ip:${ip}`;
    const limit = auth?.authenticated ? config.rateLimit.authenticated : config.rateLimit.anonymous;

    const now = Date.now();
    let entry = store.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + WINDOW_MS };
      store.set(key, entry);
    }

    entry.count++;

    set.headers["X-RateLimit-Limit"] = String(limit);
    set.headers["X-RateLimit-Remaining"] = String(Math.max(0, limit - entry.count));
    set.headers["X-RateLimit-Reset"] = String(Math.ceil(entry.resetAt / 1000));

    if (entry.count > limit) {
      set.status = 429;
      return {
        error: "Too Many Requests",
        message: "Rate limit exceeded. Try again later.",
        retry_after: Math.ceil((entry.resetAt - now) / 1000),
      };
    }
  }
);
