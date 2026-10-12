/**
 * @vitest-environment jsdom
 */
/**
 * The pop-out seam, which is the one that was not connected.
 *
 * These tests exist because reading the two branches could not show the defect
 * and compiling them could not either: the store dispatched
 * `astral:minitv-popout` and `openPipWindowVerified` had no callers, and both
 * of those are perfectly valid programs. The only thing that catches it is
 * asserting that pressing the button reaches the window.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openPipWindowVerified = vi.fn();
vi.mock('../pip/transport', () => ({
  openPipWindowVerified: (...args: unknown[]) => openPipWindowVerified(...args),
}));

// The provider table is Rust's, and these tests are not about reading it.
const embedProviders = vi.fn();
vi.mock('../components/video', async () => {
  const real = await vi.importActual<typeof import('../components/video')>(
    '../components/video',
  );
  return { ...real, embedProviders: () => embedProviders() };
});

const { installMiniTvPopoutBridge, timeIsKnownFor, toPipHandoff } = await import(
  './minitv-popout'
);
const { MINITV_POPOUT_EVENT } = await import('../store/minitv');
const { snapshotPlayback } = await import('../components/video');

const YOUTUBE = {
  slug: 'youtube',
  displayName: 'YouTube',
  aspectRatio: 16 / 9,
  liveCapable: true,
  audioOnly: false,
  timeApi: 'youtube-iframe-api',
  idParts: ['video_id'],
  idPatterns: ['^[A-Za-z0-9_-]{11}$'],
};

/** A provider with no playhead protocol at all. */
const ARCHIVE = { ...YOUTUBE, slug: 'archive', displayName: 'Internet Archive', timeApi: undefined };

const embedSource = { kind: 'embed', provider: 'youtube', videoId: 'aqz-KE-bpKQ' } as const;
const fileSource = { kind: 'file', url: 'https://example.test/clip.mp4' } as const;

function snapshotAt(currentTime: number) {
  return snapshotPlayback({ currentTime, paused: false, volume: 1, muted: false, playbackRate: 1 });
}

beforeEach(() => {
  openPipWindowVerified.mockReset();
  openPipWindowVerified.mockResolvedValue('usable');
  embedProviders.mockReset();
  embedProviders.mockResolvedValue([YOUTUBE, ARCHIVE]);
});

describe('installMiniTvPopoutBridge', () => {
  let teardown: (() => void) | null = null;
  afterEach(() => {
    teardown?.();
    teardown = null;
  });

  /**
   * The whole point of the file. Before it existed this assertion failed with
   * zero calls, which is what shipping would have looked like.
   */
  it('reaches the PiP window when the store dispatches', async () => {
    teardown = installMiniTvPopoutBridge();
    window.dispatchEvent(
      new CustomEvent(MINITV_POPOUT_EVENT, {
        detail: { channel: { source: fileSource }, snapshot: snapshotAt(42) },
      }),
    );
    // The handler is async; let its microtasks drain.
    await vi.waitFor(() => expect(openPipWindowVerified).toHaveBeenCalledTimes(1));

    const handoff = openPipWindowVerified.mock.calls[0]![0] as Record<string, unknown>;
    expect(handoff.v).toBe(1);
    expect(handoff.source).toEqual(fileSource);
    expect(handoff.timeIsKnown).toBe(true);
  });

  it('stops listening when torn down', async () => {
    installMiniTvPopoutBridge()();
    window.dispatchEvent(
      new CustomEvent(MINITV_POPOUT_EVENT, {
        detail: { channel: { source: fileSource }, snapshot: snapshotAt(1) },
      }),
    );
    await Promise.resolve();
    expect(openPipWindowVerified).not.toHaveBeenCalled();
  });

  /**
   * A malformed detail must not throw inside a DOM event handler: an exception
   * there is unhandled, and it would take out whatever else the dispatcher was
   * in the middle of.
   */
  it('ignores an event with no channel', async () => {
    teardown = installMiniTvPopoutBridge();
    expect(() =>
      window.dispatchEvent(new CustomEvent(MINITV_POPOUT_EVENT, { detail: null })),
    ).not.toThrow();
    await Promise.resolve();
    expect(openPipWindowVerified).not.toHaveBeenCalled();
  });

  /**
   * A window that does not come up must leave the inline player alone.
   *
   * There is nothing to assert *here* beyond "it did not throw", and that is
   * the finding: ownership only moves when Rust says so, and Rust only says so
   * once the PiP window's gate has claimed playback. A window that never boots
   * never claims, so the inline player is never asked to stop. The failure path
   * needs no recovery code, which is why there is none.
   */
  it('survives a window that never comes up', async () => {
    openPipWindowVerified.mockResolvedValue('announced-but-unusable');
    teardown = installMiniTvPopoutBridge();
    window.dispatchEvent(
      new CustomEvent(MINITV_POPOUT_EVENT, {
        detail: { channel: { source: fileSource }, snapshot: snapshotAt(5) },
      }),
    );
    await vi.waitFor(() => expect(openPipWindowVerified).toHaveBeenCalledTimes(1));
  });
});

describe('timeIsKnownFor', () => {
  it('is always true for media we own the element of', async () => {
    await expect(timeIsKnownFor(fileSource, snapshotAt(0))).resolves.toBe(true);
  });

  /**
   * This is the assertion that would have caught the protocol-name mismatch.
   *
   * The registry declares `time_api: "youtube-iframe-api"`, while the bridge
   * registry was keyed on the bare slug `"youtube"` — so the declared branch of
   * `resolveTimeBridge` returned `null` and every YouTube pop-out claimed it
   * would restart from the beginning, for the provider with the fastest time
   * bridge of the two.
   */
  it('reads the protocol name the registry actually ships', async () => {
    await expect(timeIsKnownFor(embedSource, snapshotAt(30))).resolves.toBe(true);
  });

  it('is false for an embed whose provider has no playhead protocol', async () => {
    await expect(
      timeIsKnownFor({ kind: 'embed', provider: 'archive', videoId: 'something' }, snapshotAt(30)),
    ).resolves.toBe(false);
  });

  it('is false for an embed a bridge never reported a position for', async () => {
    await expect(timeIsKnownFor(embedSource, snapshotAt(0))).resolves.toBe(false);
  });

  /** An unreadable table degrades to "restarts" rather than to a wrong seek. */
  it('is false when the provider table cannot be read', async () => {
    embedProviders.mockRejectedValue(new Error('no Tauri'));
    await expect(timeIsKnownFor(embedSource, snapshotAt(30))).resolves.toBe(false);
  });
});

describe('toPipHandoff', () => {
  it('drops pageUrl and carries the schema tag', async () => {
    const handoff = await toPipHandoff({
      channel: { source: fileSource, pageUrl: 'https://example.test/watch' },
      snapshot: snapshotAt(7),
    });
    expect(handoff.v).toBe(1);
    expect(handoff.source).toEqual(fileSource);
    expect(handoff).not.toHaveProperty('pageUrl');
    expect(handoff).not.toHaveProperty('channel');
  });

  /**
   * A null snapshot becomes a snapshot of nothing, not a null field: the
   * receiver's `parseHandoff` requires it, and "no snapshot" and "position 0,
   * paused" are the same instruction.
   */
  it('turns a missing snapshot into one that says nothing happened', async () => {
    const handoff = await toPipHandoff({ channel: { source: fileSource }, snapshot: null });
    expect(handoff.snapshot.currentTime).toBe(0);
    expect(handoff.snapshot.paused).toBe(true);
    expect(handoff.timeIsKnown).toBe(false);
  });
});

