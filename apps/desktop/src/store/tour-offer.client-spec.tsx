// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { createRoot } = await import('solid-js');

/** Runs only under `apps/desktop/vitest.solid.config.ts`. */
const start = vi.fn();
let seen = false;
vi.mock('./tour', () => ({
  tourSeen: () => seen,
  tourStore: { get active() { return false; }, start: (o: unknown) => start(o) },
}));

let dispose: (() => void) | undefined;
async function load(hidden: boolean) {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  if (hidden) localStorage.setItem('astral:welcome-hidden:v1', '1');
  const { welcomeStore } = await import('./welcome');
  const { createTourOffer } = await import('./tour-offer');
  createRoot((d) => { dispose = d; createTourOffer(); });
  return welcomeStore;
}

beforeEach(() => { vi.useFakeTimers(); start.mockClear(); seen = false; });
afterEach(() => { dispose?.(); vi.useRealTimers(); });

describe('createTourOffer', () => {
  it('offers the tour once at startup when the welcome is hidden and the tour is unseen', async () => {
    await load(true);
    vi.advanceTimersByTime(449);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith({ offered: true });
  });

  it('does not offer it at startup when the tour was seen', async () => {
    seen = true;
    await load(true);
    vi.advanceTimersByTime(1000);
    expect(start).not.toHaveBeenCalled();
  });

  it('does not offer it at startup while the welcome is open, only after it closes', async () => {
    const welcome = await load(false);
    vi.advanceTimersByTime(1000);
    expect(start).not.toHaveBeenCalled();
    welcome.dismiss();
    await Promise.resolve();
    vi.advanceTimersByTime(450);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('offers it only once per launch', async () => {
    const welcome = await load(true);
    vi.advanceTimersByTime(450);
    welcome.show();
    welcome.dismiss();
    await Promise.resolve();
    vi.advanceTimersByTime(1000);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
