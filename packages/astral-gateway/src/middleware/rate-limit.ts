import { Elysia } from "elysia";
import { config } from "../config.js";
import type { GatewayAuth } from "./auth.js";
import { clientIp, headerBag } from "../metering/identity.js";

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

export interface RateBucket {
  ok: boolean;
  limit: number;
  remaining: number;
  /** Unix ms at which the window resets. */
  resetAt: number;
}

/** Count one hit against `key`'s per-minute window. Shared by every keyed limiter. */
export function hitRateBucket(key: string, limit: number, now: number = Date.now()): RateBucket {
  let entry = store.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    store.set(key, entry);
  }
  entry.count++;
  return {
    ok: entry.count <= limit,
    limit,
    remaining: Math.max(0, limit - entry.count),
    resetAt: entry.resetAt,
  };
}

/**
 * Routes this limiter must never throttle, checked explicitly by path.
 *
 * `{ as: "global" }` below is required for the hook to run at all once the
 * plugin is `.use()`d into a route group — a hook with the default "local"
 * scope is silently dropped on plugin merge and never runs, which is how this
 * limiter was dead in production. But "global" also propagates OUTWARD to the
 * parent app, so the hook ends up in front of EVERY route mounted in
 * index.ts — including `/health`. That regression was live: ten consecutive
 * GETs to `/health` from one IP returned 200 x5 then 429 x5, throttling
 * uptime monitors.
 *
 * So, exactly as `middleware/quota.ts` does, cost-bearing requests are opted
 * in by rule and everything else is skipped. Do NOT "simplify" this list away:
 * deleting it re-throttles health checks the moment the scope stays "global",
 * and narrowing the scope back to "local" silently disables the limiter.
 *
 *   - /health                     — liveness/uptime polling; must always answer
 *   - /v1/quota                   — the remaining-allowance readout
 *   - the provider/voice listings — free introspection GETs, no provider call
 *
 * Everything that can reach an LLM (or Edge TTS) is a POST and is therefore
 * NOT in this set. Note the deliberate difference from quota.ts:
 * `/v1/agent/readability` and `/v1/mark/resolve` are exempt from *quota* (they
 * burn no tokens) but are still rate limited here, because both make the
 * gateway fetch a caller-named URL and that is worth bounding per-IP. Only the
 * POSTs: `GET /v1/mark/:key` is a pure lookup that an `<img>` loads on every
 * paint, and throttling it would blank logos on a busy page.
 */
const EXEMPT_PATHS: ReadonlySet<string> = new Set([
  "/health",
  "/v1/quota",
  "/v1/chat/providers",
  "/v1/llm/providers",
  "/v1/tts/voices",
]);

/**
 * Prefixes of the request-consuming surface. A non-POST request is only
 * limited if it lands under one of these; anything else (static routes, the
 * root, future non-metered GETs mounted next to us) is skipped.
 */
const LIMITED_PREFIXES = ["/v1/chat", "/v1/agent", "/v1/llm", "/v1/tts"] as const;

/**
 * Methods that are never limited. CORS preflight and liveness probes reach no
 * handler and therefore no provider; throttling them only breaks browser
 * clients and monitors.
 */
const UNLIMITED_METHODS: ReadonlySet<string> = new Set(["OPTIONS", "HEAD"]);

/** Exported for tests: does this request count against the per-minute budget? */
export function isRateLimitedRequest(request: Request): boolean {
  if (UNLIMITED_METHODS.has(request.method)) return false;

  const path = new URL(request.url).pathname;
  if (EXEMPT_PATHS.has(path)) return false;

  // Every cost-bearing endpoint is a POST.
  if (request.method === "POST") return true;

  // Non-POST: only the chat/agent/llm/tts surface is limited.
  return LIMITED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Chat-specific rate limiter.
 * Authenticated users: 30 req/min, anonymous: 5 req/min.
 */
export const chatRateLimit = new Elysia({ name: "chat-rate-limit" }).onBeforeHandle(
  { as: "global" },
  ({ set, request, auth }: { set: any; request: Request; auth?: GatewayAuth }) => {
    if (!isRateLimitedRequest(request)) return;

    // Last X-Forwarded-For hop, IPv6 bucketed by /64 (see metering/identity.ts).
    const ip = clientIp(headerBag(request), new URL(request.url).hostname);

    // Only a trusted account gets the per-user budget; a Sentinel JWT alone
    // (registration is free) rate-limits by address like anyone else.
    const key = auth?.trusted ? `user:${auth.userId}` : `ip:${ip}`;
    const limit = auth?.trusted ? config.rateLimit.authenticated : config.rateLimit.anonymous;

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
