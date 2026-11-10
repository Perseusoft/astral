/**
 * Refuses an unsigned or badly signed POST to /v1/auth/{register,challenge,verify}
 * before validation and before any handler. Two phases, as in the gateway: the
 * verdict is computed in `onRequest` (it reads the raw body, which cannot be
 * cloned once Elysia has parsed it) and the refusal is thrown from
 * `onTransform`, which runs ahead of validation so an unsigned caller never sees
 * a schema error. See `packages/astral-gateway/src/middleware/gateway-gate.ts`.
 */

import { Elysia } from "elysia";
import { appSigRefusal, isGatedRequest, readRawBody, type GateBody } from "./app-sig.js";

const verdicts = new WeakMap<Request, GateBody>();

export const appGate = new Elysia({ name: "sentinel-app-gate" })
  .onRequest(async ({ request }: { request: Request }) => {
    if (!isGatedRequest(request.method, new URL(request.url).pathname)) return;
    void readRawBody(request);
    const refusal = await appSigRefusal(request);
    if (refusal) verdicts.set(request, refusal);
  })
  .onTransform({ as: "global" }, ({ request }: { request: Request }) => {
    const refusal = verdicts.get(request);
    if (refusal) throw Object.assign(new Error("bad_signature"), { status: 401, gateBody: refusal });
  })
  .onError({ as: "global" }, ({ error, set }: { error: unknown; set: any }) => {
    const body = (error as { gateBody?: GateBody }).gateBody;
    if (!body) return;
    set.status = 401;
    return body;
  });
