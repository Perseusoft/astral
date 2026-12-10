/**
 * Technical SEO of the built site (`apps/landing/dist`, from `pnpm --filter @astral/landing build`):
 * titles, descriptions, canonical, hreflang, Open Graph, JSON-LD, headings, images and the sitemap, for
 * every page of every locale. Skipped when dist/ does not exist. Reads the HTML as text: no DOM needed.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOCALES, LOCALE_INFO, type Locale } from "./i18n/locales";

const ORIGIN = "https://astrallab.dev";
const landing = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(landing, "dist");
const built = existsSync(join(dist, "index.html"));

interface Page {
  file: string;
  locale: Locale;
  /** English-style path without the locale prefix: `/`, `/docs/tools`, `/vs/arc`. */
  path: string;
  /** Canonical URL the page must declare. */
  url: string;
  noindex: boolean;
  html: string;
  head: string;
  body: string;
  title: string;
  description: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "_astro") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".html")) out.push(p);
  }
  return out;
}

const decode = (s: string): string =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const attr = (tag: string, name: string): string | undefined => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]) : undefined;
};
const tags = (html: string, re: RegExp): string[] => html.match(re) ?? [];
const meta = (head: string, key: "name" | "property", value: string): string | undefined => {
  const tag = tags(head, /<meta\b[^>]*>/g).find((t) => attr(t, key) === value);
  return tag ? attr(tag, "content") : undefined;
};
const metaAll = (head: string, key: "name" | "property", value: string): string[] =>
  tags(head, /<meta\b[^>]*>/g)
    .filter((t) => attr(t, key) === value)
    .map((t) => attr(t, "content") ?? "");

function load(): Page[] {
  return walk(dist).map((file) => {
    const rel = relative(dist, file).split("\\").join("/");
    let route = rel === "404.html" ? "404" : rel.replace(/(^|\/)index\.html$/, "");
    const first = route.split("/")[0];
    const locale = (LOCALES as readonly string[]).includes(first) && first !== "en" ? (first as Locale) : "en";
    const inLocale = locale === "en" ? route : route.slice(first.length + 1);
    const path = "/" + inLocale;
    // Home pages keep the trailing slash (`/`, `/es/`); every other page has none.
    const url = ORIGIN + (route === "" ? "/" : locale !== "en" && inLocale === "" ? `/${locale}/` : `/${route}`);
    const html = readFileSync(file, "utf8");
    const [head, body] = [html.split("</head>")[0], html.split("</head>")[1] ?? ""];
    const title = decode((head.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? "");
    const description = meta(head, "name", "description") ?? "";
    return { file: rel, locale, path, url, noindex: /name="robots" content="noindex/.test(head), html, head, body, title, description };
  });
}

const pages = built ? load() : [];
const indexable = pages.filter((p) => !p.noindex);
const byUrl = new Map(indexable.map((p) => [p.url, p]));
const CJK: Locale[] = ["zh", "ja"];
const titleMax = (l: Locale) => (CJK.includes(l) ? 40 : 60);
const descRange = (l: Locale): [number, number] => (CJK.includes(l) ? [40, 100] : [70, 160]);

describe.skipIf(!built)("built site SEO", () => {
  it("builds every page in every locale (15 indexable pages + the 404)", () => {
    expect(indexable.length).toBe(15 * LOCALES.length);
    expect(pages.filter((p) => p.noindex).length).toBe(LOCALES.length);
  });

  it("has <html lang> and dir for the locale", () => {
    for (const p of pages) {
      const tag = p.html.match(/<html\b[^>]*>/)![0];
      expect(attr(tag, "lang"), p.file).toBe(LOCALE_INFO[p.locale].htmlLang);
      expect(attr(tag, "dir"), p.file).toBe(LOCALE_INFO[p.locale].dir);
    }
  });

  it("has exactly one h1 per page", () => {
    for (const p of pages) expect(tags(p.body, /<h1[\s>]/g).length, p.file).toBe(1);
  });

  it("has a title and a description of a sensible length", () => {
    for (const p of indexable) {
      expect(p.title, p.file).not.toBe("");
      expect(p.title.length, `${p.file} title "${p.title}"`).toBeLessThanOrEqual(titleMax(p.locale));
      const [min, max] = descRange(p.locale);
      expect(p.description.length, `${p.file} description "${p.description}"`).toBeGreaterThanOrEqual(min);
      expect(p.description.length, `${p.file} description "${p.description}"`).toBeLessThanOrEqual(max);
    }
  });

  it("has a unique title and description per page within a locale", () => {
    for (const locale of LOCALES) {
      const mine = indexable.filter((p) => p.locale === locale);
      expect(new Set(mine.map((p) => p.title)).size, `${locale} titles`).toBe(mine.length);
      expect(new Set(mine.map((p) => p.description)).size, `${locale} descriptions`).toBe(mine.length);
    }
  });

  it("translates the title and description (not the English ones) outside English", () => {
    const en = new Map(indexable.filter((p) => p.locale === "en").map((p) => [p.path, p]));
    for (const p of indexable.filter((x) => x.locale !== "en")) {
      const source = en.get(p.path)!;
      // The title of the UADP page is the protocol's own name.
      if (p.path !== "/uadp") expect(p.title, `${p.file} title`).not.toBe(source.title);
      expect(p.description, `${p.file} description`).not.toBe(source.description);
    }
  });

  it("runs the browser-language redirect only on English pages, and never for crawlers or automation", () => {
    for (const p of indexable) {
      const redirects = p.head.includes("location.replace(");
      expect(redirects, p.file).toBe(p.locale === "en");
      if (redirects) expect(p.head, p.file).toMatch(/navigator\.webdriver\|\|\/bot\|crawl/);
    }
  });

  it("has no keywords meta (obsolete) and no robots noindex on indexable pages", () => {
    for (const p of pages) expect(meta(p.head, "name", "keywords"), p.file).toBeUndefined();
    for (const p of indexable) expect(meta(p.head, "name", "robots"), p.file).toMatch(/^index, follow/);
    for (const p of pages.filter((x) => x.noindex)) expect(meta(p.head, "name", "robots"), p.file).toMatch(/noindex/);
  });

  it("declares an absolute, self-referencing canonical with the site's slash policy", () => {
    for (const p of indexable) {
      const canon = tags(p.head, /<link\b[^>]*>/g).filter((t) => attr(t, "rel") === "canonical");
      expect(canon.length, p.file).toBe(1);
      expect(attr(canon[0], "href"), p.file).toBe(p.url);
      expect(p.url.endsWith("/") ? /^https:\/\/astrallab\.dev\/(?:[a-z]{2}\/)?$/.test(p.url) : true, p.file).toBe(true);
    }
  });

  it("has a complete, reciprocal hreflang set with x-default", () => {
    for (const p of indexable) {
      const alts = tags(p.head, /<link\b[^>]*>/g)
        .filter((t) => attr(t, "rel") === "alternate" && attr(t, "hreflang"))
        .map((t) => [attr(t, "hreflang")!, attr(t, "href")!] as const);
      const map = new Map(alts);
      expect(alts.length, `${p.file} duplicate hreflang`).toBe(map.size);
      expect([...map.keys()].sort(), p.file).toEqual([...LOCALES.map((l) => LOCALE_INFO[l].hreflang), "x-default"].sort());
      expect(map.get(LOCALE_INFO[p.locale].hreflang), `${p.file} self`).toBe(p.url);
      const enUrl = [...byUrl.values()].find((x) => x.locale === "en" && x.path === p.path)!.url;
      expect(map.get("x-default"), `${p.file} x-default`).toBe(enUrl);
      for (const l of LOCALES) {
        const target = byUrl.get(map.get(LOCALE_INFO[l].hreflang)!);
        expect(target, `${p.file} -> ${l} exists`).toBeDefined();
        expect(target!.path, `${p.file} -> ${l} same page`).toBe(p.path);
        const back = tags(target!.head, /<link\b[^>]*>/g).find(
          (t) => attr(t, "rel") === "alternate" && attr(t, "hreflang") === LOCALE_INFO[p.locale].hreflang,
        );
        expect(back && attr(back, "href"), `${p.file} <-> ${l} reciprocal`).toBe(p.url);
      }
    }
  });

  it("has Open Graph and Twitter tags that agree with the page", () => {
    for (const p of indexable) {
      expect(meta(p.head, "property", "og:title"), p.file).toBe(p.title);
      expect(meta(p.head, "property", "og:description"), p.file).toBe(p.description);
      expect(meta(p.head, "property", "og:url"), p.file).toBe(p.url);
      expect(meta(p.head, "property", "og:type"), p.file).toBe("website");
      expect(meta(p.head, "property", "og:image"), p.file).toBe(`${ORIGIN}/og-image.png`);
      expect(meta(p.head, "property", "og:image:alt"), p.file).toBeTruthy();
      expect(meta(p.head, "property", "og:locale"), p.file).toBe(LOCALE_INFO[p.locale].ogLocale);
      expect(metaAll(p.head, "property", "og:locale:alternate").sort(), p.file).toEqual(
        LOCALES.filter((l) => l !== p.locale).map((l) => LOCALE_INFO[l].ogLocale).sort(),
      );
      expect(meta(p.head, "name", "twitter:card"), p.file).toBe("summary_large_image");
      expect(meta(p.head, "name", "twitter:title"), p.file).toBe(p.title);
      expect(meta(p.head, "name", "twitter:description"), p.file).toBe(p.description);
      expect(meta(p.head, "name", "twitter:image"), p.file).toBe(`${ORIGIN}/og-image.png`);
    }
  });

  it("ships an og-image of the size it declares", () => {
    const png = readFileSync(join(dist, "og-image.png"));
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(png.length).toBeLessThan(300_000);
    for (const p of indexable) {
      expect(meta(p.head, "property", "og:image:width")).toBe("1200");
      expect(meta(p.head, "property", "og:image:height")).toBe("630");
    }
  });

  it("has valid JSON-LD: Organization, WebSite, a SoftwareApplication on the home page only, breadcrumbs on subpages", () => {
    for (const p of indexable) {
      const blocks = [...p.head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
      const types = blocks.map((b) => b["@type"]);
      expect(types, p.file).toContain("Organization");
      expect(types, p.file).toContain("WebSite");
      const isHome = p.path === "/";
      expect(types.includes("SoftwareApplication"), `${p.file} SoftwareApplication`).toBe(isHome);
      expect(types.includes("BreadcrumbList"), `${p.file} BreadcrumbList`).toBe(!isHome);
      for (const b of blocks) {
        expect(b["@context"], p.file).toBe("https://schema.org");
        // The product blocks never claim open source (the repository is private). FAQ answers are
        // page copy: "Is UADP open source?" is answered there, about the spec.
        if (b["@type"] !== "FAQPage") expect(JSON.stringify(b), p.file).not.toMatch(/open[- ]source|código abierto|\bMIT\b/);
        if (b["@type"] === "SoftwareApplication") {
          expect(b.offers, p.file).toMatchObject({ "@type": "Offer", price: 0, priceCurrency: "USD" });
          expect(b.applicationCategory).toBe("BrowserApplication");
          expect(b.operatingSystem).toBeTruthy();
          expect(b.description).toBe(p.description);
        }
        if (b["@type"] === "BreadcrumbList") {
          const items = b.itemListElement as { position: number; name: string; item: string }[];
          expect(items.map((i) => i.position), p.file).toEqual(items.map((_, i) => i + 1));
          for (const i of items) {
            expect(i.name, p.file).toBeTruthy();
            expect(byUrl.has(i.item), `${p.file} breadcrumb ${i.item} is a built page`).toBe(true);
          }
          expect(items[items.length - 1].item, p.file).toBe(p.url);
        }
        if (b["@type"] === "FAQPage") {
          // FAQ markup only for questions the page shows.
          const text = decode(p.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
          for (const q of b.mainEntity as { name: string }[]) {
            expect(text, `${p.file} FAQ "${q.name}" is visible`).toContain(q.name.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          }
        }
      }
    }
  });

  it("gives every image alt text and dimensions, and every link a name", () => {
    for (const p of pages) {
      for (const img of tags(p.body, /<img\b[^>]*>/g)) {
        expect(attr(img, "alt"), `${p.file} ${img}`).toBeDefined();
        expect(attr(img, "width"), `${p.file} ${img}`).toBeTruthy();
        expect(attr(img, "height"), `${p.file} ${img}`).toBeTruthy();
      }
      for (const m of p.body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
        const named = /\saria-label="[^"]+"/.test(m[1]) || m[2].replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<(?!img\b[^>]*\salt="[^"]+")[^>]+>/g, "").trim() !== "";
        expect(named, `${p.file} link without a name: ${m[0].slice(0, 120)}`).toBe(true);
      }
    }
  });

  it("links the Markdown twin of every docs page, and the twin exists", () => {
    for (const p of indexable.filter((x) => x.path.startsWith("/docs"))) {
      const link = tags(p.head, /<link\b[^>]*>/g).find((t) => attr(t, "type") === "text/markdown");
      expect(link, p.file).toBeDefined();
      const href = attr(link!, "href")!;
      expect(href, p.file).toBe(`${p.url}.md`);
      expect(existsSync(join(dist, new URL(href).pathname)), `${p.file} twin`).toBe(true);
    }
  });

  it("lists every indexable page (and only those) in the sitemap with canonical URLs and alternates", () => {
    const xml = readFileSync(join(dist, "sitemap-0.xml"), "utf8");
    const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
    const locs = entries.map((e) => e.match(/<loc>([^<]*)<\/loc>/)![1]);
    expect([...locs].sort()).toEqual(indexable.map((p) => p.url).sort());
    for (const e of entries) {
      const links = [...e.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)];
      expect(links.length, e.slice(0, 80)).toBe(LOCALES.length + 1);
      expect(links.some((l) => l[1] === "x-default")).toBe(true);
      for (const l of links) expect(byUrl.has(l[2]), `sitemap alternate ${l[2]}`).toBe(true);
    }
    expect(readFileSync(join(dist, "sitemap-index.xml"), "utf8")).toContain(`${ORIGIN}/sitemap-0.xml`);
    expect(readFileSync(join(dist, "robots.txt"), "utf8")).toContain(`Sitemap: ${ORIGIN}/sitemap-index.xml`);
  });

  it("ships the icons the head points to", () => {
    for (const f of ["favicon.svg", "favicon.png", "favicon.ico", "apple-touch-icon.png", "site.webmanifest", "icon-192.png", "icon-512.png"]) {
      expect(existsSync(join(dist, f)), f).toBe(true);
    }
    JSON.parse(readFileSync(join(dist, "site.webmanifest"), "utf8"));
  });
});
