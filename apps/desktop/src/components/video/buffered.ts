/**
 * Turning `video.buffered` into something a seek bar can draw.
 *
 * ## Why this is not one line
 *
 * `HTMLMediaElement.buffered` is a `TimeRanges`, which is a list and not a
 * number. A player that draws only `currentTime / duration` tells the user
 * where they are and nothing about whether the next five seconds exist yet —
 * so a stall looks like a bug instead of a download. And the list really is a
 * list: seek backwards in an HLS stream and you get two disjoint ranges, the
 * one you came from and the one you landed in. Drawing `buffered.end(0)` as
 * "how much is loaded" is wrong in exactly the case the user needs it to be
 * right.
 *
 * ## What the spec does not promise
 *
 * `TimeRanges` is normalised and ordered per spec, but the values arriving
 * from a live MSE buffer are floats produced by a demuxer, and in practice
 * they can be equal (a zero-width range), can touch (`end(0) === start(1)`,
 * two ranges that are visually one), and can exceed `duration` by a fragment's
 * rounding. Every one of those renders as a seam or an overflowing bar, so
 * this module merges, clamps and drops rather than trusting the input.
 *
 * All of it is arithmetic on plain numbers, so it is tested without a DOM —
 * which matters, because jsdom has no media element worth the name.
 */

/** The shape of `TimeRanges`, narrowed to what we read. */
export interface TimeRangesLike {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

/** A contiguous span of buffered media, in seconds. */
export interface BufferedSegment {
  start: number;
  end: number;
}

/** A span to paint, as percentages of the track's width. */
export interface BufferedBar {
  /** Distance from the left edge, 0–100. */
  left: number;
  /** Width, 0–100, never pushing `left + width` past 100. */
  width: number;
}

/**
 * Ranges that touch within this many seconds are drawn as one.
 *
 * Below a sixteenth of a second there is no gap a user can see, and a 1px
 * seam in the bar reads as a rendering fault rather than as information.
 */
const MERGE_EPSILON = 0.0625;

/**
 * Read a `TimeRanges` into a sorted, merged, finite list of segments.
 *
 * Accessing `start(i)`/`end(i)` can throw `INDEX_SIZE_ERR` if the buffer is
 * mutated between reading `length` and reading the entries — which is a real
 * race when the call is driven by `timeupdate` on a loading stream. A throw
 * here would take down the render, so each entry is read defensively and a bad
 * one is skipped: a seek bar missing one range for one frame is invisible, an
 * exception is not.
 */
export function readBufferedSegments(
  ranges: TimeRangesLike | null | undefined,
  duration?: number,
): BufferedSegment[] {
  if (!ranges) return [];
  const limit = Number.isFinite(duration) && (duration as number) > 0 ? (duration as number) : null;

  const raw: BufferedSegment[] = [];
  const count = Number.isFinite(ranges.length) ? Math.max(0, Math.floor(ranges.length)) : 0;
  for (let i = 0; i < count; i++) {
    let start: number;
    let end: number;
    try {
      start = ranges.start(i);
      end = ranges.end(i);
    } catch {
      continue;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    start = Math.max(0, start);
    end = limit === null ? end : Math.min(end, limit);
    // A zero-width or inverted range carries no information and would draw as
    // a stray pixel.
    if (end - start <= 0) continue;
    raw.push({ start, end });
  }

  raw.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: BufferedSegment[] = [];
  for (const segment of raw) {
    const last = merged[merged.length - 1];
    if (last && segment.start - last.end <= MERGE_EPSILON) {
      last.end = Math.max(last.end, segment.end);
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

/**
 * Lay segments out across a track of known duration.
 *
 * Returns an empty list when the duration is unusable — `NaN` before metadata
 * arrives, `Infinity` on a live stream. Both are states the seek bar has to
 * survive, and dividing by either produces `NaN` left/width values that
 * silently blank the whole bar.
 */
export function bufferedBars(
  segments: readonly BufferedSegment[],
  duration: number,
): BufferedBar[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const bars: BufferedBar[] = [];
  for (const segment of segments) {
    const left = clampPercent((segment.start / duration) * 100);
    const right = clampPercent((segment.end / duration) * 100);
    const width = right - left;
    if (width <= 0) continue;
    bars.push({ left, width });
  }
  return bars;
}

/**
 * How many seconds of continuous media sit ahead of the playhead.
 *
 * This is the number that distinguishes "buffering" from "stalled with plenty
 * of buffer", which are different bugs and deserve different words on screen.
 * A playhead sitting exactly on a boundary counts as inside the range it is
 * starting, which is what the decoder does too.
 */
export function bufferedAhead(
  segments: readonly BufferedSegment[],
  currentTime: number,
): number {
  if (!Number.isFinite(currentTime)) return 0;
  for (const segment of segments) {
    if (currentTime >= segment.start && currentTime <= segment.end) {
      return Math.max(0, segment.end - currentTime);
    }
  }
  return 0;
}

/** Fraction of the track the playhead sits at, 0–100, safe on every duration. */
export function progressPercent(currentTime: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(currentTime)) return 0;
  return clampPercent((currentTime / duration) * 100);
}

/**
 * Where on the timeline a pointer at `clientX` is asking to go.
 *
 * Returns seconds, clamped into the media. Lives here rather than in the
 * component so the off-by-one cases (a drag released outside the track, a
 * zero-width track during layout) are tested as arithmetic.
 */
export function seekTargetFromPointer(
  clientX: number,
  track: { left: number; width: number },
  duration: number,
): number | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  if (!Number.isFinite(clientX) || !(track.width > 0)) return null;
  const ratio = Math.min(1, Math.max(0, (clientX - track.left) / track.width));
  return ratio * duration;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/**
 * `h:mm:ss` / `m:ss`, or an em dash while the duration is unknown.
 *
 * An em dash and not `0:00`: before metadata arrives the player does not know
 * the length, and printing a zero claims it does.
 */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—:—';
  const total = Math.floor(seconds);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
