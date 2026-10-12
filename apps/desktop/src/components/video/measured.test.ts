import { describe, expect, it, vi } from 'vitest';
import { describe as describeThrown, measureCapability } from './measured';

/**
 * The asymmetry is the whole design: a refusal is believed immediately, a
 * success is believed only after the state is read back.
 *
 * Both APIs this serves lie in the same direction. They are reliable about
 * saying no and unreliable about saying yes.
 */

/** A clock and a sleep the test drives, so no test waits on a real timer. */
function fakeClock() {
  let now = 0;
  return {
    now: () => now,
    // Advances the clock, then defers a macrotask — see `MeasureOptions.sleep`
    // on why a microtask-resolved sleep would make the deadline win every race.
    sleep: (ms: number) => {
      now += ms;
      return new Promise<void>((resolve) => setTimeout(resolve, 0));
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('measureCapability', () => {
  it('is `usable` only once confirm agrees', async () => {
    const clock = fakeClock();
    const result = await measureCapability({
      announce: () => 'access',
      confirm: () => true,
      ...clock,
    });
    expect(result).toMatchObject({
      verdict: 'usable',
      announced: true,
      confirmed: true,
      value: 'access',
    });
    expect(result.detail).toBe('confirmed immediately');
  });

  /**
   * THE case. `requestMediaKeySystemAccess` resolving with no CDM, and
   * `webkitSetPresentationMode` returning with no PiP window, are both this.
   * A probe that stopped at `announce` would have reported success.
   */
  it('is `announced-but-unusable` when the API agreed and the state never changed', async () => {
    const clock = fakeClock();
    const confirm = vi.fn(() => false);
    const result = await measureCapability({
      announce: () => 'access',
      confirm,
      timeoutMs: 200,
      pollMs: 50,
      ...clock,
    });
    expect(result.verdict).toBe('announced-but-unusable');
    expect(result.announced).toBe(true);
    expect(result.confirmed).toBe(false);
    expect(result.detail).toMatch(/the state never changed within 200ms/);
    // Polled, not asked once: the state can land a tick after the promise.
    expect(confirm.mock.calls.length).toBeGreaterThan(1);
  });

  /**
   * A promise that never settles is the failure mode `createMediaKeys()` has
   * on a broken CDM. Unbounded, it would freeze a measurement that runs on a
   * click — and it is reported as announced-but-unusable rather than as a
   * refusal, because the API accepted the call and then delivered nothing.
   */
  it('bounds an announce that never settles', async () => {
    const clock = fakeClock();
    const confirm = vi.fn(() => true);
    const result = await measureCapability({
      announce: () => new Promise(() => {}),
      confirm,
      timeoutMs: 100,
      ...clock,
    });
    expect(result.verdict).toBe('announced-but-unusable');
    expect(result.announced).toBe(true);
    expect(result.confirmed).toBe(false);
    expect(result.detail).toBe('accepted the request and never settled within 100ms');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('lets an async announce win the race against the deadline', async () => {
    const result = await measureCapability({
      announce: async () => {
        await Promise.resolve();
        await Promise.resolve();
        return 'access';
      },
      confirm: () => true,
      timeoutMs: 100,
      ...fakeClock(),
    });
    expect(result.verdict).toBe('usable');
  });

  it('believes a refusal immediately and calls confirm not at all', async () => {
    const confirm = vi.fn(() => true);
    const result = await measureCapability({
      announce: () => {
        throw Object.assign(new Error('The operation is not supported.'), {
          name: 'NotSupportedError',
        });
      },
      confirm,
      ...fakeClock(),
    });
    expect(result.verdict).toBe('unsupported');
    expect(result.announced).toBe(false);
    expect(result.detail).toBe(
      'refused at the request: NotSupportedError: The operation is not supported.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('treats a rejected promise from announce as a refusal', async () => {
    const result = await measureCapability({
      announce: () => Promise.reject(new Error('nope')),
      confirm: () => true,
      ...fakeClock(),
    });
    expect(result.verdict).toBe('unsupported');
  });

  /**
   * `createMediaKeys()` throwing *is* the measurement — that is the step where
   * the CDM is really loaded. A throw from confirm means announced-but-unusable,
   * never unsupported.
   */
  it('reads a throw from confirm as announced-but-unusable, not unsupported', async () => {
    const result = await measureCapability({
      announce: () => 'access',
      confirm: () => {
        throw new Error('CDM could not be instantiated');
      },
      ...fakeClock(),
    });
    expect(result.verdict).toBe('announced-but-unusable');
    expect(result.announced).toBe(true);
    expect(result.detail).toBe(
      'announced, then failed when used: CDM could not be instantiated',
    );
  });

  it('accepts a confirm that turns true a few reads in', async () => {
    const clock = fakeClock();
    let reads = 0;
    const result = await measureCapability({
      announce: () => undefined,
      confirm: () => ++reads >= 3,
      timeoutMs: 1000,
      pollMs: 50,
      ...clock,
    });
    expect(result.verdict).toBe('usable');
    expect(result.detail).toBe('confirmed after 3 reads');
  });

  it('confirms at least once even with a zero timeout', async () => {
    const confirm = vi.fn(() => true);
    const result = await measureCapability({
      announce: () => undefined,
      confirm,
      timeoutMs: 0,
      ...fakeClock(),
    });
    expect(result.verdict).toBe('usable');
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('awaits an async confirm', async () => {
    const result = await measureCapability({
      announce: () => 'v',
      confirm: async () => true,
      ...fakeClock(),
    });
    expect(result.verdict).toBe('usable');
  });
});

describe('describe (the thrown-value formatter)', () => {
  it('reads an Error with its name', () => {
    expect(
      describeThrown(Object.assign(new Error('not allowed'), { name: 'NotAllowedError' })),
    ).toBe('NotAllowedError: not allowed');
  });

  it('omits a bare `Error` prefix, which adds nothing', () => {
    expect(describeThrown(new Error('boom'))).toBe('boom');
  });

  it('handles everything a webview can throw', () => {
    expect(describeThrown('a string')).toBe('a string');
    expect(describeThrown(null)).toBe('null');
    expect(describeThrown(undefined)).toBe('undefined');
    expect(describeThrown({ code: 4 })).toBe('{"code":4}');
    expect(describeThrown(new Error(''))).toBe('no message');
  });

  it('survives a value that cannot be serialised', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => describeThrown(circular)).not.toThrow();
  });
});
