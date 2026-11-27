// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { Show } = await import('solid-js');

/**
 * The find strip and the shortcut bridge, rendered for real with mocked
 * `browser_find*` commands. Runs only under `apps/desktop/vitest.solid.config.ts`.
 * Not proven here: that a real page highlights, or that the native menu fires.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return Promise.resolve(() => handlers.delete(name));
  },
}));

const { FindStrip } = await import('./FindStrip');
const find = await import('../../store/browser-find');
const { dataStore } = await import('../../store/data');
const { resetZoomFocus } = await import('../../store/browser-zoom');

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const calls = (name: string) => invoke.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

const match = (index: number, before: string, hit: string, after: string, y = index / 10) =>
  ({ index, snippet: { before, match: hit, after }, y });
const RESULT = {
  count: 3, current: 0, truncated: false, highlight: true,
  matches: [match(0, 'the ', 'cat', ' sat'), match(1, 'a ', 'cat', ' ran'), match(2, 'big ', 'cat', '')],
};

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let uninstall: (() => void) | undefined;
let findResult: object = RESULT;
let move = { count: 3, current: 1, y: 0.1 };

function panels() {
  vi.spyOn(dataStore, 'panels', 'get').mockReturnValue(
    [{ id: 'p1', kind: 'browser', minimized: false, zIndex: 1 }] as never);
}
const shortcut = (action: string) => handlers.get('browser:find-shortcut')!({ payload: { action } });
const input = () => host.querySelector<HTMLInputElement>('[data-find-input]')!;
async function typeQuery(q: string) {
  input().value = q;
  input().dispatchEvent(new InputEvent('input', { bubbles: true }));
  await flush(220);
}
const key = (el: Element, k: string, o: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));

beforeEach(async () => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    // A fresh object per call, like JSON over IPC: the store mutates what it is given.
    if (cmd === 'browser_find') return structuredClone(findResult);
    if (cmd === 'browser_find_go') return { ...move };
    return undefined;
  });
  findResult = RESULT;
  move = { count: 3, current: 1, y: 0.1 };
  resetZoomFocus();
  find.resetFindGuard();
  panels();
  uninstall = find.installBrowserFindBridge();
  host = document.createElement('div');
  host.setAttribute('data-browser-panel', 'p1');
  document.body.appendChild(host);
  dispose = render(() => (
    <Show when={find.isFindOpen('p1')}><FindStrip panelId="p1" /></Show>
  ), host);
});
afterEach(() => {
  find.closeFind('p1');
  find.forgetTabFind('p1');
  dispose?.();
  uninstall?.();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('FindStrip', () => {
  it('opens on the shortcut event, with the query focused and selected', async () => {
    expect(host.querySelector('[data-find-strip]')).toBeNull();
    shortcut('open');
    await flush();
    expect(host.querySelector('[data-find-strip]')).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(find.isFindOpen('p1')).toBe(true);
  });

  it('does nothing when there is no browser panel', async () => {
    vi.spyOn(dataStore, 'panels', 'get').mockReturnValue([] as never);
    shortcut('open');
    await flush();
    expect(host.querySelector('[data-find-strip]')).toBeNull();
  });

  it('searches after a pause and renders rows with the snippet parts and a counter', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    expect(calls('browser_find')).toEqual([{ tabId: 'p1', query: 'cat', options: { matchCase: false, wholeWord: false } }]);
    const rows = host.querySelectorAll('[data-find-row]');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.querySelector('[data-find-before]')!.textContent).toBe('the ');
    expect(rows[0]!.querySelector('[data-find-match]')!.textContent).toBe('cat');
    expect(rows[0]!.querySelector('[data-find-after]')!.textContent).toBe(' sat');
    expect(rows[0]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[data-find-counter]')!.textContent).toBe('1 of 3');
    expect(host.querySelector('[data-find-counter]')!.getAttribute('aria-live')).toBe('polite');
  });

  it('debounces: typing fast sends one search', async () => {
    shortcut('open');
    await flush();
    for (const q of ['c', 'ca', 'cat']) {
      input().value = q;
      input().dispatchEvent(new InputEvent('input', { bubbles: true }));
      await flush(30);
    }
    await flush(220);
    expect(calls('browser_find')).toHaveLength(1);
  });

  it('Enter goes next and Shift+Enter goes previous', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    key(input(), 'Enter');
    await flush();
    expect(calls('browser_find_go')).toEqual([{ tabId: 'p1', target: 'next' }]);
    expect(host.querySelector('[data-find-counter]')!.textContent).toBe('2 of 3');
    key(input(), 'Enter', { shiftKey: true });
    await flush();
    expect(calls('browser_find_go')[1]).toEqual({ tabId: 'p1', target: 'prev' });
  });

  it('arrow keys step through the matches without wrapping', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    key(input(), 'ArrowUp');
    await flush();
    expect(calls('browser_find_go')).toEqual([]); // already on the first
    key(input(), 'ArrowDown');
    await flush();
    expect(calls('browser_find_go')).toEqual([{ tabId: 'p1', target: 1 }]);
  });

  it('a row click goes to that match', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    host.querySelector<HTMLButtonElement>('[data-find-row="2"]')!.click();
    await flush();
    expect(calls('browser_find_go')).toEqual([{ tabId: 'p1', target: 2 }]);
  });

  it('Cmd+G and Shift+Cmd+G move while the strip is open, from the menu and with the input blurred', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    input().blur();
    shortcut('next');
    await flush();
    expect(calls('browser_find_go')).toEqual([{ tabId: 'p1', target: 'next' }]);
    find.resetFindGuard();
    shortcut('prev');
    await flush();
    expect(calls('browser_find_go')[1]).toEqual({ tabId: 'p1', target: 'prev' });
  });

  it('Next is ignored while the strip is closed', async () => {
    shortcut('next');
    await flush();
    expect(calls('browser_find_go')).toEqual([]);
  });

  it('Esc clears the highlights, closes and returns focus to the panel', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    key(input(), 'Escape');
    await flush();
    expect(calls('browser_find_clear')).toEqual([{ tabId: 'p1' }]);
    expect(host.querySelector('[data-find-strip]')).toBeNull();
    expect(find.isFindOpen('p1')).toBe(false);
    expect(document.activeElement).toBe(host);
  });

  it('shows a last row when the matches are truncated', async () => {
    findResult = { ...RESULT, count: 812, truncated: true };
    shortcut('open');
    await flush();
    await typeQuery('cat');
    const row = host.querySelector('[data-find-truncated]')!;
    expect(row.textContent).toContain('812');
    expect(row.textContent).toContain('Refine');
  });

  it('shows a calm empty state with no matches', async () => {
    findResult = { count: 0, current: -1, matches: [], truncated: false, highlight: true };
    shortcut('open');
    await flush();
    await typeQuery('zzz');
    expect(host.querySelector('[data-find-counter]')!.textContent).toBe('No matches');
    expect(host.querySelector('[data-find-empty]')).not.toBeNull();
    expect(host.querySelectorAll('[data-find-row]')).toHaveLength(0);
  });

  it('hints when only the current match is highlighted', async () => {
    findResult = { ...RESULT, highlight: false };
    shortcut('open');
    await flush();
    await typeQuery('cat');
    expect(host.querySelector('[data-find-hint]')).not.toBeNull();
  });

  it('toggling match case searches again with the option', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    host.querySelector<HTMLButtonElement>('[data-find-case]')!.click();
    await flush();
    expect(calls('browser_find')[1]).toEqual({ tabId: 'p1', query: 'cat', options: { matchCase: true, wholeWord: false } });
    expect(host.querySelector('[data-find-case]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('searches again when the page finishes loading while open', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    handlers.get('browser:page-loaded')!({ payload: { tab_id: 'p1', url: 'https://example.com/' } });
    await flush();
    expect(calls('browser_find')).toHaveLength(2);
    handlers.get('browser:page-loaded')!({ payload: { tab_id: 'other', url: 'https://example.com/' } });
    await flush();
    expect(calls('browser_find')).toHaveLength(2);
  });

  it('a second Cmd+F refocuses and selects the query', async () => {
    shortcut('open');
    await flush();
    await typeQuery('cat');
    input().blur();
    find.resetFindGuard();
    shortcut('open');
    await flush();
    expect(document.activeElement).toBe(input());
  });
});
