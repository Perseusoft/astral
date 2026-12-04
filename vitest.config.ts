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
      // Vue panel: its own jsdom + Vue plugin config (`pnpm --filter @astral/admin test`).
      'packages/astral-admin/**',
      // Agent worktrees are full copies of the repo living inside it. Without
      // this, every test file in every worktree is collected twice over —
      // and the gateway ones fail to import at all, since a worktree has no
      // node_modules. The run then reports failed FILES while every real test
      // passes, which reads like a regression and is not one.
      '.claude/worktrees/**',
      // Plugin mock + conformance tests use Node's own runner (`node --test`),
      // run by their own CI step.
      'tools/mock-plugins/**',
      // node:test file (the reports-to-issues script), run by its own CI step.
      'scripts/reports-to-issues.test.mjs',
    ],
  },
});
