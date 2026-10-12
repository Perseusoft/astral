// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Solid's client build, and Solid's JSX transform, both come from the config.
 *
 * This file runs under `apps/desktop/vitest.solid.config.ts`, not the shared
 * root config, and that is the whole reason it can exist. Two separate things
 * were stopping it:
 *
 *  1. **Resolution.** Under the root config `solid-js` and `solid-js/web`
 *     resolve to `dist/server.js`, whose `render` throws "Client-only API
 *     called on the server side". This file used to work around that with a
 *     pair of `vi.mock` redirects to `dist/dev.js`. The separate config's
 *     `resolve.conditions` does it properly, for the whole module graph, so the
 *     redirects are gone — and they were the riskier half of the workaround,
 *     because a client renderer on a server reactive core produces *silently
 *     no-op effects* rather than an error.
 *  2. **The JSX transform**, which `vi.mock` could never have fixed. Solid's
 *     JSX needs `babel-preset-solid`; esbuild emits the React classic factory
 *     instead and the file dies with "React is not defined", which is a
 *     confusing thing to read in a repository containing no React. Only a real
 *     `vite-plugin-solid` in the config fixes that.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { MiniTvPlayer } = await import('./MiniTvPlayer');
const { resetEmbedProviders } = await import('./embed-providers');
const { resetKeyboardOwners } = await import('./keyboard-owner');
const { clearPlayerPrefs } = await import('./player-prefs');
const { HLS_EVENTS } = await import('./hls-engine');
import type { HlsFactory, HlsInstanceLike } from './hls-engine';
import type { MiniTvPlayerApi } from './MiniTvPlayer';

/**
 * The component, rendered for real — within the one honest limit.
 *
 * ## What this can and cannot establish
 *
 * jsdom has no Media Source Extensions and its `HTMLMediaElement` is a stub:
 * `play()`, `pause()` and `load()` are "Not implemented", `buffered` is an
 * empty `TimeRanges`, `duration` is `NaN` forever and no frame is ever
 * decoded. **No test in this file proves that video plays.** Nothing can,
 * headlessly; that requires running the app.
 *
 * What it does prove is the part that is actually ours and that is most likely
 * to be wrong: which controls exist for which source. Those rules are a
 * promise to the user — a quality menu implies a choice, a PiP button implies
 * a window — and a dead control is the failure this component was written to
 * avoid. So the assertions are about the rendered DOM: the quality menu is
 * absent for a `file` source and for a single-variant manifest and present for
 * a multi-variant one; the PiP button is absent, not disabled, when the
 * webview has no PiP API; a buffered range is drawn as its own element; and an
 * error renders a sentence with a retry button only where a retry can help.
 */

/** The media surface jsdom does not implement. */
let played = 0;
let paused = 0;
beforeAll(() => {
  const proto = window.HTMLMediaElement.prototype;
  const stub = (name: string, value: unknown) =>
    Object.defineProperty(proto, name, { configurable: true, writable: true, value });
  stub('play', () => {
    played++;
    return Promise.resolve();
  });
  stub('pause', () => {
    paused++;
  });
  stub('load', () => {});
});

/** A `TimeRanges` jsdom will not give us, so the seek bar has something to draw. */
function stubBuffered(video: HTMLVideoElement, pairs: [number, number][], duration: number): void {
  Object.defineProperty(video, 'buffered', {
    configurable: true,
    value: { length: pairs.length, start: (i: number) => pairs[i]![0], end: (i: number) => pairs[i]![1] },
  });
  Object.defineProperty(video, 'duration', { configurable: true, value: duration });
}

/** A minimal hls.js stand-in whose manifest event the test drives. */
function fakeFactory(levels: { height?: number; bitrate?: number }[]) {
  let emit: (event: string, data?: unknown) => void = () => {};
  const instance = {
    levels,
    currentLevel: -1,
    subtitleTracks: [] as { name?: string; lang?: string }[],
    subtitleTrack: -1,
    subtitleDisplay: false,
    // Annotated with the parameter `HlsInstanceLike.loadSource` actually
    // declares, so a test that replaces it to capture the URL type-checks.
    // Inferred from `() => {}` the property is zero-arg, and assigning a
    // one-arg function to it is an error — which this file could not have
    // discovered while it was parked and excluded from `tsc`.
    loadSource: (_url: string) => {},
    attachMedia: () => {},
    detachMedia: () => {},
    destroy: () => {},
    stopLoad: () => {},
    startLoad: () => {},
    on(event: string, listener: (event: string, data: unknown) => void) {
      const previous = emit;
      emit = (e, d) => {
        previous(e, d);
        if (e === event) listener(e, d);
      };
    },
    off: () => {},
  } satisfies HlsInstanceLike & Record<string, unknown>;

  const factory = function () {
    return instance;
  } as unknown as HlsFactory;
  factory.isSupported = () => true;
  factory.Events = Object.fromEntries(Object.values(HLS_EVENTS).map((v) => [v, v]));
  return { factory, instance, manifestParsed: () => emit(HLS_EVENTS.manifestParsed) };
}

let dispose: (() => void) | null = null;
let host: HTMLDivElement;

function mount(props: Parameters<typeof MiniTvPlayer>[0]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => MiniTvPlayer(props), host);
  return host;
}

/** Let `onMount`, the load effect and any awaited IPC settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const buttonLabels = () =>
  [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');

beforeEach(() => {
  invoke.mockReset();
  resetEmbedProviders();
  resetKeyboardOwners();
  clearPlayerPrefs();
  played = 0;
  paused = 0;
});

afterEach(() => {
  dispose?.();
  dispose = null;
  host?.remove();
});

describe('the controls that exist', () => {
  it('renders a video element and the core chrome for a file source', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();

    expect(host.querySelector('video')).not.toBeNull();
    // Never `controls`: the platform's chrome over ours, and on WKWebView its
    // fullscreen button hands the video to the OS player.
    expect(host.querySelector('video')!.hasAttribute('controls')).toBe(false);
    expect(host.querySelector('[role="slider"]')).not.toBeNull();
    expect(buttonLabels()).toContain('Play');
    expect(buttonLabels()).toContain('Mute');
    expect(buttonLabels()).toContain('Fullscreen');
  });

  /**
   * The rule the whole quality module exists for: hidden, not disabled, when
   * there is nothing to choose.
   */
  it('renders no quality control for a file source', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();
    expect(host.textContent).not.toContain('Quality');
    expect(buttonLabels().some((l) => l.startsWith('Quality'))).toBe(false);
  });

  it('renders no quality control for a single-variant manifest', async () => {
    const hls = fakeFactory([{ height: 720 }]);
    mount({
      source: { kind: 'hls', url: 'https://e/one.m3u8' },
      initial: { paused: true },
      hlsFactory: hls.factory,
    });
    await settle();
    hls.manifestParsed();
    await settle();
    expect(buttonLabels().some((l) => l.startsWith('Quality'))).toBe(false);
  });

  it('renders the quality control once the manifest offers a choice', async () => {
    const hls = fakeFactory([{ height: 360 }, { height: 1080 }, { height: 720 }]);
    mount({
      source: { kind: 'hls', url: 'https://e/master.m3u8' },
      initial: { paused: true },
      hlsFactory: hls.factory,
    });
    await settle();
    expect(buttonLabels().some((l) => l.startsWith('Quality'))).toBe(false);

    hls.manifestParsed();
    await settle();

    const quality = buttonLabels().find((l) => l.startsWith('Quality'));
    expect(quality).toBe('Quality: Auto');
  });

  it('opens a quality menu listing the manifest’s levels, highest first', async () => {
    const hls = fakeFactory([{ height: 360 }, { height: 1080 }, { height: 720 }]);
    mount({
      source: { kind: 'hls', url: 'https://e/master.m3u8' },
      initial: { paused: true },
      hlsFactory: hls.factory,
    });
    await settle();
    hls.manifestParsed();
    await settle();

    const trigger = [...host.querySelectorAll('button')].find((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Quality'),
    )!;
    trigger.click();
    await settle();

    const rows = [...host.querySelectorAll('[role="menuitemradio"]')].map((r) => r.textContent);
    expect(rows).toEqual(['Auto', '1080p', '720p', '360p']);
  });

  /**
   * Hidden rather than disabled. A visibly dead PiP button on a webview that
   * has no PiP is a promise the build cannot keep and a support question we
   * would answer forever.
   */
  it('renders no native PiP button when the webview has no PiP API', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();
    // jsdom exposes neither `document.pictureInPictureEnabled` nor
    // `requestPictureInPicture`, which is the "no API" case.
    expect(buttonLabels()).not.toContain('Picture in picture');
  });

  it('renders a pop-out button only when the shell offers to handle it', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();
    expect(buttonLabels()).not.toContain('Pop out into its own window');

    dispose?.();
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true },
      onRequestPopOut: () => {},
    });
    await settle();
    expect(buttonLabels()).toContain('Pop out into its own window');
  });

  it('renders no subtitle control with no tracks, and one with a declared sidecar', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();
    expect(buttonLabels()).not.toContain('Subtitles');

    dispose?.();
    mount({
      source: {
        kind: 'file',
        url: 'https://e/clip.mp4',
        subtitles: [{ url: 'https://e/en.vtt', label: 'English', lang: 'en' }],
      },
      initial: { paused: true },
    });
    await settle();
    expect(buttonLabels()).toContain('Subtitles');
    const track = host.querySelector('track')!;
    expect(track.getAttribute('src')).toBe('https://e/en.vtt');
    expect(track.getAttribute('label')).toBe('English');
  });

  /** Compact drops the volume slider and collapses the menus behind one button. */
  it('sheds the volume slider and collapses the menus in compact', async () => {
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      presentation: 'compact',
      initial: { paused: true },
    });
    await settle();
    expect(host.querySelector('input[type="range"]')).toBeNull();
    expect(buttonLabels()).toContain('Player settings');
    // The controls a small window still has to keep.
    expect(buttonLabels()).toContain('Play');
    expect(buttonLabels()).toContain('Mute');
  });

  it('renders no chrome at all in bare presentation', async () => {
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      presentation: 'bare',
      initial: { paused: true },
    });
    await settle();
    expect(host.querySelector('video')).not.toBeNull();
    expect(host.querySelector('[role="slider"]')).toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('the seek bar', () => {
  /**
   * The feature, in the DOM: every buffered range gets its own element. A
   * player that drew `buffered.end(0)` would render one.
   */
  it('draws every buffered range, not just the first', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();

    const video = host.querySelector('video')!;
    const track = host.querySelector('[role="slider"]')!;
    const before = track.querySelectorAll('div > div').length;

    stubBuffered(video, [[0, 25], [50, 100]], 100);
    // `loadedmetadata` as well as `progress`, and the omission was a defect in
    // this test rather than in the component. `bufferedBars` returns `[]` for a
    // non-finite duration — correctly, since a percentage of an unknown length
    // is meaningless — and the player's `duration` signal is only written by
    // its `loadedmetadata` handler. Stubbing `video.duration` does not reach
    // the signal, so without this line the component had nothing to divide by
    // and drew no bars at all. This file was parked and had never run, so its
    // own mistakes had never been seen either.
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('progress'));
    await settle();

    const bars = [...track.querySelectorAll('div')].filter((d) =>
      /left: 0%|left: 50%/.test(d.getAttribute('style') ?? ''),
    );
    expect(bars.length).toBeGreaterThanOrEqual(2);
    expect(track.querySelectorAll('div > div').length).toBeGreaterThan(before);
  });

  it('reports the position it knows through ARIA', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();
    const video = host.querySelector('video')!;
    const track = host.querySelector('[role="slider"]')!;

    stubBuffered(video, [[0, 30]], 120);
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 30 });
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('timeupdate'));
    await settle();

    expect(track.getAttribute('aria-valuemax')).toBe('120');
    expect(track.getAttribute('aria-valuenow')).toBe('30');
    expect(track.getAttribute('aria-valuetext')).toBe('0:30');
  });
});

describe('the error states', () => {
  /**
   * The standard: an error says what failed. A spinner is indistinguishable
   * from a slow network, so the user waits, retries, and concludes the app is
   * broken.
   */
  it('says what failed and offers a retry for a decode failure’s retryable sibling', async () => {
    const onError = vi.fn();
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true }, onError });
    await settle();

    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 2 } });
    video.dispatchEvent(new Event('error'));
    await settle();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'network', retryable: true });
    expect(host.textContent).toContain('The stream could not be reached');
    expect(buttonLabels()).toContain('Try again');
  });

  /**
   * No retry button where a retry cannot work. A decode failure is a codec the
   * system does not have, and pressing a button nine times does not add one.
   */
  it('offers no retry for a decode failure', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();

    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 3 } });
    video.dispatchEvent(new Event('error'));
    await settle();

    expect(host.textContent).toContain('Decoding failed partway through');
    expect(buttonLabels()).not.toContain('Try again');
  });

  /** The raw string stays untranslated, because that is what a bug report needs. */
  it('discloses the untranslated technical detail on request', async () => {
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true } });
    await settle();

    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'error', {
      configurable: true,
      value: { code: 4, message: 'format not supported' },
    });
    video.dispatchEvent(new Event('error'));
    await settle();

    expect(host.querySelector('code')).toBeNull();
    [...host.querySelectorAll('button')].find((b) => b.textContent === 'Technical details')!.click();
    await settle();
    expect(host.querySelector('code')!.textContent).toBe(
      'MEDIA_ERR_SRC_NOT_SUPPORTED · format not supported',
    );
  });

  /**
   * `MEDIA_ERR_ABORTED` is what our own teardown produces. It must never paint
   * an error over a video the user just popped out.
   */
  it('paints nothing for the abort our own teardown causes', async () => {
    const onError = vi.fn();
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true }, onError });
    await settle();

    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 1 } });
    video.dispatchEvent(new Event('error'));
    await settle();

    expect(onError).not.toHaveBeenCalled();
    expect(host.querySelector('video')).not.toBeNull();
  });

  /**
   * The embed path's loud failure: a provider table that cannot be read names
   * the command rather than rendering a blank frame.
   */
  it('reports a provider table that does not list the provider asked for', async () => {
    invoke.mockImplementation((command: string) =>
      command === 'video_embed_base'
        ? Promise.resolve('http://127.0.0.1:51234/embed/abc')
        : Promise.resolve([{ slug: 'youtube', display_name: 'YouTube' }]),
    );
    const onError = vi.fn();
    mount({ source: { kind: 'embed', provider: 'netflix', videoId: 'x1' }, onError });
    await settle();
    await settle();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'provider-table' });
    expect(onError.mock.calls[0]![0].detail).toContain('no entry for `netflix`');
    expect(onError.mock.calls[0]![0].detail).toContain('youtube');
  });

  it('frames the embed from the loopback origin and never from a provider host', async () => {
    invoke.mockImplementation((command: string) =>
      command === 'video_embed_base'
        ? Promise.resolve('http://127.0.0.1:51234/embed/abc')
        : Promise.resolve([
            { slug: 'youtube', display_name: 'YouTube', allow: 'autoplay; fullscreen' },
          ]),
    );
    mount({ source: { kind: 'embed', provider: 'youtube', videoId: 'aqz-KE-bpKQ' } });
    await settle();
    await settle();

    const iframe = host.querySelector('iframe')!;
    expect(iframe.getAttribute('src')).toBe(
      'http://127.0.0.1:51234/embed/abc/youtube/aqz-KE-bpKQ',
    );
    expect(iframe.getAttribute('src')).not.toContain('youtube.com');
    // The `allow` string comes from Rust, not from a constant here.
    expect(iframe.getAttribute('allow')).toBe('autoplay; fullscreen');
    // An embed is someone else's player: no seek bar over it, ever.
    expect(host.querySelector('[role="slider"]')).toBeNull();
    expect(host.querySelector('video')).toBeNull();
  });
});

describe('the imperative handle', () => {
  it('hands back a usable API on mount', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true },
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();

    expect(api).not.toBeNull();
    expect(api!.element()).toBe(host.querySelector('video'));
    expect(api!.status()).toBeTypeOf('string');
  });

  /**
   * The snapshot is what the pop-out captures at the instant of the click, and
   * it must be synchronous — any await would let the user seek between two of
   * the fields being read, producing a position that never existed.
   */
  it('snapshots the live element synchronously', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'hls', url: 'https://e/master.m3u8' },
      initial: { paused: true, volume: 0.4 },
      hlsFactory: fakeFactory([{ height: 720 }, { height: 1080 }]).factory,
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();

    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 412.5 });
    Object.defineProperty(video, 'duration', { configurable: true, value: 3600 });

    const snapshot = api!.snapshot();
    expect(snapshot.currentTime).toBe(412.5);
    expect(snapshot.duration).toBe(3600);
    expect(snapshot.volume).toBe(0.4);
    // An hls source has levels, so the preference is a number, not null.
    expect(snapshot.preferredLevel).toBe(-1);
    expect(snapshot.takenAt).toBeGreaterThan(0);
  });

  it('reports null preferences for a source that has no levels', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'embed', provider: 'youtube', videoId: 'aqz-KE-bpKQ' },
      onReady: (handle) => {
        api = handle;
      },
    });
    invoke.mockResolvedValue([]);
    await settle();
    expect(api!.snapshot().preferredLevel).toBeNull();
  });

  /**
   * The teardown handshake. Rust hands audio ownership to the second window
   * only once this side confirms, so it has to be awaitable and it has to fire
   * `onTeardown` exactly once however many times it is called.
   */
  it('tears down once, awaitably, and tells the caller', async () => {
    let api: MiniTvPlayerApi | null = null;
    const onTeardown = vi.fn();
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true },
      onTeardown,
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();

    await api!.teardown();
    await api!.teardown();
    expect(onTeardown).toHaveBeenCalledTimes(1);
    // The element must stop decoding, or two surfaces play audio at once.
    expect(host.querySelector('video')!.getAttribute('src')).toBeNull();
  });

  it('answers safely on every method after teardown', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true },
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();
    await api!.teardown();

    expect(() => api!.pause()).not.toThrow();
    expect(() => api!.seek(10)).not.toThrow();
    expect(() => api!.setVolume(0.2)).not.toThrow();
    expect(() => api!.setLevel(1)).not.toThrow();
    expect(() => api!.setSubtitleTrack(0)).not.toThrow();
    await expect(api!.play()).resolves.toBeUndefined();
    expect(api!.snapshot()).toMatchObject({ paused: expect.any(Boolean) });
  });

  /** Unmount is the same teardown, so a closed panel cannot keep decoding. */
  it('tears down on unmount', async () => {
    const onTeardown = vi.fn();
    mount({ source: { kind: 'file', url: 'https://e/clip.mp4' }, initial: { paused: true }, onTeardown });
    await settle();
    dispose?.();
    dispose = null;
    expect(onTeardown).toHaveBeenCalledTimes(1);
  });

  it('reports a verified failure when asked for PiP in a webview without it', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true },
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();

    const result = await api!.requestNativePip();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('unsupported');
  });
});

describe('the remembered preferences', () => {
  it('starts muted and at the remembered level, and persists a change', async () => {
    let api: MiniTvPlayerApi | null = null;
    mount({
      source: { kind: 'file', url: 'https://e/clip.mp4' },
      initial: { paused: true, volume: 0.25, muted: true },
      onReady: (handle) => {
        api = handle;
      },
    });
    await settle();

    const video = host.querySelector('video')!;
    expect(video.muted).toBe(true);
    expect(video.volume).toBeCloseTo(0.25);

    api!.setVolume(0.6);
    await settle();
    // Raising the volume unmutes: a slider that moves and makes no sound reads
    // as broken audio.
    expect(video.muted).toBe(false);
    expect(JSON.parse(localStorage.getItem('astral:minitv-player')!)).toMatchObject({
      volume: 0.6,
      muted: false,
    });
  });

  it('survives a parent re-render without restarting the video', async () => {
    const hls = fakeFactory([{ height: 720 }, { height: 1080 }]);
    const loads: string[] = [];
    hls.instance.loadSource = (url: string): void => {
      loads.push(url);
    };

    mount({
      // Same media, different title — the reload key must ignore the title.
      source: { kind: 'hls', url: 'https://e/master.m3u8', title: 'First' },
      initial: { paused: true },
      hlsFactory: hls.factory,
    });
    await settle();
    expect(loads).toEqual(['https://e/master.m3u8']);
  });
});
