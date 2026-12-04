import vue from "@vitejs/plugin-vue";
import { defineConfig, loadEnv } from "vite";
import { mockApiPlugin } from "./mock-plugin";

// The SPA is served by the downloads-counter Worker at /admin/ (delivery 4).
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const mock = command === "serve" && (mode === "mock" || env.VITE_ADMIN_MOCK === "1");
  return {
    base: "/admin/",
    plugins: [vue(), ...(mock ? [mockApiPlugin()] : [])],
    build: { outDir: "dist", emptyOutDir: true },
  };
});
