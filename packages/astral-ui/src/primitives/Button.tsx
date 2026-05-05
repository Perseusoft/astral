/**
 * Button — Astral design system primitive (Solid.js).
 * Supports variants: primary | secondary | ghost | danger.
 * Supports sizes:    sm | md | lg.
 *
 * All colors reference CSS custom properties declared in index.css so the
 * component automatically responds to theme switches (dark / light) without
 * any additional JavaScript.
 *
 * Usage:
 *   <Button variant="primary" size="md" onClick={handleClick}>Save</Button>
 *   <Button variant="secondary" disabled>Cancel</Button>
 *
 * TODO: Adopt Button in WelcomeDialog and Settings — gradual replacement
 * of existing hardcoded inline styles and ad-hoc button elements.
 */
import { Component, JSX, splitProps } from 'solid-js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: JSX.Element;
}

// ---------------------------------------------------------------------------
// Size tokens
// ---------------------------------------------------------------------------

interface SizeTokens {
  padding: string;
  fontSize: string;
  minHeight: string;
  borderRadius: string;
}

const SIZE_TOKENS: Record<ButtonSize, SizeTokens> = {
  sm: {
    padding:      '8px 12px',
    fontSize:     '12px',
    minHeight:    '32px',
    borderRadius: '6px',
  },
  md: {
    padding:      '10px 18px',
    fontSize:     '14px',
    minHeight:    '40px',
    borderRadius: '8px',
  },
  lg: {
    padding:      '14px 24px',
    fontSize:     '16px',
    minHeight:    '48px',
    borderRadius: '8px',
  },
};

// ---------------------------------------------------------------------------
// Variant base styles (static — do not depend on runtime state)
// ---------------------------------------------------------------------------

interface VariantStyle {
  background: string;
  color: string;
  border: string;
  boxShadow: string;
}

const VARIANT_STYLES: Record<ButtonVariant, VariantStyle> = {
  primary: {
    background: 'linear-gradient(135deg, var(--accent), var(--amber))',
    color:      '#0a0a14',
    border:     'none',
    boxShadow:  '0 1px 0 rgba(255,255,255,.18) inset, 0 4px 14px rgba(255,122,61,.28)',
  },
  secondary: {
    background: 'var(--surface-2)',
    color:      'var(--text-primary)',
    border:     '1px solid var(--border-default)',
    boxShadow:  'none',
  },
  ghost: {
    background: 'transparent',
    color:      'var(--text-secondary)',
    border:     'none',
    boxShadow:  'none',
  },
  danger: {
    background: '#dc2626',
    color:      '#ffffff',
    border:     'none',
    boxShadow:  'none',
  },
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const Button: Component<ButtonProps> = (props) => {
  const [local, rest] = splitProps(props, ['variant', 'size', 'children', 'style']);

  const variant = (): ButtonVariant => local.variant ?? 'primary';
  const size    = (): ButtonSize    => local.size    ?? 'md';

  const computedStyle = (): JSX.CSSProperties => {
    const v = VARIANT_STYLES[variant()];
    const s = SIZE_TOKENS[size()];

    return {
      // Layout
      display:         'inline-flex',
      'align-items':   'center',
      'justify-content': 'center',
      'min-height':    s.minHeight,
      padding:         s.padding,
      // Typography
      'font-family':   'inherit',
      'font-size':     s.fontSize,
      'font-weight':   '500',
      'line-height':   '1',
      'white-space':   'nowrap',
      // Visual
      background:      v.background,
      color:           v.color,
      border:          v.border,
      'border-radius': s.borderRadius,
      'box-shadow':    v.boxShadow,
      // Interaction
      cursor:     'pointer',
      transition: 'all 150ms ease-out',
      // Merge caller-supplied style last so it can override
      ...(typeof local.style === 'object' ? local.style as JSX.CSSProperties : {}),
    };
  };

  return (
    <button
      style={computedStyle()}
      onMouseEnter={(e) => {
        if ((e.currentTarget as HTMLButtonElement).disabled) return;
        (e.currentTarget as HTMLElement).style.filter = 'brightness(1.08)';
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.filter = '';
        (e.currentTarget as HTMLElement).style.transform = '';
      }}
      onMouseDown={(e) => {
        if ((e.currentTarget as HTMLButtonElement).disabled) return;
        (e.currentTarget as HTMLElement).style.transform = 'translateY(1px)';
      }}
      onMouseUp={(e) => {
        (e.currentTarget as HTMLElement).style.transform = '';
      }}
      {...rest}
    >
      {local.children}
    </button>
  );
};

// ---------------------------------------------------------------------------
// Disabled state: applied via CSS attribute selector in index.css, or via
// the inline style below injected as a <style> tag once per page.
// We use a small injected rule so individual Button instances don't need
// JS to toggle opacity — the browser handles it natively.
// ---------------------------------------------------------------------------

// Inline <style> injection for disabled state (runs once, idempotent).
if (typeof document !== 'undefined') {
  const STYLE_ID = '__astral-btn-disabled';
  if (!document.getElementById(STYLE_ID)) {
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = `
      button[disabled] { opacity: 0.5 !important; cursor: not-allowed !important; }
    `;
    document.head.appendChild(el);
  }
}
