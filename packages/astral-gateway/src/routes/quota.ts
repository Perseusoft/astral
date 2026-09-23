/**
 * GET /v1/quota — where the operator (and the client) stand.
 *
 * Returns the month's real spend, the configured ceiling, the percentage used,
 * and the calling device's remaining daily allowance. This is how the operator
 * sees the budget without SSH-ing into the box, and how the desktop client can
 * warn a user before they hit a 402 mid-sentence.
 *
 * Deliberately NOT behind quotaGuard: reading your remaining allowance has to
 * keep working after you have run out, and it costs nothing to serve.
 * Deliberately contains no secrets — no keys, no provider names, no user ids.
 */

import { Elysia } from "elysia";
import { quotaSnapshot } from "../metering/meter.js";
import { headerBag, resolveDeviceKey } from "../metering/identity.js";

export const quotaRoutes = new Elysia({ prefix: "/v1" }).get(
  "/quota",
  ({ request }: { request: Request }) => {
    const headers = headerBag(request);
    const device = resolveDeviceKey(headers, new URL(request.url).hostname);
    return quotaSnapshot(device.key, device.kind);
  }
);
