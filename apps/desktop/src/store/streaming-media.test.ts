// @vitest-environment jsdom
/**
 * The main window's half of Rust's media referee (`commands/streaming_media.rs`).
 *
 * What it pins: which events change what, that `media:key` is acted on **only**
 * for `target: 'local'` (Rust already drove the surface for `streaming`, and
 * acting here too would double a toggle into a no-op), that the in-app players
 * are paused by `media:source-started`, and that `media_local_state` is sent
 * with Rust's argument name, de-duplicated, and closed with `present: false`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
const unlistened: string[] = [];
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    handlers.set(name, cb);
    return () => {
      unlistened.push(name);
      handlers.delete(name);
    };
  }),
}));

const media = await import('./streaming-media');
import type { LocalPlayerHandle } from './streaming-media';
import type { StreamingNowPlaying } from '../lib/commands';

const np = (over: Partial<StreamingNowPlaying> = {}): StreamingNowPlaying => ({
  serviceId: 'crunchyroll',
  serviceName: 'Crunchyroll',
  tabId: 'streaming-app-crunchyroll',
  surface: 'mounted',
  title: 'Episode 1',
  artist: 'Frieren',
  artwork: null,
  playing: true,
  muted: false,
  position: 10,
  duration: 1440,
  live: false,
  hasVideo: true,
  ...over,
});

function handle(): LocalPlayerHandle & { [k: string]: ReturnType<typeof vi.fn> } {
  return { pause: vi.fn(), toggle: vi.fn(), play: vi.fn(), next: vi.fn(), prev: vi.fn(), seek: vi.fn() };
}

const localCalls = () => invoke.mock.calls.filter((c) => c[0] === 'media_local_state').map((c) => c[1]);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  handlers.clear();
  unlistened.length = 0;
  media.resetStreamingMediaForTests();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('streaming now-playing', () => {
  it('keeps the payload, and stamps a start only when it becomes audible', () => {
    media.applyStreamingNowPlaying(np({ playing: false }));
    expect(media.streamingNowPlaying()?.title).toBe('Episode 1');
    expect(media.streamingStartedAt()).toBe(0);

    media.applyStreamingNowPlaying(np({ playing: true }));
    const first = media.streamingStartedAt();
    expect(first).toBeGreaterThan(0);

    // A position-only update is not a new start.
    media.applyStreamingNowPlaying(np({ playing: true, position: 11 }));
    expect(media.streamingStartedAt()).toBe(first);

    // A muted preview is not audible and does not count.
    media.applyStreamingNowPlaying(np({ serviceId: 'youtube', muted: true }));
    expect(media.streamingStartedAt()).toBe(first);

    media.applyStreamingNowPlaying(null);
    expect(media.streamingNowPlaying()).toBeNull();
  });

  it('a streaming start after a local start is ordered after it', () => {
    media.registerLocalPlayer('music:p1', handle());
    media.reportLocalPlayer('music:p1', { playing: true, title: 'Song' });
    const local = media.localStartedAt('music:');
    media.applyStreamingNowPlaying(np());
    expect(media.streamingStartedAt()).toBeGreaterThan(local);
    expect(media.localStartedAt('minitv')).toBe(0);
  });
});

describe('media:source-started', () => {
  it('pauses every local player that is playing, and only those', () => {
    const music = handle();
    const tv = handle();
    media.registerLocalPlayer('music:p1', music);
    media.registerLocalPlayer('minitv', tv);
    media.reportLocalPlayer('music:p1', { playing: true });
    media.reportLocalPlayer('minitv', { playing: false });

    media.applySourceStarted();

    expect(music.pause).toHaveBeenCalledTimes(1);
    expect(tv.pause).not.toHaveBeenCalled();
    expect(media.streamingStartedAt()).toBeGreaterThan(media.localStartedAt('music:'));
  });
});

describe('media:key', () => {
  it('acts only when Rust says the target is local', () => {
    const music = handle();
    media.registerLocalPlayer('music:p1', music);
    media.reportLocalPlayer('music:p1', { playing: true });

    media.applyMediaKey({ action: 'toggle', position: null, target: 'streaming', serviceId: 'crunchyroll' });
    media.applyMediaKey({ action: 'next', position: null, target: 'none', serviceId: null });
    expect(music.toggle).not.toHaveBeenCalled();
    expect(music.next).not.toHaveBeenCalled();

    media.applyMediaKey({ action: 'toggle', position: null, target: 'local', serviceId: null });
    media.applyMediaKey({ action: 'next', position: null, target: 'local', serviceId: null });
    media.applyMediaKey({ action: 'prev', position: null, target: 'local', serviceId: null });
    media.applyMediaKey({ action: 'seek', position: 42, target: 'local', serviceId: null });
    expect(music.toggle).toHaveBeenCalledTimes(1);
    expect(music.next).toHaveBeenCalledTimes(1);
    expect(music.prev).toHaveBeenCalledTimes(1);
    expect(music.seek).toHaveBeenCalledWith(42);
  });

  it('drives the local player that is playing, else the one that started last', () => {
    const music = handle();
    const tv = handle();
    media.registerLocalPlayer('music:p1', music);
    media.registerLocalPlayer('minitv', tv);
    media.reportLocalPlayer('music:p1', { playing: true });
    media.reportLocalPlayer('minitv', { playing: false });

    media.applyMediaKey({ action: 'pause', position: null, target: 'local', serviceId: null });
    expect(music.pause).toHaveBeenCalledTimes(1);
    expect(tv.pause).not.toHaveBeenCalled();

    media.reportLocalPlayer('music:p1', { playing: false });
    media.reportLocalPlayer('minitv', { playing: true });
    media.reportLocalPlayer('minitv', { playing: false });
    media.applyMediaKey({ action: 'play', position: null, target: 'local', serviceId: null });
    expect(tv.play).toHaveBeenCalledTimes(1);
    expect(music.play).not.toHaveBeenCalled();
  });

  it('does nothing when no local player is present', () => {
    expect(() => media.applyMediaKey({ action: 'toggle', position: null, target: 'local', serviceId: null })).not.toThrow();
  });
});

describe('media_local_state', () => {
  it('sends under Rust\'s argument name, skips playhead-only churn, sends a seek', () => {
    media.registerLocalPlayer('music:p1', handle());
    media.reportLocalPlayer('music:p1', { playing: true, title: 'Song', position: 0, duration: 200 });
    media.reportLocalPlayer('music:p1', { playing: true, title: 'Song', position: 1, duration: 200 });
    expect(localCalls()).toEqual([{ state: { playing: true, title: 'Song', position: 0, duration: 200, present: true } }]);

    media.reportLocalPlayer('music:p1', { playing: true, title: 'Song', position: 120, duration: 200 });
    media.reportLocalPlayer('music:p1', { playing: false, title: 'Song', position: 120, duration: 200 });
    expect(localCalls()).toHaveLength(3);
    expect(localCalls()[2]).toEqual({ state: { playing: false, title: 'Song', position: 120, duration: 200, present: true } });
  });

  it('says present:false when the last local player goes, once', () => {
    const stop = media.registerLocalPlayer('minitv', handle());
    media.reportLocalPlayer('minitv', { playing: true, title: 'Clip' });
    stop();
    stop();
    expect(localCalls().at(-1)).toEqual({ state: { playing: false, present: false } });
    expect(localCalls().filter((c) => (c as { state: { present?: boolean } }).state.present === false)).toHaveLength(1);
  });

  it('a report from an unregistered player is ignored', () => {
    media.reportLocalPlayer('ghost', { playing: true });
    expect(localCalls()).toHaveLength(0);
  });

  it('sends nothing outside Tauri', () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    media.registerLocalPlayer('minitv', handle());
    media.reportLocalPlayer('minitv', { playing: true });
    expect(localCalls()).toHaveLength(0);
  });
});

describe('installStreamingMediaBridge', () => {
  it('listens to the three events, asks for the current item, and stops listening on cleanup', async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'streaming_media_current' ? Promise.resolve(np({ title: 'Booted' })) : Promise.resolve(null),
    );
    const stop = media.installStreamingMediaBridge();
    await settle();
    await settle();
    expect([...handlers.keys()].sort()).toEqual(['media:key', 'media:source-started', 'streaming:nowplaying']);
    expect(invoke.mock.calls.map((c) => c[0])).toContain('streaming_media_current');
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain('streaming_media_report');
    expect(media.streamingNowPlaying()?.title).toBe('Booted');

    handlers.get('streaming:nowplaying')!({ payload: np({ title: 'Event' }) });
    expect(media.streamingNowPlaying()?.title).toBe('Event');

    const music = handle();
    media.registerLocalPlayer('music:p1', music);
    media.reportLocalPlayer('music:p1', { playing: true });
    handlers.get('media:key')!({ payload: { action: 'next', position: null, target: 'local', serviceId: null } });
    expect(music.next).toHaveBeenCalledTimes(1);
    handlers.get('media:source-started')!({ payload: { source: 'streaming', serviceId: 'netflix', tabId: null } });
    expect(music.pause).toHaveBeenCalledTimes(1);

    stop();
    expect(unlistened.sort()).toEqual(['media:key', 'media:source-started', 'streaming:nowplaying']);
  });

  it('an event that lands while the boot answer is in flight wins over it', async () => {
    let answer: (v: unknown) => void = () => {};
    invoke.mockImplementation((cmd: string) =>
      cmd === 'streaming_media_current' ? new Promise((r) => { answer = r; }) : Promise.resolve(null),
    );
    const stop = media.installStreamingMediaBridge();
    await settle();
    handlers.get('streaming:nowplaying')!({ payload: np({ title: 'Newer' }) });
    answer(np({ title: 'Older' }));
    await settle();
    expect(media.streamingNowPlaying()?.title).toBe('Newer');
    stop();
  });

  it('null from the event clears the item', async () => {
    const stop = media.installStreamingMediaBridge();
    await settle();
    handlers.get('streaming:nowplaying')!({ payload: np() });
    handlers.get('streaming:nowplaying')!({ payload: null });
    expect(media.streamingNowPlaying()).toBeNull();
    stop();
  });
});
