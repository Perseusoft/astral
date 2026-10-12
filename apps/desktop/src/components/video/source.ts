/**
 * What the Mini TV is asked to play.
 *
 * ## Why a tagged union and not "a URL"
 *
 * Three playback paths exist and they are not interchangeable. An `.m3u8` fed
 * to a `<video src>` plays on Safari and on nothing else; an `.mp4` fed to
 * hls.js is rejected by the manifest parser; a provider page cannot be fed to
 * either because the bytes are never ours to touch — it is someone else's
 * player inside an iframe. Guessing between the three at render time means
 * three different silent failures, so the caller says which one it means and
 * the component branches once.
 *
 * `classifySourceUrl` exists for the callers that genuinely only have a URL
 * (a UADP object's `ext.media_url`, a pasted link). It is a guess, it says so
 * in its name, and a caller that knows better should not use it.
 */

/** A WebVTT sidecar the player should hang off the `<video>` as a `<track>`. */
export interface SubtitleSource {
  /** Absolute URL of the `.vtt` file. */
  url: string;
  /** What the menu shows. Already in the user's words — not translated here. */
  label: string;
  /** BCP-47 tag, for the `srclang` attribute. */
  lang?: string;
  /** Pre-select this one when the player mounts. */
  default?: boolean;
}

/** A provider page framed in an iframe. We own no pixel inside it. */
export interface EmbedSource {
  kind: 'embed';
  /**
   * Provider slug as the Rust registry spells it (`youtube`, …).
   *
   * Deliberately a bare string and not a union: the set of providers lives in
   * Rust and is fetched as data. A TypeScript union here would be a second
   * copy of that list, and a second copy drifts.
   */
  provider: string;
  /** The provider's own id for the video. Rust validates it per provider. */
  videoId: string;
  title?: string;
}

/** An HLS manifest, played through hls.js over MSE (or natively on Safari). */
export interface HlsSource {
  kind: 'hls';
  url: string;
  title?: string;
  poster?: string;
  /**
   * Sidecar WebVTT, *in addition to* whatever the manifest declares. HLS
   * subtitle renditions arrive from the playlist and are merged with these.
   */
  subtitles?: SubtitleSource[];
  /** Live streams have no meaningful duration; the seek bar says so. */
  live?: boolean;
}

/** A progressive file the webview can decode on its own. No library. */
export interface FileSource {
  kind: 'file';
  url: string;
  /** `video/mp4`, `video/webm`, … Passed through to the `<source>` element. */
  mimeType?: string;
  title?: string;
  poster?: string;
  subtitles?: SubtitleSource[];
}

export type MiniTvSource = EmbedSource | HlsSource | FileSource;

/** Extensions the webview decodes without help. */
const FILE_EXTENSIONS = ['.mp4', '.m4v', '.webm', '.ogv', '.ogg', '.mov'] as const;

/**
 * Pick a playback path from a URL alone.
 *
 * Returns `null` rather than defaulting to `file`, because a URL we cannot
 * place is a URL that will produce a black rectangle, and the caller has a
 * better thing to show than that. Query strings and fragments are stripped
 * before the extension is read — `…/movie.mp4?token=abc` is still an mp4.
 *
 * Embeds are never inferred: a provider page needs a provider slug and a video
 * id, and digging those out of an arbitrary URL is link routing's job, not
 * this module's.
 */
export function classifySourceUrl(url: string): 'hls' | 'file' | null {
  const path = pathOf(url);
  if (!path) return null;
  if (path.endsWith('.m3u8') || path.endsWith('.m3u')) return 'hls';
  if (FILE_EXTENSIONS.some((ext) => path.endsWith(ext))) return 'file';
  return null;
}

/** Lowercased path of a URL, or `null` when it is not a URL at all. */
function pathOf(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).pathname.toLowerCase();
  } catch {
    // A relative path is legitimate (an asset served by the app itself), and
    // `new URL` refuses it without a base. Strip query/fragment by hand.
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null; // a scheme we failed to parse
    return trimmed.split(/[?#]/, 1)[0]!.toLowerCase();
  }
}

/** The caption the chrome shows, or an empty string when the source is mute. */
export function sourceTitle(source: MiniTvSource): string {
  return source.title?.trim() ?? '';
}

/**
 * Does this source go through a `<video>` element we control?
 *
 * The answer gates every control in the chrome. An embed gives us an iframe
 * and nothing else: no `currentTime`, no `volume`, no `buffered`, no levels.
 * Rendering a seek bar over it would be a lie.
 */
export function isMediaElementSource(source: MiniTvSource): source is HlsSource | FileSource {
  return source.kind !== 'embed';
}

/** Sidecar WebVTT declared by the caller, for any source that can carry it. */
export function sourceSubtitles(source: MiniTvSource): readonly SubtitleSource[] {
  return source.kind === 'embed' ? [] : (source.subtitles ?? []);
}

/**
 * Two sources are the same media.
 *
 * Used to decide whether a prop change means "reload" or "ignore". Reloading
 * on every parent re-render would restart the video under the user.
 */
export function sameSource(a: MiniTvSource | null, b: MiniTvSource | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'embed' && b.kind === 'embed') {
    return a.provider === b.provider && a.videoId === b.videoId;
  }
  return (a as HlsSource | FileSource).url === (b as HlsSource | FileSource).url;
}
