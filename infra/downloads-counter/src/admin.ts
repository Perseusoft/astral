/**
 * /admin/* on astrallab.dev (#124): a dashboard and its JSON, behind Cloudflare Access.
 * The route is `astrallab.dev/admin/*`, so a bare `/admin` is served by the site, not by us.
 * Both paths verify the Access JWT here. Unconfigured (no team domain or AUD): 404.
 */
import { accessConfig, verifyAccessJwt, type AccessEnv } from "./access";
import { dashboardResponse } from "./dashboard";
import type { D1Like } from "./env";
import { json, statsResponse } from "./stats";

export const DASHBOARD_PATH = "/admin/downloads";
export const ADMIN_API_PATH = "/admin/api/stats";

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
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};

export async function handleAdmin(request: Request, env: AccessEnv & { DB: D1Like }): Promise<Response> {
  const config = accessConfig(env);
  if (!config) return new Response("Not found", { status: 404, headers: FORBIDDEN_HEADERS });

  const verified = await verifyAccessJwt(request.headers.get("cf-access-jwt-assertion"), config);
  if (!verified.ok) return new Response("Forbidden", { status: 403, headers: FORBIDDEN_HEADERS });

  if (request.method !== "GET") return json(405, { error: "method not allowed" });

  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if (path === DASHBOARD_PATH) return dashboardResponse();
  if (path === ADMIN_API_PATH) return statsResponse(request, env.DB);
  return new Response("Not found", { status: 404, headers: FORBIDDEN_HEADERS });
}
