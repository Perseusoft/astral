// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Local history rows in the address-bar list (#132) with mocked `history_*`
 * and `search_suggest` commands. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: the real database.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { createSearchSuggest, SearchSuggestList, SUGGEST_DEBOUNCE_MS } = await import('./SearchSuggest');
const { setSearchEngine, setSearchSuggestions } = await import('../../store/search-engine');

const ROWS = [
  { url: 'https://docs.rs/serde', title: 'Serde docs', visitCount: 5, lastVisitMs: 1, source: 'history' },
  { url: 'https://rust-lang.org/', title: 'Rust', visitCount: 2, lastVisitMs: 2, source: 'bookmark' },
];

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let searchPicked: string[];
let urlPicked: string[];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

function mount(isPrivate = false) {
  dispose = render(() => {
    const c = createSearchSuggest('t1', () => isPrivate);
    return (
      <>
        <input
          data-field
          onInput={(e) => c.onInput(e.currentTarget.value)}
          onKeyDown={(e) => { c.onKeyDown(e, (s) => searchPicked.push(s), (u) => urlPicked.push(u)); }}
        />
        <SearchSuggestList id="s" controller={c} onPick={(s) => searchPicked.push(s)} onPickUrl={(u) => urlPicked.push(u)} />
      </>
    );
  }, host);
}
const field = () => host.querySelector<HTMLInputElement>('[data-field]')!;
async function type(text: string) {
  field().value = text;
  field().dispatchEvent(new Event('input', { bubbles: true }));
  await wait(10);
}
const key = (k: string, shiftKey = false) =>
  field().dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
const options = () => [...host.querySelectorAll('[role="option"]')];
const selected = () => options().map((o) => o.getAttribute('aria-selected'));

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === 'history_query') return ROWS;
    if (cmd === 'search_suggest') return ['rust lang'];
    return undefined;
  });
  searchPicked = [];
  urlPicked = [];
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

describe('history suggestions in the address bar', () => {
  it('renders history rows before the search rows', async () => {
    mount();
    await type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(calls('history_query')[0]).toEqual(['history_query', { text: 'rust', limit: 6 }]);
    const rows = options();
    expect(rows.length).toBe(3);
    expect(rows[0].getAttribute('data-history-row')).not.toBeNull();
    expect(rows[0].getAttribute('data-source')).toBe('history');
    expect(rows[1].getAttribute('data-source')).toBe('bookmark');
    expect(rows[2].textContent).toBe('rust lang');
    expect(rows[0].textContent).toContain('Serde docs');
    expect(rows[0].textContent).toContain('https://docs.rs/serde');
  });

  it('asks about text that looks like an address, even with search suggestions off', async () => {
    setSearchSuggestions(false);
    mount();
    await type('docs.rs/ser');
    expect(calls('history_query').length).toBe(1);
    expect(calls('search_suggest').length).toBe(0);
    expect(options().length).toBe(2);
  });

  it('arrow keys move across history then search; Enter opens the history URL', async () => {
    mount();
    await type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    key('ArrowDown');
    expect(selected()).toEqual(['true', 'false', 'false']);
    key('ArrowDown');
    key('Enter');
    expect(urlPicked).toEqual(['https://rust-lang.org/']);
    expect(searchPicked).toEqual([]);
    expect(options()).toEqual([]);
  });

  it('Enter on the search row still searches', async () => {
    mount();
    await type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    key('ArrowUp');
    key('Enter');
    expect(searchPicked).toEqual(['rust lang']);
  });

  it('a click on a history row opens its URL', async () => {
    mount();
    await type('rust');
    options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(urlPicked).toEqual(['https://docs.rs/serde']);
  });

  it('Shift+Delete removes a highlighted history row and calls history_remove', async () => {
    mount();
    await type('rust');
    key('ArrowDown');
    key('Delete', true);
    expect(calls('history_remove')).toEqual([['history_remove', { url: 'https://docs.rs/serde' }]]);
    expect(options().length).toBe(1);
    expect(host.textContent).not.toContain('Serde docs');
  });

  it('Shift+Delete leaves a bookmark row alone and plain Delete does nothing', async () => {
    mount();
    await type('rust');
    key('ArrowDown');
    key('Delete'); // plain Delete: the field edits text
    expect(calls('history_remove').length).toBe(0);
    key('ArrowDown');
    key('Delete', true); // a bookmark row
    expect(calls('history_remove').length).toBe(0);
    expect(options().length).toBe(2);
  });

  it('Shift+Backspace removes a highlighted history row too', async () => {
    mount();
    await type('rust');
    key('ArrowDown');
    key('Backspace', true);
    expect(calls('history_remove')).toEqual([['history_remove', { url: 'https://docs.rs/serde' }]]);
    key('Backspace'); // plain Backspace edits the text
    expect(calls('history_remove').length).toBe(1);
  });

  it('keeps the highlight across a reply that still has the highlighted row', async () => {
    mount();
    await type('rust');
    key('ArrowDown');
    key('ArrowDown');
    expect(selected()).toEqual(['false', 'true']);
    // A new reply with the rows in another order: the same URL stays highlighted.
    invoke.mockImplementation(async (cmd: string) => (cmd === 'history_query' ? [ROWS[1], ROWS[0]] : undefined));
    await type('rust l');
    expect(selected()).toEqual(['true', 'false']);
  });

  it('drops the highlight when its row is gone from the reply', async () => {
    mount();
    await type('rust');
    key('ArrowDown');
    invoke.mockImplementation(async (cmd: string) => (cmd === 'history_query' ? [ROWS[1]] : undefined));
    await type('rust l');
    expect(selected()).toEqual(['false']);
  });

  it('falls back to the host for a row with an empty title', async () => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === 'history_query'
        ? [{ url: 'https://docs.rs/serde', title: '', visitCount: 1, lastVisitMs: 1, source: 'history' }]
        : undefined);
    mount();
    await type('docs');
    expect(options()[0].textContent).toContain('docs.rs');
    expect(options()[0].querySelector('span')?.textContent).toBe('docs.rs');
  });

  it('keeps the search chips in a group inside the listbox', async () => {
    mount();
    await type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    const group = host.querySelector('[role="listbox"] > [role="group"]');
    expect(group?.getAttribute('aria-label')).toBeTruthy();
    expect(group?.querySelectorAll('[role="option"]').length).toBe(1);
  });

  it('asks nothing in an ephemeral panel', async () => {
    mount(true);
    await type('rust');
    await wait(SUGGEST_DEBOUNCE_MS + 50);
    expect(calls('history_query').length).toBe(0);
    expect(options()).toEqual([]);
  });

  it('ignores a stale answer', async () => {
    let release: (v: unknown) => void = () => {};
    invoke.mockImplementation((cmd: string) =>
      cmd === 'history_query'
        ? calls('history_query').length === 1
          ? new Promise((r) => { release = r; })
          : Promise.resolve([ROWS[1]])
        : Promise.resolve([]));
    mount();
    await type('ru');
    await type('rust');
    release(ROWS);
    await wait(10);
    expect(options().length).toBe(1);
    expect(options()[0].getAttribute('data-source')).toBe('bookmark');
  });

  it('clears the rows when the field is emptied', async () => {
    mount();
    await type('rust');
    expect(options().length).toBe(2);
    await type('');
    expect(options()).toEqual([]);
  });
});
