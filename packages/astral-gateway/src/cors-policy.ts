import { cors } from "@elysiajs/cors";

/**
 * Which requests may be answered with an Access-Control-Allow-Origin header.
 *
 * Operator routes are called server-side (a Cloudflare Worker, curl, CI), never
 * from a browser page, so they get no CORS approval at all: a page on an allowed
 * origin cannot read them even if it somehow held a token. That covers
 * /v1/admin/*, the operator reads of /v1/reports (GET), and the install
 * revoke/restore routes. `POST /v1/reports` (the client submit) is not operator.
 */

export function isOperatorRoute(method: string, pathname: string): boolean {
  if (pathname === "/v1/admin" || pathname.startsWith("/v1/admin/")) return true;
  if (pathname === "/v1/install/revoke" || pathname === "/v1/install/restore") return true;
  if (pathname === "/v1/reports" || pathname.startsWith("/v1/reports/")) {
    return method === "GET" || method === "HEAD";
  }
  return false;
}

/** The method the browser will use: the preflight names it in a header. */
export function effectiveMethod(request: Request): string {
  const m = request.method.toUpperCase();
  return m === "OPTIONS" ? (request.headers.get("access-control-request-method") ?? "").toUpperCase() : m;
}

/** Origin predicate for @elysiajs/cors: an allow-listed origin, and not an operator route. */
export function corsOriginAllowed(request: Request, allowed: readonly string[]): boolean {
  const origin = request.headers.get("origin");
  if (!origin || !allowed.includes(origin)) return false;
  let pathname: string;
  try { pathname = new URL(request.url).pathname; } catch { return false; }
  if (request.method.toUpperCase() === "OPTIONS" && !request.headers.get("access-control-request-method")) {
    // A bare OPTIONS names no method: treat it as the strictest case.
    if (isOperatorRoute("GET", pathname)) return false;
  }
  return !isOperatorRoute(effectiveMethod(request), pathname);
}

export function gatewayCors(allowed: readonly string[]) {
  return cors({
    // A function, so operator routes can be refused: see cors-policy.ts.
    origin: (request: Request) => corsOriginAllowed(request, allowed),
    methods: ["GET", "POST", "OPTIONS"],
    // Must list every header our own clients send, or the browser blocks the
    // request at preflight before it ever leaves. Both of these are ours:
    //   x-gateway-sig       — the app signature (astral-gw/2), sent by every
    //                         Astral build (see middleware/gateway-sig.ts)
    //   x-astral-install-sig — the install's proof of possession (Ed25519)
    //   x-astral-device-id  — free-tier quota identity (see metering/identity.ts)
    // Omitting x-gateway-sig broke every browser-side call from a build that
    // had the key: "Request header field x-gateway-sig is not allowed by
    // Access-Control-Allow-Headers".
    //   x-astral-install   — the install credential every paid path checks
    //                        (see install/credential.ts). Without it here, a
    //                        browser-side caller would fail preflight and the
    //                        gateway would never see the credential at all.
    // x-astral-admin-token is deliberately NOT listed: operator routes (/v1/admin/*,
    // GET /v1/reports, install revoke/restore, the /v1/quota money figures) are
    // server/CLI only and get no CORS approval, so no browser page can use them.
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-gateway-sig",
      "x-astral-install-sig",
      "x-astral-device-id",
      "x-astral-install",
    ],
  });
}
