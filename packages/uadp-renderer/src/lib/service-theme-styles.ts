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

import { THEME_FLOOR } from '@astral/uadp-core';
import { CHROME_GUTTER_VAR, ensureAstralChromeStyles } from './chrome-tokens';

const STYLE_ID = '__astral-service-theme';

/**
 * Ambient periods, travel and opacity, read straight from the normative floor.
 *
 * Written into the sheet as literals rather than as custom properties on
 * purpose: they are the SPEC's numbers, not the service's, and a service that
 * could reach the variable could speed its own loop up. A client may be
 * stricter; these are the slowest-permitted values, which is the same thing as
 * the calmest.
 */
const AMBIENT = {
  breathe: `${THEME_FLOOR.ambient_period_ms_min.breathe}ms`,
  pulse: `${THEME_FLOOR.ambient_period_ms_min.pulse}ms`,
  shimmer: `${THEME_FLOOR.ambient_period_ms_min.shimmer}ms`,
  flow: `${THEME_FLOOR.ambient_period_ms_min.flow}ms`,
  travel: `${THEME_FLOOR.ambient_translate_px_max}px`,
  opacity: String(THEME_FLOOR.ambient_opacity_min),
  markPx: `${THEME_FLOOR.mark_render_px_max}px`,
  haloExtent: String(THEME_FLOOR.halo_extent_max),
} as const;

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

/* --- Ink treatments (§20.2) ----------------------------------------------
   A treatment is applied to ONE element at a time, by \`ink-treatment.ts\`, and
   only after it has measured that element's rendered size against the WCAG
   large-text threshold. That measurement cannot be a media query — the size
   depends on the panel's width, the user's font_size and the service's scale —
   so the attribute below is written by script and these rules only paint it.

   \`gradient\` clips the ramp to the glyphs, which means the text is literally
   transparent: it is painted by \`--uadp-t-ramp\`, and the resolver only ever
   sets \`data-uadp-ink-*: gradient\` on the region when it has a measured ramp to
   put there. Both conditions are required here so that a treated element in a
   region without one can never end up invisible. */
.uadp-theme-region[data-uadp-themed='service'] [data-uadp-treated='accent'] {
  color: var(--uadp-t-accent-text);
}
.uadp-theme-region[data-uadp-themed='service'][data-uadp-ink-title='gradient'] [data-uadp-treated='gradient'],
.uadp-theme-region[data-uadp-themed='service'][data-uadp-ink-section='gradient'] [data-uadp-treated='gradient'],
.uadp-theme-region[data-uadp-themed='service'] .uadp-t-wordmark[data-uadp-treated='gradient'] {
  background-image: var(--uadp-t-ramp);
  /* The whole ramp across the whole word: at rest the reader sees every stop,
     which is the picture the service declared. \`shimmer\` widens this to 200%
     and slides it, so each frame is a sub-range of the same measured ramp. */
  background-size: 100% 100%;
  background-position: 0% 50%;
  background-repeat: no-repeat;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

/* --- The brand lockup (§20.3) --------------------------------------------
   Mark (or monogram) above the wordmark, halo behind, all of it inside the
   panel's client-drawn boundary. Nothing here follows a URL: \`--uadp-t-mark\`
   is only ever set from bytes a mark proxy encoded, and with no proxy the
   monogram is what gets drawn — a complete lockup, not a placeholder. */
.uadp-theme-region .uadp-t-lockup {
  --uadp-t-mark-size: min(56px, ${AMBIENT.markPx});
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 0 14px;
  min-width: 0;
  /* The halo extends up to ${AMBIENT.haloExtent}x the mark and must not bleed past
     the region's edge: containment is the same rule for decoration as for paint. */
  overflow: hidden;
}
.uadp-theme-region .uadp-t-lockup-halo {
  position: absolute;
  top: calc(var(--uadp-t-mark-size) * -0.35);
  left: 50%;
  width: calc(var(--uadp-t-mark-size) * ${AMBIENT.haloExtent});
  height: calc(var(--uadp-t-mark-size) * ${AMBIENT.haloExtent});
  /* Centred with a margin rather than a transform: the reduced-motion block
     zeroes transforms, and a halo that was POSITIONED by one would jump across
     the panel the moment the user asked for stillness. */
  margin-left: calc(var(--uadp-t-mark-size) * ${AMBIENT.haloExtent} / -2);
  pointer-events: none;
  border-radius: 50%;
}
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow'],
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow_rings'] {
  background: radial-gradient(circle at 50% 40%, var(--uadp-t-halo-core), var(--uadp-t-halo-edge) 45%, transparent 70%);
}
.uadp-theme-region .uadp-t-lockup-halo[data-halo='rings']::before,
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow_rings']::before,
.uadp-theme-region .uadp-t-lockup-halo[data-halo='rings']::after,
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow_rings']::after {
  content: '';
  position: absolute;
  border: 1px solid var(--uadp-t-halo-ring);
  border-radius: 50%;
}
/* Inset rather than translated, for the same reason the halo is: these rings
   must sit where they sit whether or not transforms are allowed. */
.uadp-theme-region .uadp-t-lockup-halo[data-halo='rings']::before,
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow_rings']::before { inset: 22.5%; }
.uadp-theme-region .uadp-t-lockup-halo[data-halo='rings']::after,
.uadp-theme-region .uadp-t-lockup-halo[data-halo='glow_rings']::after { inset: 9%; }

.uadp-theme-region .uadp-t-mark {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--uadp-t-mark-size);
  height: var(--uadp-t-mark-size);
  flex-shrink: 0;
  /* The box is reserved before any bytes arrive, so a mark that lands late
     never shifts what the reader is already reading. */
  background: var(--uadp-t-surface-raised);
  border: var(--uadp-t-border-width) solid var(--uadp-t-border);
}
.uadp-theme-region .uadp-t-mark[data-shape='square'] { border-radius: var(--uadp-t-radius); overflow: hidden; }
.uadp-theme-region .uadp-t-mark[data-shape='round'] { border-radius: 50%; overflow: hidden; }
.uadp-theme-region .uadp-t-mark[data-shape='free'] { background: transparent; border-color: transparent; }
.uadp-theme-region .uadp-t-mark img { width: 100%; height: 100%; object-fit: contain; }
.uadp-theme-region .uadp-t-monogram {
  font-family: var(--uadp-t-font-display);
  font-weight: var(--uadp-t-weight-display);
  font-size: calc(var(--uadp-t-mark-size) * 0.5);
  line-height: 1;
  color: var(--uadp-t-accent-text);
  user-select: none;
}
.uadp-theme-region .uadp-t-wordmark {
  position: relative;
  margin: 0;
  font-family: var(--uadp-t-font-display);
  font-weight: var(--uadp-t-weight-display);
  /* 26px clears the WCAG large-text threshold at every density, which is what
     makes a 3:1 ramp the right floor for it. */
  font-size: 26px;
  line-height: 1.1;
  letter-spacing: var(--uadp-t-tracking-display);
  color: var(--uadp-t-ink);
  overflow-wrap: anywhere;
  text-align: center;
}

/* Narrow: the lockup is an identity, not a splash screen.
   At 56px of mark plus a 26px wordmark plus its padding the block is ~127px
   tall, and it is drawn once per panel — on a 320px phone panel that is most
   of what the reader can see before a single sentence of content. Everything
   scales down together; the halo follows, because it is sized from
   \`--uadp-t-mark-size\` and never from a number of its own.

   20px at the display weight is still large text by WCAG's bold threshold
   (19px), so a declared gradient survives the shrink. \`ink-treatment.ts\`
   measures each element rather than trusting that sentence, which is what
   keeps this comment from being the only thing standing between a 3:1 ramp and
   a caption. */
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-lockup {
  --uadp-t-mark-size: 40px;
  gap: 6px;
  padding: 12px 0 10px;
}
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-wordmark { font-size: 20px; }

/* --- The service's own menu bar (§18, rendered as page content) -----------
   A site's navigation is part of how the page presents itself, so it is drawn
   here in the service's palette and type. It is deliberately NOT full-bleed:
   Astral's own strips run edge to edge, this one is inset inside the page's
   box with its own border, so the reader can see at a glance which surface a
   control belongs to. Astral's controls — reload, translate, attribution, the
   language badge, the "more from this service" affordance — stay outside the
   region entirely. */
.uadp-theme-region .uadp-t-navbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  box-sizing: border-box;
  /* Inset on all four sides: a themed bar must never reach the panel edge,
     which is where Astral's chrome lives. */
  margin: var(--uadp-t-pad);
  /* The bar's own rhythm, not the service's. \`--uadp-t-gap\` is the spacing a
     service asked for between CONTENT, and at \`airy\` it put 13px between chips
     that were already too wide — a menu so sparse it read as four unrelated
     words. The inset stays the service's; the packing inside a control strip
     is the client's. The vertical inset is small because the scroller inside
     carries its own — see the padding on the list. */
  padding: 2px 8px;
  background: var(--uadp-t-surface-raised);
  border: var(--uadp-t-border-width) solid var(--uadp-t-border);
  border-radius: var(--uadp-t-radius);
  min-width: 0;
}
/* The scroller, and the one thing that says it scrolls.
   A row that runs past the edge of its bar with no sign of it is a menu that
   hides most of itself; the fade is the sign, and it is painted in the bar's
   own fill so it reads as the row continuing rather than as a border. */
.uadp-theme-region .uadp-t-navbar-scroll {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
}
.uadp-theme-region .uadp-t-navbar[data-uadp-scrollable='true'] .uadp-t-navbar-scroll::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  width: 32px;
  pointer-events: none;
  background: linear-gradient(to right, transparent, var(--uadp-t-surface-raised));
}
/* One row — a bar, not a table of contents.
   Wrapping is the obvious choice and it is the wrong one: a menu that wraps
   into four rows is a page of menu above the first sentence of the page. A
   site's nav bar is one row and behaves like one here too. What does not fit
   is dropped from the end by the component (§21.4) and waits in Astral's own
   vertical list, where a screen reader gets the whole map at once. The
   sideways scroll and its fade survive for the one case dropping cannot fix —
   a single word wider than the whole bar, which is a 320px panel and a
   publisher with a long name. */
.uadp-theme-region .uadp-t-navbar-list {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x proximity;
  gap: 6px;
  margin: 0;
  /* Room for a focus ring. A scroller clips at its own box, and with the chips
     flush against it the 2px outline at 2px offset was sliced top and bottom —
     a keyboard user could see the sides of the ring and nothing else. The bar's
     own vertical padding was reduced by the same amount, so the strip is the
     height it always was. */
  padding: 4px 0;
  min-width: 0;
  max-width: 100%;
}
/* Each destination keeps its own width. Without this the flex default shrinks
   every item equally when the row cannot fit, and eleven menu entries become
   eleven single letters — a bar that is unreadable rather than one that
   scrolls. */
.uadp-theme-region .uadp-t-navbar-list > li {
  flex: 0 0 auto;
  list-style: none;
  min-width: 0;
  max-width: 100%;
  scroll-snap-align: start;
}
/* A destination is a control, so it is shaped like one: a hit area, a fill, a
   hairline, a radius, and states for hover, focus and press. All of it from
   the service's own measured tokens — a chip that only existed as a tint would
   disappear on the first palette that put its accent near its surface. */
.uadp-theme-region .uadp-t-navlink {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  min-height: 32px;
  padding: 5px 12px;
  background: var(--uadp-t-surface);
  border: var(--uadp-t-border-width) solid var(--uadp-t-border);
  border-radius: var(--uadp-t-radius-sm);
  font: inherit;
  font-size: var(--font-small);
  font-weight: var(--uadp-t-weight-body-small);
  color: var(--uadp-t-ink);
  /* As wide as its own words, and never wider than the bar it lives in. The
     cap used to be 24ch, which clipped "El manifiesto de la web agéntica"
     mid-word while three quarters of a 1250px bar sat empty. A label is cut
     only when it genuinely does not fit; the whole of it is always in the
     tooltip and in the accessible name. */
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
}
.uadp-theme-region .uadp-t-navlink-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.uadp-theme-region button.uadp-t-navlink { cursor: pointer; }
.uadp-theme-region button.uadp-t-navlink:hover {
  color: var(--uadp-t-ink);
  background: var(--uadp-t-accent-soft);
  border-color: var(--uadp-t-accent-text);
}
/* A menu we derived rather than one the publisher declared (§21.4).
   Same words, same order, less confidence: no fill, a hairline that only shows
   up close, and the muted ink. A derived bar is the client's reading of a tree,
   and a reading drawn exactly like a declaration would be the client putting a
   menu in the publisher's mouth. The current chip keeps its accent — where the
   reader is is Astral's own claim about this panel, not a guess about the
   service — and hover still fills, because pressability is not in doubt. */
.uadp-theme-region .uadp-t-navbar[data-uadp-menu='derived'] button.uadp-t-navlink {
  background: transparent;
  border-color: var(--uadp-t-border);
  color: var(--uadp-t-ink-muted);
}
.uadp-theme-region .uadp-t-navbar[data-uadp-menu='derived'] button.uadp-t-navlink:hover {
  background: var(--uadp-t-accent-soft);
  border-color: var(--uadp-t-accent-text);
  color: var(--uadp-t-ink);
}
.uadp-theme-region .uadp-t-navlink[aria-current='page'] {
  color: var(--uadp-t-accent-text);
  background: var(--uadp-t-accent-soft);
  border-color: var(--uadp-t-accent);
  font-weight: var(--uadp-t-weight-display);
  cursor: default;
}
/* Astral's end of the bar: the language claim the publisher must not be able
   to restate, and the way into Astral's own list of everything. Both wear
   \`.astral-chrome\`, so they carry Astral's tokens and Astral's surface inside
   the service's strip. */
.uadp-theme-region .uadp-t-navbar-end {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  /* A hairline between the publisher's row and Astral's two controls. Small,
     but it is the line the whole bar depends on: everything left of it is the
     service's words, everything right of it is the client's claim. */
  padding-left: 8px;
  border-left: var(--uadp-t-border-width) solid var(--uadp-t-border-strong);
}
.uadp-theme-region .uadp-t-navbar-mark {
  font-size: 9.5px;
  line-height: 1.5;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.uadp-theme-region .uadp-t-navbar .uadp-t-navbar-all {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  box-sizing: border-box;
  min-height: 26px;
  padding: 3px 9px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: 10.5px;
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
}
.uadp-theme-region .uadp-t-navbar .uadp-t-navbar-all:hover { color: var(--text-primary); }

/* Narrow: the end block is not worth a third of a 300px row, so the bar
   becomes two rows — the service's destinations, then Astral's two controls.
   And a panel this size is a panel being read on a phone, where 32px is a
   target you miss. */
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navbar { flex-wrap: wrap; }
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navbar-scroll { flex: 1 1 100%; }
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navbar-end {
  flex: 1 1 100%;
  justify-content: space-between;
  padding-left: 0;
  border-left: none;
}
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navlink { min-height: 44px; }
/* Never the whole row. A single chip that fills a 300px bar is a menu of one,
   and with the tail dropped rather than scrolled it would be a menu of one for
   good. At 78% a second entry still has somewhere to be, and a publisher's long
   word is clipped instead of eating the bar.

   On the LI, not on the chip inside it. A percentage resolves against the
   containing block, and a chip's containing block is the li — whose width is
   its own content. So max-width: 78% on the chip meant "78% of yourself",
   which the browser resolves by shrinking the chip inside an li that keeps its
   full width: "Astral" became "A…" in a bar with 190 spare pixels. The li's
   containing block is the row, which has a real width, so the cap means what it
   says there. */
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navbar-list > li { max-width: 78%; }
.uadp-theme-region[data-uadp-width='narrow'] .uadp-t-navbar .uadp-t-navbar-all { min-height: 36px; }

/* --- Ambient motion (§20.4) ----------------------------------------------
   Continuous motion, which makes it the most hostile case for a reader who
   asked for stillness — so every rule below is conditioned on
   \`data-uadp-ambient-run='on'\`, an attribute \`ambient.ts\` only sets while the
   panel is in view, the document is visible, fewer than
   ${THEME_FLOOR.ambient_run_ms_max}ms have passed since the last interaction, and this is
   the one panel in the viewport allowed to animate. Take the attribute away and
   every role is at frame 0 — not slower, not smaller: stopped.

   Transform and opacity only, so ambience never reflows content and never costs
   a paint of anything but the element that moved. */
@keyframes uadp-t-breathe {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-${AMBIENT.travel}); }
}
@keyframes uadp-t-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: ${AMBIENT.opacity}; }
}
@keyframes uadp-t-shimmer {
  from { background-position: 0% 50%; }
  to { background-position: 100% 50%; }
}
@keyframes uadp-t-flow-x {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}
@keyframes uadp-t-flow-y {
  from { transform: translateY(-100%); }
  to { transform: translateY(100%); }
}

.uadp-theme-region[data-uadp-ambient-run='on'][data-uadp-ambient-mark='breathe'] .uadp-t-mark {
  animation: uadp-t-breathe ${AMBIENT.breathe} ease-in-out infinite;
}
.uadp-theme-region[data-uadp-ambient-run='on'][data-uadp-ambient-halo='pulse'] .uadp-t-lockup-halo {
  animation: uadp-t-pulse ${AMBIENT.pulse} ease-in-out infinite;
}
.uadp-theme-region[data-uadp-ambient-run='on'][data-uadp-ambient-wordmark='shimmer'] .uadp-t-wordmark[data-uadp-treated='gradient'] {
  background-size: 200% 100%;
  animation: uadp-t-shimmer ${AMBIENT.shimmer} linear infinite alternate;
}
/* The connector between flow steps. The highlight is an overlay on a 1px rail,
   travelling toward next_id in whichever direction the stepper is laid. */
.uadp-theme-region[data-uadp-ambient-connector='flow'] .uadp-t-connector { position: relative; overflow: hidden; }
.uadp-theme-region[data-uadp-ambient-run='on'][data-uadp-ambient-connector='flow'] .uadp-t-connector::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(to right, transparent, var(--uadp-t-accent), transparent);
  animation: uadp-t-flow-x ${AMBIENT.flow} linear infinite;
}
.uadp-theme-region[data-uadp-ambient-run='on'][data-uadp-ambient-connector='flow'] .uadp-t-connector-y::after {
  background: linear-gradient(to bottom, transparent, var(--uadp-t-accent), transparent);
  animation-name: uadp-t-flow-y;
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
  /* Ambient motion is continuous, so "reduce" has to mean STOPPED — the rest
     frame, not a slower cycle. \`*\` does not match pseudo-elements and the
     connector's highlight is one, which is exactly the kind of gap that leaves
     one thing still moving on a machine whose owner asked for stillness. */
  .uadp-theme-region::before,
  .uadp-theme-region::after,
  .uadp-theme-region *::before,
  .uadp-theme-region *::after {
    animation: none !important;
    transition: none !important;
    transform: none !important;
  }
  .uadp-theme-region .uadp-t-mark,
  .uadp-theme-region .uadp-t-lockup-halo,
  .uadp-theme-region .uadp-t-wordmark {
    animation: none !important;
    transform: none !important;
    opacity: 1 !important;
    background-position: 0% 50% !important;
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
