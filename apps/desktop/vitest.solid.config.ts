import { defineConfig } from 'vitest/config';
import solidPlugin from 'vite-plugin-solid';
import { resolve } from 'path';

/**
 * A second Vitest config, for the tests the shared one cannot run.
 *
 * ## Why this exists separately
 *
 * The root `vitest.config.ts` has no Solid plugin and no browser resolve
 * conditions. Two consequences, both silent:
 *
 *  1. `solid-js` resolves to its **server** build. `render` throws
 *     "Client-only API called on the server side", so no component can be
 *     mounted — and worse, `createEffect` is a **no-op** and `createMemo`
 *     **never recomputes**. Measured in this tree: an effect body ran 0 times,
 *     and a memo over a signal returned its first value after the signal
 *     changed. A test asserting "the effect did not re-run" therefore passes
 *     whether or not that is true.
 *  2. Solid's JSX cannot be produced by esbuild at all — it needs
 *     `babel-preset-solid`. esbuild emits the React classic factory instead and
 *     the test dies with "React is not defined", which is a confusing thing to
 *     read in a repository with no React in it.
 *
 * The fix for both is three lines, and it is **not** applied to the shared
 * config here on purpose. Several `store/*.test.ts` files currently run against
 * the server build and pass; switching the whole suite over is a change with
 * its own risk and its own review, and it should not ride along inside a
 * feature integration. This config lets the component tests land now and makes
 * the eventual move a deletion rather than a rewrite.
 *
 * Run it with:
 *
 * ```
 * npx vitest run --config apps/desktop/vitest.solid.config.ts
 * ```
 */
export default defineConfig({
  plugins: [solidPlugin()],
  resolve: {
    // The whole point. Without `browser`, `solid-js`'s `exports` map hands back
    // `server/solid.js`; without `development`, the dev-only warnings and the
    // `DEV` export that testing utilities look for are absent.
    conditions: ['browser', 'development'],
    alias: {
      '@': resolve(__dirname, './src'),
      '@astral/uadp-core': resolve(__dirname, '../../packages/uadp-core/src'),
      '@astral/uadp-renderer': resolve(__dirname, '../../packages/uadp-renderer/src'),
      '@astral/astral-ui': resolve(__dirname, '../../packages/astral-ui/src'),
    },
  },
  test: {
    // Pinned, because vitest resolves `include` against the *invocation*
    // directory and this config is meant to be run from the repo root.
    root: __dirname,
    environment: 'jsdom',
    /**
     * `*.client-spec.tsx`, deliberately not `*.client.test.tsx`.
     *
     * The root config's `include` globs every `.test.tsx` and `.spec.tsx` in
     * the tree, so a file named that way would be
     * collected by the shared run as well, where Solid's JSX cannot be
     * compiled, and `pnpm vitest run` would go red. Renaming is how these tests
     * stay out of the shared run **without editing the shared config**, which
     * is not this change's to edit.
     */
    include: ['src/**/*.client-spec.{ts,tsx}'],
  },
});
