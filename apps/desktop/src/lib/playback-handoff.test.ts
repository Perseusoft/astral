import { describe, it, expect } from 'vitest';
import { AUTO_LEVEL, SUBTITLES_OFF, snapshotPlayback } from '../components/video';
import type { EmbedProvider, MiniTvSource } from '../components/video';
import {
  HANDOFF_TTL_MS,
  PlayheadMirror,
  handoffFidelity,
  hasTimeBridge,
  isHandoffFresh,
  measureHandoffGap,
  originOf,
  parseHandoff,
  resolveTimeBridge,
  snapshotFromMirror,
  type BridgeHost,
  type PipHandoff,
  type PlayheadSample,
} from './playback-handoff';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const hlsSource: MiniTvSource = { kind: 'hls', url: 'https://example.test/s.m3u8' };
const fileSource: MiniTvSource = { kind: 'file', url: 'https://example.test/a.mp4' };
const youtubeSource: MiniTvSource = { kind: 'embed', provider: 'youtube', videoId: 'aqz-KE-bpKQ' };
const vimeoSource: MiniTvSource = { kind: 'embed', provider: 'vimeo', videoId: '76979871' };
const soundcloudSource: MiniTvSource = { kind: 'embed', provider: 'soundcloud', videoId: '123' };

const provider = (slug: string, extra: Record<string, unknown> = {}): EmbedProvider =>
  ({
    slug,
    displayName: slug,
    aspectRatio: 16 / 9,
    liveCapable: false,
    ...extra,
  }) as EmbedProvider;

// ── handoffFidelity ──────────────────────────────────────────────────────────

describe('handoffFidelity — what the user is told before they click', () => {
  it('promises an exact handoff for a source the player owns the element of', () => {
    expect(handoffFidelity(hlsSource)).toBe('exact');
    expect(handoffFidelity(fileSource)).toBe('exact');
  });

  it('promises an exact handoff for an embed whose time API was measured', () => {
    expect(handoffFidelity(youtubeSource, provider('youtube'))).toBe('exact');
    expect(handoffFidelity(vimeoSource, provider('vimeo'))).toBe('exact');
  });

  it('warns that an embed with no readable playhead restarts', () => {
    expect(handoffFidelity(soundcloudSource, provider('soundcloud'))).toBe('restarts');
  });

  it('warns even when the provider table has not loaded at all', () => {
    expect(handoffFidelity(soundcloudSource, null)).toBe('restarts');
    expect(handoffFidelity(soundcloudSource, undefined)).toBe('restarts');
  });
});

// ── resolveTimeBridge ────────────────────────────────────────────────────────

describe('resolveTimeBridge — Rust decides, this file only implements', () => {
  it('prefers a protocol the provider table declares', () => {
    // The table is the authority. A provider that says it speaks Player.js gets
    // the Player.js bridge no matter what it is called.
    const renamed = provider('some-new-service', { timeApi: 'vimeo' });
    expect(resolveTimeBridge({ ...vimeoSource, provider: 'some-new-service' }, renamed)?.kind).toBe(
      'vimeo',
    );
  });

  it('believes a declared protocol over a slug that would say otherwise', () => {
    const lying = provider('youtube', { timeApi: 'vimeo' });
    expect(resolveTimeBridge(youtubeSource, lying)?.kind).toBe('vimeo');
  });

  it('refuses a declared protocol it cannot speak, rather than guessing', () => {
    const future = provider('dailymotion', { timeApi: 'playerjs-v9' });
    expect(resolveTimeBridge({ ...youtubeSource, provider: 'dailymotion' }, future)).toBeNull();
    // An explicit null means "no playhead", and must not fall through to slug.
    expect(resolveTimeBridge(youtubeSource, provider('youtube', { timeApi: null }))).not.toBeNull();
  });

  it('falls back to the slug while the table has no time_api field', () => {
    expect(resolveTimeBridge(youtubeSource, provider('youtube'))?.kind).toBe('youtube');
    expect(resolveTimeBridge(vimeoSource, provider('vimeo'))?.kind).toBe('vimeo');
  });

  it('falls back to the source slug when the table has not loaded', () => {
    expect(resolveTimeBridge(youtubeSource)?.kind).toBe('youtube');
  });

  it('has no bridge for a provider naming no protocol we implement', () => {
    expect(resolveTimeBridge(soundcloudSource, provider('soundcloud'))).toBeNull();
  });

  it('has no bridge for a source the player reads directly', () => {
    expect(resolveTimeBridge(hlsSource)).toBeNull();
    expect(resolveTimeBridge(fileSource)).toBeNull();
  });

  it('only reports protocols that exist, and is not fooled by Object members', () => {
    expect(hasTimeBridge('youtube')).toBe(true);
    expect(hasTimeBridge('vimeo')).toBe(true);
    expect(hasTimeBridge('nope')).toBe(false);
    expect(hasTimeBridge('toString')).toBe(false);
    expect(hasTimeBridge('constructor')).toBe(false);
    expect(hasTimeBridge('__proto__')).toBe(false);
  });
});

// ── PlayheadMirror ───────────────────────────────────────────────────────────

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
    const mirror = new PlayheadMirror();
    mirror.accept(sample({ currentTime: 10, at: 1_000 }));
    expect(mirror.projected(11_000)).toBeCloseTo(11, 3);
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

  it('forgets everything on reset, so a new video inherits no playhead', () => {
    const mirror = new PlayheadMirror();
    mirror.accept(sample());
    mirror.reset();
    expect(mirror.known).toBe(false);
  });
});

// ── snapshotFromMirror ───────────────────────────────────────────────────────

describe('snapshotFromMirror — an embed snapshot, defended like a real one', () => {
  it('carries the projected playhead and says the time is known', () => {
    const mirror = new PlayheadMirror();
    mirror.accept({ currentTime: 30, at: 1_000, volume: 0.5, muted: true, duration: 600 });
    const { snapshot, timeIsKnown } = snapshotFromMirror(mirror, {
      performanceNow: 1_000,
      now: 7,
    });
    expect(timeIsKnown).toBe(true);
    expect(snapshot.currentTime).toBeCloseTo(30);
    expect(snapshot.volume).toBe(0.5);
    expect(snapshot.muted).toBe(true);
    expect(snapshot.duration).toBe(600);
    expect(snapshot.takenAt).toBe(7);
  });

  it('says the time is NOT known when no bridge ever reported', () => {
    // The same fact the UI promised before the click.
    const { snapshot, timeIsKnown } = snapshotFromMirror(new PlayheadMirror());
    expect(timeIsKnown).toBe(false);
    expect(snapshot.currentTime).toBe(0);
    expect(snapshot.paused).toBe(true);
  });

  it('says the time is not known when there is no mirror at all', () => {
    expect(snapshotFromMirror(null).timeIsKnown).toBe(false);
    expect(snapshotFromMirror(undefined).timeIsKnown).toBe(false);
  });

  it('treats an infinite duration as live, as the player does', () => {
    const mirror = new PlayheadMirror();
    mirror.accept({ currentTime: 5, at: 0, duration: Number.POSITIVE_INFINITY });
    const { snapshot } = snapshotFromMirror(mirror, { performanceNow: 0 });
    expect(snapshot.live).toBe(true);
    expect(snapshot.duration).toBeNull();
  });

  it('has no level or subtitle preference, because an embed has neither', () => {
    const mirror = new PlayheadMirror();
    mirror.accept({ currentTime: 1, at: 0 });
    const { snapshot } = snapshotFromMirror(mirror, { performanceNow: 0 });
    expect(snapshot.preferredLevel).toBeNull();
    expect(snapshot.preferredSubtitle).toBeNull();
  });
});

// ── parseHandoff ─────────────────────────────────────────────────────────────

describe('parseHandoff — the only place the IPC blob is validated', () => {
  const good = (): PipHandoff => ({
    v: 1,
    source: youtubeSource,
    snapshot: snapshotPlayback(
      { currentTime: 30, paused: false, volume: 0.5, muted: false, playbackRate: 1, duration: 600 },
      { preferredLevel: AUTO_LEVEL, preferredSubtitle: SUBTITLES_OFF, now: () => 1_000 },
    ),
    timeIsKnown: true,
  });

  const roundTrip = (h: unknown) => parseHandoff(JSON.parse(JSON.stringify(h)));

  it('round-trips a handoff through JSON', () => {
    const parsed = roundTrip(good());
    expect(parsed?.source).toEqual(youtubeSource);
    expect(parsed?.snapshot.currentTime).toBe(30);
    expect(parsed?.snapshot.preferredLevel).toBe(AUTO_LEVEL);
    expect(parsed?.timeIsKnown).toBe(true);
  });

  it('round-trips each kind of source', () => {
    for (const source of [hlsSource, fileSource, youtubeSource]) {
      expect(roundTrip({ ...good(), source })?.source).toEqual(source);
    }
  });

  it('keeps a live hls source live, so the receiver does not seek into it', () => {
    const live: MiniTvSource = { kind: 'hls', url: 'https://e.test/l.m3u8', live: true };
    expect(roundTrip({ ...good(), source: live })?.source).toEqual(live);
  });

  it('rejects anything that is not a handoff', () => {
    for (const bad of [null, undefined, 1, 'x', [], {}]) {
      expect(parseHandoff(bad)).toBeNull();
    }
  });

  it('rejects a blob from another schema version', () => {
    expect(parseHandoff({ ...good(), v: 2 })).toBeNull();
    expect(parseHandoff({ ...good(), v: '1' })).toBeNull();
  });

  it('rejects a source with nothing to play', () => {
    for (const source of [
      { kind: 'embed', provider: 'youtube' },
      { kind: 'embed', provider: '', videoId: 'x' },
      { kind: 'hls' },
      { kind: 'hls', url: '' },
      { kind: 'file', url: 42 },
      { kind: 'dash', url: 'x' },
      null,
      'youtube',
    ]) {
      expect(parseHandoff({ ...good(), source })).toBeNull();
    }
  });

  it('rejects a snapshot with no instant attached to it', () => {
    const { takenAt: _, ...snapshot } = good().snapshot;
    expect(parseHandoff({ ...good(), snapshot })).toBeNull();
    expect(parseHandoff({ ...good(), snapshot: null })).toBeNull();
  });

  it('never yields a NaN playhead, which would wedge the receiving player', () => {
    for (const currentTime of [Number.NaN, 'soon', undefined, -5]) {
      const snapshot = { ...good().snapshot, currentTime };
      expect(parseHandoff({ ...good(), snapshot })?.snapshot.currentTime).toBe(0);
    }
  });

  it('turns an infinite duration into live rather than passing it on', () => {
    // JSON cannot even carry Infinity — it serialises to null — so this is
    // about a hand-built blob, which is exactly what a future caller will do.
    const snapshot = { ...good().snapshot, duration: Number.POSITIVE_INFINITY };
    const parsed = parseHandoff({ ...good(), snapshot });
    expect(parsed?.snapshot.duration).toBeNull();
    expect(parsed?.snapshot.live).toBe(true);
  });

  it('defaults a missing `paused` to paused, so nothing starts blaring', () => {
    const { paused: _, ...snapshot } = good().snapshot;
    expect(parseHandoff({ ...good(), snapshot })?.snapshot.paused).toBe(true);
  });

  it('defaults a missing `timeIsKnown` to false, the safe answer', () => {
    const { timeIsKnown: _, ...rest } = good();
    expect(parseHandoff(rest)?.timeIsKnown).toBe(false);
  });

  it('preserves the user preference, not an ABR-resolved level', () => {
    // The regression this file exists to prevent: carrying the resolved index
    // would pin the new window to the old one's bandwidth forever.
    const snapshot = { ...good().snapshot, preferredLevel: AUTO_LEVEL };
    expect(parseHandoff({ ...good(), snapshot })?.snapshot.preferredLevel).toBe(AUTO_LEVEL);
    const chosen = { ...good().snapshot, preferredLevel: 3 };
    expect(parseHandoff({ ...good(), snapshot: chosen })?.snapshot.preferredLevel).toBe(3);
  });
});

// ── Freshness ────────────────────────────────────────────────────────────────

describe('isHandoffFresh', () => {
  const at = (takenAt: number) =>
    ({ snapshot: { takenAt } }) as PipHandoff;

  it('accepts one taken a moment ago', () => {
    expect(isHandoffFresh(at(1_000), 1_500)).toBe(true);
  });

  it('rejects one from a session the user has stopped thinking about', () => {
    expect(isHandoffFresh(at(1_000), 1_000 + HANDOFF_TTL_MS + 1)).toBe(false);
  });

  it('rejects one from the future, which means the clock moved', () => {
    expect(isHandoffFresh(at(1_000), 500)).toBe(false);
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
    // silence, so the origin is always derived and never stored.
    expect(originOf('http://127.0.0.1:54018/embed/youtube/tok/aqz-KE-bpKQ')).toBe(
      'http://127.0.0.1:54018',
    );
  });

  it('is null for something that is not an absolute URL', () => {
    expect(originOf('/embed/youtube/x')).toBeNull();
    expect(originOf('')).toBeNull();
  });
});

// ── The bridges ──────────────────────────────────────────────────────────────

function makeHost() {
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
}

describe('the YouTube bridge speaks the protocol that was measured', () => {
  const bridge = () => resolveTimeBridge(youtubeSource, provider('youtube'));

  it('talks to the wrapper, not to YouTube', () => {
    // We cannot address the YouTube iframe: YouTube validates `origin` against
    // the document that frames it, and that is the wrapper.
    expect(bridge()?.peerOrigin('http://127.0.0.1:54018/embed/youtube/tok/x')).toBe(
      'http://127.0.0.1:54018',
    );
  });

  it('repeats the subscribe until the wrapper acknowledges, then stops', () => {
    const h = makeHost();
    bridge()?.subscribe(h.host, () => {});
    h.repeats[0]?.();
    h.repeats[0]?.();
    const subscribes = () =>
      h.posted.filter((p) => (p.message as { astral?: string }).astral === 'subscribe').length;
    expect(subscribes()).toBe(2);

    h.deliver({ astral: 'subscribed' });
    h.repeats[0]?.();
    expect(subscribes()).toBe(2);
  });

  it('turns an info relay into a sample, converting volume from 0-100 to 0-1', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));

    h.deliver({
      astral: 'info',
      currentTime: 48.385,
      duration: 634.601,
      playerState: 1,
      volume: 100,
      playbackRate: 1,
    });

    expect(samples[0]).toMatchObject({
      currentTime: 48.385,
      duration: 634.601,
      paused: false,
      volume: 1,
      playbackRate: 1,
    });
  });

  it('reads YouTube player states correctly', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));
    // 1 playing, 3 buffering — both "not paused". 2 paused, 0 ended, -1 unstarted.
    for (const playerState of [1, 3, 2, 0, -1]) {
      h.deliver({ astral: 'info', currentTime: 1, playerState });
    }
    expect(samples.map((s) => s.paused)).toEqual([false, false, true, true, true]);
  });

  it('ignores relay traffic carrying no playhead', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));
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
    const h = makeHost();
    bridge()?.seek(h.host, 'http://127.0.0.1:54607', 100);
    expect(h.posted).toEqual([
      {
        message: { astral: 'cmd', func: 'seekTo', args: [100, true] },
        origin: 'http://127.0.0.1:54607',
      },
    ]);
  });

  it('stops listening when torn down', () => {
    const h = makeHost();
    const stop = bridge()?.subscribe(h.host, () => {});
    expect(h.hasListener()).toBe(true);
    stop?.();
    expect(h.hasListener()).toBe(false);
    expect(h.repeats).toHaveLength(0);
  });
});

describe('the Vimeo bridge speaks Player.js', () => {
  const bridge = () => resolveTimeBridge(vimeoSource, provider('vimeo'));

  it('subscribes to timeupdate once the player is ready', () => {
    const h = makeHost();
    bridge()?.subscribe(h.host, () => {});
    h.deliver({ event: 'ready' });
    expect(h.posted.map((p) => p.message)).toContainEqual({
      method: 'addEventListener',
      value: 'timeupdate',
    });
  });

  it('reads the playhead out of a timeupdate', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));
    h.deliver({ event: 'ready' });
    h.deliver({ event: 'timeupdate', data: { seconds: 31.743, duration: 61.853, percent: 0.5 } });
    expect(samples[0]).toMatchObject({ currentTime: 31.743, duration: 61.853 });
  });

  it('accepts a JSON-encoded message, which is how Vimeo sends them', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));
    h.deliver(JSON.stringify({ event: 'ready' }));
    h.deliver(JSON.stringify({ event: 'timeupdate', data: { seconds: 5 } }));
    expect(samples[0]?.currentTime).toBe(5);
  });

  it('ignores unparseable and irrelevant traffic', () => {
    const h = makeHost();
    const samples: PlayheadSample[] = [];
    bridge()?.subscribe(h.host, (s) => samples.push(s));
    for (const junk of ['{not json', null, 42, { event: 'play' }, { event: 'timeupdate' }]) {
      h.deliver(junk);
    }
    expect(samples).toHaveLength(0);
  });

  it('seeks with setCurrentTime', () => {
    const h = makeHost();
    bridge()?.seek(h.host, 'https://player.vimeo.com', 30);
    expect(h.posted).toEqual([
      { message: { method: 'setCurrentTime', value: 30 }, origin: 'https://player.vimeo.com' },
    ]);
  });
});

// ── End to end ───────────────────────────────────────────────────────────────

describe('the round trip', () => {
  it('an embed handoff survives IPC and reproduces the instruction to resume', async () => {
    const { initialStateFromSnapshot } = await import('../components/video');

    const mirror = new PlayheadMirror();
    mirror.accept({ currentTime: 103.696, at: 0, duration: 634.601, paused: false, volume: 1 });
    const { snapshot, timeIsKnown } = snapshotFromMirror(mirror, { performanceNow: 0, now: 500 });

    const parsed = parseHandoff(
      JSON.parse(JSON.stringify({ v: 1, source: youtubeSource, snapshot, timeIsKnown })),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.timeIsKnown).toBe(true);

    const initial = initialStateFromSnapshot((parsed as PipHandoff).snapshot);
    expect(initial.startAt).toBeCloseTo(103.696);
    expect(initial.paused).toBe(false);
  });

  it('a live stream carries no resume position, so the receiver does not seek', async () => {
    const { initialStateFromSnapshot } = await import('../components/video');
    const snapshot = snapshotPlayback(
      { currentTime: 900, paused: false, duration: Number.POSITIVE_INFINITY },
      { now: () => 1 },
    );
    const parsed = parseHandoff({ v: 1, source: hlsSource, snapshot, timeIsKnown: true });
    expect(parsed?.snapshot.live).toBe(true);
    expect(initialStateFromSnapshot((parsed as PipHandoff).snapshot).startAt).toBeUndefined();
  });

  it('an embed with no time API arrives at zero, exactly as the UI promised', () => {
    expect(handoffFidelity(soundcloudSource, provider('soundcloud'))).toBe('restarts');
    const { snapshot, timeIsKnown } = snapshotFromMirror(new PlayheadMirror(), { now: 1 });
    const parsed = parseHandoff({ v: 1, source: soundcloudSource, snapshot, timeIsKnown });
    expect(parsed?.timeIsKnown).toBe(false);
    expect(parsed?.snapshot.currentTime).toBe(0);
  });
});
