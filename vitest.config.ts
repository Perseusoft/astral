import { defineConfig } from 'vitest/config';

// packages/astral-gateway and packages/astral-sentinel use Bun's test runner
// (`bun test`) and import `bun:test`. They are NOT compatible with Vitest and
// must be excluded from the root `pnpm test` (`vitest run`).
export default defineConfig({
  test: {
    // No vitest tests yet — Rust uses cargo test, gateway/sentinel use bun test.
    // Don't fail when no test files match.
    passWithNoTests: true,
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/target/**',
      'ref/**',
      'packages/astral-gateway/**',
      'packages/astral-sentinel/**',
    ],
  },
});
