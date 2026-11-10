import { Elysia } from "elysia";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000; // 1 minute
const MAX_REQUESTS = 100;

/**
 * Trusted client IP. Uses the LAST `X-Forwarded-For` hop (appended by the
 * closest proxy), never the first, which the client controls. IPv6 addresses
 * are bucketed by their /64 prefix so one host cannot rotate through its
 * address space.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const raw =
    (forwarded ? forwarded.split(",").pop()?.trim() : undefined) ||
    request.headers.get("x-real-ip") ||
    new URL(request.url).hostname;
  return normalizeIp(raw);
}

export function normalizeIp(ip: string): string {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip;
  const bare = ip.replace(/^\[|\]$/g, "").split("%")[0];
  const [head, tail = ""] = bare.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const missing = Math.max(0, 8 - headGroups.length - tailGroups.length);
  const groups = bare.includes("::")
    ? [...headGroups, ...Array(missing).fill("0"), ...tailGroups]
    : headGroups;
  if (groups.length < 4) return ip;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

const MAX_TRACKED_KEYS = 50_000;

/** Paths that must always answer (uptime probes). */
const EXEMPT_PATHS = new Set(["/health"]);

/**
 * In-memory rate limiter factory: `max` requests per minute per client IP.
 *
 * Registered with `{ as: "global" }`: a hook with the default "local" scope is
 * silently dropped when the plugin is merged into the parent app and never
 * runs (same trap as the gateway limiter).
 */
export function createRateLimit(max: number = MAX_REQUESTS, name = "rate-limit") {
  const local = new Map<string, RateLimitEntry>();
  return new Elysia({ name }).onBeforeHandle({ as: "global" }, ({ set, request }) => {
    if (request.method === "OPTIONS" || request.method === "HEAD") return;
    if (EXEMPT_PATHS.has(new URL(request.url).pathname)) return;

    const ip = clientIp(request);
    const now = Date.now();
    let entry = local.get(ip);

    if (!entry || now >= entry.resetAt) {
      if (local.size >= MAX_TRACKED_KEYS) {
        for (const [k, e] of local) if (now >= e.resetAt) local.delete(k);
        if (local.size >= MAX_TRACKED_KEYS) local.clear();
      }
      entry = { count: 0, resetAt: now + WINDOW_MS };
      local.set(ip, entry);
    }

    entry.count++;

    set.headers["X-RateLimit-Limit"] = String(max);
    set.headers["X-RateLimit-Remaining"] = String(Math.max(0, max - entry.count));
    set.headers["X-RateLimit-Reset"] = String(Math.ceil(entry.resetAt / 1000));

    if (entry.count > max) {
      set.status = 429;
      return {
        error: "Too Many Requests",
        message: "Rate limit exceeded. Try again later.",
        retry_after: Math.ceil((entry.resetAt - now) / 1000),
      };
    }
  });
}

export const rateLimitMiddleware = createRateLimit();
