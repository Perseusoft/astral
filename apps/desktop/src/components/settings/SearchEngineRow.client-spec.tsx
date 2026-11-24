// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The search engine setting: the default, the choice, and that it persists.
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: SearchEngineRow } = await import('./SearchEngineRow');
const store = await import('../../store/search-engine');
const { DEFAULT_SEARCH_ENGINE } = await import('../../lib/search-engines');
const { normalizeUserUrl } = await import('../../store/browser');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  store.setSearchEngine(DEFAULT_SEARCH_ENGINE);
  store.setSearchSuggestions(false);
  localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <SearchEngineRow />, host);
});
afterEach(() => {
  dispose?.();
  host.remove();
  document.body.innerHTML = '';
});

const select = () => host.querySelector<HTMLSelectElement>('[data-search-engine-select]')!;
const toggle = () => host.querySelector<HTMLInputElement>('[data-search-suggestions-toggle]')!;

describe('search engine setting', () => {
  it('defaults to DuckDuckGo with suggestions off', () => {
    expect(select().value).toBe(DEFAULT_SEARCH_ENGINE);
    expect(toggle().checked).toBe(false);
    expect(normalizeUserUrl('hello world')).toBe(store.searchUrlFor('hello world'));
    expect(normalizeUserUrl('')).toBe(store.searchHome());
  });

  it('a new tab (Cmd+T) and a panel with no URL open the engine home, not Google', async () => {
    const { dataStore } = await import('../../store/data');
    const id = dataStore.spawnBrowserPanel();
    expect(dataStore.panels.find((p) => p.id === id)?.browserUrl).toBe(store.searchHome());
    store.setSearchEngine('qwant');
    const id2 = dataStore.spawnBrowserPanel();
    expect(dataStore.panels.find((p) => p.id === id2)?.browserUrl).toBe('https://www.qwant.com/');
  });

  it('lists the engines by name', () => {
    expect([...select().options].map((o) => o.textContent)).toEqual([
      'DuckDuckGo', 'Google', 'Wikipedia', 'Ecosia', 'Qwant', 'Bing', 'YouTube', 'MDN',
    ]);
  });

  it('choosing an engine changes the search URL and is persisted', () => {
    select().value = 'bing';
    select().dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.searchEngine()).toBe('bing');
    expect(localStorage.getItem('astral:search-engine')).toBe('bing');
    expect(normalizeUserUrl('rust')).toBe('https://www.bing.com/search?q=rust');
    // A typed address is not a search.
    expect(normalizeUserUrl('example.com')).toBe('https://example.com');
  });

  it('the suggestions switch persists, and a stored garbage engine reads as the default', () => {
    toggle().checked = true;
    toggle().dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.searchSuggestions()).toBe(true);
    expect(localStorage.getItem('astral:search-suggestions')).toBe('on');
    toggle().checked = false;
    toggle().dispatchEvent(new Event('change', { bubbles: true }));
    expect(localStorage.getItem('astral:search-suggestions')).toBe('off');
    localStorage.setItem('astral:search-engine', 'not-an-engine');
    store.setSearchEngine(localStorage.getItem('astral:search-engine')!);
    expect(store.searchEngine()).toBe(DEFAULT_SEARCH_ENGINE);
  });
});
