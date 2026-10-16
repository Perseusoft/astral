import { type Component, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';

import { providerMark } from '../../lib/provider-mark';

/**
 * A service's brand tile: its artwork when `provider-logos.tsx` has some, its
 * coloured initial when it does not, on its brand colour, in the ink
 * `providerMark` chose.
 *
 * ## Why one component and not two copies
 *
 * The ⌘J menu's rows and the mounted streaming surface's header both show the
 * same eight services, and each used to carry its own copy of this span. They
 * agreed — same resolver, same seed, same ink — but only because two copies
 * happened to match, which is how the model picker and the input bar agreed
 * until one of them changed how it read the vendor (see `lib/provider-mark.ts`).
 * One component makes "the menu and the surface draw the same mark" a property
 * of the code rather than of two diffs.
 *
 * ## Ink
 *
 * `color` is `mark.ink`, never a hardcoded white. The letter inherits it, and
 * so does a logo: its path is filled `currentColor`. Prime Video's `#00A8E1`
 * and Crunchyroll's `#F47521` are their real brand colours and both are under
 * 3:1 against white, so both are drawn in near-black — the letter for Prime
 * Video, the moon for Crunchyroll.
 *
 * ## The ring
 *
 * `box-shadow`, not `border`, so it costs no layout — and two rings, not one,
 * because a single themed token cannot do this job. Apple TV+'s tile is
 * `#16161A`: against the dark surface it is a near-black square on a
 * near-black background and it needs a *light* edge, while against the light
 * theme it needs nothing. The reverse is true of a bright tile on the light
 * theme. So the inset rim is white and the outer ring is black, each at a low
 * alpha: whichever one is against its own background disappears, and the other
 * draws the edge. `var(--border-subtle)` was tried first and is
 * `rgba(255,255,255,0.06)` in the dark theme, which is not an edge.
 */
export const BrandMark: Component<{
  /** What `providerMark` resolves from — a `StreamingService.id`. */
  seed: string;
  /** The tile's edge, in px. The glyph and the letter scale from it. */
  size: number;
}> = (props) => {
  const mark = () => providerMark(props.seed);
  return (
    <span
      aria-hidden="true"
      data-brand-mark={props.seed}
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        'justify-content': 'center',
        width: `${props.size}px`,
        height: `${props.size}px`,
        'border-radius': '6px',
        background: mark().color,
        'box-shadow': 'inset 0 0 0 1px rgba(255,255,255,0.22), 0 0 0 1px rgba(0,0,0,0.3)',
        color: mark().ink,
        'font-size': `${Math.round(props.size / 2)}px`,
        'font-weight': '700',
        'line-height': '1',
        'flex-shrink': '0',
      }}
    >
      <Show when={mark().logo} fallback={mark().badge.letter}>
        {(logo) => <Dynamic component={logo().Icon} size={Math.round(props.size * 0.6)} />}
      </Show>
    </span>
  );
};
