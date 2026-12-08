import { defineConfig } from "astro/config";
import solidJs from "@astrojs/solid-js";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  integrations: [
    solidJs(),
    sitemap({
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
