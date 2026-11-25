/**
 * Download counter for downloads.perseusoft.tech/astral-releases/* (#124).
 *
 * The request goes to the origin untouched and the origin's response comes back
 * untouched (status, headers, body stream, Range/206, HEAD, ETag/304, CORS).
 * Counting happens in `ctx.waitUntil`, after the response is on its way, and
 * can never fail or delay it. Only daily counters are stored: no IP, no user
 * agent, no identifier.
 *
 * The one thing the Worker answers itself is `/astral-releases/_stats`.
 */
import { classify } from "./classify";
import { record } from "./count";
import type { Ctx, Env } from "./env";
import { handleStats, isStatsPath } from "./stats";

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    if (isStatsPath(new URL(request.url).pathname)) {
      return handleStats(request, env.DB, env.STATS_TOKEN);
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
