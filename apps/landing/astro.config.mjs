import { defineConfig } from "astro/config";
import solidJs from "@astrojs/solid-js";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  integrations: [
    solidJs(),
    sitemap({
      // Adds the hreflang alternates of the translated docs to the sitemap.
      i18n: {
        defaultLocale: "en",
        locales: { en: "en", es: "es", pt: "pt", fr: "fr", de: "de", it: "it" },
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  output: "static",
  site: "https://astrallab.dev",
  // English keeps the unprefixed URLs; the other docs locales are /<code>/docs/...
  i18n: {
    defaultLocale: "en",
    locales: ["en", "es", "pt", "fr", "de", "it"],
    routing: { prefixDefaultLocale: false },
  },
});
