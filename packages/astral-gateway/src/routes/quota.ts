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
import { ANONYMOUS, TAG } from "../openapi/document.js";

export const quotaRoutes = new Elysia({ prefix: "/v1" }).get(
  "/quota",
  ({ request }: { request: Request }) => {
    const headers = headerBag(request);
    const device = resolveDeviceKey(headers, new URL(request.url).hostname);
    return quotaSnapshot(device.key, device.kind);
  },
  {
    detail: {
      tags: [TAG.quota],
      summary: "Month-to-date spend and this device's remaining allowance",
      description:
        "How the operator sees the budget without SSH-ing into the box, and how the " +
        "desktop warns a user before they hit a 402 mid-sentence.\n\n" +
        "Anonymous, and deliberately **not** behind the quota guard or the rate " +
        "limiter: reading your remaining allowance has to keep working after you have " +
        "run out, and it costs nothing to serve.\n\n" +
        "Contains no secrets by design — no keys, no provider names, no user ids. " +
        "`device.id_kind` tells you whether the caller was identified by its " +
        "`X-Astral-Device-Id` header (`\"device\"`) or fell back to an IP-derived key " +
        "(`\"anonymous\"`).",
      ...ANONYMOUS,
      responses: {
        200: {
          description: "Month, spend, budget, percentage, and the device's day counter.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: [
                  "month",
                  "spend_usd",
                  "budget_usd",
                  "percent_used",
                  "exhausted",
                  "device",
                  "byok_hint",
                ],
                properties: {
                  month: { type: "string", description: "UTC month key, e.g. `2026-10`." },
                  spend_usd: { type: "number" },
                  budget_usd: { type: "number", description: "0 means metering disabled." },
                  percent_used: { type: "number" },
                  exhausted: { type: "boolean" },
                  device: {
                    type: "object",
                    required: ["id_kind", "used_today", "daily_limit", "remaining"],
                    properties: {
                      id_kind: { type: "string", enum: ["device", "anonymous"] },
                      used_today: { type: "integer" },
                      daily_limit: { type: "integer" },
                      remaining: { type: "integer" },
                    },
                  },
                  byok_hint: { type: "boolean" },
                },
              },
            },
          },
        },
      },
    },
  }
);
