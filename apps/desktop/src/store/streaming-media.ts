/**
 * What is playing — on a streaming surface, and in Astral's own players — and
 * who the media keys belong to.
 *
 * Rust owns the decision (`commands/streaming_media.rs`, the `Hub`). This
 * module is the main window's half of it:
 *
 *  • **Streaming now-playing.** Kept from `streaming:nowplaying`, and asked for
 *    once at boot with `streaming_media_current` because an HMR reload (or a
 *    late mount of this module) misses every event sent before it listened.
 *  • **Local players.** The music panel and the Mini TV register a handle and
 *    report their state. The state goes to Rust through `media_local_state`
 *    so the OS media keys and the Now Playing widget follow whichever source
 *    played last. `media:source-started` pauses them (a streaming surface
 *    started with sound), and `media:key` with `target: 'local'` drives them.
 *    Any other target is Rust's to act on — it already did — and is ignored.
 *  • **Order.** A stamp per source each time it starts playing audibly, which
 *    is what `lib/now-playing-source.ts` reads to pick the top bar's pill.
 *
 * Plain signals rather than a store: every value is replaced whole, which also
 * keeps clear of the Solid store trap where deleting a key inside a setter
 * deletes nothing.
 */

import { createSignal } from 'solid-js';

import {
  MEDIA_KEY_EVENT,
  MEDIA_SOURCE_STARTED_EVENT,
  STREAMING_NOW_PLAYING_EVENT,
  mediaLocalState,
  streamingMediaControl,
  streamingMediaCurrent,
  type LocalMediaState,
  type MediaKeyEvent,
  type StreamingNowPlaying,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/* ── Ordering ─────────────────────────────────────────────────────────────── */

let seq = 0;
/** Strictly increasing. Only the order matters, and two starts in one ms must not tie. */
const stamp = (): number => ++seq;

/**
 * A stamp on the same counter, for a source this module does not own — a
 * local app plugin (`store/plugins.ts`). One counter is what makes "started
 * later" comparable across all three candidates of `pickNowPlayingSource`.
 */
export function nextMediaStamp(): number {
  return stamp();
}

/* ── Streaming ────────────────────────────────────────────────────────────── */

const [streaming, setStreaming] = createSignal<StreamingNowPlaying | null>(null);
const [streamingStart, setStreamingStart] = createSignal(0);

/** The active streaming now-playing, or `null`. */
export { streaming as streamingNowPlaying };
/** When the streaming source last started playing audibly (an ordering stamp, `0` = never seen). */
export { streamingStart as streamingStartedAt };

const audible = (np: StreamingNowPlaying | null): boolean => !!np && np.playing && !np.muted;

/** Apply a `streaming:nowplaying` payload (or `streaming_media_current`'s answer). */
export function applyStreamingNowPlaying(next: StreamingNowPlaying | null): void {
  const prev = streaming();
  const starts = audible(next) && (!audible(prev) || prev?.serviceId !== next?.serviceId || prev?.surface !== next?.surface);
  if (starts) setStreamingStart(stamp());
  setStreaming(next);
}

/** `media:source-started`: a streaming surface started with sound. Pause ours. */
export function applySourceStarted(): void {
  setStreamingStart(stamp());
  for (const entry of players.values()) {
    if (entry.state?.playing) {
      try {
        entry.handle.pause();
      } catch (error) {
        console.warn('[media] could not pause a local player:', error);
      }
    }
  }
}

/**
 * Pause whatever plays **inside** Astral: every local player (music panel,
 * Mini TV) and an audible streaming surface. The opt-in "pause Astral's video
 * when <plugin> starts playing" (docs/Astral_Plugins.md §7.1) calls this; off
 * by default, so a plugin starting never touches Astral's playback otherwise.
 * Pausing is idempotent, so Rust doing the same on its side costs nothing.
 */
export function pauseAstralPlayback(): void {
  for (const entry of players.values()) {
    if (entry.state?.playing) {
      try {
        entry.handle.pause();
      } catch (error) {
        console.warn('[media] could not pause a local player:', error);
      }
    }
  }
  const sn = streaming();
  if (sn && sn.playing && isTauri()) {
    streamingMediaControl(sn.serviceId, 'pause').catch((error) =>
      console.warn(`[media] could not pause ${sn.serviceId}:`, error),
    );
  }
}

/* ── Local players ────────────────────────────────────────────────────────── */

/** What a local player lets the media keys and the source referee do to it. */
export interface LocalPlayerHandle {
  pause(): void;
  toggle(): void;
  play?(): void;
  next?(): void;
  prev?(): void;
  seek?(seconds: number): void;
}

interface Entry {
  handle: LocalPlayerHandle;
  state: LocalMediaState | null;
  startedAt: number;
  touchedAt: number;
}

const players = new Map<string, Entry>();
/** `id → startedAt`, replaced whole on every change so it is reactive. */
const [localStarts, setLocalStarts] = createSignal<Record<string, number>>({});

function publishStarts(): void {
  const out: Record<string, number> = {};
  for (const [id, entry] of players) if (entry.startedAt) out[id] = entry.startedAt;
  setLocalStarts(out);
}

/**
 * When a local player whose id starts with `prefix` last started playing.
 * `0` when none has. The music panel's ids are `music:<panel>`, the Mini TV's
 * is `minitv`.
 */
export function localStartedAt(prefix: string): number {
  let best = 0;
  for (const [id, at] of Object.entries(localStarts())) if (id.startsWith(prefix) && at > best) best = at;
  return best;
}

/** The local player the media keys drive and Rust is told about: playing first, then latest. */
function currentLocal(): [string, Entry] | null {
  let best: [string, Entry] | null = null;
  for (const pair of players) {
    const [, e] = pair;
    if (!e.state || e.state.present === false) continue;
    if (!best) {
      best = pair;
      continue;
    }
    const b = best[1];
    const rank = (x: Entry) => [x.state?.playing ? 1 : 0, x.startedAt, x.touchedAt] as const;
    const [p1, s1, t1] = rank(e);
    const [p2, s2, t2] = rank(b);
    if (p1 !== p2 ? p1 > p2 : s1 !== s2 ? s1 > s2 : t1 > t2) best = pair;
  }
  return best;
}

/** What was last sent to Rust, to drop the 1 Hz position-only churn. */
let lastSent: { state: LocalMediaState; at: number } | null = null;
/** A position this far from where the last one should be by now is a seek, and is sent. */
const SEEK_JUMP_SECONDS = 3;

function sameButPosition(a: LocalMediaState, b: LocalMediaState): boolean {
  return (
    a.playing === b.playing &&
    a.title === b.title &&
    a.artist === b.artist &&
    a.artwork === b.artwork &&
    a.duration === b.duration &&
    (a.present ?? true) === (b.present ?? true)
  );
}

function send(state: LocalMediaState): void {
  const now = Date.now();
  if (lastSent && sameButPosition(lastSent.state, state)) {
    const p0 = lastSent.state.position;
    const p1 = state.position;
    const expected = p0 === undefined ? undefined : lastSent.state.playing ? p0 + (now - lastSent.at) / 1000 : p0;
    const seeked =
      expected === undefined || p1 === undefined ? expected !== p1 : Math.abs(expected - p1) > SEEK_JUMP_SECONDS;
    if (!seeked) return;
  }
  lastSent = { state, at: now };
  if (!isTauri()) return;
  mediaLocalState(state).catch((error) => console.warn('[media] media_local_state failed:', error));
}

function sync(): void {
  const current = currentLocal();
  if (current) {
    send({ ...current[1].state!, present: true });
  } else if (lastSent && lastSent.state.present !== false) {
    send({ playing: false, present: false });
  }
}

/**
 * Register a local player. Returns the unregister function, which tells Rust
 * the player is gone (`present: false`) when it was the last one.
 */
export function registerLocalPlayer(id: string, handle: LocalPlayerHandle): () => void {
  const existing = players.get(id);
  players.set(id, existing ? { ...existing, handle } : { handle, state: null, startedAt: 0, touchedAt: 0 });
  return () => {
    if (players.get(id)?.handle !== handle) return;
    players.delete(id);
    publishStarts();
    sync();
  };
}

/**
 * A local player's state changed. Cheap to call often: a change that is only
 * the playhead advancing is not sent.
 */
export function reportLocalPlayer(id: string, state: LocalMediaState): void {
  const entry = players.get(id);
  if (!entry) return;
  const wasPlaying = !!entry.state?.playing;
  const playing = state.playing && state.present !== false;
  const next: Entry = {
    ...entry,
    state: { ...state, playing },
    touchedAt: stamp(),
    startedAt: playing && !wasPlaying ? stamp() : entry.startedAt,
  };
  players.set(id, next);
  if (next.startedAt !== entry.startedAt) publishStarts();
  sync();
}

/** `media:key`. Only `target: 'local'` is ours; Rust already acted on the rest. */
export function applyMediaKey(key: MediaKeyEvent): void {
  if (key.target !== 'local') return;
  const current = currentLocal();
  if (!current) return;
  const h = current[1].handle;
  const playing = !!current[1].state?.playing;
  switch (key.action) {
    case 'toggle':
      h.toggle();
      break;
    case 'play':
      if (h.play) h.play();
      else if (!playing) h.toggle();
      break;
    case 'pause':
      if (playing) h.pause();
      break;
    case 'next':
      h.next?.();
      break;
    case 'prev':
      h.prev?.();
      break;
    case 'seek':
      if (key.position !== null && Number.isFinite(key.position)) h.seek?.(key.position);
      break;
    case 'seekBy':
      break;
  }
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/**
 * Listen to Rust and ask for the current now-playing. Call once from the app
 * shell; returns the cleanup. A no-op outside Tauri.
 *
 * Listeners go first and the boot answer is dropped if an event arrived while
 * it was in flight — the event is the newer fact.
 */
export function installStreamingMediaBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  let sawEvent = false;
  const stops: Array<() => void> = [];

  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const pairs = await Promise.all([
        listen<StreamingNowPlaying | null>(STREAMING_NOW_PLAYING_EVENT, (e) => {
          sawEvent = true;
          applyStreamingNowPlaying(e.payload ?? null);
        }),
        listen(MEDIA_SOURCE_STARTED_EVENT, () => applySourceStarted()),
        listen<MediaKeyEvent>(MEDIA_KEY_EVENT, (e) => applyMediaKey(e.payload)),
      ]);
      if (disposed) {
        pairs.forEach((stop) => stop());
        return;
      }
      stops.push(...pairs);
      const current = await streamingMediaCurrent();
      if (!disposed && !sawEvent) applyStreamingNowPlaying(current ?? null);
    } catch (error) {
      console.warn('[media] streaming now-playing bridge unavailable:', error);
    }
  })();

  return () => {
    disposed = true;
    stops.splice(0).forEach((stop) => stop());
  };
}

/** Cold start, for tests. */
export function resetStreamingMediaForTests(): void {
  seq = 0;
  setStreaming(null);
  setStreamingStart(0);
  players.clear();
  setLocalStarts({});
  lastSent = null;
}
