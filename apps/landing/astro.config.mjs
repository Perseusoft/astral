import { defineConfig } from "astro/config";
import solidJs from "@astrojs/solid-js";
import tailwindcss from "@tailwindcss/vite";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  integrations: [solidJs(), sitemap()],
  vite: {
    plugins: [tailwindcss()],
  },
  output: "static",
  site: "https://astral.perseusoft.tech",
});
