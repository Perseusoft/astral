import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script with no types
import { OUT, bundle } from './build.mjs';

describe('reader bundle', () => {
  it('is the file build.mjs produces now (run node apps/desktop/reader/build.mjs after editing entry.js or bumping Readability)', async () => {
    expect(readFileSync(OUT, 'utf8')).toBe(await bundle());
  });
});
