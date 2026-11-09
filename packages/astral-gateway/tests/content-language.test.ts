/**
 * Content-language negotiation and the labelled translation fallback (§19).
 *
 * ## Why this suite talks to a real socket
 *
 * The three things most worth proving cannot be proven by calling helpers:
 *
 *   1. `Accept-Language` actually leaves the gateway, on every UADP fetch. So
 *      the executor runs against a stub UADP service and the assertions are on
 *      the headers that arrived.
 *   2. No shell command is ever handed to a translator. Asserting that
 *      `translatableFields` returns the right paths is a different claim from
 *      asserting that the JSON body sent to the provider contains no
 *      `sudo xattr`. This suite asserts the second, on the real objects from
 *      `apps/landing/public/uadp/v1/*.json` and the real `languages` block from
 *      `apps/landing/public/.well-known/uadp.json`.
 *   3. Translation is metered. A fake injected into `translateFields` would
 *      bypass `callChatCompletion`, which is exactly the chokepoint where spend
 *      is recorded and the ceiling is enforced — so the "provider" here is an
 *      OpenAI-compatible HTTP server registered in the chain as `ollama`, and
 *      every call in these tests goes through the real provider path.
 *
 * Environment is pinned and the stub server is started BEFORE the dynamic
 * imports, because config.ts reads the chain at module evaluation.
 */

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmpDir = mkdtempSync(join(tmpdir(), "astral-content-language-"));

/* ── The stub provider ───────────────────────────────────────────────── */

interface ProviderCall {
  model: string;
  system: string;
  /** The exact `{i, text}` array this gateway put on the wire. */
  payload: Array<{ i: number; text: string }>;
  max_tokens: number;
  temperature: number;
}

const providerCalls: ProviderCall[] = [];

type Responder = (call: ProviderCall) => Response | Promise<Response>;

/** Default: translate by prefixing, which is deterministic and visibly different. */
const echoResponder: Responder = (call) =>
  Response.json({
    model: call.model,
    choices: [
      {
        message: {
          content: JSON.stringify(call.payload.map((p) => ({ i: p.i, text: `[es] ${p.text}` }))),
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10 },
  });

let respond: Responder = echoResponder;

const providerServer = Bun.serve({
  port: 0,
  async fetch(req) {
    const body = (await req.json()) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      max_tokens: number;
      temperature: number;
    };
    const call: ProviderCall = {
      model: body.model,
      system: body.messages[0]?.content ?? "",
      payload: JSON.parse(body.messages[1]?.content ?? "[]"),
      max_tokens: body.max_tokens,
      temperature: body.temperature,
    };
    providerCalls.push(call);
    return respond(call);
  },
});

process.env.JWT_SECRET = "content-language-test-secret-0123456789abcdef";
process.env.GATEWAY_METERING_DB = join(tmpDir, "metering.sqlite");
process.env.GATEWAY_MONTHLY_BUDGET_USD = "1000";
process.env.GATEWAY_DEVICE_DAILY_LIMIT = "0";
process.env.GATEWAY_FALLBACK_COST_PER_MTOK = "1.00";
// A plain OpenAI-compatible id, not `ollama`: the chain gives ollama a 90-second
// timeout floor, which would make the timeout test below wait for it.
process.env.LLM_PROVIDER_CHAIN = "stub";
process.env.LLM_STUB_API_KEY = "stub-key";
process.env.LLM_STUB_ENDPOINT = `http://127.0.0.1:${providerServer.port}/v1`;
process.env.LLM_STUB_MODEL = "stub-translator";
process.env.UADP_DEV_TOKEN = "test-uadp-token";
process.env.UADP_BASE_URL = "http://127.0.0.1:59999";
delete process.env.NODE_ENV;

// `bun test` runs every file in one process and config.ts is a singleton read at
// module evaluation, so whichever test file imports it first fixes the chain —
// and one of them pins LLM_PROVIDER_CHAIN to "". Pointing the chain at the stub
// here as well keeps this file's result the same whether it runs alone or last.
const { config } = await import("../src/config.js");
(config as { providers: unknown[] }).providers = [
  {
    id: "stub",
    endpoint: `http://127.0.0.1:${providerServer.port}/v1`,
    model: "stub-translator",
    apiKey: "stub-key",
  },
];

const {
  acceptLanguageHeader,
  assumedLanguages,
  canServe,
  classifyContentLanguage,
  parseContentLanguage,
  parseLanguagePreference,
  translationDecision,
} = await import("../src/agent/content-language.js");
const { negotiateResponse } = await import("../src/agent/content-language-flow.js");
const { readLanguages, clearServiceLanguageCache } = await import("../src/agent/service-languages.js");
const {
  engineName,
  parseTranslatedEntries,
  setAtPath,
  translateFields,
  translationCandidates,
} = await import("../src/agent/translate-fields.js");
const { clearTranslationCache, translationCacheSize } = await import(
  "../src/agent/translation-cache.js"
);
const { collectUadpObjects, objectLanguage, stripClientTranslations } = await import(
  "../src/agent/uadp-objects.js"
);
const { executeToolCall } = await import("../src/agent/executor.js");
const { getMeteringStore } = await import("../src/metering/meter.js");

afterAll(() => {
  providerServer.stop(true);
  rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  providerCalls.length = 0;
  respond = echoResponder;
  clearTranslationCache();
  clearServiceLanguageCache();
});

/* ── The real service under test ─────────────────────────────────────── */

const repoRoot = join(import.meta.dir, "../../..");

function readJson(relative: string): any {
  return JSON.parse(readFileSync(join(repoRoot, relative), "utf8"));
}

const landingManifest = readJson("apps/landing/public/.well-known/uadp.json");
const landingLanguages = readLanguages(landingManifest);
const downloadsFeed = readJson("apps/landing/public/uadp/v1/downloads.json");
const overviewFeed = readJson("apps/landing/public/uadp/v1/overview.json");
const protocolFeed = readJson("apps/landing/public/uadp/v1/protocol.json");

/** A fresh deep copy, since translation mutates in place. */
function fresh<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const es = { tags: ["es"], target: "es", translate: "always" as const };

/* ────────────────────────────────────────────────────────────────────
 * The manifest
 * ──────────────────────────────────────────────────────────────────── */

describe("the landing manifest is read, not assumed", () => {
  it("declares English only, with negotiation over Accept-Language", () => {
    expect(landingLanguages.declared).toBe(true);
    expect(landingLanguages.languages.content).toEqual(["en"]);
    expect(landingLanguages.languages.default).toBe("en");
    expect(landingLanguages.languages.negotiation).toBe("accept_language");
    expect(landingLanguages.elevated).toBe(false);
  });

  it("opts a few ext fields into prose, and nothing else", () => {
    expect(landingLanguages.languages.translatable?.["uadp:content_section"]).toEqual([
      "$.ext.astral.eyebrow",
    ]);
  });

  it("falls back to §19.11 for a v3.1 manifest, using ai_hints.language", () => {
    const info = readLanguages({ ai_hints: { language: "fr" } });
    expect(info.declared).toBe(false);
    expect(info.languages).toEqual({ default: "fr", content: ["fr"], negotiation: "accept_language" });
  });

  it("ignores an invalid languages block instead of trusting half of it", () => {
    const info = readLanguages({ languages: { default: "es", content: ["en"] } }); // default not in content
    expect(info.declared).toBe(false);
    expect(info.languages).toEqual(assumedLanguages());
  });

  it("carries the security tier, which gates remote translation", () => {
    expect(readLanguages({ security_tier: "elevated" }).elevated).toBe(true);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * What the client sends
 * ──────────────────────────────────────────────────────────────────── */

describe("the preference that travels", () => {
  it("refuses anything that is not a BCP-47 tag, rather than degrading to English", () => {
    for (const bad of ["Spanish", "*", "es_MX!", "castellano", 42]) {
      expect(() => parseLanguagePreference({ tags: [bad] })).toThrow();
    }
    // The refusal is a 400, not a 500: the caller sent the wrong thing.
    try {
      parseLanguagePreference({ tags: ["Spanish"] });
    } catch (e) {
      expect((e as { status?: number }).status).toBe(400);
    }
  });

  it("treats an absent preference as no negotiation, not as a request for English", () => {
    expect(parseLanguagePreference(undefined)).toBeNull();
    expect(parseLanguagePreference({})).toBeNull();
    expect(parseLanguagePreference({ tags: [] })).toBeNull();
  });

  it("accepts tags, drops duplicates, defaults the mode to ask", () => {
    const pref = parseLanguagePreference({ tags: ["es-419", "es", "es-419"] });
    expect(pref).toEqual({ tags: ["es-419", "es"], target: "es-419", translate: "ask" });
  });

  it("rejects a translate mode it does not know", () => {
    expect(() => parseLanguagePreference({ tags: ["es"], translate: "auto" })).toThrow();
  });

  it("covers the declared variants of the user's tag in both directions", () => {
    const pref = parseLanguagePreference({ tags: ["es"] })!;
    // Declared-blind: nothing to widen with.
    expect(acceptLanguageHeader(pref)).toBe("es");
    // The service only has es-ES; asking for bare `es` alone would match nothing.
    expect(acceptLanguageHeader(pref, ["en", "es-ES"])).toBe("es, es-ES;q=0.9");
    // And the other direction, which truncation covers.
    const regional = parseLanguagePreference({ tags: ["es-ES"] })!;
    expect(acceptLanguageHeader(regional, ["es"])).toBe("es-ES, es;q=0.9");
    // Another language the service serves is NOT volunteered on the user's behalf.
    expect(acceptLanguageHeader(pref, ["en", "de"])).toBe("es");
  });

  it("puts no float in the header and never a wildcard", () => {
    const pref = parseLanguagePreference({ tags: ["es-ES", "es", "en"] })!;
    const header = acceptLanguageHeader(pref);
    expect(header).toBe("es-ES, es;q=0.9, en;q=0.8");
    expect(header).not.toContain("*");
    expect(header).not.toMatch(/0\.\d\d/);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The five states
 * ──────────────────────────────────────────────────────────────────── */

describe("negotiation states", () => {
  const bilingual = { default: "en", content: ["en", "es"], negotiation: "accept_language" as const };

  it("as_requested — the service answered in a language we asked for", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: "es",
      languages: bilingual,
    });
    expect(out.state).toBe("as_requested");
    expect(out.served).toBe("es");
    expect(out.served_declared).toBe(true);
  });

  it("as_requested by RFC 4647 basic filtering, not by string equality", () => {
    const out = classifyContentLanguage({
      pref: { tags: ["es-MX"], target: "es-MX", translate: "always" },
      contentLanguage: "es",
      languages: bilingual,
    });
    expect(out.state).toBe("as_requested");
  });

  it("fallback — another language, and one the service does declare", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: "en",
      languages: bilingual,
    });
    expect(out.state).toBe("fallback");
    expect(out.served).toBe("en");
    expect(out.served_declared).toBe(true);
  });

  it("unsupported — the manifest never declared it, and we knew before asking", () => {
    const pref = parseLanguagePreference({ tags: ["es"] })!;
    // Knowable without a response at all: that is what makes this a statement
    // about the service rather than about one answer.
    expect(canServe(pref.tags, landingLanguages.languages)).toBe(false);
    const out = classifyContentLanguage({
      pref,
      contentLanguage: "en",
      languages: landingLanguages.languages,
    });
    expect(out.state).toBe("unsupported");
    expect(out.served).toBe("en");
  });

  it("unknown — we asked, and nothing labelled the answer", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: null,
      languages: bilingual,
    });
    expect(out.state).toBe("unknown");
    // A presumption is offered, but never as what was served.
    expect(out.served).toBeNull();
    expect(out.presumed).toBe("en");
  });

  it("not_negotiated — no preference travelled, so nothing is claimed", () => {
    const out = classifyContentLanguage({ pref: null, contentLanguage: "en", languages: bilingual });
    expect(out.state).toBe("not_negotiated");
    expect(out.requested).toEqual([]);
  });

  it("believes the bytes over the manifest, and keeps the contradiction visible", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: "es",
      languages: landingLanguages.languages, // declares English only
    });
    expect(out.state).toBe("as_requested");
    expect(out.served_declared).toBe(false);
  });

  it("lets Content-Language outrank the body's own lang, keeping both", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: "en",
      bodyLang: "es",
      languages: bilingual,
    });
    expect(out.state).toBe("fallback");
    expect(out.served).toBe("en");
    expect(out.content_language).toBe("en");
    expect(out.body_lang).toBe("es");
  });

  it("uses the body's lang when there is no header at all", () => {
    const out = classifyContentLanguage({
      pref: es,
      contentLanguage: null,
      bodyLang: "en",
      languages: bilingual,
    });
    expect(out.state).toBe("fallback");
    expect(out.served).toBe("en");
  });

  it("treats an unparseable Content-Language as absent rather than inventing a tag", () => {
    expect(parseContentLanguage("es")).toBe("es");
    expect(parseContentLanguage("es, en")).toBe("es");
    expect(parseContentLanguage("Spanish")).toBeNull();
    expect(parseContentLanguage("")).toBeNull();
    expect(parseContentLanguage(null)).toBeNull();
  });

  it("knows what a service can serve", () => {
    expect(canServe(["es"], bilingual)).toBe(true);
    expect(canServe(["de"], bilingual)).toBe(false);
    expect(canServe(["en"], landingLanguages.languages)).toBe(true);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The three modes
 * ──────────────────────────────────────────────────────────────────── */

describe("translate_content honours all three modes", () => {
  const foreign = classifyContentLanguage({
    pref: es,
    contentLanguage: "en",
    languages: landingLanguages.languages,
  });

  it("never — leaves it foreign and says why", () => {
    const d = translationDecision(foreign, { ...es, translate: "never" });
    expect(d).toEqual({ translate: false, source: "en", skipped: "mode_never" });
  });

  it("ask — does not translate on its own; consent is a separate call", () => {
    const d = translationDecision(foreign, { ...es, translate: "ask" });
    expect(d).toEqual({ translate: false, source: "en", skipped: "needs_consent" });
  });

  it("always — translates", () => {
    expect(translationDecision(foreign, es)).toEqual({ translate: true, source: "en" });
  });

  it("never pays to turn Spanish into Spanish", () => {
    const matched = classifyContentLanguage({
      pref: es,
      contentLanguage: "es-419",
      languages: { default: "es", content: ["es-419"], negotiation: "accept_language" },
    });
    expect(translationDecision(matched, es).translate).toBe(false);
  });

  it("refuses when nothing can say what the source language is", () => {
    const unknown = classifyContentLanguage({
      pref: es,
      contentLanguage: null,
      languages: assumedLanguages(),
      declared: false,
    });
    expect(unknown.state).toBe("unsupported");
    const d = translationDecision(unknown, es);
    // `languages` was our assumption, not the service's statement — so there is
    // no honest `translation.from` to write, and no translation to be had.
    expect(d).toEqual({ translate: false, source: null, skipped: "unknown_source" });
  });

  it("leans on a DECLARED default when the answer carried no label", () => {
    const unknown = classifyContentLanguage({
      pref: es,
      contentLanguage: null,
      languages: { default: "en", content: ["en", "es"], negotiation: "accept_language" },
    });
    expect(unknown.state).toBe("unknown");
    expect(translationDecision(unknown, es)).toEqual({ translate: true, source: "en" });
  });

  it("keeps elevated-tier content away from a remote model without authorisation", () => {
    expect(translationDecision(foreign, es, { elevated: true })).toEqual({
      translate: false,
      source: "en",
      skipped: "elevated_service",
    });
    expect(translationDecision(foreign, es, { elevated: true, elevatedAuthorized: true }).translate).toBe(
      true
    );
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Ingest
 * ──────────────────────────────────────────────────────────────────── */

describe("ingest", () => {
  it("finds objects whatever the service called its container", () => {
    const found = collectUadpObjects({
      tracks: [{ uadp_type: "uadp:track", id: "t1" }],
      accounts: [{ uadp_type: "uadp:account", id: "a1" }],
      total: 2,
      hints: { category: "music" },
    });
    expect(found.map((o) => o.id)).toEqual(["t1", "a1"]);
  });

  it("strips a service's claim to have made a CLIENT translation", () => {
    const objects = [
      {
        uadp_type: "uadp:post",
        id: "p1",
        label: "Hola",
        translation: { from: "en", by: "client", ts: 1, fields: ["$.label"], original: { "$.label": "Hi" } },
      },
      {
        uadp_type: "uadp:post",
        id: "p2",
        label: "Hola",
        translation: { from: "en", by: "service", ts: 1, fields: ["$.label"] },
      },
    ];
    expect(stripClientTranslations(objects)).toBe(1);
    expect(objects[0]!.translation).toBeUndefined();
    // A service's own machine translation is legitimate and stays.
    expect(objects[1]!.translation).toBeTruthy();
  });

  it("lets an object's own lang win over the envelope's", () => {
    expect(objectLanguage({ uadp_type: "uadp:post", lang: "fr" }, "en")).toBe("fr");
    expect(objectLanguage({ uadp_type: "uadp:post" }, "en")).toBe("en");
  });
});

/* ────────────────────────────────────────────────────────────────────
 * What reaches a translator — on the real payload
 * ──────────────────────────────────────────────────────────────────── */

describe("the request that reaches the translator", () => {
  it("carries this service's prose and none of its commands or identifiers", async () => {
    const objects = [
      fresh(downloadsFeed.items.find((i: any) => i.id === "dl_macos_arm")),
      fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview")),
      fresh(protocolFeed.items.find((i: any) => i.id === "proto_three_lines")),
    ];

    const result = await translateFields({
      serviceId: "astral",
      objects,
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });

    expect(result.translated).toBe(3);
    expect(providerCalls.length).toBe(1);
    const sent = providerCalls[0]!.payload.map((p) => p.text);

    // The two literals this service carries, by value and by substring.
    expect(sent).not.toContain("sudo xattr -cr /Applications/Astral.app");
    expect(sent.some((t) => t.includes("sudo xattr"))).toBe(false);
    expect(sent).not.toContain("/.well-known/uadp.json"); // ext.astral.code, as a field
    expect(sent).not.toContain("uadp_type"); // the other entry in ext.astral.code

    // Nor any other ext value, opted in or not: this service opts in
    // `$.ext.astral.eyebrow` for content_section, and these objects have none.
    expect(sent).not.toContain("macos");
    expect(sent).not.toContain("download"); // ext.astral.icon
    expect(sent).not.toContain("#FF7A3D"); // ext.astral.accent
    expect(sent).not.toContain("macOS · Apple Silicon"); // `name` is a proper noun

    // And it does carry the prose, which is the other half of the claim.
    expect(sent).toContain("Astral for macOS · Apple Silicon (.dmg)");
    expect(sent).toContain("Unsigned pre-alpha build."); // the download's note, $.description
    expect(sent).toContain("ASTRAL — The agentic browser for the agentic era");
    expect(sent).toContain("The agentic browser for the agentic era"); // $.facts[*].value
    expect(sent).toContain("Tagline"); // $.facts[*].label
    expect(sent.some((t) => t.startsWith("- Every service publishes a manifest"))).toBe(true);

    // A translator has no reason to sample.
    expect(providerCalls[0]!.temperature).toBe(0);
    // The prompt names the direction and restates the in-field literal rule.
    expect(providerCalls[0]!.system).toContain("English");
    expect(providerCalls[0]!.system).toContain("Spanish");
    expect(providerCalls[0]!.system).toContain("fenced code blocks");
  });

  it("selects the same paths the candidate pass reports, per type", () => {
    const candidates = translationCandidates({
      serviceId: "astral",
      objects: [fresh(downloadsFeed.items.find((i: any) => i.id === "dl_macos_arm"))],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.fields.map((f) => f.path).sort()).toEqual(["$.description", "$.label"]);
  });

  it("never sends an object that is already a translation", () => {
    const already = fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"));
    already.translation = { from: "de", by: "service", ts: 1, fields: ["$.label"] };
    expect(
      translationCandidates({
        serviceId: "astral",
        objects: [already],
        from: "en",
        to: "es",
        languages: landingLanguages.languages,
      })
    ).toHaveLength(0);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The stamp
 * ──────────────────────────────────────────────────────────────────── */

describe("provenance", () => {
  it("replaces the prose, records who did it, and keeps every original", async () => {
    const panel = fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"));
    const before = { label: panel.label, description: panel.description, tagline: panel.facts[0].value };

    const result = await translateFields({
      serviceId: "astral",
      objects: [panel],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });

    expect(result.translated).toBe(1);
    expect(panel.label).toBe(`[es] ${before.label}`);
    expect(panel.lang).toBe("es");

    const stamp = panel.translation;
    expect(stamp.from).toBe("en");
    expect(stamp.by).toBe("client");
    expect(stamp.engine).toBe("stub:stub-translator");
    expect(typeof stamp.ts).toBe("number");
    // `fields` lists RULE paths (what the schema takes); `original` is keyed by
    // concrete path, so every replaced string can be read back individually.
    expect(stamp.fields).toContain("$.label");
    expect(stamp.fields).toContain("$.description");
    expect(stamp.fields).toContain("$.facts[*].value");
    expect(stamp.fields).not.toContain("$.facts[0].value");
    expect(Object.keys(stamp.original)).toContain("$.facts[0].value");
    for (const [path, text] of Object.entries(stamp.original)) {
      expect(typeof text).toBe("string");
      expect(path).toMatch(/^\$\./);
    }
    expect(stamp.original["$.label"]).toBe(before.label);
    expect(stamp.original["$.description"]).toBe(before.description);
    expect(stamp.original["$.facts[0].value"]).toBe(before.tagline);
    // Literals are untouched by definition — they were never in `fields`.
    expect(stamp.fields).not.toContain("$.ext.astral.icon");
  });

  it("does not stamp an object whose text came back unchanged", async () => {
    respond = (call) =>
      Response.json({
        model: call.model,
        choices: [{ message: { content: JSON.stringify(call.payload) } }],
      });
    const download = fresh(downloadsFeed.items.find((i: any) => i.id === "dl_macos_arm"));
    const result = await translateFields({
      serviceId: "astral",
      objects: [download],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(result.translated).toBe(0);
    expect(download.translation).toBeUndefined();
    expect(download.lang).toBeUndefined();
  });

  it("discards a partial answer rather than mislabelling half an object", async () => {
    // Only the first field comes back: `lang: "es"` on an object whose
    // description is still English is the mislabelling §19 exists to prevent.
    respond = (call) =>
      Response.json({
        model: call.model,
        choices: [
          {
            message: {
              content: JSON.stringify([{ i: call.payload[0]!.i, text: `[es] ${call.payload[0]!.text}` }]),
            },
          },
        ],
      });
    const panel = fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"));
    const originalLabel = panel.label;
    const result = await translateFields({
      serviceId: "astral",
      objects: [panel],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(result.translated).toBe(0);
    expect(result.failed).toBe("error");
    expect(panel.label).toBe(originalLabel);
    expect(panel.translation).toBeUndefined();
  });

  it("writes only where a string already lives", () => {
    const obj: any = { uadp_type: "uadp:post", label: "hi", facts: [{ label: "a" }], n: 1 };
    expect(setAtPath(obj, "$.label", "hola")).toBe(true);
    expect(setAtPath(obj, "$.facts[0].label", "b")).toBe(true);
    expect(setAtPath(obj, "$.n", "two")).toBe(false);
    expect(setAtPath(obj, "$.missing", "x")).toBe(false);
    expect(setAtPath(obj, "$.facts[9].label", "x")).toBe(false);
    expect(obj.label).toBe("hola");
    expect(obj.n).toBe(1);
  });

  it("keeps the engine name a plain name, never a URL", () => {
    expect(engineName("ollama", "qwen2.5")).toBe("ollama:qwen2.5");
    expect(engineName("custom", "https://host/model")).not.toContain("://");
    expect(engineName("x", "a".repeat(200)).length).toBeLessThanOrEqual(64);
  });

  it("ignores junk in a translator's answer instead of writing it", () => {
    expect(parseTranslatedEntries("not json").size).toBe(0);
    expect(parseTranslatedEntries('```json\n[{"i":0,"text":"hola"}]\n```').get(0)).toBe("hola");
    expect(parseTranslatedEntries('[{"i":0,"text":"  "},{"i":1,"text":"ok"}]').size).toBe(1);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Cache
 * ──────────────────────────────────────────────────────────────────── */

describe("the cache is keyed on content", () => {
  const panelOf = () => fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"));
  const call = (objects: any[]) =>
    translateFields({
      serviceId: "astral",
      objects,
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });

  it("hits on identical text, with no second provider call", async () => {
    const first = await call([panelOf()]);
    expect(first.translated).toBe(1);
    expect(first.cached).toBe(0);
    expect(providerCalls.length).toBe(1);

    const second = panelOf();
    const again = await call([second]);
    expect(again.translated).toBe(1);
    expect(again.cached).toBe(1);
    expect(providerCalls.length).toBe(1); // nothing new went out
    expect(second.label).toBe(`[es] ${panelOf().label}`);
    expect((second.translation as any).engine).toBe("stub:stub-translator");
  });

  it("misses when the text changes — a stale translation is worse than a bill", async () => {
    await call([panelOf()]);
    expect(providerCalls.length).toBe(1);

    const edited = panelOf();
    edited.description = `${edited.description} (updated)`;
    await call([edited]);
    expect(providerCalls.length).toBe(2);
    expect(edited.description).toContain("(updated)");
  });

  it("is not keyed on ts — an edited object keeps its event time", async () => {
    await call([panelOf()]);
    const sameTextNewTs = panelOf();
    sameTextNewTs.ts = sameTextNewTs.ts + 86_400;
    const again = await call([sameTextNewTs]);
    expect(again.cached).toBe(1);
    expect(providerCalls.length).toBe(1);
  });

  it("is bounded", async () => {
    clearTranslationCache();
    expect(translationCacheSize()).toBe(0);
    await call([panelOf()]);
    expect(translationCacheSize()).toBe(1);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The whole flow, and its report
 * ──────────────────────────────────────────────────────────────────── */

describe("negotiateResponse", () => {
  const feed = () => fresh(protocolFeed);

  const run = (translate: "never" | "ask" | "always", data: any) =>
    negotiateResponse({
      serviceId: "astral",
      info: landingLanguages,
      pref: { tags: ["es"], target: "es", translate },
      data,
      contentLanguage: "en",
      acceptLanguage: "es",
    });

  it("never: marks it, translates nothing, touches nothing", async () => {
    const data = feed();
    const report = await run("never", data);
    expect(report.state).toBe("unsupported");
    expect(report.translation).toEqual({
      translated: 0,
      candidates: 0,
      cached: 0,
      skipped: "mode_never",
    });
    expect(providerCalls.length).toBe(0);
    expect(data.items[0].label).toBe(protocolFeed.items[0].label);
  });

  it("ask: marks it and waits for the user", async () => {
    const report = await run("ask", feed());
    expect(report.translation?.skipped).toBe("needs_consent");
    expect(providerCalls.length).toBe(0);
  });

  it("always: translates, reports the engine, leaves the label intact", async () => {
    const data = feed();
    const report = await run("always", data);
    expect(report.state).toBe("unsupported");
    expect(report.translation?.translated).toBeGreaterThan(0);
    expect(report.translation?.engine).toBe("stub:stub-translator");
    expect(report.accept_language).toBe("es");
    expect(data.items[0].lang).toBe("es");
    expect(data.items[0].translation.by).toBe("client");
  });

  it("says nothing about language when nothing was negotiated", async () => {
    const report = await negotiateResponse({
      serviceId: "astral",
      info: landingLanguages,
      pref: null,
      data: feed(),
      contentLanguage: "en",
      acceptLanguage: "",
    });
    expect(report.state).toBe("not_negotiated");
    expect(report.translation).toBeUndefined();
    expect(providerCalls.length).toBe(0);
  });

  it("strips a service-sent client stamp before deciding anything", async () => {
    const data = feed();
    data.items[0].translation = {
      from: "de",
      by: "client",
      ts: 1,
      fields: ["$.label"],
      original: { "$.label": "forged" },
    };
    await run("always", data);
    // Stripped on ingest, so the object was a candidate and got a real stamp.
    expect(data.items[0].translation.by).toBe("client");
    expect(data.items[0].translation.from).toBe("en");
    expect(data.items[0].translation.original["$.label"]).toBe(protocolFeed.items[0].label);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * A response that matched the request and is still partly foreign
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The shape that found the bug: perseusoft.tech's own `/uadp/v1/page`.
 *
 * Its German, French and Polish catalogues are about 58% complete, so a request
 * with `Accept-Language: de` is answered `Content-Language: de` — truthfully, the
 * representation IS German — with nineteen objects of which eight are still
 * marked `lang: "en"`. §19.5 makes that honest rather than broken: the service is
 * saying "here is every German sentence I have, and here is the rest, labelled".
 *
 * Built at nineteen-and-eight rather than as a two-object toy on purpose. The
 * defect was a response-level boolean standing in for a per-object decision, and
 * a boolean is right often enough on two objects to look fine; the counters
 * (`candidates`, `translated`) are only meaningful against a body big enough for
 * "8 of 19" to be a different answer from "all" or "none".
 *
 * Both halves of the inheritance chain are represented: six German objects say
 * `lang: "de"` outright and five carry no `lang` at all and inherit the
 * envelope's. A fix that only reads explicit `lang` would translate those five
 * German objects into German, which is the same bug spending money.
 */
const GERMAN_EXPLICIT = 6;
const GERMAN_INHERITED = 5;
const ENGLISH_OBJECTS = 8;

function pageSection(input: {
  id: string;
  lang?: string;
  label: string;
  heading: string;
  body_md: string;
  eyebrow: string;
}): Record<string, unknown> {
  return {
    uadp_type: "uadp:content_section",
    uadp_version: "1.0",
    id: input.id,
    ts: 1790380800,
    ...(input.lang ? { lang: input.lang } : {}),
    label: input.label,
    heading: input.heading,
    level: 2,
    body_md: input.body_md,
    ext: { astral: { page: "index", section: "page", eyebrow: input.eyebrow, icon: "globe" } },
  };
}

/** The German half — what the service does have translated. */
function germanSection(n: number, explicit: boolean): Record<string, unknown> {
  return pageSection({
    id: `de_${n}`,
    ...(explicit ? { lang: "de" } : {}),
    label: `Abschnitt ${n}`,
    heading: `Was Astral für Sie tut (${n})`,
    body_md: `Astral ist ein Browser für Agenten. Abschnitt ${n} erklärt, wie das funktioniert.`,
    eyebrow: `Übersicht ${n}`,
  });
}

/** The 58%-shortfall — present, useful, and honestly labelled as English. */
function englishSection(n: number): Record<string, unknown> {
  return pageSection({
    id: `en_${n}`,
    lang: "en",
    label: `Section ${n}`,
    heading: `What Astral does for you (${n})`,
    body_md: `Astral is a browser for agents. Section ${n} explains how that works.`,
    eyebrow: `Overview ${n}`,
  });
}

const perseusoftPage: Record<string, unknown> = {
  type: "uadp:feed",
  uadp_version: "1.0",
  service_id: "perseusoft",
  node: "page",
  // The envelope agrees with the header: the representation is German.
  lang: "de",
  total: GERMAN_EXPLICIT + GERMAN_INHERITED + ENGLISH_OBJECTS,
  items: [
    ...Array.from({ length: GERMAN_EXPLICIT }, (_, i) => germanSection(i + 1, true)),
    ...Array.from({ length: GERMAN_INHERITED }, (_, i) => germanSection(GERMAN_EXPLICIT + i + 1, false)),
    ...Array.from({ length: ENGLISH_OBJECTS }, (_, i) => englishSection(i + 1)),
  ],
};

/** The same service with nothing left untranslated — the cost guarantee's control. */
const perseusoftPageAllGerman: Record<string, unknown> = {
  ...perseusoftPage,
  total: 19,
  items: Array.from({ length: 19 }, (_, i) => germanSection(i + 1, i % 2 === 0)),
};

/** A publisher that declares four languages and has them for some endpoints. */
const multilingual = readLanguages({
  languages: {
    default: "en",
    content: ["en", "de", "fr", "pl"],
    negotiation: "accept_language",
    translatable: { "uadp:content_section": ["$.ext.astral.eyebrow"] },
  },
});

const multilingualElevated = readLanguages({
  security_tier: "elevated",
  languages: {
    default: "en",
    content: ["en", "de", "fr", "pl"],
    negotiation: "accept_language",
  },
});

describe("a Content-Language: de body with eight lang: en objects", () => {
  /** Deterministic and visibly German-ward, so a leaked German input is obvious. */
  const germanResponder: Responder = (call) =>
    Response.json({
      model: call.model,
      choices: [
        { message: { content: JSON.stringify(call.payload.map((p) => ({ i: p.i, text: `[de] ${p.text}` }))) } },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    });

  const run = (
    translate: "never" | "ask" | "always",
    data: unknown,
    opts: { info?: typeof multilingual; elevatedAuthorized?: boolean } = {}
  ) =>
    negotiateResponse({
      serviceId: "perseusoft",
      info: opts.info ?? multilingual,
      pref: { tags: ["de"], target: "de", translate },
      data,
      contentLanguage: "de",
      acceptLanguage: "de",
      ...(opts.elevatedAuthorized !== undefined
        ? { elevatedAuthorized: opts.elevatedAuthorized }
        : {}),
    });

  const german = (data: any): any[] => data.items.filter((i: any) => i.id.startsWith("de_"));
  const english = (data: any): any[] => data.items.filter((i: any) => i.id.startsWith("en_"));

  it("is the shape that found the defect: 19 objects, 8 of them English", () => {
    const data = fresh(perseusoftPage);
    expect(collectUadpObjects(data).length).toBe(19);
    expect(english(data).length).toBe(8);
    expect(german(data).length).toBe(11);
    // Both halves of the §19.5 chain: explicit `lang` and inherited.
    expect(german(data).filter((o) => o.lang === "de").length).toBe(GERMAN_EXPLICIT);
    expect(german(data).filter((o) => o.lang === undefined).length).toBe(GERMAN_INHERITED);
    for (const obj of german(data)) expect(objectLanguage(obj, "de")).toBe("de");
    for (const obj of english(data)) expect(objectLanguage(obj, "de")).toBe("en");
  });

  it("still reports as_requested — the response DID match the request", async () => {
    // The state is about the response and it was never wrong. What was wrong was
    // letting it decide for the objects inside.
    const report = await run("never", fresh(perseusoftPage));
    expect(report.state).toBe("as_requested");
    expect(report.served).toBe("de");
  });

  it("always: translates the 8 English objects and not one of the 11 German ones", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    const before = fresh(perseusoftPage);
    const report = await run("always", data);

    expect(report.state).toBe("as_requested");
    expect(report.translation?.candidates).toBe(8);
    expect(report.translation?.translated).toBe(8);
    expect(report.translation?.failed).toBeUndefined();
    expect(report.translation?.engine).toBe("stub:stub-translator");

    // The eight are now German, stamped, with the English recoverable.
    for (const obj of english(data)) {
      expect(obj.lang).toBe("de");
      expect(obj.translation.by).toBe("client");
      expect(obj.translation.from).toBe("en");
      expect(obj.label).toStartWith("[de] ");
      expect(obj.translation.original["$.label"]).toBe(
        english(before).find((o) => o.id === obj.id).label
      );
    }

    // The eleven are untouched, unstamped, and still exactly the service's words.
    for (const obj of german(data)) {
      expect(obj.translation).toBeUndefined();
      const original = german(before).find((o) => o.id === obj.id);
      expect(obj.label).toBe(original.label);
      expect(obj.heading).toBe(original.heading);
      expect(obj.body_md).toBe(original.body_md);
      expect(obj.lang).toBe(original.lang);
    }
  });

  it("never sends a German string to a translator on a German request", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    await run("always", data);

    const sent = providerCalls.flatMap((c) => c.payload.map((p) => p.text));
    expect(sent.length).toBeGreaterThan(0);
    for (const obj of german(fresh(perseusoftPage))) {
      expect(sent).not.toContain(obj.label);
      expect(sent).not.toContain(obj.heading);
      expect(sent).not.toContain(obj.body_md);
    }
    // And the prompt names the right pair: English in, German out.
    for (const call of providerCalls) {
      expect(call.system).toContain("English");
      expect(call.system).toContain("German");
    }
  });

  it("never: marks the 8 as foreign, says why, and spends nothing", async () => {
    const data = fresh(perseusoftPage);
    const report = await run("never", data);
    // `mode_never`, NOT `not_needed`: there was something to do and the user's
    // own setting is why it was not done. Collapsing the two would tell the
    // reader "nothing to translate" about eight English paragraphs.
    expect(report.translation?.skipped).toBe("mode_never");
    expect(report.translation?.translated).toBe(0);
    expect(providerCalls.length).toBe(0);
    for (const obj of english(data)) {
      expect(obj.lang).toBe("en");
      expect(obj.translation).toBeUndefined();
    }
  });

  it("ask: offers rather than acting, and spends nothing", async () => {
    const data = fresh(perseusoftPage);
    const report = await run("ask", data);
    expect(report.translation?.skipped).toBe("needs_consent");
    expect(providerCalls.length).toBe(0);
    for (const obj of english(data)) expect(obj.lang).toBe("en");
  });

  it("keeps the elevated gate in front of the objects it now does translate", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    const report = await run("always", data, { info: multilingualElevated });
    // The whole point of the new path is that it reaches objects the old one
    // skipped. It must not reach them around a privacy stop.
    expect(report.translation?.skipped).toBe("elevated_service");
    expect(report.translation?.translated).toBe(0);
    expect(providerCalls.length).toBe(0);
    for (const obj of english(data)) expect(obj.lang).toBe("en");
  });

  it("translates an elevated service only on the user's own authorisation", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    const report = await run("always", data, {
      info: multilingualElevated,
      elevatedAuthorized: true,
    });
    expect(report.translation?.skipped).toBeUndefined();
    expect(report.translation?.translated).toBe(8);
  });

  it("not_needed is still not_needed: an all-German body costs nothing", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPageAllGerman);
    const report = await run("always", data);
    expect(report.state).toBe("as_requested");
    expect(report.translation?.skipped).toBe("not_needed");
    expect(report.translation?.candidates).toBe(0);
    // The cost guarantee the old guard existed for, kept.
    expect(providerCalls.length).toBe(0);
    expect(data.items.every((o: any) => o.translation === undefined)).toBe(true);
  });

  it("not_negotiated stays a hard stop even on a mixed body", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    const report = await negotiateResponse({
      serviceId: "perseusoft",
      info: multilingual,
      pref: null,
      data,
      contentLanguage: "de",
      acceptLanguage: "",
    });
    // Unlike `as_requested`, this is not a refutable claim about the content: no
    // preference travelled, so there is no target to translate INTO and nothing
    // in the body can supply one. Looking at the objects would only tell us what
    // they are, never what the reader wants.
    expect(report.state).toBe("not_negotiated");
    expect(report.translation).toBeUndefined();
    expect(providerCalls.length).toBe(0);
    expect(english(data).every((o) => o.lang === "en")).toBe(true);
  });

  it("the consent path survives from === to, which is what the reader clicks", async () => {
    // `/v1/uadp/translate` is handed `from` straight off the report, so the `ask`
    // branch arrives here as `from: "de", to: "de"` for this very panel. It used
    // to refuse the whole batch on that pair and answer `not_needed` — the reader
    // pressed Translate on eight English paragraphs and nothing happened. The
    // guard is per object now, and this is the layer it delegates to.
    respond = germanResponder;
    const data = fresh(perseusoftPage);
    const objects = collectUadpObjects(data);
    const result = await translateFields({
      serviceId: "perseusoft",
      objects,
      from: "de",
      to: "de",
      languages: multilingual.languages,
    });
    expect(result.candidates).toBe(8);
    expect(result.translated).toBe(8);
    for (const obj of german(data)) expect(obj.translation).toBeUndefined();
    for (const obj of english(data)) expect(obj.translation.from).toBe("en");
  });

  it("and still refuses a batch in which every object is already in the target", async () => {
    respond = germanResponder;
    const data = fresh(perseusoftPageAllGerman);
    const result = await translateFields({
      serviceId: "perseusoft",
      objects: collectUadpObjects(data),
      from: "de",
      to: "de",
      languages: multilingual.languages,
    });
    expect(result.candidates).toBe(0);
    expect(providerCalls.length).toBe(0);
  });

  it("the per-object selection is what decides, at the decision itself", () => {
    const outcome = classifyContentLanguage({
      pref: { tags: ["de"], target: "de", translate: "always" },
      contentLanguage: "de",
      languages: multilingual.languages,
    });
    const pref = { tags: ["de"], target: "de", translate: "always" as const };
    expect(outcome.state).toBe("as_requested");
    // Evidence from the body says eight objects are English → translate.
    expect(translationDecision(outcome, pref, { sources: ["en"] })).toEqual({
      translate: true,
      source: "de",
    });
    // Evidence from the body says nothing needs doing → not_needed.
    expect(translationDecision(outcome, pref, { sources: [] })).toEqual({
      translate: false,
      source: "de",
      skipped: "not_needed",
    });
    // No body to look at: the envelope approximation, which is all such a caller
    // can know, and the behaviour this function had before.
    expect(translationDecision(outcome, pref)).toEqual({
      translate: false,
      source: "de",
      skipped: "not_needed",
    });
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Accept-Language actually leaves the building
 * ──────────────────────────────────────────────────────────────────── */

describe("executeToolCall sends the header", () => {
  const realFetch = globalThis.fetch;
  const seen: Array<{ url: string; acceptLanguage: string | null }> = [];

  function stubUadp(opts: { manifest: unknown; contentLanguage?: string | null }) {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      // The stub provider is a real socket — let its traffic through untouched.
      if (url.includes(`:${providerServer.port}`)) return realFetch(input, init);
      const headers = new Headers(init?.headers ?? {});
      seen.push({ url, acceptLanguage: headers.get("accept-language") });
      if (url.endsWith("/.well-known/uadp.json")) {
        return new Response(JSON.stringify(opts.manifest), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(fresh(protocolFeed)), {
        headers: {
          "content-type": "application/json",
          ...(opts.contentLanguage ? { "content-language": opts.contentLanguage } : {}),
        },
      });
    }) as typeof fetch;
  }

  it("asks every content endpoint in the user's language and reads the answer back", async () => {
    seen.length = 0;
    stubUadp({ manifest: landingManifest, contentLanguage: "en" });
    try {
      const result = await executeToolCall(
        "search_herald",
        { query: "uadp" },
        { language: { tags: ["es"], target: "es", translate: "never" } }
      );
      expect(result.success).toBe(true);
      expect(result.language?.state).toBe("unsupported");
      expect(result.language?.served).toBe("en");
      expect(result.language?.accept_language).toBe("es");
      expect(result.language?.translation?.skipped).toBe("mode_never");

      const manifestCalls = seen.filter((s) => s.url.endsWith("/.well-known/uadp.json"));
      const contentCalls = seen.filter((s) => !s.url.endsWith("/.well-known/uadp.json"));
      expect(manifestCalls.length).toBe(1); // read once, then cached
      expect(contentCalls.length).toBeGreaterThan(0);
      for (const call of contentCalls) expect(call.acceptLanguage).toBe("es");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("widens the header with the variants the service declares", async () => {
    seen.length = 0;
    clearServiceLanguageCache();
    stubUadp({
      manifest: {
        ...landingManifest,
        languages: { default: "es-ES", content: ["es-ES"], negotiation: "accept_language" },
      },
      contentLanguage: "es-ES",
    });
    try {
      const result = await executeToolCall(
        "search_herald",
        { query: "uadp" },
        { language: { tags: ["es"], target: "es", translate: "always" } }
      );
      expect(result.language?.accept_language).toBe("es, es-ES;q=0.9");
      // es requested, es-ES served: the same language, so nothing is translated
      // and nothing is marked.
      expect(result.language?.state).toBe("as_requested");
      expect(providerCalls.length).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("sends no Accept-Language when no preference travelled", async () => {
    seen.length = 0;
    clearServiceLanguageCache();
    stubUadp({ manifest: landingManifest, contentLanguage: "en" });
    try {
      const result = await executeToolCall("search_herald", { query: "uadp" });
      expect(result.language?.state).toBe("not_negotiated");
      for (const call of seen) expect(call.acceptLanguage).toBeNull();
      // The manifest IS read, even with nothing to negotiate — attribution needs
      // its `provider` block on every fetch, and who published a panel cannot be
      // allowed to depend on whether the user ever set a language. Once, though:
      // the same cached document serves both readers.
      expect(seen.filter((s) => s.url.endsWith("/.well-known/uadp.json")).length).toBe(1);
      expect(result.publisher).toEqual({
        name: (landingManifest.provider as any).name,
        domain: (landingManifest.provider as any).domain,
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("keeps working when the manifest is unreachable", async () => {
    seen.length = 0;
    clearServiceLanguageCache();
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes(`:${providerServer.port}`)) return realFetch(input, init);
      if (url.endsWith("/.well-known/uadp.json")) return new Response("nope", { status: 500 });
      return new Response(JSON.stringify(fresh(protocolFeed)), {
        headers: { "content-type": "application/json", "content-language": "en" },
      });
    }) as typeof fetch;
    try {
      const result = await executeToolCall(
        "search_herald",
        { query: "uadp" },
        { language: { tags: ["es"], target: "es", translate: "never" } }
      );
      expect(result.success).toBe(true);
      expect(result.language?.declared).toBe(false);
      expect(result.language?.state).toBe("unsupported");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Cost and failure
 * ──────────────────────────────────────────────────────────────────── */

describe("cost", () => {
  it("records translation spend on the same month as every other call", async () => {
    const store = getMeteringStore();
    const before = store.spentMicros();
    await translateFields({
      serviceId: "astral",
      objects: [fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"))],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(store.spentMicros()).toBeGreaterThan(before);
  });
});

describe("failure never loses the original", () => {
  const panelOf = () => fresh(overviewFeed.items.find((i: any) => i.id === "astral_overview"));

  it("a provider error leaves the content exactly as the service sent it", async () => {
    // 4xx so the provider is not put in cooldown for the rest of the file.
    respond = () => new Response("bad request", { status: 400 });
    const panel = panelOf();
    const result = await translateFields({
      serviceId: "astral",
      objects: [panel],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(result.translated).toBe(0);
    expect(result.failed).toBe("error");
    expect(panel.label).toBe(panelOf().label);
    expect(panel.translation).toBeUndefined();
    expect(panel.lang).toBeUndefined();
  });

  it("an unparseable answer is a failure, not a write", async () => {
    respond = (call) =>
      Response.json({ model: call.model, choices: [{ message: { content: "Sure! Here you go:" } }] });
    const panel = panelOf();
    const result = await translateFields({
      serviceId: "astral",
      objects: [panel],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
    });
    expect(result.translated).toBe(0);
    expect(result.failed).toBe("error");
    expect(panel.label).toBe(panelOf().label);
  });

  it("reports the failure on the flow's report without hiding the content", async () => {
    respond = () => new Response("bad request", { status: 400 });
    const data = fresh(protocolFeed);
    const report = await negotiateResponse({
      serviceId: "astral",
      info: landingLanguages,
      pref: { tags: ["es"], target: "es", translate: "always" },
      data,
      contentLanguage: "en",
      acceptLanguage: "es",
    });
    expect(report.state).toBe("unsupported");
    expect(report.translation?.failed).toBe("error");
    expect(report.translation?.translated).toBe(0);
    expect(data.items[0].label).toBe(protocolFeed.items[0].label);
  });

  // LAST: a timeout marks the stub provider as cooling down, which would make
  // any later provider call in this file fail for the wrong reason.
  it("a timeout degrades to untranslated, marked", async () => {
    respond = async (call) => {
      await new Promise((r) => setTimeout(r, 300));
      return Response.json({ model: call.model, choices: [{ message: { content: "[]" } }] });
    };
    const panel = panelOf();
    const result = await translateFields({
      serviceId: "astral",
      objects: [panel],
      from: "en",
      to: "es",
      languages: landingLanguages.languages,
      timeoutMs: 40,
    });
    expect(result.translated).toBe(0);
    expect(result.failed).toBe("timeout");
    expect(panel.label).toBe(panelOf().label);
    expect(panel.translation).toBeUndefined();
  });
});
