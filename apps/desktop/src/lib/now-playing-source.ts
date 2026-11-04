/**
 * Which source the top bar's now-playing pill shows.
 *
 * Rust's rule (`commands/streaming_media.rs`, "Which surface is active"): the
 * one that **last started playing audibly**. Rust enforces it by pausing the
 * loser, so the winner is normally also the one playing; the pill follows the
 * same order so it never names a source the media keys would not drive.
 *
 * `startedAt` is an ordering stamp, not a clock: larger is later, `0` is
 * "never started while we were watching" (a now-playing restored at boot that
 * is paused, say).
 */

export type NowPlayingSource = 'streaming' | 'local' | 'plugin';

export interface SourceCandidate {
  /** Is there anything to show at all? */
  present: boolean;
  playing: boolean;
  startedAt: number;
}

const ABSENT: SourceCandidate = { present: false, playing: false, startedAt: 0 };

/**
 * The third candidate is a local app **plugin** (docs/Astral_Plugins.md §7.1):
 * HomeFi playing in its own window. Its audio is not Astral's and Rust does not
 * referee it, so here it only decides **what the pill shows**, by the same rule
 * — its stamp comes from the same counter (`store/streaming-media.ts`
 * `nextMediaStamp`) as the other two, so "later" means the same thing for all
 * three. Ties (no start seen) go to a playing source, then to the in-app
 * player, then streaming, then the plugin: the order the pill had before each
 * newer source existed.
 */
export function pickNowPlayingSource(
  streaming: SourceCandidate,
  local: SourceCandidate,
  plugin: SourceCandidate = ABSENT,
): NowPlayingSource | null {
  const ranked = (
    [
      ['local', local],
      ['streaming', streaming],
      ['plugin', plugin],
    ] as const
  ).filter(([, c]) => c.present);
  if (ranked.length === 0) return null;
  let best = ranked[0];
  for (const entry of ranked.slice(1)) {
    const [, c] = entry;
    const [, b] = best;
    if (c.startedAt !== b.startedAt) {
      if (c.startedAt > b.startedAt) best = entry;
      continue;
    }
    if (c.playing && !b.playing) best = entry;
  }
  return best[0];
}
