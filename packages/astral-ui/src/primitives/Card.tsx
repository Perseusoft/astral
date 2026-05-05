/**
 * Card — Astral design system primitive (Solid.js).
 * Supports elevation variants and border-radius sizes.
 * Colors reference CSS custom properties from index.css.
 */
import { Component, JSX, splitProps } from 'solid-js';

export type CardElevation = 'flat' | 'default' | 'elevated';
export type CardRadius = 'none' | 'small' | 'medium' | 'large';

export interface CardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  elevation?: CardElevation;
  radius?: CardRadius;
  children: JSX.Element;
}

// ---------------------------------------------------------------------------
// Elevation — background and shadow via CSS vars
// ---------------------------------------------------------------------------

interface ElevationStyle {
  background: string;
  border: string;
  boxShadow: string;
}

const ELEVATION_STYLES: Record<CardElevation, ElevationStyle> = {
  flat: {
    background: 'var(--surface-1)',
    border:     '1px solid var(--border-subtle)',
    boxShadow:  'none',
  },
  default: {
    background: 'var(--surface-1)',
    border:     '1px solid var(--border-default)',
    boxShadow:  '0 1px 3px rgba(0,0,0,0.08)',
  },
  elevated: {
    background: 'var(--surface-2)',
    border:     '1px solid var(--border-default)',
    boxShadow:  '0 4px 16px rgba(0,0,0,0.16)',
  },
};

const RADIUS_MAP: Record<CardRadius, string> = {
  none:   '0',
  small:  '6px',
  medium: '10px',
  large:  '16px',
};

/**
 * Card primitive. Elevation and radius are configurable; all colors resolve
 * through CSS custom properties so both dark and light themes are supported
 * automatically.
 */
export const Card: Component<CardProps> = (props) => {
  const [local, rest] = splitProps(props, ['elevation', 'radius', 'children', 'style']);

  const elevation = (): CardElevation => local.elevation ?? 'default';
  const radius    = (): CardRadius    => local.radius    ?? 'medium';

  const computedStyle = (): JSX.CSSProperties => {
    const e = ELEVATION_STYLES[elevation()];
    return {
      padding:         '16px',
      background:      e.background,
      border:          e.border,
      'border-radius': RADIUS_MAP[radius()],
      'box-shadow':    e.boxShadow,
      color:           'var(--text-primary)',
      transition:      'background 150ms ease-out, box-shadow 150ms ease-out',
      ...(typeof local.style === 'object' ? local.style as JSX.CSSProperties : {}),
    };
  };

  return (
    <div style={computedStyle()} {...rest}>
      {local.children}
    </div>
  );
};
