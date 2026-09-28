import { describe, expect, it } from 'vitest';
import { providerIdentity } from './provider-identity';
import { attributionRendered, type AttributionProof } from './service-attribution';
import { neutralServiceThemeVars, resolveServiceTheme } from './service-theme';
import { SERVICE_THEME_CSS } from './service-theme-styles';
import {
  ASTRAL_CHROME_CLASS,
  ASTRAL_CHROME_CSS,
  ASTRAL_CHROME_STRIP_CLASS,
  ASTRAL_OWN_TOKENS,
  CHROME_GUTTER_PX,
  CHROME_GUTTER_VAR,
  CHROME_STRIP_SELECTORS,
  astralOwnAlias,
} from './chrome-tokens';

/**
 * These tests exist because the failure mode of an escape hatch is silence.
 *
 * `.astral-chrome` either restores everything a themed region can change about
 * text inside it, or it is a label that says "this is Astral" over paint the
 * service chose — worse than no hatch at all, because a reviewer stops looking.
 * So nothing here asserts a hand-written list against another hand-written list:
 * the expectations are derived from the resolver and from the themed-region
 * stylesheet, and adding a token or a property to either fails a test.
 */

/** A maximal theme: every field the vocabulary has, so every rebind fires. */
const MAXIMAL_THEME = {
  palette: {
    dark: {
      surface: '#101820',
      surface_raised: '#18222c',
      ink: '#f2f6ff',
      ink_muted: '#b9c4d4',
      accent: '#ff7a3d',
      accent_ink: '#160800',
      accent_secondary: '#00c9db',
      border: '#2b3947',
    },
    light: {
      surface: '#fdf7f2',
      surface_raised: '#fffdfb',
      ink: '#1b1b1f',
      ink_muted: '#4d5560',
      accent: '#b3400f',
      accent_ink: '#ffffff',
      accent_secondary: '#065f6b',
      border: '#e0d6cc',
    },
  },
  typography: {
    body: { provider: 'google', family: 'Inter', weights: [300, 700], generic: 'sans-serif' },
    display: { provider: 'google', family: 'Space Grotesk', weights: [400, 700], generic: 'sans-serif' },
    mono: { provider: 'system', family: 'JetBrains Mono', weights: [400, 600], generic: 'monospace' },
    body_weight: 300,
    display_weight: 700,
    display_tracking: 'tight',
    label_case: 'uppercase',
    figures: 'tabular',
    scale: 'generous',
  },
  shape: { radius: 'large', border: 'regular', spacing: 'airy', elevation: 'glass' },
  motion: {
    duration: 'long',
    easing: 'standard',
    stagger: 'cascade',
    entrance: 'rise',
    hover: 'lift',
    press: 'scale',
    state_change: 'crossfade',
  },
} as const;

function provenProof(): AttributionProof {
  const identity = providerIdentity({ name: 'PerseuSoft', domain: 'astral.perseusoft.tech' });
  const proof = attributionRendered(identity, `Data from ${identity!.name} ${identity!.domain}`);
  expect(proof).not.toBeNull();
  return proof!;
}

/** Every Astral token name the resolver actually rebinds, for both schemes. */
function reboundTokens(): string[] {
  const names = new Set<string>();
  for (const scheme of ['dark', 'light'] as const) {
    const resolved = resolveServiceTheme(MAXIMAL_THEME, {
      scheme,
      attribution: provenProof(),
      level: 'full',
      density: 'spacious',
    });
    for (const name of Object.keys(resolved.vars)) {
      if (!name.startsWith('--uadp-t-')) names.add(name);
    }
  }
  return [...names];
}

/** The declarations inside one CSS rule, as `property → value`. */
function declarations(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 2, css.indexOf('}', start));
  const out = new Map<string, string>();
  for (const line of body.split(';')) {
    const stripped = line.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const colon = stripped.indexOf(':');
    if (colon <= 0) continue;
    out.set(stripped.slice(0, colon).trim(), stripped.slice(colon + 1).trim());
  }
  return out;
}

const chromeDecls = declarations(ASTRAL_CHROME_CSS, `.${ASTRAL_CHROME_CLASS}`);
const rootDecls = declarations(ASTRAL_CHROME_CSS, ':root');
const regionDecls = declarations(SERVICE_THEME_CSS, '.uadp-theme-region');

describe('the token list cannot drift from the rebinding', () => {
  it('is exactly the set of Astral tokens the resolver rebinds', () => {
    // The whole reason this module lives in the renderer package. If a future
    // commit adds `vars['--something'] = …` to the resolver, this fails here
    // instead of shipping chrome that is partly painted by a service. Set
    // equality rather than containment, in both directions: an unguarded rebind is
    // a hole, and a guarded name nothing rebinds means one of the two sides has
    // been renamed and this test would otherwise pass while guarding nothing.
    const rebound = reboundTokens();
    expect(rebound.length).toBeGreaterThan(0);
    expect([...rebound].sort()).toEqual([...ASTRAL_OWN_TOKENS].sort());
  });

  it('captures each token at :root and restores it on chrome', () => {
    for (const token of ASTRAL_OWN_TOKENS) {
      expect(rootDecls.get(astralOwnAlias(token))).toBe(`var(${token})`);
      expect(chromeDecls.get(token)).toBe(`var(${astralOwnAlias(token)})`);
    }
  });

  it('restores the whole type ramp, not just the small end', () => {
    // The regression this caught: a service's `scale` rewrites all six steps, and
    // the first version of this guard restored three of them, so Astral's own
    // headings inside a region were sized by the service.
    for (const step of ['--font-caption', '--font-small', '--font-body', '--font-h2', '--font-h1', '--font-display']) {
      expect(ASTRAL_OWN_TOKENS).toContain(step);
    }
  });
});

describe('the themed-region variables are put back to Astral', () => {
  it('resets every --uadp-t-* the resolver defines', () => {
    // These matter even though no chrome component reads them: the themed
    // stylesheet styles descendants BY ELEMENT (`.uadp-theme-region h1`, `small`,
    // `pre`, `:focus-visible`), those rules match chrome's own children, and a
    // declaration on the child beats anything chrome inherits. Giving them
    // Astral's values to read is the only fix that works.
    const neutral = neutralServiceThemeVars();
    for (const [name, value] of Object.entries(neutral)) {
      expect(chromeDecls.get(name), `${name} is not reset for chrome`).toBe(value);
    }
  });

  it("keeps the focus ring and the display face out of the service's hands", () => {
    // Two concrete consequences of the block above, spelled out because they are
    // the ones a reader would otherwise have to derive from the stylesheet.
    expect(SERVICE_THEME_CSS).toContain('outline: 2px solid var(--uadp-t-accent-text)');
    expect(chromeDecls.get('--uadp-t-accent-text')).toBe('var(--accent-text)');
    expect(chromeDecls.get('--uadp-t-font-display')).toBe('inherit');
  });
});

describe('inherited properties the region sets directly', () => {
  /**
   * Properties that do not inherit, so a value on the region root cannot reach
   * chrome and needs no restoring. Anything in the region-root rule that is
   * neither here, nor restored on chrome, nor exempted below fails the test —
   * default-deny, because the point is to catch the property nobody thought about.
   */
  const NON_INHERITED = new Set(['min-width', 'max-width', 'isolation', 'background', 'border-radius', 'box-shadow']);
  /**
   * Inherited, but deliberately not restored: `break-word` is a literal, not a
   * service value, and it is what Astral wants for a long domain anyway.
   */
  const EXEMPT = new Set(['overflow-wrap']);

  it('restores every inherited property the region root declares', () => {
    for (const property of regionDecls.keys()) {
      if (NON_INHERITED.has(property) || EXEMPT.has(property)) continue;
      expect(
        chromeDecls.has(property),
        `.uadp-theme-region sets ${property}, which inherits into chrome, and .astral-chrome does not put it back`,
      ).toBe(true);
    }
  });

  it('names the four that actually inherit', () => {
    // Restoring the variable these were built from does nothing: what reaches
    // chrome is the computed value, so each needs its own declaration.
    expect(regionDecls.has('color')).toBe(true);
    expect(regionDecls.has('font-family')).toBe(true);
    expect(regionDecls.has('font-weight')).toBe(true);
    expect(regionDecls.has('font-variant-numeric')).toBe(true);
    expect(chromeDecls.get('color')).toBe('var(--astral-own-text-primary)');
    expect(chromeDecls.get('font-family')).toContain('Space Grotesk');
    expect(chromeDecls.get('font-weight')).toBe('var(--font-weight-regular, 400)');
    expect(chromeDecls.get('font-variant-numeric')).toBe('normal');
  });
});

describe('the background under restored ink', () => {
  it("is Astral's own, inside a themed region", () => {
    // Astral's `--text-primary` is contrast-checked against Astral's page and
    // nothing else. Restoring the ink over whatever surface the service painted
    // is how you get white on white — so inside a region chrome paints its own
    // background, and the rule is scoped to a region so that chrome on an Astral
    // card does not get the page colour stamped behind it.
    const scoped = declarations(ASTRAL_CHROME_CSS, `.uadp-theme-region .${ASTRAL_CHROME_CLASS}`);
    expect(scoped.get('background-color')).toBe('var(--astral-own-bg)');
  });

  it('is not painted unconditionally', () => {
    expect(chromeDecls.has('background')).toBe(false);
    expect(chromeDecls.has('background-color')).toBe(false);
  });
});

/**
 * The gutter, and why it is a test rather than a number.
 *
 * Every full-width strip of Astral chrome used to assume its container supplied
 * a horizontal inset. `.uadp-attribution` declared `padding: 2px 0 6px` —
 * literally zero — and inside a floating panel, which supplies nothing, "Data
 * from PerseuSoft astral.perseusoft.tech" rendered hard against x=0 with the
 * "Styled by" mark pressed into the opposite edge. The fix that holds is not a
 * better number on that one rule: it is that a strip owns its own gutter, and
 * that forgetting becomes something a test can see rather than something a
 * reviewer has to notice.
 */

/** The body of the first rule whose selector list mentions `selector`. */
function ruleBodyFor(css: string, selector: string): string {
  const index = css.indexOf(selector);
  expect(index, `${selector} is in no stylesheet`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', index);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/** Registered strips live in two stylesheets; the registry does not care which. */
function styleSheetFor(selector: string): string {
  return ASTRAL_CHROME_CSS.includes(selector) ? ASTRAL_CHROME_CSS : SERVICE_THEME_CSS;
}

describe('every chrome strip owns its horizontal gutter', () => {
  it('defines the gutter once, at the root', () => {
    expect(rootDecls.get(CHROME_GUTTER_VAR)).toBe(`${CHROME_GUTTER_PX}px`);
  });

  it('applies it to every registered strip', () => {
    for (const selector of CHROME_STRIP_SELECTORS) {
      const rule = ruleBodyFor(styleSheetFor(selector), selector);
      // It must read the TOKEN. A literal `10px` would pass a "has padding"
      // check and still drift away from every other strip the first time the
      // number changes.
      expect(rule, `${selector} declares no horizontal padding from the gutter`).toMatch(
        /padding(-inline)?:[^;]*var\(--astral-chrome-gutter/,
      );
      // Without this the inset is added to a 100%-wide strip and pushes its
      // right edge past the panel instead of insetting its content.
      expect(rule, `${selector} can overflow its container`).toContain('box-sizing: border-box');
    }
  });

  it('out-specifies the themed-region chrome padding', () => {
    // `.uadp-theme-region .astral-chrome` sets a padding shorthand at two
    // classes of specificity. A strip inside a region would lose its gutter to
    // it unless the strip rule matches at the same weight — which is the only
    // reason that second selector exists.
    expect(ASTRAL_CHROME_CSS).toContain(`.uadp-theme-region .${ASTRAL_CHROME_STRIP_CLASS}`);
  });

  it('leaves no registered strip with a zero horizontal inset', () => {
    for (const selector of CHROME_STRIP_SELECTORS) {
      expect(ruleBodyFor(styleSheetFor(selector), selector)).not.toMatch(
        /padding:\s*[^;]*\s0(px)?\s/,
      );
    }
  });
});
