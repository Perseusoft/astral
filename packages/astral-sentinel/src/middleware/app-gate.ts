/**
 * Refuses an unsigned or badly signed state-changing request before validation
 * and before any handler, for every route that is not on the explicit open list
 * (`OPEN_ROUTES` in `app-sig.ts`). Two phases, as in the gateway: the verdict is
 * computed in `onRequest` (it reads the raw body, which cannot be cloned once
 * Elysia has parsed it) and the refusal is thrown from `onTransform`, which runs
 * ahead of validation so an unsigned caller never sees a schema error. See
 * `packages/astral-gateway/src/middleware/gateway-gate.ts`.
 *
 * Whether the verdict applies is decided from the route the framework MATCHED
 * (`route`, the registered pattern), not from the raw path: a spelling the router
 * accepts but a path regex would not can therefore not slip past.
 *
 * An unsigned request under `required` is refused without buffering its body
 * and without hashing anything: the body is only read when a signature header is
 * present, and the server's `maxRequestBodySize` (SENTINEL_MAX_BODY_BYTES) bounds
 * even that.
 */

import { Elysia } from "elysia";
import {
  SIG_HEADER,
  appSigRefusal,
  badSignatureBody,
  isGatedRoute,
  isUnsafeMethod,
  readRawBody,
  sigSettings,
  type GateBody,
} from "./app-sig.js";

const verdicts = new WeakMap<Request, GateBody>();

/** The refusal that applies to this request on the route it matched, if any. */
function refusalFor(request: Request, route: string): GateBody | undefined {
  const verdict = verdicts.get(request);
  return verdict && isGatedRoute(request.method, route) ? verdict : undefined;
}

export const appGate = new Elysia({ name: "sentinel-app-gate" })
  .onRequest(async ({ request }: { request: Request }) => {
    if (!isUnsafeMethod(request.method)) return;
    const settings = sigSettings();
    if (settings.mode === "off") return;
    if (settings.mode === "required" && !request.headers.get(SIG_HEADER)) {
      verdicts.set(request, badSignatureBody("missing", Date.now()));
      return;
    }
    void readRawBody(request);
    const refusal = await appSigRefusal(request, Date.now(), settings);
    if (refusal) verdicts.set(request, refusal);
  })
  // A refused request's body is never parsed (a value returned from `onParse`
  // stands in for it).
  .onParse({ as: "global" }, ({ request, route }: { request: Request; route: string }) => {
    if (refusalFor(request, route)) return "";
  })
  .onTransform({ as: "global" }, ({ request, route }: { request: Request; route: string }) => {
    const refusal = refusalFor(request, route);
    if (refusal) throw Object.assign(new Error("bad_signature"), { status: 401, gateBody: refusal });
  })
  .onError({ as: "global" }, ({ error, set }: { error: unknown; set: any }) => {
    const body = (error as { gateBody?: GateBody }).gateBody;
    if (!body) return;
    set.status = 401;
    return body;
  });
