import { afterEach, describe, expect, it } from "bun:test";
import {
  clearModelCatalogCache,
  expireModelCatalogCache,
  isCatalogProvider,
  providerCatalog,
} from "../src/llm/model-catalog.js";

/**
 * Who asks OpenRouter what models exist.
 *
 * It used to be the webview, from the user's own IP, the moment they opened the
 * settings panel — a beacon fired by the act of looking at a menu, aimed at a
 * company most of those users have no account with, and working only for as
 * long as someone else's CORS header stayed permissive. Now the gateway asks and
 * everybody shares the answer.
 *
 * The tests below are about the three ways that could go wrong: fetching a URL
 * somebody else chose, trusting the JSON that comes back, and turning a bad
 * morning at the provider into a settings panel that will not open.
 */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  clearModelCatalogCache();
});

describe("what may be fetched", () => {
  it("knows only the catalogues it has a URL for", () => {
    expect(isCatalogProvider("openrouter")).toBe(true);
    for (const other of ["anthropic", "openai", "groq", "", "../etc"]) {
      expect(isCatalogProvider(other)).toBe(false);
    }
  });

  it("never turns a caller's string into a request", async () => {
    // The closed map is the whole control. A provider id that is not in it must
    // produce a list, not a fetch — otherwise this route is an open relay with
    // a JSON parser attached.
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;

    for (const provider of ["http://169.254.169.254/", "evil", "openrouter.evil.example"]) {
      const catalog = await providerCatalog(provider);
      expect(catalog.models).toEqual([]);
      expect(catalog.live).toBe(false);
    }
    expect(called).toBe(false);
  });
});

describe("the list that comes back", () => {
  function stub(payload: unknown, status = 200) {
    let hits = 0;
    globalThis.fetch = (async (input: any) => {
      hits++;
      expect(String(input)).toBe("https://openrouter.ai/api/v1/models");
      return new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return () => hits;
  }

  it("normalises entries and sorts them", async () => {
    stub({ data: [{ id: "z/model", name: "Zed" }, { id: "a/model", name: "Ay" }] });
    const catalog = await providerCatalog("openrouter");
    expect(catalog.models).toEqual([
      { id: "a/model", name: "Ay" },
      { id: "z/model", name: "Zed" },
    ]);
    expect(catalog.live).toBe(true);
  });

  it("drops entries it cannot use and names the rest after their id", async () => {
    // Third-party JSON that ends up as text in a settings list. An entry with no
    // usable id is dropped rather than repaired, and a missing name becomes the
    // id — never something invented.
    stub({
      data: [
        { id: "ok/model" },
        { id: "", name: "nameless" },
        { name: "no id at all" },
        null,
        "a string",
        { id: "ok/model", name: "duplicate" },
      ],
    });
    const catalog = await providerCatalog("openrouter");
    expect(catalog.models).toEqual([{ id: "ok/model", name: "ok/model" }]);
  });

  it("asks once and serves the cache after that", async () => {
    const hits = stub({ data: [{ id: "a/b", name: "A B" }] });
    await providerCatalog("openrouter");
    await providerCatalog("openrouter");
    await providerCatalog("openrouter");
    expect(hits()).toBe(1);
  });
});

describe("a bad morning upstream", () => {
  it("answers with an empty list rather than throwing", async () => {
    // A settings panel that cannot open because someone else's API is down is a
    // worse failure than a picker with a curated list in it.
    globalThis.fetch = (async () => {
      throw new Error("connection refused");
    }) as typeof fetch;
    const catalog = await providerCatalog("openrouter");
    expect(catalog.models).toEqual([]);
    expect(catalog.live).toBe(false);
  });

  it("keeps serving the last good list when the refetch fails", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: [{ id: "a/b", name: "A B" }] }))) as typeof fetch;
    const good = await providerCatalog("openrouter");
    expect(good.models).toHaveLength(1);

    // The list is now stale and the provider is down — the exact sequence that
    // would otherwise empty a picker the user is looking at.
    expireModelCatalogCache();
    globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;

    const stale = await providerCatalog("openrouter");
    expect(stale.models).toEqual([{ id: "a/b", name: "A B" }]);
    expect(stale.live).toBe(false);
  });
});
