/**
 * /admin/api/gw/<rest>: a strict allowlisted proxy to the gateway's operator
 * routes. The browser never holds the operator token; this Worker adds it.
 * Nothing the browser sent (cookies, the Access JWT, any header) is forwarded.
 */
import type { Env } from "./env";
import { ADMIN_ORIGIN } from "./hosts";

export const DEFAULT_GATEWAY_URL = "https://astral-gateway.perseusoft.tech";
const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 4 * 1024;

const JSON_HEADERS = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
  "content-type": "application/json",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};
const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

// The gateway mints install ids with crypto.randomUUID() (routes/install.ts), so that is the only valid shape.
const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Param name -> validator for the values forwarded to the gateway. */
const PARAMS = {
  since: (v: string) => /^\d{4}-\d{2}-\d{2}(T[0-9:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(v),
  kind: (v: string) => /^[a-z0-9_-]{1,32}$/.test(v),
  limit: (v: string) => /^\d{1,3}$/.test(v),
  status: (v: string) => v === "active" || v === "revoked" || v === "all",
  cursor: (v: string) => /^[A-Za-z0-9_=.-]{1,200}$/.test(v),
} as const;
type ParamName = keyof typeof PARAMS;

interface Route {
  method: "GET" | "POST";
  match: RegExp;
  params: ParamName[];
  /** Name for the audit log of a POST. */
  action?: string;
}

const ROUTES: Route[] = [
  { method: "GET", match: /^admin\/reports\/groups$/, params: ["since", "kind", "limit"] },
  { method: "GET", match: /^admin\/reports\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, params: [] },
  { method: "GET", match: /^admin\/installs\/summary$/, params: [] },
  { method: "GET", match: /^admin\/installs$/, params: ["status", "limit", "cursor"] },
  { method: "POST", match: /^install\/revoke$/, params: [], action: "revoke" },
  { method: "POST", match: /^install\/restore$/, params: [], action: "restore" },
];

/** The gateway origin from the var: https only, no credentials. Null when invalid. */
export function gatewayOrigin(env: Pick<Env, "GATEWAY_URL">): string | null {
  const raw = (env.GATEWAY_URL ?? "").trim() || DEFAULT_GATEWAY_URL;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function postBody(request: Request): Promise<{ install_id: string; reason?: string } | Response> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return reply(413, { error: "body too large" });
  const bytes = await readCapped(new Response(request.body), MAX_BODY_BYTES);
  if (bytes === null) return reply(413, { error: "body too large" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return reply(400, { error: "invalid JSON" });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return reply(400, { error: "invalid body" });
  const { install_id, reason } = parsed as Record<string, unknown>;
  if (typeof install_id !== "string" || !INSTALL_ID.test(install_id)) return reply(400, { error: "invalid install_id" });
  if (reason === undefined || reason === null) return { install_id };
  // eslint-disable-next-line no-control-regex -- control characters would forge log lines at the gateway
  if (typeof reason !== "string" || reason.length > 200 || /[\u0000-\u001f\u007f]/.test(reason)) {
    return reply(400, { error: "invalid reason" });
  }
  return reason === "" ? { install_id } : { install_id, reason };
}

export async function handleGateway(request: Request, env: Env, rest: string, email: string | null): Promise<Response> {
  const candidates = ROUTES.filter((r) => r.match.test(rest));
  if (candidates.length === 0) return reply(404, { error: "not found" });
  const route = candidates.find((r) => r.method === request.method);
  if (!route) return reply(405, { error: "method not allowed" });

  const token = (env.GATEWAY_ADMIN_TOKEN ?? "").trim();
  if (token.length < 32) return reply(503, { error: "gateway_admin_token_missing", message: "gateway admin token not configured" });
  const origin = gatewayOrigin(env);
  if (!origin) return reply(503, { error: "gateway_url_invalid", message: "gateway URL is not a valid https URL" });

  const target = new URL(`/v1/${rest}`, origin);
  const headers: Record<string, string> = { accept: "application/json", "x-astral-admin-token": token };
  let body: string | undefined;

  if (route.method === "GET") {
    const incoming = new URL(request.url).searchParams;
    for (const name of route.params) {
      const v = incoming.get(name);
      if (v === null || v === "") continue;
      if (!PARAMS[name](v)) return reply(400, { error: `invalid ${name}` });
      target.searchParams.set(name, v);
    }
  } else {
    // CSRF: a cross-site form cannot set this header, and Origin must be ours.
    if (request.headers.get("x-astral-admin") !== "1" || request.headers.get("origin") !== ADMIN_ORIGIN) {
      logRefusal(route, email, 403, "csrf_check_failed");
      return reply(403, { error: "forbidden" });
    }
    const parsed = await postBody(request);
    if (parsed instanceof Response) {
      logRefusal(route, email, parsed.status, parsed.status === 413 ? "body_too_large" : "invalid_body");
      return parsed;
    }
    body = JSON.stringify(route.action === "restore" ? { install_id: parsed.install_id } : parsed);
    headers["content-type"] = "application/json";
  }

  let res: Response;
  let bytes: Uint8Array | null;
  try {
    res = await fetch(target.toString(), {
      method: route.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => undefined);
      return audit(route, email, body, 502, reply(502, { error: "bad_gateway", message: "the gateway answered with a redirect" }));
    }
    bytes = await readCapped(res, MAX_RESPONSE_BYTES);
  } catch {
    return audit(route, email, body, 502, reply(502, { error: "bad_gateway", message: "could not reach the gateway" }));
  }
  if (bytes === null) return audit(route, email, body, 502, reply(502, { error: "bad_gateway", message: "gateway response too large" }));

  // 401/403 from the gateway means the token is wrong: not an Access-session problem for the SPA.
  if (res.status === 401 || res.status === 403) {
    return audit(route, email, body, 502, reply(502, { error: "gateway_rejected_token", message: "the gateway rejected the admin token" }));
  }
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  const text = new TextDecoder().decode(bytes);
  try {
    JSON.parse(text);
  } catch {
    return audit(route, email, body, 502, reply(502, { error: "bad_gateway", message: "the gateway did not answer with JSON" }));
  }
  if (!type.startsWith("application/json")) {
    return audit(route, email, body, 502, reply(502, { error: "bad_gateway", message: "the gateway did not answer with JSON" }));
  }
  return audit(route, email, body, res.status, new Response(text, { status: res.status, headers: JSON_HEADERS }));
}

/** Audit line for a POST refused before it reached the gateway: who, what, why. Never a token or the body. */
function logRefusal(route: Route, email: string | null, status: number, reason: string): void {
  console.log(JSON.stringify({ audit: "admin-gw", user: email ?? "unknown", action: route.action, status, refused: reason }));
}

/** Audit trail for state changes: who, what, which install, outcome. Never a token. */
function audit(route: Route, email: string | null, body: string | undefined, status: number, res: Response): Response {
  if (route.method === "POST") {
    let installId: string | undefined;
    try {
      installId = (JSON.parse(body ?? "{}") as { install_id?: string }).install_id;
    } catch {
      // not reachable: the body was built here
    }
    console.log(JSON.stringify({ audit: "admin-gw", user: email ?? "unknown", action: route.action, install_id: installId, status }));
  }
  return res;
}
