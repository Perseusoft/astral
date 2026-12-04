/**
 * /v1/install — the credential the gateway issues to itself, and the operator's
 * handle on it.
 *
 *   POST /v1/install/enroll   → mint an install id + credential (open, limited)
 *   POST /v1/install/refresh  → rotate the credential, same install id
 *   POST /v1/install/revoke   → operator cuts one install off        (admin)
 *   POST /v1/install/restore  → operator undoes that                (admin)
 *   GET  /v1/install/recent   → busiest installs, to find the abuser (admin)
 *
 * ── Why enrolment has no signup ──────────────────────────────────────────
 *
 * Someone who has just downloaded Astral must be able to ask it something. A
 * registration wall would be a worse product than the problem it solves, and it
 * would not even solve it: email addresses are free in bulk. So enrolment is
 * automatic — the client's first run calls `enroll` once and keeps the answer.
 *
 * ── What enrolment costs an attacker, stated plainly ─────────────────────
 *
 * Not much, and the design does not pretend otherwise.
 *
 *   - One IP mints `GATEWAY_ENROLL_PER_IP_DAY` installs per UTC day (default 5).
 *   - Each install carries `GATEWAY_DEVICE_DAILY_LIMIT` paid requests (20), but
 *     the requests ALSO charge `GATEWAY_IP_DAILY_LIMIT` (60) against the address
 *     they came from, so minting five installs behind one IP buys 60 requests a
 *     day, not 100.
 *   - At the fallback price assumption that is roughly $0.60 of the operator's
 *     $40 month per IP per day. Exhausting the month therefore costs an attacker
 *     on the order of 60 IP-days: a cheap proxy pool, or one afternoon with a
 *     large IPv6 allocation.
 *
 * What that buys is not immunity. It is attribution and bounded blast radius:
 * every paid call now names an install this gateway enrolled, each install's
 * share is capped, the operator can see which ids and which enrolling address
 * are responsible, and `revoke` ends a specific one without touching anybody
 * else. The hard monthly ceiling remains the thing that actually protects the
 * wallet, exactly as before.
 *
 * Proof-of-work on enrolment was considered and left out. At a difficulty an
 * honest cold start tolerates (under a second) one attacker core mints thousands
 * of installs an hour, which is far above the per-IP ceiling that already binds
 * — so it would cost the user real latency and the attacker nothing.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * CLIENT CONTRACT — what the desktop (apps/desktop, crates/*) must implement
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 1. STORAGE. Keep two values next to the existing device id, in the same
 *    `identity_broker::SecretStore` `session` scope (`device.rs` already uses
 *    it): `install_id` and `install_token`. The token is a bearer credential for
 *    the free tier, not a key — the keychain is right, write-only is not, since
 *    it must be read back on every run.
 *
 * 2. ENROL (first run, or whenever no token is stored):
 *      POST {gateway}/v1/install/enroll
 *      Content-Type: application/json
 *      X-Gateway-Sig: <sig>            ← include when the build has a key,
 *                                         exactly as /v1/agent/action does
 *      {"client":"astral-desktop/<version> <platform>"}   ← optional, ≤64 chars
 *
 *    200 → {"install_id","token","issued_at","expires_at","renew_after",
 *           "header":"X-Astral-Install"}   (all times unix SECONDS)
 *    Persist `install_id` and `token`. Nothing is shown to the user: there is no
 *    account, no email, no prompt.
 *
 * 3. USE. Send `X-Astral-Install: <token>` (raw token; a `Bearer ` prefix is
 *    tolerated) on EVERY request to a paid path: /v1/llm, /v1/chat,
 *    /v1/chat/simple, /v1/chat/stream, /v1/agent/action, /v1/agent/chart-modify,
 *    /v1/uadp/translate, /v1/tts. Keep sending X-Astral-Device-Id as well — it
 *    still carries the operator exemption and costs nothing.
 *
 * 4. REFRESH. When `now >= renew_after`, before the next paid call:
 *      POST {gateway}/v1/install/refresh   with X-Astral-Install: <current>
 *    200 → the same shape, same `install_id`, new token. Replace what is stored.
 *    A 401 here means re-enrol (step 2) unless `retry` is `never`.
 *
 * 5. FAILURE HANDLING — the two refusal shapes, both HTTP 401:
 *      {"error":"install_required",...,"retry":"enrol","enroll":{…}}
 *      {"error":"install_invalid","reason":…,"retry":"enrol"|"never",…}
 *
 *    retry == "enrol"  → discard the stored credential, enrol ONCE, retry the
 *                        original request ONCE. If that enrolment or retry also
 *                        fails, stop and surface the message; never loop.
 *    retry == "never"  → `reason` is "revoked". Do NOT enrol again. Surface the
 *                        gateway's `message` and point the user at BYOK, which
 *                        bypasses the gateway entirely.
 *
 *    Enrolment itself can fail:
 *      429 {"error":"enroll_rate_limited","scope":"ip"|"global","retry_after":n}
 *        → the address or the gateway is out of new installs for the UTC day.
 *          Do not retry before `retry_after` seconds and do not retry in a loop;
 *          tell the user the free tier is unavailable and offer BYOK.
 *      network error / 5xx
 *        → retry with backoff, a small bounded number of times, then fall back
 *          to the same "free tier unavailable, use your own key" state. Astral
 *          must stay usable with BYOK while the gateway is unreachable.
 *
 *    Keychain unavailable (the case `device.rs` already tolerates): proceed with
 *    an in-memory credential. The cost is one extra enrolment per launch, which
 *    the per-address allowance bounds — so a client that cannot persist must
 *    enrol at most once per process, never once per request.
 *
 * 6. ROLLOUT. The gateway ships with `GATEWAY_INSTALL_MODE=optional`, so a client
 *    that does none of the above keeps working today; a client that does all of
 *    it works under both postures. The operator flips to `required` after the
 *    client ships. Nothing in the client should read or depend on the mode.
 */

import { Elysia, t } from "elysia";
import { createHmac } from "node:crypto";
import { ENROL_GLOBAL_KEY, clientIp, enrolIpKey } from "../metering/identity.js";
import { getMeteringStore } from "../metering/meter.js";
import {
  INSTALL_SIG_HEADER,
  badSignatureBody,
  canonicalString,
  decodePublicKey,
  isFresh,
  parseInstallSigHeader,
  pathAndQueryOf,
  readRawBody,
  sha256Hex,
  verifyEd25519,
} from "../middleware/gateway-sig.js";
import { gatewayGate } from "../middleware/gateway-gate.js";
import {
  installInvalidBody,
  isAdminRequest,
  requireInstallProof,
  resolveInstallCredential,
} from "../install/credential.js";
import { installSettings } from "../install/settings.js";
import { APP_HEADER, clientInfoOf, parseAppHeader } from "../install/client-info.js";
import { issueInstallToken, installSigningKey } from "../install/token.js";
import {
  ADMIN_ONLY,
  BAD_SIGNATURE,
  ENROLL_LIMITED,
  INSTALL_REFUSED,
  INTERNAL_ERROR,
  SIGNED,
  TAG,
} from "../openapi/document.js";

/**
 * Hash of the enrolling address.
 *
 * Keyed with the install signing key so the hash cannot be recomputed by anyone
 * who merely guesses an address; truncated to 16 hex characters because its only
 * job is to group installs that share an origin, and 64 bits is far more than
 * that needs. The address itself is never written anywhere.
 */
function hashIp(ip: string): string {
  return createHmac("sha256", installSigningKey()).update(ip).digest("hex").slice(0, 16);
}

/** Seconds until the UTC day rolls over, i.e. until the counters reset. */
function secondsToUtcMidnight(now: Date = new Date()): number {
  const next = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export interface EnrollmentRefused {
  error: "enroll_rate_limited";
  /** `ip` — this address has minted its share today. `global` — the whole gateway has. */
  scope: "ip" | "global";
  message: string;
  retry_after: number;
}

function enrollRefused(scope: "ip" | "global"): EnrollmentRefused {
  return {
    error: "enroll_rate_limited",
    scope,
    message:
      scope === "ip"
        ? "Too many new Astral installs have been enrolled from this network today. " +
          "The allowance resets at midnight UTC. Add your own provider key in Settings " +
          "to use Astral now — it never reaches us."
        : "Astral's gateway has enrolled as many new installs as it accepts today. " +
          "Try again after midnight UTC, or add your own provider key in Settings.",
    retry_after: secondsToUtcMidnight(),
  };
}

/** The body both `enroll` and `refresh` answer with. */
function credentialResponse(
  installId: string,
  issued: { token: string; issuedAt: number; expiresAt: number; renewAfter: number }
) {
  return {
    install_id: installId,
    token: issued.token,
    issued_at: issued.issuedAt,
    expires_at: issued.expiresAt,
    /** Refresh once past this. Leaves a fifth of the lifetime as slack. */
    renew_after: issued.renewAfter,
    /** Named in the response so the client never has to hard-code it. */
    header: "X-Astral-Install",
  };
}

/**
 * The enrolment proof: the new key's signature over the canonical string with an
 * empty install id. Null when it verifies, otherwise the refusal body.
 */
async function verifyEnrolProof(request: Request, publicKey: string) {
  const header = request.headers.get(INSTALL_SIG_HEADER);
  if (!header) return installInvalidBody("proof_missing");
  const parsed = parseInstallSigHeader(header);
  if (!parsed) return installInvalidBody("proof_mismatch");
  const now = Date.now();
  if (!isFresh(parsed.tsMs, now)) return badSignatureBody("clock_skew", now);
  const canonical = canonicalString({
    method: request.method,
    pathAndQuery: pathAndQueryOf(request),
    tsMs: parsed.tsMs,
    bodySha256: sha256Hex(await readRawBody(request)),
    installId: "",
  });
  return verifyEd25519(publicKey, canonical, parsed.signature)
    ? null
    : installInvalidBody("proof_mismatch");
}

const NOT_FOUND = { error: "not_found" } as const;
const UNAUTHORIZED_ADMIN = {
  error: "unauthorized",
  message: `Admin routes require the operator's GATEWAY_ADMIN_TOKEN, as X-Astral-Admin-Token or a Bearer token.`,
} as const;

/**
 * Guard for the three operator routes.
 *
 * With no `GATEWAY_ADMIN_TOKEN` configured they answer 404 — the same thing an
 * unknown path answers, so an operator who never set one has published nothing.
 * With one configured, a missing or wrong token is a 401.
 */
function adminRefusal(
  headers: Record<string, string | undefined>,
  set: { status?: number | string }
): typeof NOT_FOUND | typeof UNAUTHORIZED_ADMIN | null {
  if (!installSettings().adminToken) {
    set.status = 404;
    return NOT_FOUND;
  }
  if (!isAdminRequest(headers)) {
    set.status = 401;
    return UNAUTHORIZED_ADMIN;
  }
  return null;
}

export const installRoutes = new Elysia({ prefix: "/v1/install" })
  // The app signature on enrol and refresh (the gate skips the admin routes).
  .use(gatewayGate)
  // ─── Enrol: mint an install id and its first credential ───────────────
  .post(
    "/enroll",
    async ({ body, headers, request, set }) => {
      const h = headers as Record<string, string | undefined>;
      // The app signature was checked by `gatewayGate` before this ran.
      const settings = installSettings();

      // Proof of possession, before anything is consumed or stored: the caller
      // names a public key and signs the enrolment request with its private half.
      const publicKey = body?.public_key;
      if (!publicKey) {
        if (settings.pop === "required") {
          set.status = 400;
          return {
            error: "public_key_required",
            message: "This gateway enrols only installs that present an Ed25519 public_key.",
          };
        }
      } else {
        if (!decodePublicKey(publicKey)) {
          set.status = 400;
          return {
            error: "invalid_public_key",
            message: "public_key must be 32 raw Ed25519 bytes, base64url without padding.",
          };
        }
        const refusal = await verifyEnrolProof(request, publicKey);
        if (refusal) {
          set.status = 401;
          return refusal;
        }
        // A revoked install's key cannot buy a fresh install: checked after the
        // proof (so only the key's holder learns anything) and before any allowance.
        if (getMeteringStore().isPublicKeyRevoked(publicKey)) {
          set.status = 401;
          return installInvalidBody("revoked");
        }
      }

      const store = getMeteringStore();
      const ip = clientIp(h, new URL(request.url).hostname);

      // Per-address first, then the gateway-wide ceiling. The order matters: a
      // request the per-address cap refuses must consume NOTHING from the global
      // one, or a single address could drain `GATEWAY_ENROLL_GLOBAL_DAY` for
      // everybody with refused requests. If the global cap then refuses, the
      // address's slot is handed back too, so a refused enrolment costs nothing.
      const ipKey = enrolIpKey(ip);
      const ipLimited = settings.enrollPerIpDay > 0;
      if (ipLimited) {
        const perIp = store.tryConsumeDevice(ipKey, settings.enrollPerIpDay);
        if (!perIp.ok) {
          set.status = 429;
          return enrollRefused("ip");
        }
      }

      if (settings.enrollGlobalDay > 0) {
        const global = store.tryConsumeDevice(ENROL_GLOBAL_KEY, settings.enrollGlobalDay);
        if (!global.ok) {
          if (ipLimited) store.releaseDevice(ipKey);
          set.status = 429;
          return enrollRefused("global");
        }
      }

      // An id the CLIENT chose would let a caller pick an id that is already
      // enrolled, or re-take one that was revoked. The gateway mints it.
      const installId = crypto.randomUUID();
      const info = clientInfoOf(h[APP_HEADER], body?.client);
      store.createInstall({
        installId,
        createdIpHash: hashIp(ip),
        client: (body?.client ?? "").slice(0, 64),
        appVersion: info.appVersion,
        os: info.os,
        ...(publicKey ? { publicKey } : {}),
      });

      const issued = await issueInstallToken(installId);
      console.log(`[install] enrolled ${installId} (ip hash ${hashIp(ip)})`);
      return credentialResponse(installId, issued);
    },
    {
      body: t.Optional(
        t.Object({
          /** Self-reported, e.g. `astral-desktop/0.4.1 macos`. Stored, never trusted. */
          client: t.Optional(t.String({ maxLength: 64 })),
          /** Ed25519 public key, base64url without padding (32 raw bytes). */
          public_key: t.Optional(t.String({ maxLength: 64 })),
        })
      ),
      detail: {
        tags: [TAG.install],
        summary: "Enrol this install and get its credential",
        description:
          "Called once, on first run, with no user involved — a signup wall would be a " +
          "worse product and would stop nobody, since addresses are free in bulk.\n\n" +
          "The gateway mints the `install_id` itself: an id the caller chose could " +
          "collide with an enrolled install or re-take a revoked one.\n\n" +
          "**What this is worth.** It makes every paid call attributable to an install " +
          "this gateway enrolled, and revocable. It is *not* proof that the caller is " +
          "Astral, and nothing here claims to be: enrolment is open. It is limited to " +
          "`GATEWAY_ENROLL_PER_IP_DAY` per address per UTC day (default 5) and " +
          "`GATEWAY_ENROLL_GLOBAL_DAY` gateway-wide (default 500), and the enrolling " +
          "address is recorded as a keyed hash — never the address itself.\n\n" +
          "Store `token` durably and send it as `X-Astral-Install` on every paid " +
          "request. Refresh at `renew_after`; it is valid until `expires_at`.",
        ...SIGNED,
        responses: {
          200: {
            description:
              "`{ install_id, token, issued_at, expires_at, renew_after, header }`. " +
              "Unix seconds throughout.",
          },
          401: BAD_SIGNATURE,
          429: ENROLL_LIMITED,
          500: INTERNAL_ERROR,
        },
      },
    }
  )

  // ─── Refresh: rotate the credential, keep the install ────────────────
  .post(
    "/refresh",
    async ({ headers, request, set }) => {
      const h = headers as Record<string, string | undefined>;

      const outcome = await requireInstallProof(await resolveInstallCredential(h), request);
      if (outcome.kind === "skew") {
        set.status = 401;
        return badSignatureBody("clock_skew", outcome.serverTime);
      }
      if (outcome.kind !== "valid") {
        set.status = 401;
        // An absent credential on the refresh path is the same dead end as an
        // unusable one: there is nothing to rotate. Both say "enrol".
        return installInvalidBody(outcome.kind === "absent" ? "unknown" : outcome.reason);
      }

      const issued = await issueInstallToken(outcome.installId);
      getMeteringStore().noteTokenIssued(outcome.installId);
      // Optional `X-Astral-App: <version> <os>`: keeps the recorded version
      // current across updates. Invalid values are ignored.
      getMeteringStore().setInstallClientInfo(outcome.installId, parseAppHeader(h[APP_HEADER]));
      return credentialResponse(outcome.installId, issued);
    },
    {
      detail: {
        tags: [TAG.install],
        summary: "Rotate this install's credential",
        description:
          "Present the current credential, get a fresh one for the same `install_id`. " +
          "Costs nothing and does **not** consume the enrolment allowance — it mints no " +
          "install, so rate-limiting it would only punish long-running clients.\n\n" +
          "A credential that is expired, revoked or unrecognised cannot be rotated: the " +
          "answer is 401 and the client enrols again (or, for `revoked`, stops).",
        ...SIGNED,
        responses: {
          200: { description: "The same shape `enroll` returns, with a new `token`." },
          401: INSTALL_REFUSED,
          500: INTERNAL_ERROR,
        },
      },
    }
  )

  // ─── Revoke: the operator cuts one install off ───────────────────────
  .post(
    "/revoke",
    ({ body, headers, set }) => {
      const refusal = adminRefusal(headers as Record<string, string | undefined>, set);
      if (refusal) return refusal;

      const reason = (body.reason ?? "revoked by operator").slice(0, 200);
      const found = getMeteringStore().revokeInstall(body.install_id, reason);
      if (!found) {
        set.status = 404;
        return { error: "unknown_install", install_id: body.install_id };
      }
      console.warn(`[install] revoked ${body.install_id}: ${reason}`);
      return { install_id: body.install_id, revoked: true, reason };
    },
    {
      body: t.Object({
        install_id: t.String({ minLength: 8, maxLength: 64 }),
        reason: t.Optional(t.String({ maxLength: 200 })),
      }),
      detail: {
        tags: [TAG.install],
        summary: "Cut one install off (operator)",
        description:
          "Takes effect on the install's next request, not at its next expiry: the " +
          "credential is only bearer proof of an id, and the registry is the authority " +
          "that every paid request consults.\n\n" +
          "Honest about its reach — revoking stops that *install* and its key, not that person. " +
          "Enrolling the same `public_key` again is refused (`revoked`, `retry: never`); " +
          "an install that generates a new key is a new install, subject to the per-IP " +
          "enrolment allowance. " +
          "What it ends is the specific credential and the share of the budget attached " +
          "to it, without lowering anything for everybody else.",
        ...ADMIN_ONLY,
        responses: {
          200: { description: "`{ install_id, revoked: true, reason }`." },
          401: { description: "Admin token missing or wrong." },
          404: {
            description:
              "No such install — or no `GATEWAY_ADMIN_TOKEN` is configured, in which " +
              "case these routes answer exactly as an unknown path would.",
          },
        },
      },
    }
  )

  // ─── Restore: undo a revocation ──────────────────────────────────────
  .post(
    "/restore",
    ({ body, headers, set }) => {
      const refusal = adminRefusal(headers as Record<string, string | undefined>, set);
      if (refusal) return refusal;

      const found = getMeteringStore().restoreInstall(body.install_id);
      if (!found) {
        set.status = 404;
        return { error: "unknown_install", install_id: body.install_id };
      }
      return { install_id: body.install_id, revoked: false };
    },
    {
      body: t.Object({ install_id: t.String({ minLength: 8, maxLength: 64 }) }),
      detail: {
        tags: [TAG.install],
        summary: "Undo a revocation (operator)",
        description:
          "Exists because the operator will eventually revoke the wrong id, and the " +
          "alternative is telling a real user to reinstall.",
        ...ADMIN_ONLY,
        responses: {
          200: { description: "`{ install_id, revoked: false }`." },
          401: { description: "Admin token missing or wrong." },
          404: { description: "No such install, or no admin token is configured." },
        },
      },
    }
  )

  // ─── Recent: who is spending (operator) ──────────────────────────────
  .get(
    "/recent",
    ({ headers, query, set }) => {
      const refusal = adminRefusal(headers as Record<string, string | undefined>, set);
      if (refusal) return refusal;

      const store = getMeteringStore();
      const limit = query.limit ? parseInt(query.limit, 10) : 50;
      return {
        counts: store.installCounts(),
        installs: store.recentInstalls(isNaN(limit) ? 50 : limit).map((row) => ({
          install_id: row.install_id,
          created_at: row.created_at,
          /** Keyed hash of the enrolling address. Groups siblings; names nobody. */
          created_ip_hash: row.created_ip_hash,
          client: row.client,
          last_seen_at: row.last_seen_at,
          requests: row.request_count,
          used_today: store.deviceCount(`inst:${row.install_id}`),
          revoked_at: row.revoked_at,
          revoked_reason: row.revoked_reason,
        })),
      };
    },
    {
      query: t.Object({ limit: t.Optional(t.String({ maxLength: 4 })) }),
      detail: {
        tags: [TAG.install],
        summary: "Busiest installs first (operator)",
        description:
          "Ordered by lifetime request count, because an operator opening this is " +
          "looking for whoever is eating the budget, not for a chronology. " +
          "`created_ip_hash` groups installs that enrolled from one address without " +
          "storing the address.",
        ...ADMIN_ONLY,
        responses: {
          200: { description: "`{ counts: { total, revoked }, installs: [...] }`." },
          401: { description: "Admin token missing or wrong." },
          404: { description: "No admin token is configured." },
        },
      },
    }
  );
