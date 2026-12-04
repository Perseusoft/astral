/**
 * The admin panel's static files (the built packages/astral-admin/dist, Workers
 * static assets). `run_worker_first = true` in wrangler.toml means no asset is
 * ever served without going through handleAdmin, i.e. after the Access check.
 *
 * The SPA is built with base "/admin/", so /admin/assets/x.js maps to the asset
 * /assets/x.js and any non-file path falls back to /index.html (client router).
 */
import type { Env } from "./env";

// PrimeVue (styled mode) injects <style> elements at run time, so style-src needs
// 'unsafe-inline'. Scripts stay 'self' only: no inline script, no eval.
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const BASE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
};

export function notBuilt(): Response {
  return new Response("admin panel not built", {
    status: 503,
    headers: { ...BASE_HEADERS, "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
}

function finish(res: Response, html: boolean, path: string): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(BASE_HEADERS)) headers.set(k, v);
  if (html) {
    headers.set("content-security-policy", CSP);
    headers.set("cache-control", "no-store");
    headers.set("content-type", "text/html; charset=utf-8");
  } else if (path.startsWith("/assets/")) {
    // Content-hashed file names, but still behind Access: never in a shared cache.
    headers.set("cache-control", "private, max-age=31536000, immutable");
  } else {
    headers.set("cache-control", "no-store");
  }
  return new Response(res.body, { status: res.status, headers });
}

async function getAsset(env: Env, origin: string, path: string, method: string): Promise<Response> {
  // Plain concatenation: `new URL("//evil.com/x", origin)` would change the host.
  return env.ASSETS!.fetch(new Request(origin + path, { method }));
}

export async function serveAsset(request: Request, env: Env): Promise<Response> {
  if (!env.ASSETS) return notBuilt();
  const url = new URL(request.url);
  const raw = url.pathname;
  // Case-sensitive prefix; encoded separators and backslashes are never a real asset.
  if (!(raw === "/admin" || raw.startsWith("/admin/")) || /%2f|%5c|%00|\\/i.test(raw) || raw.includes("//")) {
    return new Response("Not found", { status: 404, headers: { ...BASE_HEADERS, "cache-control": "no-store" } });
  }
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  const path = raw.slice("/admin".length) || "/";
  const last = path.split("/").pop() ?? "";
  const isFile = last.includes(".");

  if (isFile) {
    const res = await getAsset(env, url.origin, path, method);
    if (res.status !== 404) return finish(res, /\.html?$/i.test(last), path);
    return new Response("Not found", { status: 404, headers: { ...BASE_HEADERS, "cache-control": "no-store" } });
  }
  // SPA route (or the folder itself): the shell.
  const index = await getAsset(env, url.origin, "/index.html", method);
  if (index.status === 404) return notBuilt();
  return finish(index, true, "/index.html");
}
