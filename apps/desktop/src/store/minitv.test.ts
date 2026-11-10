// @vitest-environment jsdom
/**
 * The Mini TV store, and the one invariant the whole feature is.
 *
 * ## What the first block is actually proving, and what it is not
 *
 * The requirement is that the `<video>`/iframe element is not unmounted or
 * remounted when the user opens, closes or rearranges panels. In Solid, the
 * element's existence is decided by one thing: the `<Show>` whose condition is
 * `minitvChannel()`. If that condition goes falsy and truthy again, Solid
 * disposes the children and builds new ones — a new `<video>`, back at zero.
 *
 * So the element's lifetime *is* that condition's falsy→truthy transition
 * count, and `minitvMountGeneration()` is that count, maintained at the one
 * place the signal is written. The real `dataStore` is then driven through
 * everything a user can do to the canvas — panels created, hidden, shown,
 * moved, resized, minimized, brought to front, closed, cleared, and a whole
 * second arrival of three services at once — and the count stays at one.
 *
 * ## Why the count is not measured with a `createEffect`
 *
 * It was, first, and it read zero for every case including the ones that do
 * remount. The root `vitest.config.ts` has no Solid plugin and no browser
 * resolve conditions, so `solid-js` resolves to its **server** build, in which
 * `createEffect` is a no-op. An effect-based counter therefore passes every
 * "nothing remounted" assertion by never running — a test that cannot fail,
 * which is the same shape of mistake as a pipe swallowing an exit code. The
 * counter in the store is synchronous and build-independent, and it also sees a
 * blip an effect would batch away: a `null` written and immediately overwritten
 * inside one function.
 *
 * What neither approach can prove is that the component's JSX still has only
 * that one `<Show>`; a reactivity test cannot see a structural edit.
 * `minitv-structure.test.ts` is the other half, and it reads the source.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataStore } from './data';
import {
  PLAYBACK_YIELD_EVENT,
  PIP_CLOSED_EVENT,
  MINITV_POPOUT_EVENT,
  adoptMiniTvPlayback,
  applyMiniTvOwner,
  closeMiniTv,
  cycleMiniTvPreset,
  dragMiniTvTo,
  dropMiniTv,
  lastKnownMiniTvPlayback,
  minitvChannel,
  minitvFullscreen,
  minitvGeometry,
  minitvLastChannel,
  minitvMountGeneration,
  minitvRect,
  minitvSurface,
  openMiniTv,
  popOutMiniTv,
  reflowMiniTv,
  registerMiniTvPlayerApi,
  releaseMiniTvToPipWindow,
  rememberMiniTvPlayback,
  requestMiniTvFallback,
  resetMiniTvForTests,
  setMiniTvFullscreen,
  setMiniTvPreset,
  snapMiniTv,
  toggleMiniTvFullscreen,
} from './minitv';
import {
  MINITV_PRESET_WIDTHS,
  cornerRect,
  presetSize,
  type MiniTvGeometry,
} from '../lib/minitv-geometry';
import { usableRegion } from '../lib/panel-layout';
import type {
  MiniTvChannel,
  MiniTvPlaybackSnapshot,
  MiniTvPlayerApi,
} from '../lib/minitv-player-contract';

/**
 * The canvas every test works against.
 *
 * `canvas-bounds.ts` measures `.astral-canvas` and falls back to
 * `innerWidth − 320` / `innerHeight − 180` when there is nothing to measure,
 * which is the case here. 1546×836 is the window from the recorded demo in
 * `panel-layout.ts`, so the canvas is 1226×656 — the same numbers
 * `minitv-geometry.test.ts` works in.
 */
const CANVAS = { width: 1226, height: 656 };

function stubWindow(): void {
  vi.stubGlobal('innerWidth', 1546);
  vi.stubGlobal('innerHeight', 836);
}

const VIDEO: MiniTvChannel = {
  source: { kind: 'embed', provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'A video' },
  pageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

const OTHER_VIDEO: MiniTvChannel = {
  source: { kind: 'embed', provider: 'youtube', videoId: 'aaaaaaaaaaa', title: 'Another video' },
  pageUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
};

/** A snapshot in the player's own shape. The window treats it as opaque. */
const snapshotAt = (currentTime: number): MiniTvPlaybackSnapshot => ({
  currentTime,
  paused: false,
  volume: 0.8,
  muted: false,
  playbackRate: 1,
  preferredLevel: -1,
  preferredSubtitle: null,
  duration: 600,
  live: false,
  takenAt: 1_700_000_000_000,
});

const AT_90S = snapshotAt(90);

/**
 * A stand-in for the player's imperative handle.
 *
 * Only the three methods the store calls are real. `teardown` records that it
 * was awaited, which is the half of Rust's handshake that cannot be checked any
 * other way: the store must not confirm the release until this has resolved.
 */
function fakeApi(overrides: Partial<MiniTvPlayerApi> = {}) {
  const calls = { snapshots: 0, teardowns: 0, pip: 0 };
  let resolveTeardown: (() => void) | null = null;
  const api = {
    snapshot: () => {
      calls.snapshots += 1;
      return snapshotAt(123);
    },
    teardown: () =>
      new Promise<void>((resolve) => {
        calls.teardowns += 1;
        resolveTeardown = resolve;
      }),
    status: () => 'playing' as const,
    ...overrides,
  } as unknown as MiniTvPlayerApi;
  return { api, calls, finishTeardown: () => resolveTeardown?.() };
}

const answer = (key: string, n: number) => ({
  [key]: Array.from({ length: n }, (_, i) => ({
    uadp_type: 'uadp:post',
    id: `o${i}`,
    title: `o${i}`,
  })),
});

beforeEach(() => {
  stubWindow();
  localStorage.clear();
  dataStore.clear();
  resetMiniTvForTests(CANVAS);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ────────────────────────────────────────────────────────────────────
 * The invariant
 * ──────────────────────────────────────────────────────────────────── */

describe('the player is created once and survives the canvas', () => {
  it('mounts once across every panel operation the canvas has', () => {
    openMiniTv({ channel: VIDEO });
    expect(minitvMountGeneration()).toBe(1);

    // A turn delivers three services at once.
    dataStore.addRawData('astral', answer('items', 3));
    dataStore.addRawData('finance', answer('transactions', 4));
    dataStore.addRawData('music', answer('tracks', 5));
    expect(dataStore.panels.length).toBeGreaterThanOrEqual(3);

    // Everything the user can then do to them.
    for (const panel of [...dataStore.panels]) {
      dataStore.bringToFront(panel.id);
      dataStore.movePanel(panel.id, 40, 60);
      dataStore.resizePanel(panel.id, 520, 400);
      dataStore.toggleMinimize(panel.id);
      dataStore.toggleMinimize(panel.id);
      dataStore.hidePanel(panel.id);
      dataStore.showPanel(panel.id);
    }

    // A second arrival landing on top of the first.
    dataStore.addRawData('news', answer('articles', 6));
    dataStore.addRawData('astral', answer('items', 2));

    // And closing them all, one at a time and then wholesale.
    for (const panel of [...dataStore.panels]) dataStore.closePanel(panel.id);
    dataStore.clear();

    expect(minitvMountGeneration()).toBe(1);
    // Identity, not just the count: a `source()` that handed back a new object
    // on every panel change would be a different bug with the same symptom.
    expect(minitvChannel()).toBe(VIDEO);
  });

  it('mounts once across every Mini TV operation that is not open or close', () => {
    openMiniTv({ channel: VIDEO });

    dragMiniTvTo(400, 300, CANVAS);
    dragMiniTvTo(60, 40, CANVAS);
    dropMiniTv(CANVAS);
    snapMiniTv('top-right', CANVAS);
    setMiniTvPreset('large', CANVAS);
    cycleMiniTvPreset(CANVAS);
    cycleMiniTvPreset(CANVAS);
    toggleMiniTvFullscreen();
    toggleMiniTvFullscreen();
    setMiniTvFullscreen(true);
    setMiniTvFullscreen(false);
    reflowMiniTv({ width: 700, height: 420 });
    reflowMiniTv(CANVAS);
    rememberMiniTvPlayback(AT_90S);

    expect(minitvMountGeneration()).toBe(1);
    expect(minitvChannel()).toBe(VIDEO);
  });

  it('does not rebuild the player when the channel changes', () => {
    // Solid props are reactive getters, so a different video reaches the
    // existing player as a new `source`. Changing channel does not involve a
    // new television.
    openMiniTv({ channel: VIDEO });
    openMiniTv({ channel: OTHER_VIDEO });
    expect(minitvChannel()).toBe(OTHER_VIDEO);
    expect(minitvMountGeneration()).toBe(1);
  });

  it('does nothing at all when the same video is opened again', () => {
    openMiniTv({ channel: VIDEO });
    // A fresh object with the same id, which is what a second press of "Watch
    // in Mini TV" produces: the source is rebuilt from the card each time.
    openMiniTv({ channel: { ...VIDEO } });
    openMiniTv({
      channel: { source: { ...VIDEO.source, title: 'retitled by a refresh' } },
    });
    expect(minitvMountGeneration()).toBe(1);
    expect(minitvChannel()).toBe(VIDEO);
  });

  it('unmounts on close, which is the one time that is correct', () => {
    openMiniTv({ channel: VIDEO });
    closeMiniTv();
    expect(minitvChannel()).toBeNull();
    openMiniTv({ channel: VIDEO });
    expect(minitvMountGeneration()).toBe(2);
  });

  it('counts the one deliberate rebuild: ownership coming back', () => {
    // `adoptMiniTvPlayback` writes null and then the source, on purpose — the
    // player was torn down when ownership left, so there is nothing to
    // preserve and the same-id guard must not swallow the return trip. The
    // counter sees that as a second player, which it is.
    openMiniTv({ channel: VIDEO });
    releaseMiniTvToPipWindow();
    adoptMiniTvPlayback({});
    expect(minitvMountGeneration()).toBe(2);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Closing
 * ──────────────────────────────────────────────────────────────────── */

describe('closing stops the sound and forgets the video', () => {
  it('leaves nothing mounted and nothing to resume', () => {
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    closeMiniTv();

    expect(minitvChannel()).toBeNull();
    expect(minitvLastChannel()).toBeNull();
    expect(lastKnownMiniTvPlayback()).toBeNull();
    expect(minitvFullscreen()).toBe(false);
    expect(minitvSurface()).toBe('inline');
  });

  it('is not resurrected by an ownership event that arrives afterwards', () => {
    // The scenario: the user popped the video out, then closed the Mini TV, and
    // five minutes later dismissed the floating window they had forgotten
    // about. Rust says "you own playback"; there is nothing to own.
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    closeMiniTv();

    expect(applyMiniTvOwner({ owner: 'main' })).toBeUndefined();
    expect(minitvChannel()).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Geometry, persistence and the canvas changing under it
 * ──────────────────────────────────────────────────────────────────── */

describe('where it sits', () => {
  it('starts bottom right at the medium preset', () => {
    const geometry = minitvGeometry();
    expect(geometry.corner).toBe('bottom-right');
    expect(geometry.preset).toBe('medium');
    expect(geometry.width).toBe(MINITV_PRESET_WIDTHS.medium);
  });

  it('writes position, size and corner through to localStorage', () => {
    snapMiniTv('top-left', CANVAS);
    setMiniTvPreset('large', CANVAS);

    const raw = localStorage.getItem('astral:minitv');
    expect(raw).toBeTruthy();
    const stored = JSON.parse(raw!) as { v: number; geometry: MiniTvGeometry };
    expect(stored.v).toBe(1);
    expect(stored.geometry.corner).toBe('top-left');
    expect(stored.geometry.preset).toBe('large');
    expect(stored.geometry.width).toBe(MINITV_PRESET_WIDTHS.large);
  });

  it('does not persist, or claim a corner, part-way through a drag', () => {
    snapMiniTv('top-left', CANVAS);
    const before = localStorage.getItem('astral:minitv');

    // Dragged across the bottom-right corner on its way elsewhere.
    const target = cornerRect('bottom-right', presetSize('medium', CANVAS), CANVAS);
    dragMiniTvTo(target.x, target.y, CANVAS);
    expect(minitvRect().corner).toBeNull();
    expect(localStorage.getItem('astral:minitv')).toBe(before);
    // The committed geometry is still where it was; only the live rect moved.
    expect(minitvGeometry().corner).toBe('top-left');

    dragMiniTvTo(500, 300, CANVAS);
    dropMiniTv(CANVAS);
    expect(minitvGeometry().corner).toBeNull();
    expect(minitvGeometry()).toMatchObject({ x: 500, y: 300 });
  });

  it('snaps on a release near a corner', () => {
    const target = cornerRect('bottom-right', presetSize('medium', CANVAS), CANVAS);
    dragMiniTvTo(target.x - 30, target.y - 30, CANVAS);
    dropMiniTv(CANVAS);
    expect(minitvGeometry().corner).toBe('bottom-right');
    expect(minitvGeometry()).toMatchObject({ x: target.x, y: target.y });
  });

  it('follows its corner when the canvas shrinks, and clamps when it does not have one', () => {
    snapMiniTv('bottom-right', CANVAS);
    const small = { width: 700, height: 420 };
    reflowMiniTv(small);

    const region = usableRegion(small);
    expect(minitvGeometry().x + minitvGeometry().width).toBe(region.x + region.width);
    expect(minitvGeometry().y + minitvGeometry().height).toBe(region.y + region.height);

    dragMiniTvTo(40, 40, CANVAS);
    dropMiniTv(CANVAS);
    reflowMiniTv({ width: 300, height: 200 });
    const tiny = usableRegion({ width: 300, height: 200 });
    expect(minitvGeometry().x + minitvGeometry().width).toBeLessThanOrEqual(tiny.x + tiny.width);
    expect(minitvGeometry().y + minitvGeometry().height).toBeLessThanOrEqual(tiny.y + tiny.height);
  });

  it('cycles small → medium → large → small', () => {
    setMiniTvPreset('small', CANVAS);
    cycleMiniTvPreset(CANVAS);
    expect(minitvGeometry().preset).toBe('medium');
    cycleMiniTvPreset(CANVAS);
    expect(minitvGeometry().preset).toBe('large');
    cycleMiniTvPreset(CANVAS);
    expect(minitvGeometry().preset).toBe('small');
  });

  it('keeps the corner when the preset changes', () => {
    // The failure this prevents: a frame parked bottom-right growing downward
    // out of the canvas and then being clamped, i.e. a size button that moves
    // the window.
    snapMiniTv('bottom-right', CANVAS);
    setMiniTvPreset('large', CANVAS);
    const region = usableRegion(CANVAS);
    expect(minitvGeometry().corner).toBe('bottom-right');
    expect(minitvGeometry().x + minitvGeometry().width).toBe(region.x + region.width);
    expect(minitvGeometry().y + minitvGeometry().height).toBe(region.y + region.height);
  });

  it('survives a corrupt or stale stored geometry', () => {
    for (const raw of ['{', 'null', '{"v":99,"geometry":{"x":5}}', '{"v":1,"geometry":"nope"}']) {
      localStorage.setItem('astral:minitv', raw);
      // The read happens at import time, so this asserts the narrowing the read
      // delegates to rather than re-importing the module: what matters is that
      // nothing in the chain throws and the result is inside the canvas.
      resetMiniTvForTests(CANVAS);
      expect(() => reflowMiniTv(CANVAS)).not.toThrow();
      const region = usableRegion(CANVAS);
      expect(minitvGeometry().x, raw).toBeGreaterThanOrEqual(region.x);
      expect(minitvGeometry().y, raw).toBeGreaterThanOrEqual(region.y);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Fullscreen
 * ──────────────────────────────────────────────────────────────────── */

describe('fullscreen', () => {
  it('is not persisted', () => {
    openMiniTv({ channel: VIDEO });
    setMiniTvFullscreen(true);
    const stored = JSON.parse(localStorage.getItem('astral:minitv') ?? '{}');
    expect(JSON.stringify(stored)).not.toContain('fullscreen');
  });

  it('is cleared by closing, so the next video does not open fullscreen', () => {
    openMiniTv({ channel: VIDEO });
    setMiniTvFullscreen(true);
    closeMiniTv();
    openMiniTv({ channel: OTHER_VIDEO });
    expect(minitvFullscreen()).toBe(false);
  });

  it('leaves the remembered geometry alone', () => {
    snapMiniTv('top-left', CANVAS);
    const before = { ...minitvGeometry() };
    setMiniTvFullscreen(true);
    setMiniTvFullscreen(false);
    expect(minitvGeometry()).toEqual(before);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The native-PiP fallback seam
 * ──────────────────────────────────────────────────────────────────── */

describe('requestMiniTvFallback — the player asking this window to take over', () => {
  it('opens the window at the position the OS player reached', () => {
    requestMiniTvFallback({ channel: VIDEO, reason: 'unconfirmed', snapshot: AT_90S });
    expect(minitvChannel()).toBe(VIDEO);
    expect(lastKnownMiniTvPlayback()).toEqual(AT_90S);
  });

  it('accepts every reason, including the WebKit one', () => {
    for (const reason of ['unsupported', 'rejected', 'unconfirmed', 'exited'] as const) {
      resetMiniTvForTests(CANVAS);
      requestMiniTvFallback({ channel: VIDEO, reason });
      expect(minitvChannel(), reason).toBe(VIDEO);
    }
  });

  it('does not restart a video this window is already showing', () => {
    // The player inside this very window tried native PiP and the OS declined.
    // The pixels never left; re-opening would be a restart.
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    requestMiniTvFallback({ channel: { source: { ...VIDEO.source } }, reason: 'rejected' });
    expect(minitvChannel()).toBe(VIDEO);
    expect(minitvSurface()).toBe('inline');
  });

  it('falls back to the last known position when given no payload', () => {
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    closeMiniTv();
    // A different video, so the no-op path above is not what is being measured.
    rememberMiniTvPlayback(AT_90S);
    requestMiniTvFallback({ channel: OTHER_VIDEO, reason: 'exited' });
    expect(lastKnownMiniTvPlayback()).toEqual(AT_90S);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The separate always-on-top window
 * ──────────────────────────────────────────────────────────────────── */

describe('popping out', () => {
  it('dispatches the handoff and keeps playing until Rust says otherwise', () => {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(MINITV_POPOUT_EVENT, listener);

    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    const handoff = popOutMiniTv();

    window.removeEventListener(MINITV_POPOUT_EVENT, listener);

    expect(handoff).toEqual({ channel: VIDEO, snapshot: AT_90S });
    expect(seen).toEqual([{ channel: VIDEO, snapshot: AT_90S }]);
    // Still playing: ownership has been requested, not granted. Stopping here
    // would put a gap of silence into a handoff that might yet fail.
    expect(minitvChannel()).toBe(VIDEO);
  });

  it('is a no-op with nothing playing', () => {
    expect(popOutMiniTv()).toBeNull();
  });

  it('names the event the other side has to listen for', () => {
    expect(MINITV_POPOUT_EVENT).toBe('astral:minitv-popout');
    expect(PLAYBACK_YIELD_EVENT).toBe('playback:yield');
    expect(PIP_CLOSED_EVENT).toBe('pip:closed');
  });
});

describe('the teardown handshake, which Rust depends on', () => {
  it('takes a last snapshot while there is still a player to ask', async () => {
    const { api, calls, finishTeardown } = fakeApi();
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(api);

    const released = releaseMiniTvToPipWindow();
    finishTeardown();
    await released;

    expect(calls.snapshots).toBeGreaterThanOrEqual(1);
    // 123 is what the fake reports. After the teardown there is nothing left to
    // ask, and this is what an ungraceful return resumes from.
    expect(lastKnownMiniTvPlayback()?.currentTime).toBe(123);
  });

  it('does not resolve until the player says its resources are gone', async () => {
    const { api, calls, finishTeardown } = fakeApi();
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(api);

    let settled = false;
    const released = releaseMiniTvToPipWindow().then(() => {
      settled = true;
    });

    expect(calls.teardowns).toBe(1);
    // The promise is still open. This is the whole point: Rust completes the
    // ownership transfer on this window's confirmation, so confirming before
    // the element is actually gone would let the PiP window start while this
    // one is still decoding — two audio streams on one video.
    await Promise.resolve();
    expect(settled).toBe(false);

    finishTeardown();
    await released;
    expect(settled).toBe(true);
    expect(minitvChannel()).toBeNull();
    expect(minitvSurface()).toBe('pip-window');
  });

  it('releases anyway when the teardown throws', async () => {
    // `teardown()` is idempotent by contract, so a throw means something
    // unexpected. Pressing on is still right: nulling the channel disposes the
    // player regardless, and refusing to release would leave Rust waiting for a
    // confirmation that is never coming.
    const { api } = fakeApi({ teardown: () => Promise.reject(new Error('boom')) });
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(api);

    await expect(releaseMiniTvToPipWindow()).resolves.toBeUndefined();
    expect(minitvChannel()).toBeNull();
  });

  it('releases with no player at all', async () => {
    // Reachable: Rust can award the PiP window ownership of a video the user
    // started from a panel, with this window never having been open.
    await expect(releaseMiniTvToPipWindow()).resolves.toBeUndefined();
    expect(minitvSurface()).toBe('pip-window');
  });

  it('forgets a stale handle, so a pop-out cannot snapshot a dead player', async () => {
    const first = fakeApi();
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(first.api);
    const released = releaseMiniTvToPipWindow();
    first.finishTeardown();
    await released;

    const before = first.calls.snapshots;
    adoptMiniTvPlayback({});
    popOutMiniTv();
    // No new snapshot from the torn-down player: it was deregistered, so the
    // pop-out fell back to the stored one rather than asking a dead handle for
    // the position of the video before last.
    expect(first.calls.snapshots).toBe(before);
  });
});

describe('popping out takes the position at the instant of the click', () => {
  it('asks the live player rather than reading a stored copy', () => {
    const { api, calls } = fakeApi();
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(api);
    rememberMiniTvPlayback(snapshotAt(10));

    const handoff = popOutMiniTv();

    // 123, not 10. Between a sampled copy and a click the user can seek, and a
    // resume position that never existed is worse than one a second old. This
    // is why `snapshot()` being synchronous by contract matters, and why
    // nothing in this feature polls.
    expect(calls.snapshots).toBe(1);
    expect(handoff?.snapshot?.currentTime).toBe(123);
  });

  it('prefers a snapshot the player hands it', () => {
    // `onRequestPopOut` has already taken one at the instant of its own click,
    // which is a better moment than this one.
    const { api } = fakeApi();
    openMiniTv({ channel: VIDEO });
    registerMiniTvPlayerApi(api);

    const handoff = popOutMiniTv(snapshotAt(777));
    expect(handoff?.snapshot?.currentTime).toBe(777);
    expect(lastKnownMiniTvPlayback()?.currentTime).toBe(777);
  });
});

describe('being told who owns playback', () => {
  it('tears the player down when the PiP window wins, keeping what it was', () => {
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(AT_90S);
    releaseMiniTvToPipWindow();

    expect(minitvChannel()).toBeNull();
    expect(minitvSurface()).toBe('pip-window');
    // Kept, so the away card can name the video and an ungraceful return has
    // something to resume.
    expect(minitvLastChannel()).toBe(VIDEO);
  });

  it('resumes from the handoff payload when there is one', () => {
    openMiniTv({ channel: VIDEO });
    releaseMiniTvToPipWindow();

    const later: MiniTvPlaybackSnapshot = { ...snapshotAt(412), paused: true };
    applyMiniTvOwner({ owner: 'main', channel: VIDEO, snapshot: later });

    expect(minitvChannel()).toBe(VIDEO);
    expect(minitvSurface()).toBe('inline');
    expect(lastKnownMiniTvPlayback()).toEqual(later);
  });

  it('resumes from the last known position when the PiP window left without a goodbye', () => {
    // The case singled out as the one to get right: the user closed the
    // floating window, or it crashed, so there is no payload at all.
    openMiniTv({ channel: VIDEO });
    rememberMiniTvPlayback(snapshotAt(305));
    releaseMiniTvToPipWindow();
    expect(minitvChannel()).toBeNull();

    applyMiniTvOwner({ owner: 'main' });

    expect(minitvChannel()).toBe(VIDEO);
    expect(lastKnownMiniTvPlayback()?.currentTime).toBe(305);
  });

  it('resumes even when the id is unchanged, which open would have skipped', () => {
    // `openMiniTv` refuses to reopen the same id — correctly, since that would
    // restart a playing film. The adopt path must not inherit that guard, or
    // the PiP window closes and nothing comes back.
    openMiniTv({ channel: VIDEO });
    releaseMiniTvToPipWindow();
    expect(adoptMiniTvPlayback({})).toBe(VIDEO);
    expect(minitvChannel()).toBe(VIDEO);
  });

  it('stops everything, destroying nothing, when nobody owns playback', () => {
    openMiniTv({ channel: VIDEO });
    applyMiniTvOwner({ owner: 'none' });
    expect(minitvChannel()).toBeNull();
    expect(minitvSurface()).toBe('inline');
    expect(minitvLastChannel()).toBe(VIDEO);
  });

  it('ignores an owner it does not recognise rather than guessing', () => {
    openMiniTv({ channel: VIDEO });
    // A future Rust build with a fourth state. Doing nothing leaves the user
    // watching what they were already watching.
    applyMiniTvOwner({ owner: 'handheld' as 'main' });
    expect(minitvChannel()).toBe(VIDEO);
    expect(minitvSurface()).toBe('inline');
  });

  it('returns null, loudly, when handed ownership of nothing', () => {
    expect(adoptMiniTvPlayback({})).toBeNull();
    expect(minitvChannel()).toBeNull();
  });
});
