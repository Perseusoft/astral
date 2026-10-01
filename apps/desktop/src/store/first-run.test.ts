import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_RUN_KEY, introductionDone, markIntroductionDone, shouldIntroduce } from './first-run';

/**
 * The gate, not the fetch.
 *
 * What has to be true about the first run is not "the request succeeds" — it is
 * that the request is never made twice, is never made over somebody's restored
 * workspace, and that failing leaves the next launch able to try. Those are three
 * boolean decisions and they are worth asserting without a network.
 */

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  });
  return data;
}

beforeEach(() => { stubStorage(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('whether to introduce Astral with Astral', () => {
  it('does it on a fresh install with an empty canvas', () => {
    expect(shouldIntroduce({ done: false, panelCount: 0 })).toBe(true);
  });

  it('never does it twice', () => {
    expect(shouldIntroduce({ done: true, panelCount: 0 })).toBe(false);
  });

  it('never drops a panel onto a restored workspace', () => {
    // The flag is unset after a failed first attempt, which is exactly when this
    // guard earns its keep: by the next launch the user may have panels of their
    // own, and the canvas is then theirs.
    expect(shouldIntroduce({ done: false, panelCount: 3 })).toBe(false);
  });
});

describe('remembering that it happened', () => {
  it('is not done before it has been done', () => {
    expect(introductionDone()).toBe(false);
  });

  it('writes a durable flag, not a session one', () => {
    const data = stubStorage();
    markIntroductionDone();
    expect(data.get(FIRST_RUN_KEY)).toBe('1');
  });

  it('reads an existing flag', () => {
    stubStorage({ [FIRST_RUN_KEY]: '1' });
    expect(introductionDone()).toBe(true);
  });

  it('counts as done when there is no storage to remember it in', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => {},
    });
    // An introduction that cannot be remembered would otherwise fetch and spawn
    // a panel on every single launch.
    expect(introductionDone()).toBe(true);
  });
});
