import { describe, it, expect, vi } from 'vitest';
import {
  HLS_AUTO_LEVEL,
  PlayheadMirror,
  applySnapshot,
  captureSnapshot,
  handoffFidelity,
  hasTimeBridge,
  isSnapshotFresh,
  measureHandoffGap,
  originOf,
  parseSnapshot,
  resolveTimeBridge,
  selectedSubtitleLang,
  type BridgeHost,
  type HandoffProvider,
  type MutableMediaLike,
  type PlaybackSnapshot,
  type PlayheadSample,
} from './playback-handoff';

const hlsProvider: HandoffProvider = { id: 'astral-hls', kind: 'hls' };
const fileProvider: HandoffProvider = { id: 'local-file', kind: 'file' };
const youtube: HandoffProvider = { id: 'youtube', kind: 'embed', timeApi: 'youtube' };
const vimeo: HandoffProvider = { id: 'vimeo', kind: 'embed', timeApi: 'vimeo' };
const soundcloud: HandoffProvider = { id: 'soundcloud', kind: 'embed' };

const media = (over: Partial<Record<string, number | boolean>> = {}) => ({
  currentTime: 123.4,
  paused: false,
  volume: 0.6,
  muted: false,
  playbackRate: 1.25,
  duration: 600,
  ...over,
}) as never;

describe('handoffFidelity — what the user is told before they click', () => {
  it('promises an exact handoff for sources we own the element of', () => {
    expect(handoffFidelity(hlsProvider)).toBe('exact');
    expect(handoffFidelity(fileProvider)).toBe('exact');
  });

  it('promises an exact handoff for an embed whose time API we have measured', () => {
    expect(handoffFidelity(youtube)).toBe('exact');
    expect(handoffFidelity(vimeo)).toBe('exact');
  });

  it('warns that an embed with no time API restarts from the beginning', () => {
    expect(handoffFidelity(soundcloud)).toBe('restarts');
  });

  it('treats a provider table that declares a protocol we cannot speak as restarting', () => {
    // The point of being driven by the Rust table: a provider gains a time API
    // by naming one, and naming one we have no bridge for must degrade honestly
    // rather than promise a handoff that silently fails.
    const future = { id: 'dailymotion', kind: 'embed', timeApi: 'playerjs-v9' } as never;
    expect(handoffFidelity(future)).toBe('restarts');
  });

  it('treats an explicit null time API as restarting', () => {
    expect(handoffFidelity({ id: 'x', kind: 'embed', timeApi: null })).toBe('restarts');
  });
});

describe('resolveTimeBridge — driven by the provider table, not a second list', () => {
  it('finds the bridge a provider names', () => {
    expect(resolveTimeBridge(youtube)?.kind).toBe('youtube');
    expect(resolveTimeBridge(vimeo)?.kind).toBe('vimeo');
  });

  it('has no bridge for an embed that declares none', () => {
    expect(resolveTimeBridge(soundcloud)).toBeNull();
  });

  it('has no bridge for a source we read directly', () => {
    expect(resolveTimeBridge(hlsProvider)).toBeNull();
    expect(resolveTimeBridge(fileProvider)).toBeNull();
    // Even if the table nonsensically claimed one.
    expect(resolveTimeBridge({ id: 'hls', kind: 'hls', timeApi: 'youtube' })).toBeNull();
  });

  it('only reports bridges that exist', () => {
    expect(hasTimeBridge('youtube')).toBe(true);
    expect(hasTimeBridge('vimeo')).toBe(true);
    expect(hasTimeBridge('nope')).toBe(false);
    // Not fooled by inherited Object properties.
    expect(hasTimeBridge('toString')).toBe(false);
    expect(hasTimeBridge('constructor')).toBe(false);
  });
});

describe('captureSnapshot — an element we own', () => {
  it('takes everything needed to land on the same frame', () => {
    const snapshot = captureSnapshot({
      provider: hlsProvider,
      src: 'https://example.test/stream.m3u8',
      title: 'A stream',
      media: media(),
      hls: { currentLevel: 3 },
      textTracks: [
        { language: 'en', mode: 'disabled' },
        { language: 'es', mode: 'showing' },
      ],
      now: 1_000,
    });

    expect(snapshot).toMatchObject({
      v: 1,
      providerId: 'astral-hls',
      kind: 'hls',
      src: 'https://example.test/stream.m3u8',
      currentTime: 123.4,
      paused: false,
      volume: 0.6,
      muted: false,
      playbackRate: 1.25,
      qualityLevel: 3,
      subtitleLang: 'es',
      duration: 600,
      timeIsKnown: true,
      capturedAt: 1_000,
    });
  });

  it('preserves automatic quality as automatic rather than resolving it', () => {
    const snapshot = captureSnapshot({
      provider: hlsProvider,
      src: 's.m3u8',
      media: media(),
      hls: { currentLevel: HLS_AUTO_LEVEL },
    });
    expect(snapshot.qualityLevel).toBe(HLS_AUTO_LEVEL);
  });

  it('carries no quality level for a plain file, which has none', () => {
    const snapshot = captureSnapshot({ provider: fileProvider, src: 'a.mp4', media: media() });
    expect(snapshot.qualityLevel).toBeUndefined();
  });

  it('backs off the very end so the new player does not fire `ended` at once', () => {
    const snapshot = captureSnapshot({
      provider: fileProvider,
      src: 'a.mp4',
      media: media({ currentTime: 600, duration: 600 }),
    });
    expect(snapshot.currentTime).toBeCloseTo(599.75);
  });

  it('survives a live stream whose duration is Infinity', () => {
    const snapshot = captureSnapshot({
      provider: hlsProvider,
      src: 'live.m3u8',
      media: media({ duration: Number.POSITIVE_INFINITY, currentTime: 42 }),
    });
    expect(snapshot.duration).toBeUndefined();
    expect(snapshot.currentTime).toBe(42);
  });

  it('clamps nonsense off the element rather than passing it on', () => {
    const snapshot = captureSnapshot({
      provider: fileProvider,
      src: 'a.mp4',
      media: media({ currentTime: -5, volume: 9, playbackRate: 0, duration: Number.NaN }),
    });
    expect(snapshot.currentTime).toBe(0);
    expect(snapshot.volume).toBe(1);
    expect(snapshot.playbackRate).toBe(1);
  });
});

describe('selectedSubtitleLang', () => {
  it('reads the showing track', () => {
    expect(selectedSubtitleLang([{ language: 'fr', mode: 'showing' }])).toBe('fr');
  });

  it('treats a hidden track as subtitles off, not as a selection', () => {
    // A `hidden` track is one the player parses for cues it does not draw.
    // Restoring it as `showing` would turn subtitles on for someone who had
    // them off.
    expect(selectedSubtitleLang([{ language: 'fr', mode: 'hidden' }])).toBeNull();
  });

  it('is null when there are no tracks, or none selected', () => {
    expect(selectedSubtitleLang(undefined)).toBeNull();
    expect(selectedSubtitleLang([])).toBeNull();
    expect(selectedSubtitleLang([{ language: 'en', mode: 'disabled' }])).toBeNull();
  });

  it('ignores a showing track with no language, which cannot be restored', () => {
    expect(selectedSubtitleLang([{ language: '', mode: 'showing' }])).toBeNull();
  });
});

describe('PlayheadMirror — the embed playhead, projected forward', () => {
  const sample = (over: Partial<PlayheadSample> = {}): PlayheadSample => ({
    currentTime: 10,
    at: 1_000,
    paused: false,
    playbackRate: 1,
    ...over,
  });

  it('knows nothing until something is reported', () => {
    const mirror = new PlayheadMirror();
    expect(mirror.known).toBe(false);
    expect(mirror.projected(5_000)).toBe(0);
  });

  it('adds the time that passed since the last sample, because samples are stale', () => {
    // Measured: YouTube's infoDelivery arrives every ~251 ms, so the newest
    // sample is up to that far behind when the user clicks.
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 10, at: 1_000 }));
    expect(mirror.projected(1_250)).toBeCloseTo(10.25, 3);
  });

  it('scales the projection by the playback rate', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 10, at: 1_000, playbackRate: 2 }));
    expect(mirror.projected(1_500)).toBeCloseTo(11, 3);
  });

  it('does not project at all while paused', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 10, at: 1_000, paused: true }));
    expect(mirror.projected(9_000)).toBe(10);
  });

  it('refuses to invent progress when samples stopped arriving', () => {
    // Ten seconds of silence from the provider almost certainly means the video
    // stopped, not that it played on unobserved.
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 10, at: 1_000 }));
    expect(mirror.projected(11_000)).toBeCloseTo(11, 3);
  });

  it('never projects past the end of the video', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 59.9, at: 1_000, duration: 60 }));
    expect(mirror.projected(1_900)).toBeLessThanOrEqual(59.75);
  });

  it('drops out-of-order samples', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 20, at: 2_000 }));
    mirror.accept(sample({ currentTime: 10, at: 1_000 }));
    expect(mirror.latest?.currentTime).toBe(20);
  });

  it('ignores a nonsense playhead', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: Number.NaN }));
    mirror.accept(sample({ currentTime: -1 }));
    expect(mirror.known).toBe(false);
  });

  it('forgets everything on reset, so a new video does not inherit a playhead', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample());
    mirror.reset();
    expect(mirror.known).toBe(false);
  });
});

describe('captureSnapshot — an embed', () => {
  it('uses the mirror and says the time is known', () => {
    const mirror = new PlayheadMirror();
    mirror.accept({ currentTime: 30, at: 1_000, volume: 0.5, muted: true, duration: 600 });
    const snapshot = captureSnapshot({
      provider: youtube,
      src: 'http://127.0.0.1:54018/embed/youtube/tok/aqz-KE-bpKQ',
      mirror,
      performanceNow: 1_000,
      now: 7,
    });
    expect(snapshot.timeIsKnown).toBe(true);
    expect(snapshot.currentTime).toBeCloseTo(30);
    expect(snapshot.volume).toBe(0.5);
    expect(snapshot.muted).toBe(true);
  });

  it('says the time is NOT known when nothing was ever reported', () => {
    // This is the flag the receiving player keys "start from zero" off, and it
    // is the same thing the UI warned about before the click.
    const snapshot = captureSnapshot({
      provider: soundcloud,
      src: 'https://w.soundcloud.com/player/?url=x',
      mirror: new PlayheadMirror(),
    });
    expect(snapshot.timeIsKnown).toBe(false);
    expect(snapshot.currentTime).toBe(0);
  });

  it('says the time is not known when there is no mirror at all', () => {
    const snapshot = captureSnapshot({ provider: soundcloud, src: 'x' });
    expect(snapshot.timeIsKnown).toBe(false);
    expect(snapshot.currentTime).toBe(0);
  });
});

describe('parseSnapshot — the only place the IPC blob is validated', () => {
  const good: PlaybackSnapshot = {
    v: 1,
    providerId: 'youtube',
    kind: 'embed',
    src: 'http://127.0.0.1:1/e',
    currentTime: 30,
    paused: false,
    volume: 0.5,
    muted: false,
    playbackRate: 1,
    timeIsKnown: true,
    capturedAt: 1_000,
  };

  it('round-trips a snapshot through JSON unchanged in the parts that matter', () => {
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(good)));
    expect(parsed).toMatchObject({
      v: 1,
      providerId: 'youtube',
      kind: 'embed',
      currentTime: 30,
      timeIsKnown: true,
    });
  });

  it('rejects anything that is not a snapshot', () => {
    for (const bad of [null, undefined, 1, 'x', [], {}]) {
      expect(parseSnapshot(bad)).toBeNull();
    }
  });

  it('rejects a snapshot from another schema version', () => {
    expect(parseSnapshot({ ...good, v: 2 })).toBeNull();
    expect(parseSnapshot({ ...good, v: '1' })).toBeNull();
  });

  it('rejects a snapshot with no source to load', () => {
    expect(parseSnapshot({ ...good, src: '' })).toBeNull();
    expect(parseSnapshot({ ...good, src: 42 })).toBeNull();
  });

  it('rejects an unknown source kind rather than guessing', () => {
    expect(parseSnapshot({ ...good, kind: 'dash' })).toBeNull();
  });

  it('never yields a NaN playhead, which would wedge the player', () => {
    const parsed = parseSnapshot({ ...good, currentTime: Number.NaN });
    expect(parsed?.currentTime).toBe(0);
    expect(parseSnapshot({ ...good, currentTime: 'soon' })?.currentTime).toBe(0);
  });

  it('defaults a missing `timeIsKnown` to false, the safe answer', () => {
    const { timeIsKnown: _, ...without } = good;
    expect(parseSnapshot(without)?.timeIsKnown).toBe(false);
  });

  it('defaults a missing `paused` to paused, so nothing starts blaring', () => {
    const { paused: _, ...without } = good;
    expect(parseSnapshot(without)?.paused).toBe(true);
  });
});

describe('isSnapshotFresh', () => {
  const snapshot = { v: 1, capturedAt: 1_000 } as PlaybackSnapshot;

  it('accepts one taken a moment ago', () => {
    expect(isSnapshotFresh(snapshot, 1_500)).toBe(true);
  });

  it('rejects one from a session the user has forgotten about', () => {
    expect(isSnapshotFresh(snapshot, 1_000 + 61_000)).toBe(false);
  });

  it('rejects one from the future, which means the clock moved', () => {
    expect(isSnapshotFresh(snapshot, 500)).toBe(false);
  });
});

describe('applySnapshot — rebuilding the player on the far side', () => {
  /**
   * A media element that records the order it was told to do things in.
   *
   * The order is the assertion: volume and rate have to be set before `play()`,
   * or the first audible moment is a frame of whatever the default was.
   */
  const mutable = (): MutableMediaLike & { log: string[] } => {
    const log: string[] = [];
    let time = 0;
    let vol = 1;
    let isMuted = false;
    let rate = 1;
    return {
      log,
      get currentTime() {
        return time;
      },
      set currentTime(v: number) {
        log.push(`seek:${v}`);
        time = v;
      },
      get volume() {
        return vol;
      },
      set volume(v: number) {
        log.push(`volume:${v}`);
        vol = v;
      },
      get muted() {
        return isMuted;
      },
      set muted(v: boolean) {
        log.push(`muted:${v}`);
        isMuted = v;
      },
      get playbackRate() {
        return rate;
      },
      set playbackRate(v: number) {
        log.push(`rate:${v}`);
        rate = v;
      },
      play() {
        log.push('play');
        return Promise.resolve();
      },
      pause() {
        log.push('pause');
      },
    };
  };

  const snapshot = (over: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot => ({
    v: 1,
    providerId: 'astral-hls',
    kind: 'hls',
    src: 's.m3u8',
    currentTime: 120,
    paused: false,
    volume: 0.4,
    muted: false,
    playbackRate: 1.5,
    timeIsKnown: true,
    capturedAt: 0,
    ...over,
  });

  it('sets volume and rate BEFORE play, so no frame of full-blast audio escapes', async () => {
    const m = mutable();
    await applySnapshot(m, snapshot());
    const playIndex = m.log.indexOf('play');
    expect(playIndex).toBeGreaterThan(-1);
    expect(m.log.indexOf('volume:0.4')).toBeLessThan(playIndex);
    expect(m.log.indexOf('muted:false')).toBeLessThan(playIndex);
    expect(m.log.indexOf('rate:1.5')).toBeLessThan(playIndex);
    // And the seek too, so no frame from the start of the video is ever drawn.
    expect(m.log.indexOf('seek:120')).toBeLessThan(playIndex);
  });

  it('reports where it landed', async () => {
    const applied = await applySnapshot(mutable(), snapshot());
    expect(applied.seekedTo).toBe(120);
    expect(applied.resumed).toBe(true);
    expect(applied.autoplayBlocked).toBe(false);
  });

  it('starts from zero when the playhead was never known', async () => {
    const m = mutable();
    const applied = await applySnapshot(m, snapshot({ timeIsKnown: false, currentTime: 99 }));
    expect(applied.seekedTo).toBe(0);
    expect(m.log).not.toContain('seek:99');
  });

  it('does not resume a video that was paused when it left', async () => {
    const m = mutable();
    const applied = await applySnapshot(m, snapshot({ paused: true }));
    expect(m.log).not.toContain('play');
    expect(applied.resumed).toBe(false);
  });

  it('reports a refused autoplay instead of swallowing it', async () => {
    // A webview with no user gesture rejects play(). A PiP window showing a
    // frozen frame with no play button is the failure this flag prevents.
    const m = mutable();
    m.play = () => Promise.reject(new Error('NotAllowedError'));
    const applied = await applySnapshot(m, snapshot());
    expect(applied.autoplayBlocked).toBe(true);
    expect(applied.resumed).toBe(false);
  });

  it('restores the chosen quality level and subtitle track', async () => {
    const setQualityLevel = vi.fn();
    const setSubtitleLang = vi.fn();
    await applySnapshot(mutable(), snapshot({ qualityLevel: 2, subtitleLang: 'es' }), {
      setQualityLevel,
      setSubtitleLang,
    });
    expect(setQualityLevel).toHaveBeenCalledWith(2);
    expect(setSubtitleLang).toHaveBeenCalledWith('es');
  });

  it('restores automatic quality as automatic', async () => {
    const setQualityLevel = vi.fn();
    await applySnapshot(mutable(), snapshot({ qualityLevel: HLS_AUTO_LEVEL }), {
      setQualityLevel,
    });
    expect(setQualityLevel).toHaveBeenCalledWith(HLS_AUTO_LEVEL);
  });

  it('explicitly turns subtitles off when they were off', async () => {
    const setSubtitleLang = vi.fn();
    await applySnapshot(mutable(), snapshot({ subtitleLang: null }), { setSubtitleLang });
    expect(setSubtitleLang).toHaveBeenCalledWith(null);
  });
});

describe('measureHandoffGap', () => {
  it('reports the interval the user actually experienced', () => {
    expect(measureHandoffGap(1_000, 1_380)).toBe(380);
  });

  it('never reports a negative gap', () => {
    expect(measureHandoffGap(1_000, 900)).toBe(0);
  });
});

describe('originOf — the ephemeral port must come from the live URL', () => {
  it('reads the loopback origin off an embed URL, port included', () => {
    // Measured: YouTube validates `origin` strictly. A stale port buys total
    // silence, so the origin is always derived, never stored.
    expect(originOf('http://127.0.0.1:54018/embed/youtube/tok/aqz-KE-bpKQ')).toBe(
      'http://127.0.0.1:54018',
    );
  });

  it('is null for something that is not an absolute URL', () => {
    expect(originOf('/embed/youtube/x')).toBeNull();
    expect(originOf('')).toBeNull();
  });
});

describe('the YouTube bridge speaks the protocol that was measured', () => {
  const makeHost = () => {
    const posted: Array<{ message: unknown; origin: string }> = [];
    let listener: ((origin: string, data: unknown) => void) | null = null;
    const repeats: Array<() => void> = [];
    const host: BridgeHost = {
      post: (message, origin) => posted.push({ message, origin }),
      onMessage: (fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      repeat: (_ms, fn) => {
        repeats.push(fn);
        return () => {
          const i = repeats.indexOf(fn);
          if (i >= 0) repeats.splice(i, 1);
        };
      },
    };
    return {
      host,
      posted,
      repeats,
      deliver: (data: unknown) => listener?.('http://127.0.0.1:1', data),
      hasListener: () => listener !== null,
    };
  };

  it('talks to the wrapper, not to YouTube', () => {
    // We cannot address the YouTube iframe: YouTube validates `origin` against
    // the document that frames it, and that is the wrapper.
    const bridge = resolveTimeBridge(youtube);
    expect(bridge?.peerOrigin('http://127.0.0.1:54018/embed/youtube/tok/x')).toBe(
      'http://127.0.0.1:54018',
    );
  });

  it('repeats the subscribe until the wrapper acknowledges', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    bridge?.subscribe(h.host, () => {});
    h.repeats[0]?.();
    h.repeats[0]?.();
    expect(h.posted.filter((p) => (p.message as { astral: string }).astral === 'subscribe'))
      .toHaveLength(2);

    h.deliver({ astral: 'subscribed' });
    h.repeats[0]?.();
    expect(h.posted.filter((p) => (p.message as { astral: string }).astral === 'subscribe'))
      .toHaveLength(2);
  });

  it('turns an info relay into a sample, converting volume from 0-100 to 0-1', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));

    h.deliver({
      astral: 'info',
      currentTime: 48.385,
      duration: 634.601,
      playerState: 1,
      volume: 100,
      playbackRate: 1,
    });

    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({
      currentTime: 48.385,
      duration: 634.601,
      paused: false,
      volume: 1,
      playbackRate: 1,
    });
  });

  it('reads YouTube player states correctly', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));

    // 1 playing, 3 buffering — both "not paused". 2 paused, 0 ended, -1 unstarted.
    for (const playerState of [1, 3, 2, 0, -1]) {
      h.deliver({ astral: 'info', currentTime: 1, playerState });
    }
    expect(samples.map((s) => s.paused)).toEqual([false, false, true, true, true]);
  });

  it('ignores relay traffic that carries no playhead', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));

    for (const junk of [
      null,
      'a string',
      { astral: 'ready' },
      { astral: 'info' },
      { astral: 'info', currentTime: 'soon' },
      { event: 'infoDelivery' },
    ]) {
      h.deliver(junk);
    }
    expect(samples).toHaveLength(0);
  });

  it('seeks through the relay, addressed to the wrapper origin', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    bridge?.seek(h.host, 'http://127.0.0.1:54607', 100);
    expect(h.posted).toEqual([
      {
        message: { astral: 'cmd', func: 'seekTo', args: [100, true] },
        origin: 'http://127.0.0.1:54607',
      },
    ]);
  });

  it('stops listening when torn down', () => {
    const bridge = resolveTimeBridge(youtube);
    const h = makeHost();
    const stop = bridge?.subscribe(h.host, () => {});
    expect(h.hasListener()).toBe(true);
    stop?.();
    expect(h.hasListener()).toBe(false);
    expect(h.repeats).toHaveLength(0);
  });
});

describe('the Vimeo bridge speaks Player.js', () => {
  const makeHost = () => {
    const posted: unknown[] = [];
    let listener: ((origin: string, data: unknown) => void) | null = null;
    const repeats: Array<() => void> = [];
    const host: BridgeHost = {
      post: (message) => posted.push(message),
      onMessage: (fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      repeat: (_ms, fn) => {
        repeats.push(fn);
        return () => {};
      },
    };
    return { host, posted, repeats, deliver: (d: unknown) => listener?.('https://player.vimeo.com', d) };
  };

  it('subscribes to timeupdate once the player is ready', () => {
    const bridge = resolveTimeBridge(vimeo);
    const h = makeHost();
    bridge?.subscribe(h.host, () => {});
    h.deliver({ event: 'ready' });
    expect(h.posted).toContainEqual({ method: 'addEventListener', value: 'timeupdate' });
  });

  it('reads the playhead out of a timeupdate', () => {
    const bridge = resolveTimeBridge(vimeo);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));
    h.deliver({ event: 'ready' });
    h.deliver({ event: 'timeupdate', data: { seconds: 31.743, duration: 61.853, percent: 0.5 } });
    expect(samples[0]).toMatchObject({ currentTime: 31.743, duration: 61.853 });
  });

  it('accepts a JSON-encoded message, which is how Vimeo sends them', () => {
    const bridge = resolveTimeBridge(vimeo);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));
    h.deliver(JSON.stringify({ event: 'ready' }));
    h.deliver(JSON.stringify({ event: 'timeupdate', data: { seconds: 5 } }));
    expect(samples[0]?.currentTime).toBe(5);
  });

  it('ignores unparseable and irrelevant traffic', () => {
    const bridge = resolveTimeBridge(vimeo);
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge?.subscribe(h.host, (s) => samples.push(s));
    for (const junk of ['{not json', null, 42, { event: 'play' }, { event: 'timeupdate' }]) {
      h.deliver(junk);
    }
    expect(samples).toHaveLength(0);
  });

  it('seeks with setCurrentTime', () => {
    const bridge = resolveTimeBridge(vimeo);
    const h = makeHost();
    bridge?.seek(h.host, 'https://player.vimeo.com', 30);
    expect(h.posted).toEqual([{ method: 'setCurrentTime', value: 30 }]);
  });
});

describe('the round trip, end to end', () => {
  it('an hls handoff lands on the frame it left, at the same settings', async () => {
    const captured = captureSnapshot({
      provider: hlsProvider,
      src: 'https://example.test/s.m3u8',
      media: media({ currentTime: 247.5, volume: 0.3, muted: false, playbackRate: 1 }),
      hls: { currentLevel: 4 },
      textTracks: [{ language: 'pt', mode: 'showing' }],
    });

    // Across the IPC boundary, which is JSON and nothing else.
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(captured)));
    expect(parsed).not.toBeNull();

    const log: string[] = [];
    const setQualityLevel = vi.fn();
    const setSubtitleLang = vi.fn();
    const applied = await applySnapshot(
      {
        set currentTime(v: number) {
          log.push(`seek:${v}`);
        },
        set volume(v: number) {
          log.push(`volume:${v}`);
        },
        set muted(v: boolean) {
          log.push(`muted:${v}`);
        },
        set playbackRate(v: number) {
          log.push(`rate:${v}`);
        },
        play: () => {
          log.push('play');
          return Promise.resolve();
        },
        pause: () => {},
      } as never,
      parsed as PlaybackSnapshot,
      { setQualityLevel, setSubtitleLang },
    );

    expect(applied.seekedTo).toBeCloseTo(247.5);
    expect(applied.resumed).toBe(true);
    expect(setQualityLevel).toHaveBeenCalledWith(4);
    expect(setSubtitleLang).toHaveBeenCalledWith('pt');
    expect(log).toEqual(['volume:0.3', 'muted:false', 'rate:1', 'seek:247.5', 'play']);
  });

  it('an embed with no time API lands at zero, exactly as the UI promised', async () => {
    expect(handoffFidelity(soundcloud)).toBe('restarts');
    const captured = captureSnapshot({
      provider: soundcloud,
      src: 'https://w.soundcloud.com/player/?url=x',
      mirror: new PlayheadMirror(),
    });
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(captured)));
    const applied = await applySnapshot(
      {
        currentTime: 0,
        volume: 1,
        muted: false,
        playbackRate: 1,
        play: () => Promise.resolve(),
        pause: () => {},
      } as never,
      parsed as PlaybackSnapshot,
    );
    expect(applied.seekedTo).toBe(0);
  });
});
