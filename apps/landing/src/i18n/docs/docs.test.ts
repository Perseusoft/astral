import { describe, expect, it } from "vitest";
import { DOCS } from "./index";
import { en } from "./en";
import { LOCALES, DOCS_SLUGS, docsPath, fmt, localizeLinks, parseDocsPath } from "../locales";

type Json = string | string[] | Json[] | { [k: string]: Json };

/** Every string leaf with its path; arrays are indexed. */
function leaves(value: Json, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v as Json, `${path}[${i}]`));
  return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

const reference = leaves(en as unknown as Json);
const tags = (s: string) => (s.match(/<\/?[a-z]+/g) ?? []).sort().join(",");
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
const hrefs = (s: string) => (s.match(/href="[^"]*"/g) ?? []).join(",");

describe("docs dictionaries", () => {
  for (const locale of LOCALES.filter((l) => l !== "en")) {
    describe(locale, () => {
      const own = leaves(DOCS[locale] as unknown as Json);
      const byPath = new Map(own);

      it("has exactly the keys of the English dictionary", () => {
        expect(own.map(([p]) => p).sort()).toEqual(reference.map(([p]) => p).sort());
      });

      it("keeps the HTML tags, placeholders and links of the English text", () => {
        for (const [path, source] of reference) {
          const text = byPath.get(path) ?? "";
          expect(tags(text), path).toBe(tags(source));
          expect(placeholders(text), path).toBe(placeholders(source));
          expect(hrefs(text), path).toBe(hrefs(source));
        }
      });

      it("fills every text that English fills", () => {
        for (const [path, source] of reference) {
          if (source !== "") expect(byPath.get(path), path).not.toBe("");
        }
      });

      it("does not make public claims about the licence", () => {
        for (const [path, text] of own) {
          expect(text, path).not.toMatch(/open.?source|código abierto|code source ouvert/i);
          expect(text, path).not.toMatch(/\bMIT\b/); // case-sensitive: "mit" is a German word
        }
      });
    });
  }

  it("says Windows is not verified on every locale", () => {
    for (const locale of LOCALES) {
      const windows = DOCS[locale].platforms.platforms.find((p) => p.name === "Windows");
      expect(windows?.status, locale).toContain("<strong>");
    }
  });
});

describe("locale helpers", () => {
  it("keeps English at the unprefixed URLs", () => {
    expect(docsPath("en")).toBe("/docs");
    expect(docsPath("en", "connect")).toBe("/docs/connect");
    expect(docsPath("es")).toBe("/es/docs");
    expect(docsPath("pt", "saved-tests")).toBe("/pt/docs/saved-tests");
  });

  it("round-trips every docs path", () => {
    for (const locale of LOCALES) {
      for (const slug of DOCS_SLUGS) {
        expect(parseDocsPath(docsPath(locale, slug))).toEqual({ locale, slug });
      }
    }
    expect(parseDocsPath("/en/docs")).toBeUndefined();
    expect(parseDocsPath("/uadp")).toBeUndefined();
  });

  it("rewrites internal docs links only", () => {
    const html = '<a href="/docs/tools">a</a> <a href="/#download">b</a>';
    expect(localizeLinks(html, "fr")).toBe('<a href="/fr/docs/tools">a</a> <a href="/#download">b</a>');
    expect(localizeLinks(html, "en")).toBe(html);
  });

  it("replaces placeholders and leaves unknown ones", () => {
    expect(fmt("{a} of {b} {c}", { a: 1, b: 2 })).toBe("1 of 2 {c}");
  });
});
