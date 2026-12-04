/**
 * /v1/reports — error reports from Astral installs (#94, astral-report/1).
 *
 *   POST /v1/reports        signed like /v1/llm (X-Gateway-Sig astral-gw/2 and the
 *                           install proof, per GATEWAY_SIG_MODE / GATEWAY_INSTALL_MODE).
 *                           The install id stored comes from the verified proof,
 *                           never from the body.
 *   GET  /v1/reports        operator only: `Authorization: Bearer
 *   GET  /v1/reports/:id    $GATEWAY_REPORTS_ADMIN_TOKEN` (or the operator
 *                           GATEWAY_ADMIN_TOKEN, as Bearer or X-Astral-Admin-Token).
 *                           Answers 404 (not mounted, as far as a caller can
 *                           tell) when neither is set at 32+ characters.
 *                           Install credentials do not open it.
 *
 * Not for browsers: no CORS origin is added for it.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { Elysia } from "elysia";
import { installRequiredBody } from "../install/credential.js";
import { installSettings } from "../install/settings.js";
import { gatewayGate } from "../middleware/gateway-gate.js";
import { installIdOf, quotaGuard } from "../middleware/quota.js";
import { adminTokenConfigured, adminVerdict as operatorVerdict } from "../admin/guard.js";
import { MAX_REPORT_BYTES, KINDS, parseReport, redactReport } from "../reports/schema.js";
import { tryReportStore } from "../reports/store.js";
import {
  ADMIN_ONLY, BAD_SIGNATURE, INTERNAL_ERROR, PAID_UNAUTHORIZED, RATE_LIMITED, SIGNED, TAG,
} from "../openapi/document.js";

const PATH = "/v1/reports";
const tooLarge = () =>
  new Response(JSON.stringify({ error: "payload too large" }), {
    status: 413,
    headers: { "content-type": "application/json" },
  });

/** Constant-time compare of two secrets of any length (digests are equal-sized). */
function sameSecret(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

type AdminVerdict = "disabled" | "denied" | "ok";
function adminVerdict(request: Request): AdminVerdict {
  // Either token opens the read routes, each only when it is 32+ characters.
  const expected = (process.env.GATEWAY_REPORTS_ADMIN_TOKEN ?? "").trim();
  const reportsOn = expected.length >= 32;
  if (!reportsOn && !adminTokenConfigured()) return "disabled";
  if (reportsOn) {
    const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
    if (m && sameSecret(m[1]!.trim(), expected)) return "ok";
  }
  return operatorVerdict(request) === "ok" ? "ok" : "denied";
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Boot-time check of the operator token, like GATEWAY_ADMIN_TOKEN: set but short is fatal. */
export function reportsBootLine(env: Record<string, string | undefined> = process.env): string {
  const token = (env.GATEWAY_REPORTS_ADMIN_TOKEN ?? "").trim();
  if (token && token.length < 32) {
    throw new Error("GATEWAY_REPORTS_ADMIN_TOKEN, when set, must be at least 32 characters");
  }
  return token ? "[reports] read routes enabled" : "[reports] read routes disabled (no GATEWAY_REPORTS_ADMIN_TOKEN)";
}

export const reportsRoutes = new Elysia({ prefix: "/v1" })
  // 413 over the cap before the body is read or parsed. A chunked body without a
  // Content-Length is caught by the byte check in the handler.
  .onRequest(({ request }: { request: Request }) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== PATH) return;
    const len = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(len) && len > MAX_REPORT_BYTES) return tooLarge();
  })
  .use(gatewayGate)
  .use(quotaGuard)

  .post(
    "/reports",
    ({ body, request, set }) => {
      // Install credential required, whatever GATEWAY_INSTALL_MODE says: the
      // verified install id is what bounds disk and rate. Mode `off` verifies
      // nothing, so there the route does not exist.
      if (installSettings().mode === "off") {
        set.status = 404;
        return { error: "NOT_FOUND" };
      }
      const installId = installIdOf(request);
      if (!installId) {
        set.status = 401;
        return installRequiredBody();
      }
      const store = tryReportStore();
      if (!store) {
        set.status = 503;
        return { error: "reports_unavailable" };
      }
      // Disk caps first, from memory, before the body is parsed.
      const admission = store.admit(installId);
      if (admission === "full") {
        set.status = 503;
        return { error: "reports_full" };
      }
      if (admission === "install_cap") {
        set.status = 429;
        return { error: "Too Many Requests", message: "Daily report volume for this install reached." };
      }
      const raw = typeof body === "string" ? body : JSON.stringify(body ?? null);
      if (Buffer.byteLength(raw, "utf8") > MAX_REPORT_BYTES) {
        set.status = 413;
        return { error: "payload too large" };
      }
      if (!store.allow(installId)) {
        set.status = 429;
        return { error: "Too Many Requests", message: "At most 20 reports per hour per install." };
      }
      const parsed = parseReport(raw);
      if (!parsed.ok) {
        set.status = 400;
        return { error: parsed.error };
      }
      const out = store.submit(installId, redactReport(parsed.report));
      set.status = 202;
      return out;
    },
    {
      // Read as text: the contract wants a 400 {error} for any violation, which a
      // framework body schema would answer as a 422.
      parse: "text",
      detail: {
        tags: [TAG.reports],
        summary: "Submit an error report (astral-report/1)",
        description:
          "Request body is a JSON `astral-report/1` document (max 256 KiB; unknown " +
          "keys, over-long fields or an unknown `kind` are a 400). Signed and " +
          "install-proofed exactly like `/v1/llm`; the install id stored with the " +
          "report is the one the verified proof names. At most 20 reports per hour " +
          "per install. The same install + `fingerprint` within 24 h is stored once " +
          "and its counter incremented (`duplicate: true`).",
        ...SIGNED,
        responses: {
          202: { description: "`{ id, duplicate }`." },
          400: { description: "`{ error }`: the document violates the schema." },
          401: PAID_UNAUTHORIZED,
          413: { description: "Body over 262144 bytes." },
          429: RATE_LIMITED,
          503: { description: "`reports_full` (disk caps) or `reports_unavailable`." },
          500: INTERNAL_ERROR,
        },
      },
    }
  )

  .get(
    "/reports",
    async ({ request, query, set }) => {
      const v = adminVerdict(request);
      if (v === "disabled") { set.status = 404; return { error: "NOT_FOUND" }; }
      if (v === "denied") { set.status = 401; return { error: "unauthorized" }; }
      const q = query as Record<string, string | undefined>;
      if (q.since !== undefined && (!DAY_RE.test(q.since) || Number.isNaN(Date.parse(q.since)))) {
        set.status = 400;
        return { error: "since must be YYYY-MM-DD" };
      }
      if (q.kind !== undefined && !(KINDS as readonly string[]).includes(q.kind)) {
        set.status = 400;
        return { error: "unknown kind" };
      }
      let limit = 50;
      if (q.limit !== undefined) {
        limit = Number(q.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
          set.status = 400;
          return { error: "limit must be an integer 1..500" };
        }
      }
      const store = tryReportStore();
      if (!store) { set.status = 503; return { error: "reports_unavailable" }; }
      // Listing is a summary (the store drops events and MCP calls while scanning);
      // GET /v1/reports/:id has them.
      const reports = await store.list({ since: q.since, kind: q.kind, limit });
      return { reports, window: store.resolveWindow(q.since).window };
    },
    {
      detail: {
        tags: [TAG.reports],
        summary: "List reports (operator)",
        description:
          "Newest first. `Authorization: Bearer $GATEWAY_REPORTS_ADMIN_TOKEN`; 404 " +
          "while that variable is unset or shorter than 32 characters. Query: " +
          "`since=YYYY-MM-DD` (default 7 days ago; older than 31 days is clamped, see `window` in the answer), `kind`, `limit` (1..500, default 50).",
        ...ADMIN_ONLY,
        responses: { 200: { description: "`{ reports: [...] }`." }, 401: { description: "Wrong or missing token." }, 404: { description: "Disabled." } },
      },
    }
  )

  .get(
    "/reports/:id",
    async ({ request, params, set }) => {
      const v = adminVerdict(request);
      if (v === "disabled") { set.status = 404; return { error: "NOT_FOUND" }; }
      if (v === "denied") { set.status = 401; return { error: "unauthorized" }; }
      const store = tryReportStore();
      if (!store) { set.status = 503; return { error: "reports_unavailable" }; }
      const found = ID_RE.test(params.id) ? await store.get(params.id) : null;
      if (!found) { set.status = 404; return { error: "NOT_FOUND" }; }
      // The OS version string is not served (family only), as in the admin route.
      const { os_version: _omit, ...rest } = found;
      return rest;
    },
    {
      detail: {
        tags: [TAG.reports],
        summary: "One report in full (operator)",
        description: "Same token and 404 rule as the list. The stored `os_version` is not returned.",
        ...ADMIN_ONLY,
        responses: { 200: { description: "The stored report, without `os_version`." }, 401: { description: "Wrong or missing token." }, 404: { description: "Disabled, or no such report." } },
      },
    }
  );
