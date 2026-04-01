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
  },
});
