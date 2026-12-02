import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import { resolve } from 'path';

export default defineConfig({
  plugins: [solidPlugin()],

  server: {
    port: 1420,
    strictPort: true,
  },

  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@astral/uadp-core': resolve(__dirname, '../../packages/uadp-core/src'),
      '@astral/uadp-renderer': resolve(__dirname, '../../packages/uadp-renderer/src'),
      '@astral/astral-ui': resolve(__dirname, '../../packages/astral-ui/src'),
    },
  },

  build: {
    target: 'esnext',

    // Three HTML entries (the tab windows' chrome bar is `tabwin.html`, #165), because the Picture-in-Picture window is a second
    // webview and needs a document of its own. `WebviewUrl::App("pip.html")`
    // in `src-tauri/src/pip.rs` resolves against `frontendDist`, so `pip.html`
    // has to be emitted at the root of `dist/` — which is what listing it here
    // does. Naming `index` as well is required: the moment `input` is set,
    // Vite stops assuming `index.html`, and omitting it would ship a bundle
    // with only the PiP window in it.
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        pip: resolve(__dirname, 'pip.html'),
        tabwin: resolve(__dirname, 'tabwin.html'),
      },
    },
  },
});
