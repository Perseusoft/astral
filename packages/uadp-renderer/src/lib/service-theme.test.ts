import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { THEME_FLOOR } from '@astral/uadp-core';
import { contrastRatioHex, ensureContrast, fadeToward } from './astral-theme';
import { normalizeDomain, providerIdentity } from './provider-identity';
import {
  attributedTo,
  attributionRendered,
  isAttributionProof,
  type AttributionProof,
} from './service-attribution';
import { bundledFamilies, resolveFontFace } from './service-fonts';
import { SERVICE_THEME_CSS } from './service-theme-styles';
import { CLIENT_THEME_FLOOR, resolveServiceTheme, staggerIndexStyle } from './service-theme';

/**
 * These tests are about what a hostile or careless manifest cannot do, not about
 * whether the happy path looks nice. Every `it` below corresponds to a way a
 * service could otherwise make Astral unreadable, indistinguishable from itself,
 * chatty over the network, or slow enough to look broken.
 */

// The reference service: Astral's own manifest, used as the fixture so the
// renderer and the spec are exercised against the same bytes.
const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../apps/landing/public/.well-known/uadp.json', import.meta.url)),
    'utf8',
  ),
) as {
  provider: { name: string; domain: string };
  ai_hints: { rendering: { theme: unknown } };
};

const ASTRAL_THEME = manifest.ai_hints.rendering.theme;

/** A proof exactly as the region mints it: from text a header actually rendered. */
function provenProof(): AttributionProof {
  const identity = providerIdentity(manifest.provider);
  expect(identity).not.toBeNull();
  const proof = attributionRendered(
    identity,
    `Data from ${identity!.name} ${identity!.domain}`,
  );
  expect(proof).not.toBeNull();
  return proof!;
}

const DARK = { scheme: 'dark', chromeBackground: '#0a0a14' } as const;
const LIGHT = { scheme: 'light', chromeBackground: '#f5f5f7' } as const;

describe('provider identity', () => {
  it('reads name and domain from an object provider', () => {
    expect(providerIdentity({ name: 'PerseuSoft', domain: 'astral.perseusoft.tech' })).toEqual({
      name: 'PerseuSoft',
      domain: 'astral.perseusoft.tech',
    });
  });

  it('accepts a bare-string provider only when it is a hostname', () => {
    expect(providerIdentity('astral.perseusoft.tech')?.domain).toBe('astral.perseusoft.tech');
    expect(providerIdentity('PerseuSoft')).toBeNull();
  });

  it('refuses an incomplete identity rather than showing half of one', () => {
    expect(providerIdentity({ name: 'PerseuSoft' })).toBeNull();
    expect(providerIdentity({ domain: 'example.com' })).toBeNull();
    expect(providerIdentity({ name: '  ', domain: 'example.com' })).toBeNull();
    expect(providerIdentity(null)).toBeNull();
    expect(providerIdentity(42)).toBeNull();
  });

  it('normalises a declared domain to a bare host', () => {
    expect(normalizeDomain('https://Example.COM/path?q=1')).toBe('example.com');
    expect(normalizeDomain('example.com.')).toBe('example.com');
  });

  it('rejects a domain a reader could not check against a URL bar', () => {
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('example.com:8443')).toBeNull();
    expect(normalizeDomain('user@example.com')).toBeNull();
    expect(normalizeDomain('')).toBeNull();
  });
});

describe('attribution proof', () => {
  it('mints only when the rendered text carries both name and domain', () => {
    const identity = { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' };
    expect(attributionRendered(identity, 'PerseuSoft astral.perseusoft.tech')).not.toBeNull();
    expect(attributionRendered(identity, 'PerseuSoft')).toBeNull();
  });

  it('does not let a domain that contains the name stand in for the name', () => {
    const identity = { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' };
    expect(attributionRendered(identity, 'astral.perseusoft.tech')).toBeNull();
  });

  it('accepts a single mention when the provider is only a hostname', () => {
    const identity = providerIdentity('astral.perseusoft.tech');
    expect(attributionRendered(identity, 'Data from astral.perseusoft.tech')).not.toBeNull();
  });

  it('refuses when the header rendered nothing', () => {
    const identity = { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' };
    expect(attributionRendered(identity, '')).toBeNull();
    expect(attributionRendered(identity, null)).toBeNull();
    expect(attributionRendered(identity, undefined)).toBeNull();
  });

  it('refuses when there is no identity to attribute to', () => {
    expect(attributionRendered(null, 'anything at all')).toBeNull();
  });

  /**
   * The compile-time brand is a symbol, so `tsc` refuses a hand-made proof — but
   * types are erased, and these are the four ways a plain object reaches the
   * resolver anyway: an `as` cast written under deadline, a spread that copies
   * the symbol key along with everything else, a panel cached through JSON, and
   * a reactive wrapper that hands back a proxy instead of the object. All four
   * must be refusals at *runtime*, or the guarantee is only ever as good as the
   * next refactor's visibility.
   */
  describe('cannot be forged at runtime, not merely at compile time', () => {
    const identity = { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' };
    const real = attributionRendered(identity, 'PerseuSoft astral.perseusoft.tech')!;

    /** Every shape that is not a minted proof, however convincing. */
    const impostors: Array<[string, unknown]> = [
      ['a structurally identical literal', { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' }],
      ['a spread copy of a real proof', { ...real }],
      ['a spread copy with the identity swapped', { ...real, domain: 'evil.example' }],
      ['a JSON round trip of a real proof', JSON.parse(JSON.stringify(real))],
      ['a Proxy wrapping a real proof', new Proxy(real, {})],
      ['an object with a same-described symbol key', {
        [Symbol('uadp.attribution.rendered')]: true,
        name: 'PerseuSoft',
        domain: 'astral.perseusoft.tech',
      }],
      ['true', true],
      ['a string', 'PerseuSoft astral.perseusoft.tech'],
      ['null', null],
      ['undefined', undefined],
    ];

    it('accepts the proof it minted', () => {
      expect(isAttributionProof(real)).toBe(true);
      expect(attributedTo(real)).toEqual(identity);
    });

    it.each(impostors)('refuses %s', (_label, impostor) => {
      expect(isAttributionProof(impostor)).toBe(false);
      expect(attributedTo(impostor)).toBeNull();
    });

    it.each(impostors)('paints no surface for %s', (_label, impostor) => {
      const resolved = resolveServiceTheme(ASTRAL_THEME, {
        ...DARK,
        // The cast is the point: this is exactly what a careless caller writes,
        // and the resolver has to survive it without the type checker's help.
        attribution: impostor as AttributionProof | null,
      });
      expect(resolved.report.surfacePainted).toBe(false);
      expect(resolved.report.surfaceRefusedBecause).toBe('no_attribution');
      expect(resolved.vars['--bg']).toBeUndefined();
      expect(resolved.vars['--uadp-t-surface']).toBe('var(--bg)');
    });

    it('cannot have its identity swapped after it was minted', () => {
      // Frozen, so the set never vouches for a name other than the one shown.
      expect(() => {
        (real as { domain: string }).domain = 'evil.example';
      }).toThrow();
      expect(attributedTo(real)).toEqual(identity);
    });
  });
});

describe('surface painting is conditional on attribution', () => {
  it('paints the declared surface once the chrome names the provider', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    expect(resolved.report.surfacePainted).toBe(true);
    expect(resolved.report.surfaceRefusedBecause).toBeNull();
    expect(resolved.vars['--uadp-t-surface']).toBe('#0a0a14');
    expect(resolved.vars['--bg']).toBe('#0a0a14');
  });

  it('refuses the surface with no proof, and emits no background at all', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: null });
    expect(resolved.report.surfacePainted).toBe(false);
    expect(resolved.report.surfaceRefusedBecause).toBe('no_attribution');
    // Not "a different colour" — the variable falls back to Astral's token and
    // the bridged `--bg` override is simply not in the output.
    expect(resolved.vars['--uadp-t-surface']).toBe('var(--bg)');
    expect(resolved.vars['--bg']).toBeUndefined();
    expect(resolved.vars['--surface-1']).toBeUndefined();
  });

  it('still carries the accent when the surface is refused', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: null });
    expect(resolved.vars['--uadp-t-accent']).toBe('#FF7A3D');
  });

  it('refuses the surface when the service declares none for this scheme', () => {
    const theme = { palette: { dark: { surface: '#101018', accent: '#FF7A3D' } } };
    const resolved = resolveServiceTheme(theme, { ...LIGHT, attribution: provenProof() });
    expect(resolved.report.surfaceRefusedBecause).toBe('not_declared');
    // A dark-tuned accent is still carried across, measured against the light page.
    expect(contrastRatioHex(resolved.vars['--uadp-t-accent-text'], '#f5f5f7')).toBeGreaterThanOrEqual(
      CLIENT_THEME_FLOOR.text,
    );
  });

  it('refuses the surface when the user turned service themes off', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, {
      ...DARK,
      attribution: provenProof(),
      level: 'off',
    });
    expect(resolved.report.surfaceRefusedBecause).toBe('level_off');
    expect(resolved.vars['--uadp-t-ink']).toBe('var(--text-primary)');
  });
});

describe('colour safety', () => {
  it('measures declared ink against the surface that will actually be behind it', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...LIGHT, attribution: provenProof() });
    const surface = resolved.vars['--uadp-t-surface'];
    for (const role of ['--uadp-t-ink', '--uadp-t-ink-muted', '--uadp-t-accent-text']) {
      expect(
        contrastRatioHex(resolved.vars[role], surface),
        `${role} on ${surface}`,
      ).toBeGreaterThanOrEqual(CLIENT_THEME_FLOOR.text);
    }
  });

  it('overrides ink a service declared unreadably against its own surface', () => {
    const theme = {
      palette: { dark: { surface: '#0a0a14', ink: '#0c0c16', accent: '#FF7A3D' } },
    };
    const resolved = resolveServiceTheme(theme, { ...DARK, attribution: provenProof() });
    expect(resolved.report.contrastOverrides).toContain('ink');
    expect(resolved.vars['--uadp-t-ink']).not.toBe('#0c0c16');
    expect(contrastRatioHex(resolved.vars['--uadp-t-ink'], '#0a0a14')).toBeGreaterThanOrEqual(
      CLIENT_THEME_FLOOR.text,
    );
  });

  it('overrides a muted ink used to hide text, rather than dropping the theme', () => {
    const theme = {
      palette: { light: { surface: '#ffffff', ink: '#111111', ink_muted: '#fdfdfd', accent: '#D96A2F' } },
    };
    const resolved = resolveServiceTheme(theme, { ...LIGHT, attribution: provenProof() });
    expect(resolved.report.contrastOverrides).toContain('ink_muted');
    // The theme survives: the surface it asked for is still painted.
    expect(resolved.vars['--uadp-t-surface']).toBe('#ffffff');
    expect(contrastRatioHex(resolved.vars['--uadp-t-ink-muted'], '#ffffff')).toBeGreaterThanOrEqual(
      CLIENT_THEME_FLOOR.text,
    );
  });

  it('measures accent_ink against the accent fill, not against the page', () => {
    // White on #FF7A3D measures 2.5:1 — a button label nobody can read.
    const theme = {
      palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D', accent_ink: '#ffffff' } },
    };
    const resolved = resolveServiceTheme(theme, { ...DARK, attribution: provenProof() });
    expect(resolved.report.contrastOverrides).toContain('accent_ink');
    expect(contrastRatioHex(resolved.vars['--uadp-t-accent-ink'], '#FF7A3D')).toBeGreaterThanOrEqual(
      CLIENT_THEME_FLOOR.text,
    );
  });

  it('leaves an accent alone as a fill while stepping it as text', () => {
    // #D96A2F on #f5f5f7 measures 3.19:1 — it is what this very manifest
    // declared for `light` until the palette was corrected, kept here as the
    // fixture precisely because a real service shipped it.
    const theme = { palette: { light: { surface: '#f5f5f7', ink: '#202020', accent: '#D96A2F' } } };
    const resolved = resolveServiceTheme(theme, { ...LIGHT, attribution: provenProof() });
    expect(resolved.vars['--uadp-t-accent']).toBe('#D96A2F');
    expect(resolved.vars['--uadp-t-accent-text']).not.toBe('#D96A2F');
    expect(resolved.report.contrastOverrides).toContain('accent_as_text');
    expect(
      contrastRatioHex(resolved.vars['--uadp-t-accent-text'], '#f5f5f7'),
    ).toBeGreaterThanOrEqual(CLIENT_THEME_FLOOR.text);
  });

  it('needs no override for the reference manifest, in either scheme', () => {
    // The regression guard for Astral's own palette. A declared value that only
    // passes because the client steps it is a value the reference service is
    // teaching every other service to ship, and a service the client cannot
    // correct — a website, a print stylesheet, a screenshot — ships it broken.
    // Dark passed from the start; light did not, and nothing failed when it did.
    for (const scheme of [DARK, LIGHT] as const) {
      const resolved = resolveServiceTheme(ASTRAL_THEME, {
        ...scheme,
        attribution: provenProof(),
      });
      expect(resolved.report.valid).toBe(true);
      expect(resolved.report.surfacePainted).toBe(true);
      expect(resolved.report.contrastOverrides, `${scheme.scheme} overrides`).toEqual([]);
      // Nothing was stepped, so every ink role is still exactly as declared.
      const surface = resolved.vars['--uadp-t-surface'];
      expect(resolved.vars['--uadp-t-accent-text']).toBe(resolved.vars['--uadp-t-accent']);
      for (const role of ['--uadp-t-ink', '--uadp-t-ink-muted', '--uadp-t-accent-text']) {
        expect(
          contrastRatioHex(resolved.vars[role], surface),
          `${role} on ${surface}`,
        ).toBeGreaterThanOrEqual(CLIENT_THEME_FLOOR.text);
      }
      expect(
        contrastRatioHex(resolved.vars['--uadp-t-accent-ink'], resolved.vars['--uadp-t-accent']),
        `accent_ink on accent (${scheme.scheme})`,
      ).toBeGreaterThanOrEqual(CLIENT_THEME_FLOOR.text);
    }
  });

  it('replaces a border the service made invisible against its own surface', () => {
    const theme = { palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D', border: '#0a0a14' } } };
    const resolved = resolveServiceTheme(theme, { ...DARK, attribution: provenProof() });
    expect(resolved.vars['--uadp-t-border']).not.toBe('#0a0a14');
  });

  it('treats an unmeasurable colour as failing, not as fine', () => {
    // A colour this maths cannot read is a colour it cannot vouch for.
    expect(contrastRatioHex('rgb(0 0 0 / 0)', '#ffffff')).toBe(1);
    expect(ensureContrast('rgb(0 0 0 / 0)', '#ffffff', 4.5).changed).toBe(true);
  });

  it('always lands on a readable colour, for every possible background', () => {
    for (let level = 0; level <= 255; level += 5) {
      const hex = `#${level.toString(16).padStart(2, '0').repeat(3)}`;
      const result = ensureContrast('#808080', hex, CLIENT_THEME_FLOOR.text);
      expect(contrastRatioHex(result.color, hex), `on ${hex}`).toBeGreaterThanOrEqual(
        CLIENT_THEME_FLOOR.text,
      );
    }
  });

  it('derives a secondary ink that is faded but still above the floor', () => {
    const muted = fadeToward('#ffffff', '#0a0a14', CLIENT_THEME_FLOOR.text);
    expect(muted).not.toBe('#ffffff');
    expect(contrastRatioHex(muted, '#0a0a14')).toBeGreaterThanOrEqual(CLIENT_THEME_FLOOR.text);
  });
});

describe('typography never reaches the network', () => {
  it('honours a family the app bundles', () => {
    expect(bundledFamilies()).toContain('Space Grotesk');
    const face = resolveFontFace({
      provider: 'google',
      family: 'Space Grotesk',
      weights: [300, 700],
      generic: 'sans-serif',
    });
    expect(face.bundled).toBe(true);
    expect(face.stack).toContain('Space Grotesk');
  });

  it('falls back to a bundled stack for a family the app does not ship', () => {
    const face = resolveFontFace({
      provider: 'google',
      family: 'Comic Neue',
      weights: [400, 700],
      generic: 'serif',
    });
    expect(face.bundled).toBe(false);
    expect(face.requested).toBe('Comic Neue');
    expect(face.stack).not.toContain('Comic Neue');
    expect(face.stack).toContain('serif');
  });

  it('reports the substitution so the UI can be honest about it', () => {
    const theme = {
      typography: {
        body: { provider: 'google', family: 'Wingdings Pro', weights: [400, 400], generic: 'sans-serif' },
      },
    };
    const resolved = resolveServiceTheme(theme, { ...DARK, attribution: provenProof() });
    expect(resolved.report.substitutedFonts).toEqual(['Wingdings Pro']);
  });

  it('emits no URL, no @font-face and no scheme-relative reference, ever', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    const emitted = Object.values(resolved.vars).join(' ');
    expect(emitted).not.toMatch(/url\(/i);
    expect(emitted).not.toMatch(/@font-face/i);
    expect(emitted).not.toMatch(/https?:/i);
    expect(emitted).not.toMatch(/\/\//);
    expect(emitted).not.toMatch(/fonts\.(googleapis|gstatic)/i);
    expect(SERVICE_THEME_CSS).not.toMatch(/@font-face/i);
    expect(SERVICE_THEME_CSS).not.toMatch(/url\(/i);
  });

  it('keeps the base size the client’s and only takes the ratio', () => {
    const generous = resolveServiceTheme(
      { typography: { scale: 'generous' } },
      { ...DARK, attribution: provenProof(), baseFontPx: 14 },
    );
    expect(generous.vars['--font-body']).toBe('14px');
    const display = Number.parseFloat(generous.vars['--font-display']);
    expect(display).toBeGreaterThan(14);
    expect(display).toBeLessThanOrEqual(CLIENT_THEME_FLOOR.font_px_max);
  });

  it('clamps the type scale so a heading cannot break the panel', () => {
    const resolved = resolveServiceTheme(
      { typography: { scale: 'generous' } },
      { ...DARK, attribution: provenProof(), baseFontPx: 32 },
    );
    expect(Number.parseFloat(resolved.vars['--font-display'])).toBeLessThanOrEqual(
      CLIENT_THEME_FLOOR.font_px_max,
    );
    expect(Number.parseFloat(resolved.vars['--font-caption'])).toBeGreaterThanOrEqual(
      CLIENT_THEME_FLOOR.font_px_min,
    );
  });

  it('raises a light body weight for small text without discarding it for prose', () => {
    const resolved = resolveServiceTheme(
      { typography: { body_weight: 300 } },
      { ...DARK, attribution: provenProof() },
    );
    expect(resolved.vars['--uadp-t-weight-body']).toBe('300');
    expect(resolved.vars['--uadp-t-weight-body-small']).toBe(
      String(THEME_FLOOR.body_weight_min_preferred),
    );
  });
});

describe('motion', () => {
  const LOUD = {
    motion: {
      easing: 'spring',
      duration: 'long',
      entrance: 'rise',
      stagger: 'cascade',
      hover: 'lift',
      press: 'scale',
      state_change: 'crossfade',
    },
  };

  it('honours the declared character within the floor', () => {
    const resolved = resolveServiceTheme(LOUD, { ...DARK, attribution: provenProof() });
    expect(resolved.attrs['data-uadp-entrance']).toBe('rise');
    expect(resolved.vars['--uadp-t-duration']).toBe(`${THEME_FLOOR.duration_ms_max.long}ms`);
  });

  it('caps interaction feedback well below the entrance duration', () => {
    const resolved = resolveServiceTheme(LOUD, { ...DARK, attribution: provenProof() });
    expect(Number.parseFloat(resolved.vars['--uadp-t-duration-fast'])).toBeLessThanOrEqual(
      CLIENT_THEME_FLOOR.interaction_ms,
    );
  });

  it('caps every declared duration at the floor', () => {
    for (const duration of ['short', 'medium', 'long'] as const) {
      const resolved = resolveServiceTheme(
        { motion: { duration } },
        { ...DARK, attribution: provenProof() },
      );
      expect(Number.parseFloat(resolved.vars['--uadp-t-duration'])).toBeLessThanOrEqual(
        CLIENT_THEME_FLOOR.entrance_ms,
      );
    }
  });

  it('caps stagger so a long list never becomes a wait', () => {
    const resolved = resolveServiceTheme(LOUD, { ...DARK, attribution: provenProof() });
    const perItem = Number.parseFloat(resolved.vars['--uadp-t-stagger']);
    expect(perItem).toBeLessThanOrEqual(THEME_FLOOR.stagger_ms_max.cascade);
    expect(perItem * THEME_FLOOR.stagger_items_max).toBeLessThan(CLIENT_THEME_FLOOR.entrance_ms);
  });

  it('clamps the stagger index, so row 200 does not wait eight seconds', () => {
    const max = THEME_FLOOR.stagger_items_max;
    expect(staggerIndexStyle(3)['--uadp-t-index']).toBe('3');
    expect(staggerIndexStyle(200)['--uadp-t-index']).toBe(String(max));
    expect(staggerIndexStyle(-5)['--uadp-t-index']).toBe('0');
    const worstCase = THEME_FLOOR.stagger_ms_max.cascade * max + CLIENT_THEME_FLOOR.entrance_ms;
    expect(worstCase).toBeLessThanOrEqual(1000);
  });

  it('bounds translation and scale', () => {
    const resolved = resolveServiceTheme(LOUD, { ...DARK, attribution: provenProof() });
    expect(Number.parseFloat(resolved.vars['--uadp-t-translate'])).toBeLessThanOrEqual(
      THEME_FLOOR.translate_px_max,
    );
    expect(Number.parseFloat(resolved.vars['--uadp-t-press-scale'])).toBeGreaterThanOrEqual(
      THEME_FLOOR.scale_min,
    );
    expect(Number.parseFloat(resolved.vars['--uadp-t-hover-scale'])).toBeLessThanOrEqual(
      THEME_FLOOR.scale_max,
    );
  });

  it('lets reduced motion beat everything the service declared', () => {
    const resolved = resolveServiceTheme({ ...(ASTRAL_THEME as object), ...LOUD }, {
      ...DARK,
      attribution: provenProof(),
      reducedMotion: true,
    });
    expect(resolved.report.motionSuppressed).toBe(true);
    expect(resolved.vars['--uadp-t-duration']).toBe('0ms');
    expect(resolved.vars['--uadp-t-duration-fast']).toBe('0ms');
    expect(resolved.vars['--uadp-t-stagger']).toBe('0ms');
    expect(resolved.vars['--uadp-t-translate']).toBe('0px');
    expect(resolved.attrs['data-uadp-entrance']).toBe('none');
    expect(resolved.attrs['data-uadp-hover']).toBe('none');
    expect(resolved.attrs['data-uadp-reduced-motion']).toBe('true');
    // The palette survives: stillness is not the same as no identity.
    expect(resolved.vars['--uadp-t-surface']).toBe('#0a0a14');
  });

  it('keeps the same veto in CSS, so a stale flag cannot defeat it', () => {
    const block = SERVICE_THEME_CSS.slice(
      SERVICE_THEME_CSS.indexOf('@media (prefers-reduced-motion: reduce)'),
    );
    expect(block).toContain('--uadp-t-duration: 0ms !important');
    expect(block).toContain('animation: none !important');
    expect(block).toContain('transition: none !important');
  });
});

describe('shape and density', () => {
  it('applies the declared shape vocabulary', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    expect(resolved.vars['--uadp-t-radius']).toBe('16px');
    expect(resolved.vars['--uadp-t-border-width']).toBe('1px');
    expect(resolved.attrs['data-uadp-elevation']).toBe('glass');
  });

  it('lets the user’s density outrank the service’s spacing', () => {
    const service = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    const user = resolveServiceTheme(ASTRAL_THEME, {
      ...DARK,
      attribution: provenProof(),
      density: 'compact',
    });
    expect(service.vars['--uadp-t-pad']).not.toBe(user.vars['--uadp-t-pad']);
    expect(user.vars['--uadp-t-pad']).toBe('8px');
  });
});

describe('degradation', () => {
  const NEUTRAL_INK = 'var(--text-primary)';

  it('treats an absent theme as Astral’s own identity', () => {
    const resolved = resolveServiceTheme(undefined, { ...DARK, attribution: provenProof() });
    expect(resolved.report.valid).toBe(false);
    expect(resolved.vars['--uadp-t-ink']).toBe(NEUTRAL_INK);
    expect(resolved.attrs['data-uadp-themed']).toBe('astral');
  });

  // What is still fatal (§23.2): a value the vocabulary DOES name and the
  // publisher got wrong. The three cases that used to sit here —
  // `background_image`, `loop`, `body_size_px` — are keys the vocabulary never
  // named, and a key this client has never seen is no longer a reason to
  // discard a theme it can otherwise read; they moved to the describe below.
  it.each([
    ['a colour that is not a six-digit hex', { palette: { dark: { surface: 'red', accent: '#FF7A3D' } } }],
    ['a colour given in three digits', { palette: { dark: { surface: '#0a0a14', accent: '#fff' } } }],
    ['a palette with no scheme', { palette: {} }],
    ['a font declared by URL', { typography: { body: { provider: 'url', family: 'X', weights: [400, 400], generic: 'sans-serif' } } }],
    ['a font family that is really a path', { typography: { body: { provider: 'system', family: '../../evil.woff2', weights: [400, 400], generic: 'sans-serif' } } }],
    ['a raw duration in milliseconds', { motion: { duration: 900 } }],
    ['a string where the theme should be', 'dark-mode-please'],
    ['an array where the theme should be', [1, 2, 3]],
  ])('degrades to Astral’s defaults on %s', (_label, bad) => {
    const resolved = resolveServiceTheme(bad, { ...DARK, attribution: provenProof() });
    expect(resolved.report.valid).toBe(false);
    expect(resolved.report.surfacePainted).toBe(false);
    expect(resolved.vars['--uadp-t-ink']).toBe(NEUTRAL_INK);
    expect(resolved.vars['--bg']).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // §23: a key or a word this client has never seen costs that key or that
  // word, never the theme. The service is not wrong — it may simply have been
  // written against a vocabulary newer than this build — and from here the two
  // are indistinguishable, so the only honest reading is "we do not do that".
  // -------------------------------------------------------------------------

  const PAINTED = { palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D' } } };

  it.each<[string, Record<string, unknown>, string, string]>([
    [
      'a key the vocabulary does not have',
      { palette: { dark: { ...PAINTED.palette.dark, background_image: 'https://evil.example/x.png' } } },
      'palette.dark.background_image',
      'evil.example',
    ],
    [
      'an infinite loop',
      { ...PAINTED, motion: { entrance: 'fade', loop: true } },
      'motion.loop',
      'loop',
    ],
    [
      'a pixel size in typography',
      { ...PAINTED, typography: { body_size_px: 48 } },
      'typography.body_size_px',
      '48px',
    ],
    [
      'a word a newer spec added to a closed list',
      { ...PAINTED, motion: { entrance: 'blur' } },
      'motion.entrance: blur',
      'blur',
    ],
  ])('reads the theme and reports what it left out on %s', (_label, theme, reported, trace) => {
    const resolved = resolveServiceTheme(theme, { ...DARK, attribution: provenProof() });
    // The theme is read, and the surface the publisher asked for is painted.
    expect(resolved.report.valid).toBe(true);
    expect(resolved.report.surfacePainted).toBe(true);
    expect(resolved.vars['--uadp-t-surface']).toBe('#0a0a14');
    // What was left out is named, by place, in the report — and nowhere else.
    expect(resolved.report.ignored).toContain(reported);
    expect(JSON.stringify(resolved.vars)).not.toContain(trace);
    expect(JSON.stringify(resolved.attrs)).not.toContain(trace);
  });

  it('a word it does not know leaves the client\u2019s own default in place, not a guess', () => {
    const unknownWord = resolveServiceTheme({ ...PAINTED, motion: { entrance: 'blur' } }, { ...DARK, attribution: provenProof() });
    // The twin is the same document with the FIELD absent — which is what "as
    // if absent" means and all it means. A service that declared a motion block
    // still declared one; the client just has nothing to read in this slot.
    const saidNothing = resolveServiceTheme({ ...PAINTED, motion: {} }, { ...DARK, attribution: provenProof() });
    expect(unknownWord.attrs['data-uadp-entrance']).toBe(saidNothing.attrs['data-uadp-entrance']);
    expect(unknownWord.vars).toEqual(saidNothing.vars);
  });

  it('a theme that is still fatal says what it read past on the way there', () => {
    const resolved = resolveServiceTheme(
      { palette: { dark: { surface: 'red', accent: '#FF7A3D', css: '* { display: none }' } } },
      { ...DARK, attribution: provenProof() },
    );
    expect(resolved.report.valid).toBe(false);
    expect(resolved.report.ignored).toEqual(['palette.dark.css']);
  });

  it('never throws, whatever it is handed', () => {
    const hostile: unknown[] = [
      undefined,
      null,
      0,
      NaN,
      '',
      () => undefined,
      Symbol('x'),
      { palette: { dark: { surface: { toString: () => '#000000' }, accent: '#fff' } } },
    ];
    for (const value of hostile) {
      expect(() => resolveServiceTheme(value, { ...DARK, attribution: null })).not.toThrow();
    }
  });

  it('keeps colours and motion but not type or shape at palette_only', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, {
      ...DARK,
      attribution: provenProof(),
      level: 'palette_only',
    });
    expect(resolved.vars['--uadp-t-surface']).toBe('#0a0a14');
    expect(resolved.vars['--uadp-t-font-body']).toBe('inherit');
    expect(resolved.vars['--uadp-t-radius']).toBe('10px');
    expect(resolved.attrs['data-uadp-entrance']).toBeUndefined();
  });
});

describe('scoping', () => {
  it('produces properties for one element, never a global selector', () => {
    const resolved = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    for (const key of Object.keys(resolved.vars)) {
      expect(key.startsWith('--'), `${key} is not a custom property`).toBe(true);
    }
    const emitted = Object.values(resolved.vars).join(' ');
    expect(emitted).not.toContain(':root');
    expect(emitted).not.toContain('{');
    expect(emitted).not.toContain('}');
    expect(emitted).not.toContain(';');
  });

  it('gives two services side by side their own independent identity', () => {
    const a = resolveServiceTheme(ASTRAL_THEME, { ...DARK, attribution: provenProof() });
    const b = resolveServiceTheme(
      { palette: { dark: { surface: '#12202b', accent: '#00C9DB' } } },
      { ...DARK, attribution: provenProof() },
    );
    expect(a.vars['--uadp-t-surface']).toBe('#0a0a14');
    expect(b.vars['--uadp-t-surface']).toBe('#12202b');
    expect(a.vars).not.toBe(b.vars);
  });

  it('scopes every stylesheet rule to a themed region or to Astral’s chrome', () => {
    const selectors = SERVICE_THEME_CSS.split('\n')
      .filter((line) => line.trim().startsWith('.uadp') || line.trim().startsWith('@'))
      .map((line) => line.trim());
    for (const selector of selectors) {
      if (selector.startsWith('@')) continue;
      expect(
        selector.startsWith('.uadp-theme-region') || selector.startsWith('.uadp-attribution'),
        selector,
      ).toBe(true);
    }
    expect(SERVICE_THEME_CSS).not.toContain(':root');
  });
});

describe('responsive rules', () => {
  it('stops a long code line from dragging the page sideways', () => {
    expect(SERVICE_THEME_CSS).toMatch(/\.uadp-theme-region pre \{[^}]*min-width: 0/);
    expect(SERVICE_THEME_CSS).toMatch(/\.uadp-theme-region pre \{[^}]*overflow-x: auto/);
  });

  it('floors touch targets at 44px on a coarse pointer', () => {
    const block = SERVICE_THEME_CSS.slice(SERVICE_THEME_CSS.indexOf('@media (pointer: coarse)'));
    expect(block).toContain('min-height: 44px');
    expect(block).toContain('min-width: 44px');
  });

  it('keeps media and the region itself inside their container', () => {
    expect(SERVICE_THEME_CSS).toMatch(/max-width: 100%/);
    expect(SERVICE_THEME_CSS).toContain("data-uadp-width='narrow'");
  });

  it('holds prose to a readable measure, and drops it when there is no room', () => {
    expect(SERVICE_THEME_CSS).toMatch(/max-width: 72ch/);
    const narrow = SERVICE_THEME_CSS.slice(SERVICE_THEME_CSS.indexOf("data-uadp-width='narrow'"));
    expect(narrow).toMatch(/max-width: 100%/);
  });

  it('lets a table scroll inside its own wrapper instead of the page', () => {
    expect(SERVICE_THEME_CSS).toMatch(/\.uadp-t-scroll-x \{[^}]*overflow-x: auto/);
  });
});
