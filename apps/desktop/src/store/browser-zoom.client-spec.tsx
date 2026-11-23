// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The zoom store's rules: focus gating, ephemeral tabs, per-tab sequencing,
 * same-origin propagation. `browser_tab_set_zoom` is mocked; not proven here
 * is a real webview zooming. Runs under `apps/desktop/vitest.solid.config.ts`.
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

const zoom = await import('./browser-zoom');
const { dataStore } = await import('./data');
const { browserStore } = await import('./browser');
const { ZOOM_STORAGE_KEY } = await import('../lib/browser-zoom');

const flush = () => new Promise((r) => setTimeout(r, 5));
let uninstall: (() => void) | undefined;
const urls: Record<string, string> = {};

function panel(id: string, extra: object = {}) {
  return { id, kind: 'browser', minimized: false, zIndex: 1, ...extra };
}
function dom(id: string): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('data-browser-panel', id);
  el.innerHTML = '<input />';
  document.body.appendChild(el);
  return el;
}
const key = (target: Element, k = '=') =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, cancelable: true }));
const menu = (action: string) => handlers.get('browser:zoom-shortcut')!({ payload: { action } });
const zoomCalls = () => invoke.mock.calls.filter((c) => c[0] === 'browser_tab_set_zoom').map((c) => c[1]);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (_c: string, a: { factor: number }) => a.factor);
  localStorage.clear();
  zoom.resetZoomFocus();
  zoom.resetZoomGuard();
  vi.spyOn(browserStore, 'currentUrl').mockImplementation((id: string) => urls[id] ?? null);
  uninstall = zoom.installBrowserZoomBridge();
});
afterEach(() => {
  uninstall?.();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  for (const k of Object.keys(urls)) delete urls[k];
  for (const id of ['a', 'b', 'e']) zoom.forgetTabZoom(id);
});

function setPanels(panels: object[]) {
  vi.spyOn(dataStore, 'panels', 'get').mockReturnValue(panels as never);
}

describe('focus gating', () => {
  it('zooms a panel only when the key is pressed in its chrome', async () => {
    setPanels([panel('a'), panel('b')]);
    const a = dom('a');
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    key(outside);
    await flush();
    expect(zoomCalls()).toEqual([]);
    key(a.querySelector('input')!);
    await flush();
    expect(zoomCalls()).toEqual([{ tabId: 'a', factor: 1.1 }]);
  });

  it('the menu event acts on the last-focused panel, and not after focus went elsewhere', async () => {
    setPanels([panel('a'), panel('b', { zIndex: 9 })]);
    const a = dom('a');
    dom('b');
    a.querySelector('input')!.dispatchEvent(new Event('focusin', { bubbles: true }));
    menu('in');
    await flush();
    expect(zoomCalls()).toEqual([{ tabId: 'a', factor: 1.1 }]);
    const chat = document.createElement('input');
    document.body.appendChild(chat);
    chat.dispatchEvent(new Event('focusin', { bubbles: true }));
    menu('in');
    await flush();
    expect(zoomCalls()).toHaveLength(1);
  });

  it('does not apply twice when the menu and the keydown both report one press', async () => {
    setPanels([panel('a')]);
    const input = dom('a').querySelector('input')!;
    input.dispatchEvent(new Event('focusin', { bubbles: true }));
    key(input);
    menu('in');
    await flush();
    expect(zoomCalls()).toHaveLength(1);
  });
});

describe('ephemeral tabs', () => {
  it('neither save nor read the per-origin memory', async () => {
    setPanels([panel('e', { browserProfile: { kind: 'ephemeral' } })]);
    urls.e = 'https://example.com/';
    await zoom.zoomTab('e', 'in');
    expect(localStorage.getItem(ZOOM_STORAGE_KEY)).toBeNull();
    expect(zoom.tabZoom('e')).toBe(1.1);
  });
  it('a tab that is not one of our panels is not remembered either', async () => {
    setPanels([]);
    urls.x = 'https://example.com/';
    await zoom.zoomTab('x', 'in');
    expect(localStorage.getItem(ZOOM_STORAGE_KEY)).toBeNull();
    zoom.forgetTabZoom('x');
  });
});

describe('races and propagation', () => {
  it('keeps every fast click and sends only the latest factor of a burst', async () => {
    setPanels([panel('a')]);
    urls.a = 'https://example.com/';
    void zoom.zoomTab('a', 'in');
    void zoom.zoomTab('a', 'in');
    await zoom.zoomTab('a', 'in');
    expect(zoom.tabZoom('a')).toBe(1.5);
    expect(zoomCalls().at(-1)).toEqual({ tabId: 'a', factor: 1.5 });
  });

  it('a page load in flight does not overwrite a newer user zoom', async () => {
    setPanels([panel('a')]);
    urls.a = 'https://example.com/';
    const pending = zoom.zoomTab('a', 'in');
    handlers.get('browser:page-loaded')!({ payload: { tab_id: 'a', url: 'https://example.com/' } });
    await pending;
    await flush();
    expect(zoom.tabZoom('a')).toBe(1.1);
  });

  it('applies the remembered zoom of a page that starts loading', async () => {
    setPanels([panel('a')]);
    localStorage.setItem(ZOOM_STORAGE_KEY, JSON.stringify({ 'https://example.com': 2 }));
    handlers.get('browser:page-loading')!({ payload: { tab_id: 'a', url: 'https://example.com/p' } });
    await flush();
    expect(zoomCalls()).toEqual([{ tabId: 'a', factor: 2 }]);
  });

  it('carries the zoom to other persistable tabs of the same origin only', async () => {
    setPanels([panel('a'), panel('b'), panel('e', { browserProfile: { kind: 'ephemeral' } })]);
    urls.a = 'https://example.com/x';
    urls.b = 'https://example.com/y';
    urls.e = 'https://example.com/z';
    await zoom.zoomTab('a', 'in');
    await flush();
    expect(zoom.tabZoom('b')).toBe(1.1);
    expect(zoom.tabZoom('e')).toBe(1);
  });

  it('forgetting a tab drops its entry', async () => {
    setPanels([panel('a')]);
    await zoom.zoomTab('a', 'in');
    zoom.forgetTabZoom('a');
    expect(zoom.tabZoom('a')).toBe(1);
  });
});
