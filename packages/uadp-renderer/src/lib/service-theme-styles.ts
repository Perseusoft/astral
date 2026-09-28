/**
 * The stylesheet a themed region needs and inline styles cannot express.
 *
 * Injected once per document, idempotently — the same pattern
 * `astral-styles.ts` already uses. Everything here is keyed off
 * `.uadp-theme-region` and the `data-uadp-*` attributes the resolver emits, so
 * it cannot reach outside a themed region even though the sheet itself is
 * global. No colour, size or duration is written here: every value is a
 * `--uadp-t-*` custom property set on the region root, which is what keeps two
 * services in one chat from stepping on each other.
 *
 * Three things in here are load-bearing rather than decorative:
 *
 *   - the `prefers-reduced-motion` block, which zeroes every motion variable
 *     with `!important`. It is the reason a service cannot animate a user who
 *     asked for stillness even if the JS flag that feeds the resolver is wrong;
 *   - the code-block rules, which are the fix for the long-standing horizontal
 *     page scroll: a `<pre>` with no `min-width: 0` reports its widest line as
 *     its minimum size, and a flex or grid parent obligingly grows to fit,
 *     dragging the whole page sideways;
 *   - the coarse-pointer block, which floors interactive targets at 44px. A
 *     service's `compact` spacing is a taste it may express; a 22px tap target
 *     on a phone is not.
 */

import { CHROME_GUTTER_VAR, ensureAstralChromeStyles } from './chrome-tokens';

const STYLE_ID = '__astral-service-theme';

const CSS = `
/* The region root. "isolation" keeps a service's shadows and blurs from
   compositing against Astral's chrome; "min-width: 0" is what allows every
   descendant to shrink below its content width instead of pushing the page. */
.uadp-theme-region {
  min-width: 0;
  max-width: 100%;
  color: var(--uadp-t-ink);
  font-family: var(--uadp-t-font-body);
  font-weight: var(--uadp-t-weight-body);
  font-variant-numeric: var(--uadp-t-figures);
  isolation: isolate;
  overflow-wrap: break-word;
}
.uadp-theme-region[data-uadp-themed='service'] {
  background: var(--uadp-t-surface);
  border-radius: var(--uadp-t-radius);
  box-shadow: var(--uadp-t-shadow);
}

/* Type. Headings take the display face and its tracking; small labels take the
   raised weight, because a 300-weight caption is not a design, it is a squint. */
.uadp-theme-region h1,
.uadp-theme-region h2,
.uadp-theme-region h3,
.uadp-theme-region h4 {
  font-family: var(--uadp-t-font-display);
  font-weight: var(--uadp-t-weight-display);
  letter-spacing: var(--uadp-t-tracking-display);
}
.uadp-theme-region .uadp-t-label {
  text-transform: var(--uadp-t-label-case);
  font-weight: var(--uadp-t-weight-body-small);
  letter-spacing: var(--uadp-t-tracking-display);
}
.uadp-theme-region small,
.uadp-theme-region .uadp-t-small { font-weight: var(--uadp-t-weight-body-small); }
.uadp-theme-region .uadp-t-num { font-variant-numeric: tabular-nums; }

/* Prose that stays readable: a measure, not a ruler's worth of characters. */
.uadp-theme-region p,
.uadp-theme-region .uadp-t-prose { max-width: 72ch; }

/* Code. \`min-width: 0\` on the box and \`overflow-x: auto\` on the scroller mean a
   200-column line scrolls inside its own block instead of widening the window. */
.uadp-theme-region code,
.uadp-theme-region kbd,
.uadp-theme-region samp {
  font-family: var(--uadp-t-font-mono);
  overflow-wrap: anywhere;
}
.uadp-theme-region pre {
  font-family: var(--uadp-t-font-mono);
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}
.uadp-theme-region pre code { overflow-wrap: normal; }

/* Media never decides the layout's width. */
.uadp-theme-region img,
.uadp-theme-region video,
.uadp-theme-region canvas,
.uadp-theme-region svg:not(.uadp-t-icon) { max-width: 100%; height: auto; }

/* Tables are the other classic source of sideways scroll: let the wrapper
   scroll, never the page. */
.uadp-theme-region .uadp-t-scroll-x {
  max-width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

/* Raised surfaces inside the region. */
.uadp-theme-region .uadp-t-raised {
  background: var(--uadp-t-surface-raised);
  border: var(--uadp-t-border-width) solid var(--uadp-t-border);
  border-radius: var(--uadp-t-radius);
  padding: var(--uadp-t-pad);
  min-width: 0;
}
.uadp-theme-region[data-uadp-elevation='soft'] .uadp-t-raised { box-shadow: var(--uadp-t-shadow); }
.uadp-theme-region[data-uadp-elevation='glass'] .uadp-t-raised {
  box-shadow: var(--uadp-t-shadow);
  backdrop-filter: var(--uadp-t-backdrop);
}

/* --- Narrow layout -------------------------------------------------------
   A container query done in JS (see createContainerWidth): Astral's panels
   float and resize, so a 1600px window can still hold a 280px panel and the
   viewport is the wrong thing to ask. */
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-row {
  flex-direction: column;
  align-items: stretch;
}
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-cols { grid-template-columns: 1fr; }
.uadp-theme-region[data-uadp-width='narrow'] p,
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-prose { max-width: 100%; }

/* --- Motion --------------------------------------------------------------
   Every effect is finite and triggered. There is no loop here because the
   vocabulary has none: a service cannot ask Astral to pulse at the user. */
@keyframes uadp-t-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes uadp-t-rise {
  from { opacity: 0; transform: translateY(var(--uadp-t-translate)); }
  to { opacity: 1; transform: none; }
}
@keyframes uadp-t-slide {
  from { opacity: 0; transform: translateX(var(--uadp-t-translate)); }
  to { opacity: 1; transform: none; }
}
@keyframes uadp-t-scale {
  from { opacity: 0; transform: scale(var(--uadp-t-entrance-scale)); }
  to { opacity: 1; transform: none; }
}

.uadp-theme-region[data-uadp-entrance='fade'] .uadp-t-enter {
  animation: uadp-t-fade var(--uadp-t-duration) var(--uadp-t-easing) both;
}
.uadp-theme-region[data-uadp-entrance='rise'] .uadp-t-enter {
  animation: uadp-t-rise var(--uadp-t-duration) var(--uadp-t-easing) both;
}
.uadp-theme-region[data-uadp-entrance='slide'] .uadp-t-enter {
  animation: uadp-t-slide var(--uadp-t-duration) var(--uadp-t-easing) both;
}
.uadp-theme-region[data-uadp-entrance='scale'] .uadp-t-enter {
  animation: uadp-t-scale var(--uadp-t-duration) var(--uadp-t-easing) both;
}

/* Stagger: capped in per-item delay AND in item count, so a long list does not
   turn into a wait. Items past the cap share the last delay. */
.uadp-theme-region .uadp-t-enter { animation-delay: calc(var(--uadp-t-stagger) * var(--uadp-t-index, 0)); }

/* Hover and press are interaction feedback, so they run on the fast duration. */
.uadp-theme-region[data-uadp-hover='tint'] .uadp-t-interactive:hover {
  background: var(--uadp-t-accent-soft);
}
.uadp-theme-region[data-uadp-hover='lift'] .uadp-t-interactive:hover {
  transform: translateY(calc(var(--uadp-t-translate) * -0.25));
}
.uadp-theme-region[data-uadp-hover='glow'] .uadp-t-interactive:hover {
  box-shadow: 0 0 0 2px var(--uadp-t-accent-soft);
}
.uadp-theme-region[data-uadp-press='dim'] .uadp-t-interactive:active { opacity: 0.7; }
.uadp-theme-region[data-uadp-press='scale'] .uadp-t-interactive:active {
  transform: scale(var(--uadp-t-press-scale));
}
.uadp-theme-region .uadp-t-interactive {
  transition:
    background var(--uadp-t-duration-fast) var(--uadp-t-easing),
    border-color var(--uadp-t-duration-fast) var(--uadp-t-easing),
    color var(--uadp-t-duration-fast) var(--uadp-t-easing),
    box-shadow var(--uadp-t-duration-fast) var(--uadp-t-easing),
    transform var(--uadp-t-duration-fast) var(--uadp-t-easing),
    opacity var(--uadp-t-duration-fast) var(--uadp-t-easing);
}
.uadp-theme-region[data-uadp-state-change='crossfade'] .uadp-t-value {
  transition: opacity var(--uadp-t-duration) var(--uadp-t-easing);
}

/* Focus must survive any theme: the ring is measured ink, not a service colour
   used raw, so it is visible on whatever surface ended up behind it. */
.uadp-theme-region :focus-visible {
  outline: 2px solid var(--uadp-t-accent-text);
  outline-offset: 2px;
  border-radius: var(--uadp-t-radius-sm);
}

/* --- Touch ---------------------------------------------------------------
   A finger is 44px wide whatever the service thinks about density. */
@media (pointer: coarse) {
  .uadp-theme-region button,
  .uadp-theme-region a[role='button'],
  .uadp-theme-region [role='button'],
  .uadp-theme-region .uadp-t-interactive[tabindex] {
    min-height: 44px;
    min-width: 44px;
  }
}

/* --- Reduced motion ------------------------------------------------------
   The user's setting is not an input to the service's theme, it is a veto over
   it. Zeroed here as well as in the resolver so that the veto holds even if the
   resolver ran with a stale flag, and \`!important\` so that an inline value set
   from service data cannot outrank it. */
@media (prefers-reduced-motion: reduce) {
  .uadp-theme-region,
  .uadp-theme-region * {
    --uadp-t-duration: 0ms !important;
    --uadp-t-duration-fast: 0ms !important;
    --uadp-t-stagger: 0ms !important;
    --uadp-t-translate: 0px !important;
    --uadp-t-entrance-scale: 1 !important;
    --uadp-t-press-scale: 1 !important;
    --uadp-t-hover-scale: 1 !important;
    animation: none !important;
    transition: none !important;
  }
  .uadp-theme-region .uadp-t-enter,
  .uadp-theme-region .uadp-t-interactive:hover,
  .uadp-theme-region .uadp-t-interactive:active {
    transform: none !important;
  }
}

/* --- Attribution chrome -------------------------------------------------
   Deliberately outside every \`.uadp-theme-region\` selector above: this header
   is Astral's, it is painted in Astral's tokens, and no service variable
   reaches it. That is the whole point of it. */
.uadp-attribution {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  min-width: 0;
  box-sizing: border-box;
  max-width: 100%;
  /* The gutter is the strip's, never the container's. This rule used to read
     \`2px 0 6px\` — zero horizontal — which put "Data from …" hard against the
     left edge of every floating panel, because the one container it was first
     written for happened to supply the inset. See chrome-tokens.ts. */
  padding: 2px var(${CHROME_GUTTER_VAR}, 10px) 6px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--text-muted);
}
.uadp-attribution-name {
  font-weight: var(--font-weight-medium);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.uadp-attribution-domain {
  font-family: ui-monospace, 'Cascadia Code', monospace;
  overflow-wrap: anywhere;
}
.uadp-attribution-mark {
  margin-left: auto;
  padding: 1px 6px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  white-space: nowrap;
}
@media (max-width: 380px) {
  .uadp-attribution-mark { margin-left: 0; }
}
`;

/** Inject the themed-region stylesheet once per document. */
export function ensureServiceThemeStyles(): void {
  if (typeof document === 'undefined') return;
  // The escape hatch ships with the thing it defends against, so there is no
  // load order in which a region exists and `.astral-chrome` is inert. Both are
  // idempotent, so the second caller pays nothing.
  ensureAstralChromeStyles();
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

/** The stylesheet text. Exported so a test can assert on it without a DOM. */
export const SERVICE_THEME_CSS = CSS;
