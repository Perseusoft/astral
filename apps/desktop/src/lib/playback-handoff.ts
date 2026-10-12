/**
 * Carrying a playing video from one Tauri window to another.
 *
 * ## What this file is, now that the player owns the snapshot
 *
 * `components/video/state.ts` owns *what playback state is* —
 * `MiniTvPlaybackSnapshot`, `initialStateFromSnapshot`, `resumePosition` — and
 * `MiniTvPlayerApi.snapshot()` is the synchronous, coherent read of it. None of
 * that is duplicated here. An earlier draft of this module did duplicate it,
 * and got the one thing wrong that the player's own doc comment warns about: it
 * carried `hls.currentLevel` across, which is the index ABR *resolved*, not the
 * one the user *chose*. A user on Auto would have been pinned to whatever
 * rendition the old window's bandwidth happened to support, silently and
 * permanently. The snapshot's `preferredLevel` is the user's choice and is the
 * only one that travels.
 *
 * What is left here is the part the player genuinely cannot do: **read the
 * playhead of a cross-origin `embed`**.
 *
 * ## The embed problem
 *
 * For `hls` and `file` the player owns the `<video>` and `api.snapshot()` reads
 * it directly. For `embed` there is no element — `api.element()` returns `null`
 * — and `snapshotPlayback(null)` honestly reports position 0, paused. A
 * cross-origin iframe's playhead cannot be read: `contentWindow.document`
 * throws and `currentTime` does not exist. The only way in is the provider's
 * own `postMessage` API, and that is what {@link PlayheadMirror} and the time
 * bridges below are for.
 *
 * ## Measured, not assumed
 *
 * All of the following was measured against the live endpoints on 2026-10-12 in
 * WebKit (Safari — the same engine as the shipped WKWebView), from a page on a
 * real ephemeral loopback port.
 *
 * **YouTube's IFrame API works from `http://127.0.0.1:<ephemeral port>`.** From
 * a page on `:54018` with `enablejsapi=1&origin=http://127.0.0.1:54018`, the
 * handshake completed and `currentTime` was readable *and advancing* — 57
 * samples, 0.023 s to 48.385 s, at a ~251 ms cadence — alongside `duration`
 * (634.601), `volume` (100) and `playbackRate` (1). `seekTo(42, true)` landed.
 * A random port is not a problem.
 *
 * **The `origin` parameter is validated strictly, and that is the trap.** The
 * negative control — page on `:54607`, embed given `origin=http://127.0.0.1:1`
 * — received **zero** inbound messages and never handshook at all. A stale or
 * hardcoded origin buys silence, not a degraded mode. So the origin is always
 * derived from the live embed URL, never stored.
 *
 * **We cannot address the YouTube iframe ourselves.** YouTube validates
 * `origin` against the *embedding* document, which is the loopback wrapper
 * (`src-tauri/src/embed.rs`), not us. So the wrapper has to relay. Measured end
 * to end over both hops: subscribe ACK at 4134 ms, player ready at 4385 ms,
 * `currentTime` advancing 0 → 103.696 s over 48 samples, and a seek that
 * **landed 14 ms** after the command crossed both hops. {@link RelayOutbound}
 * is that protocol.
 *
 * **Vimeo's Player.js** needs no wrapper and no `origin` parameter: ready at
 * 3883 ms, `timeupdate` advancing, `duration` 61.853, `setCurrentTime(30)`
 * landed after 1638 ms — two orders of magnitude slower than YouTube's 14 ms.
 * Note the scales differ: YouTube reports volume 0–100, Vimeo 0–1. The bridges
 * normalise to the 0–1 a snapshot uses.
 *
 * A provider with no time API restarts from the beginning. That is an
 * acceptable outcome and an unacceptable surprise, which is why
 * {@link handoffFidelity} exists and is meant to be rendered *before* the user
 * presses the button.
 */

import {
  snapshotPlayback,
  type EmbedProvider,
  type MiniTvPlaybackSnapshot,
  type MiniTvSource,
} from '../components/video';

// ── What crosses the IPC boundary ────────────────────────────────────────────

/**
 * Everything the receiving window needs, as one JSON value.
 *
 * Rust carries this opaquely (`pip.rs` never inspects it), so {@link
 * parseHandoff} is the only place its shape is checked.
 *
 * The `source` is a `MiniTvSource` rather than a resolved URL, because the
 * player resolves embed URLs itself — an `EmbedSource` is a provider slug and a
 * video id, and the loopback wrapper's ephemeral port is looked up fresh in
 * whichever window is doing the playing. Sending a URL would send a port that
 * is only valid in the sending window's run.
 */
export interface PipHandoff {
  /** Schema tag, so a blob left by an older build is discarded rather than read. */
  readonly v: 1;
  readonly source: MiniTvSource;
  readonly snapshot: MiniTvPlaybackSnapshot;
  /**
   * Whether `snapshot.currentTime` means anything.
   *
   * Always true for `hls` and `file`. For an `embed` it is true only when a
   * time bridge actually reported a position — and it is the same fact
   * {@link handoffFidelity} promised the user before they clicked.
   */
  readonly timeIsKnown: boolean;
}

/**
 * How long a handoff is worth resuming from.
 *
 * A blob that has sat around for a minute belongs to a session the user has
 * stopped thinking about, and resuming into it is more surprising than starting
 * over.
 */
export const HANDOFF_TTL_MS = 60_000;

export function isHandoffFresh(handoff: PipHandoff, now: number = Date.now()): boolean {
  const age = now - handoff.snapshot.takenAt;
  return Number.isFinite(age) && age >= 0 && age <= HANDOFF_TTL_MS;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** A `MiniTvSource` that survived the trip, or `null`. */
function parseSource(raw: unknown): MiniTvSource | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const title = typeof s.title === 'string' ? s.title : undefined;

  if (s.kind === 'embed') {
    if (typeof s.provider !== 'string' || s.provider === '') return null;
    if (typeof s.videoId !== 'string' || s.videoId === '') return null;
    return { kind: 'embed', provider: s.provider, videoId: s.videoId, title };
  }
  if (s.kind === 'hls') {
    if (typeof s.url !== 'string' || s.url === '') return null;
    // `live` is only set when it is true. Normalising an absent flag to `false`
    // would make the parsed source differ from the one that was sent, for no
    // gain — `live?: boolean` already means "not live" when absent.
    return { kind: 'hls', url: s.url, title, ...(s.live === true ? { live: true } : {}) };
  }
  if (s.kind === 'file') {
    if (typeof s.url !== 'string' || s.url === '') return null;
    return {
      kind: 'file',
      url: s.url,
      title,
      mimeType: typeof s.mimeType === 'string' ? s.mimeType : undefined,
    };
  }
  return null;
}

/** A `MiniTvPlaybackSnapshot` that survived the trip, defended field by field. */
function parseSnapshot(raw: unknown): MiniTvPlaybackSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (!isFiniteNumber(s.takenAt)) return null;

  // `snapshotPlayback` already defends every field it reads — NaN positions,
  // Infinity durations, absent media — so the parsed values go back through it
  // rather than being re-clamped by a second, divergent copy of those rules.
  return {
    ...snapshotPlayback(
      {
        currentTime: isFiniteNumber(s.currentTime) ? s.currentTime : 0,
        paused: s.paused !== false,
        volume: isFiniteNumber(s.volume) ? s.volume : 1,
        muted: s.muted === true,
        playbackRate: isFiniteNumber(s.playbackRate) ? s.playbackRate : 1,
        // Deliberately NOT filtered to finite numbers: `Infinity` is the
        // platform's own way of saying live, and `snapshotPlayback` is the
        // thing that knows that. Screening it out here — as an earlier draft
        // did — threw the signal away before the one function that reads it,
        // and a live stream arrived at the other window looking seekable.
        duration: typeof s.duration === 'number' ? s.duration : undefined,
      },
      {
        preferredLevel: isFiniteNumber(s.preferredLevel) ? s.preferredLevel : null,
        preferredSubtitle: isFiniteNumber(s.preferredSubtitle) ? s.preferredSubtitle : null,
        live: s.live === true,
        now: () => s.takenAt as number,
      },
    ),
  };
}

/**
 * Validate a handoff that crossed the IPC boundary.
 *
 * Returns `null` for anything unreadable, and the caller starts the video from
 * the top — a worse outcome than resuming, and a far better one than a player
 * wedged on `NaN`.
 */
export function parseHandoff(raw: unknown): PipHandoff | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const h = raw as Record<string, unknown>;
  if (h.v !== 1) return null;

  const source = parseSource(h.source);
  if (source === null) return null;
  const snapshot = parseSnapshot(h.snapshot);
  if (snapshot === null) return null;

  return { v: 1, source, snapshot, timeIsKnown: h.timeIsKnown === true };
}

// ── Fidelity: what the user is told before they click ────────────────────────

/** How faithfully a handoff can be expected to go. */
export type HandoffFidelity =
  /** Same frame, same settings. */
  | 'exact'
  /** The video restarts from the beginning: no provider time API exists. */
  | 'restarts';

/**
 * What will happen to the playhead if the user pops this out.
 *
 * Rendered next to the button, not after it. A video that silently jumps back
 * to zero is a bug report; a video that said it would is a known limitation.
 */
export function handoffFidelity(
  source: MiniTvSource,
  provider?: EmbedProvider | null,
): HandoffFidelity {
  if (source.kind !== 'embed') return 'exact';
  return resolveTimeBridge(source, provider) === null ? 'restarts' : 'exact';
}

// ── The playhead mirror ──────────────────────────────────────────────────────

/** One observation of an embed's playhead. */
export interface PlayheadSample {
  /** Seconds into the video. */
  readonly currentTime: number;
  readonly duration?: number;
  readonly paused?: boolean;
  readonly muted?: boolean;
  /** 0–1. Providers differ; bridges normalise before this. */
  readonly volume?: number;
  readonly playbackRate?: number;
  /** `performance.now()` when the sample was observed. */
  readonly at: number;
}

/**
 * The most recent playhead an embed reported, projected forward to now.
 *
 * Samples arrive on the provider's schedule — ~251 ms for YouTube, measured —
 * so the newest one is up to that stale when the user clicks. While the video
 * is playing, wall-clock time has moved the real playhead on, so the elapsed
 * time since the sample is added back, scaled by the rate. Without this the
 * handoff lands up to a quarter of a second behind, every time, in the same
 * direction.
 *
 * Note that `MiniTvPlaybackSnapshot` deliberately does *not* compensate for the
 * handoff gap itself — its doc says that is the handoff's business, because
 * only the handoff knows whether the stream kept playing. This is that
 * compensation, in the one place that does know.
 */
export class PlayheadMirror {
  #sample: PlayheadSample | null = null;

  /** Record a sample. Out-of-order and nonsense samples are dropped. */
  accept(sample: PlayheadSample): void {
    if (!isFiniteNumber(sample.currentTime) || sample.currentTime < 0) return;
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

  /** The playhead as of `now`, extrapolated across the gap since the last sample. */
  projected(now: number): number {
    const s = this.#sample;
    if (s === null) return 0;
    if (s.paused === true) return s.currentTime;
    const rate = isFiniteNumber(s.playbackRate) && s.playbackRate > 0 ? s.playbackRate : 1;
    const elapsed = Math.max(0, now - s.at) / 1000;
    // Never extrapolate more than one second. If samples stopped arriving the
    // video probably stopped too, and inventing ten seconds of progress is
    // worse than being slightly behind.
    return s.currentTime + Math.min(elapsed, 1) * rate;
  }

  reset(): void {
    this.#sample = null;
  }
}

/**
 * Build a snapshot for an `embed`, from whatever its bridge managed to observe.
 *
 * Goes through `snapshotPlayback` rather than constructing the object directly,
 * so an embed snapshot is defended by exactly the same rules as one read off a
 * real element — including `duration: Infinity` meaning live.
 */
export function snapshotFromMirror(
  mirror: PlayheadMirror | null | undefined,
  options: { performanceNow?: number; now?: number } = {},
): { snapshot: MiniTvPlaybackSnapshot; timeIsKnown: boolean } {
  const wall = options.now ?? Date.now();
  const perfNow = options.performanceNow ?? wall;
  const sample = mirror?.latest ?? null;
  const known = mirror?.known === true;

  const snapshot = snapshotPlayback(
    known && sample !== null
      ? {
          currentTime: mirror.projected(perfNow),
          paused: sample.paused ?? false,
          volume: sample.volume ?? 1,
          muted: sample.muted ?? false,
          playbackRate: sample.playbackRate ?? 1,
          duration: sample.duration,
        }
      : // Nothing was ever reported. `snapshotPlayback(null)` is the honest
        // answer: position 0, paused — and `timeIsKnown: false` says why.
        null,
    { now: () => wall },
  );

  return { snapshot, timeIsKnown: known };
}

/**
 * The gap between the old player stopping and the new one showing a frame.
 *
 * Not a guess: the caller marks the two instants and this records the interval,
 * so a number in a report is a number a user experienced.
 */
export function measureHandoffGap(startedAt: number, firstFrameAt: number): number {
  return Math.max(0, firstFrameAt - startedAt);
}

// ── Embed time bridges ───────────────────────────────────────────────────────

/**
 * The name of a playhead protocol.
 *
 * These are **protocol** names, not provider names. Two providers that speak
 * the same protocol share one bridge, and adding a provider never means editing
 * this file.
 */
export type TimeApiKind =
  /** The protocol names the registry's `time_api` field uses. */
  | 'youtube-iframe-api'
  | 'vimeo-player-js'
  /** Provider slugs, for the fallback path when the table declares nothing. */
  | 'youtube'
  | 'vimeo';

/**
 * A message between the app document and the loopback wrapper's relay.
 *
 * This protocol exists because of a measurement, not a preference: YouTube
 * validates the embed's `origin` against the document that frames it, and that
 * document is the wrapper. Verified end to end — see the module doc.
 */
export type RelayOutbound =
  | { readonly astral: 'subscribe' }
  | { readonly astral: 'cmd'; readonly func: string; readonly args?: readonly unknown[] };

/** What a bridge needs from its host, with no DOM in the types. */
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
   * For YouTube this is the *wrapper's* loopback origin, not YouTube's — we
   * speak to the relay. It therefore carries an ephemeral port and can never be
   * a constant.
   */
  peerOrigin(embedUrl: string): string | null;
  /** Start reporting samples. Returns a teardown. */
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
 * The subscribe is repeated until the wrapper acknowledges, because the
 * wrapper's script may not have run when the first one is sent — measured at
 * 4134 ms from page start to ACK, most of which is the YouTube player booting
 * inside it. Repeating is cheaper and more honest than guessing a delay.
 */
const youtubeBridge: TimeBridge = {
  kind: 'youtube',
  peerOrigin: (url) => originOf(url),
  subscribe(host, onSample) {
    let subscribed = false;
    const stopMessages = host.onMessage((_origin, data) => {
      if (typeof data !== 'object' || data === null) return;
      const message = data as Record<string, unknown>;
      if (message.astral === 'subscribed' || message.astral === 'ready') {
        subscribed = true;
        return;
      }
      if (message.astral !== 'info' || !isFiniteNumber(message.currentTime)) return;
      onSample({
        currentTime: message.currentTime,
        duration: isFiniteNumber(message.duration) ? message.duration : undefined,
        // YouTube's playerState: 1 playing, 3 buffering. Everything else
        // (unstarted, paused, ended, cued) is not playing.
        paused: isFiniteNumber(message.playerState)
          ? message.playerState !== 1 && message.playerState !== 3
          : undefined,
        muted: typeof message.muted === 'boolean' ? message.muted : undefined,
        // YouTube reports 0–100; a snapshot is 0–1.
        volume: isFiniteNumber(message.volume) ? message.volume / 100 : undefined,
        playbackRate: isFiniteNumber(message.playbackRate) ? message.playbackRate : undefined,
        at: isFiniteNumber(message.at) ? message.at : 0,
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
 * Vimeo, by way of Player.js — spoken **through the loopback wrapper**.
 *
 * ## Read this before tidying anything in here
 *
 * Two things below look wrong and are right, and both invert if anyone ever
 * reverts to framing Vimeo directly. They are written here rather than in
 * `docs/` because this is the file someone will be editing when they break
 * them.
 *
 * This comment used to say "no relay and no `origin` parameter: Vimeo requires
 * neither, and a Vimeo embed does not need the loopback wrapper either". The
 * first half is still true *of Vimeo* and the conclusion is now false *of us*:
 * the player frames every provider through the wrapper
 * (`MiniTvPlayer.tsx` → `embedUrl(base, provider.slug, …)`), so Player.js is
 * two hops away and `needs_relay` in `embed.rs` is now "has a `time_api`",
 * which covers Vimeo as well as YouTube.
 *
 * That is also the bug this comment's previous version caused. The bridge
 * posted at `originOf(embedUrl)` — correct, but that is the **wrapper's**
 * origin — and the wrapper, being YouTube-only at the time, dropped everything
 * it said. `handoffFidelity()` went on returning `exact` while the bridge
 * sampled **zero**: a degradation that reports success, which is the worst
 * shape a failure can take.
 *
 * ### 1. `peerOrigin` is the wrapper's origin, not a Vimeo origin
 *
 * `originOf(url)` is handed the embed URL, which is now
 * `http://127.0.0.1:<port>/…`. It must stay that way. A "fix" that hardcodes
 * `https://player.vimeo.com` here posts across the wrong boundary and gets
 * silence, which looks identical to a video with no time API.
 *
 * ### 2. The repeat-until-ready loop could never have worked on its own
 *
 * It is the honest thing to write when you cannot see inside the player, and
 * **[medido]** against `player.vimeo.com` directly, with no wrapper, it is
 * futile: a listener requested *before* the player is ready registers nothing,
 * and the identical request afterwards is discarded as a duplicate. The player
 * ACKs either way, so nothing is observable from out here.
 *
 *   - `{method:'addEventListener',value:'timeupdate'}` every 300 ms from page
 *     load → **0 events in 14 s**, while the video was demonstrably playing
 *     (`currentTime` 10.81, `readyState` 4).
 *   - the same message sent **once, after `{event:'ready'}`** → **41 events**.
 *     A `new Vimeo.Player(...)` control got 43.
 *
 * The loop is harmless *only* because the relay now absorbs it: it holds what
 * the app asked for, registers it when the player says ready (`{event:'ready'}`
 * or a `{method:'ping'}` echo), and never registers an event twice. Framed
 * directly, this bridge would have to send `addEventListener` **exactly once,
 * after `{event:'ready'}`** — and as an **object**, because **[medido]** the
 * modern player ignores a JSON string (stringified: 0 samples; as an object:
 * 63). YouTube's API requires the string; Vimeo's SDK only stringifies for
 * IE 8–9. The two providers disagree, which is why neither side of this file
 * should be made uniform with the other.
 *
 * See `docs/Astral_MiniTV.md` §4.2 and §4.6 for the measurements end to end.
 */
const vimeoBridge: TimeBridge = {
  kind: 'vimeo',
  // The wrapper's origin — see the note above. Not `player.vimeo.com`.
  peerOrigin: (url) => originOf(url),
  subscribe(host, onSample) {
    let ready = false;
    const listen = () => {
      host.post({ method: 'addEventListener', value: 'timeupdate' }, '*');
    };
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
        listen();
        return;
      }
      if (message.event !== 'timeupdate') return;
      const payload = message.data;
      if (typeof payload !== 'object' || payload === null) return;
      const info = payload as Record<string, unknown>;
      if (!isFiniteNumber(info.seconds)) return;
      onSample({
        currentTime: info.seconds,
        duration: isFiniteNumber(info.duration) ? info.duration : undefined,
        at: 0,
      });
    });
    // Vimeo emits `ready` once, so attaching late would miss it forever and the
    // subscription is re-sent until it takes.
    //
    // **This loop does not do what it looks like it does.** Measured against
    // the player directly, a pre-ready `addEventListener` registers nothing and
    // the identical post-ready one is dropped as a duplicate, so repetition
    // alone never produced a single event. What makes it work is the relay
    // holding the request and registering it once, when the player says ready.
    // Do not take the repetition as evidence that this bridge is robust on its
    // own, and do not remove the relay on the strength of it. Header, point 2.
    const stopHandshake = host.repeat(300, () => {
      if (ready) {
        stopHandshake();
        return;
      }
      listen();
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
 * Protocol name → implementation. The only list in this file.
 *
 * It is a map from a protocol to the code that speaks it, which has to exist
 * somewhere. It is deliberately *not* a list of providers: see
 * {@link resolveTimeBridge} for how a provider reaches it.
 */
/**
 * Every name a bridge answers to, mapped to its implementation.
 *
 * Two naming schemes, deliberately, and the first of them is the one that
 * matters. The registry declares a **protocol**, not a provider:
 * `"youtube-iframe-api"` and `"vimeo-player-js"` are what
 * `video_embed_providers` actually ships in `time_api`. The bare slugs are the
 * older fallback, for the window of time before the table carried the field at
 * all, and they are kept because `resolveTimeBridge` still reaches for the slug
 * when the table says nothing.
 *
 * This map is why the registry landing did not silently break the handoff.
 * `TIME_BRIDGES` was keyed on the slug alone, so `hasTimeBridge('youtube-iframe-api')`
 * was false, the declared branch of `resolveTimeBridge` returned `null` before
 * it could fall through to the slug, and **every YouTube pop-out would have
 * been labelled "restarts from the beginning"** — for a provider that has the
 * best time bridge of the two, measured at 14 ms. An honest-looking degradation
 * is the hardest kind of bug to notice, because nothing is broken on screen.
 */
const TIME_BRIDGES: Readonly<Record<TimeApiKind, TimeBridge>> = {
  youtube: youtubeBridge,
  vimeo: vimeoBridge,
  'youtube-iframe-api': youtubeBridge,
  'vimeo-player-js': vimeoBridge,
};

/** Is there an implementation for this protocol name? */
export function hasTimeBridge(kind: string): kind is TimeApiKind {
  return Object.prototype.hasOwnProperty.call(TIME_BRIDGES, kind);
}

/**
 * The bridge for an embed source, or `null` if its playhead cannot be read.
 *
 * Resolution order, and why:
 *
 * 1. **What Rust's provider table declares** in `time_api`. The right answer,
 *    and the one this is built to prefer — which provider speaks which protocol
 *    is Rust's fact, not a TypeScript opinion. The names are protocol names
 *    (`youtube-iframe-api`), not slugs; see {@link TIME_BRIDGES}.
 * 2. **The provider's own slug**, when the table is silent and the slug happens
 *    to name a protocol we implement. This predates the table carrying
 *    `time_api` and is kept for a build whose Rust side is older than its
 *    TypeScript; it is not a second provider list,
 *    because the only list is {@link TIME_BRIDGES} and that is a registry of
 *    implementations. A provider whose slug names no implemented protocol gets
 *    `null`, which {@link handoffFidelity} turns into an honest "restarts from
 *    the beginning" *before* the user commits.
 */
export function resolveTimeBridge(
  source: MiniTvSource,
  provider?: EmbedProvider | null,
): TimeBridge | null {
  if (source.kind !== 'embed') return null;
  const declared = provider?.timeApi;
  if (typeof declared === 'string') {
    return hasTimeBridge(declared) ? TIME_BRIDGES[declared] : null;
  }
  const slug = provider?.slug ?? source.provider;
  return hasTimeBridge(slug) ? TIME_BRIDGES[slug] : null;
}
