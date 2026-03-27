// ---------------------------------------------------------------------------
// Astral Design Tokens
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Colors — light and dark palettes
// ---------------------------------------------------------------------------

export const colors = {
  /** Brand palette */
  brand: {
    amber: '#FFB84D',
    tangerine: '#FF7A3D',
    horizon: '#00C9DB',
  },
  light: {
    background: '#f5f5f7',
    surface: '#ffffff',
    surfaceElevated: '#ffffff',
    text: '#111827',
    textSecondary: '#6b7280',
    textMuted: '#9ca3af',
    accent: '#D96A2F',
    accentHover: '#C05820',
    accentLight: '#FFF3EB',
    border: '#e5e7eb',
    borderFocus: '#D96A2F',
    success: '#0D8A5E',
    warning: '#D9952E',
    error: '#D43030',
    errorLight: '#fef2f2',
  },
  dark: {
    background: '#0a0a14',
    surface: 'rgba(255,255,255,0.04)',
    surfaceElevated: 'rgba(255,255,255,0.07)',
    text: 'rgba(255,255,255,0.85)',
    textSecondary: 'rgba(255,255,255,0.50)',
    textMuted: 'rgba(255,255,255,0.25)',
    accent: '#FF7A3D',
    accentHover: '#FFB84D',
    accentLight: 'rgba(255,122,61,0.12)',
    border: 'rgba(255,255,255,0.10)',
    borderFocus: '#FF7A3D',
    success: '#1D9E75',
    warning: '#FFB84D',
    error: '#E24B4A',
    errorLight: 'rgba(226,75,74,0.12)',
  },
} as const;

// ---------------------------------------------------------------------------
// Spacing scale (in rem, based on 4px grid)
// ---------------------------------------------------------------------------

export const spacing = {
  '0': '0',
  '0.5': '0.125rem',
  '1': '0.25rem',
  '1.5': '0.375rem',
  '2': '0.5rem',
  '2.5': '0.625rem',
  '3': '0.75rem',
  '4': '1rem',
  '5': '1.25rem',
  '6': '1.5rem',
  '8': '2rem',
  '10': '2.5rem',
  '12': '3rem',
  '16': '4rem',
  '20': '5rem',
  '24': '6rem',
} as const;

// ---------------------------------------------------------------------------
// Font sizes
// ---------------------------------------------------------------------------

export const fontSizes = {
  xs: '0.75rem',
  sm: '0.875rem',
  base: '1rem',
  lg: '1.125rem',
  xl: '1.25rem',
  '2xl': '1.5rem',
  '3xl': '1.875rem',
  '4xl': '2.25rem',
} as const;

// ---------------------------------------------------------------------------
// Line heights (paired with font sizes)
// ---------------------------------------------------------------------------

export const lineHeights = {
  xs: '1rem',
  sm: '1.25rem',
  base: '1.5rem',
  lg: '1.75rem',
  xl: '1.75rem',
  '2xl': '2rem',
  '3xl': '2.25rem',
  '4xl': '2.5rem',
} as const;

// ---------------------------------------------------------------------------
// Border radii
// ---------------------------------------------------------------------------

export const borderRadii = {
  none: '0',
  sm: '0.125rem',
  default: '0.25rem',
  md: '0.375rem',
  lg: '0.5rem',
  xl: '0.75rem',
  '2xl': '1rem',
  '3xl': '1.5rem',
  full: '9999px',
} as const;

// ---------------------------------------------------------------------------
// Shadows
// ---------------------------------------------------------------------------

export const shadows = {
  none: 'none',
  sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  default: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
} as const;

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export const transitions = {
  fast: '150ms cubic-bezier(0.4, 0, 0.2, 1)',
  default: '200ms cubic-bezier(0.4, 0, 0.2, 1)',
  slow: '300ms cubic-bezier(0.4, 0, 0.2, 1)',
} as const;
