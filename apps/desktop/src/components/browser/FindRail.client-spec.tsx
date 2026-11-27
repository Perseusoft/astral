// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/** The match rail beside the page, with mocked commands. Runs under `vitest.solid.config.ts`. */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { FindRail } = await import('./FindRail');
const find = await import('../../store/browser-find');

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let result: object;

const m = (index: number, y: number) => ({ index, y, snippet: { before: '', match: 'x', after: '' } });

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === 'browser_find' ? result : { count: 3, current: 2, y: 0.9 }));
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  find.closeFind('r1');
  find.forgetTabFind('r1');
  dispose?.();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
  document.body.innerHTML = '';
});

async function open(r: object) {
  result = r;
  find.openFind('r1');
  find.setFindQuery('r1', 'x');
  await flush(220);
  dispose = render(() => <FindRail panelId="r1" />, host);
  await flush();
}

describe('FindRail', () => {
  it('draws a tick per match at its y and emphasises the current one', async () => {
    await open({ count: 3, current: 1, truncated: false, highlight: true, matches: [m(0, 0.1), m(1, 0.5), m(2, 0.9)] });
    const ticks = host.querySelectorAll<HTMLElement>('[data-find-tick]');
    expect([...ticks].map((t) => t.style.top)).toEqual(['20px', '100px', '180px']);
    expect(host.querySelector('[data-find-tick][data-current]')!.getAttribute('data-find-tick')).toBe('1');
  });

  it('merges ticks that fall on the same pixel', async () => {
    const many = Array.from({ length: 400 }, (_, i) => m(i, 0.3 + i * 0.000001));
    await open({ count: 400, current: 0, truncated: false, highlight: true, matches: [...many, m(400, 0.8)] });
    const ticks = host.querySelectorAll('[data-find-tick]');
    expect(ticks).toHaveLength(2);
    expect(ticks[0]!.getAttribute('data-merged')).toBe('400');
  });

  it('a click on a tick goes to that match', async () => {
    await open({ count: 3, current: 0, truncated: false, highlight: true, matches: [m(0, 0.1), m(1, 0.5), m(2, 0.9)] });
    host.querySelector<HTMLButtonElement>('[data-find-tick="2"]')!.click();
    await flush();
    expect(invoke).toHaveBeenCalledWith('browser_find_go', { tabId: 'r1', target: 2 });
  });
});
