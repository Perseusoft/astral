import { invoke } from '@tauri-apps/api/core';

/**
 * Where a YouTube player may be framed from.
 *
 * Not from here. The app's own document is `tauri://localhost` on macOS, iOS and
 * Linux, and WebKit refuses to put a `Referer` header on any request made from a
 * document whose URL is not http(s) — under every value of `referrerpolicy`,
 * including `unsafe-url`. YouTube, in turn, refuses to play an embed that
 * arrives without one: `PLAYABILITY_ERROR_CODE_EMBEDDER_IDENTITY_MISSING_REFERRER`,
 * shown to the user as "Video player configuration error — Error 153". So the
 * iframe cannot point at YouTube directly; it points at a one-page document the
 * Rust side serves over loopback http, and *that* page frames YouTube.
 *
 * See `apps/desktop/src-tauri/src/embed.rs` for the measurements behind this.
 */

/** A YouTube video id: exactly eleven characters of the URL-safe alphabet. */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export const isYouTubeId = (candidate: string): boolean => YOUTUBE_ID.test(candidate);

let pending: Promise<string> | null = null;

/**
 * The base URL of the local embed origin, starting it on first use.
 *
 * Cached for the life of the window because the port and token are minted once
 * per run. A failure is *not* cached: binding a loopback port can fail for
 * reasons that go away (a port exhausted, a sandbox not yet ready), and the cost
 * of asking again is one IPC call the next time the user presses play.
 */
export function videoEmbedBase(): Promise<string> {
  pending ??= invoke<string>('video_embed_base').catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/**
 * The URL to put in the player iframe.
 *
 * Returns `null` for anything that is not a YouTube id rather than building a
 * URL the embed origin will 404 — the caller already has a "preview only" state
 * for a video it cannot play, and that is a better thing to show than a blank
 * frame.
 */
export function youtubeEmbedUrl(base: string, videoId: string): string | null {
  if (!isYouTubeId(videoId)) return null;
  return `${base}/${videoId}`;
}

/** Test seam: forget the cached base so the next call invokes again. */
export function resetVideoEmbedBase(): void {
  pending = null;
}
