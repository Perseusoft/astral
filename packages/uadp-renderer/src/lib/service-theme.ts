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
  ignoredKeyPath,
  rampSamples,
  readBlock,
  stepRamp,
  type Ambient,
  type Brand,
  type Halo,
  type Ink,
  type InkTreatment,
  type MarkShape,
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
import { attributedTo, isAttributionProof, type AttributionProof } from './service-attribution';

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

/** Astral's own base type size, in px (`index.css`: `body { font-size: calc(14px * var(--uadp-text-scale, 1)) }`). */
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

// ---------------------------------------------------------------------------
// Who Astral is — the one name a service may not wear (§20.5)
// ---------------------------------------------------------------------------

/**
 * The client's own product name, and the domains its publisher owns.
 *
 * A service whose `brand.wordmark.text` is our product name, published from a
 * domain that is not ours, is not expressing an identity — it is borrowing
 * ours, on a painted surface, beside a logo. The rule (§20.5) is not to refuse
 * the wordmark (a company may legitimately be called the same word) but to
 * strip it of everything that makes it a lockup: plain text, `solid` ink, no
 * halo, no ambient.
 *
 * Astral's own landing page is the legitimate case this is shaped around, which
 * is why the check is on the domain and never on the word.
 */
export const CLIENT_PRODUCT_NAME = 'astral';

/** Registrable domains Astral's publisher owns. Subdomains count. */
export const CLIENT_PUBLISHER_DOMAINS: readonly string[] = ['perseusoft.tech', 'astrallab.dev'];

function isClientPublisherDomain(domain: string): boolean {
  const host = domain.trim().toLowerCase().replace(/\.$/, '');
  return CLIENT_PUBLISHER_DOMAINS.some((own) => host === own || host.endsWith(`.${own}`));
}

// ---------------------------------------------------------------------------
// Identity — ink treatments, brand lockup, ambient motion (§20)
// ---------------------------------------------------------------------------

/** What the client paints a headline with, after gating and measurement. */
export interface ResolvedInk {
  title: InkTreatment;
  section: InkTreatment;
}

/**
 * The brand lockup the client will actually draw.
 *
 * Note what is NOT here: the service's `mark.path`. The client never resolves
 * it (§20.3) — a per-render image URL the service controls is a beacon that
 * reports the reader to the publisher on every paint. `markSrc` is whatever a
 * mark PROXY handed over, and is null whenever no proxy URL reached this
 * render: the transport did not ask for one, or the proxy refused the mark
 * declared (today, every SVG). The monogram is not an error state: it is a
 * complete rendering, drawn from text the manifest already committed to.
 */
export interface ResolvedBrand {
  /** Rendered text in the display face. Null when the service declared none. */
  wordmark: { text: string; treatment: InkTreatment } | null;
  /** First letter of the wordmark, else of the provider's name. Always drawable. */
  monogram: string;
  /** How the mark's box is framed and clipped. */
  markShape: MarkShape;
  /** A static raster from a mark proxy, or null. Never a service URL. */
  markSrc: string | null;
  /**
   * Why there is no bitmap.
   *
   * `not_declared` — the service named no mark. `no_proxy` — it named one and
   * no proxied URL reached this render, which covers both "this transport did
   * not ask the proxy" and "the proxy refused it". The renderer cannot tell
   * those apart and does not need to: both draw the monogram, and the reason a
   * mark was refused is the gateway's to log.
   */
  markRefusedBecause: 'no_proxy' | 'not_declared' | null;
  halo: Halo;
  /** True when the wordmark named this client from a domain that is not ours. */
  neutralised: boolean;
}

/** The four ambient roles, after every veto has been applied. */
export interface ResolvedAmbient {
  mark: 'still' | 'breathe';
  halo: 'still' | 'pulse';
  wordmark: 'still' | 'shimmer';
  connector: 'still' | 'flow';
}

/** Every role at its rest frame — the resolution under any veto. */
export const STILL_AMBIENT: ResolvedAmbient = {
  mark: 'still',
  halo: 'still',
  wordmark: 'still',
  connector: 'still',
};

export interface ResolvedIdentity {
  ink: ResolvedInk;
  brand: ResolvedBrand | null;
  ambient: ResolvedAmbient;
}

const NEUTRAL_IDENTITY: ResolvedIdentity = {
  ink: { title: 'solid', section: 'solid' },
  brand: null,
  ambient: STILL_AMBIENT,
};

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
  /**
   * A brand mark a MARK PROXY has already fetched and vouched for (§20.3).
   *
   * Not `brand.mark.path`, and there is no code path in this package that turns
   * one into the other. The client never resolves a service's own URL: the
   * request would report that this device rendered this publisher's content, on
   * every paint. What may arrive here is a URL belonging to whoever fetched the
   * MANIFEST — in Astral, the gateway — pointing at bytes it fetched once, at
   * that moment, for every reader alike.
   *
   * The resolver still refuses anything that is not plain http(s). The host
   * that passes this in is trusted to have got it from a transport rather than
   * from service data, and a `javascript:` or `data:` URL arriving here would
   * mean that trust was misplaced somewhere upstream — which is precisely when
   * a second check is worth having.
   *
   * Absent or refused, the lockup is the monogram, which §20.3 calls a complete
   * rendering rather than an error state.
   */
  markSrc?: string | null;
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
  /**
   * Why `brand`, `ambient` and `ink` were withheld, when they were.
   *
   * They are identity-class (`ATTRIBUTION_GATED_BLOCKS`) and gated exactly as
   * `surface` is: a painted background plus a logo plus a wordmark plus a
   * gradient headline is an app inside the app, and the attribution line is the
   * reader's only anchor.
   */
  identityRefusedBecause: IdentityRefusal | null;
  /** Where the mark came from. `monogram` is a complete rendering, not a failure. */
  markSource: 'proxy' | 'monogram' | null;
  /** True when every ambient role was pinned to its rest frame. */
  ambientSuppressed: boolean;
  /**
   * What this client did not read in the theme block, and therefore left out
   * of the vars (§23.5): `palette.dark.css`, `motion.entrance: blur`.
   *
   * Spelled as paths because that is how a developer looks for them in the
   * manifest. A fact about this build's vocabulary, never about the service:
   * a newer spec's field and a publisher's typo are indistinguishable from
   * here, only lint can tell them apart, and the theme on screen is the
   * documented rendering of what was left — not a degraded one.
   */
  ignored: string[];
}

export type SurfaceRefusal = 'no_theme' | 'no_attribution' | 'not_declared' | 'level_off';

/** Why the identity-class blocks were not painted. */
export type IdentityRefusal = 'no_theme' | 'no_attribution' | 'not_declared' | 'level';

export interface ResolvedServiceTheme {
  /** Custom properties for the region root's `style` attribute. */
  vars: Record<string, string>;
  /** Data attributes the injected stylesheet keys off (motion, elevation, ink, ambient). */
  attrs: Record<string, string>;
  /**
   * What the region should draw of the service's identity: which treatment each
   * headline tier gets, the brand lockup (or null), and the ambient gestures
   * that survived the vetoes. Separate from `vars` because a lockup is markup —
   * an element with a monogram, a wordmark and a halo — and not a colour.
   */
  identity: ResolvedIdentity;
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
    // The brand gradient, as a paintable image, and the three tints a halo is
    // composed from. `none`/`transparent` is the honest neutral: Astral does not
    // have a service's ramp and must not invent one out of its own accent —
    // a gradient headline in Astral's chrome would be Astral imitating a brand.
    '--uadp-t-ramp': 'none',
    '--uadp-t-halo-core': 'transparent',
    '--uadp-t-halo-edge': 'transparent',
    '--uadp-t-halo-ring': 'transparent',
  };
}

function neutral(
  report: Partial<ServiceThemeReport>,
  measuredAgainst: string,
): ResolvedServiceTheme {
  return {
    vars: neutralServiceThemeVars(),
    attrs: { 'data-uadp-themed': 'astral', ...neutralIdentityAttrs() },
    identity: NEUTRAL_IDENTITY,
    report: {
      valid: false,
      surfacePainted: false,
      surfaceRefusedBecause: 'no_theme',
      contrastOverrides: [],
      substitutedFonts: [],
      motionSuppressed: false,
      measuredAgainst,
      identityRefusedBecause: 'no_theme',
      markSource: null,
      ambientSuppressed: false,
      ignored: [],
      ...report,
    },
  };
}

/**
 * The identity attributes in their off position.
 *
 * Emitted even when there is nothing to paint, so that every themed region
 * carries the full set and a stylesheet rule can key off `='gradient'` rather
 * than off the absence of an attribute. Absence is how a selector silently
 * matches a region whose resolution never ran.
 */
function neutralIdentityAttrs(): Record<string, string> {
  return {
    'data-uadp-ink-title': 'solid',
    'data-uadp-ink-section': 'solid',
    'data-uadp-ambient-mark': 'still',
    'data-uadp-ambient-halo': 'still',
    'data-uadp-ambient-wordmark': 'still',
    'data-uadp-ambient-connector': 'still',
  };
}

/**
 * Resolve a raw `ai_hints.rendering.theme` into scoped CSS custom properties.
 *
 * `raw` is deliberately `unknown`: this is the trust boundary, and the first
 * thing that happens to it is `readBlock`. Never throws.
 *
 * `readBlock`, not the schema directly (§23.1): a manifest may have been
 * written against a newer vocabulary than this build knows, and a theme is the
 * block where that cost the most — one unrecognised key and the service lost
 * its whole surface, its type and its motion to Astral's neutral. Now it loses
 * that key, or that word, and keeps the theme. What the vocabulary DOES name
 * and the publisher got wrong is still fatal, and still takes the block with
 * it: half a vocabulary is how an escape hatch gets in.
 */
export function resolveServiceTheme(
  raw: unknown,
  options: ServiceThemeOptions,
): ResolvedServiceTheme {
  const scheme = options.scheme;
  const level = options.level ?? 'full';
  const chromeBg = normalizeBackground(options.chromeBackground, scheme);

  if (raw === undefined || raw === null) return neutral({}, chromeBg);

  const parsed = readBlock(ServiceThemeSchema, raw);
  const ignored = parsed.ignored.map(ignoredKeyPath);
  if (!parsed.ok) {
    // A theme that does not validate is not partially applied. Half a
    // vocabulary is how an escape hatch gets in. What was read past on the way
    // is still reported: a log that named only the fatal issue would send a
    // publisher chasing the wrong one of the two things in their document.
    return neutral({ valid: false, ignored }, chromeBg);
  }
  const theme: ServiceTheme = parsed.data;

  const vars = neutralServiceThemeVars();
  const attrs: Record<string, string> = { 'data-uadp-themed': 'service', ...neutralIdentityAttrs() };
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

  // --- identity: ink, brand, ambient (§20) --------------------------------
  // Last, because it reads what everything above decided: which fills treated
  // text can land on, which accent survived measurement, whether motion is
  // allowed at all.
  const identity = applyIdentity(theme, vars, attrs, contrastOverrides, {
    scheme,
    level,
    proof: isAttributionProof(options.attribution) ? options.attribution : null,
    reducedMotion: motionSuppressed,
    fills: surfacePainted && declared
      ? [declared.surface, vars['--uadp-t-surface-raised']]
      : [background],
    pole: ASTRAL_BASE[scheme].ink,
    ramp: declared?.ramp,
    accent: accentSource,
    markSrc: proxiedMark(options.markSrc),
  });

  return {
    vars,
    attrs,
    identity: identity.identity,
    report: {
      valid: true,
      surfacePainted,
      surfaceRefusedBecause,
      contrastOverrides,
      substitutedFonts,
      motionSuppressed,
      measuredAgainst: background,
      identityRefusedBecause: identity.refusedBecause,
      markSource: identity.markSource,
      ambientSuppressed: identity.ambientSuppressed,
      ignored,
    },
  };
}

// ---------------------------------------------------------------------------
// Identity — the three blocks attribution buys (§20)
// ---------------------------------------------------------------------------

interface IdentityContext {
  scheme: ColorScheme;
  level: ServiceThemeLevel;
  /** A minted proof, or null. Null means none of this is painted. */
  proof: AttributionProof | null;
  /** True when motion is already collapsed. Ambient can only be stiller. */
  reducedMotion: boolean;
  /** Every fill treated text may sit on. A ramp is measured against all of them. */
  fills: readonly string[];
  /** The client's foreground for this scheme: where a failing ramp is stepped. */
  pole: string;
  ramp?: readonly string[];
  accent: string | null;
  /** A proxy-supplied bitmap URL, already checked for scheme. Never a service URL. */
  markSrc: string | null;
}

/**
 * The only shape of mark URL this package will put in an `<img>`.
 *
 * http(s) and nothing else: no `data:` (which would be an inline image, and an
 * inline SVG is a script vector), no `blob:`, no `javascript:`. A relative path
 * is refused too — it would resolve against whatever document happens to host
 * the renderer, which is a different thing on every host.
 */
function proxiedMark(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

interface IdentityOutcome {
  identity: ResolvedIdentity;
  refusedBecause: IdentityRefusal | null;
  markSource: 'proxy' | 'monogram' | null;
  ambientSuppressed: boolean;
}

/**
 * Measure a ramp, and lighten or darken it until every sample clears.
 *
 * A gradient has a *range* of luminance, and relative luminance is convex in
 * the gamma-encoded channels, so its minimum can sit between two stops that
 * both pass — Astral's own dark ramp does exactly that. Endpoints are not a
 * measurement; `rampSamples()` is, and it is shared with the spec and the tests
 * so the three cannot measure different colours.
 *
 * The remedy is the ink rule generalised: mix every stop the same amount toward
 * the client's foreground, in `THEME_FLOOR.ramp_step` increments, and re-sample.
 * Moving all stops together keeps the ramp's hue ordering, so what comes out is
 * still recognisably the brand's gradient. At 100% the ramp IS the pole, which
 * is solid ink and clears by construction, so the loop terminates. The treatment
 * is never dropped over a failed sample: a corrected gradient tells a service
 * where its floor is, a silently solid headline tells it nothing.
 */
function correctRamp(
  stops: readonly string[],
  fills: readonly string[],
  pole: string,
): { stops: string[]; stepped: boolean } | null {
  if (stops.length < 2 || fills.length === 0) return null;
  const steps = Math.ceil(1 / THEME_FLOOR.ramp_step);
  for (let step = 0; step <= steps; step++) {
    const candidate =
      step === 0 ? [...stops] : stepRamp(stops, pole, step * THEME_FLOOR.ramp_step);
    if (candidate.length === 0) return null;
    const samples = rampSamples(candidate);
    if (samples.length === 0) return null;
    let min = Number.POSITIVE_INFINITY;
    for (const sample of samples) {
      for (const fill of fills) {
        const ratio = contrastRatioHex(sample, fill);
        if (ratio < min) min = ratio;
      }
    }
    if (min >= THEME_FLOOR.large_text_contrast_min) {
      return { stops: candidate, stepped: step > 0 };
    }
  }
  return null;
}

/** The first character of a name, as a brand would set it. */
function monogramOf(text: string): string {
  const first = Array.from(text.trim())[0] ?? '';
  return first.toLocaleUpperCase();
}

/**
 * Resolve `ink`, `brand` and `ambient`, and write what the stylesheet needs.
 *
 * Everything here is gated twice over. `ATTRIBUTION_GATED_BLOCKS` says these
 * three are withheld without a proof, exactly as `surface` is — and the proof is
 * checked by identity, not by type, so a look-alike object refuses the brand the
 * same way `null` does. The user's `service_theme` level gates again: `off`
 * withholds all three, `palette_only` keeps ink (a treatment is colour) and
 * drops brand and ambient.
 */
function applyIdentity(
  theme: ServiceTheme,
  vars: Record<string, string>,
  attrs: Record<string, string>,
  contrastOverrides: string[],
  ctx: IdentityContext,
): IdentityOutcome {
  const declaredInk: Ink | undefined = theme.ink;
  const declaredBrand: Brand | undefined = theme.brand;
  const declaredAmbient: Ambient | undefined = theme.ambient;

  const declaredAnything =
    declaredInk !== undefined || declaredBrand !== undefined || declaredAmbient !== undefined;

  if (ctx.level === 'off') {
    return {
      identity: NEUTRAL_IDENTITY,
      refusedBecause: declaredAnything ? 'level' : 'not_declared',
      markSource: null,
      ambientSuppressed: declaredAmbient !== undefined,
    };
  }

  if (!ctx.proof) {
    // No name and domain in Astral's chrome: no mark, no monogram, no wordmark,
    // no halo, no ambient gesture — and headlines in the measured accent rather
    // than in a treatment the service chose (§20.5).
    const fallback: InkTreatment = declaredInk && ctx.accent ? 'accent' : 'solid';
    attrs['data-uadp-ink-title'] = fallback;
    attrs['data-uadp-ink-section'] = fallback;
    return {
      identity: { ink: { title: fallback, section: fallback }, brand: null, ambient: STILL_AMBIENT },
      refusedBecause: declaredAnything ? 'no_attribution' : 'not_declared',
      markSource: null,
      ambientSuppressed: declaredAmbient !== undefined,
    };
  }

  // --- the ramp, measured once for every treatment that wants it ----------
  let ramp: string[] | null = null;
  if (ctx.ramp && ctx.ramp.length >= 2) {
    const corrected = correctRamp(ctx.ramp, ctx.fills, ctx.pole);
    if (corrected) {
      ramp = corrected.stops;
      if (corrected.stepped) contrastOverrides.push('ramp');
      // Laid along the reading direction rather than at a declared angle, which
      // is what makes it correct in RTL without a field for it.
      vars['--uadp-t-ramp'] = `linear-gradient(to right, ${ramp.join(', ')})`;
    }
  }

  /** A treatment the client can actually paint, in this scheme, right now. */
  const paintable = (treatment: InkTreatment | undefined): InkTreatment => {
    if (!treatment) return 'solid';
    // A gradient in a scheme with no ramp falls to accent; the other scheme
    // keeps its ramp. A service with no accent at all falls further, to ink.
    if (treatment === 'gradient') return ramp ? 'gradient' : ctx.accent ? 'accent' : 'solid';
    if (treatment === 'accent') return ctx.accent ? 'accent' : 'solid';
    return 'solid';
  };

  const ink: ResolvedInk = {
    title: paintable(declaredInk?.title),
    section: paintable(declaredInk?.section),
  };
  attrs['data-uadp-ink-title'] = ink.title;
  attrs['data-uadp-ink-section'] = ink.section;

  // --- brand --------------------------------------------------------------
  let brand: ResolvedBrand | null = null;
  let markSource: IdentityOutcome['markSource'] = null;

  if (ctx.level === 'full' && declaredBrand) {
    const identified = attributedTo(ctx.proof);
    const wordmarkText = declaredBrand.wordmark?.text ?? '';
    // §20.5: our own product name from a foreign domain is plain text — no
    // treatment, no halo, no ambient. The word is not refused; the lockup is.
    const neutralised =
      wordmarkText.toLowerCase() === CLIENT_PRODUCT_NAME &&
      !isClientPublisherDomain(identified?.domain ?? '');

    const monogram = monogramOf(wordmarkText || identified?.name || '');
    // A neutralised lockup is our own product name from someone else's domain:
    // plain text, no treatment, no halo, no ambient — and no logo either.
    const proxied = neutralised || !declaredBrand.mark ? null : ctx.markSrc;
    if (monogram || wordmarkText) {
      brand = {
        wordmark: wordmarkText
          ? {
              text: wordmarkText,
              treatment: neutralised ? 'solid' : paintable(declaredBrand.wordmark?.ink),
            }
          : null,
        monogram,
        markShape: declaredBrand.mark?.shape ?? 'free',
        // The client never fetches `mark.path`. What it may draw is what a
        // proxy handed over, and the box is reserved either way, so a bitmap
        // that lands late shifts nothing. With no proxy URL the monogram is the
        // rendering — a complete lockup, not a placeholder.
        markSrc: proxied,
        markRefusedBecause: proxied ? null : declaredBrand.mark ? 'no_proxy' : 'not_declared',
        halo: neutralised ? 'none' : (declaredBrand.halo ?? 'none'),
        neutralised,
      };
      markSource = proxied ? 'proxy' : 'monogram';
    }
  }

  if (brand && brand.halo !== 'none' && ctx.accent) {
    // Composed by the client from the palette at the client's own opacity.
    // There is no colour, radius or blur field in the vocabulary, and this is
    // why: the halo is sized to the mark the client drew, in colours it measured.
    const edge = theme.palette?.[ctx.scheme]?.accent_secondary ?? ctx.accent;
    vars['--uadp-t-halo-core'] = withAlpha(ctx.accent, '3d');
    vars['--uadp-t-halo-edge'] = withAlpha(edge, '1f');
    vars['--uadp-t-halo-ring'] = withAlpha(ctx.accent, '2e');
  }

  // --- ambient ------------------------------------------------------------
  // Reduced motion is a veto, not an input: the OS signal and the app setting
  // are ORed upstream, and either one pins every role to frame 0. The run cap,
  // the in-view rule and "one panel at a time" are the runner's (ambient.ts);
  // what is decided here is only which gestures are permitted at all.
  const ambientAllowed = ctx.level === 'full' && !ctx.reducedMotion;
  const ambient: ResolvedAmbient = ambientAllowed
    ? {
        mark: declaredAmbient?.mark === 'breathe' && brand ? 'breathe' : 'still',
        // A halo that is not drawn has nothing to pulse.
        halo: declaredAmbient?.halo === 'pulse' && brand && brand.halo !== 'none' ? 'pulse' : 'still',
        // Shimmer slides the ramp along the glyphs: a no-op on solid or accent ink.
        wordmark:
          declaredAmbient?.wordmark === 'shimmer' && brand?.wordmark?.treatment === 'gradient'
            ? 'shimmer'
            : 'still',
        connector: declaredAmbient?.connector === 'flow' ? 'flow' : 'still',
      }
    : STILL_AMBIENT;

  attrs['data-uadp-ambient-mark'] = ambient.mark;
  attrs['data-uadp-ambient-halo'] = ambient.halo;
  attrs['data-uadp-ambient-wordmark'] = ambient.wordmark;
  attrs['data-uadp-ambient-connector'] = ambient.connector;

  return {
    identity: { ink, brand, ambient },
    refusedBecause:
      !declaredAnything
        ? 'not_declared'
        : ctx.level === 'palette_only' && (declaredBrand || declaredAmbient)
          ? 'level'
          : null,
    markSource,
    ambientSuppressed:
      declaredAmbient !== undefined &&
      Object.values(ambient).every((role) => role === 'still'),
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
