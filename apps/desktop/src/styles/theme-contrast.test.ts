/**
 * Contrast floor for Astral's own chrome.
 *
 * The light palette sat between 2.33:1 and 4.14:1 for months — below AA almost
 * everywhere, including `--accent-text`, a token whose entire reason to exist is
 * being text. It survived that long for one reason: nothing measured it. The
 * dark palette measured 7–10:1 for the same roles, so the theme looked correct
 * to whoever was looking, and nobody was looking in light mode with a
 * contrast tool.
 *
 * The renderer's own contrast floor (packages/uadp-renderer/src/lib/service-theme.ts)
 * does not cover this: it governs colours a *service* declares, and never runs
 * on the shell's own tokens.
 *
 * So this test reads `index.css` — the real file, not a copy of its values — and
 * re-derives every ratio. Change a token and this measures the new value; rename
 * one and this fails rather than silently skipping it.
 *
 * Maths: WCAG 2.1, definitions "relative luminance" and "contrast ratio".
 *   https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
 *   https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio
 * Deliberately identical to `relativeLuminance`/`contrastRatio` in
 * packages/uadp-renderer/src/lib/astral-theme.ts (same 0.03928 threshold, same
 * coefficients) so the shell and the render layer cannot disagree about what
 * "readable" means. Reimplemented rather than imported because these tokens
 * include `rgba()` values and that helper is hex-only — alpha has to be
 * composited before a ratio means anything.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// The renderer's neutral resolution paints `--uadp-t-accent-ink` on Astral's own
// `var(--accent)`, so that pairing is measured here with everything else on the
// accent. Imported rather than copied: this used to be pinned as the literal
// `var(--bg)` the resolver happened to emit, which measured the stand-in instead
// of the code and would have gone on passing after the resolver changed.
import { neutralServiceThemeVars } from '@astral/uadp-renderer';

// Read off disk rather than `import '../index.css?raw'`: Vitest runs with
// `css: false`, so a CSS import resolves to an empty string and every
// assertion below would vacuously pass. Resolved against `import.meta.url`
// so the test does not care which directory it is invoked from.
const cssSource = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');

// ---------------------------------------------------------------------------
// WCAG colour maths
// ---------------------------------------------------------------------------

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(input: string): Rgba {
  const value = input.trim();

  const long = /^#([0-9a-f]{6})$/i.exec(value);
  if (long) {
    const n = Number.parseInt(long[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }

  const short = /^#([0-9a-f]{3})$/i.exec(value);
  if (short) {
    const h = short[1];
    return {
      r: Number.parseInt(h[0] + h[0], 16),
      g: Number.parseInt(h[1] + h[1], 16),
      b: Number.parseInt(h[2] + h[2], 16),
      a: 1,
    };
  }

  const fn = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (fn) {
    const parts = fn[1].split(',').map((p) => Number.parseFloat(p.trim()));
    if (parts.length < 3 || parts.some((p) => Number.isNaN(p))) {
      throw new Error(`unparseable colour: ${input}`);
    }
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }

  throw new Error(`unparseable colour: ${input}`);
}

/** Alpha-composite `fg` over an opaque `bg`. Translucent tokens have no ratio until this runs. */
function composite(fg: Rgba, bg: Rgba): Rgba {
  if (bg.a !== 1) throw new Error('backdrop must be opaque before compositing');
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

function contrast(a: Rgba, b: Rgba): number {
  if (a.a !== 1 || b.a !== 1) throw new Error('contrast needs opaque colours; composite first');
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function toHex(c: Rgba): string {
  const pad = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${pad(c.r)}${pad(c.g)}${pad(c.b)}`;
}

const round = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);

// ---------------------------------------------------------------------------
// Read the tokens out of index.css
// ---------------------------------------------------------------------------

/** Custom properties declared directly inside `selector { ... }`. */
function readBlock(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`selector not found in index.css: ${selector}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  if (open === -1 || close === -1) throw new Error(`malformed block for ${selector}`);

  const body = css.slice(open + 1, close);
  const out = new Map<string, string>();
  for (const line of body.split(';')) {
    const decl = /(--[a-z0-9-]+)\s*:\s*([^;]+)/i.exec(line);
    if (decl) out.set(decl[1], decl[2].trim());
  }
  return out;
}

const rootTokens = readBlock(cssSource, ':root');
const lightOverrides = readBlock(cssSource, '[data-theme="light"]');

// `[data-theme="light"]` only overrides; anything it omits still cascades from
// `:root`. Resolving that here is what makes a partially-overridden token
// (a light `--accent` with an inherited `--accent-bg`, say) measurable.
const lightTokens = new Map([...rootTokens, ...lightOverrides]);

/** One level of `var(--x)` indirection is enough for this palette (`--c-ok: var(--green)`). */
function resolve(tokens: Map<string, string>, name: string): string {
  const raw = tokens.get(name);
  if (raw === undefined) {
    throw new Error(
      `token ${name} is not declared in index.css. If it was renamed, update this test — ` +
        'a missing token must fail loudly, not quietly drop its contrast coverage.',
    );
  }
  const indirect = /^var\((--[a-z0-9-]+)/i.exec(raw);
  if (indirect) return resolve(tokens, indirect[1]);
  return raw;
}

// ---------------------------------------------------------------------------
// Roles and their floors
// ---------------------------------------------------------------------------

/**
 * WCAG 1.4.3 puts body text at 4.5:1 and large text (>=18.66px bold / >=24px)
 * at 3:1. WCAG 1.4.11 puts UI-component boundaries and meaningful graphics at
 * 3:1. Purely decorative paint has no requirement and is not listed here.
 */
const TEXT_FLOOR = 4.5;
const GRAPHIC_FLOOR = 3;

type ThemeName = 'dark' | 'light';

const THEMES: ReadonlyArray<{ name: ThemeName; tokens: Map<string, string> }> = [
  // `:root` *is* the dark theme — there is no [data-theme="dark"] block.
  { name: 'dark', tokens: rootTokens },
  { name: 'light', tokens: lightTokens },
];

interface Backdrop {
  label: string;
  /** Token painted over `--bg`, or undefined for `--bg` itself. */
  token?: string;
}

const BG: Backdrop = { label: '--bg' };
const SURFACE_1: Backdrop = { label: '--surface-1 over --bg', token: '--surface-1' };
const SURFACE_2: Backdrop = { label: '--surface-2 over --bg', token: '--surface-2' };
const PANEL: Backdrop = { label: '--panel-bg over --bg', token: '--panel-bg' };

/**
 * Text tokens, each against the backdrops it is actually painted on.
 *
 * Per-token rather than one shared list, because a uniform list asserts pairings
 * the design never produces, and a floor nobody violates is a floor that gets
 * weakened the first time it is inconvenient.
 *
 * Measuring the raised surfaces and not just `--bg` is the part that matters:
 * light `--red` cleared 4.52:1 on `--bg` — which is why it looked fine — while
 * measuring 4.24:1 on `--surface-1`, where both of its consumers actually live.
 */
const TEXT_TOKENS: ReadonlyArray<{
  token: string;
  backdrops: readonly Backdrop[];
  used: string;
}> = [
  {
    token: '--text-primary',
    // astral-ui Button variant=secondary paints this on --surface-2.
    backdrops: [BG, SURFACE_1, SURFACE_2, PANEL],
    used: 'body copy everywhere; secondary button labels',
  },
  {
    token: '--text-secondary',
    backdrops: [BG, SURFACE_1, PANEL],
    used: '.agentic-article-body copy, panel subtitles',
  },
  {
    token: '--text-muted',
    backdrops: [BG, SURFACE_1, SURFACE_2],
    used: 'hints, captions and meta lines across Settings and the shell',
  },
  {
    token: '--accent-text',
    backdrops: [BG, SURFACE_1, PANEL],
    used: 'article links, hovered button labels, panel back/expand controls, DataCard amounts',
  },
  {
    token: '--horizon',
    backdrops: [BG, SURFACE_1, PANEL],
    used: 'UadpInspector string literals; --uadp-t-accent-secondary-text',
  },
  {
    token: '--green',
    backdrops: [BG, SURFACE_1, PANEL],
    used: 'DataCard credit amounts, FloatingPanel in-stock label, --c-ok',
  },
  {
    token: '--red',
    // CartPanel's item row is --surface-1 (CartPanel.tsx:115) and the remove
    // control sits inside it; FloatingPanel's stock label sits on the panel body.
    // Neither lands on --surface-2, which only carries chips and icon fills.
    backdrops: [BG, SURFACE_1, PANEL],
    used: 'CartPanel remove control, FloatingPanel out-of-stock label, --c-err',
  },
];

/**
 * Tokens consumed as fills, focus rings, status orbs and waveform bars — never
 * as body text. They cannot be text: `astral-ui`'s primary Button paints
 * `#0a0a14` ink onto `linear-gradient(var(--accent), var(--amber))`, which needs
 * these light, while reading as text on #f5f5f7 needs them dark. The two
 * constraints do not intersect (see the arithmetic in the `ink` block below), so
 * the palette keeps them as fills and sends text to `--accent-text`.
 */
const GRAPHIC_TOKENS: readonly string[] = ['--accent', '--amber', '--tangerine'];

/**
 * Ink hardcoded by consumers onto a token used as a fill. These are the pairings
 * that invert when a fill is darkened: the fix for one contrast failure is
 * exactly what creates the next one, which is how this class of bug repeats.
 */
const INK_ON_FILL: ReadonlyArray<{ ink: string; fill: string; where: string }> = [
  {
    ink: '#0a0a14',
    fill: '--accent',
    where:
      'astral-ui Button variant=primary (gradient start), 12–16px label; ' +
      'InputBar send / talk / model-switch buttons and CartPanel checkout, which ' +
      'hardcode this ink inline over background: var(--accent)',
  },
  {
    ink: '#0a0a14',
    fill: '--amber',
    where: 'astral-ui Button variant=primary (gradient end), 12–16px label',
  },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('theme colour tokens meet their WCAG contrast floor', () => {
  for (const { name, tokens } of THEMES) {
    const bg = parseColor(resolve(tokens, '--bg'));

    const backdrop = (b: Backdrop): Rgba =>
      b.token === undefined ? bg : composite(parseColor(resolve(tokens, b.token)), bg);

    describe(`${name} theme`, () => {
      for (const { token, backdrops, used } of TEXT_TOKENS) {
        for (const b of backdrops) {
          it(`${token} reads as text on ${b.label} (>= ${TEXT_FLOOR}:1)`, () => {
            const bd = backdrop(b);
            const fg = composite(parseColor(resolve(tokens, token)), bd);
            const ratio = contrast(fg, bd);
            expect(
              ratio,
              `${name} theme: ${token} (${toHex(fg)}) on ${b.label} (${toHex(bd)}) ` +
                `measures ${round(ratio)}:1, needs ${round(TEXT_FLOOR)}:1 for text ` +
                `(WCAG 1.4.3). Used by: ${used}. ` +
                `Move lightness, leave hue and saturation alone.`,
            ).toBeGreaterThanOrEqual(TEXT_FLOOR);
          });
        }
      }

      for (const token of GRAPHIC_TOKENS) {
        it(`${token} reads as a UI boundary on --bg (>= ${GRAPHIC_FLOOR}:1)`, () => {
          const fg = composite(parseColor(resolve(tokens, token)), bg);
          const ratio = contrast(fg, bg);
          expect(
            ratio,
            `${name} theme: ${token} (${toHex(fg)}) on --bg (${toHex(bg)}) measures ` +
              `${round(ratio)}:1, needs ${round(GRAPHIC_FLOOR)}:1 for a focus ring, ` +
              `status orb or button fill (WCAG 1.4.11).`,
          ).toBeGreaterThanOrEqual(GRAPHIC_FLOOR);
        });
      }

      it(`--control-off is a visible control boundary on --surface-1 (>= ${GRAPHIC_FLOOR}:1)`, () => {
        // Switch off-track. Opaque tokens, so no compositing is involved.
        const surface = parseColor(resolve(tokens, '--surface-1'));
        const fg = parseColor(resolve(tokens, '--control-off'));
        const ratio = contrast(fg, surface);
        expect(
          ratio,
          `${name} theme: --control-off (${toHex(fg)}) on --surface-1 (${toHex(surface)}) ` +
            `measures ${round(ratio)}:1, needs ${round(GRAPHIC_FLOOR)}:1 (WCAG 1.4.11).`,
        ).toBeGreaterThanOrEqual(GRAPHIC_FLOOR);
      });

      it(`--on-accent reads on --accent (>= ${TEXT_FLOOR}:1)`, () => {
        const fill = parseColor(resolve(tokens, '--accent'));
        const ink = parseColor(resolve(tokens, '--on-accent'));
        const ratio = contrast(ink, fill);
        expect(
          ratio,
          `${name} theme: --on-accent (${toHex(ink)}) on --accent (${toHex(fill)}) ` +
            `measures ${round(ratio)}:1, needs ${round(TEXT_FLOOR)}:1. It is the ink of ` +
            'the selected Segmented option and every other text-on-accent.',
        ).toBeGreaterThanOrEqual(TEXT_FLOOR);
      });

      it(`--accent stays visible as a glyph on --accent-bg (>= ${GRAPHIC_FLOOR}:1)`, () => {
        // .icon-btn:hover paints --accent on --accent-bg. The hover tint lightens
        // the backdrop, so this is strictly harder than --accent on --bg.
        const soft = composite(parseColor(resolve(tokens, '--accent-bg')), bg);
        const fg = composite(parseColor(resolve(tokens, '--accent')), soft);
        const ratio = contrast(fg, soft);
        expect(
          ratio,
          `${name} theme: --accent (${toHex(fg)}) on --accent-bg (${toHex(soft)}) measures ` +
            `${round(ratio)}:1, needs ${round(GRAPHIC_FLOOR)}:1 for the .icon-btn:hover glyph.`,
        ).toBeGreaterThanOrEqual(GRAPHIC_FLOOR);
      });

      for (const { ink, fill, where } of INK_ON_FILL) {
        it(`ink ${ink} stays readable on ${fill} (>= ${TEXT_FLOOR}:1)`, () => {
          const fillColor = composite(parseColor(resolve(tokens, fill)), bg);
          const inkColor = composite(parseColor(ink), fillColor);
          const ratio = contrast(inkColor, fillColor);
          expect(
            ratio,
            `${name} theme: ink ${ink} on ${fill} (${toHex(fillColor)}) measures ` +
              `${round(ratio)}:1, needs ${round(TEXT_FLOOR)}:1. Used by ${where}. ` +
              `Darkening ${fill} to fix its own contrast breaks this pairing — ` +
              `re-measure both sides, or change the ink.`,
          ).toBeGreaterThanOrEqual(TEXT_FLOOR);
        });
      }

      it(`the renderer's neutral --uadp-t-accent-ink reads on --accent (>= ${TEXT_FLOOR}:1)`, () => {
        // The neutral resolution is the fallback every un-themed service gets, so
        // this is the most-painted ink/fill pair in the render layer. It is one
        // literal for both themes on purpose — `chrome-tokens.ts` embeds the
        // neutral resolution in a static stylesheet — so it has to clear the floor
        // on whichever accent is live, and that is why it is asserted per theme.
        const declared = neutralServiceThemeVars()['--uadp-t-accent-ink'];
        expect(
          declared,
          `--uadp-t-accent-ink is "${declared}". It must be a measurable colour, not a ` +
            'token: `var(--bg)` is Astral\'s page, which flips to #f5f5f7 in light mode ' +
            'and cannot be measured from here at all.',
        ).toMatch(/^#[0-9a-f]{3,8}$/i);

        const fill = composite(parseColor(resolve(tokens, '--accent')), bg);
        const ink = composite(parseColor(declared), fill);
        const ratio = contrast(ink, fill);
        expect(
          ratio,
          `${name} theme: neutral --uadp-t-accent-ink (${toHex(ink)}) on --accent ` +
            `(${toHex(fill)}) measures ${round(ratio)}:1, needs ${round(TEXT_FLOOR)}:1. ` +
            'Set by neutralServiceThemeVars() in packages/uadp-renderer/src/lib/' +
            'service-theme.ts, which derives it from the luminance of the accents in ' +
            'ASTRAL_BASE — if those drifted from index.css, fix them there.',
        ).toBeGreaterThanOrEqual(TEXT_FLOOR);
      });
    });
  }
});

describe('light-mode accent cannot be both text and a dark-ink fill', () => {
  // Not a style preference — arithmetic. Asserted so that anyone who "fixes"
  // --accent by darkening it to 4.5:1 sees why the Button label broke, and
  // anyone who changes astral-ui's ink sees that this constraint has lifted.
  it('the two lightness windows do not intersect', () => {
    const bg = parseColor(resolve(lightTokens, '--bg'));
    const inkLum = luminance(parseColor('#0a0a14'));

    // Fill must be at most this luminous to read as 4.5:1 text on --bg...
    const maxForText = (luminance(bg) + 0.05) / TEXT_FLOOR - 0.05;
    // ...and at least this luminous to carry #0a0a14 ink at 4.5:1.
    const minForDarkInk = TEXT_FLOOR * (inkLum + 0.05) - 0.05;

    expect(
      minForDarkInk,
      `If this now passes, astral-ui's Button no longer forces --accent to stay light: ` +
        `text window <= ${maxForText.toFixed(3)}, dark-ink window >= ${minForDarkInk.toFixed(3)}. ` +
        'Move the accent text uses back onto --accent and delete this test.',
    ).toBeGreaterThan(maxForText);
  });
});

/*
 * The ratchet that used to live here is gone because both gaps it pinned are
 * closed, and it is worth recording where its coverage went rather than leaving
 * a reader to wonder whether it was deleted to make something pass.
 *
 * It held two pairings that fail AA and could not be fixed from `index.css`,
 * because the ink was hardcoded in a component rather than read from a token:
 * white ink on `--accent` (3.47:1, then 4.31:1 once the light palette was
 * darkened) and the renderer's neutral `--uadp-t-accent-ink: var(--bg)` (3.19:1,
 * then 3.96:1). Both were pinned at their measured value so the palette could not
 * slide back, and both said in a comment what the real fix was.
 *
 * Both took it: the four call sites now paint #0a0a14 on the accent fill and the
 * neutral resolution derives its ink from the fill's luminance. So the pairings
 * moved up into the assertions above, at the 4.5:1 floor rather than a pin —
 * `INK_ON_FILL` covers the components, and the neutral ink is read out of the
 * resolver and measured per theme. A pin below AA is a placeholder for a fix; once
 * the fix lands, keeping the pin would be the weaker of two tests for the same
 * thing.
 */
