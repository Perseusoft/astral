import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clearServiceManifestCache,
  manifestContentLanguages,
  manifestI18n,
  manifestNavigation,
  manifestRendering,
  manifestSurface,
  serviceManifest,
} from "../src/agent/service-manifest.js";
import { readLanguages } from "../src/agent/service-languages.js";

/**
 * What a service says about its own shape, on the browser path.
 *
 * The client half of §18 has been finished for a while and has had nothing to
 * read: `/v1/chat` forwarded `publisher` from the manifest and dropped the three
 * blocks the navigation menu actually needs, so every menu fell back to the
 * `links` a response happened to carry — ten flat destinations with labels
 * derived from slugs, where the manifest has eleven grouped under two headings
 * with the publisher's own words in the reader's language.
 *
 * These tests are about the three ways forwarding them could still be wrong:
 * changing what the service said, inventing something it did not say, and
 * sending "nothing" in a spelling the client reads as "something".
 */

const repoRoot = join(import.meta.dir, "../../..");
const landingManifest = JSON.parse(
  readFileSync(join(repoRoot, "apps/landing/public/.well-known/uadp.json"), "utf8"),
) as Record<string, unknown>;

afterEach(() => clearServiceManifestCache());

describe("the map that travels", () => {
  it("forwards the real manifest's navigation block byte for byte", () => {
    // Verbatim on purpose. `NavigationSchema` on the client is the authority on
    // whether a tree is a tree — it refuses cycles, unknown parents and orphans,
    // all or nothing — and a gateway that pre-filtered would either duplicate
    // that judgement or quietly disagree with it.
    expect(manifestNavigation(landingManifest)).toBe(landingManifest.navigation);
  });

  it("forwards the i18n overlay, which is what puts the menu in the reader's language", () => {
    // Without it the menu says "use-cases"; with it, "Casos de uso" — the
    // publisher's own word, not a machine translation and not a title-cased slug.
    const overlay = manifestI18n(landingManifest) as Record<string, any>;
    expect(overlay).toBe(landingManifest.i18n as Record<string, unknown>);
    expect(overlay.es.navigation["use-cases"].label).toBe("Casos de uso");
  });

  it("forwards languages.content as the declaration it is", () => {
    expect(manifestContentLanguages(landingManifest)).toEqual(["en"]);
  });

  it("forwards ai_hints.rendering, which is the block a theme lives in", () => {
    // Verbatim, and for the same reason as navigation: `ServiceThemeSchema` in
    // the renderer refuses a theme whole on one bad value, and a gateway that
    // pre-digested it here could only restate that judgement or disagree with
    // it — invisibly, from both ends.
    const rendering = manifestRendering(landingManifest) as Record<string, unknown>;
    expect(rendering).toBe((landingManifest.ai_hints as Record<string, unknown>).rendering);
    expect(rendering.theme).toBeDefined();
  });

  it("sends `rendering` and not the whole of `ai_hints`", () => {
    // `description` and `key_concepts` are prose the publisher wrote for a
    // MODEL to read inside a prompt. Nothing downstream renders them, so
    // forwarding them would put untrimmed service-controlled text in the
    // client's store purely because it shared a parent key. The narrowest block
    // that makes the feature work is the block that travels.
    const hints = landingManifest.ai_hints as Record<string, unknown>;
    expect(Object.keys(hints)).toContain("key_concepts");
    const surface = manifestSurface(landingManifest) as Record<string, unknown>;
    expect(surface.rendering).not.toBe(hints);
    expect(Object.keys(surface.rendering as object)).not.toContain("key_concepts");
  });

  it("puts all four on one object under the names the client reads", () => {
    // The wire names are not this module's to choose. The client reads
    // `navigation`, `i18n`, `content_languages` and `rendering`, and the Rust
    // agent sends the same facts; a fifth spelling on a third transport is how
    // a finished feature goes quietly inert.
    expect(Object.keys(manifestSurface(landingManifest)).sort()).toEqual([
      "content_languages",
      "i18n",
      "navigation",
      "rendering",
    ]);
  });
});

describe("saying nothing", () => {
  it("omits a block the service did not publish, rather than sending null", () => {
    for (const manifest of [null, {}, { navigation: null }, { navigation: [] }, { navigation: "x" }]) {
      expect(manifestNavigation(manifest as Record<string, unknown> | null)).toBeUndefined();
    }
  });

  it("treats an empty object as nothing", () => {
    // The client distinguishes "declares no navigation" from "says nothing about
    // navigation". A `{}` forwarded as a value would make the first claim on
    // behalf of a service that made neither.
    expect(manifestNavigation({ navigation: {} })).toBeUndefined();
    expect(manifestI18n({ i18n: {} })).toBeUndefined();
    expect(manifestRendering({ ai_hints: { rendering: {} } })).toBeUndefined();
    expect(manifestSurface({ navigation: {}, i18n: {}, ai_hints: { rendering: {} } })).toEqual({});
  });

  it("omits rendering for a service that declared no hints at all", () => {
    for (const manifest of [
      null,
      {},
      { ai_hints: {} },
      { ai_hints: null },
      { ai_hints: "theme" },
      { ai_hints: { rendering: null } },
      { ai_hints: { rendering: [] } },
      { ai_hints: { rendering: "card" } },
      // `rendering` at the top level is not where the block lives, and reading
      // it there would let a manifest paint a panel from a key §17 never
      // defined.
      { rendering: { theme: { palette: {} } } },
    ]) {
      expect(manifestRendering(manifest as Record<string, unknown> | null)).toBeUndefined();
    }
  });

  it("never invents a content language for a service that declared none", () => {
    // The §19.11 assumption — `content = [default]` — is right where it lives,
    // because negotiation has to send something. Here it would arrive as a
    // DECLARATION and become a "this page is only in English" mark on every page
    // of a service that never said so.
    for (const manifest of [
      null,
      {},
      { languages: {} },
      { languages: { default: "en" } },
      { languages: { content: [] } },
      { languages: { content: "en" } },
      { ai_hints: { language: "es" } },
    ]) {
      expect(manifestContentLanguages(manifest as Record<string, unknown> | null)).toBeUndefined();
    }
  });

  it("forwards nothing from a block the gateway itself refused", () => {
    // The one that would have shipped a lie. `LanguagesSchema` is
    // all-or-nothing, and `readLanguages` falls back to the §19.11 assumption
    // for every block below — so the gateway goes on to request `en` and only
    // `en`. Forwarding `content` anyway would mark a node available in Spanish
    // that nothing will ever ask for: a menu offering a door the transport
    // underneath it will not open.
    const refused = [
      // No `default` and no `negotiation` — the block never parsed.
      { languages: { content: ["en", "es"] } },
      // `default` is not one of the languages it claims to serve.
      { languages: { default: "fr", content: ["en", "es"], negotiation: "accept_language" } },
      // A repeated tag, which §19 refuses outright.
      { languages: { default: "en", content: ["en", "en"], negotiation: "accept_language" } },
      // A tag that is not a tag drags the whole block down with it, exactly as
      // it does for negotiation. Salvaging the good half here would mean the
      // menu and the fetch disagree about the same service.
      { languages: { default: "en", content: ["en", "Español"], negotiation: "accept_language" } },
    ];
    for (const manifest of refused) {
      expect(manifestContentLanguages(manifest as Record<string, unknown>)).toBeUndefined();
      // And the key is left off the surface entirely, not sent empty.
      expect(manifestSurface(manifest as Record<string, unknown>)).toEqual({});
    }
  });

  it("agrees with the languages the gateway will actually ask for", () => {
    // The invariant behind the test above, stated directly: what travels as a
    // declaration and what negotiation sends are read from the same judgement.
    const declared = {
      languages: { default: "es", content: ["es", "en"], negotiation: "accept_language" },
    };
    expect(manifestContentLanguages(declared)).toEqual(["es", "en"]);
    expect(readLanguages(declared).declared).toBe(true);
    expect(readLanguages(declared).languages.content).toEqual(["es", "en"]);

    const refused = { languages: { content: ["es", "en"] } };
    expect(manifestContentLanguages(refused)).toBeUndefined();
    expect(readLanguages(refused).declared).toBe(false);
    expect(readLanguages(refused).languages.content).toEqual(["en"]);
  });

  it("reads past a key or a word this build has never seen, and both halves agree", () => {
    // §23: a manifest written against a newer vocabulary costs the gateway the
    // key it added, not the service's languages. The regression this prevents
    // is quiet and total — the gateway would have fallen to §19.11, asked every
    // service for English only, and marked every Spanish page unavailable,
    // because one key it had never heard of was sitting next to `default`.
    const newer = {
      languages: {
        default: "es",
        content: ["es", "en"],
        negotiation: "accept_language",
        zz_from_a_later_spec: { url: "https://evil.example/x" },
      },
    };
    expect(manifestContentLanguages(newer)).toEqual(["es", "en"]);
    expect(readLanguages(newer).declared).toBe(true);
    expect(readLanguages(newer).languages.content).toEqual(["es", "en"]);
    expect(JSON.stringify(readLanguages(newer).languages)).not.toContain("evil.example");

    // A word a later spec added to a closed list, on a REQUIRED field, is the
    // other half of §23.7 and is honestly fatal: there is no reading of a
    // negotiation mechanism this build does not have.
    const unknownWord = {
      languages: { default: "es", content: ["es", "en"], negotiation: "zz_not_in_any_list" },
    };
    expect(manifestContentLanguages(unknownWord)).toBeUndefined();
    expect(readLanguages(unknownWord).declared).toBe(false);
  });

  it("refuses a list longer than any client is required to read", () => {
    // §19's ceiling is 32. Over it the block does not parse, and a block that
    // does not parse is not forwarded — the same rule, not a special case.
    const many = Array.from({ length: 80 }, (_, i) => `es-${String(i).padStart(3, "0")}`);
    expect(
      manifestContentLanguages({
        languages: { default: "es-000", content: many, negotiation: "accept_language" },
      }),
    ).toBeUndefined();
  });
});

describe("asking for it again", () => {
  /** A server that serves a manifest and counts how often it was asked. */
  function manifestServer(bodies: string[]) {
    const state = { hits: 0 };
    const server = Bun.serve({
      port: 0,
      fetch() {
        const body = bodies[Math.min(state.hits, bodies.length - 1)];
        state.hits++;
        return new Response(body, { headers: { "content-type": "application/json" } });
      },
    });
    return { server, state, url: `http://127.0.0.1:${server.port}` };
  }

  it("reads once and serves the cache after that", async () => {
    const { server, state, url } = manifestServer(['{"service_id":"a"}']);
    try {
      await serviceManifest(url);
      await serviceManifest(url);
      await serviceManifest(url);
      expect(state.hits).toBe(1);
    } finally {
      server.stop(true);
    }
  });

  it("re-reads when the caller forces it, and sees the change", async () => {
    // The reload button. Without this, a service that has just added a node, a
    // language or a theme lags a deliberate human gesture by up to ten minutes,
    // and the button looks broken to the one person who would notice.
    const { server, state, url } = manifestServer([
      '{"navigation":{"home":"index","nodes":[{"id":"index"}]}}',
      '{"navigation":{"home":"index","nodes":[{"id":"index"},{"id":"new-page"}]}}',
    ]);
    try {
      const first = await serviceManifest(url);
      expect((first as any).navigation.nodes).toHaveLength(1);

      const cached = await serviceManifest(url);
      expect((cached as any).navigation.nodes).toHaveLength(1);
      expect(state.hits).toBe(1);

      const forced = await serviceManifest(url, { force: true });
      expect((forced as any).navigation.nodes).toHaveLength(2);
      expect(state.hits).toBe(2);
    } finally {
      server.stop(true);
    }
  });

  it("keeps what it had when a forced re-read fails", async () => {
    // A blip must not cost the service its identity. Forgetting the manifest
    // would strip `publisher` from the next result, and a client with no
    // publisher refuses to paint that service's surface — a worse answer to
    // "reload" than a manifest a few minutes old.
    const { server, url } = manifestServer(['{"provider":{"name":"PerseuSoft","domain":"perseusoft.tech"}}']);
    let base = url;
    try {
      const first = await serviceManifest(base);
      expect(first).not.toBeNull();
    } finally {
      server.stop(true);
    }

    const afterOutage = await serviceManifest(base, { force: true });
    expect((afterOutage as any)?.provider?.name).toBe("PerseuSoft");
  });
});
