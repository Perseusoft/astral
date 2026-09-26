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
  font-size: 11.5px;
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
  font-size: 10.5px;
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

/* Download rows. The row for the reader's own OS is tinted with the item's
   accent; the rest tint on hover.
   Both selector forms on purpose: a row rendered inside the grouped service
   view is a descendant of .uadp-astral, and a row dispatched on its own carries
   both classes on the same element. */
.uadp-astral.uadp-astral-row,
.uadp-astral .uadp-astral-row {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 10px 11px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  transition: background 150ms ease, border-color 150ms ease;
}
.uadp-astral.uadp-astral-row:hover,
.uadp-astral .uadp-astral-row:hover { background: var(--surface-1); }
.uadp-astral.uadp-astral-row[data-yours='true'],
.uadp-astral .uadp-astral-row[data-yours='true'] {
  border-color: var(--uadp-a-edge);
  background: var(--uadp-a-soft);
}
.uadp-astral.uadp-astral-row[data-yours='true']:hover,
.uadp-astral .uadp-astral-row[data-yours='true']:hover { background: var(--uadp-a-soft-strong); }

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
