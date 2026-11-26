/**
 * Stylesheet for the Astral service view.
 *
 * Injected once, idempotently — the same pattern `astral-ui/primitives/Button`
 * already uses — because this package ships no CSS files and its components are
 * otherwise inline-styled. Only the things inline styles genuinely cannot
 * express live here: pseudo-elements, `::selection`, `:focus-visible`, hover
 * that must beat the app's global `button:hover` rule, keyframes, and the
 * reduced-motion opt-out.
 *
 * Every colour is a theme token or a CSS variable the component sets from
 * `ext.astral.accent` — the service's own declared colour. No literal hex.
 */

import { hexAlpha, readableAccent, themeBackground } from './astral-theme';

const STYLE_ID = '__astral-service-view';

const CSS = `
.uadp-astral {
  /* --uadp-a-accent (raw), --uadp-a-ink (measured for contrast), -soft,
     -soft-strong, -edge, -select are set inline by each component root from
     ext.astral.accent — see astral-theme.ts. */
  color: var(--text-primary);
}

/* Browser surfaces: the parts we did not draw still belong to the design. */
.uadp-astral::selection,
.uadp-astral ::selection {
  background: var(--uadp-a-select);
  color: var(--text-primary);
}
.uadp-astral :focus-visible {
  outline: 2px solid var(--uadp-a-ink);
  outline-offset: 2px;
  border-radius: 6px;
}

/* Numerals that sit in a column must not dance as they change. */
.uadp-astral-num { font-variant-numeric: tabular-nums; }

/* Text for assistive tech only — the step index a sighted reader gets from
   the rail's shape. */
.uadp-astral-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

/* Every interactive resting state lives here rather than in an inline style:
   an inline \`background\` would outrank the :hover rule below and silently kill
   the hover. Sizes stay inline; colour, border and motion are the sheet's. */

/* Links: underline on intent, with room to breathe under the baseline. */
.uadp-astral .uadp-astral-link {
  color: inherit;
  text-decoration: none;
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
  transition: color 150ms ease, text-decoration-color 150ms ease;
}
.uadp-astral .uadp-astral-link-accent { color: var(--uadp-a-ink); }
.uadp-astral .uadp-astral-link-quiet { color: var(--text-secondary); }
.uadp-astral .uadp-astral-link:hover {
  color: var(--uadp-a-ink);
  text-decoration: underline;
  text-decoration-color: var(--uadp-a-edge);
}

/* Buttons keep the item's own accent on hover. The app's global
   \`button:not(.icon-btn):hover\` would otherwise repaint them app-orange. */
.uadp-astral .uadp-astral-btn {
  font: inherit;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease, transform 150ms ease;
}
.uadp-astral .uadp-astral-btn:hover:not(:disabled) {
  color: var(--uadp-a-ink);
  background: var(--uadp-a-soft);
  border-color: var(--uadp-a-edge);
}
.uadp-astral .uadp-astral-btn:active:not(:disabled) { transform: translateY(1px); }
.uadp-astral .uadp-astral-btn:disabled { cursor: not-allowed; opacity: 0.55; }

/* The primary download control: accent-filled, and it stays accent. */
.uadp-astral .uadp-astral-btn-primary {
  padding: 6px 12px;
  font-size: max(min(11.5px, 10px), calc(11.5px * var(--uadp-text-scale, 1)));
  font-weight: var(--font-weight-semibold);
  border-color: var(--uadp-a-edge);
  background: var(--uadp-a-soft);
  color: var(--uadp-a-ink);
}
.uadp-astral .uadp-astral-btn-primary:hover:not(:disabled) {
  background: var(--uadp-a-soft-strong);
  border-color: var(--uadp-a-ink);
}

/* Quiet secondary control (retry). */
.uadp-astral .uadp-astral-btn-quiet {
  padding: 3px 8px;
  gap: 5px;
  border-radius: 7px;
  font-size: max(min(10.5px, 10px), calc(10.5px * var(--uadp-text-scale, 1)));
  font-weight: var(--font-weight-medium);
}

/* Icon-only control (copy). */
.uadp-astral .uadp-astral-btn-icon {
  width: 26px;
  height: 26px;
  padding: 0;
  gap: 0;
  justify-content: center;
  border-radius: 7px;
  border-color: var(--border-subtle);
  color: var(--text-muted);
}
.uadp-astral .uadp-astral-btn-icon[data-done='true'] { color: var(--uadp-a-ink); }

/* --- Downloads -----------------------------------------------------------
   A service's download options are PEERS. The reader is choosing one of them,
   not working down a list, and a full-width row each says the opposite: it
   reads as a sequence, and it strands every item's button a screen's width
   away from the name it belongs to. So they are cards in a grid — "pick yours"
   rather than "then this, then this" — and the control sits directly under the
   thing it downloads.

   The grid is driven from the panel's measured width, not the viewport's, like
   every other breakpoint in this package: these panels float and resize on
   their own. The column count is decided in \`AstralSectionsView\`; this only
   says that the tracks are equal and that cards in a row share a height, which
   is what lets the buttons line up.

   Both selector forms on each card rule, on purpose: a card rendered inside the
   grouped service view is a descendant of .uadp-astral, and one dispatched on
   its own carries both classes on the same element. */
.uadp-astral .uadp-astral-dl-grid {
  display: grid;
  gap: 10px;
  align-items: stretch;
  min-width: 0;
}

/* The card for the reader's own system is tinted with the item's accent; the
   rest tint on hover. Deliberately a tint and a hairline rather than dimming
   the others — four builds the reader might legitimately want (an older Mac, a
   VM, a machine they are downloading FOR) must not read as unavailable. */
.uadp-astral.uadp-astral-dl,
.uadp-astral .uadp-astral-dl {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px 13px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  transition: background 150ms ease, border-color 150ms ease;
}
.uadp-astral.uadp-astral-dl:hover,
.uadp-astral .uadp-astral-dl:hover { background: var(--surface-hover, var(--surface-2)); }
.uadp-astral.uadp-astral-dl[data-yours='true'],
.uadp-astral .uadp-astral-dl[data-yours='true'] {
  border-color: var(--uadp-a-edge);
  background: var(--uadp-a-soft);
}
.uadp-astral.uadp-astral-dl[data-yours='true']:hover,
.uadp-astral .uadp-astral-dl[data-yours='true']:hover { background: var(--uadp-a-soft-strong); }

/* The identifying half grows, so the button and the command sit on the card's
   floor and line up across a row whatever each card's detail runs to. */
.uadp-astral .uadp-astral-dl-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.uadp-astral .uadp-astral-dl-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
/* Full width: at this size a right-aligned button is the row's mistake in
   miniature, and a wide target is a better one on a finger. */
.uadp-astral .uadp-astral-dl-get {
  width: 100%;
  min-height: 34px;
  justify-content: center;
}

/* The command is for AFTER the download, so it is one line until asked for.
   The copy button stays out of the disclosure: someone coming back for the
   command already knows what it is, and making them open a panel to reach a
   button they came for is a step for nothing. */
.uadp-astral .uadp-astral-dl-hint {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  min-width: 0;
}
/* The copy button sets this row's height. Floored at the same value when there
   is no command to copy — a prose hint, like SmartScreen's — so that two cards
   side by side put their download buttons on the same line whether or not one
   of them happens to carry a shell command. */
.uadp-astral .uadp-astral-dl-hint-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  min-width: 0;
}
.uadp-astral .uadp-astral-dl-disclose {
  font: inherit;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  text-align: left;
  cursor: pointer;
  transition: color 150ms ease;
}
.uadp-astral .uadp-astral-dl-disclose:hover { color: var(--uadp-a-ink); }
.uadp-astral .uadp-astral-dl-chevron { transition: transform 150ms ease; }
.uadp-astral .uadp-astral-dl-disclose[aria-expanded='true'] .uadp-astral-dl-chevron {
  transform: rotate(180deg);
}

/* --- Touch ---------------------------------------------------------------
   A finger is 44px wide. The themed region sets this floor too, and this one
   is for a download dispatched outside one. */
@media (pointer: coarse) {
  .uadp-astral button,
  .uadp-astral [role='button'],
  /* Named explicitly because it carries a min-height of its own, and a class
     selector would otherwise outrank the floor it is supposed to obey. */
  .uadp-astral .uadp-astral-dl-get {
    min-height: 44px;
    min-width: 44px;
  }
}

/* One authored moment: the flow rail draws itself, once, on arrival. */
@keyframes uadp-astral-rail-x { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes uadp-astral-rail-y { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@keyframes uadp-astral-node { from { transform: scale(0.6); } to { transform: scale(1); } }
.uadp-astral-anim-rail-x {
  transform-origin: left center;
  animation: uadp-astral-rail-x 620ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.uadp-astral-anim-rail-y {
  transform-origin: top center;
  animation: uadp-astral-rail-y 620ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.uadp-astral-anim-node {
  animation: uadp-astral-node 480ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

/* The version is unknown until the release manifest answers. */
@keyframes uadp-astral-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 0.7; } }
.uadp-astral-anim-pulse { animation: uadp-astral-pulse 1.4s ease-in-out infinite; }

@media (prefers-reduced-motion: reduce) {
  .uadp-astral-anim-rail-x,
  .uadp-astral-anim-rail-y,
  .uadp-astral-anim-node,
  .uadp-astral-anim-pulse {
    animation: none !important;
    transform: none !important;
  }
}
`;

/**
 * The sheet itself, for tests.
 *
 * Exported because a couple of things in here are rules rather than taste — the
 * 44px touch floor most of all, which a class selector elsewhere in the same
 * sheet can silently outrank — and a stylesheet nothing can read is a
 * stylesheet nothing can hold to them.
 */
export const ASTRAL_VIEW_CSS = CSS;

/**
 * The app's monospace voice (`index.css` sets it for `code`/`pre`).
 *
 * Used only where the content is genuinely code, a path, machine output or a
 * measurement — never as a costume for "technical".
 */
export const MONO_STACK = "'JetBrains Mono', ui-monospace, 'Cascadia Code', monospace";

/** Inject the stylesheet once per document. Safe to call from any component. */
export function ensureAstralStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

/**
 * The accent-derived CSS variables every Astral component root sets.
 *
 * `ext.astral.accent` is the one colour that is allowed to be a literal here:
 * it is the service's own declared colour, published in its manifest, and using
 * it is the point. Everything else is a theme token, so light and dark both
 * work — including `--uadp-a-ink`, which is the same hue stepped until it
 * measures 4.5:1 against the live `--bg`.
 *
 * Call inside a memo: it reads the theme, so it recomputes when the theme flips.
 */
export function astralAccentVars(accent: string): Record<string, string> {
  const ink = readableAccent(accent, themeBackground());
  return {
    '--uadp-a-accent': accent,
    '--uadp-a-ink': ink,
    '--uadp-a-soft': hexAlpha(accent, '1f'),
    '--uadp-a-soft-strong': hexAlpha(accent, '33'),
    '--uadp-a-edge': hexAlpha(ink, '5c'),
    '--uadp-a-select': hexAlpha(ink, '40'),
  };
}
