import vue from "@vitejs/plugin-vue";
import { defineConfig, loadEnv } from "vite";
import { mockApiPlugin } from "./mock-plugin";

// The SPA is served by the local server (server.mjs) at the root of http://127.0.0.1:4590.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const mock = command === "serve" && (mode === "mock" || env.VITE_ADMIN_MOCK === "1");
  return {
    base: "/",
    plugins: [vue(), ...(mock ? [mockApiPlugin()] : [])],
    build: { outDir: "dist", emptyOutDir: true },
  };
});
