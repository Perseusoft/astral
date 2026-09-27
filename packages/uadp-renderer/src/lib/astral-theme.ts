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

/**
 * Which colour scheme the host document is in.
 *
 * The app switches themes by toggling `data-theme="light"` on `<html>`
 * (`apps/desktop/src/store/theme.ts`); the absence of the attribute means dark.
 * Reactive through the same epoch signal as `themeBackground()`, so a memo that
 * reads it re-runs when the theme flips — which matters because a service
 * publishes one palette per scheme and the wrong one is unreadable.
 */
export function currentColorScheme(): 'light' | 'dark' {
  themeEpoch();
  if (typeof document === 'undefined') return 'dark';
  startObserving();
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

// ---------------------------------------------------------------------------
// Colour maths, shared with the service-theme resolver
//
// Exported from here rather than reimplemented next door: there must be exactly
// one answer to "is this readable", or the floor the renderer enforces and the
// floor it claims to enforce will drift apart.
// ---------------------------------------------------------------------------

/** Relative luminance (WCAG 2.1) of a hex colour. 0 for anything unparseable. */
export function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  return rgb ? luminance(rgb) : 0;
}

/**
 * WCAG contrast between two hex colours.
 *
 * Returns 1 — the worst ratio there is — when either side cannot be measured,
 * so an unparseable colour degrades to "replace it" rather than to "assume it
 * is fine". Failing open here would be a hole: `rgb(0 0 0 / 0)` is a colour the
 * browser paints and this function cannot read.
 */
export function contrastRatioHex(a: string, b: string): number {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return 1;
  return contrastRatio(ra, rb);
}

/** Linear interpolation between two hex colours: `amount` 0 → `a`, 1 → `b`. */
export function mixHex(a: string, b: string, amount: number): string {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return a;
  return toHex(blend(ra, rb, Math.min(1, Math.max(0, amount))));
}

export interface ContrastResult {
  /** The colour that is safe to paint. */
  color: string;
  /** True when `color` is not the colour that was requested. */
  changed: boolean;
  /** Contrast of the requested colour against the background, before any step. */
  requestedRatio: number;
}

/**
 * Force `foreground` to clear `target` contrast against `background`.
 *
 * The step runs toward whichever pole — black or white — is further from the
 * background in luminance, so the requested hue survives as far as it can and
 * only collapses to a pole when nothing short of it is legible. Because
 * `max(ratio vs #000, ratio vs #fff) >= 4.58` for every possible background,
 * this always terminates on a colour that clears the body-text floor: it never
 * gives up and hands back something unreadable.
 */
export function ensureContrast(
  foreground: string,
  background: string,
  target: number,
): ContrastResult {
  const fg = parseHex(foreground);
  if (!parseHex(background)) {
    // Nothing to measure against. Leave the request alone rather than repaint
    // blind — the caller only reaches this with a background it invented.
    return { color: foreground, changed: false, requestedRatio: 1 };
  }

  const pole =
    contrastRatioHex('#000000', background) >= contrastRatioHex('#ffffff', background)
      ? '#000000'
      : '#ffffff';

  // An unmeasurable request cannot be vouched for, so it is replaced.
  if (!fg) return { color: pole, changed: true, requestedRatio: 1 };

  const requestedRatio = contrastRatioHex(foreground, background);
  if (requestedRatio >= target) {
    return { color: foreground, changed: false, requestedRatio };
  }

  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixHex(foreground, pole, step * 0.05);
    if (contrastRatioHex(candidate, background) >= target) {
      return { color: candidate, changed: true, requestedRatio };
    }
  }
  return { color: pole, changed: true, requestedRatio };
}

/**
 * The most faded version of `ink` that still clears `target` against
 * `background` — how a secondary ink is derived when the service declared none.
 * Fading toward the background is what makes text read as secondary; stopping
 * at the floor is what keeps it text.
 */
export function fadeToward(ink: string, background: string, target: number): string {
  let best = ink;
  for (let step = 1; step <= 16; step += 1) {
    const candidate = mixHex(ink, background, step * 0.05);
    if (contrastRatioHex(candidate, background) < target) break;
    best = candidate;
  }
  return best;
}
