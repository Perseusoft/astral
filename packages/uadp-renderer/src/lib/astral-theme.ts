/**
 * Making a service's declared accent legible in both themes.
 *
 * `ext.astral.accent` is the one literal colour a UADP service is entitled to
 * hand us, and the hues Astral publishes (#FFB84D amber, #00C9DB horizon,
 * #34D399, #C084FC, #FF7A3D) are tuned for a dark page. Painted unchanged on the
 * light theme, amber text lands near 1.9:1 — unreadable.
 *
 * So the accent is used two ways:
 *
 *   - as a **fill or edge** (rings, tints, rails), where the raw hue belongs;
 *   - as **ink** (text, icons, numerals), where it is stepped toward the page's
 *     own foreground until it measures at least 4.5:1 against the theme
 *     background.
 *
 * The step is measured, not guessed, and the background comes from the `--bg`
 * token rather than a copy of it, so this keeps working if the palette moves.
 */

import { createSignal } from 'solid-js';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** WCAG contrast floor for body-size text. */
const TEXT_CONTRAST_TARGET = 4.5;

/**
 * Last-resort background when the document has no `--bg` yet (tests, SSR).
 * It mirrors the dark token so a measurement never runs against nothing.
 */
const FALLBACK_BG = '#0a0a14';

function parseHex(input: string): Rgb | null {
  const hex = input.trim().replace(/^#/, '');
  if (hex.length === 3) {
    const [r, g, b] = hex.split('');
    return {
      r: parseInt(r + r, 16),
      g: parseInt(g + g, 16),
      b: parseInt(b + b, 16),
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    const value = Number.parseInt(hex.slice(0, 6), 16);
    if (Number.isNaN(value)) return null;
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
  }
  return null;
}

function toHex({ r, g, b }: Rgb): string {
  const pad = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${pad(r)}${pad(g)}${pad(b)}`;
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(c: Rgb): number {
  return (
    0.2126 * channelLuminance(c.r) +
    0.7152 * channelLuminance(c.g) +
    0.0722 * channelLuminance(c.b)
  );
}

/** WCAG 2.1 contrast ratio between two opaque colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function blend(a: Rgb, b: Rgb, amount: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  };
}

/**
 * Step `accent` toward black or white — whichever moves it away from `bg` —
 * until it clears the text contrast floor. Returns the accent untouched when it
 * already does.
 */
export function readableAccent(accent: string, background: string): string {
  const base = parseHex(accent);
  const bg = parseHex(background) ?? parseHex(FALLBACK_BG);
  if (!base || !bg) return accent;

  // Darken on a light page, lighten on a dark one.
  const target: Rgb = luminance(bg) > 0.4 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };

  // Already legible: hand back the service's own string, untouched.
  if (contrastRatio(base, bg) >= TEXT_CONTRAST_TARGET) return accent;

  let candidate = base;
  for (let step = 0; step < 20; step += 1) {
    candidate = blend(base, target, (step + 1) * 0.05);
    if (contrastRatio(candidate, bg) >= TEXT_CONTRAST_TARGET) break;
  }
  return toHex(candidate);
}

/**
 * Append an 8-digit-hex alpha to a colour, when it is a colour that can take
 * one. A service could publish `accent` as any CSS colour, or the host could
 * pass a `var(--…)`; in that case the colour is returned opaque rather than
 * concatenated into something the browser will throw away.
 */
export function hexAlpha(color: string, alpha: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

// ---------------------------------------------------------------------------
// Live theme background
// ---------------------------------------------------------------------------

const [themeEpoch, setThemeEpoch] = createSignal(0);
let observing = false;

function startObserving(): void {
  if (observing || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  observing = true;
  // The host app switches themes by toggling `data-theme` on <html>
  // (see apps/desktop/src/store/theme.ts). Watching the attribute keeps the
  // measured ink correct without this package importing the app's store.
  const observer = new MutationObserver(() => setThemeEpoch((n) => n + 1));
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/**
 * The current `--bg` token value. Reactive: reading it inside a memo or JSX
 * re-runs that computation when the theme flips.
 */
export function themeBackground(): string {
  themeEpoch();
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return FALLBACK_BG;
  startObserving();
  const value = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  return value || FALLBACK_BG;
}
