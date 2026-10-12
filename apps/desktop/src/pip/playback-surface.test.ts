import { describe, it, expect, vi } from 'vitest';
import {
  PlaybackGate,
  type ClaimResult,
  type PlaybackTransport,
  type Surface,
  type YieldRequest,
} from './playback-surface';

/**
 * A referee double that enforces the same rules `pip::Referee` does.
 *
 * Deliberately a reimplementation rather than a mock that returns canned
 * answers: what is being tested is whether the *two windows together* can ever
 * both believe they may play, and that question has no meaning against a double
 * that always says yes. The rules here mirror `src-tauri/src/pip.rs`, and the
 * Rust unit tests are what hold that file to them.
 */
class FakeReferee {
  owner: Surface | null = null;
  pending: { from: Surface; to: Surface; generation: number } | null = null;
  #generation = 0;

  readonly yieldListeners = new Map<Surface, Array<(r: YieldRequest) => void>>();
  readonly grantListeners = new Map<Surface, Array<() => void>>();
  /** Every grant ever delivered, in order, for ordering assertions. */
  readonly grantLog: Surface[] = [];
  /** Set when a surface is caught confirming a yield it had not performed. */
  liveWindows = new Set<Surface>(['main', 'pip']);

  claim(surface: Surface): ClaimResult {
    if (this.owner === surface) return { status: 'granted' };

    const holder = this.owner;
    if (holder === null || !this.liveWindows.has(holder)) {
      this.owner = surface;
      this.pending = null;
      return { status: 'granted' };
    }

    if (this.pending !== null && this.pending.from === holder && this.pending.to === surface) {
      return { status: 'awaiting_yield', from: holder, generation: this.pending.generation };
    }
    const generation = this.#generation++;
    this.pending = { from: holder, to: surface, generation };
    // Rust emits the yield request as a side effect of the claim.
    queueMicrotask(() => this.#emitYield(holder, { to: surface, generation }));
    return { status: 'awaiting_yield', from: holder, generation };
  }

  confirmYield(surface: Surface, generation: number): void {
    const p = this.pending;
    if (p === null || p.from !== surface || p.generation !== generation) return;
    this.owner = p.to;
    this.pending = null;
    this.#emitGrant(p.to);
  }

  release(surface: Surface): void {
    if (this.owner === surface) this.owner = null;
    if (this.pending?.to === surface) this.pending = null;
  }

  /** Force the transfer without the holder answering, as the timeout path does. */
  forceTransfer(): void {
    const p = this.pending;
    if (p === null) return;
    this.owner = p.to;
    this.pending = null;
    this.#emitGrant(p.to);
  }

  #emitYield(surface: Surface, request: YieldRequest): void {
    for (const l of this.yieldListeners.get(surface) ?? []) l(request);
  }

  #emitGrant(surface: Surface): void {
    this.grantLog.push(surface);
    for (const l of this.grantListeners.get(surface) ?? []) l();
  }

  transportFor(surface: Surface): PlaybackTransport {
    return {
      claim: (s) => Promise.resolve(this.claim(s)),
      confirmYield: (s, g) => {
        this.confirmYield(s, g);
        return Promise.resolve();
      },
      release: (s) => {
        this.release(s);
        return Promise.resolve();
      },
      onYieldRequest: (listener) => {
        const list = this.yieldListeners.get(surface) ?? [];
        list.push(listener);
        this.yieldListeners.set(surface, list);
        return () => {
          const i = list.indexOf(listener);
          if (i >= 0) list.splice(i, 1);
        };
      },
      onGranted: (listener) => {
        const list = this.grantListeners.get(surface) ?? [];
        list.push(listener);
        this.grantListeners.set(surface, list);
        return () => {
          const i = list.indexOf(listener);
          if (i >= 0) list.splice(i, 1);
        };
      },
    };
  }
}

/** A gate plus a record of what its player was told to do. */
function makeGate(
  referee: FakeReferee,
  surface: Surface,
  log: string[],
  options: { teardownDelay?: number } = {},
) {
  const teardown = vi.fn(async () => {
    if (options.teardownDelay !== undefined) {
      await new Promise((r) => setTimeout(r, options.teardownDelay));
    }
    log.push(`${surface}:teardown`);
  });
  const gate = new PlaybackGate(surface, referee.transportFor(surface), { teardown });
  return { gate, teardown };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('PlaybackGate — permission to play', () => {
  it('starts refused, because nothing may play before Rust says so', () => {
    const referee = new FakeReferee();
    const { gate } = makeGate(referee, 'main', []);
    expect(gate.canPlay).toBe(false);
    gate.dispose();
  });

  it('grants immediately when nobody else is playing', async () => {
    const referee = new FakeReferee();
    const { gate } = makeGate(referee, 'main', []);
    await expect(gate.request()).resolves.toBe(true);
    expect(gate.canPlay).toBe(true);
    expect(referee.owner).toBe('main');
    gate.dispose();
  });

  it('re-requesting what it already holds is free and does not touch the player', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const { gate, teardown } = makeGate(referee, 'main', log);
    await gate.request();
    await expect(gate.request()).resolves.toBe(true);
    expect(teardown).not.toHaveBeenCalled();
    gate.dispose();
  });
});

describe('PlaybackGate — the handoff', () => {
  it('does not let the claimant play until the holder has actually stopped', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log);
    const pip = makeGate(referee, 'pip', log);

    await main.gate.request();
    expect(main.gate.canPlay).toBe(true);

    const pipRequest = pip.gate.request();
    // The moment the claim is in flight, PiP must not be playing.
    expect(pip.gate.canPlay).toBe(false);

    await expect(pipRequest).resolves.toBe(true);

    expect(pip.gate.canPlay).toBe(true);
    expect(main.gate.canPlay).toBe(false);
    expect(referee.owner).toBe('pip');
    // The ordering that matters: the old player stopped before the new one was
    // allowed to start.
    expect(log).toEqual(['main:teardown']);

    main.gate.dispose();
    pip.gate.dispose();
  });

  it('tears the player down BEFORE confirming the yield, even when teardown is slow', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log, { teardownDelay: 20 });
    const pip = makeGate(referee, 'pip', log);

    await main.gate.request();

    // Record the instant ownership moves, relative to the teardown.
    const originalConfirm = referee.confirmYield.bind(referee);
    referee.confirmYield = (s, g) => {
      log.push('confirm');
      originalConfirm(s, g);
    };

    await pip.gate.request();

    expect(log).toEqual(['main:teardown', 'confirm']);
    expect(referee.grantLog).toEqual(['pip']);

    main.gate.dispose();
    pip.gate.dispose();
  });

  it('never leaves both surfaces believing they may play, at any point', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log);
    const pip = makeGate(referee, 'pip', log);

    const bothPlaying = () => main.gate.canPlay && pip.gate.canPlay;

    // Hammer it: interleaved claims in both directions, checked after every
    // await point. This is the double-audio regression, as a test.
    for (let i = 0; i < 8; i++) {
      const a = main.gate.request();
      expect(bothPlaying()).toBe(false);
      const b = pip.gate.request();
      expect(bothPlaying()).toBe(false);
      await a;
      expect(bothPlaying()).toBe(false);
      await b;
      expect(bothPlaying()).toBe(false);
      await flush();
      expect(bothPlaying()).toBe(false);
    }

    main.gate.dispose();
    pip.gate.dispose();
  });

  it('revokes permission synchronously on a yield request, before any await', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log, { teardownDelay: 10 });
    await main.gate.request();
    expect(main.gate.canPlay).toBe(true);

    // Deliver the yield by hand and look at `canPlay` with no awaits in between:
    // a render during the teardown's microtask must not see a stale `true`.
    for (const l of referee.yieldListeners.get('main') ?? []) l({ to: 'pip', generation: 0 });
    expect(main.gate.canPlay).toBe(false);

    main.gate.dispose();
  });
});

describe('PlaybackGate — a window that stops on its own', () => {
  it('releases ownership so the next claim is instant', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log);
    const pip = makeGate(referee, 'pip', log);

    await main.gate.request();
    await main.gate.stop();
    expect(main.gate.canPlay).toBe(false);
    expect(referee.owner).toBe(null);

    await expect(pip.gate.request()).resolves.toBe(true);
    // No yield was needed, so the main player was torn down once — by `stop`.
    expect(log).toEqual(['main:teardown']);

    main.gate.dispose();
    pip.gate.dispose();
  });
});

describe('PlaybackGate — a wedged renderer', () => {
  it('re-claims when the grant never arrives, rather than waiting forever', async () => {
    const referee = new FakeReferee();
    // A PiP window that holds playback and never answers a yield: its listener
    // list is left empty, which is what a renderer that has stopped running
    // JavaScript looks like from here.
    referee.owner = 'pip';

    const log: string[] = [];
    const teardown = vi.fn();
    // A holder object rather than a `let`: the only writes TypeScript can see
    // are inside the callbacks, so it narrows a bare local to `null` and the
    // call below stops type-checking.
    const timer: { fire: (() => void) | null } = { fire: null };
    const gate = new PlaybackGate('main', referee.transportFor('main'), {
      teardown,
      grantTimeoutMs: 1,
      setTimer: (fn) => {
        timer.fire = fn;
        return 1;
      },
      clearTimer: () => {
        timer.fire = null;
      },
    });

    const request = gate.request();
    await flush();
    expect(gate.canPlay).toBe(false);
    expect(gate.awaitingGrant).toBe(true);
    expect(timer.fire).not.toBeNull();

    // The timeout fires: the gate claims again. Rust's second-claim path would
    // override the wedged holder, which the double models as a forced transfer.
    expect(referee.pending).not.toBeNull();
    timer.fire?.();
    await flush();
    expect(gate.reclaimCount).toBe(1);

    referee.forceTransfer();
    await expect(request).resolves.toBe(true);
    expect(gate.canPlay).toBe(true);
    expect(log).toEqual([]);

    gate.dispose();
  });

  it('a claim against a window that is already gone is granted at once', async () => {
    const referee = new FakeReferee();
    referee.owner = 'pip';
    // The PiP window is destroyed; Rust sees it is not there.
    referee.liveWindows.delete('pip');

    const { gate } = makeGate(referee, 'main', []);
    await expect(gate.request()).resolves.toBe(true);
    expect(gate.canPlay).toBe(true);
    expect(referee.owner).toBe('main');
    gate.dispose();
  });

  it('the main window can always get playback back after PiP closes', async () => {
    const referee = new FakeReferee();
    const log: string[] = [];
    const main = makeGate(referee, 'main', log);
    const pip = makeGate(referee, 'pip', log);

    await main.gate.request();
    await pip.gate.request();
    expect(referee.owner).toBe('pip');

    // PiP closes: its listeners go away and Rust hands ownership back.
    pip.gate.dispose();
    referee.liveWindows.delete('pip');
    referee.owner = 'main';
    for (const l of referee.grantListeners.get('main') ?? []) l();

    expect(main.gate.canPlay).toBe(true);
    await expect(main.gate.request()).resolves.toBe(true);

    main.gate.dispose();
  });
});

describe('PlaybackGate — disposal', () => {
  it('refuses a parked request instead of leaving it pending forever', async () => {
    const referee = new FakeReferee();
    referee.owner = 'pip';
    const { gate } = makeGate(referee, 'main', []);
    const request = gate.request();
    await flush();
    expect(gate.awaitingGrant).toBe(true);
    gate.dispose();
    await expect(request).resolves.toBe(false);
  });

  it('stops listening, so a late grant cannot resurrect a closed window', async () => {
    const referee = new FakeReferee();
    const { gate } = makeGate(referee, 'pip', []);
    await gate.request();
    gate.dispose();
    for (const l of referee.grantListeners.get('pip') ?? []) l();
    expect(gate.canPlay).toBe(false);
  });

  it('a request after disposal is refused rather than claiming', async () => {
    const referee = new FakeReferee();
    const { gate } = makeGate(referee, 'main', []);
    gate.dispose();
    await expect(gate.request()).resolves.toBe(false);
    expect(referee.owner).toBe(null);
  });
});
