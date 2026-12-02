// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The address-bar suggestion list with a mocked `search_suggest`: off by
 * default, debounced, never asked in a private tab, and driven from the field
 * with the keyboard. Runs only under `apps/desktop/vitest.solid.config.ts`.
 * Not proven here: a real answer from an engine.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { createSearchSuggest, SearchSuggestList, SUGGEST_DEBOUNCE_MS } = await import('./SearchSuggest');
const { setSearchEngine, setSearchSuggestions } = await import('../../store/search-engine');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let picked: string[];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mount(isPrivate = false) {
  dispose = render(() => {
    const c = createSearchSuggest('t1', () => isPrivate);
    const pick = (s: string) => picked.push(s);
    return (
      <>
        <input
          data-field
          onFocus={(e) => c.onFocus(e.currentTarget.value)}
          onInput={(e) => c.onInput(e.currentTarget.value)}
          onKeyDown={(e) => { c.onKeyDown(e, pick); }}
        />
        <SearchSuggestList id="s" controller={c} onPick={pick} />
      </>
    );
  }, host);
}
const field = () => host.querySelector<HTMLInputElement>('[data-field]')!;
function type(text: string) {
  field().value = text;
  field().dispatchEvent(new Event('input', { bubbles: true }));
}
const key = (k: string) => field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const searchCalls = () => invoke.mock.calls.filter((c) => c[0] === 'search_suggest');
const options = () => [...host.querySelectorAll('[role="option"]')].map((o) => o.textContent);

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === 'history_query' ? [] : ['rust lang', 'rustup', 'rust book']));
  picked = [];
  setSearchEngine('duckduckgo');
  setSearchSuggestions(true);
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  document.body.innerHTML = '';
});

describe('search suggestions in the address bar', () => {
  it('asks nothing while the setting is off (the default)', async () => {
    setSearchSuggestions(false);
    mount();
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(searchCalls()).toEqual([]);
    expect(options()).toEqual([]);
  });

  it('debounces: one call for a burst of typing, with the final text', async () => {
    mount();
    type('r'); type('ru'); type('rus'); type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(searchCalls().length).toBe(1);
    expect(invoke).toHaveBeenCalledWith('search_suggest', { tabId: 't1', engine: 'duckduckgo', lang: 'en', query: 'rust' });
    expect(options()).toEqual(['rust lang', 'rustup', 'rust book']);
  });

  it('never asks in a private tab', async () => {
    mount(true);
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(searchCalls()).toEqual([]);
    expect(options()).toEqual([]);
  });

  it('never asks for an address, or for an engine without suggestions', async () => {
    mount();
    type('example.com/path');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    setSearchEngine('bing');
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(searchCalls()).toEqual([]);
  });

  it('shows nothing when the call fails', async () => {
    invoke.mockRejectedValue('timeout');
    mount();
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(options()).toEqual([]);
  });

  it('Down/Up move the highlight, Enter picks it, Escape closes', async () => {
    mount();
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    key('ArrowDown');
    key('ArrowDown');
    const selected = () => [...host.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('aria-selected'));
    expect(selected()).toEqual(['false', 'true', 'false']);
    key('ArrowUp');
    expect(selected()).toEqual(['true', 'false', 'false']);
    key('ArrowUp'); // wraps to the last
    expect(selected()).toEqual(['false', 'false', 'true']);
    key('Enter');
    expect(picked).toEqual(['rust book']);
    expect(options()).toEqual([]);

    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(options().length).toBe(3);
    key('Escape');
    expect(options()).toEqual([]);
    expect(picked).toEqual(['rust book']);
  });

  it('Enter with nothing highlighted is left to the field (searches the typed text)', async () => {
    mount();
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(picked).toEqual([]);
  });

  it('a click on a suggestion picks it', async () => {
    mount();
    type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    host.querySelectorAll('[role="option"]')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(picked).toEqual(['rustup']);
  });
});

describe('recent pages on focus (#155)', () => {
  const row = (url: string, title: string) => ({ url, title, visitCount: 3, lastVisitMs: 1, source: 'history' as const });
  const recentRows = [row('https://current.test/', 'Current'), row('https://a.test/', 'Alpha'), row('https://b.test/', 'Beta')];
  const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

  beforeEach(() => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'history_recent') return recentRows;
      if (cmd === 'history_query') return [row('https://beta.test/', 'Beta match')];
      return [];
    });
  });
  const focusWith = async (url: string) => {
    field().value = url;
    field().dispatchEvent(new FocusEvent('focus'));
    await wait(10);
  };

  it('shows the recent rows without the current page, under a header', async () => {
    mount();
    await focusWith('https://current.test');
    expect(calls('history_recent')[0][1]).toEqual({ limit: 10 });
    expect(options()).toEqual(['Alphahttps://a.test/', 'Betahttps://b.test/']);
    expect(host.querySelector('[data-recent-header]')?.textContent).toBe('Recent');
    expect(searchCalls()).toEqual([]);
  });

  it('typing switches to the filtered rows', async () => {
    mount();
    await focusWith('https://current.test/');
    type('beta');
    await wait(10);
    expect(options()).toEqual(['Beta matchhttps://beta.test/']);
    expect(host.querySelector('[data-recent-header]')).toBeNull();
  });

  it('Escape closes the list', async () => {
    mount();
    await focusWith('https://current.test/');
    expect(options().length).toBe(2);
    key('Escape');
    expect(options()).toEqual([]);
  });

  it('a programmatic URL change does not open the list', async () => {
    mount();
    field().value = 'https://elsewhere.test/';
    await wait(10);
    expect(calls('history_recent')).toEqual([]);
    expect(options()).toEqual([]);
  });

  it('makes no call in a private profile', async () => {
    mount(true);
    await focusWith('https://current.test/');
    expect(calls('history_recent')).toEqual([]);
    expect(options()).toEqual([]);
  });
});
