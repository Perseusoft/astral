/**
 * How Astral speaks as Astral from inside a service's themed region.
 *
 * `resolveServiceTheme` themes a region by re-declaring *Astral's own* token
 * names (`--text-primary`, `--surface-1`, `--font-body`, …) on the region root.
 * That is deliberate and it is what makes the feature cheap: 28 components pick
 * a service's identity up without a single line changing. The cost is that
 * everything rendered inside the region is themed, including the few things that
 * must stay unmistakably the client's — a translation provenance badge, a
 * permission prompt, an attribution mark. "Translated from English by Astral" is
 * worthless if the service controls how it looks.
 *
 * Some of those marks cannot be hoisted out of the region: a per-item badge sits
 * *between* two cards. So they need a way back, and this is it:
 *
 *   1. `:root` aliases every token the resolver may rebind under a name no
 *      service can reach (`--astral-own-*`). They resolve against Astral's own
 *      values once, at the document root, and are inherited as resolved values —
 *      a region rebinding `--text-muted` cannot touch `--astral-own-text-muted`.
 *   2. `.astral-chrome` puts them back, for its own subtree only.
 *
 * This lives in the renderer package on purpose. The list of names a region
 * rebinds and the list of names the escape hatch restores are the same list; the
 * first time they live in different packages, someone adds a token to one and
 * not the other and the guard quietly starts restoring nine properties out of
 * ten — which is worse than no guard at all, because it still looks safe.
 * `chrome-tokens.test.ts` runs the real resolver and fails if the lists diverge.
 *
 * Three things beyond the token names are load-bearing:
 *
 *   - **Inherited properties.** `.uadp-theme-region` itself declares `color`,
 *     `font-family`, `font-weight` and `font-variant-numeric` from service
 *     values, and those inherit into chrome as *computed values* — restoring the
 *     variables they were built from does nothing. Each one needs its own
 *     declaration here.
 *   - **The `--uadp-t-*` family.** The themed stylesheet styles descendants by
 *     element (`.uadp-theme-region h1`, `small`, `pre`, `:focus-visible`), and
 *     those rules match chrome's own children. Their declarations win over
 *     anything chrome inherits, so the only fix is to give them Astral's values
 *     to read: the whole family is reset to `neutralServiceThemeVars()`, the
 *     resolver's own "this is Astral" resolution.
 *   - **The background.** Astral's ink is measured against Astral's page, so
 *     restoring the ink without restoring what is behind it can put white text
 *     on a white surface — the service's. Inside a region, chrome paints its own
 *     background, and only inside one.
 */

import { neutralServiceThemeVars } from './service-theme';
import { DEFAULT_BODY_STACK } from './service-fonts';

/**
 * The class that marks a subtree as Astral's own statement.
 *
 * Never put service content inside it: the entire point is that what it wraps is
 * the client speaking, and a service sentence in Astral's chrome is a worse lie
 * than a service sentence in a service's colours.
 */
export const ASTRAL_CHROME_CLASS = 'astral-chrome';

// ---------------------------------------------------------------------------
// The gutter every chrome strip owns
// ---------------------------------------------------------------------------

/**
 * Astral's chrome stacks in full-width strips: the attribution header, the
 * content-language notice, the navigation menu, the reload notice, the demo
 * bar. Each of them used to assume the thing it was dropped into supplied a
 * horizontal gutter — and `.uadp-attribution` carried `padding: 2px 0 6px`,
 * literally zero, because its first home happened to have one.
 *
 * Inside `FloatingPanel` nothing does, so "Data from PerseuSoft
 * astral.perseusoft.tech" rendered hard against x=0 with the "Styled by" mark
 * jammed into the right edge. The bug is not the number; it is the assumption.
 * A component that depends on an ambient gutter it does not own will do this
 * again the first time it is placed somewhere new, and every fix is a fix for
 * one caller.
 *
 * So the gutter belongs to the strip. One token, one class, one place to change
 * it, and `chrome-tokens.test.ts` fails if a registered strip stops declaring
 * it. At 320px this is the difference between a readable line and a line whose
 * first glyph is clipped by the panel border.
 */
export const CHROME_GUTTER_VAR = '--astral-chrome-gutter';

/** 10px: the same inset the panel header and body strips already used. */
export const CHROME_GUTTER_PX = 10;

/**
 * The class a full-width Astral strip wears to get its own gutter.
 *
 * Wear it INSTEAD of writing horizontal padding inline — an inline style beats
 * the stylesheet, so a strip that sets `padding: '5px 10px'` itself is a strip
 * that has quietly opted out of the token and will not follow it when it moves.
 */
export const ASTRAL_CHROME_STRIP_CLASS = 'astral-chrome-strip';

/**
 * Every selector that must carry the gutter, as the test reads it.
 *
 * Adding a strip means adding its selector here. That is the whole guard: the
 * registry is what makes "did anyone forget?" a question a test can answer
 * instead of a thing a reviewer has to notice.
 */
export const CHROME_STRIP_SELECTORS: readonly string[] = [
  `.${ASTRAL_CHROME_STRIP_CLASS}`,
  '.uadp-attribution',
];

/**
 * Every Astral token name a themed region may rebind.
 *
 * This is the authoritative list, kept next to the rebinding it defends against.
 * Adding a `vars['--something'] = …` in `service-theme.ts` for an Astral token
 * means adding it here; the test enforces it by running the resolver.
 */
export const ASTRAL_OWN_TOKENS: readonly string[] = [
  // Surfaces
  '--bg',
  '--surface-1',
  '--surface-2',
  // Ink
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  // Accent
  '--accent',
  '--accent-bg',
  '--accent-text',
  // Lines
  '--border-subtle',
  '--border-default',
  // Type scale — all six steps. A service's `scale` rewrites the whole ramp, so
  // restoring only the three small ones leaves Astral's headings sized by it.
  '--font-caption',
  '--font-small',
  '--font-body',
  '--font-h2',
  '--font-h1',
  '--font-display',
];

/** The unreachable alias for a token: `--bg` → `--astral-own-bg`. */
export function astralOwnAlias(token: string): string {
  return `--astral-own${token.slice(1)}`;
}

function buildCss(): string {
  const capture = ASTRAL_OWN_TOKENS.map(
    (token) => `  ${astralOwnAlias(token)}: var(${token});`,
  ).join('\n');

  const restore = ASTRAL_OWN_TOKENS.map(
    (token) => `  ${token}: var(${astralOwnAlias(token)});`,
  ).join('\n');

  // The resolver's neutral resolution, verbatim: `--uadp-t-ink: var(--text-primary)`
  // and friends. Safe to reference Astral's token names here because the block
  // above has already put them back on this very element.
  const neutral = Object.entries(neutralServiceThemeVars())
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');

  return `
:root {
${capture}
  ${CHROME_GUTTER_VAR}: ${CHROME_GUTTER_PX}px;
}

/* A full-width Astral strip owns its own horizontal inset. \`padding-inline\`
   rather than the shorthand so a strip can still set its own vertical rhythm
   without silently dropping the gutter, and \`box-sizing\` so the inset comes
   out of the strip instead of pushing it past the panel edge.
   The second selector is not redundant: \`.uadp-theme-region .astral-chrome\`
   sets a padding shorthand and would out-specify a single class, which would
   put a strip inside a themed region back against the wall. */
.${ASTRAL_CHROME_STRIP_CLASS},
.uadp-theme-region .${ASTRAL_CHROME_STRIP_CLASS} {
  box-sizing: border-box;
  max-width: 100%;
  padding-inline: var(${CHROME_GUTTER_VAR});
}

/* Astral speaking as Astral, wherever it is rendered — including inside a
   themed region. */
.${ASTRAL_CHROME_CLASS} {
${restore}
${neutral}
  /* Inherited from \`.uadp-theme-region\` as computed values, so each needs its
     own declaration rather than a restored variable. Mirrors \`index.css\` body:
     a service's display face must not end up on Astral's own sentences, and a
     300-weight body must not thin them. */
  font-family: ${DEFAULT_BODY_STACK};
  font-weight: var(--font-weight-regular, 400);
  font-variant-numeric: normal;
  color: var(${astralOwnAlias('--text-primary')});
}

/* Inside a themed region, and only there, chrome re-establishes the background
   its ink was measured against. Astral's \`--text-primary\` is contrast-checked
   against Astral's page, never against whatever surface the service painted, so
   without this the restored ink can land on a fill it was never measured for —
   white on white in the worst case. Outside a region nothing threatens the
   background, and painting one would put the page colour inside a card.
   An inline \`background\` on the chrome element still wins, for the callers that
   want it to sit on a specific Astral surface. */
.uadp-theme-region .${ASTRAL_CHROME_CLASS} {
  background-color: var(${astralOwnAlias('--bg')});
  border-radius: 6px;
  padding: 2px 6px;
}
`;
}

/** The stylesheet text. Exported so a test can assert on it without a DOM. */
export const ASTRAL_CHROME_CSS = buildCss();

const STYLE_ID = '__astral-chrome-tokens';

/**
 * Inject the chrome-escape stylesheet once per document.
 *
 * Called by `ensureServiceThemeStyles`, so the guard is present wherever a
 * themed region is — there is no build order in which a region can exist and its
 * escape hatch not. Hosts that render chrome before any region may call it at
 * boot; it is idempotent.
 */
export function ensureAstralChromeStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = ASTRAL_CHROME_CSS;
  document.head.appendChild(el);
}
