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

describe('pickNowPlayingSource — a plugin is the third candidate (Astral_Plugins.md §7.1)', () => {
  it('is shown when it is the only one', () => {
    expect(pickNowPlayingSource(none, none, c(0, false))).toBe('plugin');
  });

  it('follows the same "later start wins" rule against both others', () => {
    expect(pickNowPlayingSource(c(2), c(3), c(5))).toBe('plugin');
    expect(pickNowPlayingSource(c(6), c(3), c(5))).toBe('streaming');
    expect(pickNowPlayingSource(none, c(7), c(5))).toBe('local');
    // A paused plugin that started later still keeps the pill: nobody paused it for Astral.
    expect(pickNowPlayingSource(c(2, false), none, c(5, false))).toBe('plugin');
  });

  it('with no observed start, a playing plugin beats paused Astral players, and loses every tie', () => {
    expect(pickNowPlayingSource(c(0, false), c(0, false), c(0, true))).toBe('plugin');
    expect(pickNowPlayingSource(c(0, false), none, c(0, false))).toBe('streaming');
    expect(pickNowPlayingSource(none, c(0, true), c(0, true))).toBe('local');
  });

  it('leaves the two-source answers exactly as they were', () => {
    expect(pickNowPlayingSource(c(5), c(3), none)).toBe('streaming');
    expect(pickNowPlayingSource(c(0, false), c(0, false), none)).toBe('local');
  });
});
