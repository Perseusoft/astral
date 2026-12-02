/**
 * Download counter for downloads.astrallab.dev/astral-releases/* (#124), and for
 * downloads.perseusoft.tech/astral-releases/*, the old host (#154).
 *
 * The request goes to the origin untouched and the origin's response comes back
 * untouched (status, headers, body stream, Range/206, HEAD, ETag/304, CORS).
 * Counting happens in `ctx.waitUntil`, after the response is on its way, and
 * can never fail or delay it. Only daily counters are stored: no IP, no user
 * agent, no identifier.
 *
 * The one thing the Worker answers itself is `/astral-releases/_stats`.
 */
import { handleAdmin, isAdminPath } from "./admin";
import { classify } from "./classify";
import { record } from "./count";
import type { Ctx, Env } from "./env";
import { handleStats, isStatsPath } from "./stats";

const ADMIN_HOST = "astrallab.dev";
// Both are custom domains of the same R2 bucket, same paths. The legacy one is
// the updater endpoint baked into apps up to 0.2.11, so it keeps being counted
// (and answering /_stats) until the owner retires it.
const DOWNLOADS_HOSTS: ReadonlySet<string> = new Set(["downloads.astrallab.dev", "downloads.perseusoft.tech"]);

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    // If this script throws for any reason, Cloudflare sends the request on to
    // the origin (R2) as if there were no Worker. That also covers a throwing
    // `fetch(request)` below, so there is no extra catch around it: the response
    // is the origin's, untouched.
    ctx.passThroughOnException();

    const { pathname, hostname } = new URL(request.url);
    // astrallab.dev/admin/*: answered here, never proxied. Host-bound, so a
    // /admin path on the downloads host is just an (absent) R2 object.
    if (hostname === ADMIN_HOST && isAdminPath(pathname)) {
      try {
        return await handleAdmin(request, env);
      } catch {
        return new Response("Error", { status: 500, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" } });
      }
    }

    if (DOWNLOADS_HOSTS.has(hostname) && isStatsPath(pathname)) {
      try {
        return await handleStats(request, env.DB, env.STATS_TOKEN);
      } catch {
        return new Response("{}", { status: 500, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" } });
      }
    }

    const response = await fetch(request);

    try {
      const event = classify(request, response);
      if (event) {
        ctx.waitUntil(record(env.DB, event).catch(() => undefined));
      }
    } catch {
      // Fail open: counting is never allowed to affect the download.
    }
    return response;
  },
};
