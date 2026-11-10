/**
 * The reference as an operator — and as a stranger — meets it.
 *
 * Three things here can be wrong in ways nobody notices until they matter.
 *
 * 1. **It could be on when it should be off.** The document names an anonymous
 *    LLM proxy running on the operator's paid key, so "disabled by default"
 *    is not a preference, it is the control. A default that drifts to on is the
 *    whole risk of this feature shipping.
 *
 * 2. **It could render every request body as `{}`.** The entire argument for
 *    generating the spec from the route definitions is that the shapes come out
 *    real and cannot drift from what the server validates. A generated document
 *    whose bodies are all empty objects is worse than no document, and it fails
 *    silently — the page loads, the sidebar fills, and every endpoint says
 *    nothing. So each POST's body is checked for actual named properties.
 *
 * 3. **The gate could be decoration.** It was, once, for a whole afternoon:
 *    `onRequest` takes no `{ as: "global" }` argument and passing one makes
 *    Elysia read the options object as the handler, which throws
 *    `undefined is not an object` on the first request through the app. A unit
 *    test on `tokenMatches` would have been perfectly green. These go through
 *    `app.handle` instead.
 *
 * Note the host in every Request below: Elysia's fast path locates the pathname
 * by scanning from a fixed offset that assumes `http://localhost`, so a shorter
 * host makes every route in the app 404 and the tests pass vacuously in the one
 * direction that matters.
 *
 * ── Why the filename starts with "reference" and not "openapi" ────────────
 *
 * `bun test` runs every file in ONE process, and `src/config.ts` reads the
 * environment once at import. `tests/quota-middleware.test.ts` pins
 * `GATEWAY_DEVICE_DAILY_LIMIT=3` and friends before its own dynamic imports and
 * depends on being the first file to pull config in — so any config-importing
 * test that sorts before it silently rewrites its limits and takes nine of its
 * assertions down. (That is why `readability-route.test.ts`, which imports the
 * same routes, coexists with it: "re" sorts after "qu".) Named
 * `openapi-reference.test.ts`, this file did exactly that. Renaming is the cheap
 * fix; the real one is for config to stop being a module-level singleton, and
 * that is a bigger change than a docs feature should carry.
 */

// Must be set before `src/config.ts` is evaluated at import time.
process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";

const { createReferenceRoutes, resolveReferenceSettings, referenceBootLine, tokenRequired } =
  await import("../src/openapi/reference.js");
const { chatRoutes } = await import("../src/routes/chat.js");
const { llmRoutes } = await import("../src/routes/llm.js");
const { ttsRoutes } = await import("../src/routes/tts.js");
const { quotaRoutes } = await import("../src/routes/quota.js");
const { markRoutes } = await import("../src/routes/mark.js");
const { prismRoutes } = await import("../src/routes/prism.js");
const { healthRoutes } = await import("../src/routes/health.js");
const { installRoutes } = await import("../src/routes/install.js");

const TOKEN = "0123456789abcdef0123456789abcdef0123456789";

/**
 * The gateway's real route table plus the reference, assembled the way
 * `src/index.ts` assembles it — reference LAST, because the generator reads the
 * app's routes and anything mounted after it is invisible.
 */
function gateway(env: Record<string, string | undefined>) {
  return new Elysia()
    .use(installRoutes)
    .use(chatRoutes)
    .use(llmRoutes)
    .use(ttsRoutes)
    .use(quotaRoutes)
    .use(markRoutes)
    .use(prismRoutes)
    .use(healthRoutes)
    .use(createReferenceRoutes(resolveReferenceSettings(env)));
}

function get(app: ReturnType<typeof gateway>, path: string, headers?: Record<string, string>) {
  return app.handle(new Request(`http://localhost${path}`, headers ? { headers } : undefined));
}

interface Operation {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Record<string, string[]>[];
  requestBody?: { content: Record<string, { schema?: { properties?: Record<string, unknown> } }> };
  responses?: Record<string, unknown>;
}
interface Spec {
  openapi: string;
  info: { title: string; version: string; description?: string };
  paths: Record<string, Record<string, Operation>>;
  components?: { securitySchemes?: Record<string, { description?: string }> };
}

async function spec(env: Record<string, string | undefined> = { GATEWAY_OPENAPI: "1" }): Promise<Spec> {
  const res = await get(gateway(env), "/reference/json");
  expect(res.status).toBe(200);
  return (await res.json()) as Spec;
}

/* ──────────────────────────────────────────────────────────────────────── */

describe("the reference is off unless someone turns it on", () => {
  it("registers nothing at all with no environment set", async () => {
    const app = gateway({});

    // 404, not 403 and not an empty page: the paths do not exist, so the
    // gateway's HTTP surface is byte-for-byte what it was before this feature.
    expect((await get(app, "/reference")).status).toBe(404);
    expect((await get(app, "/reference/json")).status).toBe(404);

    // And nothing else moved.
    expect((await get(app, "/health")).status).toBe(200);
    expect((await get(app, "/v1/quota")).status).toBe(200);
  });

  it("stays off for every spelling of off, and on only for an explicit yes", () => {
    for (const value of [undefined, "", "0", "false", "no", "off", " ", "maybe"]) {
      expect(resolveReferenceSettings({ GATEWAY_OPENAPI: value }).enabled).toBe(false);
    }
    for (const value of ["1", "true", "TRUE", " yes ", "on"]) {
      expect(resolveReferenceSettings({ GATEWAY_OPENAPI: value }).enabled).toBe(true);
    }
  });

  it("refuses to boot when production would publish it unguarded", () => {
    // The deployed gateway is one public origin behind a tunnel, so there
    // "enabled" and "public" are the same thing. An operator who flips the flag
    // to read their own docs must not thereby publish them.
    expect(() =>
      resolveReferenceSettings({ GATEWAY_OPENAPI: "1", NODE_ENV: "production" })
    ).toThrow(/GATEWAY_OPENAPI_TOKEN/);

    // With a token, production is fine.
    expect(() =>
      resolveReferenceSettings({
        GATEWAY_OPENAPI: "1",
        NODE_ENV: "production",
        GATEWAY_OPENAPI_TOKEN: TOKEN,
      })
    ).not.toThrow();

    // And the flag being off means production never consults the token at all.
    expect(() => resolveReferenceSettings({ NODE_ENV: "production" })).not.toThrow();
  });

  it("refuses a token too short to be worth having", () => {
    expect(() =>
      resolveReferenceSettings({ GATEWAY_OPENAPI: "1", GATEWAY_OPENAPI_TOKEN: "hunter2" })
    ).toThrow(/at least 32 characters/);
  });

  it("says in the boot log which posture it ended up in", () => {
    expect(referenceBootLine(resolveReferenceSettings({}))).toContain("disabled");
    // An enabled-but-open reference is the one combination that deserves to be
    // shouted at, because it is legal in dev and a mistake in production.
    expect(referenceBootLine(resolveReferenceSettings({ GATEWAY_OPENAPI: "1" }))).toContain(
      "NO TOKEN"
    );
    expect(
      referenceBootLine(
        resolveReferenceSettings({ GATEWAY_OPENAPI: "1", GATEWAY_OPENAPI_TOKEN: TOKEN })
      )
    ).toContain("token required");
  });
});

describe("the token gate", () => {
  const env = { GATEWAY_OPENAPI: "1", GATEWAY_OPENAPI_TOKEN: TOKEN };

  it("turns away the page and the document alike", async () => {
    const app = gateway(env);
    expect((await get(app, "/reference")).status).toBe(401);
    expect((await get(app, "/reference/json")).status).toBe(401);
    expect((await get(app, "/reference?token=nope")).status).toBe(401);
    expect(
      (await get(app, "/reference/json", { "x-astral-reference-token": "nope" })).status
    ).toBe(401);
  });

  it("accepts the token from a browser, a header, or a bearer", async () => {
    const app = gateway(env);
    expect((await get(app, `/reference?token=${TOKEN}`)).status).toBe(200);
    expect((await get(app, `/reference/json?token=${TOKEN}`)).status).toBe(200);
    expect(
      (await get(app, "/reference/json", { "x-astral-reference-token": TOKEN })).status
    ).toBe(200);
    expect(
      (await get(app, "/reference/json", { authorization: `Bearer ${TOKEN}` })).status
    ).toBe(200);
  });

  it("hands Scalar a spec URL that will get through the gate", async () => {
    // Without this the page renders and stays empty: Scalar fetches the document
    // as a fresh request carrying none of our query string.
    const html = await (await get(gateway(env), `/reference?token=${TOKEN}`)).text();
    expect(html).toContain(`/reference/json?token=${TOKEN}`);
  });

  it("leaves every other route alone", async () => {
    const app = gateway(env);
    // The hook runs before routing on every request in the process, so "it only
    // looks at its own paths" is a claim worth checking rather than assuming.
    expect((await get(app, "/health")).status).toBe(200);
    expect((await get(app, "/v1/quota")).status).toBe(200);
    expect((await get(app, "/v1/tts/voices")).status).toBe(200);
    expect((await get(app, "/referencesomethingelse")).status).toBe(404);
  });

  it("is absent, not permissive, when no token is configured", () => {
    expect(tokenRequired(resolveReferenceSettings({ GATEWAY_OPENAPI: "1" }))).toBe(false);
    expect(tokenRequired(resolveReferenceSettings({}))).toBe(false);
  });
});

describe("the generated document", () => {
  /** Every route the gateway actually serves, as a reader should find it. */
  const EXPECTED = [
    "/health",
    "/v1/install/enroll",
    "/v1/install/refresh",
    "/v1/install/revoke",
    "/v1/install/restore",
    "/v1/install/recent",
    "/v1/chat",
    "/v1/chat/simple",
    "/v1/chat/stream",
    "/v1/chat/providers",
    "/v1/llm",
    "/v1/llm/providers",
    "/v1/llm/models",
    "/v1/quota",
    "/v1/tts",
    "/v1/tts/voices",
    "/v1/uadp/translate",
    "/v1/agent/action",
    "/v1/agent/readability",
    "/v1/agent/chart-modify",
    "/v1/web/search",
    "/v1/mark/resolve",
    "/v1/mark/{key}",
    "/v1/prism/refract",
  ];

  it("describes the whole surface and nothing invented", async () => {
    const paths = Object.keys((await spec()).paths).sort();
    expect(paths).toEqual([...EXPECTED].sort());
  });

  it("does not document itself", async () => {
    const { paths } = await spec();
    expect(paths["/reference"]).toBeUndefined();
    expect(paths["/reference/json"]).toBeUndefined();
  });

  it("renders request bodies as real shapes rather than empty objects", async () => {
    // The failure this exists for: a spec where every `requestBody` is `{}`
    // loads, looks complete, and tells a reader nothing. The property counts
    // below come from the `t.Object(...)` schemas the server validates against,
    // so they move only when the route does.
    const expectedProperties: Record<string, string[]> = {
      "/v1/chat": ["messages", "mode", "provider", "demoMode", "content_language", "refresh_manifest"],
      "/v1/chat/simple": ["messages"],
      "/v1/chat/stream": ["messages"],
      "/v1/llm": ["system", "user", "max_tokens", "temperature", "provider", "model", "tools"],
      "/v1/tts": ["text", "voice", "rate", "pitch"],
      "/v1/uadp/translate": ["service_id", "from", "to", "objects"],
      "/v1/agent/action": ["action", "items", "provider", "custom_prompt", "language"],
      "/v1/agent/readability": ["url", "html"],
      "/v1/agent/chart-modify": ["current_spec", "prompt"],
      "/v1/mark/resolve": ["service_id", "base_url", "mark_path", "hints_version"],
      "/v1/web/search": ["query"],
      "/v1/prism/refract": ["url", "language"],
    };

    const { paths } = await spec();
    for (const [path, fields] of Object.entries(expectedProperties)) {
      const schema = paths[path]?.post?.requestBody?.content["application/json"]?.schema;
      expect(schema?.properties, `${path} has no request body schema`).toBeDefined();
      for (const field of fields) {
        expect(Object.keys(schema!.properties!), `${path} is missing ${field}`).toContain(field);
      }
    }
  });

  it("descends into nested shapes instead of stopping at the top level", async () => {
    // `messages` being present proves little if its items are `{}` — the useful
    // half of this body is the role/content pair inside the array.
    const schema = (await spec()).paths["/v1/chat"].post.requestBody!.content[
      "application/json"
    ].schema as {
      properties: { messages: { items?: { properties?: Record<string, unknown> } } };
    };
    expect(Object.keys(schema.properties.messages.items?.properties ?? {})).toEqual([
      "role",
      "content",
    ]);
  });

  it("gives every operation a summary, a description and a tag", async () => {
    const { paths } = await spec();
    for (const [path, methods] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(methods)) {
        const where = `${method.toUpperCase()} ${path}`;
        expect(op.summary, `${where} has no summary`).toBeTruthy();
        expect(op.description, `${where} has no description`).toBeTruthy();
        expect(op.tags?.length, `${where} has no tag`).toBeGreaterThan(0);
      }
    }
  });
});

describe("the auth posture, stated per route", () => {
  /**
   * The point of the whole exercise. A reference that implies auth where there
   * is none would mislead the operator reading their own docs, which is exactly
   * who needs to know. So the three postures are asserted mechanically:
   *
   *   - `security: []`            — nothing to send; genuinely anonymous.
   *   - `security: [{}, {…}]`     — a credential is accepted; its absence is
   *                                 not an error. The leading `{}` is the part
   *                                 that says so, and dropping it would turn an
   *                                 optional token into a documented lie.
   */
  it("marks the anonymous routes as anonymous", async () => {
    const { paths } = await spec();
    const anonymous: [string, string][] = [
      ["/health", "get"],
      ["/v1/quota", "get"],
      ["/v1/chat/providers", "get"],
      ["/v1/tts/voices", "get"],
      ["/v1/mark/{key}", "get"],
    ];
    for (const [path, method] of anonymous) {
      expect(paths[path][method].security, `${path} should be documented anonymous`).toEqual([]);
    }
  });

  it("documents the optional JWT as optional", async () => {
    const { paths } = await spec();
    for (const path of ["/v1/chat", "/v1/chat/simple", "/v1/chat/stream"]) {
      const security = paths[path].post.security!;
      expect(security[0], `${path} must offer the no-credential alternative`).toEqual({});
      expect(security.some((s) => "userJwt" in s)).toBe(true);
    }
  });

  it("documents the HMAC header as optional too, because it is", async () => {
    // The gate is off when no app key is configured, which is the state of the
    // deployed gateway until the operator sets GATEWAY_API_KEYS. Listing the scheme alone would
    // claim these routes reject unsigned callers; they do not.
    const { paths } = await spec();
    const signed: [string, string][] = [
      ["/v1/llm", "post"],
      ["/v1/llm/providers", "get"],
      ["/v1/llm/models", "get"],
      ["/v1/tts", "post"],
      ["/v1/uadp/translate", "post"],
      ["/v1/agent/action", "post"],
      ["/v1/agent/readability", "post"],
      ["/v1/web/search", "post"],
      ["/v1/mark/resolve", "post"],
      ["/v1/prism/refract", "post"],
    ];
    for (const [path, method] of signed) {
      const security = paths[path][method].security!;
      expect(security[0], `${path} must offer the no-credential alternative`).toEqual({});
      expect(security.some((s) => "gatewaySignature" in s), `${path} must name the HMAC`).toBe(
        true
      );
    }
  });

  it("never calls the signature authentication", async () => {
    const schemes = (await spec()).components!.securitySchemes!;
    const sig = schemes.gatewaySignature.description ?? "";
    expect(sig).toContain("not authentication");
    // The reason it is not authentication has to travel with the claim,
    // otherwise the next reader relitigates it.
    expect(sig).toMatch(/ships inside every distributed Tauri binary/);
    expect(sig).toMatch(/GATEWAY_API_KEY/);
  });

  it("warns, in the document itself, that /v1/llm spends money", async () => {
    const { info, paths } = await spec();
    const llm = paths["/v1/llm"].post.description ?? "";
    expect(llm).toMatch(/spends real money/i);
    // The credential it does carry must be named along with what it is worth.
    expect(llm).toMatch(/X-Astral-Install/);
    expect(info.description).toMatch(/only one that bounds money/i);
  });

  /* ──────────────────────────────────────────────────────────────────────
   * The install credential, described as what it is
   * ────────────────────────────────────────────────────────────────────── */

  it("names the install credential on every paid route", async () => {
    const { paths } = await spec();
    const paid: [string, string][] = [
      ["/v1/llm", "post"],
      ["/v1/chat", "post"],
      ["/v1/chat/simple", "post"],
      ["/v1/chat/stream", "post"],
      ["/v1/tts", "post"],
      ["/v1/uadp/translate", "post"],
      ["/v1/agent/action", "post"],
      ["/v1/agent/chart-modify", "post"],
    ];
    for (const [path, method] of paid) {
      const security = paths[path][method].security!;
      expect(
        security.some((s) => "installCredential" in s),
        `${path} must name the install credential`
      ).toBe(true);
      // The default mode still serves a caller without one, and the document
      // must not claim otherwise while that is true.
      expect(security[0], `${path} must keep the no-credential alternative`).toEqual({});
    }
  });

  it("does not overclaim what enrolment proves", async () => {
    const schemes = (await spec()).components!.securitySchemes!;
    const install = schemes.installCredential.description ?? "";

    // The claim.
    expect(install).toMatch(/issued to itself|the gateway issued/i);
    expect(install).toMatch(/revok/i);
    // The limit, stated in the same breath — this is the sentence that keeps the
    // reference honest for the operator reading it.
    expect(install).toMatch(/does not prove/i);
    expect(install).toMatch(/enrolment is open|can enrol/i);
    // And the price, rather than a vague reassurance.
    expect(install).toMatch(/IP-days/);
  });

  it("marks the operator routes as operator-only, with no anonymous alternative", async () => {
    const { paths } = await spec();
    for (const [path, method] of [
      ["/v1/install/revoke", "post"],
      ["/v1/install/restore", "post"],
      ["/v1/install/recent", "get"],
    ] as [string, string][]) {
      const security = paths[path][method].security!;
      expect(security).toEqual([{ adminToken: [] }]);
    }
  });

  it("says the admin token is real auth, unlike the shipped HMAC", async () => {
    const schemes = (await spec()).components!.securitySchemes!;
    const admin = schemes.adminToken.description ?? "";
    expect(admin).toMatch(/never ships in a client/i);
    expect(admin).toMatch(/404/);
  });

  it("documents enrolment as reachable without a credential", async () => {
    const { paths } = await spec();
    // It cannot be its own prerequisite, and the document should show that.
    expect(paths["/v1/install/enroll"].post.security![0]).toEqual({});
  });
});
