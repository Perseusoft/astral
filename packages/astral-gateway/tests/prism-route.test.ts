/**
 * `/v1/prism/refract` as the desktop meets it, and the one property it exists
 * to hold: nothing behind this route can make a user wait on something that
 * is not there. The desktop tries this BEFORE its own fetch, so a hang here is
 * a hang before the path that already worked — every failure of the service
 * must come back as a fast `ok: false`.
 */

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { describe, expect, it } from "bun:test";

const { refractViaPrismService, PRISM_TIMEOUT_MS } = await import("../src/agent/prism-service.js");
const { prismRoutes } = await import("../src/routes/prism.js");

const objectAnswer = {
  ok: true,
  cached: true,
  age_s: 42,
  object: {
    uadp_type: "uadp:article",
    id: "https://news.example/s",
    ts: 1,
    label: "x",
    ext: {},
    derived: { by: "gateway", from: "https://news.example/s", ts: 1, method: "declared" },
  },
};

function answering(status: number, body: unknown, delayMs = 0) {
  return async (_input: string, init: RequestInit) => {
    if (delayMs) {
      await new Promise((resolve, reject) => {
        const id = setTimeout(resolve, delayMs);
        init.signal?.addEventListener("abort", () => {
          clearTimeout(id);
          reject(new DOMException("The operation timed out.", "TimeoutError"));
        });
      });
    }
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
}

describe("refractViaPrismService", () => {
  it("forwards the answer as it came, URL and language included", async () => {
    let seen: { input: string; body: string } | null = null;
    const fetchImpl = async (input: string, init: RequestInit) => {
      seen = { input, body: String(init.body) };
      return new Response(JSON.stringify(objectAnswer), { status: 200 });
    };
    const out = await refractViaPrismService("https://news.example/s", "es-ES", {
      fetchImpl,
      serviceUrl: "http://astral-prism:47894/",
    });
    expect(out).toEqual(objectAnswer);
    expect(seen!.input).toBe("http://astral-prism:47894/refract");
    expect(JSON.parse(seen!.body)).toEqual({ url: "https://news.example/s", language: "es-ES" });
  });

  it("is `unavailable` when no service is configured, without touching the network", async () => {
    let called = false;
    const out = await refractViaPrismService("https://e.com/", undefined, {
      serviceUrl: "",
      fetchImpl: async () => {
        called = true;
        return new Response("{}");
      },
    });
    expect(out).toMatchObject({ ok: false, reason: "unavailable" });
    expect(called).toBe(false);
  });

  it("is `unavailable` when the service refuses the connection", async () => {
    const out = await refractViaPrismService("https://e.com/", undefined, {
      serviceUrl: "http://127.0.0.1:1",
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(out).toMatchObject({ ok: false, reason: "unavailable" });
    expect((out as { detail: string }).detail).toContain("ECONNREFUSED");
  });

  it("is `unavailable` on a 5xx or an unreadable body, never a thrown error", async () => {
    for (const fetchImpl of [
      answering(502, "bad gateway"),
      answering(200, { not: "an outcome" }),
      async () => new Response("<html>", { status: 200 }),
    ]) {
      const out = await refractViaPrismService("https://e.com/", undefined, { serviceUrl: "http://x", fetchImpl });
      expect(out).toMatchObject({ ok: false, reason: "unavailable" });
    }
  });

  it("gives up in bounded time when the service hangs", async () => {
    const started = Date.now();
    const out = await refractViaPrismService("https://e.com/", undefined, {
      serviceUrl: "http://x",
      fetchImpl: answering(200, objectAnswer, 5_000),
      timeoutMs: 100,
    });
    expect(out).toMatchObject({ ok: false, reason: "unavailable" });
    expect(Date.now() - started).toBeLessThan(2_000);
    // The default leaves the service's own 8 s fetch budget a margin and no more.
    expect(PRISM_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("passes a refusal through with its reason, so the desktop can say which path ran", async () => {
    const refusal = { ok: false, reason: "personal", detail: "query parameter `token` names a secret" };
    const out = await refractViaPrismService("https://e.com/?token=x", undefined, {
      serviceUrl: "http://x",
      fetchImpl: answering(200, refusal),
    });
    expect(out).toEqual(refusal as never);
  });
});

describe("POST /v1/prism/refract", () => {
  it("is mounted, validates its body, and answers 200 ok:false with no service behind it", async () => {
    const empty = await prismRoutes.handle(
      new Request("http://localhost/v1/prism/refract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    );
    expect(empty.status).toBe(422);

    // No PRISM_SERVICE_URL in the test environment: the route exists and says
    // so in the only way the desktop needs — fast, and "do it yourself".
    const started = Date.now();
    const res = await prismRoutes.handle(
      new Request("http://localhost/v1/prism/refract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/story", language: "es" }),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, reason: "unavailable" });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
