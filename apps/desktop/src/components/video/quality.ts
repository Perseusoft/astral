/**
 * The quality menu, built from what the manifest actually offers.
 *
 * ## Why there is no fixed list of resolutions
 *
 * A player with a hardcoded 1080p/720p/480p menu is lying about two things: it
 * offers renditions the stream does not have, and it hides the ones it does
 * (1440p, a 240p audio-led fallback, two 720p variants at different bitrates).
 * The list comes from `hls.levels` and nowhere else.
 *
 * This matters for the control's *existence* too. A `file` source has exactly
 * one rendition and an `embed` source is someone else's player — in both cases
 * the menu has nothing to say, so the Mini TV does not render it at all rather
 * than rendering a dead dropdown with one entry. `hasQualityChoice` is that
 * decision, in one place.
 *
 * ## Auto is a level, numbered -1
 *
 * hls.js spells "let ABR decide" as `currentLevel = -1`, and that is carried
 * through rather than modelled separately, so the menu is a flat list and the
 * selected item is always one value. The wrinkle is that while auto is active
 * the user still wants to know *what* it picked, which is a second number
 * (`hls.currentLevel` reads back the resolved index). `activeQualityLabel`
 * composes the two into "Auto (1080p)".
 */

/** The auto level, as hls.js numbers it. */
export const AUTO_LEVEL = -1;

/** The fields we read off an `hls.levels` entry. */
export interface HlsLevelLike {
  height?: number;
  width?: number;
  bitrate?: number;
  /** hls.js fills this from the playlist's `NAME` attribute when present. */
  name?: string;
}

export interface QualityOption {
  /** Value for `hls.currentLevel`. `-1` is auto. */
  level: number;
  /** Primary label: `Auto`, `1080p`, `2.4 Mbps`. */
  label: string;
  /** Secondary detail for the row, e.g. the bitrate under a resolution. */
  detail?: string;
}

/**
 * Human label for one rendition.
 *
 * Height first because that is the number users think in. Bitrate only when
 * there is no height — an audio-only rendition, or a playlist that omits
 * `RESOLUTION`. The index is the last resort and it is still better than a
 * blank row.
 */
export function levelLabel(level: HlsLevelLike, index: number): string {
  if (typeof level.height === 'number' && level.height > 0) {
    return `${Math.round(level.height)}p`;
  }
  if (typeof level.name === 'string' && level.name.trim()) {
    return level.name.trim();
  }
  if (typeof level.bitrate === 'number' && level.bitrate > 0) {
    return formatBitrate(level.bitrate);
  }
  return `Level ${index + 1}`;
}

/** `2.4 Mbps` / `800 kbps`. Rounded hard: nobody reads the third digit. */
export function formatBitrate(bitsPerSecond: number): string {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) return '';
  if (bitsPerSecond >= 1_000_000) {
    const mbps = bitsPerSecond / 1_000_000;
    return `${mbps >= 10 ? Math.round(mbps) : Math.round(mbps * 10) / 10} Mbps`;
  }
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}

/**
 * The menu, highest first, with auto on top.
 *
 * Descending because that is the order every player uses and the order the
 * list reads in. Two renditions at the same height are both kept and
 * disambiguated by bitrate in the detail line — collapsing them would hide a
 * choice the publisher deliberately offered.
 *
 * `autoLabel` is injected rather than imported from i18n so this module stays
 * pure and testable; the component passes `t('video.quality.auto')`.
 */
export function qualityOptions(
  levels: readonly HlsLevelLike[] | null | undefined,
  autoLabel = 'Auto',
): QualityOption[] {
  if (!levels || levels.length === 0) return [];

  const entries = levels.map((level, index) => ({ level, index }));
  entries.sort((a, b) => {
    const heightDelta = (b.level.height ?? 0) - (a.level.height ?? 0);
    if (heightDelta !== 0) return heightDelta;
    const bitrateDelta = (b.level.bitrate ?? 0) - (a.level.bitrate ?? 0);
    if (bitrateDelta !== 0) return bitrateDelta;
    return a.index - b.index;
  });

  // Only annotate with bitrate where the resolution alone is ambiguous, so the
  // common case stays a clean one-word row.
  const heightCounts = new Map<number, number>();
  for (const { level } of entries) {
    const key = level.height ?? 0;
    heightCounts.set(key, (heightCounts.get(key) ?? 0) + 1);
  }

  const options: QualityOption[] = [{ level: AUTO_LEVEL, label: autoLabel }];
  for (const { level, index } of entries) {
    const label = levelLabel(level, index);
    const ambiguous = (heightCounts.get(level.height ?? 0) ?? 0) > 1;
    const detail =
      ambiguous && typeof level.bitrate === 'number' ? formatBitrate(level.bitrate) : undefined;
    options.push({ level: index, label, detail });
  }
  return options;
}

/**
 * Is there a real choice to make?
 *
 * One rendition plus auto is not a choice, it is two names for the same bytes.
 * The menu is hidden in that case, which is also every `file` source and every
 * HLS stream with a single variant.
 */
export function hasQualityChoice(levels: readonly HlsLevelLike[] | null | undefined): boolean {
  return !!levels && levels.length > 1;
}

/**
 * What the quality button says.
 *
 * While auto is on, the resolved level is shown in parentheses so the user can
 * see the stream step down without having to open the menu — the thing they
 * actually want to know when the picture softens. `resolvedLevel` is
 * `hls.currentLevel`, which reads back the index ABR settled on; `-1` there
 * means it has not settled yet, and then the parenthetical is omitted rather
 * than guessed.
 */
export function activeQualityLabel(
  levels: readonly HlsLevelLike[] | null | undefined,
  selectedLevel: number,
  resolvedLevel: number,
  autoLabel = 'Auto',
): string {
  if (!levels || levels.length === 0) return autoLabel;
  if (selectedLevel !== AUTO_LEVEL) {
    const level = levels[selectedLevel];
    return level ? levelLabel(level, selectedLevel) : autoLabel;
  }
  const resolved = resolvedLevel >= 0 ? levels[resolvedLevel] : undefined;
  return resolved ? `${autoLabel} (${levelLabel(resolved, resolvedLevel)})` : autoLabel;
}
