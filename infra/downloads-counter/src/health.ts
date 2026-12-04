/**
 * /admin/api/health: server-side checks of a FIXED list of URLs (nothing here
 * comes from the request). Each: 5 s timeout, no redirects followed, ok = 2xx.
 *
 * The landing (https://astrallab.dev/) is a different host from the panel and has
 * no Worker route, so it cannot re-enter this Worker. The releases manifest is on
 * a routed host, so it is read with a small Range request: that is a 206 the
 * counter never counts (only the first chunk of a >= 1 MiB range is), instead of
 * adding a "manifest" hit on every refresh of the panel.
 */
import type { Env } from "./env";
import { gatewayOrigin } from "./gw";

const TIMEOUT_MS = 5000;
const MANIFEST_MAX_BYTES = 64 * 1024;

export interface HealthCheck {
  name: string;
  url: string;
  ok: boolean;
  status: number;
  ms: number;
  detail?: string;
}

interface Target {
  name: string;
  url: string;
  /** Read the body and report `version` from a latest.json. */
  manifest?: boolean;
}

function targets(env: Env): Target[] {
  const list: Target[] = [];
  const gw = gatewayOrigin(env);
  list.push({ name: "Gateway", url: gw ? `${gw}/health` : "" });
  const sentinel = (env.SENTINEL_HEALTH_URL ?? "").trim();
  if (sentinel) list.push({ name: "Sentinel", url: sentinel });
  list.push(
    { name: "Landing", url: "https://astrallab.dev/" },
    { name: "Releases manifest", url: "https://downloads.astrallab.dev/astral-releases/latest.json", manifest: true },
    { name: "astral-test manifest", url: "https://downloads.astrallab.dev/astral-test/latest.json", manifest: true },
  );
  return list;
}

async function check(t: Target): Promise<HealthCheck> {
  const started = Date.now();
  const done = (status: number, ok: boolean, detail?: string): HealthCheck => ({
    name: t.name,
    url: t.url,
    ok,
    status,
    ms: Date.now() - started,
    ...(detail ? { detail } : {}),
  });
  if (!t.url) return done(0, false, "invalid URL");
  let u: URL;
  try {
    u = new URL(t.url);
  } catch {
    return done(0, false, "invalid URL");
  }
  if (u.protocol !== "https:") return done(0, false, "not https");
  try {
    const res = await fetch(t.url, {
      method: "GET",
      redirect: "manual",
      headers: t.manifest ? { accept: "application/json", range: `bytes=0-${MANIFEST_MAX_BYTES - 1}` } : { accept: "*/*" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const ok = res.status >= 200 && res.status < 300;
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => undefined);
      return done(res.status, false, "redirect");
    }
    if (ok && t.manifest) {
      try {
        const m = JSON.parse(await res.text()) as { version?: unknown };
        const v = typeof m.version === "string" ? m.version.slice(0, 40) : null;
        return v ? done(res.status, true, `version ${v}`) : done(res.status, false, "no version in manifest");
      } catch {
        return done(res.status, false, "manifest is not JSON");
      }
    }
    void res.body?.cancel().catch(() => undefined);
    return done(res.status, ok, ok ? undefined : `HTTP ${res.status}`);
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return done(0, false, timeout ? "timeout" : "network error");
  }
}

export async function healthResponse(env: Env): Promise<Response> {
  const checks = await Promise.all(targets(env).map(check));
  return new Response(JSON.stringify({ ts: new Date().toISOString(), checks }), {
    status: 200,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}
