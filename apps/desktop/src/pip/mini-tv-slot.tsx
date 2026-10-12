/**
 * Where `MiniTvPlayer` goes.
 *
 * ## Why this is a slot and not an import
 *
 * The PiP window is supposed to render a compact form of the Mini TV player,
 * and the player — `apps/desktop/src/components/video/` — is owned by another
 * workstream and does not exist on this branch's merge base. A static import of
 * a module that is not there fails `tsc --noEmit -p apps/desktop`, which is
 * green on this merge base and must stay green.
 *
 * The alternatives were worse. Guessing at the player's prop names would
 * produce type errors that *survive* the merge, since only the real component
 * can say what its props are called. Reimplementing a compact player would
 * duplicate the thing this window exists to reuse. Commenting out the import
 * would make the feature unreachable with nothing to say so, which is the exact
 * failure mode this repository has eleven logged instances of.
 *
 * So the player arrives through a registration, and if nothing registers one
 * the window says so **on screen, in the window, where a human will see it** —
 * see {@link MiniTvSlot}. A missing player is a visible, legible defect rather
 * than a black rectangle.
 *
 * ## Wiring it up
 *
 * One call, in `src/pip/index.tsx`, once `components/video/` exists:
 *
 * ```ts
 * import { MiniTvPlayer } from '../components/video';
 * registerMiniTvPlayer((props) => <MiniTvPlayer {...mapProps(props)} />);
 * ```
 *
 * {@link MiniTvRenderProps} is what this window can supply. If the real
 * component needs something not in it, that is a gap to report rather than to
 * paper over — the props interface is the contract and this side does not get
 * to invent it.
 */

import { type JSX, createSignal } from 'solid-js';
import type { PlaybackSnapshot } from '../lib/playback-handoff';

/** Everything the PiP window can hand a player. */
export interface MiniTvRenderProps {
  /** The source to load, already resolved (loopback wrapper URL for YouTube). */
  readonly src: string;
  /** How to play it. */
  readonly kind: PlaybackSnapshot['kind'];
  readonly title?: string;
  /** The snapshot to resume from. `timeIsKnown: false` means start at zero. */
  readonly snapshot: PlaybackSnapshot;
  /**
   * Whether this window currently holds playback.
   *
   * The player must not produce audio while this is false. It is driven by the
   * Rust referee, not by this window's own opinion.
   */
  readonly canPlay: boolean;
  /** Called with the video's real aspect ratio once it is known. */
  readonly onAspectRatio?: (ratio: number) => void;
  /** Called when playback finishes, so ownership can be released. */
  readonly onEnded?: () => void;
}

export type MiniTvRenderer = (props: MiniTvRenderProps) => JSX.Element;

const [renderer, setRenderer] = createSignal<MiniTvRenderer | null>(null);

/** Register the player this window should use. Called once, at boot. */
export function registerMiniTvPlayer(render: MiniTvRenderer): void {
  setRenderer(() => render);
}

/** Test seam: forget the registered player. */
export function resetMiniTvPlayer(): void {
  setRenderer(null);
}

/** Is a player available to render? */
export function hasMiniTvPlayer(): boolean {
  return renderer() !== null;
}

/**
 * Render the registered player, or say plainly that there isn't one.
 *
 * The fallback is deliberately loud. A silent black rectangle is indistinguishable
 * from a player that failed to load a stream, and the two want very different
 * fixes.
 */
export function MiniTvSlot(props: MiniTvRenderProps): JSX.Element {
  const render = renderer();
  if (render === null) {
    // Also to the console, because this window is usually looked at before its
    // log is.
    console.error(
      '[pip] No Mini TV player is registered. The Picture-in-Picture window has ' +
        'nothing to render. Register one in src/pip/index.tsx — see mini-tv-slot.tsx.',
    );
    return (
      <div class="pip-no-player" role="alert">
        <strong>No player registered</strong>
        <span>
          The Picture-in-Picture window opened, but no Mini TV player was registered
          for it to show. This is a wiring defect, not a playback failure.
        </span>
        <code>src/pip/index.tsx → registerMiniTvPlayer(...)</code>
      </div>
    );
  }
  return render(props);
}
