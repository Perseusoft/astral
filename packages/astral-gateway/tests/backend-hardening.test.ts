/**
 * Regression tests for the 0.2.2 backend hardening (#41, #44): IPv6 bucketing,
 * JWT claims and the trusted tier, single-label hosts, the browser-fallback
 * flag, model allow-listing, error shaping, boot warnings, and the executor's
 * parallel variation lookup.
 */

import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Fill the gaps only; an earlier file may already have frozen config.ts.
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "hardening-suite-secret-0123456789abcdefgh";
if (!process.env.GATEWAY_METERING_DB) {
  process.env.GATEWAY_METERING_DB = join(mkdtempSync(join(tmpdir(), "astral-hard-")), "h.sqlite");
}
process.env.LLM_PROVIDER_CHAIN ??= "";

const { normalizeIp, clientIp } = await import("../src/metering/identity.js");
const { checkIssAud, authMiddleware } = await import("../src/middleware/auth.js");
const { quotaGuard } = await import("../src/middleware/quota.js");
const { isFreeTierRequest } = await import("../src/metering/meter.js");
const { config } = await import("../src/config.js");
const { assertUrlShape, BlockedUrlError } = await import("../src/agent/url-guard.js");
const { browserFallbackEnabled } = await import("../src/agent/browser-pool.js");
const { resolveModel } = await import("../src/llm/providers.js");
const { publicErrorBody } = await import("../src/errors.js");
const { postureWarnings } = await import("../src/security-posture.js");
const { firstNonEmptyInOrder } = await import("../src/agent/first-non-empty.js");
const { getMeteringStore } = await import("../src/metering/meter.js");

describe("IPv6 /64 bucketing", () => {
  it("maps addresses in one /64 to one key", () => {
    expect(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(
      normalizeIp("2001:db8:1:2::1")
    );
    expect(normalizeIp("2001:db8:1:3::1")).not.toBe(normalizeIp("2001:db8:1:2::1"));
  });
  it("leaves IPv4 and mapped addresses alone", () => {
    expect(normalizeIp("203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIp("::ffff:203.0.113.9")).toBe("::ffff:203.0.113.9");
  });
  it("applies to the trusted client address (last XFF hop)", () => {
    const a = clientIp({ "x-forwarded-for": "1.1.1.1, 2001:db8::1" }, "h");
    const b = clientIp({ "x-forwarded-for": "9.9.9.9, 2001:db8::2" }, "h");
    expect(a).toBe(b);
  });
});

describe("JWT iss/aud", () => {
  it("accepts legacy tokens unless required", () => {
    expect(checkIssAud({}, false)).toBe(true);
    expect(checkIssAud({}, true)).toBe(false);
  });
  it("verifies them whenever present", () => {
    expect(checkIssAud({ iss: "astral-sentinel", aud: "astral" }, true, "astral-sentinel", "astral")).toBe(true);
    expect(checkIssAud({ iss: "x", aud: "astral" }, false, "astral-sentinel", "astral")).toBe(false);
    expect(checkIssAud({ iss: "astral-sentinel", aud: "y" }, false, "astral-sentinel", "astral")).toBe(false);
  });
});

describe("a Sentinel JWT alone does not leave the free tier", () => {
  const app = new Elysia()
    .use(authMiddleware)
    .use(quotaGuard)
    .post("/probe", () => ({ freeTier: isFreeTierRequest() }));

  const sign = (userId: string) =>
    new SignJWT({ user_id: userId, scopes: ["sentinel:read"] })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(config.jwtSecret));

  it("is still free tier for an unlisted user, trusted for a listed one", async () => {
    const call = async (token: string) =>
      (await app
        .handle(
          new Request("http://localhost/probe", {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.77" },
          })
        )
        .then((r) => r.json())) as { freeTier: boolean };

    expect((await call(await sign("user-free"))).freeTier).toBe(true);

    config.trustedUserIds.add("user-paid");
    try {
      expect((await call(await sign("user-paid"))).freeTier).toBe(false);
    } finally {
      config.trustedUserIds.delete("user-paid");
    }
  });
});

describe("url-guard single-label hosts", () => {
  it("refuses a bare name", () => {
    expect(() => assertUrlShape("http://intranet/admin")).toThrow(BlockedUrlError);
    expect(() => assertUrlShape("http://redis:6379/")).toThrow(BlockedUrlError);
  });
  it("still accepts a dotted public name and IP literals are judged as before", () => {
    expect(assertUrlShape("https://example.com/a").hostname).toBe("example.com");
    expect(() => assertUrlShape("http://10.0.0.1/")).toThrow(BlockedUrlError);
  });
});

describe("GATEWAY_BROWSER_FALLBACK", () => {
  it("defaults on and turns off with false", () => {
    expect(browserFallbackEnabled({})).toBe(true);
    expect(browserFallbackEnabled({ GATEWAY_BROWSER_FALLBACK: "false" })).toBe(false);
    expect(browserFallbackEnabled({ GATEWAY_BROWSER_FALLBACK: "FALSE" })).toBe(false);
    expect(browserFallbackEnabled({ GATEWAY_BROWSER_FALLBACK: "true" })).toBe(true);
  });
});

describe("/v1/llm model allow-list", () => {
  const p = { id: "ollama", model: "gemma4" };
  it("uses the provider's own model by default and when it is asked for", () => {
    expect(resolveModel(p, undefined, {})).toBe("gemma4");
    expect(resolveModel(p, "gemma4", {})).toBe("gemma4");
  });
  it("ignores an unlisted, malformed or oversized model", () => {
    expect(resolveModel(p, "gpt-4-turbo", {})).toBe("gemma4");
    expect(resolveModel(p, "x; rm -rf", {})).toBe("gemma4");
    expect(resolveModel(p, "a".repeat(101), { GATEWAY_LLM_ALLOWED_MODELS: `ollama:${"a".repeat(101)}` })).toBe("gemma4");
  });
  it("honours a model listed for that provider only", () => {
    const env = { GATEWAY_LLM_ALLOWED_MODELS: "ollama:llama3.2, groq:other" };
    expect(resolveModel(p, "llama3.2", env)).toBe("llama3.2");
    expect(resolveModel(p, "other", env)).toBe("gemma4");
  });
});

describe("error shaping", () => {
  it("hides internals on 5xx and upstream bodies", () => {
    expect(publicErrorBody(new Error("ECONNREFUSED 10.1.2.3"), "UNKNOWN", undefined).body.error).toBe(
      "Internal Server Error"
    );
    const up = publicErrorBody(new Error("[groq] 401: {\"key\":\"gsk_x\"}"), "UNKNOWN", 401);
    expect(up.status).toBe(502);
    expect(JSON.stringify(up.body)).not.toContain("gsk_");
    const down = publicErrorBody(new Error("All LLM providers failed. Last error: ..."), "UNKNOWN", 503);
    expect(down.body.error).toBe("Service temporarily unavailable");
  });
  it("keeps our own 4xx messages", () => {
    expect(publicErrorBody(new Error("Too Many Requests"), "UNKNOWN", 429)).toEqual({
      status: 429,
      body: { error: "Too Many Requests" },
    });
  });
});

describe("boot posture warnings", () => {
  it("warns loudly in production on the permissive defaults", () => {
    const w = postureWarnings({ NODE_ENV: "production" }).join("\n");
    expect(w).toContain("GATEWAY_API_KEYS is unset");
    expect(w).toContain("GATEWAY_INSTALL_MODE=optional");
    expect(w).toContain("GATEWAY_INSTALL_POP=optional");
    expect(w).toContain("JWT_REQUIRE_ISS_AUD");
    expect(w).toContain("GATEWAY_BROWSER_FALLBACK");
  });
  it("warns when the install mode is anything but required", () => {
    const base = {
      NODE_ENV: "production",
      GATEWAY_API_KEYS: `a:${"k".repeat(32)}`,
      GATEWAY_INSTALL_POP: "required",
      JWT_REQUIRE_ISS_AUD: "true",
      GATEWAY_BROWSER_FALLBACK: "false",
    };
    expect(postureWarnings({ ...base, GATEWAY_INSTALL_MODE: "bogus" }).join()).toContain("GATEWAY_INSTALL_MODE=bogus");
    expect(postureWarnings({ ...base, GATEWAY_INSTALL_MODE: "required" })).toEqual([]);
  });
  it("warns for each setting weaker than the target posture", () => {
    const hardened = {
      NODE_ENV: "production",
      GATEWAY_API_KEYS: `a:${"k".repeat(32)}`,
      GATEWAY_SIG_MODE: "required",
      GATEWAY_INSTALL_MODE: "required",
      GATEWAY_INSTALL_POP: "required",
      JWT_REQUIRE_ISS_AUD: "true",
      GATEWAY_BROWSER_FALLBACK: "false",
    };
    expect(postureWarnings(hardened)).toEqual([]);
    expect(postureWarnings({ ...hardened, GATEWAY_API_KEYS: "" }).join()).toContain("GATEWAY_API_KEYS is unset");
    // The legacy single key counts as a key, and says so only through the mode.
    expect(postureWarnings({ ...hardened, GATEWAY_API_KEYS: "", GATEWAY_API_KEY: "k".repeat(32) })).toEqual([]);
    expect(postureWarnings({ ...hardened, GATEWAY_SIG_MODE: "optional" }).join()).toContain("GATEWAY_SIG_MODE=optional");
    expect(postureWarnings({ ...hardened, GATEWAY_INSTALL_MODE: "optional" }).join()).toContain("GATEWAY_INSTALL_MODE=optional");
    expect(postureWarnings({ ...hardened, GATEWAY_INSTALL_POP: "optional" }).join()).toContain("GATEWAY_INSTALL_POP=optional");
    expect(postureWarnings({ ...hardened, GATEWAY_API_KEYS: "short" }).join()).toContain("will not start");
  });
  it("is quiet outside production and when hardened", () => {
    expect(postureWarnings({})).toEqual([]);
    expect(
      postureWarnings({
        NODE_ENV: "production",
        GATEWAY_API_KEYS: `a:${"k".repeat(32)}`,
        GATEWAY_SIG_MODE: "required",
        GATEWAY_INSTALL_POP: "required",
        GATEWAY_INSTALL_MODE: "required",
        JWT_REQUIRE_ISS_AUD: "true",
        GATEWAY_BROWSER_FALLBACK: "false",
      })
    ).toEqual([]);
  });
});

describe("firstNonEmptyInOrder", () => {
  const later = (ms: number, v: string | null) => () => Bun.sleep(ms).then(() => v);
  it("returns by priority, not by completion order", async () => {
    expect(await firstNonEmptyInOrder([later(30, "first"), later(1, "second")])).toBe("first");
  });
  it("skips empty higher-priority results", async () => {
    expect(await firstNonEmptyInOrder([later(1, null), later(5, "second")])).toBe("second");
  });
  it("runs tasks concurrently", async () => {
    const t0 = Date.now();
    await firstNonEmptyInOrder([later(60, null), later(60, null), later(60, null)]);
    expect(Date.now() - t0).toBeLessThan(150);
  });
  it("returns null when nothing has data and tolerates a rejecting task", async () => {
    expect(
      await firstNonEmptyInOrder([() => Promise.reject(new Error("x")), later(1, null)])
    ).toBeNull();
  });
});

describe("tryConsumeDevice transaction", () => {
  it("still counts up to the limit and refuses past it", () => {
    const store = getMeteringStore();
    const key = `test:hard:${Math.random()}`;
    expect(store.tryConsumeDevice(key, 2).ok).toBe(true);
    expect(store.tryConsumeDevice(key, 2).ok).toBe(true);
    const third = store.tryConsumeDevice(key, 2);
    expect(third.ok).toBe(false);
    expect(third.count).toBe(2);
  });
});
