import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { THEME_FLOOR, rampSamples } from '@astral/uadp-core';
import { contrastRatioHex } from './astral-theme';
import { providerIdentity } from './provider-identity';
import { attributionRendered, type AttributionProof } from './service-attribution';
import { resolveServiceTheme } from './service-theme';
import { SERVICE_THEME_CSS } from './service-theme-styles';
import { isLargeText, treatmentFor } from './ink-treatment';

/**
 * §20 is three blocks — `ink`, `brand`, `ambient` — and every one of them makes
 * a panel look more like an app and less like a reply. So these tests are not
 * about whether a logo appears; they are about the five things that must stay
 * true while it does:
 *
 *   1. none of it is painted without an attribution proof;
 *   2. no URL a service names is ever fetched;
 *   3. a gradient clears its floor along its WHOLE length, not at its stops;
 *   4. a treatment only lands on text large enough for that floor to apply;
 *   5. a user who asked for stillness gets the rest frame, not a slower loop.
 *
 * The fixture is Astral's own manifest, so the spec, the reference service and
 * the renderer are all exercised against the same bytes.
 */

const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../apps/landing/public/.well-known/uadp.json', import.meta.url)),
    'utf8',
  ),
) as {
  provider: { name: string; domain: string };
  ai_hints: { rendering: { theme: Record<string, unknown> } };
};

const ASTRAL_THEME = manifest.ai_hints.rendering.theme;

function proofFor(provider: { name: string; domain: string }): AttributionProof {
  const identity = providerIdentity(provider);
  expect(identity).not.toBeNull();
  const proof = attributionRendered(identity, `Data from ${identity!.name} ${identity!.domain}`);
  expect(proof).not.toBeNull();
  return proof!;
}

const provenProof = () => proofFor(manifest.provider);

const DARK = { scheme: 'dark', chromeBackground: '#0a0a14' } as const;
const LIGHT = { scheme: 'light', chromeBackground: '#f5f5f7' } as const;

function resolved(options: Parameters<typeof resolveServiceTheme>[1]) {
  return resolveServiceTheme(ASTRAL_THEME, options);
}

// ---------------------------------------------------------------------------

describe('the identity blocks are attribution-gated, exactly as the surface is', () => {
  it('paints brand, ink and ambient once the header has named the publisher', () => {
    const r = resolved({ ...DARK, attribution: provenProof() });
    expect(r.identity.brand).not.toBeNull();
    expect(r.identity.brand!.wordmark).toEqual({ text: 'ASTRAL', treatment: 'gradient' });
    expect(r.identity.ink).toEqual({ title: 'gradient', section: 'gradient' });
    expect(r.identity.ambient).toEqual({
      mark: 'breathe',
      halo: 'pulse',
      wordmark: 'shimmer',
      connector: 'flow',
    });
  });

  it('withholds all three without a proof, and falls back to measured accent', () => {
    // §20.5: no mark, no monogram, no wordmark, no halo, no ambient gesture —
    // headline text in the measured accent. Turning the header off costs a
    // service its brand as well as its background, which is the incentive.
    const r = resolved({ ...DARK, attribution: null });
    expect(r.identity.brand).toBeNull();
    expect(r.identity.ambient).toEqual({
      mark: 'still',
      halo: 'still',
      wordmark: 'still',
      connector: 'still',
    });
    expect(r.identity.ink).toEqual({ title: 'accent', section: 'accent' });
    expect(r.report.identityRefusedBecause).toBe('no_attribution');
    expect(r.report.surfacePainted).toBe(false);
  });

  it('refuses a proof it did not mint itself', () => {
    // The runtime half of the gate: a structurally identical object is not in
    // the module's WeakSet, so it buys nothing — no surface AND no brand.
    const forged = { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' } as never;
    const r = resolved({ ...DARK, attribution: forged });
    expect(r.identity.brand).toBeNull();
    expect(r.report.identityRefusedBecause).toBe('no_attribution');
  });

  it('keeps ink at palette_only and drops brand and ambient', () => {
    // §20.7: a treatment is colour, so it survives a palette-only preference;
    // a lockup and a loop are not.
    const r = resolved({ ...DARK, attribution: provenProof(), level: 'palette_only' });
    expect(r.identity.ink.title).toBe('gradient');
    expect(r.identity.brand).toBeNull();
    expect(r.identity.ambient.mark).toBe('still');
  });

  it('drops all three at service_theme: off', () => {
    const r = resolved({ ...DARK, attribution: provenProof(), level: 'off' });
    expect(r.identity.ink).toEqual({ title: 'solid', section: 'solid' });
    expect(r.identity.brand).toBeNull();
    expect(r.report.identityRefusedBecause).toBe('level');
  });
});

describe('the mark is never fetched', () => {
  it('draws a monogram and says why, rather than resolving the declared path', () => {
    const r = resolved({ ...DARK, attribution: provenProof() });
    const brand = r.identity.brand!;
    // The manifest declares `/logo-icon.svg`. Nothing in the resolution carries
    // it: a per-render image URL the service controls is a beacon, and the only
    // party allowed to resolve it is whoever fetched the manifest, through a
    // proxy that re-encodes it. There is no proxy in this build.
    expect(brand.markSrc).toBeNull();
    expect(brand.markRefusedBecause).toBe('no_proxy');
    expect(brand.monogram).toBe('A');
    expect(brand.markShape).toBe('square');
    expect(r.report.markSource).toBe('monogram');
    expect(JSON.stringify(r)).not.toContain('logo-icon');
  });

  it('takes the monogram from the provider when there is no wordmark', () => {
    const r = resolveServiceTheme(
      { ...ASTRAL_THEME, brand: { mark: { path: '/m.png', shape: 'round' } } },
      { ...DARK, attribution: provenProof() },
    );
    expect(r.identity.brand!.monogram).toBe('P');
    expect(r.identity.brand!.wordmark).toBeNull();
  });
});

describe('a wordmark that names this client', () => {
  it('is plain text with no lockup when it comes from a foreign domain', () => {
    // The word is not refused — a company may be called Astral. What is refused
    // is the treatment, the halo and the ambience that make it a lockup.
    const r = resolveServiceTheme(ASTRAL_THEME, {
      ...DARK,
      attribution: proofFor({ name: 'Somebody Else', domain: 'astral-browser.example' }),
    });
    const brand = r.identity.brand!;
    expect(brand.neutralised).toBe(true);
    expect(brand.wordmark).toEqual({ text: 'ASTRAL', treatment: 'solid' });
    expect(brand.halo).toBe('none');
    expect(r.identity.ambient.wordmark).toBe('still');
    expect(r.identity.ambient.halo).toBe('still');
  });

  it('is the full lockup from the domain that owns the name', () => {
    const r = resolved({ ...DARK, attribution: provenProof() });
    expect(r.identity.brand!.neutralised).toBe(false);
    expect(r.identity.brand!.halo).toBe('glow_rings');
  });
});

describe('the ramp is measured along its whole length', () => {
  /** The floor a treatment is held to: it only ever paints large text. */
  const FLOOR = THEME_FLOOR.large_text_contrast_min;

  function rampOf(vars: Record<string, string>): string[] {
    const value = vars['--uadp-t-ramp'];
    return [...value.matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0]);
  }

  function worst(stops: string[], fills: string[]): number {
    return Math.min(
      ...rampSamples(stops).flatMap((sample) => fills.map((fill) => contrastRatioHex(sample, fill))),
    );
  }

  it('clears the floor at every sample, on both fills, in both schemes', () => {
    for (const [scheme, fills] of [
      ['dark', ['#0a0a14', '#0f0f19']],
      ['light', ['#f5f5f7', '#eeeef0']],
    ] as const) {
      const r = resolveServiceTheme(ASTRAL_THEME, {
        scheme,
        chromeBackground: fills[0],
        attribution: provenProof(),
      });
      const stops = rampOf(r.vars);
      expect(stops.length).toBeGreaterThanOrEqual(2);
      expect(worst(stops, [...fills])).toBeGreaterThanOrEqual(FLOOR);
    }
  });

  it('steps a ramp whose middle fails, and reports that it did', () => {
    // Two stops that both clear 3:1 on this surface and whose midpoint does
    // not — the convexity case the spec names. The treatment is corrected,
    // never dropped: a corrected gradient tells a service where its floor is.
    const hostile = {
      palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D', ramp: ['#004bf0', '#c30000'] } },
      ink: { title: 'gradient' },
    };
    const r = resolveServiceTheme(hostile, { ...DARK, attribution: provenProof() });
    expect(r.identity.ink.title).toBe('gradient');
    expect(r.report.contrastOverrides).toContain('ramp');
    expect(worst(rampOf(r.vars), ['#0a0a14'])).toBeGreaterThanOrEqual(FLOOR);
    expect(rampOf(r.vars)).not.toEqual(['#004bf0', '#c30000']);
  });

  it('falls back to accent in a scheme with no ramp of its own', () => {
    const oneScheme = {
      palette: {
        dark: { surface: '#0a0a14', accent: '#FF7A3D', ramp: ['#FFB84D', '#00C9DB'] },
        light: { surface: '#f5f5f7', accent: '#B05220' },
      },
      ink: { title: 'gradient', section: 'gradient' },
    };
    const dark = resolveServiceTheme(oneScheme, { ...DARK, attribution: provenProof() });
    const light = resolveServiceTheme(oneScheme, { ...LIGHT, attribution: provenProof() });
    expect(dark.identity.ink.title).toBe('gradient');
    expect(light.identity.ink.title).toBe('accent');
  });
});

describe('a treatment only lands on text the floor was written for', () => {
  it('follows the rendered size, not the declared role', () => {
    // WCAG large text: >= 24px, or >= 19px bold. Below that a 3:1 gradient is
    // a legibility cost with a brand attached, so the measured accent is used.
    expect(treatmentFor('gradient', 24, 400)).toBe('gradient');
    expect(treatmentFor('gradient', 19, 700)).toBe('gradient');
    expect(treatmentFor('gradient', 19, 400)).toBe('accent');
    expect(treatmentFor('gradient', 13, 600)).toBe('accent');
    expect(treatmentFor('accent', 11, 400)).toBe('accent');
    expect(treatmentFor('solid', 40, 700)).toBe('solid');
    expect(treatmentFor(null, 40, 700)).toBe('solid');
  });

  it('agrees with the threshold it is derived from', () => {
    expect(isLargeText(24, 400)).toBe(true);
    expect(isLargeText(23.9, 400)).toBe(false);
    expect(isLargeText(19, 700)).toBe(true);
    expect(isLargeText(18.9, 700)).toBe(false);
    expect(isLargeText(Number.NaN, 700)).toBe(false);
  });
});

describe('ambient motion cannot outlive the reader’s patience or override their setting', () => {
  it('pins every role to its rest frame when the app asks for reduced motion', () => {
    const r = resolved({ ...DARK, attribution: provenProof(), reducedMotion: true });
    expect(r.identity.ambient).toEqual({
      mark: 'still',
      halo: 'still',
      wordmark: 'still',
      connector: 'still',
    });
    expect(r.report.ambientSuppressed).toBe(true);
    expect(r.attrs['data-uadp-ambient-mark']).toBe('still');
  });

  it('makes shimmer a no-op on a wordmark that is not a gradient', () => {
    const solidWordmark = {
      ...ASTRAL_THEME,
      brand: { wordmark: { text: 'ASTRAL', ink: 'solid' }, halo: 'none' },
    };
    const r = resolveServiceTheme(solidWordmark, { ...DARK, attribution: provenProof() });
    expect(r.identity.ambient.wordmark).toBe('still');
    // And a halo that is not drawn has nothing to pulse.
    expect(r.identity.ambient.halo).toBe('still');
  });

  it('runs no ambient rule unless the run controller says so', () => {
    // The stylesheet is the enforcement, not the component: every ambient
    // selector is conditioned on `data-uadp-ambient-run='on'`, which
    // `ambient.ts` only sets while the panel is in view, the document is
    // visible, and the run cap has not elapsed. Take the attribute away and
    // every role is at frame 0 — stopped, not slowed.
    const ambientRules = SERVICE_THEME_CSS.split('\n').filter((line) =>
      /animation: uadp-t-(breathe|pulse|shimmer|flow)/.test(line),
    );
    expect(ambientRules.length).toBeGreaterThanOrEqual(4);
    const blocks = SERVICE_THEME_CSS.split('}');
    for (const block of blocks) {
      if (!/animation(-name)?: uadp-t-(breathe|pulse|shimmer|flow)/.test(block)) continue;
      expect(block, `an ambient rule runs without the run controller:\n${block}`).toContain(
        "data-uadp-ambient-run='on'",
      );
    }
  });

  it('never asks for a cycle shorter than the floor', () => {
    for (const [gesture, min] of Object.entries(THEME_FLOOR.ambient_period_ms_min)) {
      const rule = SERVICE_THEME_CSS.match(
        new RegExp(`animation(-name)?: uadp-t-${gesture}[^;]*?(\\d+)ms`),
      );
      // `flow` is declared as two keyframe names (x and y); both carry the same
      // duration literal, so matching the first is enough.
      expect(rule, `no rule animates ${gesture}`).not.toBeNull();
      expect(Number(rule![2])).toBeGreaterThanOrEqual(min);
    }
  });

  it('collapses ambience to the rest frame under prefers-reduced-motion', () => {
    const block = SERVICE_THEME_CSS.slice(
      SERVICE_THEME_CSS.indexOf('@media (prefers-reduced-motion: reduce)'),
    );
    // Pseudo-elements are not matched by `*`, and the connector's travelling
    // highlight is one — the exact gap that leaves one thing still moving.
    expect(block).toContain('*::after');
    expect(block).toContain('*::before');
    expect(block).toMatch(/animation: none !important/);
  });
});

describe('the themed bar and the lockup stay inside the page’s own box', () => {
  it('insets the bar on every side rather than running to the panel edge', () => {
    // Astral's chrome strips are full-bleed by design. If the service's bar
    // were too, a reader would have no way to tell whose control they are
    // pressing — so it carries a margin on all four sides and its own border.
    const bar = SERVICE_THEME_CSS.slice(SERVICE_THEME_CSS.indexOf('.uadp-t-navbar {'));
    const rule = bar.slice(0, bar.indexOf('}'));
    expect(rule).toMatch(/margin: var\(--uadp-t-pad\)/);
    expect(rule).toMatch(/border: var\(--uadp-t-border-width\)/);
    expect(rule).not.toMatch(/padding-inline: var\(--astral-chrome-gutter/);
  });

  it('keeps the halo from bleeding past the lockup', () => {
    const lockup = SERVICE_THEME_CSS.slice(SERVICE_THEME_CSS.indexOf('.uadp-t-lockup {'));
    expect(lockup.slice(0, lockup.indexOf('}'))).toContain('overflow: hidden');
  });

  it('never renders a mark larger than the floor allows', () => {
    expect(SERVICE_THEME_CSS).toContain(`min(56px, ${THEME_FLOOR.mark_render_px_max}px)`);
  });
});
