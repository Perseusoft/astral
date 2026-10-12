import {
  type Component,
  type JSX,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { t } from '../../i18n';
import { videoEmbedBase } from '../../lib/video-embed';
import { drmCapability, WIDEVINE } from '../../lib/drm-capability';
import {
  bufferedAhead,
  bufferedBars,
  formatTime,
  progressPercent,
  readBufferedSegments,
  seekTargetFromPointer,
  type BufferedSegment,
} from './buffered';
import {
  embedProviders,
  embedUrl,
  findProvider,
  iframeAllow,
  ProviderTableError,
  type EmbedProvider,
} from './embed-providers';
import {
  classifyMediaError,
  classifyPlayRejection,
  playerError,
  type MiniTvPlayerError,
} from './errors';
import {
  createHlsEngine,
  type HlsEngine,
  type HlsFactory,
} from './hls-engine';
import {
  AlertIcon,
  FullscreenEnterIcon,
  FullscreenExitIcon,
  PauseIcon,
  PictureInPictureIcon,
  PlayIcon,
  RetryIcon,
  SettingsIcon,
  SubtitlesIcon,
  VolumeHighIcon,
  VolumeLowIcon,
  VolumeMuteIcon,
} from './icons';
import {
  claimKeyboard,
  ownsKeyboard,
  registerKeyboardPlayer,
  unregisterKeyboardPlayer,
} from './keyboard-owner';
import {
  detectPipMode,
  exitPip,
  isPipActive,
  pipFailureKey,
  requestPip,
  type PipMode,
  type PipResult,
} from './pip';
import {
  formatRate,
  loadPlayerPrefs,
  nearestRate,
  PLAYBACK_RATES,
  savePlayerPrefs,
} from './player-prefs';
import {
  activeQualityLabel,
  AUTO_LEVEL,
  hasQualityChoice,
  qualityOptions,
  type HlsLevelLike,
} from './quality';
import {
  resolveShortcut,
  seekBy,
  seekDeltaFor,
  VOLUME_STEP,
  volumeBy,
} from './shortcuts';
import {
  isMediaElementSource,
  sourceSubtitles,
  type MiniTvSource,
} from './source';
import {
  initialStateFromSnapshot,
  resolveInitialState,
  resumePosition,
  snapshotPlayback,
  type MiniTvInitialState,
  type MiniTvPlaybackSnapshot,
} from './state';
import {
  defaultSubtitleChoice,
  mergeSubtitleMenus,
  SUBTITLES_OFF,
  type HlsSubtitleTrackLike,
  type SubtitleOption,
} from './subtitles';

/**
 * The Mini TV's player core: one component, three kinds of source, hand-built
 * chrome.
 *
 * ## What this owns and what it does not
 *
 * It owns the pixels inside the video frame: the element or the iframe, the
 * control row, the seek bar, the menus, the loading and error states, and the
 * keyboard. It owns the hls.js lifecycle and is the only thing allowed to
 * destroy it.
 *
 * It does **not** own the window. Where the player floats, how it snaps, how
 * it is dragged, and whether "fullscreen" means the element or the Tauri
 * window are the shell's decisions — so fullscreen and pop-out are *requests*
 * (`onRequestFullscreen`, `onRequestPopOut`) and the shell answers them. The
 * one exception is native OS Picture-in-Picture, which is a property of the
 * `<video>` element and therefore genuinely ours; see `pip.ts`.
 *
 * ## Why the chrome is hand-built
 *
 * `<video controls>` gives the platform's controls, which on WKWebView means
 * Apple's: a different shape, a different dark mode, no access to HLS levels,
 * and a fullscreen button that puts the OS's own player over the whole app.
 * Everything below is the replacement, and the parts worth reading twice are
 * the seek bar (which draws `video.buffered` as the list it is, not as one
 * number) and the quality menu (which is built from `hls.levels` and hidden
 * entirely when there is nothing to choose).
 *
 * ## Teardown is load-bearing
 *
 * Picture-in-Picture in Astral is a second Tauri window, which is a second
 * webview, which is a second `<video>`. The element cannot move; it is
 * destroyed here and rebuilt there from a snapshot. Rust enforces that only
 * one surface plays audio and hands ownership over only once the losing side
 * confirms teardown — so a leaked hls.js instance is not a slow leak, it is
 * two audio streams at once. `teardown()` is awaitable for exactly that
 * handshake, and `onCleanup` routes through the same function.
 */

/** Coarse state, for the shell and for the chrome. */
export type MiniTvStatus =
  /** Mounted, nothing requested yet. */
  | 'idle'
  /** Fetching the manifest / the provider table / the embed origin. */
  | 'loading'
  /** Enough media to start, not started. */
  | 'ready'
  | 'playing'
  | 'paused'
  /** Playing was requested, the buffer ran dry. Recoverable, and says so. */
  | 'stalled'
  | 'ended'
  /** Terminal. `onError` has fired with the reason. */
  | 'error';

/** How much chrome to render. */
export type MiniTvPresentation =
  /** Everything: seek bar with times, volume slider, speed, quality, subtitles. */
  | 'full'
  /**
   * The small-window form. Seek bar, play, mute, fullscreen, PiP — and the
   * menus collapsed behind one settings button. Hit targets shrink from 32px
   * to 26px, which is the floor that is still usable with a trackpad.
   */
  | 'compact'
  /** The video and nothing else. For the OS PiP window, which draws its own. */
  | 'bare';

/**
 * Imperative handle, handed to `onReady`.
 *
 * Every method is safe after unmount: the handoff is inherently racy — the
 * user clicks "pop out", the new window mounts, the old one unmounts, and the
 * order of those is not guaranteed — so a call that arrives late must be a
 * no-op and not a crash.
 */
export interface MiniTvPlayerApi {
  /**
   * A coherent read of the current playback state, synchronously.
   *
   * Synchronous by contract, not by accident: this is what the pop-out path
   * captures at the instant of the click, and any `await` inside it would let
   * the user seek between two of the fields being read, producing a position
   * that never existed. It reads straight off the live element.
   */
  snapshot(): MiniTvPlaybackSnapshot;
  /** Resolves when playback actually starts, rejects never — errors go to `onError`. */
  play(): Promise<void>;
  pause(): void;
  /** Seconds. Clamped into the media. */
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPlaybackRate(rate: number): void;
  /** `-1` for auto. No-op when the source has no levels. */
  setLevel(level: number): void;
  /** `-1` for off. */
  setSubtitleTrack(id: number): void;
  /** Native OS PiP. See `pip.ts` — the result is verified, not assumed. */
  requestNativePip(): Promise<PipResult>;
  exitNativePip(): Promise<PipResult>;
  /**
   * Release every resource and resolve once it is gone.
   *
   * The handshake Rust's single-audio-owner invariant needs. Idempotent.
   */
  teardown(): Promise<void>;
  status(): MiniTvStatus;
  /** The live element, or `null` for an `embed` source. Read-only by intent. */
  element(): HTMLVideoElement | null;
}

export interface MiniTvPlayerProps {
  /** What to play. Changing it to a different media reloads; same media is a no-op. */
  source: MiniTvSource;
  /**
   * Where to start, and in what state.
   *
   * This is how a popped-out window resumes mid-stream. `startAt` is handed to
   * hls.js as its `startPosition`, so the first fragment fetched is the one at
   * the resume point rather than the opening of the stream.
   */
  initial?: MiniTvInitialState;
  /** How much chrome. Default `full`. */
  presentation?: MiniTvPresentation;
  /**
   * Keyboard shortcuts. Default `true`.
   *
   * Scoped by `keyboard-owner.ts`: with several players mounted, only the one
   * the user last touched responds, and none of them respond while the user is
   * typing anywhere in the app.
   */
  shortcuts?: boolean;
  /**
   * Offer the native OS Picture-in-Picture button. Default `true`.
   *
   * The button is rendered only when a PiP API is genuinely present — never
   * disabled-but-visible. Set `false` when the shell offers its own pop-out
   * instead and two PiP buttons would be two answers to one question.
   */
  nativePip?: boolean;
  class?: string;
  style?: JSX.CSSProperties;
  /** Fires once, as soon as the handle is usable. */
  /**
   * Keep interactive controls this many pixels clear of the frame's corners.
   *
   * The floating window puts an invisible 12×12 resize grip in each corner and
   * renders them *above* everything, because a resize that only works from two
   * of four corners feels broken. `minitv-player-contract.ts` states the other
   * half of that as a contract term — "the player must not place an interactive
   * control within `MINITV_GRIP_SIZE` pixels of a frame corner" — and this
   * control bar did not honour it: its horizontal and bottom padding is 6px in
   * compact, so the outermost 6×6 pixels of the leftmost and rightmost buttons
   * were a resize handle. A play button that sometimes resizes the window.
   *
   * A prop rather than an imported constant, because **the window owns layout
   * and the player does not**. The window knows it has grips and how big they
   * are; the PiP window has none and passes nothing. A player that imported the
   * floating window's constant would carry that window's furniture into every
   * other place it is used.
   */
  controlInset?: number;
  onReady?: (api: MiniTvPlayerApi) => void;
  onStatusChange?: (status: MiniTvStatus) => void;
  /** Only fatal errors. Non-fatal hiccups go nowhere the user can see. */
  onError?: (error: MiniTvPlayerError) => void;
  onEnded?: () => void;
  /**
   * The user pressed fullscreen (or `f`). `next` is the state they asked for.
   *
   * Unhandled, the player falls back to element fullscreen on its own
   * container — correct for a bare embed, wrong for a floating panel, which is
   * why the shell gets first refusal.
   */
  onRequestFullscreen?: (next: boolean) => void;
  /**
   * The user asked to pop out to a separate window, with the state to resume.
   *
   * The snapshot is taken before this fires. The receiving window should pass
   * `initialStateFromSnapshot(snapshot)` as `initial`.
   */
  onRequestPopOut?: (snapshot: MiniTvPlaybackSnapshot) => void;
  /** Native PiP entered or left, with the verified result. */
  onPipChange?: (active: boolean, result: PipResult) => void;
  /** Fires after every resource is released. The teardown half of the handshake. */
  onTeardown?: () => void;
  /**
   * Test seam: supply the hls.js constructor instead of dynamically importing it.
   *
   * jsdom has no Media Source Extensions, so real HLS playback cannot be
   * exercised headlessly at all. This lets the *decisions* around it be
   * tested — level selection, subtitle plumbing, error classification,
   * teardown ordering — with a fake that records calls. The boundary is
   * deliberate and it is stated plainly: everything on our side of this seam
   * is covered, and nothing on the far side is.
   */
  hlsFactory?: HlsFactory;
}

/** Below this many seconds of buffer, a non-advancing playhead is a stall. */
const STALL_BUFFER_SECONDS = 0.25;

export const MiniTvPlayer: Component<MiniTvPlayerProps> = (props) => {
  const playerId = createUniqueId();
  const presentation = (): MiniTvPresentation => props.presentation ?? 'full';
  /**
   * A padding value, raised to clear the host window's corner grips.
   *
   * `Math.max`, not addition: the inset is a *floor* on the distance to a
   * corner, so a bar that already pads further is left alone rather than pushed
   * needlessly inward on a frame that can be 320px wide.
   */
  const inset = (base: number) => Math.max(base, props.controlInset ?? 0);
  const compact = () => presentation() === 'compact';
  const chromeless = () => presentation() === 'bare';

  const prefs = loadPlayerPrefs();
  const resolved = createMemo(() => resolveInitialState(props.initial, prefs));

  let videoRef: HTMLVideoElement | undefined;
  let containerRef: HTMLDivElement | undefined;
  let trackRef: HTMLDivElement | undefined;
  let engine: HlsEngine | null = null;
  /** Generation counter: an async load that finishes after a source change is stale. */
  let loadGeneration = 0;
  let tornDown = false;

  const [status, setStatusSignal] = createSignal<MiniTvStatus>('idle');
  const [error, setError] = createSignal<MiniTvPlayerError | null>(null);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [duration, setDuration] = createSignal(Number.NaN);
  const [segments, setSegments] = createSignal<BufferedSegment[]>([]);
  const [volume, setVolume] = createSignal(resolved().volume);
  const [muted, setMuted] = createSignal(resolved().muted);
  const [rate, setRate] = createSignal(resolved().playbackRate);
  const [levels, setLevels] = createSignal<HlsLevelLike[]>([]);
  const [selectedLevel, setSelectedLevel] = createSignal(resolved().preferredLevel);
  const [resolvedLevel, setResolvedLevel] = createSignal(AUTO_LEVEL);
  const [hlsSubtitles, setHlsSubtitles] = createSignal<HlsSubtitleTrackLike[]>([]);
  const [elementSubtitles, setElementSubtitles] = createSignal<SubtitleOption[]>([]);
  const [selectedSubtitle, setSelectedSubtitle] = createSignal(resolved().preferredSubtitle);
  const [scrubbing, setScrubbing] = createSignal<number | null>(null);
  const [menu, setMenu] = createSignal<'none' | 'settings' | 'quality' | 'speed' | 'subtitles'>(
    'none',
  );
  const [fullscreen, setFullscreen] = createSignal(false);
  const [pipMode, setPipMode] = createSignal<PipMode>('none');
  const [pipActive, setPipActive] = createSignal(false);
  const [embedSrc, setEmbedSrc] = createSignal<string | null>(null);
  const [embedProvider, setEmbedProvider] = createSignal<EmbedProvider | null>(null);
  const [showDetail, setShowDetail] = createSignal(false);
  /**
   * A PiP request that did not produce a window.
   *
   * Separate from `error` because the video is still playing: this is a line
   * of text over a working picture, not a replacement for it.
   */
  const [pipNotice, setPipNotice] = createSignal(false);

  const setStatus = (next: MiniTvStatus) => {
    if (status() === next) return;
    setStatusSignal(next);
    props.onStatusChange?.(next);
  };

  const fail = (next: MiniTvPlayerError) => {
    // Non-fatal never reaches the UI. hls.js emits a steady trickle of them
    // during healthy playback and painting an error over a working video is
    // the single easiest way to make this component look broken.
    if (!next.fatal) {
      console.warn('[minitv]', next.code, next.detail ?? '');
      return;
    }
    setError(next);
    setStatus('error');
    props.onError?.(next);
  };

  // ── The subtitle menu ──────────────────────────────────────────────────────

  const subtitleMenu = createMemo(() => {
    const declared = sourceSubtitles(props.source);
    const merged = mergeSubtitleMenus(hlsSubtitles(), null);
    if (merged.via === 'hls') return merged;
    // The element's own tracks, which is where the caller's sidecar `<track>`
    // elements land. Read through a signal rather than off `video.textTracks`
    // directly because `TextTrackList` is not reactive and Solid cannot see it
    // change.
    const fromElement = elementSubtitles();
    if (fromElement.length > 0) return { options: fromElement, via: 'element' as const };
    // Before the element has registered them, the declared list is still the
    // truth about what will exist, and showing the control immediately avoids
    // a button that appears a beat after the video does.
    const fallback: SubtitleOption[] = declared.map((track, index) => ({
      id: index,
      label: track.label,
      lang: track.lang,
    }));
    return {
      options: fallback,
      via: declared.length > 0 ? ('element' as const) : ('none' as const),
    };
  });

  // ── Loading ────────────────────────────────────────────────────────────────

  /**
   * Load the current source.
   *
   * Guarded by `loadGeneration` because every path here is async and a user can
   * change the source twice before the first manifest lands. Without the
   * guard, the slower load wins and plays the video the user navigated away
   * from.
   */
  async function load(): Promise<void> {
    const generation = ++loadGeneration;
    const stale = () => generation !== loadGeneration || tornDown;

    destroyEngine();
    setError(null);
    setShowDetail(false);
    setSegments([]);
    setCurrentTime(0);
    setDuration(Number.NaN);
    setLevels([]);
    setHlsSubtitles([]);
    setElementSubtitles([]);
    setStatus('loading');

    const source = props.source;

    if (source.kind === 'embed') {
      setEmbedSrc(null);
      try {
        // Both in flight at once: the provider table is a Rust constant and
        // the embed origin is a socket bind. Serialising them would add a
        // round trip to every press of play for no reason.
        const [base, providers] = await Promise.all([videoEmbedBase(), embedProviders()]);
        if (stale()) return;
        const provider = findProvider(providers, source.provider);
        if (!provider) {
          fail(
            playerError(
              'provider-table',
              `the provider table has no entry for \`${source.provider}\` — it lists: ${providers
                .map((p) => p.slug)
                .join(', ')}`,
            ),
          );
          return;
        }
        setEmbedProvider(provider);
        const url = embedUrl(base, provider.slug, source.videoId);
        if (!url) {
          fail(
            playerError(
              'bad-video-id',
              `${JSON.stringify(source.videoId)} is not an id this player will put in a URL`,
            ),
          );
          return;
        }
        setEmbedSrc(url);
        // An iframe is as ready as it will ever be from out here. There is no
        // event a cross-origin frame gives us that means "the video started",
        // so claiming anything more specific would be a guess.
        setStatus('ready');
      } catch (cause) {
        if (stale()) return;
        if (cause instanceof ProviderTableError) {
          fail(playerError('provider-table', cause.message));
        } else {
          fail(
            playerError(
              'embed-origin',
              cause instanceof Error ? cause.message : String(cause),
            ),
          );
        }
      }
      return;
    }

    const video = videoRef;
    if (!video) return;

    // Preferences before the source: setting them after the element has a
    // source makes the first instant of audio play at the wrong volume, which
    // is audible and is the sort of thing that only shows up in the shipped
    // build.
    applyMediaState(video);

    if (source.kind === 'file') {
      video.src = source.url;
      if (source.poster) video.poster = source.poster;
      setStatus('loading');
      if (!resolved().paused) void attemptPlay();
      return;
    }

    try {
      engine = await createHlsEngine(
        video,
        source.url,
        {
          onReady: ({ levels: nextLevels, subtitleTracks }) => {
            if (stale()) return;
            setLevels(nextLevels);
            setHlsSubtitles(subtitleTracks);
            // Reapply the preferred level now that there is a list to apply it
            // to. Set before the manifest parsed, `hls.currentLevel = 3` is
            // silently discarded.
            const preferred = selectedLevel();
            if (preferred !== AUTO_LEVEL && preferred < nextLevels.length) {
              engine?.setLevel(preferred);
            }
            const preferredSubtitle = selectedSubtitle();
            if (preferredSubtitle !== SUBTITLES_OFF) {
              engine?.setSubtitleTrack(preferredSubtitle);
            }
            setStatus(video.paused ? 'ready' : 'playing');
            if (!resolved().paused) void attemptPlay();
          },
          onLevelSwitched: (level) => {
            if (!stale()) setResolvedLevel(level);
          },
          onTracksChanged: ({ levels: nextLevels, subtitleTracks }) => {
            if (stale()) return;
            setLevels(nextLevels);
            setHlsSubtitles(subtitleTracks);
          },
          onError: (cause) => {
            if (stale()) return;
            void enrichAndFail(cause);
          },
          onWarning: (cause) => {
            if (stale()) return;
            console.warn('[minitv] hls', cause.code, cause.detail ?? '');
            // A stall warning is the honest moment to say "buffering" rather
            // than leaving a frozen frame with a playing icon.
            if (cause.code === 'network' && status() === 'playing') setStatus('stalled');
          },
        },
        {
          factory: props.hlsFactory,
          startPosition: resumePosition(resolved().startAt, null, source.live) ?? undefined,
        },
      );
      if (stale()) {
        engine.destroy();
        engine = null;
        return;
      }
      if (engine.mode === 'native') {
        // No level list exists on this path, truthfully. The quality menu
        // hides itself because `levels()` is empty, which is the right
        // behaviour and not a missing feature.
        setStatus('loading');
        if (!resolved().paused) void attemptPlay();
      }
    } catch (cause) {
      if (stale()) return;
      if (isPlayerError(cause)) void enrichAndFail(cause);
      else fail(playerError('unknown', cause instanceof Error ? cause.message : String(cause)));
    }
  }

  /**
   * Turn a DRM failure into the one sentence that is actually true here.
   *
   * A `keySystemError` from hls.js says "the CDM did not work". It does not say
   * why, and the why is the whole question: on macOS there is no Widevine CDM
   * in WKWebView *at all*, and no retry will add one. The probe in
   * `lib/drm-capability.ts` is what turns that from an assumption into a
   * measurement, so the error is enriched with it before the user sees it.
   */
  async function enrichAndFail(cause: MiniTvPlayerError): Promise<void> {
    if (cause.code !== 'drm') {
      fail(cause);
      return;
    }
    try {
      const report = await drmCapability();
      const widevine = report.keySystems[WIDEVINE];
      fail({
        ...cause,
        // Nothing to retry: a webview either has a CDM or it does not, and
        // this one has been measured.
        retryable: false,
        detail: [cause.detail, `widevine: ${widevine?.support ?? 'unmeasured'}`, widevine?.detail]
          .filter(Boolean)
          .join(' · '),
      });
    } catch {
      fail({ ...cause, retryable: false });
    }
  }

  function applyMediaState(video: HTMLVideoElement): void {
    // Read the intent up front and re-assert it afterwards, rather than
    // assigning straight from the signals.
    //
    // Each assignment below queues a `volumechange`, and this component's
    // handler for that event adopts whatever is on the element at the time —
    // deliberately, so the user moving the volume slider in the OS's own PiP
    // window is not overwritten by our remembered value. The two purposes
    // collide here. `volume` is assigned first, and if its event is dispatched
    // before the next line runs, the handler reads the element's *old* `muted`
    // and writes that back over the remembered one; the next line then reads
    // the clobbered signal and assigns the old value to the element. The
    // remembered mute is lost, silently, and the user who muted the Mini TV
    // gets audio the next time it opens.
    //
    // Measured in jsdom, which dispatches `volumechange` synchronously: the
    // two events carry `{volume: 0.25, muted: false}` then
    // `{volume: 0.25, muted: true}`, and the first is enough to do the damage.
    // The HTML spec has browsers *queue a task* for this event instead, so on
    // WebKit both assignments land before either event is handled and the bug
    // does not reproduce — but the correctness of a remembered setting should
    // not rest on an event being slow. Re-asserting cannot lose either way.
    const intent = { volume: volume(), muted: muted(), rate: rate() };
    video.volume = intent.volume;
    video.muted = intent.muted;
    video.playbackRate = intent.rate;
    setVolume(intent.volume);
    setMuted(intent.muted);
    setRate(intent.rate);
  }

  async function attemptPlay(): Promise<void> {
    const video = videoRef;
    if (!video || tornDown) return;
    try {
      await video.play();
    } catch (cause) {
      const classified = classifyPlayRejection(cause);
      if (classified.code === 'autoplay-blocked') {
        // Not an error state. The user presses play, the gesture arrives, it
        // works. Showing a red box here would be a lie about a one-click fix.
        setStatus('ready');
        console.info('[minitv] autoplay blocked, waiting for a gesture');
        return;
      }
      fail(classified);
    }
  }

  function destroyEngine(): void {
    if (!engine) return;
    try {
      engine.destroy();
    } finally {
      engine = null;
    }
  }

  // ── Element event wiring ───────────────────────────────────────────────────

  function syncBuffered(): void {
    const video = videoRef;
    if (!video) return;
    setSegments(readBufferedSegments(video.buffered, video.duration));
  }

  function onTimeUpdate(): void {
    const video = videoRef;
    if (!video) return;
    setCurrentTime(video.currentTime);
    syncBuffered();
    // A playing element with no buffer ahead of it is stalled whether or not
    // anything fired `waiting`. WebKit is inconsistent about that event; the
    // buffer is not.
    if (!video.paused && status() === 'playing') {
      const ahead = bufferedAhead(segments(), video.currentTime);
      if (ahead < STALL_BUFFER_SECONDS && video.readyState < 3) setStatus('stalled');
    }
  }

  function onLoadedMetadata(): void {
    const video = videoRef;
    if (!video) return;
    setDuration(video.duration);
    setElementSubtitles(readElementTextTracks(video));

    // The resume seek, for the paths that cannot take a start position. hls.js
    // got `startPosition` and does not need this; a `file` source does, and
    // `loadedmetadata` is the earliest moment `currentTime` is writable.
    const target = resumePosition(
      resolved().startAt,
      Number.isFinite(video.duration) ? video.duration : null,
      props.source.kind === 'hls' ? props.source.live : false,
    );
    if (target !== null && props.source.kind === 'file') {
      video.currentTime = target;
      setCurrentTime(target);
    }
    if (status() === 'loading') setStatus(video.paused ? 'ready' : 'playing');
  }

  function readElementTextTracks(video: HTMLVideoElement): SubtitleOption[] {
    const list = video.textTracks;
    if (!list) return [];
    const tracks: SubtitleOption[] = [];
    for (let i = 0; i < list.length; i++) {
      const track = list[i]!;
      const kind = (track.kind ?? 'subtitles').toLowerCase();
      if (kind !== 'subtitles' && kind !== 'captions') continue;
      tracks.push({
        id: i,
        label: track.label?.trim() || track.language?.toUpperCase() || `Track ${i + 1}`,
        lang: track.language,
      });
    }
    return tracks;
  }

  // ── Controls ───────────────────────────────────────────────────────────────

  function togglePlay(): void {
    const video = videoRef;
    if (!video) return;
    claimKeyboard(playerId);
    if (video.paused) void attemptPlay();
    else video.pause();
  }

  function seekTo(seconds: number): void {
    const video = videoRef;
    if (!video) return;
    const target = seekBy(seconds, 0, video.duration);
    try {
      video.currentTime = target;
    } catch {
      // WebKit throws `InvalidStateError` on a seek before the element has a
      // seekable range. Swallowed because the alternative is a crash on an
      // arrow key pressed a beat too early.
      return;
    }
    setCurrentTime(target);
  }

  function changeVolume(next: number): void {
    const video = videoRef;
    const clamped = volumeBy(next, 0);
    // Raising the volume unmutes. The alternative is a slider that moves and
    // produces no sound, which every user reads as broken audio. Decided once,
    // up front, so the assignments below have a single intent to apply — see
    // `applyMediaState` for why reading `muted()` back mid-sequence is unsafe.
    const nextMuted = clamped > 0 ? false : muted();
    setVolume(clamped);
    setMuted(nextMuted);
    if (video) {
      video.volume = clamped;
      video.muted = nextMuted;
      // Re-asserted after the assignments for the same reason as in
      // `applyMediaState`: `video.volume = …` queues a `volumechange`, and this
      // component's handler for it adopts the element's current state so that
      // the OS PiP window's own slider is not overwritten. When that dispatch
      // is synchronous the handler sees `muted` still `true` and puts it back,
      // and then raising the volume while muted produces a louder silence.
      setVolume(clamped);
      setMuted(nextMuted);
    }
    persistPrefs();
  }

  function toggleMute(): void {
    const next = !muted();
    setMuted(next);
    if (videoRef) videoRef.muted = next;
    persistPrefs();
  }

  function changeRate(next: number): void {
    const snapped = nearestRate(next);
    setRate(snapped);
    if (videoRef) videoRef.playbackRate = snapped;
    persistPrefs();
    setMenu('none');
  }

  function persistPrefs(): void {
    savePlayerPrefs({ volume: volume(), muted: muted(), playbackRate: rate() });
  }

  function changeLevel(level: number): void {
    setSelectedLevel(level);
    engine?.setLevel(level);
    setMenu('none');
  }

  function changeSubtitle(id: number): void {
    setSelectedSubtitle(id);
    const menuState = subtitleMenu();
    if (menuState.via === 'hls') {
      engine?.setSubtitleTrack(id);
    } else {
      // The native path: a `TextTrack`'s `mode` is the switch, and exactly one
      // may be `showing` or the cues stack on top of each other.
      const list = videoRef?.textTracks;
      if (list) {
        for (let i = 0; i < list.length; i++) {
          list[i]!.mode = i === id ? 'showing' : 'disabled';
        }
      }
    }
    setMenu('none');
  }

  function toggleSubtitles(): void {
    const options = subtitleMenu().options;
    if (options.length === 0) return;
    if (selectedSubtitle() === SUBTITLES_OFF) {
      changeSubtitle(defaultSubtitleChoice(options, navigatorLanguage()));
    } else {
      changeSubtitle(SUBTITLES_OFF);
    }
  }

  function navigatorLanguage(): string | undefined {
    try {
      return navigator.language;
    } catch {
      return undefined;
    }
  }

  function requestFullscreen(): void {
    const next = !fullscreen();
    if (props.onRequestFullscreen) {
      // The shell owns the window. For a floating panel, "fullscreen" means
      // the panel fills the canvas, which element fullscreen cannot express.
      props.onRequestFullscreen(next);
      setFullscreen(next);
      return;
    }
    const element = containerRef;
    if (!element) return;
    try {
      if (next) void element.requestFullscreen?.();
      else void document.exitFullscreen?.();
    } catch {
      /* a webview with fullscreen disabled; the button simply does nothing */
    }
  }

  async function toggleNativePip(): Promise<PipResult> {
    const video = videoRef;
    const result = isPipActive(video, document)
      ? await exitPip(video, document)
      : await requestPip(video, document);
    const active = isPipActive(video, document);
    setPipActive(active);
    props.onPipChange?.(active, result);
    if (!result.ok) {
      // Said out loud rather than swallowed. `unconfirmed` is the WKWebView
      // case: the API accepted and no window appeared, and the user needs to
      // know that so they stop pressing the button.
      console.warn('[minitv] pip', result.reason, result.detail);
      setError({
        code: 'unknown',
        messageKey: pipFailureKey(result.reason),
        detail: result.detail,
        retryable: false,
        // Not fatal: the video is still playing inline, so this is a notice
        // and must not replace the player with an error card.
        fatal: false,
      });
      setPipNotice(true);
    }
    return result;
  }

  function popOut(): void {
    props.onRequestPopOut?.(takeSnapshot());
  }

  function takeSnapshot(): MiniTvPlaybackSnapshot {
    return snapshotPlayback(videoRef, {
      preferredLevel: isMediaElementSource(props.source) ? selectedLevel() : null,
      preferredSubtitle: subtitleMenu().options.length > 0 ? selectedSubtitle() : null,
      live: props.source.kind === 'hls' ? props.source.live === true : false,
    });
  }

  async function teardown(): Promise<void> {
    if (tornDown) return;
    tornDown = true;
    loadGeneration++;
    const video = videoRef;
    if (video) {
      try {
        video.pause();
      } catch {}
    }
    destroyEngine();
    if (video) {
      // Belt and braces: the engine releases the element, but a `file` source
      // never had an engine and would otherwise keep decoding in the
      // background — which is the double-audio bug, just with one player.
      try {
        video.removeAttribute('src');
        video.load();
      } catch {}
    }
    props.onTeardown?.();
  }

  // ── Seeking by pointer ─────────────────────────────────────────────────────

  function pointerSeek(clientX: number): number | null {
    const track = trackRef;
    const video = videoRef;
    if (!track || !video) return null;
    const rect = track.getBoundingClientRect();
    return seekTargetFromPointer(clientX, { left: rect.left, width: rect.width }, video.duration);
  }

  function onTrackPointerDown(event: PointerEvent): void {
    claimKeyboard(playerId);
    const target = pointerSeek(event.clientX);
    if (target === null) return;
    setScrubbing(target);
    // Pointer capture rather than window listeners: a drag that leaves the
    // panel still belongs to this track, and `setPointerCapture` is the one
    // mechanism that survives the pointer crossing a native webview, which
    // swallows mouse events entirely.
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {}
  }

  function onTrackPointerMove(event: PointerEvent): void {
    if (scrubbing() === null) return;
    const target = pointerSeek(event.clientX);
    if (target !== null) setScrubbing(target);
  }

  function onTrackPointerUp(event: PointerEvent): void {
    const target = scrubbing() ?? pointerSeek(event.clientX);
    setScrubbing(null);
    if (target !== null) seekTo(target);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {}
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  function onKeyDown(event: KeyboardEvent): void {
    if (props.shortcuts === false) return;
    if (!ownsKeyboard(playerId)) return;

    const active = (document.activeElement ?? null) as unknown as {
      tagName?: string;
      isContentEditable?: boolean;
      getAttribute?(name: string): string | null;
      closest?(selector: string): unknown;
      type?: string;
    } | null;
    const shortcut = resolveShortcut(event, active);
    if (!shortcut) return;

    switch (shortcut) {
      case 'exit-fullscreen':
        if (!fullscreen() && menu() === 'none') return; // nothing of ours to close
        if (menu() !== 'none') setMenu('none');
        else requestFullscreen();
        break;
      case 'toggle-play':
        if (props.source.kind === 'embed') return; // not ours to pause
        togglePlay();
        break;
      case 'seek-back':
      case 'seek-forward':
      case 'seek-back-large':
      case 'seek-forward-large': {
        const video = videoRef;
        if (!video) return;
        seekTo(seekBy(video.currentTime, seekDeltaFor(shortcut), video.duration));
        break;
      }
      case 'volume-up':
        changeVolume(volumeBy(volume(), VOLUME_STEP));
        break;
      case 'volume-down':
        changeVolume(volumeBy(volume(), -VOLUME_STEP));
        break;
      case 'toggle-mute':
        toggleMute();
        break;
      case 'toggle-fullscreen':
        requestFullscreen();
        break;
      case 'toggle-subtitles':
        toggleSubtitles();
        break;
    }
    // Only now, after a shortcut was definitely handled: preventing default on
    // a key we ignored would break the app's own bindings.
    event.preventDefault();
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  onMount(() => {
    registerKeyboardPlayer(playerId);
    window.addEventListener('keydown', onKeyDown);

    const onFullscreenChange = () => setFullscreen(document.fullscreenElement === containerRef);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    // The event is not the proof — see `pip.ts`. It is still worth listening
    // to, because it is how we learn the *user* closed the PiP window, and the
    // state read inside the handler is what we trust.
    const onPipChanged = () => {
      const active = isPipActive(videoRef, document);
      setPipActive(active);
    };
    videoRef?.addEventListener('enterpictureinpicture', onPipChanged);
    videoRef?.addEventListener('leavepictureinpicture', onPipChanged);
    videoRef?.addEventListener('webkitpresentationmodechanged', onPipChanged);

    setPipMode(detectPipMode(videoRef, document));

    props.onReady?.({
      snapshot: takeSnapshot,
      play: attemptPlay,
      pause: () => videoRef?.pause(),
      seek: seekTo,
      setVolume: changeVolume,
      setMuted: (next) => {
        if (next !== muted()) toggleMute();
      },
      setPlaybackRate: changeRate,
      setLevel: changeLevel,
      setSubtitleTrack: changeSubtitle,
      requestNativePip: async () => {
        const result = await requestPip(videoRef, document);
        setPipActive(isPipActive(videoRef, document));
        props.onPipChange?.(pipActive(), result);
        return result;
      },
      exitNativePip: async () => {
        const result = await exitPip(videoRef, document);
        setPipActive(isPipActive(videoRef, document));
        props.onPipChange?.(pipActive(), result);
        return result;
      },
      teardown,
      status,
      element: () => videoRef ?? null,
    });

    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      videoRef?.removeEventListener('enterpictureinpicture', onPipChanged);
      videoRef?.removeEventListener('leavepictureinpicture', onPipChanged);
      videoRef?.removeEventListener('webkitpresentationmodechanged', onPipChanged);
      unregisterKeyboardPlayer(playerId);
      void teardown();
    });
  });

  // Reload only when the media genuinely changed. `on(..., { defer: false })`
  // so the first run performs the initial load; the memo's equality check is
  // what stops a parent re-render from restarting the video.
  createEffect(
    on(
      () => sourceKey(props.source),
      () => {
        tornDown = false;
        void load();
      },
    ),
  );

  // ── Derived display values ─────────────────────────────────────────────────

  const displayTime = () => scrubbing() ?? currentTime();
  const bars = createMemo(() => bufferedBars(segments(), duration()));
  const progress = () => progressPercent(displayTime(), duration());
  const isLive = () =>
    (props.source.kind === 'hls' && props.source.live === true) ||
    duration() === Number.POSITIVE_INFINITY;
  const qualityMenu = createMemo(() => qualityOptions(levels(), t('video.quality.auto')));
  const showQuality = () => hasQualityChoice(levels());
  const showSubtitles = () => subtitleMenu().options.length > 0;
  const showPip = () => props.nativePip !== false && pipMode() !== 'none';
  const controlSize = () => (compact() ? 26 : 32);
  const iconSize = () => (compact() ? 13 : 15);

  return (
    <div
      ref={containerRef}
      class={props.class}
      data-minitv-player={playerId}
      data-status={status()}
      onPointerDown={() => claimKeyboard(playerId)}
      onPointerEnter={() => claimKeyboard(playerId)}
      style={{
        position: 'relative',
        display: 'flex',
        'flex-direction': 'column',
        background: '#000',
        'border-radius': compact() ? '6px' : '8px',
        overflow: 'hidden',
        'min-height': '0',
        ...props.style,
      }}
    >
      {/* ── The picture ────────────────────────────────────────────────── */}
      <div
        style={{
          position: 'relative',
          flex: '1',
          'min-height': '0',
          background: '#000',
        }}
      >
        <Show when={props.source.kind === 'embed'}>
          <Show when={embedSrc()}>
            {(src) => (
              <iframe
                src={src()}
                title={props.source.title ?? t('video.embed_title')}
                allow={iframeAllow(embedProvider())}
                allowfullscreen
                referrerpolicy="origin"
                style={{
                  display: 'block',
                  width: '100%',
                  height: '100%',
                  border: '0',
                }}
              />
            )}
          </Show>
        </Show>

        <Show when={props.source.kind !== 'embed'}>
          <video
            ref={videoRef}
            playsinline
            // Never `controls`: the platform's chrome is a second, differently
            // shaped set of controls over ours, and on WKWebView its
            // fullscreen button hands the video to the OS player.
            poster={props.source.kind === 'embed' ? undefined : props.source.poster}
            onPlay={() => setStatus('playing')}
            onPause={() => {
              // `pause` also fires as part of a normal `ended`, and reporting
              // that as `paused` loses the end-of-video state.
              if (status() !== 'ended') setStatus('paused');
            }}
            onEnded={() => {
              setStatus('ended');
              props.onEnded?.();
            }}
            onWaiting={() => setStatus('stalled')}
            onPlaying={() => setStatus('playing')}
            onTimeUpdate={onTimeUpdate}
            onLoadedMetadata={onLoadedMetadata}
            onDurationChange={() => setDuration(videoRef?.duration ?? Number.NaN)}
            onProgress={syncBuffered}
            onVolumeChange={() => {
              // The OS PiP window has its own volume slider, and the user
              // moving it must not be overwritten by our remembered value.
              const video = videoRef;
              if (!video) return;
              setVolume(volumeBy(video.volume, 0));
              setMuted(video.muted);
              // Remembered as well: a level set from the OS PiP window is as
              // much the user's choice as one set from our own slider.
              persistPrefs();
            }}
            onRateChange={() => setRate(nearestRate(videoRef?.playbackRate ?? 1))}
            onError={() => fail(classifyMediaError(videoRef?.error))}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              // `contain`, not `cover`: cropping someone's film to fill a
              // panel is not a decision a player gets to make.
              'object-fit': 'contain',
              background: '#000',
            }}
          >
            <For each={sourceSubtitles(props.source)}>
              {(track) => (
                <track
                  kind="subtitles"
                  src={track.url}
                  label={track.label}
                  srclang={track.lang}
                  default={track.default}
                />
              )}
            </For>
          </video>
        </Show>

        {/* Loading / stalled, over the picture rather than instead of it, so a
            buffering stream does not blank the frame the user was watching. */}
        <Show when={status() === 'loading' || status() === 'stalled'}>
          <div
            style={{
              position: 'absolute',
              inset: '0',
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'center',
              gap: '8px',
              'pointer-events': 'none',
              background: status() === 'loading' ? 'rgba(0,0,0,0.35)' : 'transparent',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                gap: '7px',
                padding: '6px 12px',
                'border-radius': '999px',
                background: 'rgba(0,0,0,0.6)',
                color: '#fff',
                'font-size': 'var(--font-caption)',
              }}
            >
              <Spinner />
              {status() === 'loading' ? t('video.loading') : t('video.buffering')}
            </span>
          </div>
        </Show>

        {/* The error card. Replaces the picture, because there is no picture. */}
        <Show when={status() === 'error' && error()}>
          {(current) => (
            <div
              style={{
                position: 'absolute',
                inset: '0',
                display: 'flex',
                'flex-direction': 'column',
                'align-items': 'center',
                'justify-content': 'center',
                gap: '10px',
                padding: '20px',
                'text-align': 'center',
                background: '#0b0b0d',
                color: '#fff',
              }}
            >
              <span style={{ color: 'var(--amber, #f0b429)' }}>
                <AlertIcon size={22} />
              </span>
              <span
                style={{
                  'font-size': 'var(--font-small)',
                  'font-weight': 'var(--font-weight-semibold)',
                  'max-width': '32ch',
                  'line-height': 'var(--line-height-base)',
                }}
              >
                {t(current().messageKey)}
              </span>
              <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
                <Show when={current().retryable}>
                  <button
                    onClick={() => void load()}
                    style={{
                      display: 'inline-flex',
                      'align-items': 'center',
                      gap: '6px',
                      padding: '5px 12px',
                      'border-radius': '6px',
                      border: '1px solid rgba(255,255,255,0.25)',
                      background: 'rgba(255,255,255,0.08)',
                      color: '#fff',
                      'font-size': 'var(--font-caption)',
                      'font-family': 'inherit',
                      cursor: 'pointer',
                    }}
                  >
                    <RetryIcon size={12} />
                    {t('video.retry')}
                  </button>
                </Show>
                <Show when={current().detail}>
                  <button
                    onClick={() => setShowDetail(!showDetail())}
                    style={{
                      padding: '5px 10px',
                      'border-radius': '6px',
                      border: '1px solid transparent',
                      background: 'transparent',
                      color: 'rgba(255,255,255,0.6)',
                      'font-size': 'var(--font-caption)',
                      'font-family': 'inherit',
                      cursor: 'pointer',
                    }}
                  >
                    {showDetail() ? t('video.details_hide') : t('video.details')}
                  </button>
                </Show>
              </div>
              {/* The raw string, untranslated. This is what goes in a bug
                  report, and translating it would make it unsearchable. */}
              <Show when={showDetail() && current().detail}>
                <code
                  style={{
                    'max-width': '46ch',
                    'font-family': 'var(--font-mono, monospace)',
                    'font-size': '10px',
                    color: 'rgba(255,255,255,0.55)',
                    'word-break': 'break-word',
                    'user-select': 'text',
                  }}
                >
                  {current().detail}
                </code>
              </Show>
            </div>
          )}
        </Show>

        {/* A notice, not an error: PiP declined while the video keeps playing. */}
        <Show when={pipNotice() && status() !== 'error' && error()}>
          {(current) => (
            <div
              style={{
                position: 'absolute',
                top: '8px',
                left: '8px',
                right: '8px',
                display: 'flex',
                'align-items': 'center',
                gap: '8px',
                padding: '6px 10px',
                'border-radius': '6px',
                background: 'rgba(0,0,0,0.78)',
                color: '#fff',
                'font-size': 'var(--font-caption)',
              }}
            >
              <AlertIcon size={13} />
              <span style={{ flex: '1', 'min-width': '0' }}>{t(current().messageKey)}</span>
              <button
                onClick={() => setPipNotice(false)}
                aria-label={t('common.close')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'rgba(255,255,255,0.7)',
                  cursor: 'pointer',
                  'font-family': 'inherit',
                  'font-size': 'var(--font-caption)',
                }}
              >
                ×
              </button>
            </div>
          )}
        </Show>
      </div>

      {/* ── The chrome ─────────────────────────────────────────────────── */}
      <Show when={!chromeless() && props.source.kind !== 'embed' && status() !== 'error'}>
        <div
          // The forward-compatible half of the drag contract. The window's
          // `MINITV_NO_DRAG_SELECTOR` already covers every control in this bar
          // by element type — the seek bar is a `role="slider"`, volume is an
          // `<input type="range">`, the rest are `<button>`s — so nothing
          // depends on this attribute today. It is here so that a control which
          // is none of those things still cannot start a window drag, which is
          // the one failure in this area that is worse than the others: a seek
          // bar that moves the window instead of seeking.
          data-minitv-controls
          style={{
            display: 'flex',
            'flex-direction': 'column',
            gap: compact() ? '2px' : '4px',
            // Horizontal and bottom padding clear the window's corner resize
            // grips; see `controlInset`.
            padding: compact()
              ? `4px ${inset(6)}px ${inset(6)}px`
              : `6px ${inset(10)}px ${inset(9)}px`,
            background: 'linear-gradient(to top, rgba(0,0,0,0.92), rgba(0,0,0,0.55))',
            'flex-shrink': '0',
          }}
        >
          {/* The seek bar. The buffered ranges are the point — see buffered.ts. */}
          <div
            ref={trackRef}
            role="slider"
            tabindex="-1"
            aria-label={t('video.seek')}
            aria-valuemin={0}
            aria-valuemax={Number.isFinite(duration()) ? Math.round(duration()) : 0}
            aria-valuenow={Math.round(displayTime())}
            aria-valuetext={formatTime(displayTime())}
            onPointerDown={onTrackPointerDown}
            onPointerMove={onTrackPointerMove}
            onPointerUp={onTrackPointerUp}
            onPointerCancel={onTrackPointerUp}
            style={{
              position: 'relative',
              height: compact() ? '14px' : '16px',
              display: 'flex',
              'align-items': 'center',
              cursor: isLive() ? 'default' : 'pointer',
              'touch-action': 'none',
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: '0',
                right: '0',
                height: '4px',
                'border-radius': '2px',
                background: 'rgba(255,255,255,0.22)',
                overflow: 'hidden',
              }}
            >
              {/* Every buffered range, not just the first. A seek backwards
                  leaves two, and drawing only `buffered.end(0)` is wrong in
                  exactly the case the user needs it to be right. */}
              <For each={bars()}>
                {(bar) => (
                  <div
                    style={{
                      position: 'absolute',
                      top: '0',
                      bottom: '0',
                      left: `${bar.left}%`,
                      width: `${bar.width}%`,
                      background: 'rgba(255,255,255,0.42)',
                    }}
                  />
                )}
              </For>
              <div
                style={{
                  position: 'absolute',
                  top: '0',
                  bottom: '0',
                  left: '0',
                  width: `${progress()}%`,
                  background: 'var(--accent, #6c8cff)',
                }}
              />
            </div>
            <Show when={!isLive()}>
              <div
                style={{
                  position: 'absolute',
                  left: `${progress()}%`,
                  width: compact() ? '9px' : '11px',
                  height: compact() ? '9px' : '11px',
                  'margin-left': compact() ? '-4.5px' : '-5.5px',
                  'border-radius': '50%',
                  background: 'var(--accent, #6c8cff)',
                  'box-shadow': '0 1px 4px rgba(0,0,0,0.5)',
                  'pointer-events': 'none',
                }}
              />
            </Show>
          </div>

          {/* The control row. */}
          <div style={{ display: 'flex', 'align-items': 'center', gap: compact() ? '2px' : '4px' }}>
            <ControlButton
              label={status() === 'playing' ? t('video.pause') : t('video.play')}
              size={controlSize()}
              onClick={togglePlay}
            >
              <Show when={status() === 'playing'} fallback={<PlayIcon size={iconSize()} />}>
                <PauseIcon size={iconSize()} />
              </Show>
            </ControlButton>

            <ControlButton
              label={muted() ? t('video.unmute') : t('video.mute')}
              size={controlSize()}
              onClick={toggleMute}
            >
              <Show
                when={!muted() && volume() > 0}
                fallback={<VolumeMuteIcon size={iconSize()} />}
              >
                <Show when={volume() > 0.5} fallback={<VolumeLowIcon size={iconSize()} />}>
                  <VolumeHighIcon size={iconSize()} />
                </Show>
              </Show>
            </ControlButton>

            {/* The slider is the first thing to go in compact: at 26px tall
                there is no room for a usable one, and the keyboard and the
                mute button both still work. */}
            <Show when={!compact()}>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={muted() ? 0 : volume()}
                aria-label={t('video.volume')}
                onInput={(event) => changeVolume(Number(event.currentTarget.value))}
                style={{
                  width: '68px',
                  'accent-color': 'var(--accent, #6c8cff)',
                  cursor: 'pointer',
                }}
              />
            </Show>

            <span
              style={{
                'font-size': 'var(--font-caption)',
                color: 'rgba(255,255,255,0.78)',
                'font-variant-numeric': 'tabular-nums',
                padding: '0 4px',
                'white-space': 'nowrap',
              }}
            >
              <Show when={!isLive()} fallback={<LiveBadge />}>
                {formatTime(displayTime())}
                {' / '}
                {formatTime(duration())}
              </Show>
            </span>

            <span style={{ flex: '1' }} />

            <Show when={showSubtitles()}>
              <ControlButton
                label={t('video.subtitles')}
                size={controlSize()}
                active={selectedSubtitle() !== SUBTITLES_OFF}
                onClick={() => setMenu(menu() === 'subtitles' ? 'none' : 'subtitles')}
              >
                <SubtitlesIcon size={iconSize()} />
              </ControlButton>
            </Show>

            {/* Quality exists only when hls.js gave us more than one level.
                Hidden — not disabled — for `file`, for `embed`, for native HLS
                and for a single-variant manifest. A dead dropdown is a worse
                answer than no dropdown. */}
            <Show when={showQuality() && !compact()}>
              <MenuButton
                label={`${t('video.quality')}: ${activeQualityLabel(
                  levels(),
                  selectedLevel(),
                  resolvedLevel(),
                  t('video.quality.auto'),
                )}`}
                compact={compact()}
                onClick={() => setMenu(menu() === 'quality' ? 'none' : 'quality')}
              >
                {activeQualityLabel(
                  levels(),
                  selectedLevel(),
                  resolvedLevel(),
                  t('video.quality.auto'),
                )}
              </MenuButton>
            </Show>

            <Show when={!compact()}>
              <MenuButton
                label={t('video.speed')}
                compact={compact()}
                onClick={() => setMenu(menu() === 'speed' ? 'none' : 'speed')}
              >
                {formatRate(rate())}
              </MenuButton>
            </Show>

            {/* Compact collapses quality and speed behind one button. */}
            <Show when={compact()}>
              <ControlButton
                label={t('video.settings')}
                size={controlSize()}
                onClick={() => setMenu(menu() === 'settings' ? 'none' : 'settings')}
              >
                <SettingsIcon size={iconSize()} />
              </ControlButton>
            </Show>

            <Show when={showPip()}>
              <ControlButton
                label={pipActive() ? t('video.pip.exit') : t('video.pip')}
                size={controlSize()}
                active={pipActive()}
                onClick={() => void toggleNativePip()}
              >
                <PictureInPictureIcon size={iconSize()} />
              </ControlButton>
            </Show>

            <Show when={props.onRequestPopOut}>
              <ControlButton
                label={t('video.pop_out')}
                size={controlSize()}
                onClick={popOut}
              >
                <PictureInPictureIcon size={iconSize()} />
              </ControlButton>
            </Show>

            <ControlButton
              label={fullscreen() ? t('video.fullscreen_exit') : t('video.fullscreen')}
              size={controlSize()}
              onClick={requestFullscreen}
            >
              <Show when={fullscreen()} fallback={<FullscreenEnterIcon size={iconSize()} />}>
                <FullscreenExitIcon size={iconSize()} />
              </Show>
            </ControlButton>
          </div>
        </div>
      </Show>

      {/* ── Menus ──────────────────────────────────────────────────────── */}
      <Show when={menu() !== 'none'}>
        {/*
          Marked as well as the bar, and that is not redundancy: this popover is
          a *sibling* of the control bar, so the bar's attribute does not cover
          it. Its rows are `<button>`s, so the selector already catches them —
          this is the same forward-compatible guard, for the same reason.
        */}
        <div
          data-minitv-controls
          style={{
            position: 'absolute',
            right: `${inset(8)}px`,
            bottom: compact() ? '44px' : '58px',
            'min-width': '132px',
            'max-height': '240px',
            'overflow-y': 'auto',
            padding: '4px',
            'border-radius': '8px',
            background: 'rgba(16,16,20,0.97)',
            border: '1px solid rgba(255,255,255,0.12)',
            'box-shadow': '0 8px 28px rgba(0,0,0,0.5)',
            'z-index': '4',
          }}
        >
          <Show when={menu() === 'quality' || menu() === 'settings'}>
            <Show when={showQuality()}>
              <MenuHeading>{t('video.quality')}</MenuHeading>
              <For each={qualityMenu()}>
                {(option) => (
                  <MenuRow
                    selected={option.level === selectedLevel()}
                    onClick={() => changeLevel(option.level)}
                  >
                    {option.label}
                    <Show when={option.detail}>
                      <span style={{ color: 'rgba(255,255,255,0.45)', 'margin-left': '6px' }}>
                        {option.detail}
                      </span>
                    </Show>
                  </MenuRow>
                )}
              </For>
            </Show>
          </Show>

          <Show when={menu() === 'speed' || menu() === 'settings'}>
            <MenuHeading>{t('video.speed')}</MenuHeading>
            <For each={PLAYBACK_RATES}>
              {(option) => (
                <MenuRow selected={option === rate()} onClick={() => changeRate(option)}>
                  {formatRate(option)}
                </MenuRow>
              )}
            </For>
          </Show>

          <Show when={menu() === 'subtitles'}>
            <MenuHeading>{t('video.subtitles')}</MenuHeading>
            <MenuRow
              selected={selectedSubtitle() === SUBTITLES_OFF}
              onClick={() => changeSubtitle(SUBTITLES_OFF)}
            >
              {t('video.subtitles.off')}
            </MenuRow>
            <For each={subtitleMenu().options}>
              {(option) => (
                <MenuRow
                  selected={option.id === selectedSubtitle()}
                  onClick={() => changeSubtitle(option.id)}
                >
                  {option.label}
                  <Show when={option.forced}>
                    <span style={{ color: 'rgba(255,255,255,0.45)', 'margin-left': '6px' }}>
                      {t('video.subtitles.forced')}
                    </span>
                  </Show>
                </MenuRow>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
};

/**
 * Reload key: changes exactly when the media changes.
 *
 * Not `JSON.stringify(source)` — that includes the title and the poster, so a
 * parent that recomputes a label would restart the video.
 */
function sourceKey(source: MiniTvSource): string {
  return source.kind === 'embed'
    ? `embed:${source.provider}:${source.videoId}`
    : `${source.kind}:${source.url}`;
}

function isPlayerError(value: unknown): value is MiniTvPlayerError {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as MiniTvPlayerError).code === 'string' &&
    typeof (value as MiniTvPlayerError).messageKey === 'string'
  );
}

// ── Small pieces of chrome ───────────────────────────────────────────────────

const ControlButton: Component<{
  label: string;
  size: number;
  active?: boolean;
  onClick: () => void;
  children: JSX.Element;
}> = (props) => (
  <button
    type="button"
    title={props.label}
    aria-label={props.label}
    aria-pressed={props.active}
    onClick={props.onClick}
    style={{
      display: 'inline-flex',
      'align-items': 'center',
      'justify-content': 'center',
      width: `${props.size}px`,
      height: `${props.size}px`,
      'flex-shrink': '0',
      'border-radius': '5px',
      border: 'none',
      background: props.active ? 'rgba(255,255,255,0.18)' : 'transparent',
      color: props.active ? '#fff' : 'rgba(255,255,255,0.84)',
      cursor: 'pointer',
      'font-family': 'inherit',
      transition: 'background 100ms, color 100ms',
    }}
    onMouseEnter={(event) => {
      event.currentTarget.style.background = 'rgba(255,255,255,0.14)';
      event.currentTarget.style.color = '#fff';
    }}
    onMouseLeave={(event) => {
      event.currentTarget.style.background = props.active
        ? 'rgba(255,255,255,0.18)'
        : 'transparent';
      event.currentTarget.style.color = props.active ? '#fff' : 'rgba(255,255,255,0.84)';
    }}
  >
    {props.children}
  </button>
);

const MenuButton: Component<{
  label: string;
  compact: boolean;
  onClick: () => void;
  children: JSX.Element;
}> = (props) => (
  <button
    type="button"
    title={props.label}
    aria-label={props.label}
    onClick={props.onClick}
    style={{
      height: props.compact ? '22px' : '26px',
      padding: '0 8px',
      'border-radius': '5px',
      border: 'none',
      background: 'transparent',
      color: 'rgba(255,255,255,0.84)',
      'font-size': 'var(--font-caption)',
      'font-family': 'inherit',
      'font-variant-numeric': 'tabular-nums',
      'white-space': 'nowrap',
      cursor: 'pointer',
    }}
    onMouseEnter={(event) => {
      event.currentTarget.style.background = 'rgba(255,255,255,0.14)';
    }}
    onMouseLeave={(event) => {
      event.currentTarget.style.background = 'transparent';
    }}
  >
    {props.children}
  </button>
);

const MenuHeading: Component<{ children: JSX.Element }> = (props) => (
  <div
    style={{
      padding: '5px 9px 3px',
      'font-size': '10px',
      'letter-spacing': 'var(--letter-spacing-wide, 0.04em)',
      'text-transform': 'uppercase',
      color: 'rgba(255,255,255,0.42)',
    }}
  >
    {props.children}
  </div>
);

const MenuRow: Component<{
  selected: boolean;
  onClick: () => void;
  children: JSX.Element;
}> = (props) => (
  <button
    type="button"
    role="menuitemradio"
    aria-checked={props.selected}
    onClick={props.onClick}
    style={{
      display: 'flex',
      'align-items': 'center',
      width: '100%',
      padding: '6px 9px',
      'border-radius': '5px',
      border: 'none',
      background: props.selected ? 'rgba(255,255,255,0.12)' : 'transparent',
      color: props.selected ? '#fff' : 'rgba(255,255,255,0.8)',
      'font-size': 'var(--font-caption)',
      'font-family': 'inherit',
      'text-align': 'left',
      cursor: 'pointer',
    }}
    onMouseEnter={(event) => {
      event.currentTarget.style.background = 'rgba(255,255,255,0.1)';
    }}
    onMouseLeave={(event) => {
      event.currentTarget.style.background = props.selected
        ? 'rgba(255,255,255,0.12)'
        : 'transparent';
    }}
  >
    {props.children}
  </button>
);

const LiveBadge: Component = () => (
  <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px' }}>
    <span
      style={{
        width: '6px',
        height: '6px',
        'border-radius': '50%',
        background: 'var(--red, #e5484d)',
      }}
    />
    {t('video.live')}
  </span>
);

/**
 * Spun by SMIL rather than CSS.
 *
 * A `@keyframes` rule would have to live in `index.css`, which this component
 * does not own and which would make the player's loading state depend on a
 * file edit landing in a different agent's branch. `animateTransform` ships
 * inside the component, works in WebKit and in WebView2, and keeps turning
 * while the main thread is busy demuxing — which is precisely when it is on
 * screen.
 */
const Spinner: Component = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ 'flex-shrink': 0 }}>
    <circle
      cx="12"
      cy="12"
      r="9"
      fill="none"
      stroke="rgba(255,255,255,0.3)"
      stroke-width="3"
    />
    <path
      d="M12 3a9 9 0 0 1 9 9"
      fill="none"
      stroke="#fff"
      stroke-width="3"
      stroke-linecap="round"
    >
      <animateTransform
        attributeName="transform"
        type="rotate"
        from="0 12 12"
        to="360 12 12"
        dur="0.7s"
        repeatCount="indefinite"
      />
    </path>
  </svg>
);

export default MiniTvPlayer;
export { initialStateFromSnapshot };
