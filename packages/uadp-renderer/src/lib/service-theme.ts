/**
 * Painting a service's declared visual identity — safely, and only in its own
 * corner of the screen.
 *
 * `ai_hints.rendering.theme` is a closed vocabulary (`@astral/uadp-core/theme`):
 * a palette per colour scheme, a typographic voice, a shape language, a motion
 * character. Up to now Astral parsed it and threw it away. This module turns it
 * into CSS custom properties, and the rest of the renderer reads those.
 *
 * Four things shape every decision here.
 *
 * **Scope.** The output is a plain object of custom properties, meant for the
 * `style` attribute of one element. Nothing is written to `:root`, nothing is
 * injected as a service-specific stylesheet, nothing is global. Custom
 * properties inherit, so setting them on the region root themes the subtree and
 * stops at its boundary — which is what lets two services sit side by side in
 * one chat and keep their own identity, and what keeps Astral's chrome Astral's.
 *
 * **Fallback.** Every role a service leaves unset resolves to Astral's own
 * token (`var(--text-primary)`, `var(--surface-1)`, …) rather than to a guess.
 * A theme that fails validation produces exactly the same output as no theme at
 * all: the neutral resolution. This function does not throw; a malformed
 * manifest is a cosmetic non-event, not a broken panel.
 *
 * **Measurement.** Fills the service declares are authoritative. Inks are
 * requests, measured against the background that will actually be painted — the
 * service's surface when it earned the right to paint one, Astral's `--bg` when
 * it did not. A pair that fails the floor is stepped until it passes; the theme
 * is never dropped over it, because dropping the theme is a worse outcome than
 * a slightly different hue and it teaches services nothing.
 *
 * **Bounds.** Durations, staggers, translations and scales come from
 * `THEME_FLOOR`, which is normative, and are then capped again here where the
 * spec permits a client to be stricter. `prefers-reduced-motion` is not a
 * negotiation: both this resolver and the injected stylesheet zero motion, so
 * the user wins even if the resolver was called with a stale flag.
 */

import {
  ServiceThemeSchema,
  THEME_FLOOR,
  type Motion,
  type PaletteScheme,
  type ServiceTheme,
  type Shape,
  type Typography,
} from '@astral/uadp-core';
import {
  contrastRatioHex,
  ensureContrast,
  fadeToward,
  mixHex,
  relativeLuminance,
} from './astral-theme';
import { MONO_STACK } from './astral-styles';
import { resolveFontFace } from './service-fonts';
import { isAttributionProof, type AttributionProof } from './service-attribution';

// ---------------------------------------------------------------------------
// Client floor — where Astral is stricter than THEME_FLOOR allows it to be
// ---------------------------------------------------------------------------

export const CLIENT_THEME_FLOOR = {
  /**
   * Body-size text against its fill. WCAG 2.1 AA (`THEME_FLOOR.text_contrast_min`).
   * Applied to `ink`, `ink_muted` and `accent_ink` alike: "muted" is a visual
   * rank, not a licence to be unreadable, and hiding a disclosure in low-contrast
   * grey is precisely the abuse this floor exists to stop.
   */
  text: THEME_FLOOR.text_contrast_min,
  /**
   * Client-derived decoration — hairlines, the faintest ink tier, a disabled
   * glyph. WCAG's non-text floor (`THEME_FLOOR.large_text_contrast_min`).
   * Nothing a service declares lands here; these are tiers Astral invents, and
   * holding them to 4.5 would flatten the hierarchy Astral's own design has.
   */
  decoration: THEME_FLOOR.large_text_contrast_min,
  /**
   * Longest interaction feedback, in ms. `THEME_FLOOR` lets a service ask for
   * 500ms and Astral honours that for an entrance — content arriving may take
   * its time. A hover or a press may not: half a second between the click and
   * any acknowledgement is indistinguishable from a hung app, and a service
   * must not be able to make Astral feel broken.
   */
  interaction_ms: 150,
  /** Longest entrance / state-change step, in ms. */
  entrance_ms: THEME_FLOOR.duration_ms_max.long,
  /** Smallest type step, in px, after the service's scale is applied. */
  font_px_min: 10,
  /** Largest type step, in px. A `generous` scale must not break the layout. */
  font_px_max: 34,
} as const;

/** Astral's own base type size, in px (`index.css`: `body { font-size: 14px }`). */
const BASE_FONT_PX = 14;

/**
 * Astral's own ink, surface and accent, flattened to opaque hex per scheme.
 *
 * Only ever used as a *starting point* for derivation — when a service paints a
 * surface but declares no ink, the ink has to be measured against that surface,
 * and Astral's real tokens are `rgba()` values this maths cannot read. When no
 * surface is painted, the resolver emits `var(--text-primary)` and these are not
 * consulted at all.
 *
 * `accent` is here for one measurement only: `neutralAccentInk()` below, which has
 * to know what `var(--accent)` actually is to pick an ink for it. These three are
 * mirrors of `apps/desktop/src/index.css` and can drift from it, which is why
 * `theme-contrast.test.ts` re-measures the result against that file rather than
 * against this constant.
 */
const ASTRAL_BASE = {
  dark: { surface: '#0a0a14', ink: '#ffffff', accent: '#FF7A3D' },
  light: { surface: '#f5f5f7', ink: '#202020', accent: '#C45B24' },
} as const;

/**
 * The ink for `--uadp-t-accent-ink` in the neutral resolution — text painted on
 * Astral's own `var(--accent)` fill.
 *
 * `var(--bg)` used to sit here, which is Astral's *page*, not an ink for anything
 * painted on top of the accent. In dark mode that reads as a near-black on orange
 * and looks deliberate; in light mode it is #f5f5f7 on #C45B24 — 3.96:1, under the
 * 4.5:1 this variable exists to carry. The themed path never had the bug because
 * it picks the ink from the fill's luminance; this is the neutral path doing the
 * same thing.
 *
 * The one wrinkle is that the fill here is a *token*, not a colour: `var(--accent)`
 * changes with the document theme, while this resolution is a single literal —
 * `chrome-tokens.ts` embeds it in a static stylesheet, so there is no second
 * answer to give per scheme. So the choice is measured against every accent Astral
 * ships and the candidate that clears the floor on the worst of them wins.
 *
 * Candidates are Astral's two pages rather than pure black and white: the winner
 * is then the same #0a0a14 that `astral-ui`'s primary Button paints on the same
 * fill, so one ink sits on the accent across the whole app instead of two that
 * both technically pass. `apps/desktop/src/styles/theme-contrast.test.ts` measures
 * the value this returns against the real tokens in `index.css`, in both themes.
 */
function neutralAccentInk(): string {
  const fills = [ASTRAL_BASE.dark.accent, ASTRAL_BASE.light.accent];
  const worstCase = (ink: string) => Math.min(...fills.map((fill) => contrastRatioHex(ink, fill)));

  const candidate =
    worstCase(ASTRAL_BASE.dark.surface) >= worstCase(ASTRAL_BASE.light.surface)
      ? ASTRAL_BASE.dark.surface
      : ASTRAL_BASE.light.surface;

  // Stepped against the accent it reads worst on, so clearing the floor there
  // clears it everywhere. Today it already does — this is what keeps that true if
  // Astral's palette moves, rather than leaving a literal that used to pass.
  const hardest = fills.reduce((a, b) =>
    contrastRatioHex(candidate, a) <= contrastRatioHex(candidate, b) ? a : b,
  );
  return ensureContrast(candidate, hardest, CLIENT_THEME_FLOOR.text).color;
}

const NEUTRAL_ACCENT_INK = neutralAccentInk();

export type ColorScheme = 'light' | 'dark';

/** How much of a service's identity the user allows (`UserPreferences.service_theme`). */
export type ServiceThemeLevel = 'full' | 'palette_only' | 'off';

export interface ServiceThemeOptions {
  /** Which scheme's palette to use. */
  scheme: ColorScheme;
  /**
   * Proof that the provider's name and domain are on screen in Astral's chrome,
   * outside this region. Without it no surface is painted — see
   * `service-attribution.ts` for why that is a hard precondition.
   *
   * Typed as a proof, but not trusted for being typed as one: the resolver runs
   * `isAttributionProof` on whatever arrives. A value that only looks like a
   * proof refuses the surface exactly as `null` does.
   */
  attribution?: AttributionProof | null;
  /** The user's taste setting. Defaults to `full`; the floor applies at every level. */
  level?: ServiceThemeLevel;
  /** True when the user prefers reduced motion. Motion collapses to nothing. */
  reducedMotion?: boolean;
  /**
   * Astral's live `--bg`, as hex. Inks are measured against this whenever the
   * service is not painting its own surface.
   */
  chromeBackground?: string;
  /** `ComponentConfig.density`. Outranks `shape.spacing` — it is the user's. */
  density?: 'comfortable' | 'compact' | 'spacious';
  /** The user's base type size in px. The service only chooses the ratio. */
  baseFontPx?: number;
}

export interface ServiceThemeReport {
  /** True when the theme block validated. False for absent *or* malformed. */
  valid: boolean;
  /** True when the service's own `surface` is being painted. */
  surfacePainted: boolean;
  /** Why not, when it is not: `no_theme`, `no_attribution`, `not_declared`, `level_off`. */
  surfaceRefusedBecause: SurfaceRefusal | null;
  /** Ink roles whose declared value failed the floor and was stepped. */
  contrastOverrides: string[];
  /** Declared families the app does not bundle, and therefore did not load. */
  substitutedFonts: string[];
  /** True when motion was collapsed because the user prefers it that way. */
  motionSuppressed: boolean;
  /** The background inks were measured against. */
  measuredAgainst: string;
}

export type SurfaceRefusal = 'no_theme' | 'no_attribution' | 'not_declared' | 'level_off';

export interface ResolvedServiceTheme {
  /** Custom properties for the region root's `style` attribute. */
  vars: Record<string, string>;
  /** Data attributes the injected stylesheet keys off (motion, elevation). */
  attrs: Record<string, string>;
  report: ServiceThemeReport;
}

// ---------------------------------------------------------------------------
// Vocabulary → numbers
// ---------------------------------------------------------------------------

const RADIUS_PX: Record<NonNullable<Shape['radius']>, string> = {
  none: '0px',
  small: '6px',
  medium: '10px',
  large: '16px',
  pill: '999px',
};

const BORDER_PX: Record<NonNullable<Shape['border']>, string> = {
  none: '0px',
  hairline: '1px',
  regular: '2px',
  heavy: '3px',
};

const SPACING_PX: Record<NonNullable<Shape['spacing']>, { gap: string; pad: string }> = {
  compact: { gap: '6px', pad: '8px' },
  regular: { gap: '9px', pad: '12px' },
  airy: { gap: '13px', pad: '18px' },
};

/** The user's density, mapped onto the same rhythm so it can outrank the service. */
const DENSITY_SPACING: Record<NonNullable<ServiceThemeOptions['density']>, NonNullable<Shape['spacing']>> = {
  compact: 'compact',
  comfortable: 'regular',
  spacious: 'airy',
};

const TRACKING_EM: Record<NonNullable<Typography['display_tracking']>, string> = {
  tight: '-0.02em',
  normal: '0em',
  wide: '0.04em',
};

function cubic(curve: readonly number[]): string {
  return `cubic-bezier(${curve.join(', ')})`;
}

// ---------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------

/**
 * The neutral resolution: Astral's own identity, expressed through the same
 * variable names so a themed component never has to branch on "is there a
 * theme". This is what an absent theme, a malformed theme and `level: 'off'`
 * all collapse to.
 *
 * Exported because it is also the definition of "this subtree is Astral's":
 * `chrome-tokens.ts` emits exactly these declarations on `.astral-chrome`, so a
 * variable added here is restored for Astral's own chrome in the same commit
 * rather than in whichever later one notices it was not.
 */
export function neutralServiceThemeVars(): Record<string, string> {
  return {
    '--uadp-t-surface': 'var(--bg)',
    '--uadp-t-surface-raised': 'var(--surface-1)',
    '--uadp-t-ink': 'var(--text-primary)',
    '--uadp-t-ink-muted': 'var(--text-secondary)',
    '--uadp-t-ink-faint': 'var(--text-muted)',
    '--uadp-t-accent': 'var(--accent)',
    '--uadp-t-accent-text': 'var(--accent-text)',
    '--uadp-t-accent-ink': NEUTRAL_ACCENT_INK,
    '--uadp-t-accent-soft': 'var(--accent-bg)',
    '--uadp-t-accent-secondary': 'var(--horizon)',
    '--uadp-t-accent-secondary-text': 'var(--horizon)',
    '--uadp-t-border': 'var(--border-subtle)',
    '--uadp-t-border-strong': 'var(--border-default)',
    '--uadp-t-font-body': 'inherit',
    '--uadp-t-font-display': 'inherit',
    '--uadp-t-font-mono': MONO_STACK,
    '--uadp-t-weight-body': 'var(--font-weight-regular)',
    '--uadp-t-weight-body-small': 'var(--font-weight-regular)',
    '--uadp-t-weight-display': 'var(--font-weight-semibold)',
    '--uadp-t-tracking-display': '0em',
    '--uadp-t-label-case': 'none',
    '--uadp-t-figures': 'normal',
    '--uadp-t-radius': '10px',
    '--uadp-t-radius-sm': '6px',
    '--uadp-t-border-width': '1px',
    '--uadp-t-gap': '9px',
    '--uadp-t-pad': '12px',
    '--uadp-t-shadow': 'none',
    '--uadp-t-backdrop': 'none',
    '--uadp-t-duration': '160ms',
    '--uadp-t-duration-fast': '150ms',
    '--uadp-t-easing': cubic(THEME_FLOOR.easing_curve.standard),
    '--uadp-t-stagger': '0ms',
    '--uadp-t-stagger-max': String(THEME_FLOOR.stagger_items_max),
    '--uadp-t-translate': '0px',
    '--uadp-t-entrance-scale': '1',
    '--uadp-t-press-scale': '1',
    '--uadp-t-hover-scale': '1',
  };
}

function neutral(
  report: Partial<ServiceThemeReport>,
  measuredAgainst: string,
): ResolvedServiceTheme {
  return {
    vars: neutralServiceThemeVars(),
    attrs: { 'data-uadp-themed': 'astral' },
    report: {
      valid: false,
      surfacePainted: false,
      surfaceRefusedBecause: 'no_theme',
      contrastOverrides: [],
      substitutedFonts: [],
      motionSuppressed: false,
      measuredAgainst,
      ...report,
    },
  };
}

/**
 * Resolve a raw `ai_hints.rendering.theme` into scoped CSS custom properties.
 *
 * `raw` is deliberately `unknown`: this is the trust boundary, and the first
 * thing that happens to it is `safeParse`. Never throws.
 */
export function resolveServiceTheme(
  raw: unknown,
  options: ServiceThemeOptions,
): ResolvedServiceTheme {
  const scheme = options.scheme;
  const level = options.level ?? 'full';
  const chromeBg = normalizeBackground(options.chromeBackground, scheme);

  if (raw === undefined || raw === null) return neutral({}, chromeBg);

  const parsed = ServiceThemeSchema.safeParse(raw);
  if (!parsed.success) {
    // A theme that does not validate is not partially applied. Half a
    // vocabulary is how an escape hatch gets in.
    return neutral({ valid: false }, chromeBg);
  }
  const theme: ServiceTheme = parsed.data;

  const vars = neutralServiceThemeVars();
  const attrs: Record<string, string> = { 'data-uadp-themed': 'service' };
  const contrastOverrides: string[] = [];
  const substitutedFonts: string[] = [];

  // --- palette ------------------------------------------------------------
  // A palette tuned for one scheme is unreadable in the other, so there is no
  // cross-scheme borrowing of fills: a service with only `dark` gets Astral's
  // light page, with only its accent carried over and measured.
  const declared = theme.palette?.[scheme];
  const crossScheme = theme.palette?.[scheme === 'dark' ? 'light' : 'dark'];

  let surfaceRefusedBecause: SurfaceRefusal | null = null;
  let surfacePainted = false;
  let background = chromeBg;

  if (level === 'off') {
    surfaceRefusedBecause = 'level_off';
  } else if (!declared?.surface) {
    surfaceRefusedBecause = 'not_declared';
  } else if (!isAttributionProof(options.attribution)) {
    // The whole point. No name and domain in Astral's chrome, no surface — and
    // the check is by minted identity, not by type, so a look-alike that the
    // compiler never saw (an `as` cast, a cached object revived from JSON) lands
    // here too instead of quietly earning a surface.
    surfaceRefusedBecause = 'no_attribution';
  } else {
    surfacePainted = true;
    background = declared.surface;
  }

  const accentSource = declared?.accent ?? crossScheme?.accent ?? null;

  if (surfacePainted && declared) {
    const raised = declared.surface_raised ?? raiseSurface(declared.surface);
    vars['--uadp-t-surface'] = declared.surface;
    vars['--uadp-t-surface-raised'] = raised;
    // Bridge Astral's own token names inside this subtree, so the 28 existing
    // components pick the identity up without being rewritten one by one.
    vars['--bg'] = declared.surface;
    vars['--surface-1'] = raised;
    vars['--surface-2'] = raiseSurface(raised);
  }

  // Ink. Declared values are requests; the measurement is against `background`,
  // which is the surface that will actually be behind the glyphs.
  if (level !== 'off') {
    const inkStart = declared?.ink ?? (surfacePainted ? ASTRAL_BASE[scheme].ink : null);
    if (inkStart) {
      const ink = ensureContrast(inkStart, background, CLIENT_THEME_FLOOR.text);
      if (ink.changed && declared?.ink) contrastOverrides.push('ink');
      vars['--uadp-t-ink'] = ink.color;
      vars['--text-primary'] = ink.color;

      const mutedStart = declared?.ink_muted;
      const muted = mutedStart
        ? ensureContrast(mutedStart, background, CLIENT_THEME_FLOOR.text)
        : { color: fadeToward(ink.color, background, CLIENT_THEME_FLOOR.text), changed: false };
      if (muted.changed) contrastOverrides.push('ink_muted');
      vars['--uadp-t-ink-muted'] = muted.color;
      vars['--text-secondary'] = muted.color;

      // Faint is Astral's own tier, not the service's: decoration floor.
      const faint = fadeToward(muted.color, background, CLIENT_THEME_FLOOR.decoration);
      vars['--uadp-t-ink-faint'] = faint;
      vars['--text-muted'] = faint;
    }

    if (accentSource) {
      // Authoritative as a fill …
      vars['--uadp-t-accent'] = accentSource;
      vars['--accent'] = accentSource;
      vars['--uadp-t-accent-soft'] = withAlpha(accentSource, '1f');
      vars['--accent-bg'] = withAlpha(accentSource, '1a');

      // … measured as ink, both on the page and on itself.
      const asText = ensureContrast(accentSource, background, CLIENT_THEME_FLOOR.text);
      if (asText.changed) contrastOverrides.push('accent_as_text');
      vars['--uadp-t-accent-text'] = asText.color;
      vars['--accent-text'] = asText.color;

      const onAccentStart =
        declared?.accent_ink ??
        (relativeLuminance(accentSource) > 0.4 ? '#000000' : '#ffffff');
      const onAccent = ensureContrast(onAccentStart, accentSource, CLIENT_THEME_FLOOR.text);
      if (onAccent.changed && declared?.accent_ink) contrastOverrides.push('accent_ink');
      vars['--uadp-t-accent-ink'] = onAccent.color;
    }

    const secondary = declared?.accent_secondary;
    if (secondary) {
      vars['--uadp-t-accent-secondary'] = secondary;
      const secondaryText = ensureContrast(secondary, background, CLIENT_THEME_FLOOR.text);
      if (secondaryText.changed) contrastOverrides.push('accent_secondary_as_text');
      vars['--uadp-t-accent-secondary-text'] = secondaryText.color;
    }

    // Hairlines are decoration: they must be *visible*, not readable.
    const inkForBorder = vars['--uadp-t-ink'].startsWith('var(')
      ? ASTRAL_BASE[scheme].ink
      : vars['--uadp-t-ink'];
    const borderBase = declared?.border ?? mixHex(background, inkForBorder, 0.14);
    if (declared?.border || surfacePainted) {
      const visible =
        contrastRatioHex(borderBase, background) >= 1.2
          ? borderBase
          : mixHex(background, inkForBorder, 0.18);
      vars['--uadp-t-border'] = visible;
      vars['--uadp-t-border-strong'] = mixHex(visible, inkForBorder, 0.35);
      vars['--border-subtle'] = visible;
      vars['--border-default'] = vars['--uadp-t-border-strong'];
    }
  }

  // --- typography ---------------------------------------------------------
  if (level === 'full' && theme.typography) {
    applyTypography(theme.typography, vars, substitutedFonts, options.baseFontPx ?? BASE_FONT_PX);
  }

  // --- shape --------------------------------------------------------------
  if (level === 'full' && theme.shape) {
    applyShape(theme.shape, vars, attrs, options.density);
  } else if (options.density) {
    const spacing = SPACING_PX[DENSITY_SPACING[options.density]];
    vars['--uadp-t-gap'] = spacing.gap;
    vars['--uadp-t-pad'] = spacing.pad;
  }

  // --- motion -------------------------------------------------------------
  const motionSuppressed = options.reducedMotion === true;
  if (level === 'full' && theme.motion && !motionSuppressed) {
    applyMotion(theme.motion, vars, attrs);
  } else if (motionSuppressed) {
    suppressMotion(vars, attrs);
  }

  return {
    vars,
    attrs,
    report: {
      valid: true,
      surfacePainted,
      surfaceRefusedBecause,
      contrastOverrides,
      substitutedFonts,
      motionSuppressed,
      measuredAgainst: background,
    },
  };
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function normalizeBackground(value: string | undefined, scheme: ColorScheme): string {
  const trimmed = (value ?? '').trim();
  // The measurement needs an opaque hex. Astral's own `--surface-*` tokens are
  // `rgba()` over the page, so `--bg` is the honest answer for what is behind
  // text, and the per-scheme literal is the answer when there is no document.
  return /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : ASTRAL_BASE[scheme].surface;
}

/** One step away from the page, in whichever direction the page is not. */
function raiseSurface(surface: string): string {
  const pole = relativeLuminance(surface) > 0.4 ? '#000000' : '#ffffff';
  return mixHex(surface, pole, 0.06);
}

/** Append an alpha pair, but only to a colour that can carry one. */
function withAlpha(color: string, alpha: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

function applyTypography(
  typography: Typography,
  vars: Record<string, string>,
  substituted: string[],
  basePx: number,
): void {
  const body = resolveFontFace(typography.body, 'sans-serif');
  const display = resolveFontFace(typography.display ?? typography.body, 'sans-serif');
  const mono = resolveFontFace(typography.mono, 'monospace');

  for (const face of [body, display, mono]) {
    if (face.requested && !face.bundled && !substituted.includes(face.requested)) {
      substituted.push(face.requested);
    }
  }

  if (typography.body) vars['--uadp-t-font-body'] = body.stack;
  if (typography.display ?? typography.body) vars['--uadp-t-font-display'] = display.stack;
  if (typography.mono) vars['--uadp-t-font-mono'] = mono.stack;

  if (typography.body_weight !== undefined) {
    vars['--uadp-t-weight-body'] = String(typography.body_weight);
    // A 300-weight body is a real design choice at reading size and a legibility
    // problem at caption size, especially on a light page. THEME_FLOOR permits a
    // client to raise the weight on small text; this is that raise, kept in its
    // own variable so the service's choice survives where it is defensible.
    vars['--uadp-t-weight-body-small'] = String(
      Math.max(typography.body_weight, THEME_FLOOR.body_weight_min_preferred),
    );
  }
  if (typography.display_weight !== undefined) {
    vars['--uadp-t-weight-display'] = String(typography.display_weight);
  }
  if (typography.display_tracking) {
    vars['--uadp-t-tracking-display'] = TRACKING_EM[typography.display_tracking];
  }
  if (typography.label_case) {
    vars['--uadp-t-label-case'] = typography.label_case === 'uppercase' ? 'uppercase' : 'none';
  }
  if (typography.figures) {
    vars['--uadp-t-figures'] = typography.figures === 'tabular' ? 'tabular-nums' : 'proportional-nums';
  }

  if (typography.scale) {
    // The ratio is the service's; the base size is the user's, always. Clamped
    // so a `generous` scale cannot push a heading past the panel.
    const r = THEME_FLOOR.type_scale_ratio[typography.scale];
    const step = (power: number) =>
      `${clamp(
        Math.round(basePx * r ** power * 10) / 10,
        CLIENT_THEME_FLOOR.font_px_min,
        CLIENT_THEME_FLOOR.font_px_max,
      )}px`;
    vars['--font-caption'] = step(-2);
    vars['--font-small'] = step(-1);
    vars['--font-body'] = step(0);
    vars['--font-h2'] = step(1);
    vars['--font-h1'] = step(2);
    vars['--font-display'] = step(3);
  }
}

function applyShape(
  shape: Shape,
  vars: Record<string, string>,
  attrs: Record<string, string>,
  density: ServiceThemeOptions['density'],
): void {
  if (shape.radius) {
    vars['--uadp-t-radius'] = RADIUS_PX[shape.radius];
    vars['--uadp-t-radius-sm'] =
      shape.radius === 'pill' ? '999px' : RADIUS_PX[shape.radius === 'large' ? 'small' : 'none'];
  }
  if (shape.border) vars['--uadp-t-border-width'] = BORDER_PX[shape.border];

  // The user's density outranks the service's rhythm — it is an accessibility
  // and screen-size preference, not a brand decision.
  const spacingKey = density ? DENSITY_SPACING[density] : shape.spacing;
  if (spacingKey) {
    vars['--uadp-t-gap'] = SPACING_PX[spacingKey].gap;
    vars['--uadp-t-pad'] = SPACING_PX[spacingKey].pad;
  }

  if (shape.elevation) {
    attrs['data-uadp-elevation'] = shape.elevation;
    if (shape.elevation === 'soft') {
      vars['--uadp-t-shadow'] = '0 2px 10px rgba(0, 0, 0, 0.18)';
    } else if (shape.elevation === 'glass') {
      vars['--uadp-t-shadow'] = '0 4px 18px rgba(0, 0, 0, 0.22)';
      // Only visible when the fill above it is translucent; harmless when the
      // service's surface is opaque, which the vocabulary guarantees it is.
      vars['--uadp-t-backdrop'] = 'blur(12px) saturate(140%)';
    }
  }
}

function applyMotion(
  motion: Motion,
  vars: Record<string, string>,
  attrs: Record<string, string>,
): void {
  const named = motion.duration ?? 'short';
  const declaredMs = THEME_FLOOR.duration_ms_max[named];

  vars['--uadp-t-duration'] = `${Math.min(declaredMs, CLIENT_THEME_FLOOR.entrance_ms)}ms`;
  vars['--uadp-t-duration-fast'] = `${Math.min(declaredMs, CLIENT_THEME_FLOOR.interaction_ms)}ms`;
  vars['--uadp-t-easing'] = cubic(THEME_FLOOR.easing_curve[motion.easing ?? 'standard']);

  const stagger = motion.stagger ?? 'none';
  vars['--uadp-t-stagger'] =
    stagger === 'none' ? '0ms' : `${THEME_FLOOR.stagger_ms_max[stagger]}ms`;

  const entrance = motion.entrance ?? 'none';
  const hover = motion.hover ?? 'none';
  const press = motion.press ?? 'none';

  attrs['data-uadp-entrance'] = entrance;
  attrs['data-uadp-hover'] = hover;
  attrs['data-uadp-press'] = press;
  attrs['data-uadp-state-change'] = motion.state_change ?? 'none';

  const moves = entrance === 'rise' || entrance === 'slide' || hover === 'lift';
  vars['--uadp-t-translate'] = moves ? `${THEME_FLOOR.translate_px_max / 2}px` : '0px';
  vars['--uadp-t-entrance-scale'] = entrance === 'scale' ? String(THEME_FLOOR.scale_min) : '1';
  vars['--uadp-t-press-scale'] = press === 'scale' ? String(THEME_FLOOR.scale_min) : '1';
  vars['--uadp-t-hover-scale'] = hover === 'lift' ? String(THEME_FLOOR.scale_max) : '1';
}

/**
 * Collapse motion to nothing.
 *
 * The injected stylesheet does the same thing under
 * `@media (prefers-reduced-motion: reduce)` with `!important`, so this is the
 * belt to that braces: if the resolver is ever handed a stale flag, the CSS
 * still wins and the user still gets stillness.
 */
function suppressMotion(vars: Record<string, string>, attrs: Record<string, string>): void {
  vars['--uadp-t-duration'] = '0ms';
  vars['--uadp-t-duration-fast'] = '0ms';
  vars['--uadp-t-stagger'] = '0ms';
  vars['--uadp-t-translate'] = '0px';
  vars['--uadp-t-entrance-scale'] = '1';
  vars['--uadp-t-press-scale'] = '1';
  vars['--uadp-t-hover-scale'] = '1';
  attrs['data-uadp-entrance'] = 'none';
  attrs['data-uadp-hover'] = 'none';
  attrs['data-uadp-press'] = 'none';
  attrs['data-uadp-state-change'] = 'none';
  attrs['data-uadp-reduced-motion'] = 'true';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The per-item style that drives a staggered entrance.
 *
 * This is where `THEME_FLOOR.stagger_items_max` is actually enforced: the CSS
 * multiplies the per-item delay by `--uadp-t-index`, so an unclamped index is
 * how a 200-row list turns into an eight-second reveal that looks exactly like a
 * hang. Items past the cap share the last delay and land together.
 */
export function staggerIndexStyle(index: number): Record<string, string> {
  const clamped = clamp(Math.floor(index), 0, THEME_FLOOR.stagger_items_max);
  return { '--uadp-t-index': String(clamped) };
}

/**
 * Whether the user's OS asks for reduced motion. `false` when we cannot ask —
 * the CSS in `service-theme-styles.ts` is the real enforcement, so a wrong
 * answer here degrades to "the stylesheet handles it", never to motion the user
 * refused.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
