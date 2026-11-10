#!/usr/bin/env node
/**
 * Can the gateway this build will talk to actually serve it?
 *
 * ## The failure this exists for
 *
 * `POST /v1/web/search` was added to the desktop client and to the gateway in
 * one change, and the two halves ship through different pipelines. A desktop
 * build released against a gateway that does not have the route yet 404s on
 * *every* web turn, for every user, and the client words a 404 as "nothing was
 * searched". Nothing in the product says "the gateway is older than me". The
 * only thing that prevented it was the implementing agent writing "the gateway
 * must ship before or with the desktop build" in a report, and somebody reading
 * that sentence at the right moment.
 *
 * This is that sentence as a release gate, in the shape the release manifest
 * validator already established here: refuse to publish rather than publish
 * something broken, and say in the failure what a user would have lost.
 *
 * ## What it does
 *
 *   1. Resolves the gateway base URL **the way a release build resolves it**
 *      (`apps/desktop/.env.production`, else the `DEFAULT_GATEWAY_URL` constant
 *      compiled into the binary) and refuses to guess when the Rust half and
 *      the webview half disagree.
 *   2. Checks `scripts/gateway-contract.mjs` against the gateway calls scanned
 *      out of the client. A client call nobody declared fails here, not only in
 *      `pnpm test`, because the release is the moment it matters.
 *   3. Probes every declared route against that gateway and fails if one is
 *      missing or answers a shape the client cannot read.
 *
 * ## What it does NOT do
 *
 *   - It does not protect a user's **already-installed older build** from a
 *     newer gateway. Nothing in this repository does — see "What this does not
 *     cover" in `RELEASE.md`. The rule that follows is a gateway one: routes
 *     are additive, and an old route stays mounted while builds that call it
 *     are still in the field.
 *   - It does not prove any handler is correct. Most probes prove
 *     only that something is mounted at the path, because proving more means
 *     paying a provider. See `gateway-contract.mjs`.
 *
 * ## Usage
 *
 *   node scripts/check-gateway-contract.mjs
 *   node scripts/check-gateway-contract.mjs --base-url http://localhost:4030
 *   node scripts/check-gateway-contract.mjs --drill    # prove the gate fails
 *
 * `--drill` adds one required route the gateway cannot possibly have. It exists
 * so that a maintainer can watch this gate fail against the real production
 * gateway, on demand, in ten seconds. A gate nobody has seen fail is a gate
 * nobody knows works.
 *
 * Exit 0 = the gateway can serve this build. Exit 1 = do not publish.
 */

import {
  CONTRACT,
  CALL,
  LISTS,
  PREFLIGHT_HEADERS,
  PREFLIGHT_ORIGIN,
  REJECTS_EMPTY_BODY,
  verifyPreflight,
  warnWebSearch,
} from "./gateway-contract.mjs";
import { clientGatewayCalls, clientGatewayPaths, resolveReleaseGatewayBaseUrl } from "./gateway-client-routes.mjs";

const REQUEST_TIMEOUT_MS = 25_000;
/** Network-level retries. A gateway that is *down* must still fail the release. */
const ATTEMPTS = 3;

/** GitHub Actions reads these; a terminal just shows them. */
const problems = [];
const warnings = [];
const fail = (line) => problems.push(line);
const warn = (line) => warnings.push(line);

/* ── argv ──────────────────────────────────────────────────────────────── */

const argv = process.argv.slice(2);
const flag = (name) => {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return null;
  return argv[index + 1] ?? "";
};
const drill = argv.includes("--drill");
const baseUrlOverride = flag("base-url");

/* ── 1. which gateway ──────────────────────────────────────────────────── */

const resolved = resolveReleaseGatewayBaseUrl();
for (const problem of resolved.problems) fail(`gateway URL: ${problem}`);

const baseUrl = (baseUrlOverride || resolved.baseUrl || "").replace(/\/+$/, "");
if (!baseUrl) {
  fail(
    "could not work out which gateway this build will talk to. Nothing can be verified, so nothing " +
      "should be published."
  );
}

console.log("── Gateway contract ──────────────────────────────────────────");
console.log(`gateway   ${baseUrl || "(unresolved)"}`);
console.log(`resolved  ${baseUrlOverride ? "--base-url (override)" : resolved.how}`);
if (drill) console.log("mode      DRILL — one impossible route is required on purpose");
console.log("");

/* ── 2. does the contract still describe the client? ───────────────────── */

const declared = new Set(CONTRACT.map((route) => route.path));
const called = clientGatewayPaths();
const calls = clientGatewayCalls();

for (const path of called) {
  if (declared.has(path)) continue;
  const where = calls.filter((call) => call.path === path).map((call) => call.where);
  fail(
    `the client calls ${path} and scripts/gateway-contract.mjs does not declare it (${where.join(", ")}). ` +
      "A gateway route the release does not check is a route that can be missing in production without " +
      "anyone finding out until a user does. Add it to CONTRACT with a probe that costs nothing and a " +
      "`breaks` line saying what a user loses."
  );
}
for (const path of declared) {
  if (called.includes(path)) continue;
  fail(
    `scripts/gateway-contract.mjs requires ${path} and no client code calls it any more. Remove the ` +
      "entry: a contract that asks for routes nobody needs trains people to ignore it, and it stops " +
      "being evidence of anything."
  );
}

/* ── 3. probe ──────────────────────────────────────────────────────────── */

/** @type {import("./gateway-contract.mjs").ContractRoute[]} */
const toProbe = [...CONTRACT];
if (drill) {
  toProbe.push({
    path: "/v1/drill/route-that-cannot-exist",
    method: "POST",
    probe: REJECTS_EMPTY_BODY,
    breaks: "nothing — this is the --drill route, proving this gate stops a release when one is missing",
  });
}

async function request(url, init) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      lastError = error;
      if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastError;
}

async function readJson(response) {
  const text = await response.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

/**
 * The verdict for one route. `missing` is the one that must stop a release;
 * everything else is either fine or a note for a human.
 */
async function probe(route) {
  const url = `${baseUrl}${route.path}`;
  const init =
    route.method === "GET"
      ? { method: "GET", headers: { accept: "application/json" } }
      : {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(route.body ?? {}),
        };

  let response;
  try {
    response = await request(url, init);
  } catch (error) {
    return {
      ok: false,
      detail: `unreachable after ${ATTEMPTS} attempts: ${error?.message ?? error}`,
      unreachable: true,
    };
  }

  const status = response.status;
  const { json, text } = await readJson(response);

  // A missing route is the whole point, and the gateway is unambiguous about
  // it: Elysia answers `404 {"error":"NOT_FOUND"}` for a path it has not
  // mounted and for a method it has not mounted on that path.
  if (status === 404 || status === 405 || status === 501) {
    return { ok: false, missing: true, detail: `HTTP ${status} ${text.slice(0, 120)}` };
  }
  if (status >= 500) {
    return {
      ok: false,
      detail:
        `HTTP ${status} — the route may be there, but a gateway answering 5xx cannot be verified ` +
        `and should not be released against: ${text.slice(0, 160)}`,
    };
  }

  // Mounted, and refused before the handler: an install credential, the HMAC
  // guard, a quota or the rate limiter answered instead. Existence is what this
  // gate is for and existence is proven, so it passes with a note — including
  // for the deep probe, whose shape check simply cannot run from here.
  //
  // This branch is what keeps the gate alive on the day someone sets
  // GATEWAY_API_KEY: the probes carry no `x-gateway-sig`, so every one of them
  // would start answering 401, and a gate that failed every release at that
  // point would be deleted within the hour.
  if (status === 401 || status === 402 || status === 403 || status === 429) {
    return {
      ok: true,
      softWarn:
        `${route.path} answered HTTP ${status}, so it is mounted, but the gateway refused the probe ` +
        "before running it (auth, HMAC, quota or rate limit). Existence is proven; shape is not.",
      detail: `HTTP ${status} — mounted, refused before validation`,
    };
  }

  if (route.probe === REJECTS_EMPTY_BODY) {
    if (status === 422 || status === 400) {
      const validation = typeof json?.error === "string" && json.error.includes('"on": "body"');
      return {
        ok: true,
        detail: validation
          ? `HTTP ${status}, body validation — mounted, and no provider was contacted`
          : `HTTP ${status} — mounted (refused the empty body, though not with a body-validation error)`,
      };
    }
    if (status >= 200 && status < 300) {
      return {
        ok: true,
        softWarn:
          `${route.path} answered HTTP ${status} to an empty body. This probe is built to be refused by ` +
          "the route's own body schema and to cost nothing; a route that accepts `{}` may have just been " +
          "run for real. Check its schema still requires what the client sends.",
        detail: `HTTP ${status} — mounted, but accepted an empty body`,
      };
    }
    return { ok: true, detail: `HTTP ${status} — mounted` };
  }

  if (route.probe === LISTS) {
    if (status < 200 || status >= 300) {
      return { ok: false, detail: `HTTP ${status}: ${text.slice(0, 160)}` };
    }
    const value = json?.[route.key];
    if (!Array.isArray(value)) {
      return {
        ok: false,
        detail:
          `HTTP 200 but \`${route.key}\` is not an array (${JSON.stringify(value)?.slice(0, 80)}). The ` +
          "client reads exactly that key, so this is a 200 that behaves like a 404.",
      };
    }
    return { ok: true, detail: `HTTP 200, ${value.length} ${route.key}` };
  }

  if (route.probe === CALL) {
    if (status < 200 || status >= 300) {
      return { ok: false, detail: `HTTP ${status}: ${text.slice(0, 160)}` };
    }
    const shapeProblems = route.verify?.(json) ?? [];
    if (shapeProblems.length > 0) {
      return { ok: false, detail: `HTTP 200 with the wrong shape: ${shapeProblems.join("; ")}` };
    }
    const note = route.path === "/v1/web/search" ? warnWebSearch(json) : null;
    return {
      ok: true,
      ...(note ? { softWarn: `${route.path}: ${note}` } : {}),
      detail: `HTTP 200, shape verified (${Array.isArray(json?.items) ? json.items.length : 0} items, searched=${json?.searched})`,
    };
  }

  return { ok: false, detail: `unknown probe kind \`${route.probe}\`` };
}

if (baseUrl) {
  for (const route of toProbe) {
    // Sequential: eleven requests either way, and a readable log in tag order
    // is worth more during a release than two seconds.
    const result = await probe(route);
    console.log(`${result.ok ? "ok    " : "FAIL  "}${route.method.padEnd(4)} ${route.path.padEnd(28)} ${result.detail}`);
    if (result.softWarn) warn(result.softWarn);
    if (result.ok) continue;

    if (result.missing) {
      fail(
        `${baseUrl} does not serve ${route.method} ${route.path} (${result.detail}). ` +
          `What this breaks for users: ${route.breaks} ` +
          "The fix is to deploy the gateway first — run the deploy-gateway workflow, confirm the route " +
          "answers, then re-run this release. Shipping the desktop build ahead of its gateway cannot be " +
          "undone from the gateway side: every installed copy keeps calling a route that is not there."
      );
    } else if (result.unreachable) {
      fail(
        `${baseUrl}${route.path} is unreachable (${result.detail}). A release that cannot reach its own ` +
          "gateway cannot promise anything about it. Check the gateway is up, then re-run."
      );
    } else {
      fail(
        `${baseUrl} serves ${route.method} ${route.path} but not in the shape the client reads ` +
          `(${result.detail}). What this breaks for users: ${route.breaks}`
      );
    }
  }
}

/* ── 4. CORS preflight ─────────────────────────────────────────────────── */

if (baseUrl) {
  try {
    const response = await request(`${baseUrl}/v1/llm`, {
      method: "OPTIONS",
      headers: {
        origin: PREFLIGHT_ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": PREFLIGHT_HEADERS.join(","),
      },
    });
    const problemsFound = verifyPreflight(response.headers.get("access-control-allow-headers"));
    console.log(
      `${problemsFound.length === 0 ? "ok    " : "FAIL  "}OPTIONS /v1/llm                preflight for ${PREFLIGHT_HEADERS.join(", ")}`
    );
    for (const line of problemsFound) {
      fail(
        `${baseUrl}: ${line}. Deploy the gateway first (see "Rollout" in RELEASE.md); a desktop released ` +
          "against a gateway this old cannot call it from the webview."
      );
    }
  } catch (error) {
    fail(`${baseUrl}/v1/llm preflight is unreachable: ${error?.message ?? error}`);
  }
}

/* ── verdict ───────────────────────────────────────────────────────────── */

console.log("");
for (const line of warnings) console.log(`::warning::gateway contract: ${line}`);

if (problems.length > 0) {
  for (const line of problems) console.log(`::error::gateway contract: ${line}`);
  console.log("");
  console.log(
    `Refusing the release: ${problems.length} problem(s) between this build and ${baseUrl || "the gateway"}.`
  );
  process.exit(1);
}

console.log(
  `${toProbe.length} routes checked. ${baseUrl} can serve this build.` +
    (warnings.length > 0 ? ` ${warnings.length} warning(s) above.` : "")
);
