/**
 * The pin that keeps the release gate honest between releases.
 *
 * `scripts/check-gateway-contract.mjs` stops a release when the production
 * gateway cannot serve the build. It can only do that for routes it knows
 * about, so the one thing that must never drift is the list — and a list in a
 * workflow file drifts the moment someone adds a gateway call and does not
 * think about releases, which is every time.
 *
 * So the list is scanned out of the client and held against the contract here.
 * Add `` fetch(`${GATEWAY_URL}/v1/something/new`) `` to the desktop and this
 * file fails until the contract says how to probe it and what breaks without
 * it. That is the whole mechanism; the rest of this file guards the mechanism.
 *
 * Written as `.mjs` rather than `.ts` on purpose: it pins plain Node modules
 * that run in CI with no build step and no `node_modules`, and importing them
 * from TypeScript would mean either a tsconfig that covers `scripts/` or a
 * `@ts-nocheck` at the top. Vitest collects `*.test.mjs` the same as `*.test.ts`.
 */

import { describe, expect, it } from "vitest";

import {
  CALL,
  CONTRACT,
  LISTS,
  PREFLIGHT_HEADERS,
  REJECTS_EMPTY_BODY,
  verifyPreflight,
  verifyWebSearch,
  warnWebSearch,
} from "./gateway-contract.mjs";
import { clientGatewayCalls, clientGatewayPaths, resolveReleaseGatewayBaseUrl } from "./gateway-client-routes.mjs";

describe("the gateway contract describes the client", () => {
  it("declares every gateway route the client calls", () => {
    const declared = CONTRACT.map((route) => route.path).sort();
    const called = clientGatewayPaths();
    const calls = clientGatewayCalls();

    const undeclared = called.filter((path) => !declared.includes(path));
    expect(
      undeclared,
      `These gateway calls exist in the client and nothing in the release checks them:\n` +
        undeclared
          .map((path) => `  ${path}\n` + calls.filter((c) => c.path === path).map((c) => `    ${c.where}`).join("\n"))
          .join("\n") +
        `\nAdd each to CONTRACT in scripts/gateway-contract.mjs with a probe that costs nothing and a ` +
        `\`breaks\` line saying what a user loses when the gateway does not have it. This is exactly how ` +
        `POST /v1/web/search shipped ahead of its gateway and 404'd every web turn.`
    ).toEqual([]);

    const stale = declared.filter((path) => !called.includes(path));
    expect(
      stale,
      `The contract requires ${stale.join(", ")} and no client code calls it any more. Remove the ` +
        `entries — a gate that asks for things nobody needs is a gate people learn to override.`
    ).toEqual([]);
  });

  it("finds calls on both sides of the client, so neither scanner can go quiet", () => {
    // Set equality above passes vacuously if the scan breaks and the contract
    // is emptied to match. These two assertions mean a scanner that stops
    // reading one language fails here instead.
    const calls = clientGatewayCalls();
    expect(
      calls.some((call) => /\.rs:\d+$/.test(call.where)),
      "no gateway call found in Rust"
    ).toBe(true);
    expect(
      calls.some((call) => /\.tsx?:\d+$/.test(call.where)),
      "no gateway call found in the webview"
    ).toBe(true);
    expect(
      clientGatewayPaths(),
      "POST /v1/web/search is the route this gate was built for; the scan must still see it"
    ).toContain("/v1/web/search");
  });

  it("does not read UADP service paths as gateway routes", () => {
    // `format!("{}/uadp/v1/auth/login", base)` contains `/v1/auth/login` and is
    // not a gateway route. If the boundary rule in the scanner regresses, the
    // gate starts requiring routes the gateway never had.
    expect(clientGatewayPaths()).not.toContain("/v1/auth/login");
    expect(clientGatewayPaths()).not.toContain("/v1/auth/register");
  });
});

describe("every declared route can be probed, and cheaply", () => {
  it("names a probe kind and says what breaks", () => {
    for (const route of CONTRACT) {
      expect([REJECTS_EMPTY_BODY, LISTS, CALL], `${route.path} has an unknown probe`).toContain(route.probe);
      expect(["GET", "POST"], `${route.path} has an unsupported method`).toContain(route.method);
      // The failure message is the deliverable. A route with no `breaks` leaves
      // a maintainer reading a 404 with no idea whether it matters.
      expect(route.breaks?.length ?? 0, `${route.path} has no \`breaks\` sentence`).toBeGreaterThan(20);
      if (route.probe === LISTS) expect(typeof route.key, `${route.path} needs a \`key\``).toBe("string");
      if (route.probe === CALL) {
        expect(route.body, `${route.path} needs a \`body\``).toBeTruthy();
        expect(typeof route.verify, `${route.path} needs a \`verify\``).toBe("function");
      }
    }
  });

  it("only calls routes for real that cost the operator nothing", () => {
    // The guard on the operator's bill. This runs against PRODUCTION during a
    // release; a `call` probe on a route that reaches a provider would spend
    // real money and pollute metering on every tag.
    //
    // `/v1/web/search` is one DuckDuckGo HTML fetch and zero tokens, which is
    // precisely why it is the one route probed for real. Anything added here
    // has to be free in the same way, and saying so in this list is how that
    // claim gets reviewed.
    const FREE_TO_CALL = ["/v1/web/search"];
    const called = CONTRACT.filter((route) => route.probe === CALL).map((route) => route.path);
    expect(
      called.filter((path) => !FREE_TO_CALL.includes(path)),
      "A `call` probe runs the route for real against production. Only add one for a route that " +
        "reaches no model: a release is not entitled to spend the operator's budget to reassure itself."
    ).toEqual([]);
  });
});

describe("a release resolves exactly one gateway", () => {
  it("knows which host it must check, and the client halves agree on it", () => {
    const resolved = resolveReleaseGatewayBaseUrl();
    expect(
      resolved.problems,
      `The Rust half and the webview half of a release build would not talk to the same gateway:\n` +
        resolved.problems.map((p) => `  - ${p}`).join("\n")
    ).toEqual([]);
    expect(resolved.baseUrl, "no production gateway URL could be resolved from the client").toMatch(/^https:\/\//);
  });
});

describe("the one deep probe reads /v1/web/search the way the client does", () => {
  const ok = {
    query: "macbook pro reviews",
    searched: true,
    items: [{ uadp_type: "uadp:web_result", url: "https://example.com/a", label: "A" }],
    response_time_ms: 812,
  };

  it("accepts both documented answers", () => {
    expect(verifyWebSearch(ok)).toEqual([]);
    // The gateway's own "the search did not run" answer. Well-shaped, so it
    // passes the gate and raises a warning instead — DuckDuckGo refusing one
    // datacentre IP is not something a release can fix.
    const unavailable = { query: "x", searched: false, items: [], error: "search_unavailable" };
    expect(verifyWebSearch(unavailable)).toEqual([]);
    expect(warnWebSearch(unavailable)).toContain("searched: false");
    expect(warnWebSearch(ok)).toBeNull();
  });

  it("rejects the 200s that behave like a 404", () => {
    // `read_web_only` treats anything but `true` as "nothing was searched", so
    // this is the shape that reproduces the original symptom from a 200.
    expect(verifyWebSearch({ ...ok, searched: "true" }).join(" ")).toContain("`searched` is not a boolean");
    expect(verifyWebSearch({ ...ok, items: { 0: ok.items[0] } }).join(" ")).toContain("`items` is not an array");
    // The client drops items with no `url`: ten of these render as nothing.
    expect(verifyWebSearch({ ...ok, items: [{ uadp_type: "uadp:web_result", label: "A" }] }).join(" ")).toContain("no `url`");
    // The renderer dispatches on `uadp_type` and would draw Unknown.
    expect(verifyWebSearch({ ...ok, items: [{ uadp_type: "uadp:post", url: "https://e.com" }] }).join(" ")).toContain(
      "uadp:web_result"
    );
    expect(verifyWebSearch("<html>502 Bad Gateway</html>").join(" ")).toContain("not a JSON object");
  });
});

describe("the enrolment probe cannot mint an install", () => {
  it("sends a body the gateway refuses before it spends an allowance", () => {
    const enroll = CONTRACT.find((route) => route.path === "/v1/install/enroll");
    // `{}` is a valid enrolment when the gateway does not gate it.
    expect(enroll?.body).toEqual({ public_key: "x" });
  });
});

describe("the CORS preflight assertion", () => {
  it("passes when every client header is allowed, in any case", () => {
    expect(verifyPreflight("Content-Type, Authorization, X-Gateway-Sig, x-astral-install, X-Astral-Install-Sig")).toEqual([]);
    expect(verifyPreflight("*")).toEqual([]);
  });
  it("fails for a gateway older than the client, naming the missing header", () => {
    const old = "Content-Type,Authorization,x-gateway-sig,x-astral-device-id,x-astral-install";
    expect(verifyPreflight(old).join(" ")).toContain("x-astral-install-sig");
    expect(verifyPreflight(null)).toHaveLength(1);
    expect(PREFLIGHT_HEADERS).toContain("x-astral-install-sig");
  });
});
