// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { beforeAll } from 'vitest';
import {
  assertEventNames,
  createHlsEngine,
  HLS_EVENTS,
  supportsNativeHls,
  type HlsFactory,
  type HlsInstanceLike,
} from './hls-engine';

/**
 * The hls.js attachment, tested on our side of the seam.
 *
 * ## The boundary, stated plainly
 *
 * jsdom has no Media Source Extensions. There is no `MediaSource`, no
 * `SourceBuffer`, and `HTMLMediaElement` is a stub whose `play()` does
 * nothing. **Real HLS playback cannot be exercised here at all** — not
 * partially, not with a shim. Nothing in this file proves that a manifest
 * produces pixels.
 *
 * What it does prove is every decision this module makes around the library:
 * that the manifest's levels and subtitle tracks reach the caller, that the
 * preferred level is applied *after* the manifest parsed (before it, hls.js
 * discards the assignment), that a non-fatal error is routed to the log and a
 * fatal one to the UI, that `subtitleDisplay` is set alongside the track (the
 * omission that reads as "subtitles do not work"), and — most importantly —
 * that teardown releases everything in the right order.
 *
 * Teardown is the one worth the most: Picture-in-Picture puts a second player
 * in a second window, Rust hands audio ownership over only once the losing
 * side confirms teardown, and a leaked hls.js instance is therefore not a slow
 * leak but two audio streams at once.
 */

/** A fake hls.js that records what it was told. */
function fakeHls() {
  const listeners = new Map<string, ((event: string, data: unknown) => void)[]>();
  const calls: string[] = [];
  const instance = {
    levels: [] as { height?: number; bitrate?: number }[],
    currentLevel: -1,
    subtitleTracks: [] as { name?: string; lang?: string }[],
    subtitleTrack: -1,
    subtitleDisplay: false,
    loadSource(url: string) {
      calls.push(`loadSource:${url}`);
    },
    attachMedia() {
      calls.push('attachMedia');
    },
    detachMedia() {
      calls.push('detachMedia');
    },
    destroy() {
      calls.push('destroy');
    },
    stopLoad() {
      calls.push('stopLoad');
    },
    startLoad() {
      calls.push('startLoad');
    },
    recoverMediaError() {
      calls.push('recoverMediaError');
    },
    on(event: string, listener: (event: string, data: unknown) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    off(event: string, listener: (event: string, data: unknown) => void) {
      calls.push(`off:${event}`);
      listeners.set(event, (listeners.get(event) ?? []).filter((l) => l !== listener));
    },
  } satisfies HlsInstanceLike & Record<string, unknown>;

  const emit = (event: string, data?: unknown) => {
    for (const listener of [...(listeners.get(event) ?? [])]) listener(event, data);
  };

  return { instance, calls, emit, listenerCount: () => [...listeners.values()].flat().length };
}

function factoryFor(
  harness: ReturnType<typeof fakeHls>,
  options: { supported?: boolean; config?: Record<string, unknown>[] } = {},
): HlsFactory {
  const seenConfigs = options.config ?? [];
  const factory = function (config?: Record<string, unknown>) {
    if (config) seenConfigs.push(config);
    return harness.instance;
  } as unknown as HlsFactory;
  factory.isSupported = () => options.supported !== false;
  factory.Events = Object.fromEntries(Object.values(HLS_EVENTS).map((v) => [v, v]));
  return factory;
}

/**
 * jsdom has no `HTMLMediaElement.prototype.load`; calling it raises a
 * "Not implemented" on the virtual console rather than throwing, so the tests
 * pass while the output fills with stack traces. Stubbed to a no-op recorder —
 * which also lets the teardown tests assert that it was called, since
 * `removeAttribute('src')` alone does not release the resource.
 */
let loadCalls = 0;
beforeAll(() => {
  Object.defineProperty(window.HTMLMediaElement.prototype, 'load', {
    configurable: true,
    writable: true,
    value: () => {
      loadCalls++;
    },
  });
});

function videoElement(): HTMLVideoElement {
  return document.createElement('video');
}

describe('supportsNativeHls', () => {
  it('asks the element, under both spellings of the type', () => {
    const asking: string[] = [];
    const video = {
      canPlayType: (type: string) => {
        asking.push(type);
        return type === 'application/x-mpegURL' ? 'maybe' : '';
      },
    } as unknown as HTMLVideoElement;
    expect(supportsNativeHls(video)).toBe(true);
    expect(asking).toContain('application/vnd.apple.mpegurl');
  });

  it('is false for an element that cannot answer', () => {
    expect(supportsNativeHls(null)).toBe(false);
    expect(supportsNativeHls({} as HTMLVideoElement)).toBe(false);
  });
});

describe('assertEventNames', () => {
  /**
   * Without this, a renamed hls.js event shows up as a player that loads and
   * never leaves its loading state: no error, no log line, nothing to grep.
   */
  it('throws and names the event when hls.js no longer emits one of ours', () => {
    const factory = { Events: { ...HLS_EVENTS, manifestParsed: 'hlsManifestRenamed' } } as unknown as HlsFactory;
    factory.Events = { somethingElse: 'hlsSomethingElse' };
    expect(() => assertEventNames(factory)).toThrow(/hls\.js no longer emits/);
    expect(() => assertEventNames(factory)).toThrow(/manifestParsed \(hlsManifestParsed\)/);
  });

  it('passes for the real enum shape', () => {
    const factory = {
      Events: Object.fromEntries(Object.values(HLS_EVENTS).map((v) => [v, v])),
    } as unknown as HlsFactory;
    expect(() => assertEventNames(factory)).not.toThrow();
  });

  it('skips the check for a fake that does not model the enum', () => {
    expect(() => assertEventNames({} as HlsFactory)).not.toThrow();
  });
});

describe('createHlsEngine — the hls.js path', () => {
  it('attaches the element and loads the source', async () => {
    const harness = fakeHls();
    const engine = await createHlsEngine(videoElement(), 'https://e/master.m3u8', {}, {
      factory: factoryFor(harness),
    });
    expect(engine.mode).toBe('hls.js');
    expect(harness.calls).toContain('attachMedia');
    expect(harness.calls).toContain('loadSource:https://e/master.m3u8');
  });

  it('reports the levels and subtitle tracks the manifest carried', async () => {
    const harness = fakeHls();
    const onReady = vi.fn();
    const engine = await createHlsEngine(videoElement(), 'u', { onReady }, {
      factory: factoryFor(harness),
    });
    harness.instance.levels = [{ height: 720 }, { height: 1080 }];
    harness.instance.subtitleTracks = [{ name: 'English', lang: 'en' }];
    harness.emit(HLS_EVENTS.manifestParsed);

    expect(onReady).toHaveBeenCalledWith({
      levels: [{ height: 720 }, { height: 1080 }],
      subtitleTracks: [{ name: 'English', lang: 'en' }],
    });
    expect(engine.levels()).toHaveLength(2);
  });

  /**
   * `startPosition` goes into the hls.js config rather than being applied as a
   * `currentTime` afterwards, so the very first fragment fetched is the one at
   * the resume point. Seeking after the fact costs a wasted fragment and a
   * visible jump — which is what a popped-out window would show.
   */
  it('passes a resume position into the config, not as a later seek', async () => {
    const harness = fakeHls();
    const configs: Record<string, unknown>[] = [];
    await createHlsEngine(videoElement(), 'u', {}, {
      factory: factoryFor(harness, { config: configs }),
      startPosition: 412.25,
    });
    expect(configs[0]!.startPosition).toBe(412.25);
  });

  it('omits startPosition for a fresh start', async () => {
    const harness = fakeHls();
    const configs: Record<string, unknown>[] = [];
    await createHlsEngine(videoElement(), 'u', {}, {
      factory: factoryFor(harness, { config: configs }),
      startPosition: 0,
    });
    expect(configs[0]!.startPosition).toBeUndefined();
  });

  it('enables the worker, because demuxing on the main thread stutters the app', async () => {
    const harness = fakeHls();
    const configs: Record<string, unknown>[] = [];
    await createHlsEngine(videoElement(), 'u', {}, {
      factory: factoryFor(harness, { config: configs }),
    });
    expect(configs[0]!.enableWorker).toBe(true);
    expect(configs[0]!.subtitleDisplay).toBe(false);
  });

  it('tracks the user’s level separately from the one ABR resolved', async () => {
    const harness = fakeHls();
    const onLevelSwitched = vi.fn();
    const engine = await createHlsEngine(videoElement(), 'u', { onLevelSwitched }, {
      factory: factoryFor(harness),
    });

    // Auto, until the user says otherwise.
    expect(engine.selectedLevel()).toBe(-1);
    harness.instance.currentLevel = 2;
    harness.emit(HLS_EVENTS.levelSwitched, { level: 2 });
    expect(onLevelSwitched).toHaveBeenCalledWith(2);
    // ABR resolved to 2; the user still asked for auto, and only that survives
    // a handoff.
    expect(engine.resolvedLevel()).toBe(2);
    expect(engine.selectedLevel()).toBe(-1);

    engine.setLevel(1);
    expect(engine.selectedLevel()).toBe(1);
    expect(harness.instance.currentLevel).toBe(1);
  });

  it('reports -1 for a levelSwitched that carried no level', async () => {
    const harness = fakeHls();
    const onLevelSwitched = vi.fn();
    await createHlsEngine(videoElement(), 'u', { onLevelSwitched }, { factory: factoryFor(harness) });
    harness.emit(HLS_EVENTS.levelSwitched, null);
    expect(onLevelSwitched).toHaveBeenCalledWith(-1);
  });

  /**
   * `subtitleDisplay` is a separate switch in hls.js: setting a track without
   * it leaves the cues parsed and invisible, which is the bug that reads as
   * "subtitles do not work".
   */
  it('turns subtitle display on with the track and off with `off`', async () => {
    const harness = fakeHls();
    const engine = await createHlsEngine(videoElement(), 'u', {}, { factory: factoryFor(harness) });

    engine.setSubtitleTrack(1);
    expect(harness.instance.subtitleTrack).toBe(1);
    expect(harness.instance.subtitleDisplay).toBe(true);

    engine.setSubtitleTrack(-1);
    expect(harness.instance.subtitleTrack).toBe(-1);
    expect(harness.instance.subtitleDisplay).toBe(false);
  });

  it('reports a mid-stream track list change, which a live playlist can make', async () => {
    const harness = fakeHls();
    const onTracksChanged = vi.fn();
    await createHlsEngine(videoElement(), 'u', { onTracksChanged }, { factory: factoryFor(harness) });
    harness.instance.levels = [{ height: 480 }];
    harness.emit(HLS_EVENTS.levelsUpdated);
    harness.emit(HLS_EVENTS.subtitleTracksUpdated);
    expect(onTracksChanged).toHaveBeenCalledTimes(2);
  });

  /**
   * hls.js emits a steady trickle of non-fatal errors during healthy playback
   * — a retried fragment, a nudged stall. Routing those to the UI would paint
   * an error over a working video.
   */
  it('routes a fatal error to the UI and a non-fatal one to the log', async () => {
    const harness = fakeHls();
    const onError = vi.fn();
    const onWarning = vi.fn();
    await createHlsEngine(videoElement(), 'u', { onError, onWarning }, {
      factory: factoryFor(harness),
    });

    harness.emit(HLS_EVENTS.error, { type: 'networkError', details: 'fragLoadError', fatal: false });
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    harness.emit(HLS_EVENTS.error, {
      type: 'networkError',
      details: 'manifestLoadError',
      fatal: true,
      response: { code: 403 },
    });
    expect(onError).toHaveBeenCalledTimes(1);
    // Already classified: the caller never has to interpret an hls.js internal.
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'network', retryable: true });
    expect(onError.mock.calls[0]![0].detail).toContain('HTTP 403');
  });

  it('recovers both a media error and a network one, so the caller need not know which', async () => {
    const harness = fakeHls();
    const engine = await createHlsEngine(videoElement(), 'u', {}, { factory: factoryFor(harness) });
    engine.retry();
    expect(harness.calls).toContain('recoverMediaError');
    expect(harness.calls).toContain('startLoad');
  });
});

describe('createHlsEngine — teardown', () => {
  /**
   * Listeners off *before* destroy: hls.js emits during teardown, and a
   * handler touching a half-destroyed instance throws inside the component's
   * cleanup — where it aborts the rest of the cleanup and leaks the element.
   */
  it('detaches listeners before destroying, and releases the element', async () => {
    const harness = fakeHls();
    const video = videoElement();
    video.src = 'https://e/master.m3u8';
    const engine = await createHlsEngine(video, 'https://e/master.m3u8', {}, {
      factory: factoryFor(harness),
    });

    engine.destroy();

    const offIndexes = harness.calls
      .map((call, index) => (call.startsWith('off:') ? index : -1))
      .filter((i) => i >= 0);
    expect(offIndexes.length).toBeGreaterThan(0);
    expect(Math.max(...offIndexes)).toBeLessThan(harness.calls.indexOf('destroy'));
    expect(harness.calls).toContain('stopLoad');
    expect(harness.calls).toContain('detachMedia');
    expect(harness.listenerCount()).toBe(0);
    // `removeAttribute` then `load()`, not `src = ''` — the empty string
    // resolves against the document URL and fetches the page itself.
    expect(video.getAttribute('src')).toBeNull();
    // `load()` after the attribute is removed is what actually makes the
    // element drop the resource; removing the attribute alone does not.
    expect(loadCalls).toBeGreaterThan(0);
    expect(engine.destroyed()).toBe(true);
  });

  it('is idempotent, because teardown races a click and a timeupdate', async () => {
    const harness = fakeHls();
    const engine = await createHlsEngine(videoElement(), 'u', {}, { factory: factoryFor(harness) });
    engine.destroy();
    engine.destroy();
    engine.destroy();
    expect(harness.calls.filter((c) => c === 'destroy')).toHaveLength(1);
  });

  it('keeps destroying even when hls.js throws on the way out', async () => {
    const harness = fakeHls();
    harness.instance.stopLoad = () => {
      throw new Error('already stopped');
    };
    harness.instance.detachMedia = () => {
      throw new Error('no media');
    };
    const engine = await createHlsEngine(videoElement(), 'u', {}, { factory: factoryFor(harness) });
    expect(() => engine.destroy()).not.toThrow();
    expect(harness.calls).toContain('destroy');
  });

  /** Every method must be a no-op afterwards: a late `timeupdate` or a late
      click must not crash the component that is unmounting. */
  it('answers safely on every method after destroy', async () => {
    const harness = fakeHls();
    const engine = await createHlsEngine(videoElement(), 'u', {}, { factory: factoryFor(harness) });
    engine.destroy();

    expect(engine.levels()).toEqual([]);
    expect(engine.subtitleTracks()).toEqual([]);
    expect(engine.resolvedLevel()).toBe(-1);
    expect(engine.selectedSubtitleTrack()).toBe(-1);
    expect(() => engine.setLevel(2)).not.toThrow();
    expect(() => engine.setSubtitleTrack(1)).not.toThrow();
    expect(() => engine.retry()).not.toThrow();
  });

  it('fires no callback for an event that arrives after destroy', async () => {
    const harness = fakeHls();
    const onError = vi.fn();
    const onReady = vi.fn();
    const engine = await createHlsEngine(videoElement(), 'u', { onError, onReady }, {
      factory: factoryFor(harness),
    });
    engine.destroy();
    harness.emit(HLS_EVENTS.manifestParsed);
    harness.emit(HLS_EVENTS.error, { fatal: true, details: 'manifestLoadError' });
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('createHlsEngine — the native path', () => {
  /**
   * WKWebView plays HLS from a plain `<video src>`. When MSE is absent that is
   * the only path and it works — it just exposes no level list.
   */
  it('falls back to a plain src when MSE is unavailable but native HLS is not', async () => {
    const harness = fakeHls();
    const video = videoElement();
    video.canPlayType = () => 'maybe';
    const engine = await createHlsEngine(video, 'https://e/master.m3u8', {}, {
      factory: factoryFor(harness, { supported: false }),
    });
    expect(engine.mode).toBe('native');
    expect(video.src).toBe('https://e/master.m3u8');
    expect(harness.calls).toEqual([]);
  });

  /**
   * Empty, truthfully. Native HLS exposes no levels, so the quality menu has
   * nothing to offer and hides itself; inventing entries here would be a menu
   * whose selections do nothing.
   */
  it('offers no levels and no subtitle switch rather than faking them', async () => {
    const video = videoElement();
    video.canPlayType = () => 'maybe';
    const engine = await createHlsEngine(video, 'u', {}, {
      factory: factoryFor(fakeHls(), { supported: false }),
    });
    expect(engine.levels()).toEqual([]);
    expect(engine.instance).toBeNull();
    expect(engine.selectedLevel()).toBe(-1);
    expect(() => engine.setLevel(1)).not.toThrow();
  });

  it('releases the element on destroy even with no instance to destroy', async () => {
    const video = videoElement();
    video.canPlayType = () => 'maybe';
    const engine = await createHlsEngine(video, 'https://e/x.m3u8', {}, {
      factory: factoryFor(fakeHls(), { supported: false }),
    });
    engine.destroy();
    expect(video.getAttribute('src')).toBeNull();
    expect(engine.destroyed()).toBe(true);
  });

  /**
   * The honest dead end: no MSE and no native HLS. It must say which two
   * things it checked, because "video does not play" is unactionable.
   */
  it('throws a classified `no-mse` error when neither path exists', async () => {
    const video = videoElement();
    video.canPlayType = () => '';
    await expect(
      createHlsEngine(video, 'u', {}, { factory: factoryFor(fakeHls(), { supported: false }) }),
    ).rejects.toMatchObject({ code: 'no-mse', retryable: false });
  });
});
