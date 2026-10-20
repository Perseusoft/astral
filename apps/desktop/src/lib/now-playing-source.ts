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

export type NowPlayingSource = 'streaming' | 'local';

export interface SourceCandidate {
  /** Is there anything to show at all? */
  present: boolean;
  playing: boolean;
  startedAt: number;
}

export function pickNowPlayingSource(
  streaming: SourceCandidate,
  local: SourceCandidate,
): NowPlayingSource | null {
  if (!streaming.present && !local.present) return null;
  if (!streaming.present) return 'local';
  if (!local.present) return 'streaming';
  if (streaming.startedAt !== local.startedAt) {
    return streaming.startedAt > local.startedAt ? 'streaming' : 'local';
  }
  // Neither has a start we saw (both 0). A playing one beats a paused one;
  // otherwise the in-app player keeps the pill, which is what it did before
  // streaming had a now-playing at all.
  if (streaming.playing !== local.playing) return streaming.playing ? 'streaming' : 'local';
  return 'local';
}
