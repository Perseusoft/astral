import { describe, expect, it } from 'vitest';
import {
  bufferedAhead,
  bufferedBars,
  formatTime,
  progressPercent,
  readBufferedSegments,
  seekTargetFromPointer,
  type TimeRangesLike,
} from './buffered';

/**
 * The seek bar's arithmetic.
 *
 * This is the half of the player that can be tested honestly without a
 * browser: `TimeRanges` in, drawable percentages out. What is NOT tested here
 * — and cannot be, in jsdom, which has no Media Source Extensions and no real
 * `HTMLMediaElement` — is that a live MSE buffer produces the ranges these
 * functions are fed. That boundary is deliberate: every input shape below is
 * one that a real buffer has been observed to produce (zero-width ranges,
 * touching ranges, ranges past `duration`), and the handling of each is what
 * is pinned down.
 */

/** A `TimeRanges` stand-in, which is all the spec surface we read. */
function ranges(...pairs: [number, number][]): TimeRangesLike {
  return {
    length: pairs.length,
    start: (i) => pairs[i]![0],
    end: (i) => pairs[i]![1],
  };
}

describe('readBufferedSegments', () => {
  it('reads every range, not just the first', () => {
    // A seek backwards leaves exactly this: the range you landed in and the
    // one you came from. A player that draws `buffered.end(0)` as "loaded"
    // is wrong here, which is the case that matters.
    expect(readBufferedSegments(ranges([0, 12], [48, 73]))).toEqual([
      { start: 0, end: 12 },
      { start: 48, end: 73 },
    ]);
  });

  it('merges ranges that touch, so the bar has no visible seam', () => {
    expect(readBufferedSegments(ranges([0, 10], [10, 20]))).toEqual([{ start: 0, end: 20 }]);
    // Within the epsilon: a demuxer's float dust, not a gap.
    expect(readBufferedSegments(ranges([0, 10], [10.03, 20]))).toEqual([{ start: 0, end: 20 }]);
  });

  it('keeps a gap wide enough to see', () => {
    expect(readBufferedSegments(ranges([0, 10], [11, 20]))).toHaveLength(2);
  });

  it('merges overlapping ranges rather than drawing them twice', () => {
    expect(readBufferedSegments(ranges([0, 15], [5, 25]))).toEqual([{ start: 0, end: 25 }]);
  });

  it('sorts ranges it was handed out of order', () => {
    expect(readBufferedSegments(ranges([40, 50], [0, 10]))).toEqual([
      { start: 0, end: 10 },
      { start: 40, end: 50 },
    ]);
  });

  it('drops zero-width and inverted ranges', () => {
    expect(readBufferedSegments(ranges([5, 5]))).toEqual([]);
    expect(readBufferedSegments(ranges([20, 10]))).toEqual([]);
  });

  it('drops NaN and Infinity instead of propagating them into the bar', () => {
    expect(readBufferedSegments(ranges([Number.NaN, 10]))).toEqual([]);
    expect(readBufferedSegments(ranges([0, Number.POSITIVE_INFINITY]))).toEqual([]);
  });

  it('clamps to the duration, because a fragment can overshoot it', () => {
    expect(readBufferedSegments(ranges([0, 30.4]), 30)).toEqual([{ start: 0, end: 30 }]);
  });

  it('clamps a negative start to zero', () => {
    expect(readBufferedSegments(ranges([-2, 10]))).toEqual([{ start: 0, end: 10 }]);
  });

  /**
   * The real race: `length` is read, the buffer is mutated by the appending
   * worker, and `start(i)` throws `INDEX_SIZE_ERR`. A throw here would take
   * down the render on a `timeupdate` during a loading stream.
   */
  it('survives an entry that throws mid-read', () => {
    const throwing: TimeRangesLike = {
      length: 3,
      start: (i) => {
        if (i === 1) throw new Error('INDEX_SIZE_ERR');
        return i === 0 ? 0 : 40;
      },
      end: (i) => (i === 0 ? 10 : 50),
    };
    expect(readBufferedSegments(throwing)).toEqual([
      { start: 0, end: 10 },
      { start: 40, end: 50 },
    ]);
  });

  it('is empty for an absent buffer and for a non-integer length', () => {
    expect(readBufferedSegments(null)).toEqual([]);
    expect(readBufferedSegments(undefined)).toEqual([]);
    expect(readBufferedSegments({ length: Number.NaN, start: () => 0, end: () => 1 })).toEqual([]);
  });
});

describe('bufferedBars', () => {
  it('lays segments out as percentages of the track', () => {
    expect(bufferedBars([{ start: 0, end: 25 }, { start: 50, end: 100 }], 100)).toEqual([
      { left: 0, width: 25 },
      { left: 50, width: 50 },
    ]);
  });

  /**
   * `NaN` before metadata and `Infinity` on a live stream are both states the
   * bar has to survive. Dividing by either yields `NaN` left/width, which
   * blanks the whole bar silently — the failure that looks like "the buffered
   * ranges feature does not work".
   */
  it('draws nothing rather than NaN when the duration is unusable', () => {
    for (const duration of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
      expect(bufferedBars([{ start: 0, end: 10 }], duration), `duration ${duration}`).toEqual([]);
    }
  });

  it('never lets a bar run past the end of the track', () => {
    const [bar] = bufferedBars([{ start: 90, end: 500 }], 100);
    expect(bar!.left + bar!.width).toBeLessThanOrEqual(100);
  });
});

describe('bufferedAhead', () => {
  const segments = [
    { start: 0, end: 30 },
    { start: 60, end: 90 },
  ];

  it('measures the continuous buffer in front of the playhead', () => {
    expect(bufferedAhead(segments, 10)).toBe(20);
    expect(bufferedAhead(segments, 70)).toBe(20);
  });

  /** This zero is what distinguishes "stalled" from "buffering comfortably". */
  it('is zero in a gap', () => {
    expect(bufferedAhead(segments, 45)).toBe(0);
  });

  it('counts a playhead on a boundary as inside the range it starts', () => {
    expect(bufferedAhead(segments, 60)).toBe(30);
  });

  it('is zero for a NaN playhead and for no buffer', () => {
    expect(bufferedAhead(segments, Number.NaN)).toBe(0);
    expect(bufferedAhead([], 5)).toBe(0);
  });
});

describe('progressPercent', () => {
  it('is the fraction of the way through', () => {
    expect(progressPercent(25, 100)).toBe(25);
  });

  it('is zero rather than NaN on an unknown duration', () => {
    expect(progressPercent(10, Number.NaN)).toBe(0);
    expect(progressPercent(10, Number.POSITIVE_INFINITY)).toBe(0);
    expect(progressPercent(Number.NaN, 100)).toBe(0);
  });

  it('clamps past the end', () => {
    expect(progressPercent(120, 100)).toBe(100);
  });
});

describe('seekTargetFromPointer', () => {
  const track = { left: 100, width: 200 };

  it('maps a pointer position onto the timeline', () => {
    expect(seekTargetFromPointer(200, track, 60)).toBe(30);
  });

  it('clamps a drag released outside the track', () => {
    expect(seekTargetFromPointer(0, track, 60)).toBe(0);
    expect(seekTargetFromPointer(9999, track, 60)).toBe(60);
  });

  it('refuses rather than dividing by a zero-width track mid-layout', () => {
    expect(seekTargetFromPointer(150, { left: 100, width: 0 }, 60)).toBeNull();
  });

  it('refuses on an unknown duration, which is how a live stream arrives', () => {
    expect(seekTargetFromPointer(200, track, Number.NaN)).toBeNull();
    expect(seekTargetFromPointer(200, track, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('formatTime', () => {
  it('drops the hour until there is one', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(9)).toBe('0:09');
    expect(formatTime(75)).toBe('1:15');
    expect(formatTime(3599)).toBe('59:59');
    expect(formatTime(3600)).toBe('1:00:00');
    expect(formatTime(7265)).toBe('2:01:05');
  });

  /** An em dash, not `0:00`: before metadata the length is unknown, and a
      zero would claim it is not. */
  it('says it does not know rather than printing a zero', () => {
    expect(formatTime(Number.NaN)).toBe('—:—');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('—:—');
    expect(formatTime(-1)).toBe('—:—');
  });
});
