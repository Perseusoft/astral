/**
 * The Scalar API reference — off unless an operator turns it on, deliberately.
 *
 * ── Why this is not simply mounted ────────────────────────────────────────
 *
 * `POST /v1/llm` and `POST /v1/agent/chart-modify` reach a paid LLM provider on
 * the operator's own key. They now require an install credential the gateway
 * issued — but only when the operator set `GATEWAY_INSTALL_MODE=required`, and
 * the default is `optional` so a client predating enrolment keeps working. Even
 * at `required`, enrolment is one open POST: the credential makes spend
 * attributable and revocable, it does not make it unreachable.
 *
 * So the free tier is still a free tier, and it is survivable partly because
 * finding it takes effort. A rendered reference removes the effort: it names the
 * routes, the exact body shapes, the field limits, the enrolment endpoint, and
 * states in the open what each control is worth. Publishing that by default
 * would be handing out a map to someone else's wallet, so:
 *
 *   - `GATEWAY_OPENAPI` unset (the default) ⇒ the routes do not exist. Not 403,
 *     not an empty page: nothing is registered, so the paths 404 like any other
 *     unknown path and the gateway's HTTP surface is unchanged.
 *   - `GATEWAY_OPENAPI=1` ⇒ served at `GATEWAY_OPENAPI_PATH` (default
 *     `/reference`), with the spec JSON one level below it.
 *   - `GATEWAY_OPENAPI_TOKEN` ⇒ when set, every request for the page or the
 *     spec must carry it. **Required in production**: enabling the reference
 *     with `NODE_ENV=production` and no token throws at boot rather than
 *     quietly serving it to the internet. The deployed gateway sits behind a
 *     tunnel on a single public origin, so there "enabled" and "public" are the
 *     same thing, and a flag by itself would be a weaker control than it looks.
 *
 * ── How the page reaches its own spec ────────────────────────────────────
 *
 * Scalar is a browser page that then fetches the document itself, and that
 * fetch carries no query string of ours — so a token accepted only as `?token=`
 * would render the page and leave it empty. The spec URL handed to Scalar
 * therefore carries the token already, which is sound because the page is only
 * ever served to a caller that proved it holds the token in the first place.
 *
 * `embedSpec` would avoid the second request entirely, and it is a trap: the
 * plugin inlines the document into a single-quoted HTML attribute via
 * `JSON.stringify`, which does not escape apostrophes. The prose in this
 * document is full of them, so that path breaks the page (and worse) on the
 * first possessive. It stays off.
 */

import { Elysia } from "elysia";
import { openapi } from "@elysiajs/openapi";
import { openapiDocumentation } from "./document.js";

/**
 * Scalar's bundle version, pinned.
 *
 * `latest` means the page changes under the operator without anyone deciding so,
 * and a third-party CDN tag is not something to leave floating in a tool whose
 * whole job is to describe an attack surface accurately.
 */
const SCALAR_VERSION = "1.72.4";

export interface ReferenceSettings {
  /** Serve the reference at all. False is the default and means "no routes". */
  enabled: boolean;
  /** Path of the Scalar page. Always starts with `/`, never ends with one. */
  path: string;
  /** Path of the raw OpenAPI document. Always `${path}/json`. */
  specPath: string;
  /** The token the gate demands, or `""` for "no gate". */
  token: string;
}

/** Shorthand: is there actually a token in front of the page? */
export function tokenRequired(settings: ReferenceSettings): boolean {
  return settings.enabled && settings.token.length > 0;
}

function truthy(value: string | undefined): boolean {
  if (!value) return false;
  const v = value.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

/**
 * Read the reference's configuration out of an environment, refusing the
 * combinations that would publish it by accident.
 *
 * Takes the environment as an argument rather than reaching for `process.env`
 * so the refusals above are testable in-process — a boot-time throw that no
 * test can reach is a boot-time throw nobody will notice breaking.
 */
export function resolveReferenceSettings(
  env: Record<string, string | undefined>
): ReferenceSettings {
  const enabled = truthy(env.GATEWAY_OPENAPI);

  const rawPath = (env.GATEWAY_OPENAPI_PATH ?? "/reference").trim().replace(/\/+$/, "");
  const path = !rawPath ? "/reference" : rawPath.startsWith("/") ? rawPath : `/${rawPath}`;

  const token = (env.GATEWAY_OPENAPI_TOKEN ?? "").trim();

  if (enabled && token && token.length < 32) {
    throw new Error("GATEWAY_OPENAPI_TOKEN, when set, must be at least 32 characters");
  }

  if (enabled && env.NODE_ENV === "production" && !token) {
    throw new Error(
      "GATEWAY_OPENAPI=1 in production requires GATEWAY_OPENAPI_TOKEN (32+ chars). " +
        "The reference describes a paid LLM proxy on your own provider key, and the "
        + "one open endpoint that enrols for it; " +
        "it must not be readable by whoever finds the URL. Generate one with: " +
        "node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
    );
  }

  return { enabled, path, specPath: `${path}/json`, token };
}

/* ────────────────────────────────────────────────────────────────────────
 * The gate
 * ──────────────────────────────────────────────────────────────────────── */

/** Constant-time comparison so the token cannot be probed a character at a time. */
function tokenMatches(candidate: string | undefined, expected: string): boolean {
  if (!candidate || candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Pull the token out of wherever the caller put it: `?token=` is what an
 * operator types into a browser, the two header forms are what a script sends.
 */
function presentedToken(request: Request, url: URL): string | undefined {
  const fromQuery = url.searchParams.get("token");
  if (fromQuery) return fromQuery;

  const header = request.headers.get("x-astral-reference-token");
  if (header) return header.trim();

  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7).trim();

  return undefined;
}

/**
 * The 401 a reference request without a token gets.
 *
 * Deliberately terse and deliberately not a login form. Whoever is meant to
 * read this page already has the token; whoever is guessing learns only that
 * something is here, which they knew from the URL they typed.
 */
function unauthorized(): Response {
  return new Response(
    JSON.stringify({
      error: "unauthorized",
      message:
        "This API reference is gated. Pass GATEWAY_OPENAPI_TOKEN as ?token=…, " +
        "as an Authorization: Bearer header, or as X-Astral-Reference-Token.",
    }),
    { status: 401, headers: { "content-type": "application/json" } }
  );
}

/**
 * `onRequest`, not `onBeforeHandle` — it runs before routing, so one hook covers
 * both of the plugin's routes without reaching inside it, and a request that
 * fails the check never reaches a handler.
 *
 * Note the absence of the `{ as: "global" }` that `middleware/quota.ts` insists
 * on: `onRequest` takes no scope argument, because it fires before routing and
 * is therefore global by construction. Passing one is not a no-op — Elysia reads
 * the first argument as the handler and the request lifecycle throws
 * `undefined is not an object` on the first call. There is a test below that
 * exercises the gate end to end, so a future edit that reintroduces it fails
 * loudly instead of at the first visit.
 *
 * Every path that is not the reference's own returns immediately, so this costs
 * the rest of the surface one string comparison.
 */
function referenceGate(settings: ReferenceSettings): Elysia {
  const prefix = `${settings.path}/`;
  return new Elysia({ name: "gateway-reference-gate" }).onRequest(
    ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname !== settings.path && !url.pathname.startsWith(prefix)) return;
      if (!tokenMatches(presentedToken(request, url), settings.token)) return unauthorized();
    }
    // Widened deliberately. Returning a `Response` from `onRequest` is how a
    // short-circuit is expressed, and Elysia records it in the instance's
    // response type — which makes the narrow generic incomparable to the bare
    // `Elysia` this function promises. Nothing downstream reads that type.
  ) as unknown as Elysia;
}

/* ────────────────────────────────────────────────────────────────────────
 * The plugin
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * Mount into the app AFTER every route it should describe — the generator reads
 * the app's route table, so anything registered later is invisible to it.
 *
 * When disabled this is an empty Elysia instance: no routes, no gate, no hooks,
 * and the generator never runs.
 */
export function createReferenceRoutes(settings: ReferenceSettings): Elysia {
  if (!settings.enabled) return new Elysia({ name: "gateway-reference" });

  const app = new Elysia({ name: "gateway-reference" });
  if (tokenRequired(settings)) app.use(referenceGate(settings));

  return app.use(
    openapi({
      path: settings.path,
      specPath: settings.specPath,
      provider: "scalar",
      documentation: openapiDocumentation,
      exclude: {
        // The reference does not document itself. Its own two routes carry no
        // schema and would appear as two undescribed GETs — noise at best.
        paths: [settings.path, settings.specPath],
        methods: ["OPTIONS", "HEAD"],
      },
      scalar: {
        // The plugin spreads this config AFTER its own defaults, so `url`
        // overrides the relative spec path it would otherwise use. The token has
        // to be in there: the browser's fetch of the document is a fresh request
        // and the gate will ask it for one.
        url: tokenRequired(settings)
          ? `${settings.specPath}?token=${encodeURIComponent(settings.token)}`
          : settings.specPath,
        version: SCALAR_VERSION,
      },
    })
  ) as unknown as Elysia;
}

/** What the running process decided, read once at import. */
export const referenceSettings = resolveReferenceSettings(process.env);

/** The plugin index.ts mounts last. */
export const referenceRoutes = createReferenceRoutes(referenceSettings);

/** One line for the boot banner, so the posture is visible in the log. */
export function referenceBootLine(settings: ReferenceSettings = referenceSettings): string {
  if (!settings.enabled) {
    return "[openapi] reference disabled — set GATEWAY_OPENAPI=1 to serve it";
  }
  return (
    `[openapi] reference at ${settings.path} · spec at ${settings.specPath} · ` +
    (tokenRequired(settings)
      ? "token required"
      : "NO TOKEN — anyone who can reach this port can read it")
  );
}
