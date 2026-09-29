import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ATTRIBUTION_GATED_BLOCKS,
  AmbientSchema,
  BrandSchema,
  InkSchema,
  MarkPathSchema,
  MarkSchema,
  PaletteSchemeSchema,
  PrescriptiveRenderingSchema,
  RampSchema,
  ServiceThemeSchema,
  THEME_FLOOR,
  WordmarkTextSchema,
  rampSamples,
  stepRamp,
} from '../src/index';

// The reference implementation: Astral's own manifest must validate as-is and
// must describe the page it fronts — the loops, the marks and the gradient it
// actually has, and nothing it does not.
const manifestPath = fileURLToPath(
  new URL('../../../apps/landing/public/.well-known/uadp.json', import.meta.url),
);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  ai_hints: { rendering: { theme: unknown; accent: string } };
};

const astralTheme = () => ServiceThemeSchema.parse(manifest.ai_hints.rendering.theme);

// WCAG 2.1 relative luminance and contrast, written out here rather than
// imported so that the test measures the spec's arithmetic, not a helper's.
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) =>
  0.2126 * lin(parseInt(hex.slice(1, 3), 16)) +
  0.7152 * lin(parseInt(hex.slice(3, 5), 16)) +
  0.0722 * lin(parseInt(hex.slice(5, 7), 16));
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const minContrast = (samples: string[], fill: string) => Math.min(...samples.map((s) => contrast(s, fill)));

describe('reference manifest — the landing declares what it has', () => {
  it('validates with the identity blocks present', () => {
    const result = ServiceThemeSchema.safeParse(manifest.ai_hints.rendering.theme);
    expect(result.success, JSON.stringify(result.success ? null : result.error.issues)).toBe(true);
    expect(PrescriptiveRenderingSchema.safeParse(manifest.ai_hints.rendering).success).toBe(true);
  });

  it('carries a ramp in both schemes, and the dark ramp is the wordmark gradient', () => {
    const t = astralTheme();
    expect(t.palette?.dark?.ramp).toEqual(['#FFB84D', '#FF7A3D', '#00C9DB']);
    expect(t.palette?.light?.ramp).toHaveLength(2);
  });

  it('declares the four loops the page runs, one per role', () => {
    expect(astralTheme().ambient).toMatchObject({
      mark: 'breathe',
      halo: 'pulse',
      wordmark: 'shimmer',
      connector: 'flow',
    });
  });

  it('declares the wordmark, the square hero mark and its glow-and-rings halo', () => {
    const b = astralTheme().brand;
    expect(b?.wordmark).toEqual({ text: 'ASTRAL', ink: 'gradient' });
    expect(b?.mark).toEqual({ path: '/logo-icon.png', shape: 'square' });
    expect(b?.halo).toBe('glow_rings');
  });

  it('paints titles and section headings with the ramp', () => {
    expect(astralTheme().ink).toMatchObject({ title: 'gradient', section: 'gradient' });
  });

  it('clears the large-text floor along the whole ramp in both schemes, on both fills', () => {
    const t = astralTheme();
    for (const scheme of ['dark', 'light'] as const) {
      const p = t.palette![scheme]!;
      const samples = rampSamples(p.ramp!);
      for (const fill of [p.surface, p.surface_raised!]) {
        expect(minContrast(samples, fill)).toBeGreaterThanOrEqual(THEME_FLOOR.large_text_contrast_min);
      }
    }
  });

  it('has an interior dip below every stop on the dark ramp — the reason the floor samples, not checks ends', () => {
    const p = astralTheme().palette!.dark!;
    const stopsMin = Math.min(...p.ramp!.map((s) => contrast(s, p.surface)));
    const rampMin = minContrast(rampSamples(p.ramp!), p.surface);
    expect(rampMin).toBeLessThan(stopsMin);
    expect(rampMin).toBeCloseTo(6.77, 1);
  });

  it('keeps every declared ambient period on the page inside the floor', () => {
    // global.css: logoFloat 6s, glowPulse 4s, shimmer 4s; HowItWorks: beam 2.4s.
    const page = { breathe: 6000, pulse: 4000, shimmer: 4000, flow: 2400 };
    for (const [k, ms] of Object.entries(page)) {
      expect(ms).toBeGreaterThanOrEqual(THEME_FLOOR.ambient_period_ms_min[k as keyof typeof page]);
    }
  });
});

describe('RampSchema — two or three opaque stops, nothing else', () => {
  it('accepts two and three stops', () => {
    expect(RampSchema.safeParse(['#FFB84D', '#00C9DB']).success).toBe(true);
    expect(RampSchema.safeParse(['#FFB84D', '#FF7A3D', '#00C9DB']).success).toBe(true);
  });
  it('rejects one stop, four stops, alpha, and positions', () => {
    expect(RampSchema.safeParse(['#FFB84D']).success).toBe(false);
    expect(RampSchema.safeParse(['#FFB84D', '#FF7A3D', '#00C9DB', '#C084FC']).success).toBe(false);
    expect(RampSchema.safeParse(['#FFB84D80', '#00C9DB']).success).toBe(false);
    expect(RampSchema.safeParse([{ color: '#FFB84D', at: 0 }, { color: '#00C9DB', at: 1 }]).success).toBe(false);
    expect(RampSchema.safeParse('linear-gradient(90deg, #FFB84D, #00C9DB)').success).toBe(false);
  });
  it('has no angle, direction or colour-space field on the scheme', () => {
    const scheme = { surface: '#0a0a14', accent: '#FF7A3D', ramp: ['#FFB84D', '#00C9DB'] };
    expect(PaletteSchemeSchema.safeParse(scheme).success).toBe(true);
    expect(PaletteSchemeSchema.safeParse({ ...scheme, ramp_angle: 90 }).success).toBe(false);
    expect(PaletteSchemeSchema.safeParse({ ...scheme, ramp_space: 'oklch' }).success).toBe(false);
  });
});

describe('InkSchema — a treatment per headline role, never for body text', () => {
  it('accepts the vocabulary', () => {
    expect(InkSchema.safeParse({ title: 'gradient', section: 'accent' }).success).toBe(true);
    expect(InkSchema.safeParse({ title: 'solid' }).success).toBe(true);
  });
  it('has no body, label, link or eyebrow role', () => {
    for (const role of ['body', 'label', 'link', 'eyebrow', 'caption']) {
      expect(InkSchema.safeParse({ [role]: 'gradient' }).success).toBe(false);
    }
  });
  it('rejects colours, CSS and images as treatments', () => {
    expect(InkSchema.safeParse({ title: '#FF7A3D' }).success).toBe(false);
    expect(InkSchema.safeParse({ title: 'linear-gradient(#000, #fff)' }).success).toBe(false);
    expect(InkSchema.safeParse({ title: 'url(x.png)' }).success).toBe(false);
  });
});

describe('ServiceThemeSchema — a gradient needs a ramp somewhere', () => {
  const base = { palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D' } } };

  it('fails the block when a gradient treatment has no ramp in any scheme', () => {
    expect(ServiceThemeSchema.safeParse({ ...base, ink: { title: 'gradient' } }).success).toBe(false);
    expect(
      ServiceThemeSchema.safeParse({ ...base, brand: { wordmark: { text: 'ASTRAL', ink: 'gradient' } } }).success,
    ).toBe(false);
  });
  it('passes when one declared scheme has a ramp (the other falls to accent)', () => {
    const withRamp = { palette: { dark: { ...base.palette.dark, ramp: ['#FFB84D', '#00C9DB'] } } };
    expect(ServiceThemeSchema.safeParse({ ...withRamp, ink: { title: 'gradient' } }).success).toBe(true);
  });
  it('does not require a ramp for solid or accent', () => {
    expect(ServiceThemeSchema.safeParse({ ...base, ink: { title: 'accent', section: 'solid' } }).success).toBe(true);
  });
  it('does not require a mark for ambient.mark (a no-op is not an error)', () => {
    expect(ServiceThemeSchema.safeParse({ ...base, ambient: { mark: 'breathe', connector: 'flow' } }).success).toBe(true);
  });
});

describe('WordmarkTextSchema — a word, not markup, not a URL', () => {
  it.each(['ASTRAL', 'Astral', 'Hi-Fi & Co.', "O'Reilly", 'C++', 'Ñandú', '東京'])('accepts %s', (w) => {
    expect(WordmarkTextSchema.safeParse(w).success).toBe(true);
  });
  it.each([
    '',
    ' Astral',
    '<b>Astral</b>',
    'https://astral.example',
    'Astral\nSettings',
    'Astral; color: red',
    'A'.repeat(THEME_FLOOR.wordmark_chars_max + 1),
    '$ASTRAL',
  ])('rejects %j', (w) => {
    expect(WordmarkTextSchema.safeParse(w).success).toBe(false);
  });
});

describe('MarkPathSchema — a same-origin path to an image, never a URL', () => {
  it.each(['/logo-icon.svg', '/brand/mark.png', '/assets/logo@2x.webp', '/LOGO.SVG'])('accepts %s', (p) => {
    expect(MarkPathSchema.safeParse(p).success).toBe(true);
  });
  it.each([
    'https://astral.example/logo.svg', // an origin
    '//cdn.example/logo.svg', // protocol-relative: still an origin
    'logo.svg', // relative
    '/logo.svg?u=123', // a query is a tracking channel
    '/logo.svg#x',
    '/logo.js',
    '/logo.html',
    '/logo.gif', // animated by habit
    '/logo', // no way to reason about it before the proxy sees bytes
    '/../logo.svg',
    '/a/../logo.svg',
    'data:image/svg+xml;base64,PHN2Zz4=',
    '/logo icon.svg',
    '/' + 'a'.repeat(520) + '.svg',
  ])('rejects %s', (p) => {
    expect(MarkPathSchema.safeParse(p).success).toBe(false);
  });
  it('has no inline, data, url or svg field', () => {
    const ok = { path: '/logo.svg', shape: 'square' };
    expect(MarkSchema.safeParse(ok).success).toBe(true);
    for (const extra of ['url', 'data', 'inline', 'svg', 'src']) {
      expect(MarkSchema.safeParse({ ...ok, [extra]: '<svg/>' }).success).toBe(false);
    }
  });
  it('requires a shape so the client never guesses the frame', () => {
    expect(MarkSchema.safeParse({ path: '/logo.svg' }).success).toBe(false);
    expect(MarkSchema.safeParse({ path: '/logo.svg', shape: 'hexagon' }).success).toBe(false);
  });
});

describe('BrandSchema', () => {
  it('accepts any subset of wordmark, mark and halo', () => {
    expect(BrandSchema.safeParse({ halo: 'glow' }).success).toBe(true);
    expect(BrandSchema.safeParse({ wordmark: { text: 'Astral' } }).success).toBe(true);
  });
  it('rejects a colour, size or image for the halo', () => {
    expect(BrandSchema.safeParse({ halo: '#FF7A3D' }).success).toBe(false);
    expect(BrandSchema.safeParse({ halo: { style: 'glow', radius_px: 900 } }).success).toBe(false);
    expect(BrandSchema.safeParse({ halo: 'glow', halo_image: '/glow.png' }).success).toBe(false);
  });
});

describe('AmbientSchema — one gesture per role, no numbers', () => {
  it('accepts the vocabulary', () => {
    expect(
      AmbientSchema.safeParse({ mark: 'breathe', halo: 'pulse', wordmark: 'shimmer', connector: 'flow' }).success,
    ).toBe(true);
    expect(AmbientSchema.safeParse({ mark: 'still' }).success).toBe(true);
  });
  it('offers exactly two values per role: rest and the role\'s one gesture', () => {
    for (const role of ['mark', 'halo', 'wordmark', 'connector'] as const) {
      const options = AmbientSchema.shape[role].unwrap().options;
      expect(options).toHaveLength(2);
      expect(options[0]).toBe('still');
    }
  });
  it('rejects periods, distances, loops, keyframes and roles it does not have', () => {
    expect(AmbientSchema.safeParse({ mark: 'breathe', period_ms: 6000 }).success).toBe(false);
    expect(AmbientSchema.safeParse({ mark: { kind: 'breathe', distance_px: 8 } }).success).toBe(false);
    expect(AmbientSchema.safeParse({ iteration_count: 'infinite' }).success).toBe(false);
    expect(AmbientSchema.safeParse({ keyframes: { '0%': {}, '100%': {} } }).success).toBe(false);
    expect(AmbientSchema.safeParse({ background: 'drift' }).success).toBe(false);
    expect(AmbientSchema.safeParse({ card: 'float' }).success).toBe(false);
    expect(AmbientSchema.safeParse({ mark: 'spin' }).success).toBe(false);
  });
});

describe('THEME_FLOOR — identity bounds', () => {
  it('keeps every ambient cycle at or above 2 s (0.5 Hz, six times under the 3 Hz flash threshold)', () => {
    for (const ms of Object.values(THEME_FLOOR.ambient_period_ms_min)) expect(ms).toBeGreaterThanOrEqual(2000);
  });
  it('never lets a pulse go out, and keeps breathe under an event translation', () => {
    expect(THEME_FLOOR.ambient_opacity_min).toBeGreaterThanOrEqual(0.5);
    expect(THEME_FLOOR.ambient_translate_px_max).toBeLessThanOrEqual(THEME_FLOOR.translate_px_max / 2);
  });
  it('bounds how long a loop runs unattended and how many panels loop at once', () => {
    expect(THEME_FLOOR.ambient_run_ms_max).toBeLessThanOrEqual(60_000);
    expect(THEME_FLOOR.ambient_panels_max).toBe(1);
  });
  it('accepts svg, png and webp as proxy input and nothing animated by habit', () => {
    expect(THEME_FLOOR.mark_content_types).toEqual(['image/svg+xml', 'image/png', 'image/webp']);
    expect(THEME_FLOOR.mark_content_types as readonly string[]).not.toContain('image/gif');
  });
  it('caps a mark at 64 KiB and 112 CSS px, and caches it for at least a day', () => {
    expect(THEME_FLOOR.mark_bytes_max).toBe(65_536);
    expect(THEME_FLOOR.mark_render_px_max).toBe(112);
    expect(THEME_FLOOR.mark_cache_s_min).toBeGreaterThanOrEqual(86_400);
  });
  it('gates brand, ambient and ink on attribution', () => {
    expect([...ATTRIBUTION_GATED_BLOCKS].sort()).toEqual(['ambient', 'brand', 'ink']);
  });
});

describe('rampSamples — the one interpolation rule', () => {
  it('returns every stop plus perSegment - 1 points between each pair', () => {
    const s = rampSamples(['#000000', '#ffffff', '#ff0000'], 4);
    expect(s).toHaveLength(9);
    expect(s[0]).toBe('#000000');
    expect(s[4]).toBe('#ffffff');
    expect(s[8]).toBe('#ff0000');
  });
  it('interpolates in gamma-encoded sRGB, as a CSS gradient does', () => {
    // Mid-grey in gamma space is #808080; in linear light it would be ~#bcbcbc.
    expect(rampSamples(['#000000', '#ffffff'], 2)[1]).toBe('#808080');
  });
  it('defaults to THEME_FLOOR.ramp_samples_per_segment', () => {
    expect(rampSamples(['#000000', '#ffffff'])).toHaveLength(THEME_FLOOR.ramp_samples_per_segment + 1);
  });
  it('degrades to an empty list on bad input, never throws', () => {
    expect(rampSamples(['#000000'])).toEqual([]);
    expect(rampSamples(['#000000', 'red'])).toEqual([]);
    expect(rampSamples(['#000000', '#ffffff'], 0)).toEqual([]);
    expect(rampSamples(['#000000', '#ffffff'], 1.5)).toEqual([]);
  });
  it('finds a ramp whose stops both clear 3:1 but whose middle does not', () => {
    // Found by search: two saturated stops on Astral's dark surface.
    const fill = '#0a0a14';
    const stops = ['#004bf0', '#c30000'];
    for (const s of stops) expect(contrast(s, fill)).toBeGreaterThanOrEqual(THEME_FLOOR.large_text_contrast_min);
    expect(minContrast(rampSamples(stops), fill)).toBeLessThan(2);
  });
});

describe('stepRamp — the remedy keeps hue order and always terminates', () => {
  it('moves every stop toward the pole by the same amount', () => {
    expect(stepRamp(['#000000', '#ff0000'], '#ffffff', 0.5)).toEqual(['#808080', '#ff8080']);
  });
  it('is the identity at 0 and the pole at 1', () => {
    expect(stepRamp(['#004bf0', '#c30000'], '#ffffff', 0)).toEqual(['#004bf0', '#c30000']);
    expect(stepRamp(['#004bf0', '#c30000'], '#ffffff', 1)).toEqual(['#ffffff', '#ffffff']);
  });
  it('brings the failing ramp above the floor within a bounded number of steps', () => {
    const fill = '#0a0a14';
    let stops = ['#004bf0', '#c30000'];
    let steps = 0;
    while (minContrast(rampSamples(stops), fill) < THEME_FLOOR.large_text_contrast_min) {
      steps += 1;
      stops = stepRamp(['#004bf0', '#c30000'], '#ffffff', steps * THEME_FLOOR.ramp_step);
      expect(steps).toBeLessThanOrEqual(1 / THEME_FLOOR.ramp_step);
    }
    expect(steps).toBeGreaterThan(0);
    expect(minContrast(rampSamples(stops), fill)).toBeGreaterThanOrEqual(THEME_FLOOR.large_text_contrast_min);
  });
  it('degrades to an empty list on bad input', () => {
    expect(stepRamp(['#000000', 'nope'], '#ffffff', 0.5)).toEqual([]);
    expect(stepRamp(['#000000', '#ffffff'], 'white', 0.5)).toEqual([]);
    expect(stepRamp(['#000000', '#ffffff'], '#ffffff', Number.NaN)).toEqual([]);
  });
});


describe('Brand mark — the reference manifest ships a raster the proxy can serve', () => {
  // §20.3: SVG is safe only as a raster, and the proxy this repo runs does not
  // rasterise. So the landing publishes its mark as a PNG, next to the SVG the
  // website itself keeps using, and this test holds that file to the floor the
  // proxy enforces: bytes, source edge, a real PNG, not animated. It also
  // refuses an upscale: a mark smaller than the largest render size would be
  // blurred by every client that draws it at that size.
  const markPath = () => (astralTheme().brand?.mark?.path ?? '') as string;
  const file = () => fileURLToPath(new URL(`../../../apps/landing/public${markPath()}`, import.meta.url));

  it('points at a PNG that exists on disk', () => {
    expect(markPath().endsWith('.png')).toBe(true);
    expect(existsSync(file()), file()).toBe(true);
  });

  it('measures inside THEME_FLOOR: bytes, edge, type, still', () => {
    const bytes = readFileSync(file());
    expect(bytes.length).toBeLessThanOrEqual(THEME_FLOOR.mark_bytes_max);
    // PNG signature, then IHDR as the first chunk.
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBe(height); // shape: square
    expect(Math.max(width, height)).toBeLessThanOrEqual(THEME_FLOOR.mark_source_px_max);
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(THEME_FLOOR.mark_render_px_max); // never upscaled
    // Not an APNG: no acTL chunk before the first IDAT.
    let at = 8;
    let animated = false;
    while (at + 8 <= bytes.length) {
      const len = bytes.readUInt32BE(at);
      const type = bytes.subarray(at + 4, at + 8).toString('latin1');
      if (type === 'acTL') animated = true;
      if (type === 'IDAT' || type === 'IEND' || type === 'acTL') break;
      at += 12 + len;
    }
    expect(animated).toBe(false);
  });
});
