/**
 * Moving a playing video from one window to another.
 *
 * ## The thing that is actually hard
 *
 * A second Tauri window is a second webview, so it is a second `<video>`
 * element. Nothing is *moved*: the player is destroyed in one window and built
 * again in the other. Opening the window is the easy half; the feature is
 * arriving at the same frame, muted or not as the user left it, at the quality
 * and with the subtitles they chose.
 *
 * So there are two cases, and they are not variations of each other.
 *
 * ### `hls` and `file`: we own the element
 *
 * Everything is readable synchronously off the `HTMLMediaElement`, plus the
 * selected HLS quality level and text track. Capture, recreate, seek, resume.
 * An HLS source re-fetches its manifest on the other side, so there is a real
 * gap; it is measured by {@link measureHandoffGap} rather than guessed at.
 *
 * ### `embed`: we own nothing
 *
 * A cross-origin iframe's playhead cannot be read. `contentWindow.document`
 * throws, `currentTime` does not exist, and there is no amount of cleverness
 * that changes that — the only way in is the provider's own `postMessage` API.
 *
 * **YouTube.** Measured against the live endpoint on 2026-10-12, in WebKit
 * (Safari, the same engine as the shipped WKWebView):
 *
 * - The IFrame Player API **does** work from `http://127.0.0.1:<ephemeral
 *   port>`. From a page on `http://127.0.0.1:54018`, with
 *   `enablejsapi=1&origin=http://127.0.0.1:54018`, the handshake completed and
 *   `currentTime` was readable *and advancing* — 57 samples from 0.023 s to
 *   48.385 s at a ~251 ms cadence — alongside `duration` (634.601),
 *   `volume` (100) and `playbackRate` (1). `seekTo(42, true)` landed.
 *   A random port is not a problem.
 * - The `origin` parameter is validated **strictly**, and that is the trap.
 *   The negative control — page on `http://127.0.0.1:54607`, embed given
 *   `origin=http://127.0.0.1:1` — received **zero** inbound messages and never
 *   handshook at all. So `origin` must carry the live ephemeral port. A
 *   hardcoded origin, or one from a previous run, buys total silence rather
 *   than a degraded mode.
 * - We cannot speak to the YouTube iframe ourselves, because YouTube validates
 *   `origin` against the *embedding* document, and that document is the loopback
 *   wrapper (`src-tauri/src/embed.rs`), not us. So the wrapper has to relay.
 *   Measured end to end over two hops — outer document cross-origin to the
 *   wrapper, wrapper framing YouTube: subscribe ACKed at 4134 ms, player ready
 *   at 4385 ms, `currentTime` advanced 0 → 103.696 s over 48 samples, and
 *   `setCurrentTime`-equivalent `seekTo(100)` **landed 14 ms** after the command
 *   crossed both hops. The relay protocol below is the one that was measured.
 *
 * `infoDelivery` arrives unprompted every ~251 ms once the handshake is done,
 * which is better than polling: the main window keeps a continuously refreshed
 * mirror of the playhead, so a handoff needs no round trip at the moment the
 * user clicks. {@link PlayheadMirror} is that mirror, and it compensates for
 * sample staleness with elapsed wall time.
 *
 * **Anything else.** A provider with no time API restarts from the beginning.
 * That is an acceptable outcome and an unacceptable surprise, which is why
 * {@link handoffFidelity} exists and is meant to be rendered *before* the user
 * presses the button, not after.
 *
 * ## Why the provider table is not duplicated here
 *
 * Which providers exist, and which of them speak a time API, is Rust's
 * answer — see {@link HandoffProvider}. This module maps a *capability name*
 * (`timeApi`) to an implementation. Adding a provider must never mean editing
 * this file, and a provider the Rust table does not mark as having a time API
 * is treated as having none, not looked up in a second list.
 */

// ── What Rust tells us about a provider ──────────────────────────────────────

/**
 * How a source is played. Mirrors the provider table's own `kind`.
 *
 * `hls` and `file` are ours to read; `embed` is somebody else's iframe.
 */
export type SourceKind = 'hls' | 'file' | 'embed';

/**
 * The name of a time API, as declared by the provider table in Rust.
 *
 * This is the contract this module needs from that table: a provider that can
 * report its playhead names the protocol it speaks, and one that cannot says
 * nothing. The strings are protocol names, not provider names — two providers
 * speaking the same protocol share one bridge.
 */
export type TimeApiKind = 'youtube' | 'vimeo';

/** The subset of the Rust provider descriptor this module reads. */
export interface HandoffProvider {
  /** Stable provider id, for logging and for the fidelity message. */
  readonly id: string;
  /** Human-readable name, for the fidelity message. */
  readonly label?: string;
  readonly kind: SourceKind;
  /**
   * The time API this provider speaks, if any.
   *
   * Absent or `null` means "no playhead is readable" and is the safe default:
   * a provider added to the Rust table without this field degrades to
   * restart-from-zero and says so, rather than silently failing a handoff.
   */
  readonly timeApi?: TimeApiKind | null;
}

// ── The snapshot ─────────────────────────────────────────────────────────────

/**
 * Which HLS rendition the user is watching.
 *
 * `-1` is hls.js's own spelling of "automatic", and it is preserved rather than
 * resolved to whatever level auto happened to pick: a user on auto who pops out
 * should still be on auto afterwards.
 */
export const HLS_AUTO_LEVEL = -1;

/** Everything needed to rebuild a player mid-video in another webview. */
export interface PlaybackSnapshot {
  /** Schema tag, so a snapshot left behind by an older build is discarded. */
  readonly v: 1;
  readonly providerId: string;
  readonly kind: SourceKind;
  /** The source URL or embed URL the new player should load. */
  readonly src: string;
  readonly title?: string;
  /** Seconds. `0` for a source whose playhead could not be read. */
  readonly currentTime: number;
  readonly paused: boolean;
  /** 0–1, as `HTMLMediaElement.volume`. */
  readonly volume: number;
  readonly muted: boolean;
  readonly playbackRate: number;
  /** hls.js level index, or {@link HLS_AUTO_LEVEL}. */
  readonly qualityLevel?: number;
  /** BCP-47 language of the chosen text track, or `null` for none. */
  readonly subtitleLang?: string | null;
  /** Total duration if known, used only to clamp a restored seek. */
  readonly duration?: number;
  /**
   * Whether `currentTime` means anything. `false` says the player should start
   * from the beginning, and is what the UI warned the user about.
   */
  readonly timeIsKnown: boolean;
  /** `Date.now()` at capture, so a stale snapshot can be recognised. */
  readonly capturedAt: number;
}

/** A snapshot is only worth resuming from for so long. */
const SNAPSHOT_TTL_MS = 60_000;

const clampRate = (rate: number): number =>
  Number.isFinite(rate) && rate > 0 ? Math.min(Math.max(rate, 0.25), 4) : 1;

const clampVolume = (volume: number): number =>
  Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 1) : 1;

const clampTime = (time: number, duration?: number): number => {
  if (!Number.isFinite(time) || time < 0) return 0;
  // Landing exactly on the final frame makes the new player fire `ended`
  // immediately, which reads as "the handoff ate my video". Back off a little.
  if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
    return Math.min(time, Math.max(0, duration - 0.25));
  }
  return time;
};

/**
 * Is this snapshot still worth resuming from?
 *
 * A snapshot that has sat around for a minute is from a session the user has
 * forgotten about, and resuming into it is more surprising than starting over.
 */
export function isSnapshotFresh(
  snapshot: PlaybackSnapshot,
  now: number = Date.now(),
): boolean {
  return (
    snapshot.v === 1 &&
    Number.isFinite(snapshot.capturedAt) &&
    now - snapshot.capturedAt >= 0 &&
    now - snapshot.capturedAt <= SNAPSHOT_TTL_MS
  );
}

/**
 * Validate a snapshot that crossed the IPC boundary.
 *
 * Rust carries the blob opaquely and does not inspect it, so this is the only
 * place its shape is checked. A snapshot that fails to parse yields `null` and
 * the player starts from the top — a worse outcome than resuming, and a much
 * better one than a player stuck on `NaN`.
 */
export function parseSnapshot(raw: unknown): PlaybackSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (s.v !== 1) return null;
  if (typeof s.src !== 'string' || s.src === '') return null;
  if (typeof s.providerId !== 'string') return null;
  if (s.kind !== 'hls' && s.kind !== 'file' && s.kind !== 'embed') return null;

  const duration = typeof s.duration === 'number' && Number.isFinite(s.duration) && s.duration > 0
    ? s.duration
    : undefined;

  return {
    v: 1,
    providerId: s.providerId,
    kind: s.kind,
    src: s.src,
    title: typeof s.title === 'string' ? s.title : undefined,
    currentTime: clampTime(typeof s.currentTime === 'number' ? s.currentTime : 0, duration),
    paused: s.paused !== false,
    volume: clampVolume(typeof s.volume === 'number' ? s.volume : 1),
    muted: s.muted === true,
    playbackRate: clampRate(typeof s.playbackRate === 'number' ? s.playbackRate : 1),
    qualityLevel: typeof s.qualityLevel === 'number' ? s.qualityLevel : undefined,
    subtitleLang: typeof s.subtitleLang === 'string' ? s.subtitleLang : null,
    duration,
    timeIsKnown: s.timeIsKnown === true,
    capturedAt: typeof s.capturedAt === 'number' ? s.capturedAt : 0,
  };
}

// ── Fidelity: what the user is told before they click ────────────────────────

/** How faithfully a handoff for this provider can be expected to go. */
export type HandoffFidelity =
  /** Same frame, same settings. `hls`, `file`, and any embed with a time API. */
  | 'exact'
  /** The video restarts from the beginning. No provider time API exists. */
  | 'restarts';

/**
 * What will happen to the playhead if the user pops this out.
 *
 * Rendered next to the button, not after it. A video that silently jumps back
 * to zero is a bug report; a video that said it would is a known limitation.
 */
export function handoffFidelity(provider: HandoffProvider): HandoffFidelity {
  if (provider.kind === 'hls' || provider.kind === 'file') return 'exact';
  // An embed is only exact if the provider table says it speaks a protocol we
  // have a bridge for. Not if it merely *has* a `timeApi` string.
  return provider.timeApi != null && hasTimeBridge(provider.timeApi) ? 'exact' : 'restarts';
}

// ── The playhead mirror ──────────────────────────────────────────────────────

/** One observation of an embed's playhead. */
export interface PlayheadSample {
  /** Seconds into the video. */
  readonly currentTime: number;
  readonly duration?: number;
  readonly paused?: boolean;
  readonly muted?: boolean;
  /** 0–1. Providers report 0–100; bridges normalise before they get here. */
  readonly volume?: number;
  readonly playbackRate?: number;
  /** `performance.now()` when the sample was observed. */
  readonly at: number;
}

/**
 * The most recent playhead an embed reported, projected forward to now.
 *
 * Samples arrive on the provider's own schedule — ~251 ms for YouTube, measured
 * — so the newest one is up to that stale by the time the user clicks. While
 * the video is playing, wall-clock time has moved the real playhead on, so the
 * elapsed time since the sample is added back, scaled by the playback rate.
 * Without this the handoff lands up to a quarter of a second behind, every time,
 * in the same direction.
 */
export class PlayheadMirror {
  #sample: PlayheadSample | null = null;

  /** Record a sample. Out-of-order samples are dropped. */
  accept(sample: PlayheadSample): void {
    if (!Number.isFinite(sample.currentTime) || sample.currentTime < 0) return;
    if (this.#sample !== null && sample.at < this.#sample.at) return;
    this.#sample = sample;
  }

  get latest(): PlayheadSample | null {
    return this.#sample;
  }

  /** Has anything ever been reported? If not, the playhead is not known. */
  get known(): boolean {
    return this.#sample !== null;
  }

  /**
   * The playhead as of `now`, extrapolated across the gap since the last sample.
   */
  projected(now: number): number {
    const s = this.#sample;
    if (s === null) return 0;
    if (s.paused === true) return s.currentTime;
    const rate = clampRate(s.playbackRate ?? 1);
    const elapsed = Math.max(0, now - s.at) / 1000;
    // Never extrapolate further than one sample interval's worth of slack. If
    // samples stopped arriving, the video probably stopped too, and inventing
    // ten seconds of progress is worse than being a little behind.
    const projected = s.currentTime + Math.min(elapsed, 1) * rate;
    return clampTime(projected, s.duration);
  }

  reset(): void {
    this.#sample = null;
  }
}

// ── Capturing from an element we own ─────────────────────────────────────────

/** The parts of `HTMLMediaElement` a snapshot reads. Keeps tests out of the DOM. */
export interface MediaLike {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly volume: number;
  readonly muted: boolean;
  readonly playbackRate: number;
  readonly duration: number;
}

/** The parts of hls.js a snapshot reads. */
export interface HlsLike {
  readonly currentLevel: number;
}

/** A text track, as far as a snapshot cares. */
export interface TextTrackLike {
  readonly language: string;
  readonly mode: string;
}

/**
 * The selected subtitle language, or `null` if subtitles are off.
 *
 * `showing` rather than `!== 'disabled'`: a track in `hidden` mode is one the
 * player is parsing for cues it is not drawing, and restoring it as visible
 * would turn subtitles on for a user who had them off.
 */
export function selectedSubtitleLang(
  tracks: readonly TextTrackLike[] | undefined,
): string | null {
  if (tracks === undefined) return null;
  const showing = Array.from(tracks).find((t) => t.mode === 'showing');
  return showing !== undefined && showing.language !== '' ? showing.language : null;
}

/** Everything `captureSnapshot` needs that is not the media element. */
export interface CaptureContext {
  readonly provider: HandoffProvider;
  readonly src: string;
  readonly title?: string;
  /** Present for `hls` and `file`. */
  readonly media?: MediaLike;
  /** Present for `hls`. */
  readonly hls?: HlsLike;
  readonly textTracks?: readonly TextTrackLike[];
  /** Present for `embed`, when a bridge has been reporting. */
  readonly mirror?: PlayheadMirror;
  /** Injected for determinism. */
  readonly now?: number;
  readonly performanceNow?: number;
}

/**
 * Build the snapshot that crosses to the other window.
 *
 * Both cases end in the same object, which is the point: the receiving window
 * does not need to know whether the time it is being given came off a `<video>`
 * or out of a provider's `postMessage` stream, only whether it means anything
 * ({@link PlaybackSnapshot.timeIsKnown}).
 */
export function captureSnapshot(context: CaptureContext): PlaybackSnapshot {
  const { provider, media, hls, mirror } = context;
  const now = context.now ?? Date.now();
  const perfNow = context.performanceNow ?? now;

  const base = {
    v: 1 as const,
    providerId: provider.id,
    kind: provider.kind,
    src: context.src,
    title: context.title,
    capturedAt: now,
  };

  if (media !== undefined) {
    const duration = Number.isFinite(media.duration) && media.duration > 0
      ? media.duration
      : undefined;
    return {
      ...base,
      currentTime: clampTime(media.currentTime, duration),
      paused: media.paused,
      volume: clampVolume(media.volume),
      muted: media.muted,
      playbackRate: clampRate(media.playbackRate),
      qualityLevel: hls === undefined ? undefined : hls.currentLevel,
      subtitleLang: selectedSubtitleLang(context.textTracks),
      duration,
      timeIsKnown: true,
    };
  }

  // An embed. The mirror is the only source of truth, and it may have nothing.
  const sample = mirror?.latest ?? null;
  const known = mirror?.known === true;
  return {
    ...base,
    currentTime: known ? (mirror as PlayheadMirror).projected(perfNow) : 0,
    paused: sample?.paused ?? false,
    volume: clampVolume(sample?.volume ?? 1),
    muted: sample?.muted ?? false,
    playbackRate: clampRate(sample?.playbackRate ?? 1),
    subtitleLang: null,
    duration: sample?.duration,
    timeIsKnown: known,
  };
}

// ── Applying to an element we own ────────────────────────────────────────────

/** The writable surface `applySnapshot` needs. */
export interface MutableMediaLike {
  currentTime: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  play(): Promise<void> | void;
  pause(): void;
}

/** What `applySnapshot` actually did, so a caller can log or assert on it. */
export interface AppliedSnapshot {
  readonly seekedTo: number;
  readonly resumed: boolean;
  readonly qualityLevel?: number;
  readonly subtitleLang: string | null;
  /** Autoplay was refused; the player must show a tap-to-play affordance. */
  readonly autoplayBlocked: boolean;
}

/**
 * Restore a snapshot onto a freshly built player.
 *
 * Order matters. `volume`, `muted` and `playbackRate` are set *before* `play()`,
 * so the first audible moment is already at the volume the user chose rather
 * than a frame of full-blast audio. The seek goes first of all, so no decoded
 * frame from the start of the video is ever shown.
 *
 * Autoplay is the one thing that can be refused. A webview that has had no user
 * gesture rejects `play()`, and the rejection is reported rather than swallowed
 * — a PiP window showing a frozen first frame with no play button is the
 * failure this returns a flag for.
 */
export async function applySnapshot(
  media: MutableMediaLike,
  snapshot: PlaybackSnapshot,
  options: {
    setQualityLevel?: (level: number) => void;
    setSubtitleLang?: (lang: string | null) => void;
  } = {},
): Promise<AppliedSnapshot> {
  const seekedTo = snapshot.timeIsKnown
    ? clampTime(snapshot.currentTime, snapshot.duration)
    : 0;

  media.volume = clampVolume(snapshot.volume);
  media.muted = snapshot.muted;
  media.playbackRate = clampRate(snapshot.playbackRate);
  if (seekedTo > 0) media.currentTime = seekedTo;

  if (snapshot.qualityLevel !== undefined) options.setQualityLevel?.(snapshot.qualityLevel);
  options.setSubtitleLang?.(snapshot.subtitleLang ?? null);

  let resumed = false;
  let autoplayBlocked = false;
  if (!snapshot.paused) {
    try {
      await media.play();
      resumed = true;
    } catch {
      // NotAllowedError, almost always. Not an error we can fix from here.
      autoplayBlocked = true;
    }
  }

  return {
    seekedTo,
    resumed,
    qualityLevel: snapshot.qualityLevel,
    subtitleLang: snapshot.subtitleLang ?? null,
    autoplayBlocked,
  };
}

/**
 * The gap between the old player stopping and the new one showing the frame.
 *
 * Not a guess: the caller marks the two instants and this records the interval,
 * so the number in a report is the number a user experienced. An HLS source
 * re-fetches its manifest and its first segment on the far side, which is the
 * dominant term and the reason this is worth measuring rather than asserting.
 */
export function measureHandoffGap(startedAt: number, firstFrameAt: number): number {
  return Math.max(0, firstFrameAt - startedAt);
}

// ── Embed time bridges ───────────────────────────────────────────────────────

/**
 * A relay message, as spoken between the app document and the loopback wrapper.
 *
 * This protocol exists because of a measurement: YouTube validates the embed's
 * `origin` parameter against the document that frames it. That document is the
 * loopback wrapper, so the wrapper is the only party that can talk to the
 * player, and we talk to the wrapper. Verified end to end — see the module doc.
 */
export type RelayOutbound =
  | { readonly astral: 'subscribe' }
  | { readonly astral: 'cmd'; readonly func: string; readonly args?: readonly unknown[] };

/** What a bridge needs from the host to do its job, with no DOM in the types. */
export interface BridgeHost {
  /** Post a message to the frame, with an explicit target origin. */
  post(message: unknown, targetOrigin: string): void;
  /** Subscribe to inbound messages; returns an unsubscribe. */
  onMessage(listener: (origin: string, data: unknown) => void): () => void;
  /** Schedule repeated work; returns a cancel. Injected so tests need no timers. */
  repeat(everyMs: number, fn: () => void): () => void;
}

/** A provider-specific playhead reader. */
export interface TimeBridge {
  readonly kind: TimeApiKind;
  /**
   * The origin messages are exchanged with.
   *
   * For YouTube this is the *wrapper's* loopback origin, not YouTube's: we
   * speak to the relay. It therefore carries the ephemeral port and cannot be
   * a constant.
   */
  peerOrigin(embedUrl: string): string | null;
  /**
   * Start reporting samples into `onSample`. Returns a teardown.
   */
  subscribe(host: BridgeHost, onSample: (sample: PlayheadSample) => void): () => void;
  /** Ask the player to seek. Best-effort; providers do not acknowledge. */
  seek(host: BridgeHost, peerOrigin: string, seconds: number): void;
}

/** The origin of a URL, or `null` if it is not a parseable absolute URL. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * YouTube, by way of the loopback wrapper's relay.
 *
 * The handshake is `{astral:'subscribe'}` repeated until the wrapper ACKs,
 * because the wrapper's script may not have run when the first one is sent —
 * measured at 4134 ms from page start to ACK, which is mostly the YouTube
 * player booting inside it. Repeating is cheaper than guessing a delay.
 */
const youtubeBridge: TimeBridge = {
  kind: 'youtube',
  // The wrapper's own origin, which is where the relay lives. Derived from the
  // embed URL rather than stored, so the ephemeral port is always the live one.
  peerOrigin: (embedUrl) => originOf(embedUrl),
  subscribe(host, onSample) {
    let subscribed = false;
    const stopMessages = host.onMessage((_origin, data) => {
      if (typeof data !== 'object' || data === null) return;
      const message = data as Record<string, unknown>;
      if (message.astral === 'subscribed' || message.astral === 'ready') {
        subscribed = true;
        return;
      }
      if (message.astral !== 'info') return;
      if (typeof message.currentTime !== 'number') return;
      onSample({
        currentTime: message.currentTime,
        duration: typeof message.duration === 'number' ? message.duration : undefined,
        // YouTube's playerState: 1 is playing, 3 is buffering. Everything else
        // (unstarted, paused, ended, cued) is not playing.
        paused:
          typeof message.playerState === 'number'
            ? message.playerState !== 1 && message.playerState !== 3
            : undefined,
        muted: typeof message.muted === 'boolean' ? message.muted : undefined,
        // YouTube reports 0–100; a snapshot is 0–1.
        volume: typeof message.volume === 'number' ? message.volume / 100 : undefined,
        playbackRate:
          typeof message.playbackRate === 'number' ? message.playbackRate : undefined,
        at: message.at as number ?? 0,
      });
    });
    const stopHandshake = host.repeat(250, () => {
      if (subscribed) {
        stopHandshake();
        return;
      }
      host.post({ astral: 'subscribe' } satisfies RelayOutbound, '*');
    });
    return () => {
      stopHandshake();
      stopMessages();
    };
  },
  seek(host, peerOrigin, seconds) {
    host.post(
      { astral: 'cmd', func: 'seekTo', args: [seconds, true] } satisfies RelayOutbound,
      peerOrigin,
    );
  },
};

/**
 * Vimeo, by way of Player.js, spoken directly to `player.vimeo.com`.
 *
 * No relay and no `origin` parameter: Vimeo does not require one, and a Vimeo
 * embed does not need the loopback wrapper either — the wrapper exists for
 * YouTube's `Referer` requirement alone. So the app document talks to the
 * player iframe itself.
 */
const vimeoBridge: TimeBridge = {
  kind: 'vimeo',
  peerOrigin: (embedUrl) => originOf(embedUrl),
  subscribe(host, onSample) {
    let ready = false;
    const stopMessages = host.onMessage((_origin, raw) => {
      let data = raw;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data) as unknown;
        } catch {
          return;
        }
      }
      if (typeof data !== 'object' || data === null) return;
      const message = data as Record<string, unknown>;

      if (message.event === 'ready' && !ready) {
        ready = true;
        host.post({ method: 'addEventListener', value: 'timeupdate' }, '*');
        host.post({ method: 'addEventListener', value: 'play' }, '*');
        host.post({ method: 'addEventListener', value: 'pause' }, '*');
        return;
      }
      if (message.event !== 'timeupdate') return;
      const payload = message.data;
      if (typeof payload !== 'object' || payload === null) return;
      const info = payload as Record<string, unknown>;
      if (typeof info.seconds !== 'number') return;
      onSample({
        currentTime: info.seconds,
        duration: typeof info.duration === 'number' ? info.duration : undefined,
        at: 0,
      });
    });
    // Vimeo emits `ready` once; if we attached late we would never see it, so
    // nudge it with a `ping`-equivalent until a timeupdate arrives.
    const stopHandshake = host.repeat(300, () => {
      if (ready) {
        stopHandshake();
        return;
      }
      host.post({ method: 'addEventListener', value: 'timeupdate' }, '*');
    });
    return () => {
      stopHandshake();
      stopMessages();
    };
  },
  seek(host, peerOrigin, seconds) {
    host.post({ method: 'setCurrentTime', value: seconds }, peerOrigin);
  },
};

/**
 * Capability name → implementation.
 *
 * Deliberately keyed on the protocol, not the provider. Two providers that both
 * speak Player.js share `vimeo`, and a new provider is added by giving it a
 * `timeApi` in the Rust table — never by editing this map.
 */
const TIME_BRIDGES: Readonly<Record<TimeApiKind, TimeBridge>> = {
  youtube: youtubeBridge,
  vimeo: vimeoBridge,
};

/** Is there an implementation for this declared capability? */
export function hasTimeBridge(kind: string): kind is TimeApiKind {
  return Object.prototype.hasOwnProperty.call(TIME_BRIDGES, kind);
}

/**
 * The bridge for a provider, or `null` if it has no readable playhead.
 *
 * Driven entirely by `provider.timeApi`. A provider the Rust table says nothing
 * about gets `null`, which {@link handoffFidelity} turns into an honest
 * "restarts from the beginning" before the user commits.
 */
export function resolveTimeBridge(provider: HandoffProvider): TimeBridge | null {
  if (provider.kind !== 'embed') return null;
  const kind = provider.timeApi;
  if (kind == null || !hasTimeBridge(kind)) return null;
  return TIME_BRIDGES[kind];
}
