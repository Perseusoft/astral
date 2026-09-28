import { z } from 'zod';

// ---------------------------------------------------------------------------
// Service Theme — a service's visual identity, declared in a closed vocabulary
// (UADP_Flexibility.md §17, §20)
//
// The service declares intent: palette per colour scheme, typography, shape,
// motion — and, since v3.3, ink treatments, brand marks and ambient motion.
// The client renders it faithfully where it can and measurably safely where
// it cannot. Nothing here is CSS: no URLs the client follows, no free-form
// strings that reach a stylesheet, no numbers the client applies without
// clamping. Every object is `.strict()` so that an escape hatch cannot be
// smuggled in as an extra key. `$comment` is the one tolerated extra, because
// this repo's manifests annotate themselves with it.
// ---------------------------------------------------------------------------

/** Build a closed object: declared keys plus an optional `$comment`, nothing else. */
function closed<T extends z.ZodRawShape>(shape: T) {
  return z.object({ $comment: z.string().optional(), ...shape }).strict();
}

// ---------------------------------------------------------------------------
// THEME_FLOOR — the numbers the spec fixes and every client enforces
//
// These are normative (UADP_Flexibility.md §17.7, §20.6). A client MAY be
// stricter (shorter, calmer, higher contrast, smaller); it MUST NOT be looser.
// They live here, next to the schema, so that the renderer and the spec
// cannot drift apart — and above the schemas, so the schemas can cite them.
// ---------------------------------------------------------------------------

export const THEME_FLOOR = {
  /** WCAG 2.1 minimum for body-size text against the fill it sits on. */
  text_contrast_min: 4.5,
  /** WCAG 2.1 minimum for large text (>= 24px, or >= 19px bold) and non-text UI. */
  large_text_contrast_min: 3,

  /** Modular scale ratio per `typography.scale`. The base size is the client's. */
  type_scale_ratio: { compact: 1.125, default: 1.2, generous: 1.25 },
  /** Below this body weight the client MAY raise the weight on small or light-scheme text. */
  body_weight_min_preferred: 400,
  /** Most faces a single service may have loaded at once (body, display, mono). */
  font_faces_max: 3,

  /** Maximum milliseconds for one motion step, per `motion.duration`. */
  duration_ms_max: { short: 150, medium: 300, long: 500 },
  /** Maximum per-item delay, per `motion.stagger`. */
  stagger_ms_max: { subtle: 20, cascade: 40 },
  /** Items beyond this index enter together, with no further delay. */
  stagger_items_max: 8,
  /** Largest translation an `entrance`, `hover` or `press` may apply, in px. */
  translate_px_max: 16,
  /** Smallest scale an `entrance` or `press` may start from / end at. */
  scale_min: 0.96,
  /** Largest scale a `hover` may grow to. */
  scale_max: 1.03,
  /** Cubic-bezier control points per named easing. */
  easing_curve: {
    linear: [0, 0, 1, 1],
    standard: [0.4, 0, 0.2, 1],
    decelerate: [0.16, 1, 0.3, 1],
    accelerate: [0.4, 0, 1, 1],
    spring: [0.34, 1.56, 0.64, 1],
  },

  // -- Ink treatments and the ramp (§20.2) ---------------------------------

  /** Most colour stops in `palette.<scheme>.ramp`. Two is a gradient; three is a brand; four is a rainbow. */
  ramp_stops_max: 3,
  /**
   * Samples the client measures per ramp segment, INCLUDING both ends. Luminance
   * along a gamma-space gradient is convex per segment, so its minimum can sit
   * between two stops that both pass; endpoints alone do not prove the ramp.
   */
  ramp_samples_per_segment: 16,
  /** Mix increment (toward the client's foreground pole) applied to every stop when any sample fails. */
  ramp_step: 0.05,

  // -- Brand marks (§20.3) -------------------------------------------------

  /** Most characters in `brand.wordmark.text`. A wordmark is a word, not a sentence. */
  wordmark_chars_max: 24,
  /** Most bytes the proxy accepts from the service for a mark. */
  mark_bytes_max: 65_536,
  /** Largest raster edge (px) the proxy accepts from the service. Larger is refused, not downscaled. */
  mark_source_px_max: 1024,
  /** Largest edge (CSS px) at which a client renders the mark anywhere. */
  mark_render_px_max: 112,
  /**
   * Content types the proxy accepts as INPUT. Its OUTPUT is always a static
   * raster it encoded itself: SVG is rasterised, animated PNG/WebP is flattened
   * to its first frame. Service bytes never reach a client verbatim. No GIF:
   * it has no still-image use a PNG does not cover, and it is animated by habit.
   */
  mark_content_types: ['image/svg+xml', 'image/png', 'image/webp'],
  /** Least time the proxy caches a fetched mark, in seconds. Bounds how often a service sees any fetch at all. */
  mark_cache_s_min: 86_400,
  /** A halo may extend no further than this multiple of the mark's rendered edge. */
  halo_extent_max: 3,

  // -- Ambient motion (§20.4) ----------------------------------------------

  /** Shortest full cycle per ambient behaviour, in ms. Slowest is 0.5 Hz, six times under the WCAG 2.3.1 flash threshold. */
  ambient_period_ms_min: { breathe: 4000, pulse: 3000, shimmer: 3000, flow: 2000 },
  /** Largest translation `breathe` may apply, in px. Half of `translate_px_max`: it is the resting state, not an event. */
  ambient_translate_px_max: 8,
  /** Lowest opacity `pulse` may reach, as a fraction of its rest opacity. A halo that goes out is a blink, not a pulse. */
  ambient_opacity_min: 0.6,
  /**
   * Longest an ambient loop runs after its panel enters view without any
   * user interaction, in ms. Then it completes its cycle and rests at frame 0
   * until the panel re-enters view or is interacted with. A loop with an end
   * is no longer the most hostile case for motion sensitivity.
   */
  ambient_run_ms_max: 60_000,
  /** Most panels animating ambiently at once in one viewport. */
  ambient_panels_max: 1,
} as const;

export type ThemeFloor = typeof THEME_FLOOR;

/**
 * Theme blocks that a client MUST withhold until attribution is on screen,
 * exactly as it already withholds `palette.<scheme>.surface`. A mark, a
 * wordmark, a gradient headline and a breathing logo each make a panel look
 * more like an app and less like a reply, and together they make it look like
 * *this* app. The attribution header is the one thing the service cannot
 * paint; these are the things it must not get without it (§20.5).
 */
export const ATTRIBUTION_GATED_BLOCKS = ['brand', 'ambient', 'ink'] as const;

export type AttributionGatedBlock = (typeof ATTRIBUTION_GATED_BLOCKS)[number];

// ---------------------------------------------------------------------------
// Colour — six-digit hex only
// ---------------------------------------------------------------------------

/**
 * `#RRGGBB`, nothing else. No alpha (the client composes its own tints), no
 * named colours, no `rgb()`/`oklch()`, no `var()`. The contrast step that
 * derives readable ink parses this form and only this form.
 */
export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'expected a six-digit hex colour like #FF7A3D');

export type HexColor = z.infer<typeof HexColorSchema>;

/**
 * The one brand gradient a colour scheme may carry: two or three opaque stops,
 * evenly spaced, interpolated by the client in gamma-encoded sRGB (what a CSS
 * `linear-gradient` does by default). No positions, no angle, no colour space:
 * the client lays the ramp along the reading direction of the text it paints.
 * A service with several gradients declares the one that is its brand.
 */
export const RampSchema = z.array(HexColorSchema).min(2).max(THEME_FLOOR.ramp_stops_max);

export type Ramp = z.infer<typeof RampSchema>;

// ---------------------------------------------------------------------------
// Palette — one scheme per colour mode
// ---------------------------------------------------------------------------

/**
 * The colour roles a service may name for ONE colour scheme.
 *
 * Only `surface` and `accent` are required: the pair that says "this is our
 * page, this is our brand". Every other role has a client-side derivation and
 * is optional so that a service can fill the set honestly rather than invent
 * values to satisfy the schema.
 *
 * Roles split into two families with different authority (see §17.3):
 *   - fills and edges (`surface`, `surface_raised`, `accent`, `accent_secondary`,
 *     `border`): the service's value is authoritative;
 *   - ink (`ink`, `ink_muted`, `accent_ink`): the service's value is a request;
 *     the client measures it against the fill it will sit on and steps it
 *     toward its own foreground until it clears the contrast floor.
 * `ramp` is ink: it is only ever painted as text, and every sample along it is
 * measured (§20.2).
 */
export const PaletteSchemeSchema = closed({
  /** Panel background. Authoritative fill. */
  surface: HexColorSchema,
  /** Cards and rows sitting on `surface`. Derived from `surface` when absent. */
  surface_raised: HexColorSchema.optional(),
  /** Primary text on `surface`. Measured; derived when absent. */
  ink: HexColorSchema.optional(),
  /** Secondary text on `surface`. Measured; derived when absent. */
  ink_muted: HexColorSchema.optional(),
  /** Brand colour for fills, rails, rings, tints. Authoritative as a fill. */
  accent: HexColorSchema,
  /** Text and icons on an `accent` fill (button labels). Measured; derived when absent. */
  accent_ink: HexColorSchema.optional(),
  /** A second brand colour, for the second of two things that must be told apart. */
  accent_secondary: HexColorSchema.optional(),
  /** Hairlines between rows and around cards. Derived from `surface` when absent. */
  border: HexColorSchema.optional(),
  /** The brand gradient, for `gradient` ink treatments in this scheme. Measured along its whole length. */
  ramp: RampSchema.optional(),
});

export type PaletteScheme = z.infer<typeof PaletteSchemeSchema>;

/**
 * Palette declared per colour scheme. A brand tuned for a dark page is
 * unreadable on a light one, so there is no single-scheme form: a service
 * that only ships `dark` gets the client's own base palette on light, with
 * only `accent` carried across (and measured). At least one scheme is required.
 */
export const PaletteSchema = closed({
  light: PaletteSchemeSchema.optional(),
  dark: PaletteSchemeSchema.optional(),
}).refine((p) => p.light !== undefined || p.dark !== undefined, {
  message: 'palette must declare at least one of light, dark',
});

export type Palette = z.infer<typeof PaletteSchema>;

// ---------------------------------------------------------------------------
// Typography
// ---------------------------------------------------------------------------

/**
 * Where a family is *said* to come from. There is deliberately no `url` provider.
 *   - `google`: the family is one of the Google Fonts catalogue. This names a
 *     catalogue, not a fetch instruction.
 *   - `system`: a font expected to be installed on the device.
 *
 * Note for implementers: `provider` is a hint about the family's provenance, not
 * a licence for the client to go and get it. Astral's renderer resolves every
 * declared family against the closed set of faces bundled with the app and falls
 * back to a local stack for anything else — it never emits a remote `@font-face`,
 * a Google Fonts URL, or any other network font reference derived from service
 * data. Two reasons, and both are settled:
 *
 *   1. the request is a beacon. Even when it goes to Google rather than to the
 *      service, it reports that this device, at this moment, rendered content
 *      that only this service publishes — a read receipt the protocol exists to
 *      avoid;
 *   2. which faces resolve, in what order, at what latency, is a per-device
 *      fingerprint a service should not get to sample.
 *
 * A packaged client's CSP blocks it regardless, which makes a remote face not
 * "degraded typography" but a silent no-op that only ever misbehaves in release
 * builds. See `packages/uadp-renderer/src/lib/service-fonts.ts`.
 */
export const FontProviderSchema = z.enum(['google', 'system']);

export type FontProvider = z.infer<typeof FontProviderSchema>;

/** CSS generic family used until the real face arrives, or forever if it never does. */
export const FontGenericSchema = z.enum(['sans-serif', 'serif', 'monospace', 'system-ui']);

export type FontGeneric = z.infer<typeof FontGenericSchema>;

/** A CSS weight on the 100..900 grid. */
export const FontWeightSchema = z.number().int().min(100).max(900).multipleOf(100);

export type FontWeight = z.infer<typeof FontWeightSchema>;

/**
 * Family names are plain words: letters, digits, spaces, dots, apostrophes and
 * hyphens. Anything that could be a path, a URL, a CSS function or a quote
 * breaker (`/`, `:`, `(`, `"`, `;`) is rejected at the schema, so the string
 * can never be the vehicle for a fetch the client did not choose.
 */
export const FontFamilyNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 .'-]*$/, 'family must be a plain name, not a URL or CSS');

/** One typeface role: which family, from where, at which weights. */
export const FontFaceSchema = closed({
  provider: FontProviderSchema,
  family: FontFamilyNameSchema,
  /** Inclusive weight range the client may request, e.g. [300, 700]. */
  weights: z
    .tuple([FontWeightSchema, FontWeightSchema])
    .refine(([min, max]) => min <= max, { message: 'weights must be [min, max] with min <= max' }),
  generic: FontGenericSchema,
});

export type FontFace = z.infer<typeof FontFaceSchema>;

/** Modular type-scale character. Ratios live in THEME_FLOOR; the base size is always the client's. */
export const TypeScaleSchema = z.enum(['compact', 'default', 'generous']);

export type TypeScale = z.infer<typeof TypeScaleSchema>;

function weightInRange(weight: number | undefined, face: FontFace | undefined): boolean {
  if (weight === undefined || face === undefined) return true;
  return weight >= face.weights[0] && weight <= face.weights[1];
}

/**
 * A service's typographic voice: up to three faces (body, display, mono) plus
 * the character of the type. Sizes are never declared in pixels — the client
 * owns the base size (the user's `font_size` preference) and `scale` only
 * chooses the ratio between steps.
 */
export const TypographySchema = closed({
  body: FontFaceSchema.optional(),
  /** Headings and titles. Falls back to `body` when absent. */
  display: FontFaceSchema.optional(),
  /** Code, identifiers and, when `figures` is `tabular`, aligned numerals. */
  mono: FontFaceSchema.optional(),
  scale: TypeScaleSchema.optional(),
  /** Resting weight of body text. Must fall inside `body.weights`. */
  body_weight: FontWeightSchema.optional(),
  /** Weight of headings. Must fall inside `display.weights` (or `body.weights` when no display face). */
  display_weight: FontWeightSchema.optional(),
  display_tracking: z.enum(['tight', 'normal', 'wide']).optional(),
  /** Case of eyebrows, badges and small labels. */
  label_case: z.enum(['normal', 'uppercase']).optional(),
  /** Whether numerals line up in columns. */
  figures: z.enum(['proportional', 'tabular']).optional(),
}).superRefine((t, ctx) => {
  if (!weightInRange(t.body_weight, t.body)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['body_weight'],
      message: 'body_weight must lie within body.weights',
    });
  }
  const displayFace = t.display ?? t.body;
  if (!weightInRange(t.display_weight, displayFace)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['display_weight'],
      message: 'display_weight must lie within display.weights (or body.weights)',
    });
  }
});

export type Typography = z.infer<typeof TypographySchema>;

// ---------------------------------------------------------------------------
// Shape and density
// ---------------------------------------------------------------------------

export const ShapeSchema = closed({
  /** Corner radius scale. Same vocabulary as ComponentConfig.theme.border_radius. */
  radius: z.enum(['none', 'small', 'medium', 'large', 'pill']).optional(),
  /** Border weight on cards and rows. */
  border: z.enum(['none', 'hairline', 'regular', 'heavy']).optional(),
  /** Spacing rhythm. The user's `density` and `adaptive_density` outrank it. */
  spacing: z.enum(['compact', 'regular', 'airy']).optional(),
  /** How raised surfaces separate from the panel: nothing, a shadow, or blur-and-translucency. */
  elevation: z.enum(['flat', 'soft', 'glass']).optional(),
});

export type Shape = z.infer<typeof ShapeSchema>;

// ---------------------------------------------------------------------------
// Motion — a vocabulary, not an escape hatch
// ---------------------------------------------------------------------------

/**
 * Every value names a finite, triggered effect on content INSIDE the panel.
 * There is no loop, no delay, no distance and no millisecond in this object:
 * the client maps names to bounded numbers (THEME_FLOOR) and collapses the
 * whole block when the user prefers reduced motion. Continuous motion is not
 * here and will not be: it has its own block, `ambient`, with its own floor
 * and its own kill switch, so that "motion" keeps meaning "a response".
 */
export const MotionSchema = closed({
  easing: z.enum(['linear', 'standard', 'decelerate', 'accelerate', 'spring']).optional(),
  /** Duration character; maximum milliseconds per step live in THEME_FLOOR. */
  duration: z.enum(['short', 'medium', 'long']).optional(),
  /** How items appear when the panel first fills or a page of results lands. */
  entrance: z.enum(['none', 'fade', 'rise', 'scale', 'slide']).optional(),
  /** Per-item delay when a list enters. Capped in items and milliseconds. */
  stagger: z.enum(['none', 'subtle', 'cascade']).optional(),
  /** Pointer-hover feedback on cards and rows. */
  hover: z.enum(['none', 'tint', 'lift', 'glow']).optional(),
  /** Press / active feedback on interactive elements. */
  press: z.enum(['none', 'dim', 'scale']).optional(),
  /** How a value that changes in place (balance, count, status) transitions. */
  state_change: z.enum(['none', 'crossfade', 'morph']).optional(),
});

export type Motion = z.infer<typeof MotionSchema>;

// ---------------------------------------------------------------------------
// Ink treatments — what colour a heading is painted with (§20.2)
// ---------------------------------------------------------------------------

/**
 * How text at a given role is coloured.
 *   - `solid`:    the scheme's `ink` role, measured as ink always is;
 *   - `accent`:   the scheme's `accent`, measured as text (what `readableAccent` does today);
 *   - `gradient`: the scheme's `ramp`, laid along the reading direction and
 *                 measured at every sample; falls to `accent` in a scheme with no ramp.
 * A treatment is only ever applied where the rendered size qualifies as large
 * text (THEME_FLOOR.large_text_contrast_min applies). Body text has no treatment
 * and no field to ask for one.
 */
export const InkTreatmentSchema = z.enum(['solid', 'accent', 'gradient']);

export type InkTreatment = z.infer<typeof InkTreatmentSchema>;

/**
 * The two text roles a service may treat. Both are headline tier — the top of
 * the type scale — which is what makes the large-text floor the right floor.
 * There is deliberately no `body`, `label`, `link` or `eyebrow`: those carry
 * information at reading size, and a ramp across reading-size glyphs is not a
 * treatment, it is a legibility problem with a brand attached.
 */
export const InkSchema = closed({
  /** The panel's or page's headline: the hero title, a `kind: intro` heading. */
  title: InkTreatmentSchema.optional(),
  /** Section headings inside the panel. */
  section: InkTreatmentSchema.optional(),
});

export type Ink = z.infer<typeof InkSchema>;

// ---------------------------------------------------------------------------
// Brand marks — a wordmark, a mark, and what sits behind them (§20.3)
// ---------------------------------------------------------------------------

/**
 * A wordmark is rendered TEXT in the display face: letters, digits, spaces and
 * a few marks brands actually use. It is not the provider name (that is chrome,
 * and stays chrome) and it is not an image. Twenty-four characters is a word or
 * two; a sentence would be copy, and copy has fields of its own.
 */
export const WordmarkTextSchema = z
  .string()
  .min(1)
  .max(THEME_FLOOR.wordmark_chars_max)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .&'+-]*$/u, 'wordmark must be a plain word, not markup or a URL');

export type WordmarkText = z.infer<typeof WordmarkTextSchema>;

export const WordmarkSchema = closed({
  text: WordmarkTextSchema,
  /** Defaults to `solid`. `gradient` needs a `ramp` in at least one declared scheme. */
  ink: InkTreatmentSchema.optional(),
});

export type Wordmark = z.infer<typeof WordmarkSchema>;

/**
 * Where the mark lives ON THE SERVICE'S OWN ORIGIN: an absolute path, no
 * scheme, no host, no query, no fragment, no `..` segment, and one of three
 * image extensions. The schema cannot make the path same-origin — a path has
 * no origin — but it can refuse every form that names a different one, which
 * is what the regex does; `(?!\/)` is there because `//cdn.example/x.svg`
 * starts with a slash and is nonetheless another origin. The client never
 * fetches this path (§20.3): it is
 * resolved by whichever party fetched the manifest, at that moment, through
 * the mark proxy, and delivered as a static raster the proxy encoded itself.
 */
export const MarkPathSchema = z
  .string()
  .min(6)
  .max(512)
  .regex(/^\/(?!\/)[^\s?#\\]*\.(svg|png|webp)$/i, 'mark path must be an absolute path to an svg, png or webp')
  .refine((p) => !p.split('/').includes('..'), { message: 'mark path must not climb' });

export type MarkPath = z.infer<typeof MarkPathSchema>;

/**
 * How the mark is bounded, so the client can frame it without guessing.
 *   - `square`: the artwork fills its box (it carries its own background);
 *               the client may clip it to its radius scale;
 *   - `round`:  the artwork is a disc; the client clips to a circle;
 *   - `free`:   a transparent glyph placed as-is on the surface; never clipped.
 */
export const MarkShapeSchema = z.enum(['square', 'round', 'free']);

export type MarkShape = z.infer<typeof MarkShapeSchema>;

export const MarkSchema = closed({
  path: MarkPathSchema,
  shape: MarkShapeSchema,
});

export type Mark = z.infer<typeof MarkSchema>;

/**
 * Decoration behind the brand lockup (mark, or wordmark when there is no
 * mark), composed by the client from `accent` and `accent_secondary` at its
 * own opacity, extending no further than THEME_FLOOR.halo_extent_max times the
 * mark. `glow` is a soft radial tint; `rings` are concentric hairlines.
 */
export const HaloSchema = z.enum(['none', 'glow', 'rings', 'glow_rings']);

export type Halo = z.infer<typeof HaloSchema>;

export const BrandSchema = closed({
  wordmark: WordmarkSchema.optional(),
  mark: MarkSchema.optional(),
  halo: HaloSchema.optional(),
});

export type Brand = z.infer<typeof BrandSchema>;

// ---------------------------------------------------------------------------
// Ambient motion — what the panel does while nothing happens (§20.4)
//
// Four roles, one gesture each. The role is a thing the client already draws
// (the mark, its halo, the wordmark, the connector between flow steps); the
// gesture is the one continuous thing that role naturally does. A service says
// "the mark breathes", never how far, how fast, or with which curve — those are
// THEME_FLOOR's and the client's. `still` is the rest state and the default.
// ---------------------------------------------------------------------------

export const AmbientSchema = closed({
  /** The brand mark: at rest, or slowly rising and settling in place. */
  mark: z.enum(['still', 'breathe']).optional(),
  /** The halo behind the lockup: at rest, or slowly brightening and dimming (never out). */
  halo: z.enum(['still', 'pulse']).optional(),
  /** A gradient wordmark: at rest, or with its ramp slowly travelling along it. No-op on solid ink. */
  wordmark: z.enum(['still', 'shimmer']).optional(),
  /** The line joining `uadp:flow_step` items: at rest, or with a highlight travelling toward `next_id`. */
  connector: z.enum(['still', 'flow']).optional(),
});

export type Ambient = z.infer<typeof AmbientSchema>;

// ---------------------------------------------------------------------------
// ServiceTheme — the block at ai_hints.rendering.theme
// ---------------------------------------------------------------------------

function usesGradient(theme: {
  ink?: Ink;
  brand?: Brand;
}): boolean {
  return (
    theme.ink?.title === 'gradient' ||
    theme.ink?.section === 'gradient' ||
    theme.brand?.wordmark?.ink === 'gradient'
  );
}

export const ServiceThemeSchema = closed({
  palette: PaletteSchema.optional(),
  typography: TypographySchema.optional(),
  shape: ShapeSchema.optional(),
  motion: MotionSchema.optional(),
  ink: InkSchema.optional(),
  brand: BrandSchema.optional(),
  ambient: AmbientSchema.optional(),
}).superRefine((t, ctx) => {
  // A gradient treatment with no ramp anywhere is not an omission the client
  // can fill: it has no colours to fill it with. Same class of error as a
  // weight outside its face range — the block fails, the accent survives.
  if (usesGradient(t)) {
    const hasRamp = t.palette?.dark?.ramp !== undefined || t.palette?.light?.ramp !== undefined;
    if (!hasRamp) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['palette'],
        message: 'a gradient ink treatment needs palette.<scheme>.ramp in at least one scheme',
      });
    }
  }
});

export type ServiceTheme = z.infer<typeof ServiceThemeSchema>;

// ---------------------------------------------------------------------------
// Ramp sampling — the one interpolation rule, so that spec, renderer and
// tests measure the same colours (§20.2)
// ---------------------------------------------------------------------------

function parseHex(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toHex(rgb: readonly [number, number, number]): string {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

/**
 * The colours a client must measure for a ramp: every stop, plus
 * `perSegment - 1` evenly spaced points between each adjacent pair,
 * interpolated channel-wise in gamma-encoded sRGB — what a CSS
 * `linear-gradient` paints by default, and therefore what the reader sees.
 *
 * Why not just the stops: relative luminance is a convex function of the
 * gamma-encoded channels, so along a straight segment it can dip BELOW both
 * ends. Astral's own dark ramp does this (stops at 11.5, 7.6 and 9.7 : 1 on
 * its surface; the ramp bottoms at 6.8 : 1 between the last two). A ramp
 * whose stops both clear 3 : 1 can still fall under 2 : 1 in the middle.
 *
 * Degrades, never throws: an unparseable stop yields an empty list, which a
 * client treats as "this ramp cannot be measured" and therefore as failed.
 */
export function rampSamples(
  stops: readonly string[],
  perSegment: number = THEME_FLOOR.ramp_samples_per_segment,
): string[] {
  if (stops.length < 2 || !Number.isInteger(perSegment) || perSegment < 1) return [];
  const rgb = stops.map(parseHex);
  if (rgb.some((c) => c === null)) return [];
  const parsed = rgb as [number, number, number][];
  const out: string[] = [];
  for (let s = 0; s < parsed.length - 1; s++) {
    const a = parsed[s];
    const b = parsed[s + 1];
    for (let i = 0; i < perSegment; i++) {
      const t = i / perSegment;
      out.push(toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]));
    }
  }
  out.push(toHex(parsed[parsed.length - 1]));
  return out;
}

/**
 * Every stop mixed `amount` (0..1) of the way toward `pole` — the remedy a
 * client applies, in THEME_FLOOR.ramp_step increments, when any sample of a
 * ramp fails its floor. Moving all stops together keeps the ramp's hue
 * ordering; at `amount = 1` the ramp is the pole, which is solid ink and
 * clears by construction, so the loop always terminates. Unparseable input
 * yields an empty list.
 */
export function stepRamp(stops: readonly string[], pole: string, amount: number): string[] {
  const target = parseHex(pole);
  const rgb = stops.map(parseHex);
  if (!target || rgb.some((c) => c === null) || !Number.isFinite(amount)) return [];
  const t = Math.max(0, Math.min(1, amount));
  return (rgb as [number, number, number][]).map((c) =>
    toHex([c[0] + (target[0] - c[0]) * t, c[1] + (target[1] - c[1]) * t, c[2] + (target[2] - c[2]) * t]),
  );
}
