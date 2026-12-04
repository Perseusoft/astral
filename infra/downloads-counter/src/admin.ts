/**
 * admin.astrallab.dev (#124, #176): the Vue admin panel and its API, behind
 * Cloudflare Access, on a host of its own so nothing running on the landing can
 * drive it with the Access cookie. The panel lives under /admin/ on that host.
 * Everything (static files included, `run_worker_first`) verifies the Access JWT
 * here first. Unconfigured (no team domain, AUD or ADMIN_EMAILS): 404 on every
 * path. After auth: `/` redirects to /admin/, any other non-admin path is 404.
 *
 *   /admin/api/stats      downloads counters (D1)
 *   /admin/api/health     fixed service checks
 *   /admin/api/gw/<rest>  allowlisted gateway proxy
 *   anything else         the SPA (static assets, index.html fallback)
 */
import { accessConfig, verifyAccessJwt } from "./access";
import { serveAsset } from "./assets";
import type { Env } from "./env";
import { handleGateway } from "./gw";
import { healthResponse } from "./health";
import { json, statsResponse } from "./stats";

export const ADMIN_API_PATH = "/admin/api/stats";
const GW_PREFIX = "/admin/api/gw/";

export function isAdminPath(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // keep raw
  }
  p = p.toLowerCase();
  return p === "/admin" || p.startsWith("/admin/");
}

const FORBIDDEN_HEADERS = {
  "cache-control": "no-store",
  "content-type": "text/plain; charset=utf-8",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};

export async function handleAdmin(request: Request, env: Env): Promise<Response> {
  const config = accessConfig(env);
  if (!config) return new Response("Not found", { status: 404, headers: FORBIDDEN_HEADERS });

  const verified = await verifyAccessJwt(request.headers.get("cf-access-jwt-assertion"), config);
  if (!verified.ok) return new Response("Forbidden", { status: 403, headers: FORBIDDEN_HEADERS });

  const raw = new URL(request.url).pathname;

  if (!isAdminPath(raw)) {
    if (raw === "/") return new Response(null, { status: 302, headers: { ...FORBIDDEN_HEADERS, location: "/admin/" } });
    return new Response("Not found", { status: 404, headers: FORBIDDEN_HEADERS });
  }

  // The API: every spelling of /admin/api, never the SPA fallback.
  if (raw.toLowerCase().startsWith("/admin/api")) {
    if (raw.startsWith(GW_PREFIX)) {
      return handleGateway(request, env, raw.slice(GW_PREFIX.length), verified.email);
    }
    if (request.method !== "GET") return json(405, { error: "method not allowed" });
    const path = raw.replace(/\/+$/, "");
    if (path === ADMIN_API_PATH) return statsResponse(request, env.DB);
    if (path === "/admin/api/health") return healthResponse(env);
    return json(404, { error: "not found" });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: FORBIDDEN_HEADERS });
  }
  return serveAsset(request, env);
}
