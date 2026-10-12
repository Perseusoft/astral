// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampVolume,
  clearPlayerPrefs,
  DEFAULT_PLAYER_PREFS,
  formatRate,
  loadPlayerPrefs,
  nearestRate,
  nextRate,
  parsePlayerPrefs,
  PLAYBACK_RATES,
  savePlayerPrefs,
} from './player-prefs';

/**
 * Volume, mute and speed survive a restart; nothing else does.
 *
 * jsdom for `localStorage` — which is the only reason this file needs a DOM at
 * all. The round trip is tested for real rather than mocked, because the bug
 * this guards against is a value that serialises and then fails to come back
 * (a rate of 1.3 from an older build, a `volume` of `null` from a crash).
 */

beforeEach(() => {
  clearPlayerPrefs();
});

describe('parsePlayerPrefs', () => {
  it('reads a well-formed record', () => {
    expect(parsePlayerPrefs({ volume: 0.4, muted: true, playbackRate: 1.5 })).toEqual({
      volume: 0.4,
      muted: true,
      playbackRate: 1.5,
    });
  });

  it('parses the JSON string form, which is what storage hands back', () => {
    expect(parsePlayerPrefs('{"volume":0.25,"muted":false,"playbackRate":2}')).toEqual({
      volume: 0.25,
      muted: false,
      playbackRate: 2,
    });
  });

  /**
   * Each field falls back on its own: a corrupted volume must not cost the
   * user their playback speed.
   */
  it('falls back field by field', () => {
    expect(parsePlayerPrefs({ volume: 'loud', playbackRate: 1.5 })).toEqual({
      volume: DEFAULT_PLAYER_PREFS.volume,
      muted: false,
      playbackRate: 1.5,
    });
  });

  it('survives every shape of garbage', () => {
    for (const bad of [null, undefined, 42, '', 'not json', '[]', [], true]) {
      expect(parsePlayerPrefs(bad), JSON.stringify(bad)).toMatchObject({
        volume: expect.any(Number),
        muted: expect.any(Boolean),
        playbackRate: expect.any(Number),
      });
    }
  });

  /**
   * Muted with a non-zero volume is a real state — the user muted without
   * losing their level — so the two must not be reconciled.
   */
  it('keeps mute and volume independent', () => {
    expect(parsePlayerPrefs({ volume: 0.8, muted: true })).toEqual({
      volume: 0.8,
      muted: true,
      playbackRate: 1,
    });
  });

  it('ignores extra keys a future version might add', () => {
    expect(parsePlayerPrefs({ volume: 0.5, theatreMode: true })).toEqual({
      volume: 0.5,
      muted: false,
      playbackRate: 1,
    });
  });
});

describe('clampVolume', () => {
  it('clamps to 0–1 and rounds to three places', () => {
    expect(clampVolume(1.8)).toBe(1);
    expect(clampVolume(-3)).toBe(0);
    expect(clampVolume(0.15000000000000002)).toBe(0.15);
  });

  it('falls back for a non-number', () => {
    expect(clampVolume('0.5')).toBe(DEFAULT_PLAYER_PREFS.volume);
    expect(clampVolume(Number.NaN)).toBe(DEFAULT_PLAYER_PREFS.volume);
  });
});

describe('nearestRate', () => {
  /** Snapped, not reset: a 1.3 from an older build should become the 1.25 the
      user can see selected, not silently lose their intent. */
  it('snaps an off-menu rate onto the nearest row', () => {
    expect(nearestRate(1.3)).toBe(1.25);
    expect(nearestRate(1.6)).toBe(1.5);
    expect(nearestRate(0.6)).toBe(0.5);
  });

  it('keeps an on-menu rate exactly', () => {
    for (const rate of PLAYBACK_RATES) expect(nearestRate(rate)).toBe(rate);
  });

  /** `playbackRate = 0` pauses the element in a way the pause button cannot
      undo, and a negative rate throws. */
  it('resets rather than snapping an out-of-range rate', () => {
    expect(nearestRate(0)).toBe(1);
    expect(nearestRate(-2)).toBe(1);
    expect(nearestRate(16)).toBe(1);
    expect(nearestRate(0.1)).toBe(1);
  });

  it('resets for a non-number', () => {
    expect(nearestRate('fast')).toBe(1);
    expect(nearestRate(Number.NaN)).toBe(1);
    expect(nearestRate(undefined)).toBe(1);
  });
});

describe('load / save', () => {
  it('round-trips through storage', () => {
    savePlayerPrefs({ volume: 0.3, muted: true, playbackRate: 1.75 });
    expect(loadPlayerPrefs()).toEqual({ volume: 0.3, muted: true, playbackRate: 1.75 });
  });

  it('normalises on the way in, so storage never holds an unusable value', () => {
    savePlayerPrefs({ volume: 99, muted: false, playbackRate: 1.3 });
    expect(loadPlayerPrefs()).toEqual({ volume: 1, muted: false, playbackRate: 1.25 });
  });

  it('returns the defaults when nothing has been stored', () => {
    expect(loadPlayerPrefs()).toEqual(DEFAULT_PLAYER_PREFS);
  });

  it('returns the defaults for a corrupted entry rather than throwing', () => {
    localStorage.setItem('astral:minitv-player', '{broken');
    expect(loadPlayerPrefs()).toEqual(DEFAULT_PLAYER_PREFS);
  });

  /**
   * `localStorage` throws outright in a webview with storage disabled, and a
   * throw inside a render kills the panel. Neither read nor write may propagate.
   */
  it('survives storage that throws on every access', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    try {
      expect(loadPlayerPrefs()).toEqual(DEFAULT_PLAYER_PREFS);
      expect(() => savePlayerPrefs({ volume: 0.5, muted: false, playbackRate: 1 })).not.toThrow();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});

describe('nextRate', () => {
  it('cycles through the menu and wraps', () => {
    expect(nextRate(1)).toBe(1.25);
    expect(nextRate(2)).toBe(0.5);
  });

  it('snaps an off-menu rate before stepping', () => {
    expect(nextRate(1.3)).toBe(1.5);
  });
});

describe('formatRate', () => {
  it('reads as a multiplier', () => {
    expect(formatRate(1)).toBe('1×');
    expect(formatRate(1.5)).toBe('1.5×');
    expect(formatRate(0.75)).toBe('0.75×');
  });
});
