import { describe, expect, it } from 'vitest';

import { pickNowPlayingSource, type SourceCandidate } from './now-playing-source';

const none: SourceCandidate = { present: false, playing: false, startedAt: 0 };
const c = (startedAt: number, playing = true): SourceCandidate => ({ present: true, playing, startedAt });

describe('pickNowPlayingSource — the last to start with sound wins, as in Rust', () => {
  it('shows nothing when there is nothing', () => {
    expect(pickNowPlayingSource(none, none)).toBeNull();
  });

  it('shows the only source there is, playing or not', () => {
    expect(pickNowPlayingSource(c(0, false), none)).toBe('streaming');
    expect(pickNowPlayingSource(none, c(0, false))).toBe('local');
  });

  it('follows the later start, even when that source is now paused', () => {
    expect(pickNowPlayingSource(c(5), c(3))).toBe('streaming');
    expect(pickNowPlayingSource(c(3), c(5))).toBe('local');
    // Rust paused the loser; the winner being paused afterwards does not hand the pill back.
    expect(pickNowPlayingSource(c(5, false), c(3, false))).toBe('streaming');
  });

  it('with no observed start, prefers the playing one, then the in-app player', () => {
    expect(pickNowPlayingSource(c(0, true), c(0, false))).toBe('streaming');
    expect(pickNowPlayingSource(c(0, false), c(0, true))).toBe('local');
    expect(pickNowPlayingSource(c(0, false), c(0, false))).toBe('local');
  });
});
