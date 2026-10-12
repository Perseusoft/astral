/**
 * The hls.js attachment, kept behind a seam.
 *
 * ## Why a wrapper and not `new Hls()` in the component
 *
 * Three reasons, in order of how much they cost if ignored.
 *
 * **Teardown.** An hls.js instance owns a `MediaSource`, a handful of
 * `SourceBuffer`s, a web worker and several timers. Dropping the reference does
 * not free any of it, and a leaked instance keeps appending — which, once
 * Picture-in-Picture puts a second player in a second window, is audible: two
 * decoders, two audio streams, one video. Rust will only hand audio ownership
 * to the new window once the old one confirms teardown, so teardown has to be
 * a single function that is impossible to half-do. It is `engine.destroy()`,
 * and it is idempotent.
 *
 * **The bundle.** `hls.js` is about 8 MB of `dist`. Importing it at module
 * scope puts it in the main chunk, where every Astral user pays for it whether
 * or not they ever open a video. It is loaded with a dynamic `import()` on
 * first use.
 *
 * **Testability.** jsdom has no Media Source Extensions, so real HLS playback
 * cannot be exercised in a headless test — not partially, not with a shim.
 * What *can* be tested is every decision this module makes, provided the
 * library arrives through an injectable factory. That is what `HlsFactory` is,
 * and the tests supply a fake that records calls. The boundary is exact: the
 * mapping from hls.js events to player state is covered; the mapping from MSE
 * buffers to pixels is not covered by anything but running the app.
 *
 * ## Native HLS is a real path, not a fallback to nothing
 *
 * WKWebView plays HLS natively from a plain `<video src>`. When MSE is absent
 * (iOS without `ManagedMediaSource`) that is the only path, and it works —
 * but it offers no level list, so the quality menu genuinely has nothing to
 * show and is hidden. `mode` says which path is live, so the chrome can tell
 * the truth about what it can control.
 */

import { classifyHlsError, playerError, type MiniTvPlayerError } from './errors';
import type { HlsLevelLike } from './quality';
import type { HlsSubtitleTrackLike } from './subtitles';

/** Which machinery is driving the element. */
export type HlsPlaybackMode = 'hls.js' | 'native';

/** The subset of an `Hls` instance this module drives. */
export interface HlsInstanceLike {
  loadSource(url: string): void;
  attachMedia(media: HTMLVideoElement): void;
  detachMedia?(): void;
  destroy(): void;
  on(event: string, listener: (event: string, data: unknown) => void): void;
  off?(event: string, listener: (event: string, data: unknown) => void): void;
  startLoad?(startPosition?: number): void;
  stopLoad?(): void;
  recoverMediaError?(): void;
  levels: HlsLevelLike[];
  currentLevel: number;
  nextLevel?: number;
  loadLevel?: number;
  subtitleTracks: HlsSubtitleTrackLike[];
  subtitleTrack: number;
  subtitleDisplay?: boolean;
}

/** The static surface: a constructor plus `isSupported`. */
export interface HlsFactory {
  new (config?: Record<string, unknown>): HlsInstanceLike;
  isSupported(): boolean;
  Events: Record<string, string>;
  ErrorTypes?: Record<string, string>;
}

/**
 * Event names, written out rather than read from `Hls.Events`.
 *
 * Deliberate: these are the string values hls.js emits, they are part of its
 * public API, and spelling them here means the test fake does not have to
 * reproduce the whole `Events` enum to be useful. The values are checked
 * against `Hls.Events` at attach time — see `assertEventNames` — so a rename
 * in a future hls.js fails loudly at startup instead of silently never firing.
 */
export const HLS_EVENTS = {
  manifestParsed: 'hlsManifestParsed',
  levelSwitched: 'hlsLevelSwitched',
  levelsUpdated: 'hlsLevelsUpdated',
  subtitleTracksUpdated: 'hlsSubtitleTracksUpdated',
  subtitleTrackSwitch: 'hlsSubtitleTrackSwitch',
  error: 'hlsError',
} as const;

export interface HlsEngineCallbacks {
  /** The manifest parsed: levels and subtitle tracks are now readable. */
  onReady?: (info: { levels: HlsLevelLike[]; subtitleTracks: HlsSubtitleTrackLike[] }) => void;
  /** ABR or the user moved the level. Carries the resolved index. */
  onLevelSwitched?: (level: number) => void;
  /** The level or subtitle lists changed mid-stream (a live playlist can). */
  onTracksChanged?: (info: {
    levels: HlsLevelLike[];
    subtitleTracks: HlsSubtitleTrackLike[];
  }) => void;
  /** Only ever called with an error the player should show. */
  onError?: (error: MiniTvPlayerError) => void;
  /** A non-fatal hiccup hls.js recovered from, for the log. */
  onWarning?: (error: MiniTvPlayerError) => void;
}

export interface HlsEngineOptions {
  /** Where the library comes from. Omit in the app; supply a fake in tests. */
  factory?: HlsFactory;
  /** Extra hls.js config, merged over the defaults below. */
  config?: Record<string, unknown>;
  /** Resume position, handed to hls.js so the first fragment fetched is the right one. */
  startPosition?: number;
}

/**
 * What the component holds. Every method is safe to call after `destroy`.
 *
 * That last property is not pedantry: teardown races a `timeupdate` handler, a
 * pending `play()` promise and a user click, and every one of those can reach
 * a method here after the instance is gone.
 */
export interface HlsEngine {
  readonly mode: HlsPlaybackMode;
  /** `null` on the native path — there is no instance to talk to. */
  readonly instance: HlsInstanceLike | null;
  levels(): HlsLevelLike[];
  subtitleTracks(): HlsSubtitleTrackLike[];
  /** `-1` for auto. A no-op on the native path, where there is no choice. */
  setLevel(level: number): void;
  /** The level the user asked for (`-1` = auto). */
  selectedLevel(): number;
  /** The level ABR actually resolved, or `-1` before it settles. */
  resolvedLevel(): number;
  /** `-1` for off. */
  setSubtitleTrack(id: number): void;
  selectedSubtitleTrack(): number;
  /** Ask hls.js to resume after a recoverable network error. */
  retry(): void;
  /** Release everything. Idempotent, and never throws. */
  destroy(): void;
  /** Has `destroy` already run? */
  destroyed(): boolean;
}

/**
 * hls.js configuration.
 *
 * `enableWorker` because demuxing on the main thread stutters the whole app,
 * and Astral's main thread is also drawing panels. The two buffer figures are
 * tuned down from hls.js's defaults on purpose: the Mini TV is a small window,
 * often one of several panels, and a 60 MB buffer per player is not a budget
 * this app has. `lowLatencyMode` stays on for live streams, which is the only
 * place it does anything.
 */
const DEFAULT_CONFIG: Record<string, unknown> = {
  enableWorker: true,
  lowLatencyMode: true,
  backBufferLength: 30,
  maxBufferLength: 20,
  maxMaxBufferLength: 60,
  // hls.js renders WebVTT into the element's `textTracks`, which is what the
  // subtitle menu reads on the native path too. Off by default so a stream
  // with subtitles does not start with them burned on.
  renderTextTracksNatively: true,
  subtitleDisplay: false,
};

/** Can this webview play HLS from a plain `src`, with no library? */
export function supportsNativeHls(video: HTMLVideoElement | null | undefined): boolean {
  if (!video || typeof video.canPlayType !== 'function') return false;
  // Both spellings: the first is the registered type, the second is what older
  // WebKit answers to, and a webview can know one and not the other.
  return (
    video.canPlayType('application/vnd.apple.mpegurl') !== '' ||
    video.canPlayType('application/x-mpegURL') !== ''
  );
}

/**
 * Check our hardcoded event names against the library's own enum.
 *
 * If hls.js ever renames an event, the symptom without this is a player that
 * loads and then never leaves its loading state — no error, no log line,
 * nothing to grep. One throw at attach time is a far better day.
 */
export function assertEventNames(factory: HlsFactory): void {
  const events = factory.Events;
  if (!events) return; // a fake that does not model the enum; nothing to check
  const known = new Set(Object.values(events));
  const missing = Object.entries(HLS_EVENTS)
    .filter(([, value]) => !known.has(value))
    .map(([key, value]) => `${key} (${value})`);
  if (missing.length > 0) {
    throw new Error(
      `hls.js no longer emits: ${missing.join(', ')} — update HLS_EVENTS in hls-engine.ts`,
    );
  }
}

/**
 * Attach HLS playback to an element.
 *
 * Resolves with an engine, or rejects with a `MiniTvPlayerError` already
 * classified — the caller never has to interpret an hls.js internal.
 */
export async function createHlsEngine(
  video: HTMLVideoElement,
  url: string,
  callbacks: HlsEngineCallbacks = {},
  options: HlsEngineOptions = {},
): Promise<HlsEngine> {
  const factory = options.factory ?? (await loadHlsFactory());

  if (!factory || !factory.isSupported()) {
    // No MSE. Native HLS is the only remaining path, and on WKWebView it is a
    // good one — it just cannot offer a level list.
    if (supportsNativeHls(video)) {
      video.src = url;
      return nativeEngine(video);
    }
    throw playerError(
      'no-mse',
      'Hls.isSupported() is false and the webview does not advertise application/vnd.apple.mpegurl',
    );
  }

  assertEventNames(factory);

  const config: Record<string, unknown> = { ...DEFAULT_CONFIG, ...options.config };
  if (typeof options.startPosition === 'number' && options.startPosition > 0) {
    // Handed to hls.js rather than set as `video.currentTime` afterwards: this
    // way the very first fragment fetched is the one at the resume point, and
    // the user never sees or hears the opening of the stream. Seeking after
    // the fact costs a wasted fragment and a visible jump.
    config.startPosition = options.startPosition;
  }

  const hls = new factory(config);
  let destroyed = false;
  // `selectedLevel` is tracked separately from `hls.currentLevel` because the
  // latter reports what ABR resolved, and the two are different facts — see
  // `state.ts` on why only the user's choice survives a handoff.
  let selected = -1;

  const listeners: [string, (event: string, data: unknown) => void][] = [];
  const on = (event: string, listener: (event: string, data: unknown) => void) => {
    listeners.push([event, listener]);
    hls.on(event, listener);
  };

  on(HLS_EVENTS.manifestParsed, () => {
    if (destroyed) return;
    callbacks.onReady?.({
      levels: hls.levels ?? [],
      subtitleTracks: hls.subtitleTracks ?? [],
    });
  });

  on(HLS_EVENTS.levelSwitched, (_event, data) => {
    if (destroyed) return;
    const level = (data as { level?: number } | null)?.level;
    callbacks.onLevelSwitched?.(typeof level === 'number' ? level : -1);
  });

  const tracksChanged = () => {
    if (destroyed) return;
    callbacks.onTracksChanged?.({
      levels: hls.levels ?? [],
      subtitleTracks: hls.subtitleTracks ?? [],
    });
  };
  on(HLS_EVENTS.levelsUpdated, tracksChanged);
  on(HLS_EVENTS.subtitleTracksUpdated, tracksChanged);
  on(HLS_EVENTS.subtitleTrackSwitch, tracksChanged);

  on(HLS_EVENTS.error, (_event, data) => {
    if (destroyed) return;
    const classified = classifyHlsError(data as Parameters<typeof classifyHlsError>[0]);
    // Non-fatal errors are constant during healthy playback — a retried
    // fragment, a nudged stall. Routing them to `onError` would paint an error
    // over a working video, so they go to the log instead.
    if (classified.fatal) callbacks.onError?.(classified);
    else callbacks.onWarning?.(classified);
  });

  hls.attachMedia(video);
  hls.loadSource(url);

  return {
    mode: 'hls.js',
    instance: hls,
    levels: () => (destroyed ? [] : (hls.levels ?? [])),
    subtitleTracks: () => (destroyed ? [] : (hls.subtitleTracks ?? [])),
    setLevel(level) {
      if (destroyed) return;
      selected = level;
      hls.currentLevel = level;
    },
    selectedLevel: () => selected,
    resolvedLevel: () => (destroyed ? -1 : (hls.currentLevel ?? -1)),
    setSubtitleTrack(id) {
      if (destroyed) return;
      hls.subtitleTrack = id;
      // `subtitleDisplay` is a separate switch in hls.js: setting a track
      // without it leaves the cues parsed and invisible, which is the bug that
      // reads as "subtitles do not work".
      if (typeof hls.subtitleDisplay === 'boolean') hls.subtitleDisplay = id >= 0;
    },
    selectedSubtitleTrack: () => (destroyed ? -1 : (hls.subtitleTrack ?? -1)),
    retry() {
      if (destroyed) return;
      // The order matters. `recoverMediaError` re-creates the MediaSource and
      // is the only thing that clears an append failure; `startLoad` resumes a
      // network one. Doing both covers every error we mark retryable without
      // the caller having to know which kind it had.
      try {
        hls.recoverMediaError?.();
      } catch {
        /* nothing to recover from */
      }
      try {
        hls.startLoad?.();
      } catch {
        /* already loading */
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      // Listeners off before destroy: hls.js emits during teardown, and a
      // handler that touches a half-destroyed instance throws inside the
      // component's cleanup — where it would abort the rest of the cleanup and
      // leak the element.
      for (const [event, listener] of listeners) {
        try {
          hls.off?.(event, listener);
        } catch {}
      }
      listeners.length = 0;
      try {
        hls.stopLoad?.();
      } catch {}
      try {
        hls.detachMedia?.();
      } catch {}
      try {
        hls.destroy();
      } catch {}
      releaseElement(video);
    },
    destroyed: () => destroyed,
  };
}

/** The native path: the element is doing all of it. */
function nativeEngine(video: HTMLVideoElement): HlsEngine {
  let destroyed = false;
  return {
    mode: 'native',
    instance: null,
    // Empty, truthfully: native HLS exposes no level list, so the quality menu
    // has nothing to offer and `hasQualityChoice` hides it. Inventing entries
    // here would be a menu whose selections do nothing.
    levels: () => [],
    subtitleTracks: () => [],
    setLevel: () => {},
    selectedLevel: () => -1,
    resolvedLevel: () => -1,
    setSubtitleTrack: () => {},
    selectedSubtitleTrack: () => -1,
    retry() {
      if (destroyed) return;
      try {
        video.load();
      } catch {}
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      releaseElement(video);
    },
    destroyed: () => destroyed,
  };
}

/**
 * Let the element go.
 *
 * `removeAttribute('src')` then `load()` is the documented incantation for
 * making a media element drop its resource. Setting `src = ''` instead makes
 * the element resolve the empty string against the document URL and fetch the
 * page itself, which on `tauri://localhost` is a 404 and a spurious
 * `MEDIA_ERR_SRC_NOT_SUPPORTED` fired at a component that is unmounting.
 */
function releaseElement(video: HTMLVideoElement): void {
  try {
    video.removeAttribute('src');
    video.load();
  } catch {}
}

/**
 * Load hls.js on demand.
 *
 * Returns `null` rather than throwing when the import fails, so the caller can
 * still try the native path — a failed chunk load on a flaky connection should
 * not stop a WKWebView that could have played the stream by itself.
 */
async function loadHlsFactory(): Promise<HlsFactory | null> {
  try {
    const module = await import('hls.js');
    return (module.default ?? module) as unknown as HlsFactory;
  } catch {
    return null;
  }
}
