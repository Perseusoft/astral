import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOADING_GRACE_MS,
  LOADING_MIN_VISIBLE_MS,
  createVisibilityGate,
} from './deferred-visibility';

/**
 * These assertions are the "do not flash" requirement written down.
 *
 * The numbers come from the exported constants rather than being repeated, so
 * tuning them stays a one-line change — but the *relationships* are pinned
 * below, because those are the part that can silently stop being true: a grace
 * that drops under 200ms re-introduces the flash this module exists to prevent.
 *
 * The gate is exercised directly rather than through `createDeferredVisibility`
 * because Vitest resolves `solid-js` to its SSR build here, where `createEffect`
 * never runs. A test that appeared to pass through the reactive wrapper would
 * be asserting on a machine that was never started.
 */
function harness() {
  let visible = false;
  const gate = createVisibilityGate((v) => {
    visible = v;
  });
  return { gate, isVisible: () => visible };
}

describe('loading timings', () => {
  it('waits longer than the 200ms an instant answer takes', () => {
    expect(LOADING_GRACE_MS).toBeGreaterThan(200);
  });

  it('stays under the ~1s where silence starts reading as a hang', () => {
    expect(LOADING_GRACE_MS).toBeLessThan(1000);
  });

  it('stays up long enough to be perceived as a state, not a flicker', () => {
    expect(LOADING_MIN_VISIBLE_MS).toBeGreaterThanOrEqual(300);
  });

  it('bounds the delay it can add to a fast answer', () => {
    expect(LOADING_GRACE_MS + LOADING_MIN_VISIBLE_MS).toBeLessThanOrEqual(1000);
  });
});

describe('createVisibilityGate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows nothing at all for work that finishes inside the grace', () => {
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(200);
    expect(h.isVisible()).toBe(false);
    h.gate.set(false);
    vi.advanceTimersByTime(5_000);
    // The whole point: a 200ms answer never put a loading screen on screen,
    // not even one frame of one after the fact.
    expect(h.isVisible()).toBe(false);
    h.gate.dispose();
  });

  it('appears once work outlives the grace', () => {
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS - 1);
    expect(h.isVisible()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(h.isVisible()).toBe(true);
    h.gate.dispose();
  });

  it('holds the minimum once it is up, then leaves', () => {
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS);
    expect(h.isVisible()).toBe(true);

    h.gate.set(false);
    vi.advanceTimersByTime(LOADING_MIN_VISIBLE_MS - 1);
    expect(h.isVisible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(h.isVisible()).toBe(false);
    h.gate.dispose();
  });

  it('leaves immediately when the minimum has already elapsed', () => {
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS + LOADING_MIN_VISIBLE_MS + 500);
    expect(h.isVisible()).toBe(true);
    h.gate.set(false);
    expect(h.isVisible()).toBe(false);
    h.gate.dispose();
  });

  it('absorbs a blip through idle without tearing itself off screen', () => {
    // The real hazard: a status machine that touches 'idle' for a tick between
    // two phases of one turn. Without this the surface would strobe mid-turn.
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS);
    expect(h.isVisible()).toBe(true);

    h.gate.set(false);
    vi.advanceTimersByTime(50);
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_MIN_VISIBLE_MS);
    expect(h.isVisible()).toBe(true);
    h.gate.dispose();
  });

  it('restarts the grace from the second rising edge, not the first', () => {
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(100);
    h.gate.set(false);
    vi.advanceTimersByTime(100);
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS - 1);
    expect(h.isVisible()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(h.isVisible()).toBe(true);
    h.gate.dispose();
  });

  it('ignores a repeated claim that work is still running', () => {
    // A reactive source can re-fire with the same value; the grace must not
    // restart every time it does, or a surface would never appear at all.
    const h = harness();
    h.gate.set(true);
    vi.advanceTimersByTime(LOADING_GRACE_MS - 10);
    h.gate.set(true);
    h.gate.set(true);
    vi.advanceTimersByTime(10);
    expect(h.isVisible()).toBe(true);
    h.gate.dispose();
  });

  it('drops its timers when the owner unmounts mid-turn', () => {
    const h = harness();
    h.gate.set(true);
    h.gate.dispose();
    vi.advanceTimersByTime(10_000);
    expect(h.isVisible()).toBe(false);
  });
});
