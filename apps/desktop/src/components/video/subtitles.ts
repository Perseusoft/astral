/**
 * Subtitles from two places that must look like one menu.
 *
 * ## The two sources
 *
 * A WebVTT sidecar the caller hands us becomes a `<track>` element and shows
 * up in `video.textTracks`. An HLS subtitle rendition is declared by the
 * manifest, fetched by hls.js, and exposed as `hls.subtitleTracks` — hls.js
 * *also* creates `<track>` elements for them, which means naively listing
 * `video.textTracks` shows the HLS ones twice under slightly different names.
 *
 * So the menu is built from one list or the other, never both: when hls.js is
 * driving, its list is authoritative and switching goes through
 * `hls.subtitleTrack`; otherwise the element's own `textTracks` are the list
 * and switching goes through each track's `mode`. `mergeSubtitleMenus` encodes
 * that precedence and the de-duplication, because getting it wrong produces a
 * menu with "English", "English" and "en" in it and no way to tell which works.
 *
 * ## Off is -1
 *
 * Matching hls.js, which spells "no subtitles" as `subtitleTrack = -1`. The
 * native path has no equivalent number, so the same -1 is used and the
 * component translates it into setting every track's mode to `disabled`.
 */

/** No subtitles, in hls.js's numbering. */
export const SUBTITLES_OFF = -1;

export interface SubtitleOption {
  /** Index into the authoritative list, or `-1` for off. */
  id: number;
  /** What the row says. */
  label: string;
  /** BCP-47 tag when the source declared one. */
  lang?: string;
  /**
   * A forced-narrative track (`FORCED=YES`), which subtitles only the foreign
   * dialogue in an otherwise-English film. Flagged because selecting it by
   * accident looks like broken subtitles — most of the film has none.
   */
  forced?: boolean;
}

/** The fields read off an `hls.subtitleTracks` entry (`MediaPlaylist`). */
export interface HlsSubtitleTrackLike {
  name?: string;
  lang?: string;
  forced?: boolean;
  default?: boolean;
  /** hls.js reports `subtitles` and `closed-captions` through the same list. */
  type?: string;
}

/** The fields read off a `TextTrack`. */
export interface TextTrackLike {
  label?: string;
  language?: string;
  kind?: string;
  mode?: string;
}

/**
 * The HLS subtitle renditions, as menu rows.
 *
 * `closed-captions` entries are kept: CEA-608 captions muxed into the video
 * are a legitimate subtitle source and hls.js surfaces them here. Anything
 * with neither a name nor a language gets a positional label, because a blank
 * row is unselectable in practice.
 */
export function hlsSubtitleOptions(
  tracks: readonly HlsSubtitleTrackLike[] | null | undefined,
): SubtitleOption[] {
  if (!tracks) return [];
  return tracks.map((track, index) => ({
    id: index,
    label: trackLabel(track.name, track.lang, index),
    lang: track.lang,
    forced: track.forced === true,
  }));
}

/**
 * The element's own text tracks, as menu rows.
 *
 * Only `subtitles` and `captions` kinds. A `metadata` track carries ID3 or
 * chapter data and is not something a user picks; `descriptions` is audio
 * description text and would need a different control. Filtering here keeps
 * both out of the menu while preserving the index mapping, which is why the
 * original index travels in `id` rather than being renumbered.
 */
export function textTrackOptions(
  tracks: readonly TextTrackLike[] | null | undefined,
): SubtitleOption[] {
  if (!tracks) return [];
  const options: SubtitleOption[] = [];
  tracks.forEach((track, index) => {
    const kind = (track.kind ?? 'subtitles').toLowerCase();
    if (kind !== 'subtitles' && kind !== 'captions') return;
    options.push({
      id: index,
      label: trackLabel(track.label, track.language, index),
      lang: track.language,
    });
  });
  return options;
}

/**
 * One menu from both lists.
 *
 * hls.js wins when it has anything to say, because it owns the switch for its
 * own renditions and because it mirrors them into `textTracks` — taking the
 * element's list in that case would offer the same rendition twice and switch
 * only one of the copies. When hls.js has nothing (a `file` source, or a
 * manifest with no subtitle group), the element's tracks are all there is.
 */
export function mergeSubtitleMenus(
  hlsTracks: readonly HlsSubtitleTrackLike[] | null | undefined,
  elementTracks: readonly TextTrackLike[] | null | undefined,
): { options: SubtitleOption[]; via: 'hls' | 'element' | 'none' } {
  const fromHls = hlsSubtitleOptions(hlsTracks);
  if (fromHls.length > 0) return { options: fromHls, via: 'hls' };
  const fromElement = textTrackOptions(elementTracks);
  if (fromElement.length > 0) return { options: fromElement, via: 'element' };
  return { options: [], via: 'none' };
}

/** Is there anything to show? Gates the control's existence, not its enabled state. */
export function hasSubtitles(options: readonly SubtitleOption[]): boolean {
  return options.length > 0;
}

/**
 * Which track to turn on when the user presses `C` with none selected.
 *
 * Prefers a non-forced track in the UI language, then any non-forced track,
 * then whatever exists. A forced track is the last choice because turning it
 * on looks, nine times in ten, like subtitles that failed to appear.
 */
export function defaultSubtitleChoice(
  options: readonly SubtitleOption[],
  preferredLang?: string,
): number {
  if (options.length === 0) return SUBTITLES_OFF;
  const prefix = preferredLang?.slice(0, 2).toLowerCase();
  const unforced = options.filter((o) => !o.forced);
  const pool = unforced.length > 0 ? unforced : options;
  if (prefix) {
    const match = pool.find((o) => o.lang?.slice(0, 2).toLowerCase() === prefix);
    if (match) return match.id;
  }
  return pool[0]!.id;
}

/** Label for the currently selected row, for the button face. */
export function activeSubtitleLabel(
  options: readonly SubtitleOption[],
  selected: number,
  offLabel = 'Off',
): string {
  if (selected === SUBTITLES_OFF) return offLabel;
  return options.find((o) => o.id === selected)?.label ?? offLabel;
}

function trackLabel(name: string | undefined, lang: string | undefined, index: number): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  const tag = lang?.trim();
  if (tag) return tag.toUpperCase();
  return `Track ${index + 1}`;
}
