import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_CHECK_INTERVAL_MS,
  checkForUpdate,
  currentVersion,
  formatProgress,
  installUpdate,
  resetUpdateStore,
  setUpdateBridge,
  updateAvailable,
  updateError,
  updatePhase,
  updateProgress,
  updateStatus,
  type UpdateBridge,
  type UpdateStatus,
} from './updates';

/**
 * The updater's contract with the user is one sentence: "you are on this
 * version, and this is whether there is a newer one." These tests are about the
 * cases where only the first half is knowable — offline, a `.deb` install, a
 * release that skipped this architecture — because those are the cases a thrown
 * error would have erased.
 */

function status(partial: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    current_version: '0.1.6',
    state: 'up_to_date',
    available: null,
    detail: null,
    requires_privileges: false,
    ...partial,
  };
}

function fakeBridge(overrides: Partial<UpdateBridge> = {}): UpdateBridge {
  return {
    check: async () => status(),
    install: async () => {},
    onProgress: async () => () => {},
    ...overrides,
  };
}

afterEach(() => {
  resetUpdateStore();
  setUpdateBridge(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('checkForUpdate', () => {
  it('does nothing at all without a host to ask', async () => {
    expect(await checkForUpdate()).toBeNull();
    expect(updateStatus()).toBeNull();
  });

  it('reports the running version even when the check could not reach anything', async () => {
    // The whole reason `update_check` returns a state instead of throwing. A
    // user on a plane still gets to see which build they are running.
    setUpdateBridge(
      fakeBridge({
        check: async () => status({ state: 'error', detail: 'dns error: no such host' }),
      }),
    );

    await checkForUpdate();

    expect(currentVersion()).toBe('0.1.6');
    expect(updateAvailable()).toBe(false);
    expect(updateError()).toBe('dns error: no such host');
  });

  it('does not badge the UI for an install it cannot update', async () => {
    // An RPM install, or an architecture the release skipped: it resolves its
    // own key, misses, and the manifest publishes no bare `linux-x86_64` on
    // purpose. There is nothing for the user to press, so there is nothing to
    // draw their attention to.
    setUpdateBridge(
      fakeBridge({
        check: async () =>
          status({ state: 'unsupported', detail: 'None of the fallback platforms were found' }),
      }),
    );

    await checkForUpdate();

    expect(updateAvailable()).toBe(false);
    // `unsupported` is not a failure, so it is not offered as one to retry.
    expect(updateError()).toBeNull();
    expect(updateStatus()?.detail).toContain('fallback platforms');
  });

  it('badges the UI only for a real newer release', async () => {
    setUpdateBridge(
      fakeBridge({
        check: async () =>
          status({
            state: 'available',
            available: { version: '0.2.0', notes: 'faster panels', date: null },
          }),
      }),
    );

    await checkForUpdate();

    expect(updateAvailable()).toBe(true);
    expect(updateStatus()?.available?.version).toBe('0.2.0');
  });

  it('shares one request between concurrent callers', async () => {
    // The launch timer and a user opening Settings a moment later must not each
    // fetch the manifest.
    const check = vi.fn(async () => status());
    setUpdateBridge(fakeBridge({ check }));

    await Promise.all([checkForUpdate(), checkForUpdate(), checkForUpdate()]);

    expect(check).toHaveBeenCalledTimes(1);
  });

  it('will not re-check within the rate limit', async () => {
    const check = vi.fn(async () => status());
    setUpdateBridge(fakeBridge({ check }));

    await checkForUpdate();
    await checkForUpdate();

    expect(check).toHaveBeenCalledTimes(1);
  });

  it('lets an explicit "check now" through the rate limit', async () => {
    // Being told "I already looked" by a button you just pressed is worse than
    // one extra request.
    const check = vi.fn(async () => status());
    setUpdateBridge(fakeBridge({ check }));

    await checkForUpdate();
    await checkForUpdate({ force: true });

    expect(check).toHaveBeenCalledTimes(2);
  });

  it('re-checks once the rate limit has elapsed', async () => {
    const check = vi.fn(async () => status());
    setUpdateBridge(fakeBridge({ check }));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');

    clock.mockReturnValue(now);
    await checkForUpdate();
    clock.mockReturnValue(now + MIN_CHECK_INTERVAL_MS + 1);
    await checkForUpdate();

    expect(check).toHaveBeenCalledTimes(2);
  });

  it('returns to idle after the command rejects outright', async () => {
    setUpdateBridge(
      fakeBridge({ check: async () => Promise.reject(new Error('updater is not configured')) }),
    );

    await checkForUpdate();

    expect(updatePhase()).toBe('idle');
    expect(updateError()).toBe('updater is not configured');
  });
});

describe('installUpdate', () => {
  function offering(): UpdateStatus {
    return status({
      state: 'available',
      available: { version: '0.2.0', notes: null, date: null },
    });
  }

  it('installs exactly the version the user was shown', async () => {
    // Rust refuses a mismatch, but the version has to get there to be checked.
    const install = vi.fn(async () => {});
    setUpdateBridge(fakeBridge({ check: async () => offering(), install }));
    await checkForUpdate();

    await installUpdate();

    expect(install).toHaveBeenCalledWith('0.2.0');
  });

  it('does nothing when nothing is on offer', async () => {
    const install = vi.fn(async () => {});
    setUpdateBridge(fakeBridge({ install }));
    await checkForUpdate();

    await installUpdate();

    expect(install).not.toHaveBeenCalled();
  });

  it('surfaces download progress and crosses into installing at the last byte', async () => {
    let emit: ((downloaded: number, total: number | null) => void) | null = null;
    setUpdateBridge(
      fakeBridge({
        check: async () => offering(),
        onProgress: async (handler) => {
          emit = handler;
          return () => {};
        },
        install: async () => {
          emit?.(1_048_576, 4_194_304);
          emit?.(4_194_304, 4_194_304);
        },
      }),
    );
    await checkForUpdate();

    await installUpdate();

    expect(updateProgress()).toEqual({ downloaded: 4_194_304, total: 4_194_304 });
    expect(updatePhase()).toBe('installing');
  });

  it('recovers to idle when the install fails, with the reason', async () => {
    // A failed verification lands here. The app is still the old version and
    // still usable, so the UI must not be left spinning.
    setUpdateBridge(
      fakeBridge({
        check: async () => offering(),
        install: async () => Promise.reject(new Error('Signature verification failed')),
      }),
    );
    await checkForUpdate();

    await installUpdate();

    expect(updatePhase()).toBe('idle');
    expect(updateProgress()).toBeNull();
    expect(updateError()).toBe('Signature verification failed');
  });

  it('stops listening for progress however it ends', async () => {
    const stop = vi.fn();
    setUpdateBridge(
      fakeBridge({
        check: async () => offering(),
        onProgress: async () => stop,
        install: async () => Promise.reject(new Error('boom')),
      }),
    );
    await checkForUpdate();

    await installUpdate();

    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('a Linux package install', () => {
  it('is told it will be asked for a password, before the button is pressed', async () => {
    // The .deb path runs `dpkg -i` through pkexec. The prompt is the most
    // surprising thing about pressing "Update now", so the flag has to survive
    // the trip from Rust and be readable while the offer is still on screen.
    setUpdateBridge(
      fakeBridge({
        check: async () =>
          status({
            state: 'available',
            available: { version: '0.1.7', notes: null, date: null },
            requires_privileges: true,
          }),
      }),
    );

    await checkForUpdate();

    expect(updateAvailable()).toBe(true);
    expect(updateStatus()?.requires_privileges).toBe(true);
  });

  it('says nothing about passwords anywhere else', async () => {
    setUpdateBridge(fakeBridge());
    await checkForUpdate();
    expect(updateStatus()?.requires_privileges).toBe(false);
  });
});

describe('formatProgress', () => {
  it('shows a total when the server sent a Content-Length', () => {
    expect(formatProgress(1_048_576, 4_194_304)).toBe('1.0 MB / 4.0 MB');
  });

  it('shows only what has arrived when it did not', () => {
    expect(formatProgress(2_097_152, null)).toBe('2.0 MB');
    expect(formatProgress(2_097_152, 0)).toBe('2.0 MB');
  });
});
