import { Elysia } from "elysia";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000; // 1 minute
const MAX_REQUESTS = 100;
const CLEANUP_INTERVAL_MS = 60_000; // clean stale entries every minute

const store = new Map<string, RateLimitEntry>();

// Periodic cleanup of expired entries
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (now >= entry.resetAt) {
      store.delete(key);
    }
  }
}, CLEANUP_INTERVAL_MS);

// Prevent the timer from keeping the process alive
if (typeof cleanupTimer === "object" && "unref" in cleanupTimer) {
  cleanupTimer.unref();
}

/**
 * Simple in-memory rate limiter: 100 requests per minute per IP.
 */
export const rateLimitMiddleware = new Elysia({ name: "rate-limit" }).onBeforeHandle(
  ({ set, request }) => {
    const url = new URL(request.url);
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      url.hostname;

    const now = Date.now();
    let entry = store.get(ip);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + WINDOW_MS };
      store.set(ip, entry);
    }

    entry.count++;

    set.headers["X-RateLimit-Limit"] = String(MAX_REQUESTS);
    set.headers["X-RateLimit-Remaining"] = String(Math.max(0, MAX_REQUESTS - entry.count));
    set.headers["X-RateLimit-Reset"] = String(Math.ceil(entry.resetAt / 1000));

    if (entry.count > MAX_REQUESTS) {
      set.status = 429;
      return {
        error: "Too Many Requests",
        message: "Rate limit exceeded. Try again later.",
        retry_after: Math.ceil((entry.resetAt - now) / 1000),
      };
    }
  }
);
