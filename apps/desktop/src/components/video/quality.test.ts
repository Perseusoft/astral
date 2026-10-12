import { describe, expect, it } from 'vitest';
import {
  activeQualityLabel,
  AUTO_LEVEL,
  formatBitrate,
  hasQualityChoice,
  levelLabel,
  qualityOptions,
  type HlsLevelLike,
} from './quality';

/**
 * The quality menu is built from `hls.levels` and nowhere else.
 *
 * These levels are shaped like real `hls.js` `Level` objects: a `height` when
 * the playlist carried `RESOLUTION`, no `height` when it did not, two variants
 * at the same height when the publisher offered a bitrate choice. The hidden
 * cases are the ones worth pinning: a `file` source has no levels, native HLS
 * exposes none, and a single-variant manifest has one — all three must produce
 * *no menu*, not a menu with one dead row.
 */

const levels: HlsLevelLike[] = [
  { height: 360, width: 640, bitrate: 800_000 },
  { height: 1080, width: 1920, bitrate: 5_000_000 },
  { height: 720, width: 1280, bitrate: 2_400_000 },
];

describe('levelLabel', () => {
  it('prefers the height, because that is how users think about quality', () => {
    expect(levelLabel({ height: 1080, bitrate: 5_000_000 }, 0)).toBe('1080p');
    expect(levelLabel({ height: 2160 }, 0)).toBe('2160p');
  });

  it('falls back to the playlist NAME, then to the bitrate, then to the index', () => {
    expect(levelLabel({ name: 'HD' }, 0)).toBe('HD');
    expect(levelLabel({ bitrate: 2_400_000 }, 0)).toBe('2.4 Mbps');
    expect(levelLabel({ bitrate: 96_000 }, 0)).toBe('96 kbps');
    expect(levelLabel({}, 3)).toBe('Level 4');
  });

  it('ignores a zero height rather than labelling a level "0p"', () => {
    expect(levelLabel({ height: 0, bitrate: 800_000 }, 0)).toBe('800 kbps');
  });
});

describe('formatBitrate', () => {
  it('rounds hard, because nobody reads the third digit', () => {
    expect(formatBitrate(5_000_000)).toBe('5 Mbps');
    expect(formatBitrate(2_430_000)).toBe('2.4 Mbps');
    expect(formatBitrate(12_700_000)).toBe('13 Mbps');
    expect(formatBitrate(800_000)).toBe('800 kbps');
  });

  it('is empty for a bitrate that is not one', () => {
    expect(formatBitrate(0)).toBe('');
    expect(formatBitrate(Number.NaN)).toBe('');
  });
});

describe('qualityOptions', () => {
  it('puts auto first and the rest highest-first', () => {
    const options = qualityOptions(levels);
    expect(options.map((o) => o.label)).toEqual(['Auto', '1080p', '720p', '360p']);
    expect(options[0]!.level).toBe(AUTO_LEVEL);
  });

  /**
   * The `level` value is the index into `hls.levels`, NOT the position in the
   * sorted menu. Getting this wrong means clicking "1080p" selects 360p, which
   * is the single most likely bug in a sorted quality menu.
   */
  it('carries the original index, not the sorted position', () => {
    const options = qualityOptions(levels);
    expect(options.find((o) => o.label === '1080p')!.level).toBe(1);
    expect(options.find((o) => o.label === '720p')!.level).toBe(2);
    expect(options.find((o) => o.label === '360p')!.level).toBe(0);
  });

  it('keeps both variants at the same height and tells them apart by bitrate', () => {
    const options = qualityOptions([
      { height: 720, bitrate: 2_400_000 },
      { height: 720, bitrate: 4_000_000 },
    ]);
    expect(options).toHaveLength(3);
    // Higher bitrate first, and both annotated — without the detail the two
    // rows would be identical and the choice unusable.
    expect(options[1]).toEqual({ level: 1, label: '720p', detail: '4 Mbps' });
    expect(options[2]).toEqual({ level: 0, label: '720p', detail: '2.4 Mbps' });
  });

  it('leaves the common case as a clean one-word row', () => {
    expect(qualityOptions(levels)[1]!.detail).toBeUndefined();
  });

  it('is empty — no auto row either — when there are no levels', () => {
    expect(qualityOptions([])).toEqual([]);
    expect(qualityOptions(null)).toEqual([]);
    expect(qualityOptions(undefined)).toEqual([]);
  });

  it('uses the auto label it is given, so the menu can be translated', () => {
    expect(qualityOptions(levels, 'Automática')[0]!.label).toBe('Automática');
  });
});

describe('hasQualityChoice', () => {
  /**
   * The control's existence, in one function. One rendition plus auto is not a
   * choice, it is two names for the same bytes — and a dead dropdown is a
   * worse answer than no dropdown.
   */
  it('is false for every source that cannot offer a choice', () => {
    expect(hasQualityChoice([]), 'file source / native HLS').toBe(false);
    expect(hasQualityChoice([{ height: 720 }]), 'single-variant manifest').toBe(false);
    expect(hasQualityChoice(null), 'embed source').toBe(false);
    expect(hasQualityChoice(undefined)).toBe(false);
  });

  it('is true once there is more than one rendition', () => {
    expect(hasQualityChoice(levels)).toBe(true);
  });
});

describe('activeQualityLabel', () => {
  it('shows what auto resolved to, so a step down is visible without opening the menu', () => {
    expect(activeQualityLabel(levels, AUTO_LEVEL, 2)).toBe('Auto (720p)');
  });

  it('shows just the level when the user picked one', () => {
    expect(activeQualityLabel(levels, 1, 1)).toBe('1080p');
  });

  /** Before ABR settles, `hls.currentLevel` is -1, and guessing would be a lie. */
  it('omits the parenthetical before ABR has settled', () => {
    expect(activeQualityLabel(levels, AUTO_LEVEL, -1)).toBe('Auto');
  });

  it('falls back to auto for a level index that no longer exists', () => {
    // A live playlist can shrink its variant list mid-stream.
    expect(activeQualityLabel(levels, 9, -1)).toBe('Auto');
    expect(activeQualityLabel([], 3, 3)).toBe('Auto');
  });
});
