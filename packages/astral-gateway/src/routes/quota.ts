/**
 * GET /v1/quota — where the caller stands, and (for the operator) where the
 * budget stands.
 *
 * Deliberately NOT behind quotaGuard: reading your remaining allowance has to
 * keep working after you have run out, and it costs nothing to serve.
 * Deliberately contains no secrets — no keys, no provider names, no user ids.
 *
 * ── Why the money figures moved behind the admin token ───────────────────
 *
 * This route used to hand anybody the month-to-date spend against the ceiling.
 * That is a live readout of how much of the operator's budget is left to drain
 * and whether the last burst of abuse landed — useful to precisely one party,
 * and it is not the user. What a client actually needs is `exhausted` (so it can
 * warn before a 402 arrives mid-sentence) and its own day counter, and both stay
 * open. The three dollar fields now require `GATEWAY_ADMIN_TOKEN`, which lives
 * only on the gateway host.
 *
 * The shape is additive-compatible: the fields are omitted rather than zeroed,
 * and `budget_visible` says which answer you got.
 */

import { Elysia } from "elysia";
import { quotaSnapshot } from "../metering/meter.js";
import { headerBag, resolveQuotaKey } from "../metering/identity.js";
import { isAdminRequest, resolveInstallCredential } from "../install/credential.js";
import { ANONYMOUS, TAG } from "../openapi/document.js";

export const quotaRoutes = new Elysia({ prefix: "/v1" }).get(
  "/quota",
  async ({ request }: { request: Request }) => {
    const headers = headerBag(request);
    // An install credential is honoured here so the readout answers for the same
    // bucket the paid paths charge. A bad one is NOT refused: this route's job is
    // to keep answering, and the worst case is a caller reading a counter that is
    // not the one it will be billed against.
    const outcome = await resolveInstallCredential(headers);
    const device = resolveQuotaKey(
      headers,
      new URL(request.url).hostname,
      outcome.kind === "valid" ? outcome.installId : undefined
    );
    return quotaSnapshot(device.key, device.kind, isAdminRequest(headers));
  },
  {
    detail: {
      tags: [TAG.quota],
      summary: "This caller's remaining allowance (and, for the operator, the budget)",
      description:
        "How the desktop warns a user before they hit a 402 mid-sentence, and how the " +
        "operator sees the budget without SSH-ing into the box.\n\n" +
        "Open, and deliberately **not** behind the quota guard or the rate limiter: " +
        "reading your remaining allowance has to keep working after you have run out, " +
        "and it costs nothing to serve.\n\n" +
        "**The money figures are operator-only.** `spend_usd`, `budget_usd` and " +
        "`percent_used` appear only for a caller presenting `GATEWAY_ADMIN_TOKEN`; " +
        "`budget_visible` says which answer you got. Leaving them open published a live " +
        "readout of how much of the operator's budget was left to drain. `exhausted` " +
        "stays open because that boolean is what a client needs and it reveals nothing " +
        "about the amount.\n\n" +
        "Contains no secrets by design — no keys, no provider names, no user ids. " +
        "`device.id_kind` tells you whether the caller was identified by an install " +
        "credential (`\"install\"`), by its `X-Astral-Device-Id` header (`\"device\"`), " +
        "or fell back to an IP-derived key (`\"anonymous\"`). An unusable install " +
        "credential is ignored here rather than refused — this route's job is to keep " +
        "answering.",
      ...ANONYMOUS,
      responses: {
        200: {
          description:
            "The caller's day counter plus `exhausted`; the three dollar fields only " +
            "with the admin token.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["month", "exhausted", "budget_visible", "device", "byok_hint"],
                properties: {
                  month: { type: "string", description: "UTC month key, e.g. `2026-10`." },
                  spend_usd: { type: "number", description: "Admin token only." },
                  budget_usd: {
                    type: "number",
                    description: "Admin token only. 0 means metering disabled.",
                  },
                  percent_used: { type: "number", description: "Admin token only." },
                  exhausted: { type: "boolean" },
                  budget_visible: {
                    type: "boolean",
                    description: "Whether the three fields above are present.",
                  },
                  device: {
                    type: "object",
                    required: ["id_kind", "used_today", "daily_limit", "remaining"],
                    properties: {
                      id_kind: { type: "string", enum: ["install", "device", "anonymous"] },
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
