import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DOCS_SLUGS, LOCALES, LOCALE_INFO, PREFIXED_LOCALES, docsPath } from "./locales";
import { SITE_PAGES } from "./routes";
import { localizePath } from "./site/links";

const here = dirname(fileURLToPath(import.meta.url));
const landing = join(here, "..", "..");
const dist = join(landing, "dist");

/** Where the build writes a page of a locale. */
function builtFile(path: string, locale: (typeof LOCALES)[number]): string {
  const url = localizePath(path, locale).replace(/^\/|\/$/g, "");
  // Astro writes the root 404 page as 404.html (what nginx serves); every other page as <path>/index.html.
  if (url === "404") return join(dist, "404.html");
  return join(dist, url, "index.html");
}

describe("site routes (source)", () => {
  it("has a view, an English route and a [lang] route for every page", () => {
    for (const { path, view } of SITE_PAGES) {
      expect(existsSync(join(landing, "src/views", `${view}.astro`)), `${view} view`).toBe(true);
      const file = path === "/" ? "index.astro" : `${path.slice(1)}.astro`;
      expect(existsSync(join(landing, "src/pages", file)), `en route ${file}`).toBe(true);
      const lang = readFileSync(join(landing, "src/pages/[lang]", file), "utf8");
      expect(lang, `[lang]/${file}`).toContain("getStaticPaths = langStaticPaths");
      expect(lang, `[lang]/${file}`).toContain(`views/${view}.astro`);
    }
  });

  it("configures every locale in astro.config.mjs", () => {
    const config = readFileSync(join(landing, "astro.config.mjs"), "utf8");
    for (const l of LOCALES) {
      expect(config, l).toContain(`"${l}"`);
      expect(config, `${l} hreflang`).toContain(`${l}: "${LOCALE_INFO[l].hreflang}"`);
    }
  });

  it("has a docs catalog file for every locale", () => {
    const files = readdirSync(join(here, "docs"));
    for (const l of LOCALES) expect(files, l).toContain(`${l}.ts`);
  });
});

// Needs `pnpm --filter @astral/landing build` first; the landing CI job runs it after the build.
describe.skipIf(!existsSync(join(dist, "index.html")))("site routes (build output)", () => {
  const pages = [...SITE_PAGES.map((p) => p.path)];

  it("has every marketing page in every locale", () => {
    const missing: string[] = [];
    for (const locale of LOCALES) for (const p of pages) if (!existsSync(builtFile(p, locale))) missing.push(`${locale} ${p}`);
    expect(missing).toEqual([]);
  });

  it("has every docs page and its Markdown twin in every locale", () => {
    const missing: string[] = [];
    for (const locale of LOCALES) {
      for (const slug of DOCS_SLUGS) {
        const html = join(dist, docsPath(locale, slug).replace(/^\//, ""), "index.html");
        const md = join(dist, `${docsPath(locale, slug).replace(/^\//, "")}.md`);
        if (!existsSync(html)) missing.push(html);
        if (!existsSync(md)) missing.push(md);
      }
    }
    expect(missing).toEqual([]);
  });

  it("sets lang, dir, og:locale and hreflang alternates on every page", () => {
    const bad: string[] = [];
    for (const locale of LOCALES) {
      const info = LOCALE_INFO[locale];
      for (const p of pages) {
        const html = readFileSync(builtFile(p, locale), "utf8");
        if (!html.includes(`<html lang="${info.htmlLang}" dir="${info.dir}"`)) bad.push(`${locale} ${p}: lang/dir`);
        if (!html.includes(`property="og:locale" content="${info.ogLocale}"`)) bad.push(`${locale} ${p}: og:locale`);
        if (p === "/404") continue; // noindex: no alternates
        for (const l of LOCALES) if (!html.includes(`hreflang="${LOCALE_INFO[l].hreflang}"`)) bad.push(`${locale} ${p}: hreflang ${l}`);
        if (!html.includes('hreflang="x-default"')) bad.push(`${locale} ${p}: x-default`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("serves Arabic right-to-left and Chinese left-to-right", () => {
    expect(readFileSync(builtFile("/uadp", "ar"), "utf8")).toContain('<html lang="ar" dir="rtl"');
    expect(readFileSync(builtFile("/uadp", "zh"), "utf8")).toContain('<html lang="zh-CN" dir="ltr"');
  });

  it("counts pages per locale", () => {
    const counts = LOCALES.map((l) => `${l}: ${pages.length + DOCS_SLUGS.length}`);
    console.info(`pages per locale (marketing ${pages.length} + docs ${DOCS_SLUGS.length}):\n  ${counts.join("\n  ")}`);
    expect(PREFIXED_LOCALES).toHaveLength(11);
  });
});
