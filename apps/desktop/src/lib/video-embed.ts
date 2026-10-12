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

import { embedUrl } from '../components/video/embed-providers';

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
 * The URL to put in a YouTube panel's iframe.
 *
 * ## Why this no longer builds the URL itself
 *
 * It used to do `` `${base}/${videoId}` ``. `video_embed_base` now returns a
 * *template* — `http://127.0.0.1:<port>/embed/{provider}/<token>` — because the
 * single-use token sits between the provider slug and the id, so no appendable
 * prefix can express the route. Concatenating against that template produces a
 * URL with a literal `{provider}` segment in it and a guaranteed 404 on an
 * origin nobody is looking at, which the user sees as a blank frame. One
 * builder, {@link embedUrl}, is what stops that happening twice.
 *
 * ## Why it no longer knows what a YouTube id looks like
 *
 * It used to carry `/^[A-Za-z0-9_-]{11}$/`. That was a second copy of a grammar
 * the Rust registry now owns and publishes per provider as anchored,
 * JS-compatible `id_patterns`, with a Rust test proving no pattern refuses an
 * id the route would serve. Two copies of a grammar is one copy that drifts,
 * and the drift here is invisible: an id the registry would serve and this
 * regex refused rendered as "this video cannot be played", which sends whoever
 * debugs it to look at the video.
 *
 * Validation is now the generic path-safety check inside {@link embedUrl} — no
 * slashes, no `..`, nothing percent-encoding would have to rescue — and the
 * authoritative per-provider check is Rust's, where the id is actually
 * interpolated into HTML. A genuinely bad id reaches a 404 on loopback, which
 * is legible in a way a silent `null` was not.
 */
export function youtubeEmbedUrl(base: string, videoId: string): string | null {
  return embedUrl(base, 'youtube', videoId);
}

/** Test seam: forget the cached base so the next call invokes again. */
export function resetVideoEmbedBase(): void {
  pending = null;
}
