import { defineConfig } from "astro/config";
import solidJs from "@astrojs/solid-js";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";

// URL policy: a page has no trailing slash (nginx serves it either way); only the
// site root and a locale root (/, /es/) keep it. It is the canonical each page
// declares, so the sitemap and the hreflang alternates must say the same.
const pageUrl = (url) => {
  const u = new URL(url);
  if (u.pathname.length > 1 && !/^\/[a-z]{2}\/$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.href;
};

export default defineConfig({
  integrations: [
    solidJs(),
    sitemap({
      // Same URLs as the canonical of each page, plus x-default (the English page) like the <head>.
      serialize(item) {
        const url = pageUrl(item.url);
        const links = (item.links ?? []).map((l) => ({ ...l, url: pageUrl(l.url) }));
        const en = links.find((l) => l.lang === "en");
        if (en) links.push({ url: en.url, lang: "x-default" });
        return { ...item, url, links };
      },
      // Adds the hreflang alternates of every page to the sitemap. The values are the
      // hreflang of each locale (src/i18n/locales.ts, LOCALE_INFO).
      i18n: {
        defaultLocale: "en",
        locales: {
          en: "en",
          es: "es",
          zh: "zh-CN",
          hi: "hi",
          ar: "ar",
          fr: "fr",
          pt: "pt-BR",
          ru: "ru",
          ja: "ja",
          de: "de",
          pl: "pl",
          it: "it",
        },
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  output: "static",
  site: "https://astrallab.dev",
  // English keeps the unprefixed URLs; every other locale is /<code>/<page> (pages and docs).
  i18n: {
    defaultLocale: "en",
    locales: ["en", "es", "zh", "hi", "ar", "fr", "pt", "ru", "ja", "de", "pl", "it"],
    routing: { prefixDefaultLocale: false },
  },
});
