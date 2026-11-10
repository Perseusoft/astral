/**
 * The Mini TV: what it is showing, where it sits, and who is allowed to play it.
 *
 * ## The one invariant this file exists to protect
 *
 * **`minitvChannel` is the only signal above the player.** The user opens a
 * panel, closes one, snaps three into a grid, switches to the workspace
 * sidebar — and the video keeps playing, because none of that touches this
 * signal. `MiniTv.tsx` has exactly one `<Show>` in it and its condition is this
 * signal, which means the player element is created when a video starts and
 * destroyed when the video is closed, and at no other time.
 *
 * That has to be stated as an invariant rather than left as a property of the
 * current code, because it is one import away from being broken by accident.
 * The moment anything above the player reads `dataStore.panels`, a panel
 * arriving re-runs the component, a `<video>` is recreated and a two-hour film
 * restarts at zero. `store/minitv.test.ts` counts mounts across a hundred panel
 * mutations for exactly this reason.
 *
 * Position and size are therefore *not* allowed to be structural. They are
 * `left`/`top`/`width`/`height` on one element that already exists. Moving the
 * Mini TV never moves it in the DOM — see `MiniTv.tsx` on why reparenting is
 * also forbidden, including into a Portal for fullscreen.
 *
 * ## Why geometry is kept in canvas coordinates
 *
 * The same coordinates panels use: relative to `.astral-canvas`, which is the
 * region between the top bar and the input bar and between whichever sidebars
 * are open. `lib/canvas-bounds.ts` already measures that element and already
 * explains at length why measuring beats the arithmetic it replaced. Keeping
 * the Mini TV in that space is what makes "snap to the bottom-left corner" mean
 * the corner of the canvas rather than a spot underneath the input bar.
 *
 * ## Playback ownership, and why this store does not decide it
 *
 * Three surfaces can show the same video: this window, the OS's own native
 * picture-in-picture, and the separate always-on-top Tauri window. The last of
 * those is a second webview with a second `<video>` element, and two webviews
 * cannot be trusted to agree between themselves about which of them is playing.
 * So Rust is the referee: it holds the canonical owner (`Main` / `Pip` /
 * `None`) and transfers ownership only once the losing side confirms teardown.
 *
 * This store's job is to be a *well-behaved loser and a willing winner*:
 *
 *  • Told that the PiP window owns playback, it tears its own player down and
 *    confirms — `releaseToPipWindow`.
 *  • Told that it owns playback, it plays, **with or without a handoff
 *    payload** — `adoptMiniTvPlayback`. The ungraceful cases are the normal
 *    ones: the user closed the PiP window, or it crashed. Resuming from the
 *    last position anybody reported is worse than a clean handoff and far
 *    better than silence, so the last reported state is kept at all times for
 *    precisely that moment.
 */

import { createSignal } from 'solid-js';
import { canvasSize } from '../lib/canvas-bounds';
import type { Size } from '../lib/panel-layout';
import {
  clampToCanvas,
  cornerRect,
  defaultGeometry,
  presetSize,
  resizeFrom,
  restoreGeometry,
  settle,
  type MiniTvCorner,
  type MiniTvGeometry,
  type MiniTvHandle,
  type MiniTvPreset,
} from '../lib/minitv-geometry';
import {
  sameMiniTvSource,
  type MiniTvChannel,
  type MiniTvPlaybackSnapshot,
  type MiniTvPlayerApi,
  type MiniTvSurface,
} from '../lib/minitv-player-contract';

const LS_MINITV = 'astral:minitv';
const SCHEMA_VERSION = 1;

/* ────────────────────────────────────────────────────────────────────
 * What is playing
 * ──────────────────────────────────────────────────────────────────── */

const [channel, setChannel] = createSignal<MiniTvChannel | null>(null);

/**
 * The channel, or null for "the Mini TV is closed".
 *
 * Read this and nothing else to decide whether the window is on screen. See the
 * module doc: it is the only signal `MiniTv.tsx` branches on structurally.
 */
export { channel as minitvChannel };

/**
 * How many players have existed this session.
 *
 * This is the invariant, made countable. An un-keyed `<Show when={source()}>`
 * memoizes its condition on *truthiness* — Solid's own implementation compares
 * with `!a === !b` — so it disposes and rebuilds its children on exactly the
 * falsy→truthy flips of this signal and on nothing else. Counting those flips
 * at the one place the signal is written therefore counts, exactly, the number
 * of times a `<video>` has been created.
 *
 * It is here rather than in the test for a reason worth writing down: the root
 * `vitest.config.ts` has no Solid plugin and no browser resolve conditions, so
 * `solid-js` resolves to its **server** build, where `createEffect` is a no-op.
 * A test that counted mounts by subscribing with an effect would read zero,
 * pass every assertion that nothing remounted, and prove nothing at all — the
 * same shape of mistake as a pipe swallowing an exit code. This counter is
 * synchronous and build-independent, and it also catches a blip an effect would
 * miss: a `null` written and immediately overwritten inside one function.
 */
let mountGeneration = 0;

export function minitvMountGeneration(): number {
  return mountGeneration;
}

/**
 * The only writer of `channel`.
 *
 * Everything that opens, closes, changes channel or hands ownership over goes
 * through here, so the counter above cannot drift from the thing it counts.
 */
function writeChannel(next: MiniTvChannel | null): void {
  if (next !== null && channel() === null) mountGeneration += 1;
  setChannel(next);
}

/* ────────────────────────────────────────────────────────────────────
 * Where it sits
 * ──────────────────────────────────────────────────────────────────── */

function readStoredGeometry(canvas: Size): MiniTvGeometry {
  try {
    const raw = localStorage.getItem(LS_MINITV);
    if (!raw) return defaultGeometry(canvas);
    const parsed: unknown = JSON.parse(raw);
    const envelope = parsed as { v?: unknown; geometry?: unknown };
    // A version bump means the stored shape is one this build does not know how
    // to read. Falling back to the default is right and cheap — it is a window
    // position, not the user's data — and reading it anyway is how a stale key
    // puts the frame somewhere nobody can reach.
    if (envelope.v !== SCHEMA_VERSION) return defaultGeometry(canvas);
    return restoreGeometry(envelope.geometry, canvas);
  } catch {
    // A webview with storage denied still has to be able to show a video.
    return defaultGeometry(canvas);
  }
}

const [geometry, setGeometrySignal] = createSignal<MiniTvGeometry>(
  readStoredGeometry(canvasSize()),
);

export { geometry as minitvGeometry };

/**
 * Write the geometry through, and remember it.
 *
 * Written synchronously rather than debounced through `store/persist.ts`: this
 * is four numbers and two enums, it changes on release rather than per frame
 * (drags update `dragGeometry`, not this), and the debounced path's `v`/`ts`
 * envelope plus its `astral:session:` prefix would imply this is session data
 * that `clearSession()` should wipe. A window position should survive "clear my
 * session"; where you keep your television is not part of a conversation.
 */
function commit(next: MiniTvGeometry): void {
  setGeometrySignal(next);
  try {
    localStorage.setItem(LS_MINITV, JSON.stringify({ v: SCHEMA_VERSION, geometry: next }));
  } catch {}
}

/* ────────────────────────────────────────────────────────────────────
 * Dragging and resizing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The live rect during a gesture, or null when there is no gesture.
 *
 * Kept apart from `geometry` so that a drag writes nothing to `localStorage`
 * and commits no corner: a frame passing over the bottom-right corner on its
 * way somewhere else must not be remembered as having been put there. The
 * window renders `dragGeometry() ?? geometry()`, so one signal is the truth and
 * the other is the gesture.
 */
const [dragGeometry, setDragGeometry] = createSignal<MiniTvGeometry | null>(null);

export { dragGeometry as minitvDragGeometry };

/** The rect on screen right now, gesture or not. */
export function minitvRect(): MiniTvGeometry {
  return dragGeometry() ?? geometry();
}

/** Move the frame mid-drag. Nothing is persisted and no corner is claimed. */
export function dragMiniTvTo(x: number, y: number, canvas: Size = canvasSize()): void {
  const current = minitvRect();
  setDragGeometry({
    ...clampToCanvas({ ...current, x, y }, canvas),
    corner: null,
    preset: current.preset,
  });
}

/**
 * Let go.
 *
 * `settle` decides whether the release was a corner attempt; see its doc for
 * why the tolerance is measured frame-corner to canvas-corner rather than
 * pointer to edge. A release that is not near a corner free-floats, which is a
 * state the user can want and not a failed snap.
 */
export function dropMiniTv(canvas: Size = canvasSize()): void {
  const current = dragGeometry();
  setDragGeometry(null);
  if (!current) return;
  const { rect, corner } = settle(current, canvas);
  commit({ ...rect, corner, preset: current.preset });
}

/** Resize from a corner grip. `start` is the rect at `pointerdown`. */
export function dragMiniTvSize(
  handle: MiniTvHandle,
  start: MiniTvGeometry,
  dx: number,
  canvas: Size = canvasSize(),
): void {
  setDragGeometry({
    // A free resize clears the preset: the frame is no longer "medium", it is
    // whatever the user made it, and a size chip still reading "medium" would
    // be a label that has stopped describing anything.
    ...resizeFrom(handle, start, dx, canvas),
    corner: start.corner,
    preset: null,
  });
}

/**
 * Finish a resize.
 *
 * The corner is re-settled rather than kept, because resizing *from* a corner
 * grip moves the opposite edges: a frame parked bottom-right and widened from
 * its top-left grip stays bottom-right, while one widened from its bottom-right
 * grip has just walked off that corner and should stop claiming it.
 */
export function dropMiniTvSize(canvas: Size = canvasSize()): void {
  const current = dragGeometry();
  setDragGeometry(null);
  if (!current) return;
  const { rect, corner } = settle(current, canvas);
  commit({ ...rect, corner, preset: null });
}

/** Park the frame in a corner, keeping its size. */
export function snapMiniTv(corner: MiniTvCorner, canvas: Size = canvasSize()): void {
  const current = geometry();
  commit({ ...cornerRect(corner, current, canvas), corner, preset: current.preset });
}

/**
 * Set a size preset, keeping the corner.
 *
 * A frame in a corner stays in that corner at the new size — growing the frame
 * downward out of the bottom-right corner, which is what would happen if only
 * the width changed, is how a size control starts feeling like it moves the
 * window. A free-floating frame keeps its top-left and is then clamped, for the
 * same reason in reverse: it grows away from where the user put it.
 */
export function setMiniTvPreset(preset: MiniTvPreset, canvas: Size = canvasSize()): void {
  const current = geometry();
  const size = presetSize(preset, canvas);
  const rect = current.corner
    ? cornerRect(current.corner, size, canvas)
    : clampToCanvas({ ...current, ...size }, canvas);
  commit({ ...rect, corner: current.corner, preset });
}

const PRESET_CYCLE: readonly MiniTvPreset[] = ['small', 'medium', 'large'];

/**
 * The next preset up, wrapping.
 *
 * One button rather than three, because the window's chrome strip is 36px tall
 * on a frame that can be 320px wide and three size buttons there would each be
 * a 20px target. After a free resize the preset is null and the cycle restarts
 * at `small`, which is the only answer that is not arbitrary.
 */
export function cycleMiniTvPreset(canvas: Size = canvasSize()): void {
  const current = geometry().preset;
  const index = current ? PRESET_CYCLE.indexOf(current) : -1;
  const next = PRESET_CYCLE[(index + 1) % PRESET_CYCLE.length]!;
  setMiniTvPreset(next, canvas);
}

/**
 * Re-fit the frame to a canvas that has changed size.
 *
 * Called when the window is resized and when a sidebar opens or closes, both of
 * which change the canvas without the user touching the Mini TV. A cornered
 * frame follows its corner — that is what remembering the corner is *for* — and
 * a free-floating one is clamped back inside.
 *
 * Writes nothing when the result is identical, which is the common case: a
 * resize event fires continuously while a window edge is dragged, and this is
 * on the other end of it.
 */
export function reflowMiniTv(canvas: Size = canvasSize()): void {
  const current = geometry();
  const next: MiniTvGeometry = current.corner
    ? {
        ...cornerRect(
          current.corner,
          current.preset ? presetSize(current.preset, canvas) : current,
          canvas,
        ),
        corner: current.corner,
        preset: current.preset,
      }
    : { ...clampToCanvas(current, canvas), corner: null, preset: current.preset };

  if (
    next.x === current.x &&
    next.y === current.y &&
    next.width === current.width &&
    next.height === current.height
  ) {
    return;
  }
  commit(next);
}

/* ────────────────────────────────────────────────────────────────────
 * Fullscreen
 * ──────────────────────────────────────────────────────────────────── */

const [fullscreen, setFullscreenSignal] = createSignal(false);

export { fullscreen as minitvFullscreen };

/**
 * Deliberately not persisted.
 *
 * Launching into a fullscreen black rectangle with no video in it, because a
 * previous session happened to end that way, is a cold start that looks like a
 * crash. Fullscreen is a thing you are doing, not a thing you have configured.
 */
export function setMiniTvFullscreen(value: boolean): void {
  setFullscreenSignal(value);
}

export function toggleMiniTvFullscreen(): void {
  setFullscreenSignal((v) => !v);
}

/* ────────────────────────────────────────────────────────────────────
 * Playback state: remembered, and adopted
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The last playback state anybody reported, for any surface.
 *
 * A plain variable, not a signal, and that is the point: every surface reports
 * progress about once a second, and a signal would wake the component tree
 * sixty times a minute to redraw nothing. The only reader is
 * `adoptMiniTvPlayback`, which runs at a moment nobody is rendering.
 */
let lastPlayback: MiniTvPlaybackSnapshot | null = null;

/**
 * The last channel this window was given, surviving the channel being nulled.
 *
 * `releaseMiniTvToPipWindow` clears `channel` so this webview's player cannot
 * play, and an ungraceful return then arrives with no payload and nothing in
 * `channel` to fall back to. Without this, the one case that was singled out as
 * the one to get right — the PiP window closed without a goodbye — would be the
 * one case that resumes nothing.
 *
 * A signal, unlike `lastPlayback`, because it is also what the "playing in
 * Picture in Picture" card names: while the PiP window owns playback there is
 * no `channel` to read and the card still has to say which video went where.
 * Written three times per video, not once a second, so there is no churn to
 * avoid.
 */
const [lastChannel, setLastChannel] = createSignal<MiniTvChannel | null>(null);

/**
 * The video this window would resume, whether or not it is showing one.
 *
 * Deliberately **not** what decides whether the player exists — that is
 * `minitvChannel` and only `minitvChannel`. Read this for labels and for the
 * away card; reading it structurally would reintroduce the remount the whole
 * design is built to avoid.
 */
export { lastChannel as minitvLastChannel };

/** What the player was last told to start from. Read once, at creation. */
const [adoption, setAdoption] = createSignal<MiniTvPlaybackSnapshot | null>(null);

export { adoption as minitvAdoption };

/**
 * Report where playback has got to.
 *
 * Called at the points this window already has a reason to read the player —
 * before a pop-out, before a release — through `MiniTvPlayerApi.snapshot()`,
 * which is synchronous by the player's contract. There is deliberately **no
 * push and no timer**: an earlier draft of this file documented an
 * `onPlaybackState` prop the player does not have, and
 * `minitv-structure.test.ts` asserts `setInterval` appears nowhere, because a
 * ticker here would mean a store write a second for a number nobody reads.
 *
 * Stored for one purpose: Rust can hand this window playback with no payload,
 * because the PiP window was closed abruptly or crashed, and this is then the
 * only answer to "from where?". It is not used for anything the user can see.
 *
 * The cost of being pull-only is worth stating plainly: if the PiP window dies
 * without a word, the best this window can resume from is the last snapshot it
 * happened to take, which is the moment playback left — not where the PiP
 * window had got to. That is a worse resume than a push would have given and
 * still far better than silence.
 */
export function rememberMiniTvPlayback(snapshot: MiniTvPlaybackSnapshot): void {
  lastPlayback = snapshot;
}

/** For the handoff out, and for tests. */
export function lastKnownMiniTvPlayback(): MiniTvPlaybackSnapshot | null {
  return lastPlayback;
}

/* ────────────────────────────────────────────────────────────────────
 * Which surface is drawing the pixels
 * ──────────────────────────────────────────────────────────────────── */

const [surface, setSurfaceSignal] = createSignal<MiniTvSurface>('inline');

export { surface as minitvSurface };

/**
 * Record that the OS lifted our own `<video>` into its own PiP window.
 *
 * The element stays in this document and stays ours; only the pixels moved. So
 * the window must keep it **mounted, laid out and unhidden** — `display: none`,
 * `visibility: hidden` and detaching the subtree can all end native PiP in
 * WebKit, and ending it is precisely the failure this whole fallback exists
 * for. The window may still *resize* itself, which is safe: once the element is
 * lifted, its layout box is not what is being drawn.
 *
 * Only ever called from `onPresentationChange`, and only once the player has
 * *verified* the OS window actually appeared. WKWebView's
 * `webkitSetPresentationMode` can resolve and fire success with nothing
 * happening, and a window that trusted the call would swap a playing video for
 * a card saying it had moved somewhere it had not.
 */
export function setMiniTvSurface(mode: MiniTvSurface): void {
  setSurfaceSignal(mode);
}

/* ────────────────────────────────────────────────────────────────────
 * Opening and closing
 * ──────────────────────────────────────────────────────────────────── */

/** Why the Mini TV opened. Not shown to the user; logged, and asserted on. */
export type MiniTvOpenReason =
  /** The user asked for it — the link chooser, a panel's pop-out button. */
  | 'user'
  /** Native OS picture-in-picture was not available, or did not engage. */
  | 'pip-unavailable'
  /** The separate PiP window handed playback back. */
  | 'pip-returned';

export interface OpenMiniTvRequest {
  channel: MiniTvChannel;
  reason?: MiniTvOpenReason;
  /** Where to start. Omitted means the beginning. */
  snapshot?: MiniTvPlaybackSnapshot | null;
}

/**
 * Show a video in the Mini TV.
 *
 * Re-opening the video **already playing** does nothing at all. That is not an
 * optimisation: `minitvChannel` is the one signal the player's existence hangs
 * off, so writing an equal-but-new object into it would destroy the player and
 * recreate it, and a user who pressed "Watch in Mini TV" twice would have their
 * film restart. Identity is `sameMiniTvSource`, which mirrors the player's own
 * `sameSource` so the two cannot disagree about what "the same video" means.
 *
 * A *different* video reuses the same player element — Solid props are reactive
 * getters, so the player sees a new `source` without being recreated, and
 * reloading the media is its job (its own doc: "changing it to different media
 * reloads; the same media is a no-op"). Changing channel on a television does
 * not involve a new television.
 */
export function openMiniTv(request: OpenMiniTvRequest): void {
  const next = request.channel;
  const current = channel();
  if (current && sameMiniTvSource(current.source, next.source)) return;

  // Adoption first, channel second. The player reads `initial` once, at
  // creation, and creation is what setting the channel triggers — so a snapshot
  // written afterwards would arrive after the only moment anything reads it.
  setAdoption(request.snapshot ?? null);
  if (request.snapshot) lastPlayback = request.snapshot;

  // The frame may have been left somewhere no longer reachable — a different
  // screen last session, a sidebar opened since. Re-fit before it is seen
  // rather than after, so it never appears half off the canvas for one frame.
  reflowMiniTv();
  setSurfaceSignal('inline');
  setLastChannel(next);
  writeChannel(next);

  if (import.meta.env.DEV) {
    console.log(
      `[minitv] open (${request.reason ?? 'user'}) ${next.source.kind} → ${describe(next)}`,
    );
  }
}

/** A channel in one short string, for a log line. Never shown to the user. */
function describe(c: MiniTvChannel): string {
  return c.source.kind === 'embed'
    ? `${c.source.provider}:${c.source.videoId}`
    : c.source.url;
}

/**
 * Close it, and stop the sound.
 *
 * Setting the channel to null is what unmounts the player, and unmounting the
 * player is what stops playback — there is no "pause on close" path, because a
 * paused `<video>` that is still mounted is still holding a decoder and an
 * audio session, and "I closed it and it kept talking" is the complaint this
 * forecloses. The player's `onCleanup` routes through the same `teardown()`
 * that the ownership handshake uses, so unmounting is a complete release and
 * not a hope. This is the one place unmounting is correct; see the module doc
 * for why it is wrong everywhere else.
 *
 * Fullscreen is cleared too. A closed Mini TV that left the flag set would
 * reopen fullscreen on the next video for no reason the user could connect to
 * anything they did.
 */
export function closeMiniTv(): void {
  writeChannel(null);
  setAdoption(null);
  setFullscreenSignal(false);
  setSurfaceSignal('inline');
  setDragGeometry(null);
  // Forgotten on purpose, and this line is load-bearing. `minitvLastChannel` is
  // what an ownership event with no payload resumes from, and a user who closed
  // the Mini TV deliberately must not have it reappear because a PiP window
  // they had forgotten about was dismissed five minutes later.
  setLastChannel(null);
  lastPlayback = null;
}

/**
 * Try the same video again, from where it died.
 *
 * Offered only when the player's error says `retryable` — it sets that false
 * for failures that are properties of the build rather than of the moment, and
 * a retry button for those would be the dishonest version of this window.
 *
 * This **does** rebuild the player, by writing null and then the channel, and
 * that is correct here for the same reason it is correct in
 * `adoptMiniTvPlayback`: playback has already stopped, so there is nothing left
 * to preserve, and `openMiniTv`'s no-restart guard would otherwise make the
 * button do nothing at all. The last snapshot is passed back as the adoption
 * state, so a network error twenty minutes in resumes at twenty minutes rather
 * than at the opening titles.
 */
export function retryMiniTv(): void {
  const current = channel() ?? lastChannel();
  if (!current) return;
  if (import.meta.env.DEV) console.log('[minitv] retrying after an error');
  adoptMiniTvPlayback({ channel: current, snapshot: lastPlayback });
}

/* ────────────────────────────────────────────────────────────────────
 * The player's handle, and the seams the other surfaces use
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The live player's imperative handle, or null when no player exists.
 *
 * Registered from `onReady` and cleared on `onTeardown`. Two things need it and
 * neither can be done without it:
 *
 *  • **A synchronous snapshot at the instant of a click.** `snapshot()` is
 *    synchronous by the player's contract precisely so a pop-out captures a
 *    position that actually existed rather than one assembled across an
 *    `await`. Having the handle is what lets this window stop polling for
 *    progress altogether — there is no 1Hz timer anywhere in this feature.
 *  • **An awaitable teardown.** Rust transfers playback ownership only once the
 *    losing side confirms its resources are gone, and `teardown()` is the
 *    awaitable, idempotent half of that handshake.
 *
 * A plain variable rather than a signal: it changes once per player and nothing
 * renders from it.
 */
let playerApi: MiniTvPlayerApi | null = null;

/**
 * Hand the store the player's handle, or take it away.
 *
 * Called from `MiniTv.tsx` only. The null call matters as much as the other:
 * every method on the handle is documented safe after unmount, but a stale
 * handle would still let `popOutMiniTv` take a snapshot of a player that is
 * gone and hand the PiP window a position from the video before last.
 */
export function registerMiniTvPlayerApi(api: MiniTvPlayerApi | null): void {
  playerApi = api;
}

/** For tests, and for the one log line that names a position. */
export function miniTvPlayerApi(): MiniTvPlayerApi | null {
  return playerApi;
}

/**
 * The freshest playback state available, and remember it.
 *
 * The live handle when there is one — a snapshot taken now beats any stored
 * copy — and the last remembered snapshot otherwise. "Otherwise" is the case
 * that matters: it is what an ungraceful return from the PiP window resumes
 * from, when there is no player here to ask and no payload was sent.
 */
function currentSnapshot(): MiniTvPlaybackSnapshot | null {
  try {
    const live = playerApi?.snapshot() ?? null;
    if (live) lastPlayback = live;
  } catch (error) {
    // A handle that throws is a handle from a player mid-teardown. The stored
    // snapshot is then the better answer, and losing the position is not worth
    // an exception escaping into a click handler.
    if (import.meta.env.DEV) console.warn('[minitv] snapshot failed:', error);
  }
  return lastPlayback;
}

export interface MiniTvFallbackRequest {
  channel: MiniTvChannel;
  /**
   * Why native PiP is not being used. Logged in dev and asserted in tests; the
   * user is never shown it, because every value means the same thing to them —
   * the video is here instead of over there.
   *
   * The four are the player's own `PipFailure` plus `exited`: `unsupported`,
   * `rejected`, `unconfirmed` (the WKWebView case — the API took the call,
   * fired success, and no window appeared) and `exited` for a PiP window that
   * worked and was then dismissed.
   */
  reason: 'unsupported' | 'rejected' | 'unconfirmed' | 'exited';
  /** Where the OS player had got to, if it ever started. */
  snapshot?: MiniTvPlaybackSnapshot | null;
}

/**
 * The player asking this window to take over.
 *
 * The documented seam for "native OS picture-in-picture is unavailable or
 * silently declined". The player detects and *verifies* — `requestNativePip()`
 * returns `{ok: false, reason: 'unconfirmed'}` rather than believing WebKit's
 * success event — and when the OS window did not genuinely appear it calls
 * this instead of leaving the user with a success event and a blank screen.
 * One exported function, so the player never reaches into this store's signals.
 */
export function requestMiniTvFallback(request: MiniTvFallbackRequest): void {
  const snapshot = request.snapshot ?? lastPlayback;
  if (import.meta.env.DEV) {
    console.log(`[minitv] native pip fallback (${request.reason})`);
  }
  // Already showing this video inline: the fallback has nothing to do but say
  // so. Happens when the player inside this very window tried native PiP and
  // the OS declined — the pixels never left, and re-opening would be a restart.
  const current = channel();
  if (current && sameMiniTvSource(current.source, request.channel.source)) {
    setSurfaceSignal('inline');
    return;
  }
  openMiniTv({ channel: request.channel, reason: 'pip-unavailable', snapshot });
}

/** The payload the separate PiP window is handed when playback pops out. */
export interface MiniTvHandoff {
  channel: MiniTvChannel;
  /**
   * The state to resume from.
   *
   * The receiving window should pass `initialStateFromSnapshot(snapshot)` as
   * the player's `initial`, which is what makes hls.js fetch the fragment at
   * the resume point first instead of visibly restarting.
   */
  snapshot: MiniTvPlaybackSnapshot | null;
}

/** The DOM event `popOutMiniTv` dispatches. See its doc for why it is an event. */
export const MINITV_POPOUT_EVENT = 'astral:minitv-popout';

/**
 * Hand playback to the separate always-on-top PiP window.
 *
 * A DOM event rather than a direct call, because that is this codebase's
 * established way of crossing a module boundary that must not become an import
 * — `astral:read-agentic` does exactly the same thing for the UADP derive
 * pipeline, dispatched from the renderer and routed in `App.tsx`. The
 * alternative is for this store to import the PiP window's module, which would
 * make the Mini TV unopenable until that module exists and would couple two
 * features being written in parallel.
 *
 * The snapshot is taken **now**, from the live handle, not read from a stored
 * copy: between a 1Hz sample and a click the user can seek, and a resume
 * position that never existed is worse than one that is a second old. An
 * explicit `snapshot` argument wins over both, because the player's own
 * `onRequestPopOut` has already taken one at the instant of its click.
 *
 * This window does **not** tear its player down here. Rust is the referee and
 * transfers ownership only once the losing side confirms teardown; this window
 * is the losing side, and it finds out it has lost when Rust says so — through
 * `releaseMiniTvToPipWindow`. Stopping early would put a gap of silence into a
 * handoff that might yet fail.
 */
export function popOutMiniTv(snapshot?: MiniTvPlaybackSnapshot | null): MiniTvHandoff | null {
  const current = channel();
  if (!current) return null;
  if (snapshot) lastPlayback = snapshot;
  const handoff: MiniTvHandoff = { channel: current, snapshot: snapshot ?? currentSnapshot() };
  try {
    window.dispatchEvent(new CustomEvent(MINITV_POPOUT_EVENT, { detail: handoff }));
  } catch {
    // No DOM (a unit test). The payload is still returned, which is what the
    // caller and the test actually want.
  }
  return handoff;
}

/**
 * Rust says the PiP window owns playback now. Stand down.
 *
 * Ordered, and the order is the handshake:
 *
 *   1. Take a last snapshot while there is still a player to ask. After step 3
 *      there is nothing to ask, and this is what an ungraceful return resumes
 *      from.
 *   2. `teardown()`, awaited. This is the only way to be sure this webview's
 *      element is not decoding and not holding an audio session — the thing
 *      Rust is refereeing. Nulling the channel alone would *also* dispose it,
 *      via the player's `onCleanup`, but disposal is not awaitable and Rust
 *      needs a confirmation it can trust.
 *   3. Null the channel, so nothing can start again behind our back.
 *
 * The channel is kept in `minitvLastChannel`, so the window can draw "playing
 * in the floating window" with a way back, and so an ungraceful return has
 * something to resume.
 *
 * Returns a promise so `applyMiniTvOwner` can confirm to Rust only after the
 * teardown has actually finished.
 */
export async function releaseMiniTvToPipWindow(): Promise<void> {
  setSurfaceSignal('pip-window');
  currentSnapshot();
  const api = playerApi;
  if (api) {
    try {
      await api.teardown();
    } catch (error) {
      // Idempotent by contract, so a throw here means something unexpected.
      // Pressing on is still right: the channel is nulled next, which disposes
      // the player anyway, and refusing to release would leave Rust waiting
      // for a confirmation that is never coming.
      if (import.meta.env.DEV) console.warn('[minitv] teardown threw:', error);
    }
  }
  playerApi = null;
  writeChannel(null);
  setFullscreenSignal(false);
}

/**
 * Rust says this window owns playback. Play — payload or no payload.
 *
 * The ungraceful cases are the normal ones. The user closed the PiP window with
 * its own close button and the window went away before it could report
 * anything; or it crashed; or the ownership event raced the teardown. In all of
 * them `snapshot` is absent and the answer is the last one anybody reported,
 * which is what `rememberMiniTvPlayback` and `currentSnapshot` have been
 * keeping all along.
 *
 * `null` is returned only when there is genuinely nothing to adopt — no payload
 * and no video this window has ever shown. That is not a silent failure: it is
 * the correct outcome of being handed ownership of nothing, and it is logged.
 */
export function adoptMiniTvPlayback(handoff: {
  channel?: MiniTvChannel | null;
  snapshot?: MiniTvPlaybackSnapshot | null;
}): MiniTvChannel | null {
  const next = handoff.channel ?? channel() ?? lastChannel();
  if (!next) {
    if (import.meta.env.DEV) {
      console.warn('[minitv] handed playback with no channel to adopt');
    }
    setSurfaceSignal('inline');
    return null;
  }

  const snapshot = handoff.snapshot ?? lastPlayback;

  // Force a fresh creation even when it is the same video. This is the one
  // place that is correct: the player was torn down when ownership left, so
  // there is nothing to preserve, and `openMiniTv`'s same-video guard would
  // otherwise make the return trip a no-op — the PiP window would close and
  // nothing would come back.
  writeChannel(null);
  setAdoption(snapshot);
  if (snapshot) lastPlayback = snapshot;
  setLastChannel(next);
  reflowMiniTv();
  setSurfaceSignal('inline');
  writeChannel(next);

  if (import.meta.env.DEV) {
    const where = snapshot
      ? snapshot.live
        ? 'the live edge'
        : `${Math.round(snapshot.currentTime)}s`
      : 'the start';
    console.log(`[minitv] adopted playback → ${describe(next)} from ${where}`);
  }
  return next;
}

/* ────────────────────────────────────────────────────────────────────
 * The bridge to Rust's ownership arbitration
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The real protocol lives in `src-tauri/src/pip.rs` (the `Referee`). This
 * window hears two events from it, both addressed to the `main` webview:
 *
 *  - `playback:yield` `{ to, generation }`: the PiP window claimed playback
 *    while this one held it. Stop, then answer with `playback_yielded`.
 *  - `pip:closed`: the PiP window is gone, by any route. Rust has already
 *    handed ownership back to this window, so this is the cue to resume.
 *
 * There is no "request playback" command: bringing the video back is closing
 * the PiP window (`pip_close`), and Rust does the rest.
 */
export const PLAYBACK_YIELD_EVENT = 'playback:yield';
export const PIP_CLOSED_EVENT = 'pip:closed';

/** Payload of `PLAYBACK_YIELD_EVENT` (`pip::YieldRequest`). */
export interface PlaybackYieldPayload {
  to: 'main' | 'pip';
  generation: number;
}

/** One ownership decision, as `applyMiniTvOwner` consumes it. */
export interface MiniTvOwnerPayload {
  /**
   * Who may play.
   *
   *  • `main` — this window. Adopt, with the payload if there is one and from
   *    the last known position if there is not.
   *  • `pip`  — the separate always-on-top window. Tear down and confirm.
   *  • `none` — nobody. Both surfaces stop; nothing is destroyed beyond that.
   */
  owner: 'main' | 'pip' | 'none';
  /** The handoff, when the losing side managed a graceful one. Often absent. */
  channel?: MiniTvChannel | null;
  snapshot?: MiniTvPlaybackSnapshot | null;
  /** The yield generation to confirm to Rust once the teardown is done (`owner: 'pip'`). */
  generation?: number;
}

/**
 * Act on one ownership decision.
 *
 * Split out from the listener so it is a pure-ish function a test can drive
 * without a Tauri runtime — the listener is four lines of plumbing and the
 * judgement is here.
 *
 * Unknown `owner` values are ignored rather than defaulted. A future Rust build
 * growing a fourth state and this one guessing at it is worse than this one
 * doing nothing: doing nothing leaves the user watching the video they are
 * already watching.
 */
export function applyMiniTvOwner(payload: MiniTvOwnerPayload): void {
  switch (payload.owner) {
    case 'main':
      adoptMiniTvPlayback({
        channel: payload.channel ?? null,
        snapshot: payload.snapshot ?? null,
      });
      return;
    case 'pip':
      // Confirm only after the teardown has finished. Rust completes the
      // transfer on that confirmation, so sending it early would let the PiP
      // window start while this one is still decoding — two audio streams on
      // one video, which is the exact invariant Rust exists to hold. Failures
      // are swallowed inside `confirmYield`: the command may not exist in a
      // build where the PiP window has not landed, and a rejected confirm must
      // not leave this window stopped and silent about it.
      void releaseMiniTvToPipWindow().then(() => confirmYield(payload.generation));
      return;
    case 'none':
      setSurfaceSignal('inline');
      writeChannel(null);
      return;
    default:
      if (import.meta.env.DEV) {
        console.warn('[minitv] unknown playback owner:', payload.owner);
      }
  }
}

/**
 * "Bring it back here": close the PiP window.
 *
 * Rust returns ownership to this window when the PiP window is destroyed (on
 * every route out) and emits `pip:closed`, which `installMiniTvOwnershipBridge`
 * turns into `adoptMiniTvPlayback`. So the happy path here does nothing
 * visible by itself, and that is correct.
 *
 * Closing from here cannot leave the PiP playhead behind (only the PiP window
 * can write the handoff), so playback resumes from the last position this
 * window knew. The PiP window's own "pop back in" button keeps the exact one.
 *
 * When there is no Rust to ask (web mode) it adopts locally instead of doing
 * nothing, because a button that cannot work should not be drawn, and this one
 * is drawn.
 */
export async function requestMiniTvOwnership(): Promise<void> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('pip_close');
  } catch {
    adoptMiniTvPlayback({});
  }
}

/** Answer `playback:yield`: this window has stopped. Rust transfers on this. */
async function confirmYield(generation: number | undefined): Promise<void> {
  if (generation === undefined) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('playback_yielded', { surface: 'main', generation });
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn('[minitv] could not confirm teardown to Rust:', error);
    }
  }
}

/** The PiP window closed: resume, from the playhead it left behind if any. */
async function resumeAfterPipClosed(): Promise<void> {
  let snapshot: MiniTvPlaybackSnapshot | null = null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const { parseHandoff, isHandoffFresh } = await import('../lib/playback-handoff');
    const handoff = parseHandoff(await invoke<unknown>('pip_handoff_take'));
    if (handoff && isHandoffFresh(handoff)) snapshot = handoff.snapshot;
  } catch {
    // No handoff: resume from the last position this window knew.
  }
  applyMiniTvOwner({ owner: 'main', snapshot });
}

/**
 * Listen for ownership changes for the life of the app.
 *
 * Installed from `MiniTv.tsx`'s `onMount`, which runs once — the component is
 * permanently mounted and only its contents are conditional. Returns a teardown
 * for `onCleanup`, and a no-op one outside Tauri, where there is no Rust to
 * arbitrate and the in-canvas window is the only surface there is.
 */
export function installMiniTvOwnershipBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  let unlisten: (() => void) | null = null;

  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const stops = await Promise.all([
        listen<PlaybackYieldPayload>(PLAYBACK_YIELD_EVENT, (event) => {
          applyMiniTvOwner({ owner: 'pip', generation: event.payload.generation });
        }),
        listen(PIP_CLOSED_EVENT, () => {
          void resumeAfterPipClosed();
        }),
      ]);
      const stop = () => stops.forEach((fn) => fn());
      if (disposed) stop();
      else unlisten = stop;
    } catch {
      // Web mode, or a Tauri build without the PiP window. Nothing to listen
      // to and nothing broken: this window simply remains the only surface.
    }
  })();

  return () => {
    disposed = true;
    unlisten?.();
  };
}

/* ────────────────────────────────────────────────────────────────────
 * Test seam
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Put the store back to a cold start.
 *
 * Module-scope signals are shared by every test in a file, and the geometry one
 * is read from `localStorage` at import time, which is before any test has had
 * a chance to arrange one. Exported rather than reached for with internals so
 * the tests assert the same surface the app uses.
 */
export function resetMiniTvForTests(canvas: Size = canvasSize()): void {
  writeChannel(null);
  mountGeneration = 0;
  playerApi = null;
  setAdoption(null);
  setDragGeometry(null);
  setFullscreenSignal(false);
  setSurfaceSignal('inline');
  lastPlayback = null;
  setLastChannel(null);
  setGeometrySignal(defaultGeometry(canvas));
}
