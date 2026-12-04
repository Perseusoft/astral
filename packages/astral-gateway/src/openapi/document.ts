/**
 * The parts of the OpenAPI document that cannot be derived from the code.
 *
 * Everything about the SHAPE of a request — fields, types, lengths, which are
 * required — is generated from the `t.Object(...)` schema already attached to
 * each route, so it cannot drift from what the server validates. This file
 * holds only what no schema can state: who this gateway is, which security
 * mechanisms exist, and what each one is actually worth.
 *
 * The per-route prose lives next to each route in `src/routes/*.ts`, in its
 * `detail` block, for the same reason: a description sitting beside the handler
 * it describes stands a chance of being updated with it.
 *
 * ── Why the security schemes are described the way they are ───────────────
 *
 * The gateway's auth posture is NOT uniform, and pretending otherwise is the
 * one failure mode that would make this reference worse than no reference: an
 * operator reading their own docs and concluding a route is protected when it
 * is not. So:
 *
 *   - `installCredential` is issued BY THIS GATEWAY and is the only thing on a
 *     paid route that identifies the caller. It establishes *which install* is
 *     spending, so abuse is bounded per install and revocable. It does not
 *     establish that the caller is Astral — enrolment is open by design, and the
 *     scheme's own description says so and prices it. Whether it is required is
 *     an operator setting (`GATEWAY_INSTALL_MODE`), so routes list both postures.
 *   - `adminToken` is real authentication: the secret lives only on the gateway
 *     host. Routes that need it answer 404 when none is configured.
 *   - `userJwt` is real authentication, and it is OPTIONAL on every route that
 *     accepts it. A request without it is served anonymously.
 *   - `gatewaySignature` is NOT authentication. It is an HMAC over the request
 *     (method, path, time, body hash) with a secret that ships inside every
 *     distributed Tauri binary, so anyone who extracts it from the client holds
 *     the key. It makes a bare URL useless and lets keys rotate per release; it
 *     does not establish who is calling. It is a no-op whenever neither
 *     `GATEWAY_API_KEYS` nor `GATEWAY_API_KEY` is set.
 *   - `deviceId` is a client-supplied identifier used for quota accounting. It
 *     is forgeable by construction and nothing trusts it beyond counting.
 *
 * Each operation therefore declares `security` the OpenAPI way round: a `{}`
 * entry in the list means "no credentials is an accepted alternative", and an
 * empty list means "there is nothing to send". Both are statements of fact,
 * machine-readable, and they come from the same place as the prose.
 */

import type { OpenAPIV3 } from "openapi-types";
import { config } from "../config.js";

/* ────────────────────────────────────────────────────────────────────────
 * Tags — one per functional surface, in the order a reader should meet them
 * ──────────────────────────────────────────────────────────────────────── */

export const TAG = {
  health: "health",
  install: "install",
  chat: "chat",
  llm: "llm",
  agent: "agent",
  language: "language",
  tts: "tts",
  quota: "quota",
  marks: "marks",
  reports: "reports",
  admin: "admin",
} as const;

const tags: OpenAPIV3.TagObject[] = [
  {
    name: TAG.health,
    description: "Liveness. Never rate limited, never metered, no credentials.",
  },
  {
    name: TAG.install,
    description:
      "Enrolment: the gateway issues a credential to an install and can withdraw " +
      "it. Enrolment is open (rate-limited, recorded) because the alternative is " +
      "a signup wall that stops nobody — so this buys attribution and " +
      "revocation, not proof that the caller is Astral.",
  },
  {
    name: TAG.chat,
    description:
      "The agentic loop. A JWT is accepted but never required; without one the " +
      "caller is served on the operator's free tier and counts against it. An " +
      "install credential is required when the operator set " +
      "`GATEWAY_INSTALL_MODE=required`.",
  },
  {
    name: TAG.llm,
    description:
      "Direct LLM proxy over the operator's own provider keys. No user " +
      "authentication; what identifies the caller is the install credential " +
      "(`X-Astral-Install`), which the gateway itself issued and can revoke. " +
      "Alongside it: a per-IP rate limit, a per-install and per-IP daily " +
      "allowance, and the global monthly spend ceiling.",
  },
  {
    name: TAG.agent,
    description:
      "Synthesis and extraction over content the caller supplies. Two of these " +
      "spend the gateway's network position (they fetch a URL the caller names) " +
      "rather than its tokens.",
  },
  {
    name: TAG.language,
    description: "Content-language negotiation and the consent half of translation (§19).",
  },
  { name: TAG.tts, description: "Text-to-speech over Microsoft Edge neural voices." },
  {
    name: TAG.quota,
    description:
      "Where the client stands against its own allowance — and, for the operator " +
      "only, against the monthly budget. Deliberately readable after the budget " +
      "is spent.",
  },
  {
    name: TAG.marks,
    description: "Brand-mark proxy (§20.3): one route resolves a mark, one serves it.",
  },
  {
    name: TAG.reports,
    description:
      "Error reports from installs (astral-report/1). Submitting is signed like " +
      "`/v1/llm`; reading is operator-only behind `GATEWAY_REPORTS_ADMIN_TOKEN` or `GATEWAY_ADMIN_TOKEN`.",
  },
  {
    name: TAG.admin,
    description:
      "Operator-only read routes for the admin panel (grouped error reports, " +
      "active installs by app version and OS family), behind `GATEWAY_ADMIN_TOKEN`. " +
      "No addresses, address hashes, user agents or OS version strings.",
  },
];

/* ────────────────────────────────────────────────────────────────────────
 * Security schemes
 * ──────────────────────────────────────────────────────────────────────── */

const securitySchemes: Record<string, OpenAPIV3.SecuritySchemeObject> = {
  userJwt: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description:
      "HS256 JWT issued by `astral-sentinel`, verified against the shared " +
      "`JWT_SECRET`. **Optional on every route that lists it** — an absent or " +
      "invalid token is not an error, it downgrades the request to anonymous " +
      "(`middleware/auth.ts` returns `{ authenticated: false }` rather than " +
      "rejecting). Presenting a valid one raises the per-minute rate limit and " +
      "takes the request off the free-tier daily allowance; it does not take it " +
      "off the monthly spend ceiling.",
  },
  gatewaySignature: {
    type: "apiKey",
    in: "header",
    name: "X-Gateway-Sig",
    description:
      "`v2.<kid>.<unix_ms>.<hex hmac_sha256(app key for kid, canonical)>`, where " +
      "`canonical` is six LF-joined fields: `astral-gw/2`, the upper-case method, " +
      "the path and query as sent, `unix_ms`, the lower-case hex SHA-256 of the raw " +
      "body bytes, and the install id (empty when the caller has none yet). Accepted " +
      "within 120 seconds of the server clock either way; outside that the answer is " +
      "`401 { error: \"bad_signature\", reason: \"clock_skew\", server_time }`.\n\n" +
      "**This is not authentication.** The signing secret ships inside every " +
      "distributed Tauri binary, so a determined attacker can extract it, and the " +
      "header says nothing about who is calling. What it gives: a bare URL is " +
      "useless, every install is metered and revocable, and the keys rotate per " +
      "release (several `kid`s are accepted at once).\n\n" +
      "It is conditional: with neither `GATEWAY_API_KEYS` nor `GATEWAY_API_KEY` set " +
      "the check is off. With keys it defaults to `required` " +
      "(`GATEWAY_SIG_MODE=optional` lets an absent header pass; a present one must " +
      "always verify).",
  },
  installCredential: {
    type: "apiKey",
    in: "header",
    name: "X-Astral-Install",
    description:
      "HS256 JWT **the gateway issued to itself** at `POST /v1/install/enroll`, " +
      "signed with a key derived from `JWT_SECRET` (`HMAC(JWT_SECRET, " +
      "\"astral-install-credential-v1\")`) so it is neither usable as, nor " +
      "satisfiable by, a Sentinel user JWT. Default lifetime 30 days, rotated at " +
      "`POST /v1/install/refresh`.\n\n" +
      "**What it proves:** that this gateway minted a credential for this install " +
      "id, that the id is not revoked, and therefore which install to charge and " +
      "which one to cut off. Every paid request re-checks the registry, so " +
      "revocation is immediate rather than effective at the next expiry.\n\n" +
      "**What it does not prove:** that the caller is Astral. Enrolment is open — " +
      "limited to `GATEWAY_ENROLL_PER_IP_DAY` per address per UTC day (default 5) " +
      "and `GATEWAY_ENROLL_GLOBAL_DAY` gateway-wide, and recorded against a hash " +
      "of the enrolling address, but open. A determined attacker can enrol; what " +
      "it costs them is proxies and time, on the order of 60 IP-days to exhaust a " +
      "$40 month. This is deliberate: anything shipped inside the client binary " +
      "that claimed to prove \"I am Astral\" would ship to the attacker too.\n\n" +
      "Enforcement depends on `GATEWAY_INSTALL_MODE`: `required` refuses paid " +
      "paths without it, `optional` (the default) honours a valid one and falls " +
      "back to device/IP keying when it is absent — but still refuses one that is " +
      "present and unusable — and `off` ignores it.",
  },
  adminToken: {
    type: "apiKey",
    in: "header",
    name: "X-Astral-Admin-Token",
    description:
      "`GATEWAY_ADMIN_TOKEN`, the operator's own secret. Unlike " +
      "`X-Gateway-Sig` this one never ships in a client binary, so it is real " +
      "authentication. Accepted as `X-Astral-Admin-Token` or as a Bearer token.\n\n" +
      "When no `GATEWAY_ADMIN_TOKEN` is configured the routes that require it " +
      "answer **404**, exactly as an unknown path would, so an operator who never " +
      "set one has published nothing. Revocation is still possible without it, " +
      "via `scripts/install-admin.ts` against the metering database.",
  },
  deviceId: {
    type: "apiKey",
    in: "header",
    name: "X-Astral-Device-Id",
    description:
      "UUID v4 identifying the calling device, used only to count its daily " +
      "free-tier allowance. Client-supplied and therefore forgeable; omitting " +
      "or rotating it falls back to an IP-derived key, so it is not a route to " +
      "unlimited free use. Not a credential and never treated as one — it is " +
      "superseded for metering by `X-Astral-Install` whenever that is present, " +
      "and kept only so clients that predate enrolment keep their own bucket.",
  },
};

/* ────────────────────────────────────────────────────────────────────────
 * Reusable `detail` fragments — the auth posture, stated once each
 * ──────────────────────────────────────────────────────────────────────── */

/** No credential exists for this route. Anyone who can reach it can call it. */
export const ANONYMOUS = {
  security: [] as OpenAPIV3.SecurityRequirementObject[],
} as const;

/**
 * A JWT is accepted; without one the request is served anonymously.
 *
 * The install credential appears here too because these are paid routes: under
 * `GATEWAY_INSTALL_MODE=required` the leading `{}` stops being an accepted
 * alternative. Which of the two postures is live is an operator setting, not a
 * property of the route, so both are listed and the scheme description says
 * which is which.
 */
export const OPTIONAL_JWT = {
  security: [
    {},
    { installCredential: [] },
    { userJwt: [] },
    { userJwt: [], installCredential: [] },
    { userJwt: [], deviceId: [] },
  ] as OpenAPIV3.SecurityRequirementObject[],
} as const;

/**
 * Carries the app signature — a gate, not authentication, and off when the
 * operator configured no app key — and, on the paid routes,
 * the install credential. The leading `{}` is accurate only in the default
 * `optional` mode.
 */
export const SIGNED = {
  security: [
    {},
    { gatewaySignature: [] },
    { installCredential: [] },
    { gatewaySignature: [], installCredential: [] },
  ] as OpenAPIV3.SecurityRequirementObject[],
} as const;

/** Operator-only. There is no anonymous alternative, so no `{}` entry. */
export const ADMIN_ONLY = {
  security: [{ adminToken: [] }] as OpenAPIV3.SecurityRequirementObject[],
} as const;

/* ────────────────────────────────────────────────────────────────────────
 * Reusable responses — the shapes that are genuinely fixed contracts
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * 402 from `middleware/quota.ts`. This body is a contract the desktop client
 * parses, which is why it is written out rather than left as prose.
 */
export const QUOTA_EXHAUSTED: OpenAPIV3.ResponseObject = {
  description:
    "Free-tier allowance is gone — the month's global budget, this install's " +
    "daily count, or this network's daily count. 402 rather than 429 so a client " +
    "can tell \"you are out\" from \"you are too fast\".",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["error", "scope", "message", "byok_hint"],
        properties: {
          error: { type: "string", enum: ["quota_exhausted"] },
          scope: {
            type: "string",
            enum: ["global", "device", "ip"],
            description:
              "`device` covers the per-install and per-device-header allowance (one " +
              "name, because it is the same counter under a different key). `ip` is " +
              "the per-address daily ceiling, which exists so that minting several " +
              "installs behind one address does not multiply the allowance.",
          },
          message: { type: "string" },
          byok_hint: { type: "boolean", enum: [true] },
        },
      },
    },
  },
};

/** 429 from `middleware/rate-limit.ts` (chat surface) or the `/v1/llm` limiter. */
export const RATE_LIMITED: OpenAPIV3.ResponseObject = {
  description:
    "Per-minute ceiling exceeded. The chat surface answers with the body below " +
    "and `X-RateLimit-*` headers; `/v1/llm` answers with the generic " +
    "`{ error }` shape from the root error handler.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: { type: "string" },
          message: { type: "string" },
          retry_after: { type: "integer", description: "Seconds until the window resets." },
        },
      },
    },
  },
};

/**
 * 401 from the install check in `middleware/quota.ts`. Like the 402 above, this
 * body is a contract: the client switches on `error` and on `retry`.
 */
export const INSTALL_REFUSED: OpenAPIV3.ResponseObject = {
  description:
    "No usable install credential. `install_required` means none was sent and " +
    "`GATEWAY_INSTALL_MODE=required`; `install_invalid` means one was sent and is " +
    "not usable, and `reason` says which kind. `retry: \"enrol\"` tells the client " +
    "to enrol once and retry once; `retry: \"never\"` (only for `revoked`) tells it " +
    "to stop and offer BYOK instead. A client that loops on `never` is a bug.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["error", "message", "retry", "enroll"],
        properties: {
          error: { type: "string", enum: ["install_required", "install_invalid"] },
          reason: {
            type: "string",
            enum: ["malformed", "bad_signature", "expired", "wrong_type", "unknown", "revoked"],
            description: "Present on `install_invalid` only.",
          },
          message: { type: "string" },
          retry: { type: "string", enum: ["enrol", "never"] },
          enroll: {
            type: "object",
            required: ["endpoint", "header"],
            properties: {
              endpoint: { type: "string", enum: ["/v1/install/enroll"] },
              header: { type: "string", enum: ["X-Astral-Install"] },
            },
          },
        },
      },
    },
  },
};

/**
 * The 401 a paid route can answer with, which now has two causes.
 *
 * One entry rather than two because HTTP gives a route one 401: the install
 * refusals from `middleware/quota.ts` and the signature refusal from
 * app-signature gate arrive under the same status and a client has to read
 * `error` to tell them apart.
 */
export const PAID_UNAUTHORIZED: OpenAPIV3.ResponseObject = {
  description:
    "Either no usable install credential (`install_required` / `install_invalid`, " +
    "see the `X-Astral-Install` scheme — these carry `retry` and `enroll`), or a " +
    "bad `X-Gateway-Sig` on a gateway that has app keys configured (" +
    "`{ error: \"bad_signature\", reason }`; `clock_skew` also carries `server_time`). Read `error` to tell them apart; only the install refusals are " +
    "actionable, by enrolling.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "string",
            description:
              "`install_required`, `install_invalid`, or a signature message from the " +
              "root error handler.",
          },
          reason: {
            type: "string",
            enum: ["malformed", "bad_signature", "expired", "wrong_type", "unknown", "revoked"],
            description: "`install_invalid` only.",
          },
          message: { type: "string" },
          retry: { type: "string", enum: ["enrol", "never"] },
          enroll: { type: "object", description: "Where and how to enrol." },
        },
      },
    },
  },
};

/** 429 from `POST /v1/install/enroll`. */
export const ENROLL_LIMITED: OpenAPIV3.ResponseObject = {
  description:
    "Enrolment allowance spent: `scope: \"ip\"` for this address's daily share, " +
    "`scope: \"global\"` for the gateway's. Both reset at midnight UTC, which is " +
    "what `retry_after` counts down to. The client must not retry in a loop — the " +
    "honest answer to the user is BYOK.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["error", "scope", "message", "retry_after"],
        properties: {
          error: { type: "string", enum: ["enroll_rate_limited"] },
          scope: { type: "string", enum: ["ip", "global"] },
          message: { type: "string" },
          retry_after: { type: "integer", description: "Seconds until midnight UTC." },
        },
      },
    },
  },
};

/** 401 from the app-signature gate, reachable only when app keys are configured. */
export const BAD_SIGNATURE: OpenAPIV3.ResponseObject = {
  description:
    "`X-Gateway-Sig` missing, malformed, from an unknown `kid`, outside the " +
    "120 s clock window (`reason: clock_skew`, with `server_time` in unix ms so the " +
    "client can retry once on a corrected clock) or not matching. Unreachable on a " +
    "gateway with no app key configured.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: { type: "string" },
          reason: { type: "string", enum: ["missing", "malformed", "unknown_kid", "mismatch", "clock_skew"] },
          server_time: { type: "integer" },
        },
      },
    },
  },
};

/** The root `onError` shape, which every unhandled failure collapses to. */
export const INTERNAL_ERROR: OpenAPIV3.ResponseObject = {
  description: "Unhandled failure. The root error handler returns `{ error: message }`.",
  content: {
    "application/json": {
      schema: { type: "object", properties: { error: { type: "string" } } },
    },
  },
};

/**
 * Server-sent events. No schema: the body is a token stream, and the event
 * framing is whatever the provider adapter emits.
 */
export function sseResponse(description: string): OpenAPIV3.ResponseObject {
  return { description, content: { "text/event-stream": {} } };
}

/* ────────────────────────────────────────────────────────────────────────
 * The document
 * ──────────────────────────────────────────────────────────────────────── */

const DESCRIPTION = `
Internal HTTP reference for **astral-gateway** — the agent runtime and LLM
proxy the Astral desktop client talks to.

This page is generated from the Elysia route definitions, so every request
shape below is the shape the server validates. Where a route accepts an
unconstrained value you will see an empty schema: that is the truth about the
route, not a gap in the document.

## Read the auth posture per route, not once

There is no single answer. Six mechanisms appear, and they are worth very
different amounts:

| Mechanism | What it is | Where |
|---|---|---|
| \`X-Astral-Install\` | A credential **this gateway issued** at \`/v1/install/enroll\`. Identifies which install to charge and which one to revoke. Does **not** prove the caller is Astral — enrolment is open | every paid path, and the fetch-bearing \`/v1/agent/readability\`, \`/v1/mark/resolve\`, \`/v1/web/search\` and \`/v1/prism/refract\` (which spend no paid request but are rate-bounded per install); enforced per \`GATEWAY_INSTALL_MODE\` |
| \`Authorization: Bearer <jwt>\` | Real user auth, and **optional** — no token means anonymous, not rejected | the \`/v1/chat\` surface |
| \`X-Astral-Admin-Token\` | The operator's own secret, never shipped in a client — real auth | revoke, restore, recent, and the money figures in \`/v1/quota\` |
| \`X-Gateway-Sig\` | A signature over method, path, time and body hash with an app key compiled into Astral builds. A gate, **not auth** — a key in a binary can be extracted; it makes a bare URL useless and rotates per release. Skipped entirely when no app key is configured | the cost- and fetch-bearing POSTs, and enrolment |
| \`X-Astral-Install-Sig\` | Ed25519 proof that the caller holds the private key of the install its token names (enrolled as \`public_key\`). Enforced for any install that has a key, and for all paid calls under \`GATEWAY_INSTALL_POP=required\` | the paid paths and \`/v1/install/refresh\` |
| nothing | genuinely anonymous | \`/health\`, \`/v1/quota\` (redacted), the listing GETs, \`GET /v1/mark/{key}\` |

## What limits spend, and what identity did and did not buy

Identity is new here and its claim is narrow: **every call that spends money is
attributable to an install the gateway enrolled, and can be cut off on its own.**
Before this, \`POST /v1/llm\` and \`POST /v1/agent/chart-modify\` answered a POST
with no headers at all, and abuse was anonymous and therefore unstoppable short
of lowering the ceiling for everybody.

What it is **not** is proof of who is calling. Enrolment takes one unauthenticated
POST. It is limited to \`GATEWAY_ENROLL_PER_IP_DAY\` installs per address per UTC
day (default 5) and \`GATEWAY_ENROLL_GLOBAL_DAY\` gateway-wide, and each
enrolment is recorded against a keyed hash of its address — but a determined
attacker with a proxy pool can enrol, and the honest price of exhausting a $40
month is on the order of 60 IP-days. Nothing in this gateway can do better while
the client is software a stranger can download: a secret shipped in the binary
proves nothing about who holds it.

So the controls, in the order a request meets them:

1. the install credential (\`GATEWAY_INSTALL_MODE\`), which decides **whose**
   allowance is being spent and whether that install is still welcome,
2. a per-IP request limit per minute (\`GATEWAY_LLM_RATE_LIMIT\`, default 20),
3. a per-install daily allowance (\`GATEWAY_DEVICE_DAILY_LIMIT\`, default 20) and
   a per-address daily ceiling (\`GATEWAY_IP_DAILY_LIMIT\`, default 60) charged
   together, so extra installs behind one address do not multiply the allowance,
4. a hard monthly dollar ceiling (\`GATEWAY_MONTHLY_BUDGET_USD\`, default 40),
   charged pessimistically at admission and reconciled at settle.

Item 4 is still the only one that bounds money. Items 2 and 3 bound rate, and
item 1 bounds *who*.

## Why this page is off by default

Because of the paragraphs above, and because \`GATEWAY_INSTALL_MODE\` defaults to
\`optional\` — which means an absent credential is still served while the desktop
client catches up. A published description of a paid proxy, and of exactly how to
enrol for it, is an invitation. So the reference is served only when
\`GATEWAY_OPENAPI=1\`, and in production only when \`GATEWAY_OPENAPI_TOKEN\` is
also set — enabling it there without a token is a boot failure, not a warning.
`.trim();

export const openapiDocumentation = {
  info: {
    title: "astral-gateway",
    version: config.version,
    description: DESCRIPTION,
  },
  servers: [
    ...(config.publicUrl ? [{ url: config.publicUrl, description: "This deployment" }] : []),
    { url: `http://localhost:${config.port}`, description: "Local dev" },
  ],
  tags,
  components: { securitySchemes },
} satisfies Partial<OpenAPIV3.Document>;
