/**
 * Playback state as a value, so a video can survive being recreated.
 *
 * ## Why this type exists
 *
 * True Picture-in-Picture in Astral is a second Tauri window, and a second
 * window is a second webview, which means a second `<video>` element. The
 * element cannot be moved between them — it can only be destroyed on one side
 * and built on the other. So "pop out" is not a reparent, it is a *handoff*:
 * snapshot what is playing, tear the first player down, build the second one
 * from the snapshot.
 *
 * That makes resumption a first-class input rather than something a caller
 * achieves by mounting and then seeking. A caller that mounts at zero and
 * seeks afterwards gets a visible restart, an audible blip of the opening
 * frames, and on HLS a wasted fragment fetch — and worse, it gets them
 * inconsistently, because whether the seek lands before the first frame
 * depends on how fast the manifest loaded.
 *
 * ## Why a snapshot and not a store
 *
 * The snapshot has to be coherent: the position, the rate and the level all
 * read at one instant. Anything that goes through a signal, an effect or an
 * event has already allowed the user to seek between two of the reads, and the
 * second window then starts at a position that never existed. So the snapshot
 * is taken synchronously off the live element, in one function, with no awaits
 * inside it.
 *
 * ## Why `preferredLevel` and not `level`
 *
 * The quality the *user* chose and the quality ABR resolved are different
 * numbers, and only the first should survive a handoff. Carrying the resolved
 * index would pin the new player to whatever rendition the old window's
 * bandwidth happened to support, permanently — the user asked for Auto and
 * would silently stop getting it.
 */

import { AUTO_LEVEL } from './quality';
import { SUBTITLES_OFF } from './subtitles';

/** Everything needed to rebuild a playing video somewhere else. */
export interface MiniTvPlaybackSnapshot {
  /** Position in seconds. `0` for a stream that never started. */
  currentTime: number;
  /** Was it paused at the instant of the snapshot? */
  paused: boolean;
  /** 0–1. */
  volume: number;
  muted: boolean;
  /** 1 is normal. */
  playbackRate: number;
  /**
   * The level the user selected, `-1` for auto — not the level ABR resolved.
   * `null` when the source has no levels (`file`, `embed`).
   */
  preferredLevel: number | null;
  /** Selected subtitle index, `-1` for off. `null` when there are none. */
  preferredSubtitle: number | null;
  /** Total length, or `null` while unknown / for a live stream. */
  duration: number | null;
  /** `true` when the manifest says live, so the receiver does not try to seek. */
  live: boolean;
  /**
   * When the snapshot was taken, from `Date.now()`.
   *
   * The receiving window needs this to decide whether to compensate for the
   * handoff gap. It deliberately does *not* compensate here: whether a
   * 300ms-stale position should be advanced depends on whether the stream kept
   * playing during the handoff, which only the handoff knows.
   */
  takenAt: number;
}

/** The subset of a `<video>` a snapshot reads. Keeps this testable. */
export interface MediaStateLike {
  currentTime?: number;
  paused?: boolean;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  duration?: number;
}

export interface SnapshotExtras {
  preferredLevel?: number | null;
  preferredSubtitle?: number | null;
  live?: boolean;
  now?: () => number;
}

/**
 * Read a coherent snapshot off a live element. Synchronous, by contract.
 *
 * Every field is defended, because this runs at the worst moment: the user
 * clicked "pop out", which they are as likely to do during a stall or before
 * metadata as not. `currentTime` is `NaN` on an element with no source,
 * `duration` is `NaN` before `loadedmetadata` and `Infinity` on a live stream,
 * and a snapshot carrying either would make the receiving player seek to
 * `NaN` — which silently does nothing on WebKit and throws on Chromium.
 */
export function snapshotPlayback(
  media: MediaStateLike | null | undefined,
  extras: SnapshotExtras = {},
): MiniTvPlaybackSnapshot {
  const now = extras.now ?? (() => Date.now());
  const rawDuration = media?.duration;
  const finiteDuration =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration
      : null;

  return {
    currentTime: finiteNumber(media?.currentTime, 0, 0),
    // Absent media is paused media: a snapshot of nothing must not tell the
    // receiver to start playing.
    paused: media?.paused ?? true,
    volume: clamp01(finiteNumber(media?.volume, 1, 0)),
    muted: media?.muted === true,
    playbackRate: finiteNumber(media?.playbackRate, 1, 0.0625),
    preferredLevel: extras.preferredLevel ?? null,
    preferredSubtitle: extras.preferredSubtitle ?? null,
    duration: finiteDuration,
    // `Infinity` duration is the platform's own way of saying live, so it
    // counts even when the caller did not pass the flag.
    live: extras.live === true || rawDuration === Number.POSITIVE_INFINITY,
    takenAt: now(),
  };
}

/**
 * The initial state a player should mount with.
 *
 * This is the receiving half of the handoff, and it is separate from the
 * snapshot type because the two carry different authority: a snapshot is a
 * measurement, an initial state is an instruction, and a caller is allowed to
 * build one by hand ("start this at 3:20, muted") without pretending to have
 * measured anything.
 */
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

/** Turn a snapshot into the instruction that reproduces it. */
export function initialStateFromSnapshot(
  snapshot: MiniTvPlaybackSnapshot,
): MiniTvInitialState {
  return {
    // A live stream has no meaningful position to resume at; seeking into one
    // lands wherever the sliding window happens to be and usually stalls.
    startAt: snapshot.live ? undefined : snapshot.currentTime,
    paused: snapshot.paused,
    volume: snapshot.volume,
    muted: snapshot.muted,
    playbackRate: snapshot.playbackRate,
    preferredLevel: snapshot.preferredLevel,
    preferredSubtitle: snapshot.preferredSubtitle,
  };
}

/**
 * Where a resume should actually land.
 *
 * Clamped away from the very end: resuming at `duration` fires `ended`
 * immediately and the second window opens on a finished video. Two seconds of
 * headroom is enough to be unambiguous and short enough not to feel like a
 * rewind.
 */
export const RESUME_END_GUARD_SECONDS = 2;

export function resumePosition(
  startAt: number | undefined,
  duration: number | null | undefined,
  live = false,
): number | null {
  if (live) return null;
  if (typeof startAt !== 'number' || !Number.isFinite(startAt) || startAt <= 0) return null;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    const max = Math.max(0, duration - RESUME_END_GUARD_SECONDS);
    if (startAt >= max) return max > 0 ? max : null;
  }
  return startAt;
}

/** Defaults filled in, so the component reads one shape and never branches. */
export function resolveInitialState(
  initial: MiniTvInitialState | undefined,
  fallback: { volume: number; muted: boolean; playbackRate: number },
): Required<Omit<MiniTvInitialState, 'preferredLevel' | 'preferredSubtitle'>> & {
  preferredLevel: number;
  preferredSubtitle: number;
} {
  return {
    startAt: Math.max(0, finiteNumber(initial?.startAt, 0, 0)),
    paused: initial?.paused ?? false,
    volume: clamp01(finiteNumber(initial?.volume, fallback.volume, 0)),
    muted: initial?.muted ?? fallback.muted,
    playbackRate: finiteNumber(initial?.playbackRate, fallback.playbackRate, 0.0625),
    preferredLevel: initial?.preferredLevel ?? AUTO_LEVEL,
    preferredSubtitle: initial?.preferredSubtitle ?? SUBTITLES_OFF,
  };
}

function finiteNumber(value: unknown, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) return fallback;
  return value;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
