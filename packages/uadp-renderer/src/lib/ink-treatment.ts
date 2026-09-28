/**
 * Applying an ink treatment to one headline, at the size it actually rendered
 * (§20.2).
 *
 * `theme.ink` names a treatment for two roles — `title` and `section` — and the
 * treatment is admissible only because both are headline tier: a gradient is
 * held to `large_text_contrast_min` (3:1), and that floor is only the right
 * floor for text WCAG calls large (>= 24px, or >= 19px bold). The role is the
 * service's; the size is the reader's. A `title` that renders at 15px in a
 * narrow panel, at a compact density, or under a small `font_size` preference
 * is not large text, and painting a 3:1 gradient across it would be a
 * legibility cost with a brand attached — so it gets the measured `accent`
 * instead.
 *
 * That decision cannot be a media query: the size depends on the panel's width,
 * the user's preference and the service's type scale all at once. So it is
 * measured here, from the computed style of the element that will carry it, and
 * written back as `data-uadp-treated`. The stylesheet only paints what this
 * decided.
 *
 * Nothing here trusts the service: the treatment is read from the region root's
 * `data-uadp-ink-*`, which the resolver wrote after gating on attribution and
 * measuring the ramp against every fill it can land on.
 */

import { THEME_FLOOR } from '@astral/uadp-core';

export type InkRole = 'title' | 'section';

/**
 * Where the declared treatment comes from.
 *
 * A heading inherits its role's treatment from the region root, which is the
 * common case. The wordmark does not: `brand.wordmark.ink` is its own field and
 * may differ from `ink.title`, so it passes its treatment directly. The size
 * rule below applies identically to both — that is the whole point of having
 * one place that applies it.
 */
export type InkSource = InkRole | { declared: 'solid' | 'accent' | 'gradient' };

/** WCAG's large-text threshold, in CSS px, at normal weight. */
const LARGE_PX = 24;
/** And at bold weight, where the same floor holds at a smaller size. */
const LARGE_BOLD_PX = 19;
const BOLD = 700;

/** True when text at this size and weight is "large" for contrast purposes. */
export function isLargeText(fontPx: number, weight: number): boolean {
  if (!Number.isFinite(fontPx)) return false;
  if (fontPx >= LARGE_PX) return true;
  return fontPx >= LARGE_BOLD_PX && weight >= BOLD;
}

/**
 * The treatment to paint, given what the service asked for and how big the text
 * came out. Pure, so the size rule is testable without a layout engine.
 */
export function treatmentFor(
  declared: string | null,
  fontPx: number,
  weight: number,
): 'solid' | 'accent' | 'gradient' {
  if (declared === 'gradient') return isLargeText(fontPx, weight) ? 'gradient' : 'accent';
  if (declared === 'accent') return 'accent';
  return 'solid';
}

function measure(el: HTMLElement): { fontPx: number; weight: number } {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return { fontPx: 0, weight: 400 };
  }
  const style = window.getComputedStyle(el);
  return {
    fontPx: Number.parseFloat(style.fontSize) || 0,
    weight: Number.parseInt(style.fontWeight, 10) || 400,
  };
}

/**
 * Attach a treatment to one element, and keep it honest as the panel resizes.
 *
 * Returns a disposer. Safe to call with no DOM (tests, SSR): it does nothing
 * and the element simply keeps the region's ink, which is the correct
 * degradation — `solid` is a valid rendering of every treatment.
 */
export function attachInkTreatment(el: HTMLElement, source: InkSource): () => void {
  if (typeof window === 'undefined') return () => {};

  const declaredTreatment = (): string | null => {
    if (typeof source !== 'string') return source.declared;
    const region = el.closest('.uadp-theme-region');
    return region?.getAttribute(`data-uadp-ink-${source}`) ?? null;
  };

  const apply = (): void => {
    const declared = declaredTreatment();
    if (declared === null || declared === 'solid') {
      el.removeAttribute('data-uadp-treated');
      return;
    }
    // Measured with the attribute off, so a previous `gradient` (which paints
    // the text transparent) cannot influence what comes back.
    el.removeAttribute('data-uadp-treated');
    const { fontPx, weight } = measure(el);
    const treatment = treatmentFor(declared, fontPx, weight);
    if (treatment === 'solid') return;
    el.setAttribute('data-uadp-treated', treatment);
  };

  // One frame late: on mount the region's custom properties and the injected
  // stylesheet may not have been applied yet, and measuring then reads the
  // browser's default 16px rather than the type scale the service asked for.
  const raf =
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(apply) : (apply(), 0);

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => apply());
    observer.observe(el);
  }

  return () => {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    observer?.disconnect();
  };
}

/**
 * The floor this module is holding the line at, re-exported so a caller can
 * state it in a tooltip without importing the schema package.
 */
export const LARGE_TEXT_FLOOR = THEME_FLOOR.large_text_contrast_min;
