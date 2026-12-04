/**
 * /v1/admin — operator-only read routes for the admin panel (#176).
 *
 *   GET /v1/admin/reports/groups    error reports folded by fingerprint
 *   GET /v1/admin/reports/:id       one report, redacted
 *   GET /v1/admin/installs/summary  active installs by app version and OS family
 *   GET /v1/admin/installs          installs, newest enrolment first
 *
 * Guard: GATEWAY_ADMIN_TOKEN (X-Astral-Admin-Token or Bearer); 404 while it is
 * unset, 401 when wrong. Not for browsers: the global CORS plugin refuses to
 * approve any origin for /v1/admin/* (see ../cors-policy.ts), so a preflight is
 * not approved and no Access-Control-Allow-Origin is sent.
 *
 * Privacy: nothing here returns an address, an address hash, a user agent or an
 * OS version string. Only the app version and the OS family (macos|windows|linux).
 * Install ids are random and may be shown.
 */

import { Elysia } from "elysia";
import { adminVerdict } from "../admin/guard.js";
import { getMeteringStore } from "../metering/meter.js";
import { KINDS } from "../reports/schema.js";
import { tryReportStore } from "../reports/store.js";
import { ADMIN_ONLY, TAG } from "../openapi/document.js";

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SINCE_RE = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+(Z|[+-]\d{2}:\d{2})?)?$/;
const iso = (ms: number) => new Date(ms).toISOString();

type Q = Record<string, string | undefined>;

function intParam(v: string | undefined, def: number, max: number): number | null {
  if (v === undefined) return def;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function encodeCursor(createdAt: number, installId: string): string {
  return Buffer.from(`${createdAt}:${installId}`).toString("base64url");
}
function decodeCursor(c: string): { createdAt: number; installId: string } | null {
  if (c.length > 128) return null;
  const m = /^(\d{1,16}):([0-9A-Za-z-]{8,64})$/.exec(Buffer.from(c, "base64url").toString("utf8"));
  return m ? { createdAt: Number(m[1]), installId: m[2]! } : null;
}

const refusal = { 200: { description: "OK." }, 401: { description: "Wrong or missing admin token." }, 404: { description: "No GATEWAY_ADMIN_TOKEN configured." } };

export const adminRoutes = new Elysia({ prefix: "/v1/admin" })
  .onBeforeHandle(({ request, set }) => {
    const v = adminVerdict(request);
    if (v === "disabled") { set.status = 404; return { error: "NOT_FOUND" }; }
    if (v === "denied") { set.status = 401; return { error: "unauthorized" }; }
  })

  .get(
    "/reports/groups",
    async ({ query, set }) => {
      const q = query as Q;
      if (q.since !== undefined && (!SINCE_RE.test(q.since) || Number.isNaN(Date.parse(q.since)))) {
        set.status = 400;
        return { error: "since must be an ISO date" };
      }
      if (q.kind !== undefined && !(KINDS as readonly string[]).includes(q.kind)) {
        set.status = 400;
        return { error: "unknown kind" };
      }
      const limit = intParam(q.limit, 100, 500);
      if (limit === null) { set.status = 400; return { error: "limit must be an integer 1..500" }; }
      const store = tryReportStore();
      if (!store) { set.status = 503; return { error: "reports_unavailable" }; }
      return await store.groups({ since: q.since, kind: q.kind, limit });
    },
    {
      detail: {
        tags: [TAG.admin],
        summary: "Error reports grouped by fingerprint (operator)",
        description:
          "`{ groups: [{ fingerprint, kind, title, count, installs, first_ts, last_ts, versions, os, sample_id }], truncated }`, " +
          "newest sighting first, plus `window` (`{ since, default_days, max_days, clamped }`) and `approximate`. " +
          "Query: `since` (ISO date; default 7 days ago; an older value is clamped to 31 days, `window.clamped` says so), `kind`, `limit` (1..500, default 100). " +
          "`approximate` is true when a scan bound was hit (install set size, fingerprint count, scan budget) and counts are lower bounds. " +
          "`count` sums the per-install daily counter; `installs` is the distinct install count.",
        ...ADMIN_ONLY,
        responses: refusal,
      },
    }
  )

  .get(
    "/reports/:id",
    async ({ params, set }) => {
      const store = tryReportStore();
      if (!store) { set.status = 503; return { error: "reports_unavailable" }; }
      const found = ID_RE.test(params.id) ? await store.get(params.id) : null;
      if (!found) { set.status = 404; return { error: "NOT_FOUND" }; }
      // The OS version string is not served to the panel (family only).
      const { os_version: _omit, ...rest } = found;
      return rest;
    },
    {
      detail: {
        tags: [TAG.admin],
        summary: "One report in full, redacted (operator)",
        description: "Same document as `GET /v1/reports/:id` without `os_version`.",
        ...ADMIN_ONLY,
        responses: refusal,
      },
    }
  )

  .get(
    "/installs/summary",
    () => ({ ...getMeteringStore().installSummary(), generated_ts: iso(Date.now()) }),
    {
      detail: {
        tags: [TAG.admin],
        summary: "Active installs by app version and OS family (operator)",
        description:
          "`{ total, active_7d, active_30d, revoked, by_version: [{version, active_30d}] (top 20, then one `{ version: \"other\", active_30d }` row), by_os: [{os, active_30d}], generated_ts }`. " +
          "Active = seen in the window and not revoked; installs that never reported a version or OS count as `unknown`.",
        ...ADMIN_ONLY,
        responses: refusal,
      },
    }
  )

  .get(
    "/installs",
    ({ query, set }) => {
      const q = query as Q;
      const status = q.status ?? "all";
      if (status !== "active" && status !== "revoked" && status !== "all") {
        set.status = 400;
        return { error: "status must be active, revoked or all" };
      }
      const limit = intParam(q.limit, 50, 200);
      if (limit === null) { set.status = 400; return { error: "limit must be an integer 1..200" }; }
      let after: { createdAt: number; installId: string } | null = null;
      if (q.cursor !== undefined) {
        after = decodeCursor(q.cursor);
        if (!after) { set.status = 400; return { error: "invalid cursor" }; }
      }
      const { items, hasMore } = getMeteringStore().listInstalls({ status, limit, after });
      const last = items[items.length - 1];
      return {
        items: items.map((r) => ({
          install_id: r.install_id,
          created_at: iso(r.created_at),
          last_seen_at: iso(r.last_seen_at),
          app_version: r.app_version,
          os: r.os,
          revoked: r.revoked,
        })),
        next_cursor: hasMore && last ? encodeCursor(last.created_at, last.install_id) : null,
      };
    },
    {
      detail: {
        tags: [TAG.admin],
        summary: "Installs, newest enrolment first (operator)",
        description:
          "`{ items: [{ install_id, created_at, last_seen_at, app_version, os, revoked }], next_cursor }`. " +
          "Query: `status` (active|revoked|all, default all), `limit` (1..200, default 50), `cursor` (from `next_cursor`).",
        ...ADMIN_ONLY,
        responses: refusal,
      },
    }
  );
