import { z } from 'zod';

// ---------------------------------------------------------------------------
// Service Theme — a service's visual identity, declared in a closed vocabulary
// (UADP_Flexibility.md §17)
//
// The service declares intent: palette per colour scheme, typography, shape,
// motion. The client renders it faithfully where it can and measurably safely
// where it cannot. Nothing here is CSS: no URLs, no free-form strings that
// reach a stylesheet, no numbers the client applies without clamping. Every
// object is `.strict()` so that an escape hatch cannot be smuggled in as an
// extra key. `$comment` is the one tolerated extra, because this repo's
// manifests annotate themselves with it.
// ---------------------------------------------------------------------------

/** Build a closed object: declared keys plus an optional `$comment`, nothing else. */
function closed<T extends z.ZodRawShape>(shape: T) {
  return z.object({ $comment: z.string().optional(), ...shape }).strict();
}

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
 * whole block when the user prefers reduced motion.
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
// ServiceTheme — the block at ai_hints.rendering.theme
// ---------------------------------------------------------------------------

export const ServiceThemeSchema = closed({
  palette: PaletteSchema.optional(),
  typography: TypographySchema.optional(),
  shape: ShapeSchema.optional(),
  motion: MotionSchema.optional(),
});

export type ServiceTheme = z.infer<typeof ServiceThemeSchema>;

// ---------------------------------------------------------------------------
// THEME_FLOOR — the numbers the spec fixes and every client enforces
//
// These are normative (UADP_Flexibility.md §17.7). A client MAY be stricter
// (shorter, calmer, higher contrast); it MUST NOT be looser. They live here,
// next to the schema, so that the renderer and the spec cannot drift apart.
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
} as const;

export type ThemeFloor = typeof THEME_FLOOR;
