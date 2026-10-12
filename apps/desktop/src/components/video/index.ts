/**
 * The Mini TV player core's public surface.
 *
 * This barrel is the contract other agents code against — the floating-panel
 * shell, and the pop-out window that recreates a player from a snapshot. Only
 * what is exported here is promised; everything else in this directory is
 * internal and may change without warning.
 *
 * The two types worth knowing before anything else:
 *
 *   - `MiniTvPlayerProps`  — what the player takes, including `initial`, which
 *     is how a second window resumes mid-stream.
 *   - `MiniTvPlayerApi`    — the handle `onReady` hands back, whose `snapshot()`
 *     is the synchronous read a pop-out takes at the instant of the click, and
 *     whose `teardown()` is the awaitable half of Rust's single-audio-owner
 *     handshake.
 */

export {
  MiniTvPlayer,
  default as default,
  type MiniTvPlayerProps,
  type MiniTvPlayerApi,
  type MiniTvStatus,
  type MiniTvPresentation,
} from './MiniTvPlayer';

export {
  type MiniTvSource,
  type EmbedSource,
  type HlsSource,
  type FileSource,
  type SubtitleSource,
  classifySourceUrl,
  isMediaElementSource,
  sameSource,
  sourceSubtitles,
  sourceTitle,
} from './source';

export {
  type MiniTvInitialState,
  type MiniTvPlaybackSnapshot,
  initialStateFromSnapshot,
  resumePosition,
  snapshotPlayback,
  RESUME_END_GUARD_SECONDS,
} from './state';

export {
  type MiniTvPlayerError,
  type MiniTvErrorCode,
  playerError,
} from './errors';

export {
  type PipMode,
  type PipResult,
  type PipFailure,
  detectPipMode,
  exitPip,
  isPipActive,
  pipFailureKey,
  requestPip,
  describePipResult,
  PIP_CONFIRM_TIMEOUT_MS,
} from './pip';

export {
  type EmbedProvider,
  ProviderTableError,
  PROVIDER_TABLE_COMMAND,
  embedProviders,
  embedUrl,
  findProvider,
  iframeAllow,
  isSafeVideoId,
  PROVIDER_PLACEHOLDER,
  resetEmbedProviders,
} from './embed-providers';

export { AUTO_LEVEL, type QualityOption } from './quality';
export { SUBTITLES_OFF, type SubtitleOption } from './subtitles';
export { PLAYBACK_RATES, type PlayerPrefs } from './player-prefs';
export { type CapabilityVerdict, measureCapability } from './measured';
