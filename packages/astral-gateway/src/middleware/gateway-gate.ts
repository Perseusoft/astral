/**
 * The gate: one plugin that refuses, before validation and any handler, a
 * request that does not carry a valid app signature (`middleware/gateway-sig.ts`).
 *
 * Two phases, for the same reason `middleware/quota.ts` has two: verifying reads
 * the raw body (asynchronous) and a `Response` returned from `onRequest` would
 * skip the CORS headers, leaving a browser client an opaque network error
 * instead of a readable 401. So `onRequest` computes the verdict and parks it on
 * a WeakMap, and a global-scope hook (mandatory — see quota.ts) refuses.
 *
 * It must also START the raw-body read in `onRequest`: after Elysia has parsed
 * the body the request can no longer be cloned, and the install proof and the
 * enrolment proof both need the exact bytes.
 */

import { Elysia } from "elysia";
import {
  SIG_HEADER,
  appSigRefusal,
  badSignatureBody,
  isGatedRequest,
  readRawBody,
  sigSettings,
  type GateBody,
} from "./gateway-sig.js";

const verdicts = new WeakMap<Request, GateBody>();

/**
 * Did the gate already refuse this request? Later hooks (the install identity
 * hook in `quota.ts`) ask, so work that only a signed caller is owed — JWT
 * verification, a SQLite lookup, an Ed25519 verify — is never done for a request
 * that is going to be refused anyway.
 */
export function gateRefused(request: Request): boolean {
  return verdicts.has(request);
}

/** Thrown from `onTransform`; carries the exact refusal body. */
function refusalError(body: GateBody): Error {
  return Object.assign(new Error("bad_signature"), { status: 401, gateBody: body });
}

export const gatewayGate = new Elysia({ name: "gateway-gate" })
  .onRequest(async ({ request, set }: { request: Request; set: any }) => {
    const url = new URL(request.url);
    if (!isGatedRequest(request.method, url.pathname)) return;
    const settings = sigSettings();
    // Required and no signature at all: the verdict is already known. Do not
    // clone or buffer the body, and do no further work — an unsigned caller must
    // cost the gateway nothing beyond reading headers.
    if (settings.mode === "required" && !request.headers.get(SIG_HEADER)) {
      // Answered right here, from `onRequest`: the framework never parses (so
      // never buffers) the body. A hook-level custom parser would do the same
      // but makes the OpenAPI generator drop every request-body schema, so this
      // is the one refusal that returns early. The CORS plugin has already set
      // its headers on `set` by now (it is mounted first in index.ts), so the
      // early response still carries them.
      set.status = 401;
      return new Response(JSON.stringify(badSignatureBody("missing", Date.now())), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    void readRawBody(request);
    const refusal = await appSigRefusal(request, Date.now(), settings);
    if (refusal) verdicts.set(request, refusal);
  })
  // `onTransform`, not `onBeforeHandle`: Elysia validates the body BEFORE
  // `onBeforeHandle`, so an unsigned caller would get a 422 describing the
  // route's schema instead of a 401, and learn the body shape of a route it may
  // not use. A transform hook runs ahead of validation; it refuses by throwing,
  // and the error handler below (and the root one in index.ts) pass the body
  // through verbatim.
  .onTransform({ as: "global" }, ({ request }: { request: Request }) => {
    const refusal = verdicts.get(request);
    if (refusal) throw refusalError(refusal);
  })
  .onError({ as: "global" }, ({ error, set }: { error: unknown; set: any }) => {
    const body = (error as { gateBody?: GateBody }).gateBody;
    if (!body) return;
    set.status = 401;
    return body;
  });
