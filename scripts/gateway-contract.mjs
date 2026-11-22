/**
 * What the gateway must already serve for a desktop build to work.
 *
 * One entry per gateway route the client calls. The *paths* are not written
 * here as a judgement — `scripts/gateway-client-routes.mjs` scans them out of
 * the client and `scripts/gateway-contract.test.ts` fails if this file and that
 * scan disagree. What is written here is the part no scan can know:
 *
 *   `probe`   how the route may be proven to exist **against production**,
 *             without spending the operator's money or metering a user;
 *   `breaks`  the sentence a maintainer needs when the gate stops a release.
 *
 * ## The probes, and why they are shallow on purpose
 *
 * This runs against the live production gateway during a release. So the
 * default probe spends nothing: POST an empty body and let the route's own
 * typebox schema refuse it. Elysia validates before the handler runs, so a
 * route that exists answers `422 {"error":"{ … \"on\": \"body\" … }"}` having
 * contacted no provider, and a route that does not exist answers
 * `404 {"error":"NOT_FOUND"}`. That is the whole distinction the gate needs,
 * and it costs one request and zero tokens.
 *
 * It is also the limit of what this proves. A 422 says "something is mounted
 * here that reads a JSON body" — it does not say the handler is correct, and it
 * cannot, because running these handlers for real means paying a model. The one
 * route probed for real is `/v1/web/search`: a DuckDuckGo fetch, no tokens,
 * nobody's model, and the route whose absence caused this gate to exist. Its
 * answer is checked against the shape `AstralMind::read_web_only` parses, so
 * "the route is there but answers something else" is caught for the one route
 * where catching it is free.
 *
 * Do not add a `call` probe to a route that invokes a model. A release is not
 * entitled to spend the operator's budget to reassure itself.
 */

/* ────────────────────────────────────────────────────────────────────────────
 * Probe kinds
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * POST `{}` (or the route's own `body`) and require a refusal that only a mounted route can produce.
 *
 * Zero cost. Every POST route on the gateway has a `t.Object` body schema with
 * at least one required field, so `{}` cannot reach a handler.
 */
export const REJECTS_EMPTY_BODY = "rejects-empty-body";

/**
 * GET and require 200 plus a named array in the answer.
 *
 * For the listing routes, which reach no provider and are exempt from quota —
 * so the real answer is free and there is no reason to settle for less.
 */
export const LISTS = "lists";

/** A real call whose answer is checked against what the client parses. */
export const CALL = "call";

/* ────────────────────────────────────────────────────────────────────────────
 * The contract
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} ContractRoute
 * @property {string} path
 * @property {"GET"|"POST"} method
 * @property {string} probe
 * @property {string} breaks     What a user loses when this route 404s.
 * @property {string} [key]      `LISTS`: the array key the client reads.
 * @property {unknown} [body]    `CALL`: the request body to send. `REJECTS_EMPTY_BODY`: a body to send
 *   instead of `{}`, for a route where `{}` is a valid request in the current posture.
 * @property {(body: unknown) => string[]} [verify]
 *   `CALL`: the problems with the answer, empty when there are none.
 */

/** @type {ContractRoute[]} */
export const CONTRACT = [
  {
    path: "/v1/install/enroll",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    // NOT `{}`: the enrolment body is optional, so `{}` is a valid enrolment on a
    // gateway that does not gate it and this probe would mint a production
    // install on every release. `public_key` that is not 32 base64url bytes is
    // refused 400 `invalid_public_key` before the per-address and global
    // allowances are touched and before any install row exists (pinned by
    // packages/astral-gateway/tests/v1-install-credential.test.ts).
    // Against a gateway that gates it (the production posture) an unsigned probe
    // is a 401, which the check reads as "mounted, refused before running".
    body: { public_key: "x" },
    breaks:
      "the free tier for every install: with no enrolment there is no install credential, so " +
      "every /v1/llm and /v1/chat call is refused with install_required and BYOK is the only way left",
  },
  {
    path: "/v1/install/refresh",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    // `{}` is safe here: the route has no body schema and reads only the
    // X-Astral-Install credential, which the probe does not send, so it answers
    // 401 and rotates nothing.
    breaks:
      "credential renewal: installs keep working until their token expires (30 days), then " +
      "re-enrol, so the failure is delayed and shows up as a burst of enrolments",
  },
  {
    path: "/v1/web/search",
    method: "POST",
    probe: CALL,
    // The query is deliberately dull and self-identifying: it goes into a
    // DuckDuckGo HTML fetch from the gateway's address once per release, and
    // whoever reads those logs should be able to tell what it was.
    body: { query: "astral release gate probe" },
    verify: verifyWebSearch,
    breaks:
      "every web-mode turn, for every user. The desktop reads a non-2xx here as " +
      "WebSearchFailure::Unreachable and words it to the user as 'nothing was searched' — " +
      "so the symptom is a browser that silently stopped searching the web, with no error " +
      "naming the gateway. This is the route that shipped ahead of its gateway and is the " +
      "reason this gate exists.",
  },
  {
    path: "/v1/chat",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "every agent turn in UADP mode, in both the Rust agent and the webview shell",
  },
  {
    path: "/v1/chat/providers",
    method: "GET",
    probe: LISTS,
    key: "providers",
    breaks: "the provider list in the topbar and the input bar renders empty, so the user cannot see or pick a model",
  },
  {
    path: "/v1/llm",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks:
      "every operator-tier (non-BYOK) completion the Rust agent asks for — routing, grounding and " +
      "synthesis all go through it",
  },
  {
    path: "/v1/reports",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    // `{}` is safe: the body schema (astral-report/1) requires `schema`, `kind`
    // and more, so it is refused 400 before anything is stored.
    breaks:
      "error reports (#94): crashes, abnormal exits and MCP loops stay on the user's machine; " +
      "the desktop keeps them pending and retries on the next launch, so nothing breaks for the user",
  },
  {
    path: "/v1/mark/resolve",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "service brand marks never resolve, so every card renders without the service's identity",
  },
  {
    path: "/v1/uadp/translate",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "the translate action on the content-language badge fails for every object",
  },
  {
    path: "/v1/agent/action",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "every panel action — summarize, compare, join, speech, chart, translate, ask — spawns a panel that then fills with an error",
  },
  {
    path: "/v1/agent/readability",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "reader-view extraction for any page the local Prism path could not parse",
  },
  {
    path: "/v1/prism/refract",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks:
      "nothing visible, by design — the desktop reads a 404 here exactly as it reads " +
      "`ok: false` and derives on the device, so a release against a gateway without it " +
      "would still work. It is required anyway because a route the client calls and the " +
      "release does not check is a route whose quiet failure nobody would ever notice: the " +
      "shared cache would simply never be used.",
  },
  {
    path: "/v1/agent/chart-modify",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "editing a chart by asking for a change in words",
  },
  {
    path: "/v1/tts",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks:
      "read-aloud falls back to the webview's Web Speech voices for everyone — degraded rather than " +
      "dead, but a gateway missing this is an incomplete deploy",
  },
  {
    path: "/v1/tts/voices",
    method: "GET",
    probe: LISTS,
    key: "voices",
    breaks: "the voice picker offers nothing and read-aloud uses whatever the platform defaults to",
  },
];

/* ────────────────────────────────────────────────────────────────────────────
 * CORS preflight
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Headers the desktop webview sends and the gateway's CORS list must allow. A
 * gateway older than the client lacks `x-astral-install-sig` (and the signature
 * headers), so the webview call would fail preflight before it left the machine.
 */
export const PREFLIGHT_HEADERS = ["x-gateway-sig", "x-astral-install", "x-astral-install-sig"];

/** The origin the desktop webview uses on macOS and Linux. */
export const PREFLIGHT_ORIGIN = "tauri://localhost";

/**
 * The problems with a preflight answer's `access-control-allow-headers`, empty
 * when every header the client sends is allowed.
 *
 * @param {string | null | undefined} allowHeaders
 * @returns {string[]}
 */
export function verifyPreflight(allowHeaders) {
  const allowed = new Set(
    String(allowHeaders ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
  if (allowed.has("*")) return [];
  const missing = PREFLIGHT_HEADERS.filter((h) => !allowed.has(h));
  return missing.length === 0
    ? []
    : [`the CORS preflight does not allow ${missing.join(", ")}; the webview would be blocked before the request is sent`];
}

/* ────────────────────────────────────────────────────────────────────────────
 * The one deep check
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * `/v1/web/search`'s answer, read the way the client reads it.
 *
 * The contract both sides hold (mind.rs `WEB_RESULTS_PATH`, chat.ts
 * `/web/search`):
 *
 *   200: { query, searched: true,  items: [uadp:web_result], response_time_ms }
 *   200: { query, searched: false, items: [], error: "search_unavailable" }
 *
 * `searched: false` is NOT a failure here. It is a valid, documented answer
 * meaning the search backend refused the gateway, the client has a sentence for
 * it, and DuckDuckGo blocking one request from one datacentre IP must not be
 * able to block a release — a gate that fails for reasons the release cannot
 * fix is a gate that gets switched off. It is reported as a warning instead.
 *
 * What does fail: a 200 whose shape the client cannot read. That is the "the
 * route exists and answers the wrong thing" case, and it is indistinguishable
 * from a 404 to a user.
 *
 * @param {unknown} body
 * @returns {string[]}
 */
export function verifyWebSearch(body) {
  const problems = [];
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return [`answered ${JSON.stringify(body)?.slice(0, 120)}, which is not a JSON object`];
  }
  const doc = /** @type {Record<string, unknown>} */ (body);

  if (typeof doc.query !== "string" || doc.query.trim() === "") {
    // The client falls back to its own query string, so this alone is survivable
    // — but it means the route is not the route we think it is.
    problems.push(`\`query\` is not a non-empty string (${JSON.stringify(doc.query)})`);
  }
  if (typeof doc.searched !== "boolean") {
    // `read_web_only` treats anything but `true` as "the search did not run",
    // so a missing or stringly-typed `searched` turns every successful search
    // into "nothing was searched" — the exact symptom, from a 200.
    problems.push(
      `\`searched\` is not a boolean (${JSON.stringify(doc.searched)}). The client reads anything ` +
        `but \`true\` as "nothing was searched", so this answers 200 and still shows the failure`
    );
  }
  if (!Array.isArray(doc.items)) {
    problems.push(`\`items\` is not an array (${JSON.stringify(doc.items)})`);
  } else if (doc.searched === true && doc.items.length > 0) {
    // One item is enough: the client drops any item with no `url` and renders
    // the rest as `uadp:web_result`, so those two fields are the contract.
    const first = /** @type {Record<string, unknown>} */ (doc.items[0]);
    if (typeof first?.url !== "string" || first.url.trim() === "") {
      problems.push("the first item has no `url` — the client drops url-less items, so results would vanish");
    }
    if (first?.uadp_type !== "uadp:web_result") {
      problems.push(
        `the first item is \`${JSON.stringify(first?.uadp_type)}\`, not \`uadp:web_result\` — the ` +
          "renderer dispatches on that and would draw the Unknown fallback"
      );
    }
  }
  return problems;
}

/**
 * A warning (not a failure) about an otherwise well-shaped answer.
 *
 * @param {unknown} body
 * @returns {string|null}
 */
export function warnWebSearch(body) {
  const doc = /** @type {Record<string, unknown>} */ (body);
  if (doc && typeof doc === "object" && doc.searched === false) {
    return (
      `the route is deployed and well-shaped, but it answered \`searched: false\`` +
      `${doc.error ? ` (${String(doc.error)})` : ""}. The search backend is refusing the gateway ` +
      "right now; users would see 'nothing was searched' until it recovers. Not blocking the " +
      "release — nothing in this build can fix it."
    );
  }
  return null;
}
