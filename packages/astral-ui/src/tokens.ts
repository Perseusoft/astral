// ---------------------------------------------------------------------------
// Astral Design Tokens
//
// Single source of truth: apps/desktop/src/index.css (CSS custom properties).
// This file is a typed re-export layer — it maps semantic names to CSS vars
// so that Solid/React components can reference tokens without duplicating
// hard-coded values. Every `var(--...)` here resolves to the value declared
// in :root (dark, default) or [data-theme="light"] at runtime.
//
// One thing to know before reaching for these: inside a themed service region
// (`ServiceThemedRegion` in @astral/uadp-renderer) a subset of these names is
// deliberately re-bound to the service's own palette — `--bg`, `--surface-1/2`,
// `--text-primary/secondary/muted`, `--accent*`, `--border-*`, and the `--font-*`
// sizes. Custom properties inherit, so a component that reads them through this
// layer picks up the service's identity for free and keeps working when there is
// no service. That is the intended behaviour, not a leak: the rebinding happens
// on one element's style attribute and stops at that subtree's edge, which is
// what lets two services render side by side without bleeding into each other.
//
// The corollary: if a component must stay Astral's whatever it is nested in —
// the attribution header, a security prompt, a confirmation dialog — it must
// NOT read these tokens from inside a themed region. Render it outside one.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

/** Returns a CSS variable reference string, e.g. cssVar('accent') → 'var(--accent)'. */
export function cssVar(name: string): string {
  return `var(--${name})`;
}

// ---------------------------------------------------------------------------
// Tokens object — semantic names → CSS var references
// ---------------------------------------------------------------------------

export const tokens = {
  colors: {
    // Backgrounds
    bg:             'var(--bg)',
    surface1:       'var(--surface-1)',
    surface2:       'var(--surface-2)',

    // Text
    textPrimary:    'var(--text-primary)',
    textSecondary:  'var(--text-secondary)',
    textMuted:      'var(--text-muted)',
    textGhost:      'var(--text-ghost)',

    // Brand accent
    accent:         'var(--accent)',
    accentBg:       'var(--accent-bg)',
    accentText:     'var(--accent-text)',
    amber:          'var(--amber)',
    tangerine:      'var(--tangerine)',
    horizon:        'var(--horizon)',

    // Borders
    borderSubtle:   'var(--border-subtle)',
    borderDefault:  'var(--border-default)',

    // Status
    green:          'var(--green)',
    red:            'var(--red)',

    // Shadows
    shadowPanel:    'var(--shadow-panel)',
    shadowCart:     'var(--shadow-cart)',

    // Input states
    inputBgFocused:     'var(--input-bg-focused)',
    inputBgHover:       'var(--input-bg-hover)',
    inputBgRest:        'var(--input-bg-rest)',
    inputBorderFocused: 'var(--input-border-focused)',
    inputBorderDefault: 'var(--input-border-default)',
    inputBorderRest:    'var(--input-border-rest)',
  },

  typography: {
    fontDisplay:         'var(--font-display)',
    fontH1:              'var(--font-h1)',
    fontH2:              'var(--font-h2)',
    fontBody:            'var(--font-body)',
    fontSmall:           'var(--font-small)',
    fontCaption:         'var(--font-caption)',
    lineHeightTight:     'var(--line-height-tight)',
    lineHeightBase:      'var(--line-height-base)',
    lineHeightRelaxed:   'var(--line-height-relaxed)',
    letterSpacingTight:  'var(--letter-spacing-tight)',
    letterSpacingWide:   'var(--letter-spacing-wide)',
    weightRegular:       'var(--font-weight-regular)',
    weightMedium:        'var(--font-weight-medium)',
    weightSemibold:      'var(--font-weight-semibold)',
    weightBold:          'var(--font-weight-bold)',
  },
} as const;

// ---------------------------------------------------------------------------
// Spacing scale (4px grid, in rem) — no CSS var equivalent yet; kept as TS
// constants because they are used for layout math, not theming.
// ---------------------------------------------------------------------------

export const spacing = {
  '0':    '0',
  '0.5':  '0.125rem',
  '1':    '0.25rem',
  '1.5':  '0.375rem',
  '2':    '0.5rem',
  '2.5':  '0.625rem',
  '3':    '0.75rem',
  '4':    '1rem',
  '5':    '1.25rem',
  '6':    '1.5rem',
  '8':    '2rem',
  '10':   '2.5rem',
  '12':   '3rem',
  '16':   '4rem',
  '20':   '5rem',
  '24':   '6rem',
} as const;

export type SpacingKey = keyof typeof spacing;

// ---------------------------------------------------------------------------
// Border radii
// ---------------------------------------------------------------------------

export const borderRadii = {
  none:    '0',
  sm:      '0.125rem',
  default: '0.25rem',
  md:      '0.375rem',
  lg:      '0.5rem',
  xl:      '0.75rem',
  '2xl':   '1rem',
  '3xl':   '1.5rem',
  full:    '9999px',
} as const;

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export const transitions = {
  fast:    '150ms cubic-bezier(0.4, 0, 0.2, 1)',
  default: '200ms cubic-bezier(0.4, 0, 0.2, 1)',
  slow:    '300ms cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

// ---------------------------------------------------------------------------
// Legacy named exports — kept for backwards-compatibility.
// Prefer `tokens.colors.*` and `tokens.typography.*` in new code.
// ---------------------------------------------------------------------------

/**
 * @deprecated Use `tokens.colors` instead. Values now resolve via CSS vars
 * so they automatically respond to theme switches.
 */
export const colors = {
  brand: {
    amber:      tokens.colors.amber,
    tangerine:  tokens.colors.tangerine,
    horizon:    tokens.colors.horizon,
  },
  /** Semantic aliases that work in both themes via CSS vars. */
  semantic: {
    bg:             tokens.colors.bg,
    surface1:       tokens.colors.surface1,
    surface2:       tokens.colors.surface2,
    textPrimary:    tokens.colors.textPrimary,
    textSecondary:  tokens.colors.textSecondary,
    textMuted:      tokens.colors.textMuted,
    accent:         tokens.colors.accent,
    accentBg:       tokens.colors.accentBg,
    accentText:     tokens.colors.accentText,
    borderSubtle:   tokens.colors.borderSubtle,
    borderDefault:  tokens.colors.borderDefault,
    green:          tokens.colors.green,
    red:            tokens.colors.red,
  },
} as const;

/**
 * @deprecated Use `tokens.typography` instead.
 */
export const fontSizes = {
  xs:   tokens.typography.fontCaption,
  sm:   tokens.typography.fontSmall,
  base: tokens.typography.fontBody,
  lg:   tokens.typography.fontH2,
  xl:   tokens.typography.fontH1,
  '2xl': tokens.typography.fontDisplay,
} as const;

/**
 * @deprecated Use `tokens.typography` instead.
 */
export const lineHeights = {
  tight:   tokens.typography.lineHeightTight,
  base:    tokens.typography.lineHeightBase,
  relaxed: tokens.typography.lineHeightRelaxed,
} as const;

/** @deprecated Shadows are declared as CSS vars — use tokens.colors.shadowPanel etc. */
export const shadows = {
  none:    'none',
  sm:      '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  default: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md:      '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg:      '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
} as const;
