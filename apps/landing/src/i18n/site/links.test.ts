import { describe, expect, it } from "vitest";
import { PREFIXED_LOCALES } from "../locales";
import { detectLocale, richText } from "./links";

const supported = PREFIXED_LOCALES as readonly string[];

describe("detectLocale", () => {
  it("picks the first browser language the site has", () => {
    expect(detectLocale(["es-ES", "en"], supported)).toBe("es");
    expect(detectLocale(["pt-PT"], supported)).toBe("pt");
    expect(detectLocale(["pt-BR"], supported)).toBe("pt");
    expect(detectLocale(["ar-EG"], supported)).toBe("ar");
    expect(detectLocale(["JA"], supported)).toBe("ja");
    expect(detectLocale(["nl-NL", "de-AT"], supported)).toBe("de");
  });

  it("stays on English when English comes first or nothing matches", () => {
    expect(detectLocale(["en-US", "es"], supported)).toBeNull();
    expect(detectLocale(["nl", "sv"], supported)).toBeNull();
    expect(detectLocale([], supported)).toBeNull();
    expect(detectLocale([""], supported)).toBeNull();
  });

  it("maps only Simplified Chinese tags to zh", () => {
    expect(detectLocale(["zh-CN"], supported)).toBe("zh");
    expect(detectLocale(["zh-Hans-SG"], supported)).toBe("zh");
    expect(detectLocale(["zh"], supported)).toBe("zh");
    expect(detectLocale(["zh-TW"], supported)).toBeNull();
    expect(detectLocale(["zh-Hant-HK", "fr"], supported)).toBe("fr");
  });

  it("only returns a locale the page offers", () => {
    expect(detectLocale(["es"], ["fr"])).toBeNull();
  });

  it("survives being inlined as source text", () => {
    const inlined = new Function(`return ${detectLocale.toString()}`)() as typeof detectLocale;
    expect(inlined(["fr-CA"], supported)).toBe("fr");
  });
});

describe("richText arrows", () => {
  it("marks the diagonal arrow so right-to-left pages can mirror it", () => {
    expect(richText('Go <span aria-hidden="true">↗</span>', "ar")).toBe('Go <span class="rtl-flip" aria-hidden="true">↗</span>');
  });
});
