/**
 * The routes that must stay open, asserted as routes rather than inferred.
 *
 * ── Why this file exists ─────────────────────────────────────────────────
 *
 * The install credential is enforced for "every path that can spend money",
 * which is a predicate (`requiresInstallCredential`) rather than a list of
 * routes. A predicate is the right implementation — "may spend money" and "must
 * identify yourself" cannot be allowed to drift apart — but it has one bad
 * property: narrowing it is silent. Nothing errors. The first symptom is a user
 * noticing that branded panels went back to drawing monograms, because
 * `POST /v1/mark/resolve` started answering 401 and the client's fallback is
 * supposed to mean "this service has no mark".
 *
 * `/v1/mark/resolve` is how a service's real logo reaches the client. It fetches
 * one small image, reaches no provider, costs nothing, and the current client
 * calls it with no credential at all. Requiring one there would be a security
 * change that breaks a shipped feature — so the exemption is stated in
 * `middleware/quota.ts` as `OPEN_PATHS` and checked here two ways: against the
 * predicate directly, and by actually sending the anonymous request through the
 * assembled route table in the strictest mode the gateway has.
 *
 * ── The assertion is on the BODY, not only the status ────────────────────
 *
 * Some of these routes can legitimately answer 401 for a reason that is not the
 * install gate: `validateSignature` demands `X-Gateway-Sig` on `/v1/mark/resolve`
 * and `/v1/agent/readability` whenever the operator set `GATEWAY_API_KEY`. So the
 * invariant worth guarding is "the install gate did not refuse this", i.e. the
 * body is never `install_required` or `install_invalid` — which holds under every
 * operator configuration. The status check follows separately, in the
 * configuration the suite actually runs in (no API key — see `tests/setup.ts`).
 *
 * ── Why the file is named `v1-…` ─────────────────────────────────────────
 *
 * `bun test` loads every file into one process in filename order and
 * `src/config.ts` snapshots the environment at import, so the first file to pull
 * config in pins the budget, the daily limit and the metering database for all
 * the others. Named `open-paths.test.ts` this file sorted before
 * `quota-middleware.test.ts` and broke ten of its assertions — measured, not
 * hypothetical. The `v1-` prefix sorts it after every existing suite, and it
 * pins nothing it asserts on. Do not rename it without checking the whole suite.
 */

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";

const { OPEN_PATHS, isMeteredRequest, requiresInstallCredential, quotaGuard } = await import(
  "../src/middleware/quota.js"
);
const { chatRoutes } = await import("../src/routes/chat.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { ttsRoutes } = await import("../src/routes/tts.js");
const { quotaRoutes } = await import("../src/routes/quota.js");
const { markRoutes } = await import("../src/routes/mark.js");
const { healthRoutes } = await import("../src/routes/health.js");
const { installRoutes } = await import("../src/routes/install.js");
const { hmacEnabled } = await import("../src/middleware/gateway-sig.js");

/** Assembled the way `src/index.ts` assembles it, so the hooks compose as they ship. */
const gateway = new Elysia()
  .use(installRoutes)
  .use(chatRoutes)
  .use(llmRoutes)
  .use(ttsRoutes)
  .use(quotaRoutes)
  .use(markRoutes)
  .use(healthRoutes);

/**
 * Every route that must answer an anonymous caller, with a request shaped to
 * reach the handler and stop there — no provider, no socket.
 */
const OPEN_REQUESTS: ReadonlyArray<{ what: string; request: () => Request }> = [
  { what: "GET /health", request: () => new Request("http://localhost/health") },
  { what: "GET /v1/quota", request: () => new Request("http://localhost/v1/quota") },
  {
    what: "GET /v1/chat/providers",
    request: () => new Request("http://localhost/v1/chat/providers"),
  },
  {
    what: "GET /v1/llm/providers",
    request: () => new Request("http://localhost/v1/llm/providers"),
  },
  {
    what: "GET /v1/llm/models",
    request: () => new Request("http://localhost/v1/llm/models?provider=openrouter"),
  },
  { what: "GET /v1/tts/voices", request: () => new Request("http://localhost/v1/tts/voices") },
  {
    // A key that cannot exist: the answer must be "no such mark" (404), never
    // "who are you" — an `<img>` loads this on every paint.
    what: "GET /v1/mark/:key",
    request: () => new Request("http://localhost/v1/mark/nope"),
  },
  {
    // THE REGRESSION THIS FILE IS NAMED FOR. A private base_url is refused by
    // url-guard before any socket opens, which keeps the test off the network
    // while still going through the whole route.
    what: "POST /v1/mark/resolve",
    request: () =>
      new Request("http://localhost/v1/mark/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          service_id: "astral",
          base_url: "https://127.0.0.1",
          mark_path: "/logo.png",
          hints_version: "1.4.0",
        }),
      }),
  },
  {
    // Spends the gateway's network position, not its tokens, and the destination
    // policy in url-guard is what bounds it.
    what: "POST /v1/agent/readability",
    request: () =>
      new Request("http://localhost/v1/agent/readability", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://127.0.0.1/article", html: "<html></html>" }),
      }),
  },
  {
    // The search half of web mode. Sent with an EMPTY body on purpose: the
    // schema refuses it at 422, before the handler and therefore before any
    // DuckDuckGo request, which keeps this assertion off the network while
    // still routing through the whole table. 422 is as good as 200 here — the
    // invariant is that the install gate did not answer.
    what: "POST /v1/web/search",
    request: () =>
      new Request("http://localhost/v1/web/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
  },
  {
    // A credential cannot be its own prerequisite.
    what: "POST /v1/install/enroll",
    request: () =>
      new Request("http://localhost/v1/install/enroll", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
  },
];

/**
 * `POST /v1/install/refresh` is open to the gate and still answers 401 by its own
 * logic — there is nothing to rotate without a credential — so it is excluded
 * here and covered in `v1-install-credential.test.ts` instead. Same for the three
 * admin routes, which answer 404 or 401 by design.
 */

async function body(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { _text: text };
  }
}

/* ────────────────────────────────────────────────────────────────────── */

describe("the open set is stated, not inferred", () => {
  it("names every path the install gate must not touch", () => {
    // Pinned so that adding or removing one is a decision someone has to make
    // here, in words, rather than a side effect of editing a predicate.
    expect([...OPEN_PATHS].sort()).toEqual(
      [
        "/health",
        "/v1/agent/readability",
        "/v1/chat/providers",
        "/v1/install/enroll",
        "/v1/install/refresh",
        "/v1/install/restore",
        "/v1/install/revoke",
        "/v1/llm/providers",
        "/v1/mark/resolve",
        "/v1/prism/refract",
        "/v1/quota",
        "/v1/tts/voices",
        "/v1/web/search",
      ].sort()
    );
  });

  it("asks the same question of money and of identity", () => {
    // Two lists would eventually disagree; this is the guard that they are one.
    expect(requiresInstallCredential).toBe(isMeteredRequest);
  });

  it("exempts every open POST from the credential requirement", () => {
    for (const path of OPEN_PATHS) {
      const request = new Request(`http://localhost${path}`, { method: "POST", body: "{}" });
      expect(requiresInstallCredential(request), `${path} must not require a credential`).toBe(
        false
      );
    }
  });

  it("still requires one on the paid paths, so the exemption is not a hole", () => {
    for (const path of [
      "/v1/llm",
      "/v1/chat",
      "/v1/chat/simple",
      "/v1/chat/stream",
      "/v1/agent/action",
      "/v1/agent/chart-modify",
      "/v1/uadp/translate",
      "/v1/tts",
    ]) {
      const request = new Request(`http://localhost${path}`, { method: "POST", body: "{}" });
      expect(requiresInstallCredential(request), `${path} must require a credential`).toBe(true);
    }
  });

  it("never requires one for a GET, whatever the path", () => {
    for (const path of ["/v1/llm", "/v1/chat", "/health", "/v1/mark/abc"]) {
      expect(requiresInstallCredential(new Request(`http://localhost${path}`))).toBe(false);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────── */

describe("anonymous callers keep working on the open routes", () => {
  /**
   * The strictest posture the gateway has. If an open route is going to be
   * refused for lack of a credential, it is refused here.
   */
  const strict = async (request: Request) => {
    process.env.GATEWAY_INSTALL_MODE = "required";
    try {
      return await gateway.handle(request);
    } finally {
      delete process.env.GATEWAY_INSTALL_MODE;
    }
  };

  for (const { what, request } of OPEN_REQUESTS) {
    it(`${what} is never refused by the install gate`, async () => {
      const res = await strict(request());
      const payload = await body(res);

      // Holds under every operator configuration, including one with
      // GATEWAY_API_KEY set, where some of these legitimately 401 on the HMAC.
      expect(payload.error, `${what} was refused by the install gate`).not.toBe(
        "install_required"
      );
      expect(payload.error, `${what} was refused by the install gate`).not.toBe(
        "install_invalid"
      );
    });

    it(`${what} answers anonymously with no API key configured`, async () => {
      // tests/setup.ts clears GATEWAY_API_KEY, so this is the suite's posture;
      // the guard is here in case someone reintroduces a snapshot of it.
      expect(hmacEnabled()).toBe(false);
      const res = await strict(request());
      expect(res.status, `${what} answered ${res.status}`).not.toBe(401);
    });
  }

  it("answers POST /v1/mark/resolve with a reason, not a refusal to speak", async () => {
    // The specific shape the client depends on: a mark that cannot be fetched is
    // a 200 carrying why, so the renderer can fall back to a monogram knowingly.
    // A 401 here is indistinguishable, to the client, from "this service has no
    // mark" — which is how a security change becomes a visual regression.
    const res = await strict(OPEN_REQUESTS.find((r) => r.what === "POST /v1/mark/resolve")!.request());
    expect(res.status).toBe(200);
    const payload = await body(res);
    // `{ refused: "<reason>" }` — the vocabulary the manifest-time path logs.
    expect(typeof payload.refused).toBe("string");
  });
});
