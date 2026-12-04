// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The tab window's chrome bar (#165), rendered for real with every `invoke`
 * watched. Pins: it shows what `tabwin_info` and `tabwin:state` say (address,
 * shared indicator, agent banner, tab strip); its buttons send the commands of
 * the contract; find and zoom shortcuts reach `browser_find*` and
 * `browser_tab_set_zoom`; the measured bar height goes to
 * `tabwin_set_chrome_height`; the address is re-read every second while the
 * window is visible.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
let onState: ((e: { payload: unknown }) => void) | undefined;
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    if (name === 'tabwin:state') onState = cb;
    return () => {};
  }),
}));

const { default: TabwinApp } = await import('./TabwinApp');
const { setLanguage } = await import('../store/language');
import type { TabWinState, TabWinTab } from './types';

const tab = (over: Partial<TabWinTab> = {}): TabWinTab => ({
  tabId: 'panel-a',
  title: 'Example',
  url: 'https://example.com/',
  active: true,
  shared: false,
  openedByAgent: false,
  ...over,
});

const detached = (over: Partial<TabWinState> = {}): TabWinState => ({
  windowLabel: 'astral-tabwin-1',
  kind: 'detached',
  title: 'Example',
  client: null,
  project: null,
  chromeHeight: 48,
  activeTabId: 'panel-a',
  tabs: [tab()],
  agents: [],
  developerMode: true,
  ...over,
});

const agent = (over: Partial<TabWinState> = {}): TabWinState =>
  detached({
    windowLabel: 'astral-agentwin-claude-code-astral',
    kind: 'agent',
    title: 'Claude Code · astral',
    client: 'Claude Code',
    project: 'astral',
    chromeHeight: 84,
    activeTabId: 'panel-mcp-1',
    tabs: [
      tab({ tabId: 'panel-mcp-1', title: 'App 3000', url: 'http://localhost:3000/', shared: true, openedByAgent: true }),
      tab({ tabId: 'panel-mcp-2', title: '', url: 'http://localhost:3001/', active: false, shared: true, openedByAgent: true }),
    ],
    ...over,
  });

let current: TabWinState;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let barHeight = 48;

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const settle = async (ms = 0) => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, ms));
};

async function mount(state: TabWinState): Promise<void> {
  current = state;
  dispose = render(() => <TabwinApp />, host);
  await settle();
}

function key(init: KeyboardEventInit): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
}

beforeEach(() => {
  setLanguage('en');
  onState = undefined;
  handlers.clear();
  barHeight = 48;
  localStorage.clear();
  invoke.mockReset();
  invoke.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case 'tabwin_info':
        return Promise.resolve(current);
      case 'browser_tab_set_zoom':
        return Promise.resolve(args!.factor);
      case 'browser_find':
        return Promise.resolve({ count: 3, current: 0, matches: [], truncated: false, highlight: true });
      case 'browser_find_go':
        return Promise.resolve({ count: 3, current: 1, y: 0.2 });
      default:
        return Promise.resolve(null);
    }
  });
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const r = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: barHeight, width: 800, height: barHeight };
    return { ...r, toJSON: () => r } as DOMRect;
  };
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  vi.useRealTimers();
});

describe('a detached window', () => {
  it('shows the address, no banner and no tab strip', async () => {
    await mount(detached());
    expect(q<HTMLInputElement>('[data-tabwin-address]')!.value).toBe('https://example.com/');
    expect(q('[data-tabwin-banner]')).toBeNull();
    expect(q('[data-tabwin-tabs]')).toBeNull();
  });

  it('Return to canvas calls browser_attach with the tab', async () => {
    await mount(detached());
    q<HTMLButtonElement>('[data-tabwin-return]')!.click();
    expect(calls('browser_attach')).toEqual([['browser_attach', { tabId: 'panel-a' }]]);
  });

  it('back, forward and reload send tabwin_nav for the active tab', async () => {
    await mount(detached());
    q<HTMLButtonElement>('[data-tabwin-back]')!.click();
    q<HTMLButtonElement>('[data-tabwin-forward]')!.click();
    q<HTMLButtonElement>('[data-tabwin-reload]')!.click();
    expect(calls('tabwin_nav').map((c) => c[1])).toEqual([
      { tabId: 'panel-a', action: 'back', url: undefined },
      { tabId: 'panel-a', action: 'forward', url: undefined },
      { tabId: 'panel-a', action: 'reload', url: undefined },
    ]);
  });

  it('Enter in the address navigates to a typed host, as https', async () => {
    await mount(detached());
    const input = q<HTMLInputElement>('[data-tabwin-address]')!;
    input.value = 'astrallab.dev/docs';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(calls('tabwin_nav').at(-1)![1]).toEqual({ tabId: 'panel-a', action: 'navigate', url: 'https://astrallab.dev/docs' });
  });

  it('Escape drops the edit and shows the page address again', async () => {
    await mount(detached());
    const input = q<HTMLInputElement>('[data-tabwin-address]')!;
    input.value = 'half typed';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(input.value).toBe('https://example.com/');
    expect(calls('tabwin_nav')).toEqual([]);
  });
});

describe('the shared-with-AI indicator', () => {
  it('is always drawn, off or on, and the switch sends tabwin_set_shared', async () => {
    await mount(detached());
    const share = () => q<HTMLButtonElement>('[data-tabwin-share]')!;
    expect(share().getAttribute('data-shared')).toBe('false');
    expect(share().textContent).toContain('Not shared with AI');
    share().click();
    expect(calls('tabwin_set_shared')).toEqual([['tabwin_set_shared', { tabId: 'panel-a', shared: true }]]);

    onState!({ payload: detached({ tabs: [tab({ shared: true })] }) });
    await settle();
    expect(share().getAttribute('data-shared')).toBe('true');
    expect(share().textContent).toContain('Shared with AI');
    share().click();
    expect(calls('tabwin_set_shared').at(-1)![1]).toEqual({ tabId: 'panel-a', shared: false });
  });
});

describe('an agent window', () => {
  it('names the agent and its project in the banner and lists its tabs', async () => {
    await mount(agent());
    expect(q('[data-tabwin-banner]')!.textContent).toBe('Claude Code is testing astral in this window');
    expect(q('[data-tabwin-return]')).toBeNull();
    const tabs = [...host.querySelectorAll<HTMLElement>('[data-tabwin-tab]')];
    expect(tabs.map((t) => t.getAttribute('data-tabwin-tab'))).toEqual(['panel-mcp-1', 'panel-mcp-2']);
    expect(tabs[0]!.textContent).toContain('App 3000');
    // An untitled tab falls back to its address.
    expect(tabs[1]!.textContent).toContain('http://localhost:3001/');
    expect(q('[data-tabwin-share]')!.getAttribute('data-shared')).toBe('true');
  });

  it('says it without a project when there is none', async () => {
    await mount(agent({ project: null }));
    expect(q('[data-tabwin-banner]')!.textContent).toBe('Claude Code is testing in this window');
  });

  it('clicking a tab activates it and its × closes it', async () => {
    await mount(agent());
    q<HTMLButtonElement>('[data-tabwin-tab="panel-mcp-2"] [role="tab"]')!.click();
    expect(calls('tabwin_activate_tab')).toEqual([['tabwin_activate_tab', { tabId: 'panel-mcp-2' }]]);
    q<HTMLButtonElement>('[data-tabwin-close="panel-mcp-1"]')!.click();
    expect(calls('tabwin_close_tab')).toEqual([['tabwin_close_tab', { tabId: 'panel-mcp-1' }]]);
  });

  it('follows a tabwin:state event to another active tab', async () => {
    await mount(agent());
    const next = agent();
    next.tabs = [{ ...next.tabs[0]!, active: false }, { ...next.tabs[1]!, active: true, title: 'App 3001' }];
    onState!({ payload: next });
    await settle();
    expect(q<HTMLInputElement>('[data-tabwin-address]')!.value).toBe('http://localhost:3001/');
    expect(q('[data-tabwin-tab="panel-mcp-2"]')!.getAttribute('data-active')).toBe('true');
  });
});

describe('find in page', () => {
  it('Cmd+F opens it, typing searches after a pause, Enter goes to the next match, Escape clears', async () => {
    await mount(detached());
    expect(q('[data-tabwin-find]')).toBeNull();
    key({ key: 'f', metaKey: true });
    await settle();
    const input = q<HTMLInputElement>('[data-tabwin-find-input]')!;
    input.value = 'needle';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(60);
    await settle(60);
    expect(calls('browser_find').at(-1)![1]).toMatchObject({ tabId: 'panel-a', query: 'needle' });
    expect(q('[data-tabwin-find-count]')!.textContent).toBe('1 of 3');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(calls('browser_find_go')).toEqual([['browser_find_go', { tabId: 'panel-a', target: 'next' }]]);
    expect(q('[data-tabwin-find-count]')!.textContent).toBe('2 of 3');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(calls('browser_find_clear')).toEqual([['browser_find_clear', { tabId: 'panel-a' }]]);
    expect(q('[data-tabwin-find]')).toBeNull();
  });

  it('the previous button goes back', async () => {
    await mount(detached());
    key({ key: 'f', ctrlKey: true });
    await settle();
    const input = q<HTMLInputElement>('[data-tabwin-find-input]')!;
    input.value = 'x';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(60);
    await settle(60);
    q<HTMLButtonElement>('[data-tabwin-find-prev]')!.click();
    await settle();
    expect(calls('browser_find_go').at(-1)![1]).toEqual({ tabId: 'panel-a', target: 'prev' });
  });
});

describe('native menu shortcuts (page webview has the focus)', () => {
  it('browser:find-shortcut opens find, steps matches, and browser:zoom-shortcut zooms the active tab', async () => {
    await mount(detached());
    handlers.get('browser:find-shortcut')!({ payload: { action: 'open' } });
    await settle();
    expect(q('[data-tabwin-find]')).not.toBeNull();
    const input = q<HTMLInputElement>('[data-tabwin-find-input]')!;
    input.value = 'needle';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    handlers.get('browser:find-shortcut')!({ payload: { action: 'next' } });
    await settle();
    expect(calls('browser_find_go').at(-1)![1]).toEqual({ tabId: 'panel-a', target: 'next' });
    handlers.get('browser:zoom-shortcut')!({ payload: { action: 'in' } });
    await settle();
    expect((calls('browser_tab_set_zoom').at(-1)![1] as { factor: number }).factor).toBeGreaterThan(1);
    handlers.get('browser:zoom-shortcut')!({ payload: { action: 'reset' } });
    await settle();
    expect(calls('browser_tab_set_zoom').at(-1)![1]).toEqual({ tabId: 'panel-a', factor: 1 });
  });

  it('browser:reload-shortcut reloads and hard-reloads the active tab', async () => {
    await mount(detached());
    handlers.get('browser:reload-shortcut')!({ payload: { action: 'reload' } });
    handlers.get('browser:reload-shortcut')!({ payload: { action: 'hard' } });
    await settle();
    expect(calls('tabwin_nav').map((c) => c[1])).toEqual([
      { tabId: 'panel-a', action: 'reload', url: undefined },
      { tabId: 'panel-a', action: 'hardReload', url: undefined },
    ]);
  });

  it('find next with find closed does nothing', async () => {
    await mount(detached());
    handlers.get('browser:find-shortcut')!({ payload: { action: 'next' } });
    await settle();
    expect(calls('browser_find_go')).toEqual([]);
  });
});

describe('zoom', () => {
  it('Cmd+= zooms in one step, Cmd+0 resets, and the chip shows the percentage', async () => {
    await mount(detached());
    expect(q('[data-tabwin-zoom]')!.textContent).toBe('100%');
    key({ key: '=', metaKey: true });
    await settle();
    const first = calls('browser_tab_set_zoom').at(-1)![1] as { tabId: string; factor: number };
    expect(first.tabId).toBe('panel-a');
    expect(first.factor).toBeGreaterThan(1);
    expect(q('[data-tabwin-zoom]')!.textContent).toBe(`${Math.round(first.factor * 100)}%`);
    expect(q('[data-tabwin-zoom]')!.getAttribute('data-zoomed')).toBe('true');

    key({ key: '0', metaKey: true });
    await settle();
    expect(calls('browser_tab_set_zoom').at(-1)![1]).toEqual({ tabId: 'panel-a', factor: 1 });
    expect(q('[data-tabwin-zoom]')!.textContent).toBe('100%');
  });

  it('remembers the zoom per site in the same storage the canvas uses', async () => {
    await mount(detached());
    key({ key: '-', ctrlKey: true });
    await settle();
    const stored = JSON.parse(localStorage.getItem('astral:browser-zoom:v1') ?? '{}') as Record<string, number>;
    expect(stored['https://example.com']).toBeLessThan(1);
  });

  it('clicking the chip resets the zoom', async () => {
    await mount(detached());
    key({ key: '=', ctrlKey: true });
    await settle();
    q<HTMLButtonElement>('[data-tabwin-zoom]')!.click();
    await settle();
    expect(calls('browser_tab_set_zoom').at(-1)![1]).toEqual({ tabId: 'panel-a', factor: 1 });
  });
});

describe('the bar height', () => {
  it('sends the measured height to Rust', async () => {
    barHeight = 84;
    await mount(agent());
    await settle(30);
    expect(calls('tabwin_set_chrome_height')).toEqual([['tabwin_set_chrome_height', { height: 84 }]]);
  });
});

describe('polling for a single-page app\'s address', () => {
  it('reads tabwin_info every second while visible, and not while hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await mount(detached());
    const base = calls('tabwin_info').length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls('tabwin_info').length).toBe(base + 3);

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls('tabwin_info').length).toBe(base + 3);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
});
