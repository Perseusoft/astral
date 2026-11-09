import { defineConfig } from 'vitest/config';

// Unit tests cover the modules without a `vscode` import (src/cli, src/model,
// src/mcp/client.ts). The VS Code layer is exercised by hand / in the editor.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
