import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FontFaceSchema,
  FontFamilyNameSchema,
  HexColorSchema,
  MotionSchema,
  PaletteSchema,
  PrescriptiveRenderingSchema,
  ServiceThemeSchema,
  THEME_FLOOR,
  TypographySchema,
  UserPreferencesSchema,
} from '../src/index';

// The reference implementation: Astral's own manifest must validate as-is.
const manifestPath = fileURLToPath(
  new URL('../../../apps/landing/public/.well-known/uadp.json', import.meta.url),
);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  ai_hints: { rendering: { theme: unknown; accent: string } };
};

const astralTheme = () => ServiceThemeSchema.parse(manifest.ai_hints.rendering.theme);

describe('ServiceTheme — reference manifest', () => {
  it('validates the theme block of astral.perseusoft.tech', () => {
    expect(ServiceThemeSchema.safeParse(manifest.ai_hints.rendering.theme).success).toBe(true);
  });

  it('validates the whole rendering block with theme inside it', () => {
    const result = PrescriptiveRenderingSchema.safeParse(manifest.ai_hints.rendering);
    expect(result.success, JSON.stringify(result.success ? null : result.error.issues)).toBe(true);
  });

  it('declares both schemes, and the v2 accent matches the dark accent', () => {
    const theme = astralTheme();
    expect(theme.palette?.dark).toBeDefined();
    expect(theme.palette?.light).toBeDefined();
    expect(theme.palette?.dark?.accent).toBe(manifest.ai_hints.rendering.accent);
  });

  it('keeps every declared weight inside its face range', () => {
    const t = astralTheme().typography;
    expect(t?.body_weight).toBeGreaterThanOrEqual(t!.body!.weights[0]);
    expect(t?.display_weight).toBeLessThanOrEqual(t!.display!.weights[1]);
  });
});

describe('HexColorSchema — six-digit hex only', () => {
  it.each(['#FF7A3D', '#0a0a14', '#ffffff'])('accepts %s', (c) => {
    expect(HexColorSchema.safeParse(c).success).toBe(true);
  });
  it.each([
    'FF7A3D', // no hash
    '#FFF', // shorthand
    '#FF7A3D80', // alpha
    'rgb(255,122,61)',
    'oklch(70% 0.2 40)',
    'var(--accent)',
    'red',
    'url(https://evil.example/x.png)',
  ])('rejects %s', (c) => {
    expect(HexColorSchema.safeParse(c).success).toBe(false);
  });
});

describe('PaletteSchema', () => {
  const scheme = { surface: '#0a0a14', accent: '#FF7A3D' };

  it('requires only surface and accent per scheme', () => {
    expect(PaletteSchema.safeParse({ dark: scheme }).success).toBe(true);
  });

  it('requires at least one scheme', () => {
    expect(PaletteSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a scheme missing surface or accent', () => {
    expect(PaletteSchema.safeParse({ dark: { surface: '#0a0a14' } }).success).toBe(false);
    expect(PaletteSchema.safeParse({ dark: { accent: '#FF7A3D' } }).success).toBe(false);
  });

  it('rejects roles outside the vocabulary (no escape hatch)', () => {
    expect(
      PaletteSchema.safeParse({ dark: { ...scheme, background_image: 'https://x/y.png' } }).success,
    ).toBe(false);
    expect(PaletteSchema.safeParse({ dark: { ...scheme, css: '* { color: red }' } }).success).toBe(false);
    expect(PaletteSchema.safeParse({ dark: scheme, dim: scheme }).success).toBe(false);
  });

  it('tolerates $comment, because this repo annotates manifests with it', () => {
    expect(PaletteSchema.safeParse({ $comment: 'x', dark: { ...scheme, $comment: 'y' } }).success).toBe(true);
  });
});

describe('FontFamilyNameSchema / FontFaceSchema — names, never URLs', () => {
  it.each(['Space Grotesk', 'JetBrains Mono', "Baskerville's Heir", 'Noto Sans JP', 'IBM Plex Serif'])(
    'accepts %s',
    (f) => expect(FontFamilyNameSchema.safeParse(f).success).toBe(true),
  );
  it.each([
    'https://evil.example/font.woff2',
    'fonts/Inter.woff2',
    'Inter; src: url(x)',
    'Inter"',
    'url(x)',
    ' Inter',
    '',
    'A'.repeat(65),
  ])('rejects %j', (f) => expect(FontFamilyNameSchema.safeParse(f).success).toBe(false));

  it('has no url provider', () => {
    expect(
      FontFaceSchema.safeParse({
        provider: 'url',
        family: 'Inter',
        weights: [400, 700],
        generic: 'sans-serif',
      }).success,
    ).toBe(false);
  });

  it('rejects extra keys such as src or url', () => {
    expect(
      FontFaceSchema.safeParse({
        provider: 'google',
        family: 'Inter',
        weights: [400, 700],
        generic: 'sans-serif',
        url: 'https://evil.example/x.woff2',
      }).success,
    ).toBe(false);
  });

  it('keeps weights on the 100..900 grid and ordered', () => {
    const face = (weights: unknown) => ({ provider: 'google', family: 'Inter', weights, generic: 'sans-serif' });
    expect(FontFaceSchema.safeParse(face([400, 700])).success).toBe(true);
    expect(FontFaceSchema.safeParse(face([700, 400])).success).toBe(false);
    expect(FontFaceSchema.safeParse(face([350, 700])).success).toBe(false);
    expect(FontFaceSchema.safeParse(face([0, 700])).success).toBe(false);
    expect(FontFaceSchema.safeParse(face([400, 1000])).success).toBe(false);
    expect(FontFaceSchema.safeParse(face([400])).success).toBe(false);
  });
});

describe('TypographySchema — weights must live inside their face range', () => {
  const body = { provider: 'google', family: 'Space Grotesk', weights: [300, 700], generic: 'sans-serif' };

  it('accepts a body weight inside the range', () => {
    expect(TypographySchema.safeParse({ body, body_weight: 300 }).success).toBe(true);
  });
  it('rejects a body weight outside the range', () => {
    expect(TypographySchema.safeParse({ body, body_weight: 200 }).success).toBe(false);
  });
  it('checks display_weight against body when there is no display face', () => {
    expect(TypographySchema.safeParse({ body, display_weight: 800 }).success).toBe(false);
    expect(TypographySchema.safeParse({ body, display_weight: 700 }).success).toBe(true);
  });
  it('never accepts a pixel size', () => {
    expect(TypographySchema.safeParse({ body, font_size: 18 }).success).toBe(false);
    expect(TypographySchema.safeParse({ body, base_size_px: 18 }).success).toBe(false);
  });
});

describe('MotionSchema — names only', () => {
  it('accepts the vocabulary', () => {
    expect(
      MotionSchema.safeParse({ easing: 'spring', duration: 'short', entrance: 'rise', hover: 'lift' }).success,
    ).toBe(true);
  });
  it('rejects raw durations, loops and curves', () => {
    expect(MotionSchema.safeParse({ duration: 800 }).success).toBe(false);
    expect(MotionSchema.safeParse({ duration: '800ms' }).success).toBe(false);
    expect(MotionSchema.safeParse({ iteration_count: 'infinite' }).success).toBe(false);
    expect(MotionSchema.safeParse({ easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }).success).toBe(false);
    expect(MotionSchema.safeParse({ keyframes: {} }).success).toBe(false);
  });
});

describe('THEME_FLOOR — the bounds a client enforces', () => {
  it('keeps every named duration at or under half a second', () => {
    for (const ms of Object.values(THEME_FLOOR.duration_ms_max)) expect(ms).toBeLessThanOrEqual(500);
  });
  it('bounds a full cascade to well under the longest duration', () => {
    const worst = THEME_FLOOR.stagger_ms_max.cascade * THEME_FLOOR.stagger_items_max;
    expect(worst).toBeLessThanOrEqual(THEME_FLOOR.duration_ms_max.long);
  });
  it('uses the WCAG 2.1 AA text floor', () => {
    expect(THEME_FLOOR.text_contrast_min).toBe(4.5);
    expect(THEME_FLOOR.large_text_contrast_min).toBe(3);
  });
});

describe('UserPreferences.service_theme', () => {
  it('accepts the three levels and rejects others', () => {
    const base = { language: 'en', theme: 'auto', audio_enabled: false };
    for (const v of ['full', 'palette_only', 'off']) {
      expect(UserPreferencesSchema.safeParse({ ...base, service_theme: v }).success).toBe(true);
    }
    expect(UserPreferencesSchema.safeParse({ ...base, service_theme: 'always' }).success).toBe(false);
  });
});
