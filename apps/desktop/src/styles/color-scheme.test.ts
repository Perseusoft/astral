// @vitest-environment jsdom
/**
 * `color-scheme` must track Astral's own theme, in the DOM, in both themes.
 *
 * The bug this exists for: on Windows, in dark mode, the provider `<select>` in
 * Settings → API Keys opened a white popup list with dark text over dark chrome.
 * The closed box looked right because the closed box is styled by our CSS. The
 * opened option list is painted by the platform, and the engine picks its
 * colours from the `color-scheme` property — which this project never declared
 * anywhere. Unset reads as light, so Windows painted a light popup. macOS hid
 * it because AppKit draws that popup and follows the OS theme instead.
 *
 * Why this asserts the *computed* value rather than grepping `index.css` for
 * the string: the declaration only works if it actually lands on
 * `documentElement` under the attribute the theme store really sets. Two
 * separate files have to agree — `index.css` declares per-selector, and
 * `store/theme.ts` toggles `data-theme`. A string match on the stylesheet
 * passes even when the selector is one the store never produces. So this
 * drives the real store and reads back through `getComputedStyle`.
 *
 * Note which direction is load-bearing: dark is `:root` with no attribute, and
 * light is the attribute. A declaration written the other way round — relying
 * on `[data-theme="dark"]`, which does not exist — would leave the default
 * state undeclared and fix nothing.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { setTheme, theme, toggleTheme } from '../store/theme';

// Read off disk rather than `import '../index.css?raw'`: Vitest runs with
// `css: false`, so a CSS import resolves to an empty string and every
// assertion below would vacuously pass. Same reasoning as `theme-contrast.test.ts`,
// but resolved through a string rather than `new URL(..., import.meta.url)`:
// under the jsdom environment the global `URL` is jsdom's, and `fileURLToPath`
// rejects that object. Still anchored to this file, so the path does not depend
// on the directory Vitest was invoked from.
const cssSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'index.css'),
  'utf8',
);

/**
 * jsdom does not fetch `@import`ed sheets (no `resources: 'usable'`), and the
 * ones here resolve through Vite/bundler semantics — `@import "tailwindcss"` is
 * a bare package specifier, not a URL — so they could never resolve in a test
 * anyway. Dropping them keeps jsdom's parser on the part of the file under
 * test: the two theme blocks. Nothing inside them depends on an import.
 */
function stripImports(css: string): string {
  return css.replace(/^\s*@import\s+[^;]+;\s*$/gm, '');
}

/** Comments in these blocks are long and prose-heavy; strip before parsing. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = stripImports(cssSource);
  document.head.appendChild(style);
});

/**
 * Guard the instrument, not the subject.
 *
 * `getComputedStyle().getPropertyValue('color-scheme')` returns `''` both when
 * the property is missing and when the DOM implementation does not resolve it
 * through the cascade. Those are opposite diagnoses, so this probe establishes
 * that jsdom *can* report the property, using a rule of its own that has
 * nothing to do with `index.css`. If this fails, every other assertion here is
 * meaningless rather than wrong — and without it, a jsdom that stopped
 * supporting the property would turn this whole file green by accident.
 */
it('can read a computed color-scheme at all (instrument check)', () => {
  const probeStyle = document.createElement('style');
  probeStyle.textContent = '#scheme-instrument-probe { color-scheme: light dark; }';
  document.head.appendChild(probeStyle);

  const el = document.createElement('div');
  el.id = 'scheme-instrument-probe';
  document.body.appendChild(el);

  try {
    expect(
      window.getComputedStyle(el).getPropertyValue('color-scheme').trim(),
      'jsdom is not resolving `color-scheme` through the cascade, so nothing below measures anything',
    ).toBe('light dark');
  } finally {
    el.remove();
    probeStyle.remove();
  }
});

/** The real computed value on `<html>`, not the inline or declared one. */
function computedScheme(): string {
  return window
    .getComputedStyle(document.documentElement)
    .getPropertyValue('color-scheme')
    .trim();
}

afterEach(() => {
  setTheme('dark');
});

describe('color-scheme reaches the DOM', () => {
  it('is dark in the default (dark) theme, with no data-theme attribute', () => {
    setTheme('dark');

    // The premise the dark declaration rests on: dark carries no attribute, so
    // it has to come from `:root`.
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(theme()).toBe('dark');
    expect(computedScheme()).toBe('dark');
  });

  it('is light in the light theme', () => {
    setTheme('light');

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(theme()).toBe('light');
    expect(computedScheme()).toBe('light');
  });

  it('follows the theme toggle in both directions', () => {
    setTheme('dark');
    expect(computedScheme()).toBe('dark');

    toggleTheme();
    expect(theme()).toBe('light');
    expect(computedScheme()).toBe('light');

    toggleTheme();
    expect(theme()).toBe('dark');
    expect(computedScheme()).toBe('dark');
  });

  it('never leaves the two themes on the same scheme', () => {
    setTheme('dark');
    const dark = computedScheme();
    setTheme('light');
    const light = computedScheme();

    // A single `color-scheme: dark` on `:root` with no light override would
    // pass the dark test and quietly give light mode dark platform chrome.
    expect(dark).not.toBe(light);
  });
});

// ---------------------------------------------------------------------------
// Every theme block must declare its own scheme
// ---------------------------------------------------------------------------

/**
 * Top-level theme blocks in `index.css`: `:root` (which *is* the dark theme)
 * and each `[data-theme="..."]`. Compound selectors like
 * `[data-theme="light"] .panel` are not theme roots and are not collected.
 *
 * Safe as a flat regex because these blocks declare custom properties only and
 * contain no nested braces; comments are stripped first so their prose cannot
 * terminate a block early.
 */
function themeBlocks(css: string): Array<{ selector: string; body: string }> {
  const out: Array<{ selector: string; body: string }> = [];
  // Anchored per line (`m`) rather than on the preceding `}`: consuming that
  // brace makes the regex skip every block that immediately follows another,
  // which is most of them. The fixture test at the bottom of this file caught
  // exactly that.
  const pattern = /^[ \t]*(:root|\[data-theme=["'][^"']+["']\])\s*\{([^{}]*)\}/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(css)) !== null) {
    out.push({ selector: match[1], body: match[2] });
  }
  return out;
}

function declaredScheme(body: string): string | undefined {
  const decl = /(?:^|;)\s*color-scheme\s*:\s*([^;]+)/.exec(body);
  return decl ? decl[1].trim() : undefined;
}

describe('every theme declares a color-scheme', () => {
  const blocks = themeBlocks(stripComments(cssSource));

  it('finds the theme blocks it means to check', () => {
    // If a refactor moves the tokens out of `index.css`, the sweep below would
    // find nothing and pass. This is the tripwire for that.
    const selectors = blocks.map((b) => b.selector);
    expect(selectors).toContain(':root');
    expect(selectors).toContain('[data-theme="light"]');
  });

  it.each([
    { selector: ':root', expected: 'dark' },
    { selector: '[data-theme="light"]', expected: 'light' },
  ])('$selector declares color-scheme: $expected', ({ selector, expected }) => {
    const block = blocks.find((b) => b.selector === selector);
    expect(block, `theme block ${selector} is gone from index.css`).toBeDefined();
    expect(declaredScheme(block!.body)).toBe(expected);
  });

  it('leaves no theme block without a color-scheme', () => {
    // The regression this file is here to prevent: a third theme added later
    // with a full palette and no `color-scheme` would render every
    // platform-drawn control — select popups, autofill, date and colour
    // pickers, number spinners — in the wrong scheme, on Windows only, where
    // nobody developing this is looking.
    const missing = blocks.filter((b) => declaredScheme(b.body) === undefined).map((b) => b.selector);

    expect(
      missing,
      `these theme blocks in index.css declare no color-scheme: ${missing.join(', ')}. ` +
        'A theme has to tell the engine which scheme it paints in, or the platform ' +
        'picks light and its native controls stop matching the app.',
    ).toEqual([]);
  });

  it('detects a theme block that forgot its color-scheme', () => {
    // Proves the sweep above can fail. Without this, a broken `themeBlocks`
    // regex turns the real check into a no-op that reports success forever.
    const fixture = `
      :root { color-scheme: dark; --bg: #0a0a14; }
      [data-theme="light"] { color-scheme: light; --bg: #f5f5f7; }
      [data-theme="sepia"] { --bg: #f4ecd8; }
    `;

    const found = themeBlocks(fixture);
    expect(found.map((b) => b.selector)).toEqual([
      ':root',
      '[data-theme="light"]',
      '[data-theme="sepia"]',
    ]);
    expect(found.filter((b) => declaredScheme(b.body) === undefined).map((b) => b.selector)).toEqual(
      ['[data-theme="sepia"]'],
    );
  });
});
