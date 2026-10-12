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

import { MINIMIZED_HEIGHT } from './panel-layout';

/* ════════════════════════════════════════════════════════════════════════
 * MIRROR — components/video/source.ts
 * ════════════════════════════════════════════════════════════════════════ */

export interface SubtitleSource {
  /** Absolute URL of the `.vtt` file. */
  url: string;
  /** What the menu shows. Already in the user's words. */
  label: string;
  /** BCP-47 tag, for the `srclang` attribute. */
  lang?: string;
  /** Pre-select this one when the player mounts. */
  default?: boolean;
}

export interface EmbedSource {
  kind: 'embed';
  /**
   * The provider's **slug**, not its display name: `youtube`, `vimeo`, …
   *
   * It becomes a path segment on the loopback embed origin and is the key into
   * the table Rust serves, so it is lowercase and path-safe. Anything the
   * window produces has to match a row in that table or the player has nothing
   * to frame — which is why `lib/minitv-source.ts` emits slugs and is tested
   * against the spelling rather than against a label.
   */
  provider: string;
  /** The provider's own id for the video. Rust validates it per provider. */
  videoId: string;
  title?: string;
}

export interface HlsSource {
  kind: 'hls';
  url: string;
  title?: string;
  poster?: string;
  subtitles?: SubtitleSource[];
  /** Live streams have no meaningful duration; the seek bar says so. */
  live?: boolean;
}

export interface FileSource {
  kind: 'file';
  url: string;
  /** `video/mp4`, `video/webm`, … Passed through to the `<source>` element. */
  mimeType?: string;
  title?: string;
  poster?: string;
  subtitles?: SubtitleSource[];
}

export type MiniTvSource = EmbedSource | HlsSource | FileSource;

/* ════════════════════════════════════════════════════════════════════════
 * MIRROR — components/video/state.ts
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * A coherent read of playback, taken synchronously.
 *
 * The window treats this as **near-opaque**: it stores one, hands it to the
 * pop-out window, and converts it to `MiniTvInitialState` through the player's
 * own `initialStateFromSnapshot`. Only `currentTime` and `live` are ever read
 * here, and only to write a log line.
 *
 * Opacity is the point. Every field is a decision the player made about its own
 * media — what `preferredLevel: null` means, whether a live stream has a
 * position worth resuming — and a window that second-guessed any of them would
 * be reimplementing the player badly.
 */
export interface MiniTvPlaybackSnapshot {
  /** Position in seconds. `0` for a stream that never started. */
  currentTime: number;
  paused: boolean;
  /** 0–1. */
  volume: number;
  muted: boolean;
  /** 1 is normal. */
  playbackRate: number;
  /** Selected quality level, `-1` for auto. `null` when the source has none. */
  preferredLevel: number | null;
  /** Selected subtitle index, `-1` for off. `null` when there are none. */
  preferredSubtitle: number | null;
  /** Total length, or `null` while unknown / for a live stream. */
  duration: number | null;
  /** `true` when the manifest says live, so the receiver does not try to seek. */
  live: boolean;
  takenAt: number;
}

export interface MiniTvInitialState {
  /** Seconds to start at. Ignored for `embed` and for live streams. */
  startAt?: number;
  /** Start paused. Default is to start playing — the user pressed play once. */
  paused?: boolean;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  /** `-1` for auto. */
  preferredLevel?: number | null;
  /** `-1` for off. */
  preferredSubtitle?: number | null;
}

/* ════════════════════════════════════════════════════════════════════════
 * MIRROR — components/video/pip.ts
 * ════════════════════════════════════════════════════════════════════════ */

export type PipMode = 'none' | 'standard' | 'webkit';

/** Why a PiP request did not end with a window on screen. */
export type PipFailure =
  /** No API present. */
  | 'unsupported'
  /** The API rejected — usually `NotAllowedError`, i.e. no user activation. */
  | 'rejected'
  /**
   * The API accepted and the state never changed.
   *
   * The WKWebView case, and the reason the window exists as a fallback at all:
   * `webkitSetPresentationMode('picture-in-picture')` can take the call and
   * fire its success event with no window ever appearing. The player verifies
   * instead of believing it, and this is what the verification returns.
   */
  | 'unconfirmed';

export type PipResult =
  | { ok: true; mode: Exclude<PipMode, 'none'>; detail: string }
  | { ok: false; reason: PipFailure; mode: PipMode; detail: string };

/* ════════════════════════════════════════════════════════════════════════
 * MIRROR — components/video/errors.ts (the part the window shows)
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * A fatal player error, as the window reads it.
 *
 * **Note `messageKey`, not `message`.** The sentence is an i18n key and the
 * window resolves it with `t()` — the player keeps one table of codes to keys
 * "so no sentence can go missing", and a pre-resolved string would have been
 * resolved in whatever language was active when the error happened rather than
 * the one the user is reading now.
 *
 * Wider than theirs in two places on purpose: `code` is `string` rather than
 * their closed union, and `retryable`/`fatal` are optional. A handler declared
 * against this type accepts theirs (parameters are contravariant), so the
 * window does not have to mirror an eleven-member union it only ever logs —
 * while `messageKey` and `retryable`, which it actually *uses*, are required
 * and would fail the drift probe if either were renamed.
 */
export interface MiniTvPlayerErrorLike {
  code: string;
  /** i18n key for the user-facing sentence. */
  messageKey: string;
  /** Raw, untranslated technical string. For logs, not for the frame. */
  detail?: string | undefined;
  /**
   * Should a retry be offered?
   *
   * Honoured rather than ignored: the player sets it false for failures that
   * are properties of the build and not of the moment — no number of presses
   * adds a CDM to WKWebView — and a retry button there would be the dishonest
   * version of this window.
   */
  retryable?: boolean | undefined;
  fatal?: boolean | undefined;
}

/* ════════════════════════════════════════════════════════════════════════
 * MIRROR — components/video/MiniTvPlayer.tsx
 * ════════════════════════════════════════════════════════════════════════ */

/** Coarse state, for the shell and for the chrome. */
export type MiniTvStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  /** Playing was requested, the buffer ran dry. Recoverable. */
  | 'stalled'
  | 'ended'
  /** Terminal. `onError` has fired with the reason. */
  | 'error';

/**
 * How much chrome the player renders.
 *
 * Note the name: **this is the player's word for chrome density**, not for
 * which surface the pixels are coming out of. The window's own answer to that
 * second question is `MiniTvSurface`, below, and the two were originally both
 * called "presentation" — which is exactly the kind of collision that produces
 * a feature that compiles and does the wrong thing.
 */
export type MiniTvPresentation =
  /** Everything: seek bar with times, volume slider, speed, quality, subtitles. */
  | 'full'
  /** The small-window form: menus collapsed behind one settings button, 26px targets. */
  | 'compact'
  /** The video and nothing else. */
  | 'bare';

/**
 * The imperative handle `onReady` hands over.
 *
 * Only the methods the window actually calls are mirrored. Three of them carry
 * the weight of the whole handoff design:
 *
 *   • `snapshot()` is **synchronous by contract**. That is what lets the window
 *     read playback at the instant of a click rather than keeping a polled
 *     copy that is up to a second stale — so the window does not poll at all.
 *   • `requestNativePip()` returns a *verified* result. The window's one
 *     "float it over everything" button is built on it: native OS PiP when it
 *     genuinely engages, Astral's own always-on-top window when it does not.
 *   • `teardown()` is awaitable and idempotent. It is the losing half of Rust's
 *     single-audio-owner handshake: the window awaits it before telling Rust
 *     the PiP window may start.
 *
 * Every method is safe after unmount, which matters because the handoff is
 * inherently racy and a late call must be a no-op rather than a crash.
 */
export interface MiniTvPlayerApi {
  snapshot(): MiniTvPlaybackSnapshot;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPlaybackRate(rate: number): void;
  /** `-1` for auto. No-op when the source has no levels. */
  setLevel(level: number): void;
  /** `-1` for off. */
  setSubtitleTrack(id: number): void;
  requestNativePip(): Promise<PipResult>;
  exitNativePip(): Promise<PipResult>;
  teardown(): Promise<void>;
  status(): MiniTvStatus;
  /** The live element, or `null` for an `embed` source. */
  element(): HTMLVideoElement | null;
}

/**
 * What the window passes to `MiniTvPlayer`.
 *
 * Solid, not React — `apps/desktop` has no React in it at all, and props here
 * are **reactive getters**. Two consequences the window depends on absolutely:
 * `presentation` can flip mid-resize and must not rebuild anything, and
 * `source` changing to a different video must swap the media on the element
 * that already exists. The second one is the whole feature; see `MiniTv.tsx`.
 *
 * `initial` is read once, at creation, which is why `store/minitv.ts` writes
 * the adoption snapshot *before* it writes the channel.
 */
export interface MiniTvPlayerProps {
  /** Changing it to different media reloads; the same media is a no-op. */
  source: MiniTvSource;
  /** Where to start, and in what state. How a popped-out window resumes. */
  initial?: MiniTvInitialState | undefined;
  /** Default `full`. */
  presentation?: MiniTvPresentation | undefined;
  /** Keyboard shortcuts. Default `true`. */
  shortcuts?: boolean | undefined;
  /**
   * Offer the player's own native-PiP button. Default `true`.
   *
   * The window passes **false**, and the reason is in `MiniTv.tsx`: the window
   * draws one "float it over everything" button that tries native PiP first and
   * falls back to Astral's always-on-top window. Two PiP buttons would be two
   * answers to one question, and the player's own doc says to turn it off in
   * exactly this case.
   */
  nativePip?: boolean | undefined;
  class?: string | undefined;
  style?: Record<string, string> | undefined;
  onReady?: ((api: MiniTvPlayerApi) => void) | undefined;
  onStatusChange?: ((status: MiniTvStatus) => void) | undefined;
  /** Only fatal errors. */
  onError?: ((error: MiniTvPlayerErrorLike) => void) | undefined;
  onEnded?: (() => void) | undefined;
  /**
   * The user pressed fullscreen (or `f`). `next` is the state they asked for.
   *
   * Unhandled, the player falls back to element fullscreen on its own
   * container — correct for a bare embed, wrong for a floating window, which is
   * why the shell gets first refusal and takes it.
   */
  onRequestFullscreen?: ((next: boolean) => void) | undefined;
  /** The user asked to pop out, with the state to resume from. */
  onRequestPopOut?: ((snapshot: MiniTvPlaybackSnapshot) => void) | undefined;
  /** Native PiP entered or left, with the verified result. */
  onPipChange?: ((active: boolean, result: PipResult) => void) | undefined;
  /** Fires after every resource is released. */
  onTeardown?: (() => void) | undefined;
}

/**
 * The shape of the barrel, as far as the window uses it.
 *
 * `initialStateFromSnapshot` is taken from here rather than reimplemented. It
 * encodes two judgements that are the player's to make and would be wrong to
 * guess at — that a live stream has no position worth resuming, and what
 * `preferredLevel: null` should become — and a second copy of that logic is a
 * second place for it to be wrong.
 */
export interface MiniTvPlayerModule {
  MiniTvPlayer: (props: MiniTvPlayerProps) => unknown;
  initialStateFromSnapshot: (snapshot: MiniTvPlaybackSnapshot) => MiniTvInitialState;
}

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
 * A mirror of the player's own `sameSource`, and it has to stay one. The window
 * uses it for a decision the player cannot make for it: whether a new
 * `openMiniTv` is a channel change or the same video arriving again. Re-opening
 * the video already playing must do **nothing at all**, because the channel
 * signal is what the player's existence hangs off and writing an
 * equal-but-new value into it would destroy the player and rebuild it — a user
 * who pressed "Watch in Mini TV" twice would have their film restart.
 *
 * It cannot be taken from the barrel: it is needed synchronously, from the link
 * chooser, possibly before any player has ever mounted.
 */
export function sameMiniTvSource(a: MiniTvSource | null, b: MiniTvSource | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'embed' && b.kind === 'embed') {
    return a.provider === b.provider && a.videoId === b.videoId;
  }
  return (a as HlsSource | FileSource).url === (b as HlsSource | FileSource).url;
}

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
