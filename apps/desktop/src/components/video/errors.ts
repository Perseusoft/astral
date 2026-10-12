/**
 * What went wrong, said out loud.
 *
 * ## The standard this is held to
 *
 * A player that spins forever is worse than a player that says "the stream's
 * manifest could not be loaded". The spinner is indistinguishable from a slow
 * network, so the user waits, then retries, then concludes the app is broken.
 * Every terminal state in the Mini TV resolves to one of the codes below, and
 * every code has a sentence.
 *
 * ## Why a code *and* a message
 *
 * The code is for the shell: the floating-window agent needs to branch, and
 * branching on a localised sentence is how a Spanish build loses its retry
 * button. The message is for the user. The `detail` is for the log and for the
 * disclosure triangle — it is the raw `ErrorDetails` string from hls.js or the
 * `MediaError.code`, untranslated on purpose, because that is the string a bug
 * report needs to contain.
 *
 * ## Why `retryable` is computed and not guessed at the call site
 *
 * hls.js already distinguishes fatal from non-fatal, and separately knows
 * whether its own recovery (`startLoad`, `recoverMediaError`) applies. Whether
 * a *user-visible* retry button helps is a third question: it does for a
 * network timeout, it does not for a Widevine stream in a webview with no CDM.
 * Deciding that in one table is the only way the button stops appearing where
 * it cannot work.
 */

/** Every terminal failure the Mini TV can reach. */
export type MiniTvErrorCode =
  /** hls.js cannot run here at all — no Managed Media Source, no MSE. */
  | 'no-mse'
  /** The manifest or a fragment did not arrive. Network, CORS, 404. */
  | 'network'
  /** It arrived and was not a playlist we can read. */
  | 'manifest'
  /** Demux or append failed. Usually a codec the webview lacks. */
  | 'media'
  /** The webview decoded nothing: `MediaError.MEDIA_ERR_DECODE` and friends. */
  | 'decode'
  /** Encrypted content and no usable CDM. The Widevine wall. */
  | 'drm'
  /** The local embed origin could not be started, so no iframe can be framed. */
  | 'embed-origin'
  /** The provider table could not be read from Rust, or changed shape. */
  | 'provider-table'
  /** A video id the embed origin would refuse. */
  | 'bad-video-id'
  /** Autoplay refused by policy. Recoverable by a click, so it is not fatal. */
  | 'autoplay-blocked'
  /** Anything we could not place. Always carries a `detail`. */
  | 'unknown';

export interface MiniTvPlayerError {
  code: MiniTvErrorCode;
  /** i18n key for the user-facing sentence. The component resolves it. */
  messageKey: string;
  /** Raw, untranslated technical string. Goes in logs and the disclosure. */
  detail?: string;
  /** Should a retry button be offered? */
  retryable: boolean;
  /**
   * Did this stop playback, or is it a warning playback survived?
   *
   * hls.js emits a great many non-fatal errors during normal playback (a
   * fragment retried, a level dropped). Surfacing those as errors would make
   * the player look broken while it works, so only `fatal` reaches the UI.
   */
  fatal: boolean;
}

/** The i18n key for each code. One table, so no sentence can go missing. */
const MESSAGE_KEYS: Record<MiniTvErrorCode, string> = {
  'no-mse': 'video.error.no_mse',
  network: 'video.error.network',
  manifest: 'video.error.manifest',
  media: 'video.error.media',
  decode: 'video.error.decode',
  drm: 'video.error.drm',
  'embed-origin': 'video.error.embed_origin',
  'provider-table': 'video.error.provider_table',
  'bad-video-id': 'video.error.bad_video_id',
  'autoplay-blocked': 'video.error.autoplay_blocked',
  unknown: 'video.error.unknown',
};

/**
 * Which failures a retry button can plausibly fix.
 *
 * `drm` and `no-mse` are properties of the build, not of the moment: no number
 * of presses adds a CDM to WKWebView. Offering the button there is the dishonest
 * version of this component.
 */
const RETRYABLE: ReadonlySet<MiniTvErrorCode> = new Set<MiniTvErrorCode>([
  'network',
  'manifest',
  'media',
  'embed-origin',
  'provider-table',
  'autoplay-blocked',
  'unknown',
]);

export function playerError(
  code: MiniTvErrorCode,
  detail?: string,
  fatal = true,
): MiniTvPlayerError {
  return {
    code,
    messageKey: MESSAGE_KEYS[code],
    detail: detail?.trim() || undefined,
    retryable: RETRYABLE.has(code),
    fatal,
  };
}

/** The shape of an hls.js `ErrorData`, narrowed to what the mapping reads. */
export interface HlsErrorDataLike {
  /** `networkError` | `mediaError` | `keySystemError` | `muxError` | `otherError` */
  type?: string;
  /** The `ErrorDetails` enum value, e.g. `manifestLoadError`. */
  details?: string;
  fatal?: boolean;
  error?: { message?: string } | null;
  /** HTTP status, when the failure was a response. */
  response?: { code?: number; text?: string } | null;
  url?: string;
  reason?: string;
}

/**
 * Map an hls.js error onto one of our codes.
 *
 * Ordered most-specific first. The key-system family is checked before the
 * type, because hls.js reports some CDM failures as `otherError` with a
 * `keySystem…` detail, and a DRM wall misreported as "unknown" is the exact
 * silence this module exists to prevent.
 */
export function classifyHlsError(data: HlsErrorDataLike | null | undefined): MiniTvPlayerError {
  const detailString = data?.details ?? '';
  const fatal = data?.fatal === true;
  const diagnostic = hlsDiagnostic(data);

  if (detailString.startsWith('keySystem')) {
    return playerError('drm', diagnostic, fatal);
  }

  switch (detailString) {
    case 'manifestParsingError':
    case 'manifestIncompatibleCodecsError':
    case 'levelEmptyError':
      return playerError('manifest', diagnostic, fatal);
    case 'manifestLoadError':
    case 'manifestLoadTimeOut':
    case 'levelLoadError':
    case 'levelLoadTimeOut':
    case 'audioTrackLoadError':
    case 'audioTrackLoadTimeOut':
    case 'subtitleTrackLoadError':
    case 'subtitleTrackLoadTimeOut':
    case 'fragLoadError':
    case 'fragLoadTimeOut':
    case 'keyLoadError':
    case 'keyLoadTimeOut':
      return playerError('network', diagnostic, fatal);
    case 'bufferAppendError':
    case 'bufferAddCodecError':
    case 'bufferIncompatibleCodecsError':
    case 'fragParsingError':
    case 'fragDecryptError':
      return playerError('media', diagnostic, fatal);
    case 'bufferStalledError':
    case 'bufferSeekOverHole':
    case 'bufferNudgeOnStall':
      // A stall is not an error state, it is a wait. Marked non-fatal
      // regardless of what hls.js said so the UI shows "buffering" and not a
      // dead end.
      return playerError('network', diagnostic, false);
    default:
      break;
  }

  switch (data?.type) {
    case 'networkError':
      return playerError('network', diagnostic, fatal);
    case 'mediaError':
    case 'muxError':
      return playerError('media', diagnostic, fatal);
    case 'keySystemError':
      return playerError('drm', diagnostic, fatal);
    default:
      return playerError('unknown', diagnostic, fatal);
  }
}

/**
 * Everything worth logging about an hls.js error, in one line.
 *
 * The HTTP status is included because `manifestLoadError` with a 403 and the
 * same error with a timeout are different problems with different fixes, and
 * the user pasting this into an issue should not have to know that.
 */
export function hlsDiagnostic(data: HlsErrorDataLike | null | undefined): string {
  if (!data) return '';
  const parts: string[] = [];
  if (data.details) parts.push(data.details);
  else if (data.type) parts.push(data.type);
  const status = data.response?.code;
  if (typeof status === 'number' && status > 0) parts.push(`HTTP ${status}`);
  const message = data.error?.message ?? data.reason;
  if (message) parts.push(message);
  return parts.join(' · ');
}

/** `MediaError.code` values, named. The numbers are the spec's. */
const MEDIA_ERR_ABORTED = 1;
const MEDIA_ERR_NETWORK = 2;
const MEDIA_ERR_DECODE = 3;
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

export interface MediaErrorLike {
  code?: number;
  message?: string;
}

/**
 * Map a native `<video>` error, which is how the `file` path fails.
 *
 * `MEDIA_ERR_SRC_NOT_SUPPORTED` is the ambiguous one: it is what the element
 * reports both for a codec it cannot decode and for a URL that 404'd, because
 * a 404 body is not a video either. It is reported as `media` with the raw
 * message attached rather than guessed at — the message usually says which,
 * and inventing the wrong one of the two is worse than quoting the platform.
 *
 * `MEDIA_ERR_ABORTED` is not an error the user caused a UI state for: it is
 * what fires when we tear the element down on purpose during a handoff. Marked
 * non-fatal so a clean teardown never paints an error over the video.
 */
export function classifyMediaError(error: MediaErrorLike | null | undefined): MiniTvPlayerError {
  const detail = mediaErrorDiagnostic(error);
  switch (error?.code) {
    case MEDIA_ERR_ABORTED:
      return playerError('unknown', detail, false);
    case MEDIA_ERR_NETWORK:
      return playerError('network', detail);
    case MEDIA_ERR_DECODE:
      return playerError('decode', detail);
    case MEDIA_ERR_SRC_NOT_SUPPORTED:
      return playerError('media', detail);
    default:
      return playerError('unknown', detail);
  }
}

export function mediaErrorDiagnostic(error: MediaErrorLike | null | undefined): string {
  if (!error) return '';
  const name =
    error.code === MEDIA_ERR_ABORTED
      ? 'MEDIA_ERR_ABORTED'
      : error.code === MEDIA_ERR_NETWORK
        ? 'MEDIA_ERR_NETWORK'
        : error.code === MEDIA_ERR_DECODE
          ? 'MEDIA_ERR_DECODE'
          : error.code === MEDIA_ERR_SRC_NOT_SUPPORTED
            ? 'MEDIA_ERR_SRC_NOT_SUPPORTED'
            : `MediaError ${error.code ?? '?'}`;
  return error.message ? `${name} · ${error.message}` : name;
}

/**
 * Is a rejected `play()` the autoplay policy or a real failure?
 *
 * `NotAllowedError` means the webview wants a gesture — recoverable, and the
 * player shows a play button over the poster rather than an error.
 * `NotSupportedError` means the source is wrong, which is an error. Anything
 * else is reported with its message rather than swallowed, because a silently
 * ignored `play()` rejection is why "I pressed play and nothing happened"
 * tickets exist.
 */
export function classifyPlayRejection(error: unknown): MiniTvPlayerError {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (name === 'NotAllowedError') {
    return playerError('autoplay-blocked', `${name}: ${message}`, false);
  }
  if (name === 'NotSupportedError') {
    return playerError('media', `${name}: ${message}`);
  }
  // `AbortError` is what a teardown mid-`play()` produces. Not the user's
  // problem and not fatal.
  if (name === 'AbortError') {
    return playerError('unknown', `${name}: ${message}`, false);
  }
  return playerError('unknown', message || 'play() rejected without a reason', false);
}
