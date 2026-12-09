import { describe, expect, it } from "vitest";
import { DOWNLOADS } from "../../data/downloads";
import { LOCALES, LOCALE_INFO, PREFIXED_LOCALES, type Locale } from "../locales";
import { OVERRIDES, extraKeys, getSiteStrings, leaves, mergeStrings, missingKeys } from "./catalog";
import { CLASS_ALIASES } from "./classes";
import { en } from "./en";
import { alternatePaths, localizePath, richText, splitLocalePath } from "./links";

const reference = leaves(en);
const tags = (s: string) => (s.match(/<\/?[a-z]+/g) ?? []).sort().join(",");
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
const hrefs = (s: string) => (s.match(/href="[^"]*"/g) ?? []).join(",");
const aliases = (s: string) => (s.match(/class="@c\d+"/g) ?? []).sort().join(",");

describe("site catalogs: completeness report", () => {
  // Translations arrive file by file. The report lists what each locale still lacks;
  // SITE_I18N_STRICT=1 turns a missing key into a failure, for the day a locale is "done".
  const strict = process.env.SITE_I18N_STRICT === "1";

  it("lists the missing keys of every locale", () => {
    const rows = PREFIXED_LOCALES.map((locale) => {
      const missing = missingKeys(locale);
      return {
        locale,
        translated: reference.length - missing.length,
        missing: missing.length,
        total: reference.length,
        first: missing.slice(0, 3).join(", "),
      };
    });
    console.info(`site catalog: ${reference.length} keys in en.ts\n` + rows.map((r) => `  ${r.locale}: ${r.translated}/${r.total} translated, ${r.missing} missing${r.first ? ` (first: ${r.first})` : ""}`).join("\n"));
    if (strict) expect(rows.filter((r) => r.missing > 0).map((r) => r.locale)).toEqual([]);
    expect(rows).toHaveLength(LOCALES.length - 1);
  });

  it("has a catalog file for every locale", () => {
    expect(Object.keys(OVERRIDES).sort()).toEqual([...LOCALES].sort());
  });

  it("English is complete: no empty text", () => {
    expect(reference.filter(([, v]) => v === "").map(([p]) => p)).toEqual([]);
  });
});

describe("site catalogs: what a locale provides stays valid", () => {
  for (const locale of PREFIXED_LOCALES) {
    describe(locale, () => {
      const own = leaves(OVERRIDES[locale]);
      const source = new Map(reference);

      it("defines only keys that English defines", () => {
        expect(extraKeys(locale)).toEqual([]);
      });

      it("keeps the HTML tags, placeholders, links and class aliases of the English text", () => {
        for (const [path, text] of own) {
          const original = source.get(path);
          if (original === undefined || text === "") continue;
          expect(tags(text), path).toBe(tags(original));
          expect(placeholders(text), path).toBe(placeholders(original));
          expect(hrefs(text), path).toBe(hrefs(original));
          expect(aliases(text), path).toBe(aliases(original));
        }
      });

      it("does not make public claims about the licence", () => {
        for (const [path, text] of own) {
          expect(text, path).not.toMatch(/open.?source|código abierto|code source ouvert/i);
          // MIT is named only for the UADP specification, as the English copy does.
          if (/\bMIT\b/.test(text)) expect(text, path).toMatch(/UADP/);
        }
      });

      it("renders a complete catalog, English where a key is missing", () => {
        const full = leaves(getSiteStrings(locale)).map(([p]) => p);
        expect(full).toEqual(reference.map(([p]) => p));
      });
    });
  }
});

describe("site catalog contents", () => {
  it("has the downloads texts of every row in the data file", () => {
    for (const d of DOWNLOADS) {
      expect(en.downloads.items[d.id], d.id).toEqual({ label: d.label, note: d.note });
    }
  });

  it("only uses class aliases that classes.ts defines", () => {
    for (const [path, text] of reference) {
      for (const m of text.matchAll(/class="(@c\d+)"/g)) expect(CLASS_ALIASES[m[1]], `${path}: ${m[1]}`).toBeTypeOf("string");
    }
  });
});

describe("mergeStrings", () => {
  it("falls back to the base for absent and empty keys, recursing into lists", () => {
    const base = { a: "x", list: [{ t: "1" }, { t: "2" }], n: { b: "y" } };
    expect(mergeStrings(base, { a: "", list: [{ t: "uno" }], n: {} })).toEqual({ a: "x", list: [{ t: "uno" }, { t: "2" }], n: { b: "y" } });
  });
});

describe("locale info", () => {
  it("names every language in itself and marks Arabic right-to-left", () => {
    expect(new Set(LOCALES.map((l) => LOCALE_INFO[l].label)).size).toBe(12);
    expect(LOCALE_INFO.ar.dir).toBe("rtl");
    for (const l of LOCALES.filter((x) => x !== "ar")) expect(LOCALE_INFO[l].dir).toBe("ltr");
    expect(LOCALE_INFO.zh.htmlLang).toBe("zh-CN");
    expect(LOCALE_INFO.pt.htmlLang).toBe("pt-BR");
  });
});

describe("links", () => {
  it("keeps English unprefixed and prefixes the other locales", () => {
    expect(localizePath("/uadp", "en")).toBe("/uadp");
    expect(localizePath("/uadp", "zh")).toBe("/zh/uadp");
    expect(localizePath("/", "ar")).toBe("/ar/");
    expect(localizePath("/#download", "ja")).toBe("/ja/#download");
    expect(localizePath("/docs/tools", "de")).toBe("/de/docs/tools");
    expect(localizePath("/use-cases/email", "pl")).toBe("/pl/use-cases/email");
  });

  it("leaves assets, feeds and external links alone", () => {
    for (const p of ["/llms.txt", "/uadp/v1/site.json", "/og-image.png", "//cdn.example/x", "https://x.dev/uadp", "#top"]) {
      expect(localizePath(p, "fr")).toBe(p);
    }
  });

  it("splits a pathname into locale and page, and back", () => {
    expect(splitLocalePath("/ar/vs/arc")).toEqual({ locale: "ar", path: "/vs/arc" });
    expect(splitLocalePath("/zh")).toEqual({ locale: "zh", path: "/" });
    expect(splitLocalePath("/vs/arc")).toEqual({ locale: "en", path: "/vs/arc" });
    expect(splitLocalePath("/en/uadp").locale).toBe("en"); // /en is not a route
    for (const locale of LOCALES) {
      const path = localizePath("/manifesto", locale as Locale);
      expect(splitLocalePath(path)).toEqual({ locale, path: "/manifesto" });
    }
  });

  it("gives the same page in every locale for the switcher", () => {
    const alts = alternatePaths("/es/use-cases/banking/");
    expect(alts).toHaveLength(12);
    expect(alts.find((a) => a.locale === "en")?.path).toBe("/use-cases/banking");
    expect(alts.find((a) => a.locale === "ru")?.path).toBe("/ru/use-cases/banking");
  });

  it("expands class aliases and localizes links of a catalog text", () => {
    const html = 'See <a href="/uadp" class="@c3">UADP</a>, <a href="https://x.dev">x</a> and <a href="/llms.txt">llms</a>.';
    const out = richText(html, "ja");
    expect(out).toContain('href="/ja/uadp"');
    expect(out).toContain(`class="${CLASS_ALIASES["@c3"]}"`);
    expect(out).toContain('href="https://x.dev"');
    expect(out).toContain('href="/llms.txt"');
    expect(richText(html, "en")).toContain('href="/uadp"');
  });
});
