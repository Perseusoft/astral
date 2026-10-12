/**
 * The player's public surface, mirrored — and the two things the *window* adds.
 *
 * ## Why a mirror and not an import
 *
 * The player lives behind `@/components/video`'s barrel, on a branch that has
 * not merged yet. A static `import type` from a module that does not exist
 * fails `tsc`, which would mean this window could not be merged until that one
 * was. So every type the window passes or receives is restated here, field for
 * field, from that branch's committed source — and because TypeScript is
 * structural, the restatements *unify* with the originals the moment the two
 * branches meet. `MiniTv.tsx` picks the component up with `import.meta.glob`,
 * which resolves to nothing today and to the real barrel then, with no edit on
 * either side.
 *
 * That is a duplicate, and a duplicate is a thing that drifts. Three defences:
 *
 *   1. Everything below is copied from `components/video/source.ts`,
 *      `state.ts` and `MiniTvPlayer.tsx`, not invented. Where their doc
 *      explains a field, the explanation came with it.
 *   2. `minitv-contract-drift.test.ts` reads those three files off disk and
 *      asserts every mirrored name appears in them. It is inert while the
 *      player branch is unmerged and becomes a real assertion the instant it
 *      lands.
 *   3. **The intended end state is for this file to re-export rather than
 *      restate.** Once `components/video/index.ts` exists, the right change is
 *      to delete the mirror block and replace it with
 *      `export { type MiniTvSource, … } from '../components/video';`. The
 *      drift test says so in its failure message.
 *
 * ## What the window adds, and why it is not in their file
 *
 * Two things, both about *being a window* rather than about playing:
 *
 *   • `MiniTvChannel` — a source plus the page it came from. The player has no
 *     use for `pageUrl`; the window needs it for every state it can fail
 *     into, because "open it where it actually lives" is the one escape that
 *     always exists.
 *   • The frame's reserved regions — `MINITV_RESERVED_TOP`, `MINITV_GRIP_SIZE`
 *     and `MINITV_NO_DRAG_SELECTOR`. The window draws chrome over the player
 *     and lets a drag start anywhere on the frame, which puts it in direct
 *     competition with the player's own controls. These three are how that is
 *     resolved, and they are obligations on the player, so they belong next to
 *     its props and not buried in a component.
 */

/**
 * The player's public surface, re-exported — and the things the *window* adds.
 *
 * ## This file used to restate the player's types. It no longer does.
 *
 * While the player was an unmerged branch, every type the window passes or
 * receives was restated here field for field, because a static `import type`
 * from a module that does not exist fails `tsc` and that would have blocked
 * this window from merging at all. The restatements were copied from that
 * branch's committed source and, TypeScript being structural, they unified with
 * the originals the moment the branches met.
 *
 * They were still duplicates, and the plan recorded here was to delete them
 * once `components/video/index.ts` existed. It does, so they are gone: every
 * name below now comes from one declaration, in the player's own files.
 *
 * The mirror was not free while it lasted, and it is worth recording what it
 * cost — the drift it was watched for happened. The window's mirrored error
 * type declared `message: string`; the player's `MiniTvPlayerError` carries
 * `messageKey`, an i18n key, plus `detail`, `retryable` and `fatal`. A window
 * built against the mirror would have resolved the sentence at throw time and
 * frozen it in whichever language happened to be active. Structural unification
 * does not catch that: `{ message: string }` and `{ messageKey: string }` are
 * both valid types, they simply describe different objects.
 *
 * ## Why these are type-only re-exports
 *
 * `export type` is erased at compile time, so nothing here creates a runtime
 * edge from this module to `MiniTvPlayer.tsx`. That matters: `store/minitv.ts`
 * imports this file *eagerly* and `MiniTv.tsx` loads the player *lazily*, so a
 * real import here would pull the player — and hls.js behind it — into the main
 * chunk and quietly undo the code-splitting.
 *
 * The one runtime import is {@link sameMiniTvSource}, from `source.ts`, which
 * imports nothing at all. The window needs that comparison synchronously, from
 * the link chooser, possibly before any player has ever mounted — and taking it
 * from the leaf rather than the barrel gets that without loading a player.
 *
 * ## What the window adds, and why it is not in the player's files
 *
 * Both are about *being a window* rather than about playing:
 *
 *   • `MiniTvChannel` — a source plus the page it came from. The player has no
 *     use for `pageUrl`; the window needs it for every state it can fail into,
 *     because "open it where it actually lives" is the one escape that always
 *     exists. It has nowhere else to live, either: the player's `EmbedSource`
 *     carries a provider slug and a video id and no URL, because the player
 *     builds the URL itself from the provider table.
 *   • The frame's reserved regions — `MINITV_RESERVED_TOP`, `MINITV_GRIP_SIZE`
 *     and `MINITV_NO_DRAG_SELECTOR`. The window draws chrome over the player
 *     and lets a drag start anywhere on the frame, which puts it in direct
 *     competition with the player's own controls. These are how that is
 *     resolved, and they are obligations on the player, so they belong next to
 *     its props and not buried in a component.
 *
 * ## The two axes, and the word that used to mean both
 *
 * `MiniTvPresentation` (`full` / `compact` / `bare`) is **how much chrome** and
 * belongs to the player. `MiniTvSurface` (`inline` / `native-pip` /
 * `pip-window`) is **where the pixels are** and belongs to the window. Both
 * branches originally called their own axis `presentation`; they are
 * orthogonal, and one word for two unrelated things is a mis-read waiting to
 * happen.
 */

import { MINIMIZED_HEIGHT } from './panel-layout';
import { sameSource } from '../components/video/source';

/* ════════════════════════════════════════════════════════════════════════
 * The player's surface — one declaration each, re-exported
 * ════════════════════════════════════════════════════════════════════════ */

export type {
  MiniTvSource,
  EmbedSource,
  HlsSource,
  FileSource,
  SubtitleSource,
} from '../components/video/source';

export type {
  MiniTvPlaybackSnapshot,
  MiniTvInitialState,
} from '../components/video/state';

export type { PipMode, PipFailure, PipResult } from '../components/video/pip';

/**
 * The player's error, as the window shows it.
 *
 * Re-exported under the window's old mirror name so the call sites that read
 * `messageKey`, `retryable` and `fatal` keep reading them, and aliased rather
 * than renamed because `MiniTvPlayerError` is the name the player's own
 * `errors.ts` gives it and that is the one worth knowing.
 */
export type {
  MiniTvPlayerError,
  MiniTvPlayerError as MiniTvPlayerErrorLike,
  MiniTvErrorCode,
} from '../components/video/errors';

export type {
  MiniTvStatus,
  MiniTvPresentation,
  MiniTvPlayerApi,
  MiniTvPlayerProps,
} from '../components/video/MiniTvPlayer';

/** Needed for the local type annotations below. */
import type { MiniTvSource } from '../components/video/source';

/* ════════════════════════════════════════════════════════════════════════
 * The window's own additions
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Which surface the pixels are actually coming out of.
 *
 * Deliberately **not** called a presentation — see `MiniTvPresentation`.
 *
 *  • `inline` — this window is drawing the video.
 *  • `native-pip` — the OS lifted our own element into its own window. The
 *    element is still in our document and still ours; only the pixels moved,
 *    so the window must not unmount or hide it. See `MiniTv.tsx`.
 *  • `pip-window` — Astral's separate always-on-top window owns playback. That
 *    is a different webview with a different element, so ours is torn down,
 *    and Rust completes the transfer only once it has been.
 */
export type MiniTvSurface = 'inline' | 'native-pip' | 'pip-window';

/**
 * A source, plus the page it came from.
 *
 * The thin envelope the window passes around instead of a bare `MiniTvSource`.
 * It exists for one field: a page URL. Every state the player can fail into
 * needs an escape that is not "nothing happens", and "open it where it
 * actually lives" is the only one that always exists — the window draws it in
 * its error state, in its no-player state, and in the "too small" state.
 *
 * Nothing else is duplicated here. Title and poster already live on the source;
 * identity is derived rather than carried, by `sameMiniTvSource`.
 */
export interface MiniTvChannel {
  source: MiniTvSource;
  /** The human-facing page this media lives on. */
  pageUrl?: string | undefined;
}

/**
 * Are these the same stream?
 *
 * The player's own `sameSource`, re-exported rather than mirrored. The window
 * uses it for a decision the player cannot make for it — whether a new
 * `openMiniTv` is a channel change or the same video arriving again — and
 * re-opening the video already playing must do **nothing at all**, because
 * `minitvChannel` is the signal the player's existence hangs off and writing an
 * equal-but-new value into it would destroy the player and rebuild it. A user
 * who pressed "Watch in Mini TV" twice would have their film restart.
 *
 * Taken from `components/video/source.ts` directly rather than from the barrel:
 * that file imports nothing, so this stays available synchronously to the link
 * chooser without loading a player, which was the reason the window had its own
 * copy in the first place.
 *
 * Note that `hls` and `file` on one URL are deliberately *different* sources —
 * they are different playback paths, and swapping between them is a reload.
 */
export { sameSource as sameMiniTvSource } from '../components/video/source';

/** The title to put in the window's chrome strip, or '' when there is none. */
export function channelTitle(channel: MiniTvChannel): string {
  return channel.source.title?.trim() ?? '';
}

/**
 * Who it came from, for the chrome strip's subtitle.
 *
 * The provider slug for an embed, the hostname for anything else. Not the
 * provider's *display name*: that lives in the table Rust serves and reaching
 * it means an async call, which is not worth making to label a 320px window.
 */
export function channelProvider(channel: MiniTvChannel): string {
  const source = channel.source;
  if (source.kind === 'embed') return source.provider;
  try {
    return new URL(source.url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/* ── Numbers and selectors both sides need ───────────────────────────────── */

/**
 * How tall the player's control bar is.
 *
 * `MINIMIZED_HEIGHT` from `panel-layout.ts`, deliberately rather than a fresh
 * literal. That constant is this app's answer to "how tall is a strip of
 * controls you can still hit" — it is what a minimized panel collapses to and
 * what `panel-layout` steps a stack by — and the player's control bar is the
 * same kind of object. Reusing it also means the iOS app and the Rust mobile
 * core, which assert against `panel-layout`'s values to detect drift, cover
 * this one too.
 */
export const MINITV_CONTROL_BAR_HEIGHT = MINIMIZED_HEIGHT;

/**
 * The strip along the top of the frame the window keeps for itself.
 *
 * The window draws its drag affordance, size cycle, float-over-everything,
 * fullscreen and close there, and that strip takes pointer events — so a player
 * control placed in the top `MINITV_RESERVED_TOP` pixels would be drawn and
 * unclickable, which is the worst of the three possible outcomes. The player's
 * chrome belongs at the bottom, which is where it already is.
 *
 * Both strips overlay the video rather than sitting beside it, which is what
 * keeps the frame 16:9 and the video the full size of the frame. How much
 * picture survives both of them is `videoBandHeight` in `minitv-geometry.ts`.
 */
export const MINITV_RESERVED_TOP = MINIMIZED_HEIGHT;

/**
 * The four corner resize grips, and the matching reservation.
 *
 * The window puts a grip in each corner and those grips take precedence over
 * whatever is underneath, because a resize that only works from two of four
 * corners feels broken. The player's control bar runs along the bottom of the
 * same frame, so without a rule the two fight over the bottom corners and a
 * 12×12 square of the rightmost control button becomes a resize handle.
 *
 * So: **no interactive control within `MINITV_GRIP_SIZE` pixels of a frame
 * corner.** Twelve, not twenty: enough to hit with a mouse, and small enough
 * that at the smallest preset it costs 24 of 320 pixels of bar.
 */
export const MINITV_GRIP_SIZE = 12;

/**
 * What a `pointerdown` must not start a window drag on.
 *
 * The window lets a drag start anywhere on the frame, including over the video,
 * which in most players is also the play/pause target — and the player's seek
 * bar and volume slider are themselves drags. Two things resolve that: this
 * selector, and a travel threshold (`MINITV_DRAG_THRESHOLD`) below which a
 * press is left entirely alone.
 *
 * **Checked against the player's actual markup rather than assumed**: its seek
 * bar is a `role="slider"` with its own `onPointerDown`, its volume control is
 * an `<input type="range">`, and every other control is a `<button>`. All three
 * are matched below, so the player needs to do nothing for this to work.
 * `[data-minitv-controls]` is kept as the forward-compatible hook for a control
 * that is none of those; it is an invitation, not an obligation.
 */
export const MINITV_NO_DRAG_SELECTOR =
  '[data-minitv-controls],button,a,input,select,textarea,[role="slider"],[role="button"],[contenteditable="true"]';
