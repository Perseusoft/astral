/**
 * Is this link a video, and what kind.
 *
 * ## Why the question is asked here and not in the chooser
 *
 * `feat/links-open-inside-astral` established that a click on a link raises a
 * chooser — "read it in Astral" / "open in browser mode" — and that the
 * *decision* lives in `lib/link-open.ts` as arithmetic while the *doing* lives
 * in `lib/link-router.ts`. A third card, "watch it in the Mini TV", only makes
 * sense for a link that is actually playable, so the chooser needs a predicate.
 * Putting that predicate in the component would make the one interesting part
 * of it — which URL shapes count — untestable, and URL shapes are where every
 * mistake in this kind of code is.
 *
 * So: a pure function, a table of patterns, and a test per row. No DOM, no
 * network, no guessing from the page content. A URL that does not match is not
 * offered, which is the right failure: a "Watch in Mini TV" card on a news
 * article would open a black frame, and this project has eleven logged
 * instances of a control that looked live and did nothing.
 *
 * ## What this deliberately does not try to be
 *
 * Not a provider registry. It recognises the handful of URL shapes that are
 * unambiguously a single piece of video and says which of the player's three
 * transports can take them. Anything richer — a provider's API, its quality
 * ladder, its auth, its live-vs-VOD distinction — belongs to whatever registry
 * grows next to the player, and when one exists this table is what it replaces.
 * The shape of the answer, `MiniTvSource`, is the contract either way.
 *
 * ## The provider names here are slugs, and that is load-bearing
 *
 * `EmbedSource.provider` is the key into the table Rust serves to the player
 * (`video_embed_providers`) and it becomes a path segment on the loopback embed
 * origin. So it is `'youtube'`, never `'YouTube'`: a display name here produces
 * a 404 on an origin nobody is looking at, and the user sees a blank frame with
 * no error. The tests assert the spelling for that reason and not for tidiness.
 *
 * ## Why `embed` wins for the big providers
 *
 * YouTube, Vimeo, Twitch and Dailymotion all serve their media behind signed,
 * short-lived, frequently-changing URLs and all of them consider extracting
 * those a violation. The iframe is not a shortcut around doing it properly; it
 * *is* doing it properly. The cost is that an embed's playback state is the
 * provider's, which is why `MiniTvPlaybackState` for an `embed` source is
 * documented as best-effort.
 */

import type { MiniTvChannel } from './minitv-player-contract';

/** A YouTube video id: exactly eleven characters of the URL-safe alphabet. */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Paths on twitch.tv that are not a channel.
 *
 * A bare `twitch.tv/<something>` is a channel, which is the most common way
 * anyone links a live stream — and also the shape of every settings, directory
 * and marketing page on the site. Without this list, "Watch in Mini TV" would
 * be offered for `twitch.tv/directory/game/Chess` and open a frame showing a
 * grid of thumbnails. The list is short on purpose: a missed entry costs one
 * wrong offer the user can dismiss, while an over-broad entry costs a real
 * channel its card, and the first of those is the cheaper mistake.
 */
const TWITCH_NON_CHANNEL = new Set([
  'directory',
  'downloads',
  'jobs',
  'p',
  'products',
  'settings',
  'subscriptions',
  'turbo',
  'videos',
  'wallet',
]);

/**
 * Extensions a `<video>` element can take on its own.
 *
 * The same list as the player's `classifySourceUrl`, including `.ogg` and the
 * `.m3u` alias for HLS below. Kept in step deliberately: a URL this file calls
 * playable and the player then cannot classify would be a card that opens a
 * frame which immediately errors, and the two lists disagreeing is the only way
 * that can happen.
 */
const FILE_EXTENSIONS = ['.mp4', '.m4v', '.webm', '.ogv', '.ogg', '.mov'];

function pathSegments(u: URL): string[] {
  return u.pathname.split('/').filter(Boolean);
}

/** `example.com`, with the `www.` that nobody means removed. */
function host(u: URL): string {
  return u.hostname.replace(/^www\./, '').toLowerCase();
}

/**
 * Extra context the caller may already have — a card's title, a thumbnail.
 *
 * No duration: the player reads that off the media, and a UADP card's
 * `duration_seconds` is metadata that is often rounded and sometimes wrong. A
 * seek bar built on it would disagree with the video it is scrubbing.
 */
export interface MiniTvChannelHints {
  title?: string | undefined;
  posterUrl?: string | undefined;
}

/**
 * What the Mini TV would play for this URL, or `null` if it would play nothing.
 *
 * `null` is the answer for every page that merely *contains* video, including a
 * YouTube channel page and a news article with an embedded clip. Finding the
 * media inside an arbitrary page is a scrape, it needs the page fetched, and it
 * belongs to the UADP derive pipeline that already runs behind "read it in
 * Astral" — not to a predicate a chooser calls synchronously while the user
 * waits with a finger on the mouse.
 */
export function playableChannel(url: string, hints: MiniTvChannelHints = {}): MiniTvChannel | null {
  const raw = (url ?? '').trim();
  if (!raw) return null;

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  // Only the two schemes a player can be pointed at. `file:` is excluded on
  // purpose: a local path arrives through a file picker with a permission the
  // user granted, not through a link somebody put on a page.
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

  const h = host(u);
  const segments = pathSegments(u);

  const title = hints.title?.trim() || undefined;
  const poster = hints.posterUrl?.trim() || undefined;

  /** An embed, by provider slug and the provider's own video id. */
  const embed = (provider: string, videoId: string): MiniTvChannel => ({
    source: { kind: 'embed', provider, videoId, ...(title ? { title } : {}) },
    pageUrl: raw,
  });

  /** Direct media, where the URL *is* the stream. */
  const media = (kind: 'hls' | 'file'): MiniTvChannel => ({
    source: {
      kind,
      url: raw,
      ...(title ? { title } : {}),
      ...(poster ? { poster } : {}),
    },
    pageUrl: raw,
  });

  /* ── YouTube ───────────────────────────────────────────────────────────── */
  // Four shapes, all of which people paste: the watch URL, the share link, a
  // Short, and an embed URL that escaped from someone's copy-paste. All four
  // reduce to the same eleven characters, and the id is what the player's
  // loopback embed origin takes — see `lib/video-embed.ts` for why that
  // indirection exists at all (WebKit sends no `Referer` from `tauri://`, and
  // YouTube refuses an embed that arrives without one).
  if (h === 'youtube.com' || h === 'm.youtube.com' || h === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v') ?? '';
    const [first, second] = segments;
    const fromPath =
      (first === 'shorts' || first === 'embed' || first === 'live') && second ? second : '';
    const id = YOUTUBE_ID.test(v) ? v : YOUTUBE_ID.test(fromPath) ? fromPath : '';
    if (id) return embed('youtube', id);
    return null;
  }
  if (h === 'youtu.be') {
    const id = segments[0] ?? '';
    if (YOUTUBE_ID.test(id)) return embed('youtube', id);
    return null;
  }

  /* ── Vimeo ─────────────────────────────────────────────────────────────── */
  if (h === 'vimeo.com' || h === 'player.vimeo.com') {
    // `/123456789` and `/video/123456789`. A numeric id is the whole test:
    // every other Vimeo path is a profile, a channel or a marketing page.
    const id = segments[segments[0] === 'video' ? 1 : 0] ?? '';
    if (/^\d{6,}$/.test(id)) return embed('vimeo', id);
    return null;
  }

  /* ── Twitch ────────────────────────────────────────────────────────────── */
  if (h === 'twitch.tv' || h === 'm.twitch.tv') {
    const [first, second] = segments;
    if (first === 'videos' && /^\d+$/.test(second ?? '')) {
      // A VOD is the `twitch_vod` row, **not** `twitch` with a decorated id,
      // and the id is the bare digits.
      //
      // Two bugs lived in the one line this replaces. It returned slug
      // `twitch` for a VOD, and it prefixed the id with `v` — but the registry
      // keeps live channels and VODs as two separate rows precisely because a
      // Twitch login can be all digits, so the kind cannot be recovered from
      // the id, and `embed_url()` in `crates/prism/src/video.rs` adds the `v`
      // itself (`?video=v2898057450`). Sending `v123` therefore produced
      // `?video=vv123`, and Rust's own `id_patterns` for `twitch_vod` reject a
      // `v`-prefixed id outright — so the frame would have been refused before
      // it was ever built.
      //
      // Rust owns the prefix because the table is the single source of the
      // embed URL grammar and this side defers to `id_patterns` for every
      // other provider. `minitv-source.test.ts` asserts the id is not
      // double-prefixed.
      return embed('twitch_vod', second!);
    }
    if (first && segments.length === 1 && !TWITCH_NON_CHANNEL.has(first.toLowerCase())) {
      return embed('twitch', first.toLowerCase());
    }
    return null;
  }

  /* ── Dailymotion ───────────────────────────────────────────────────────── */
  if (h === 'dailymotion.com' || h === 'dai.ly') {
    const id = h === 'dai.ly' ? segments[0] : segments[0] === 'video' ? segments[1] : '';
    if (id && /^[a-z0-9]{5,}$/i.test(id)) return embed('dailymotion', id);
    return null;
  }

  /* ── Direct media ──────────────────────────────────────────────────────── */
  // The extension is read off the *path*, never the query string: a thumbnail
  // service at `/img?src=clip.mp4` is a JPEG, and treating it as playable would
  // hand the player a source that can only fail.
  const path = u.pathname.toLowerCase();
  if (path.endsWith('.m3u8') || path.endsWith('.m3u')) return media('hls');
  if (FILE_EXTENSIONS.some((ext) => path.endsWith(ext))) return media('file');

  return null;
}

/** Whether the chooser should offer a Mini TV card for this link. */
export function isPlayableLink(url: string): boolean {
  return playableChannel(url) !== null;
}
