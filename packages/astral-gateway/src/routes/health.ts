/**
 * GET /health — liveness, and the one route that must never be refused.
 *
 * A module of its own rather than an inline `.get()` in `index.ts` so the tests
 * can assemble the real route table. A route defined only at the top level is a
 * route no test sees, and this one carries an exemption from two middlewares
 * whose default is to say no.
 */

import { Elysia } from "elysia";
import { config } from "../config.js";
import { ANONYMOUS, TAG } from "../openapi/document.js";

export const healthRoutes = new Elysia().get(
  "/health",
  () => ({
    status: "ok",
    service: "astral-gateway",
    version: config.version,
  }),
  {
    detail: {
      tags: [TAG.health],
      summary: "Liveness",
      description:
        "Always answers. Explicitly exempt from both the rate limiter and the quota " +
        "guard — ten `/health` calls from one IP once returned 200 five times then 429 " +
        "five times, which throttled uptime monitors. That regression is what the " +
        "exemption lists in `middleware/rate-limit.ts` and `middleware/quota.ts` exist " +
        "to prevent, and why neither of them simply trusts hook scope.",
      ...ANONYMOUS,
      responses: {
        200: {
          description: "`{ status: \"ok\", service, version }`.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status", "service", "version"],
                properties: {
                  status: { type: "string", enum: ["ok"] },
                  service: { type: "string", enum: ["astral-gateway"] },
                  version: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  }
);
