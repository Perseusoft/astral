// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { For, Show } = await import('solid-js');

/**
 * A canvas panel that is pulled out into its own window (#165), through the
 * real panel body, the panel's `⋯` menu and the workspace sidebar.
 *
 * Pins: "Open in new window" calls `browser_detach` with the panel's tab id;
 * while detached the body sends no bounds and no hide for it (the page is in
 * another window); when it comes back the body places it again even though the
 * frame is the one last sent; a panel restored as detached still registers its
 * tab (`browser_tab_open`) so Rust can redirect it; the sidebar marks a detached
 * tab and "Return to canvas" calls `browser_attach`.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { BrowserDevMenu } = await import('../dev/BrowserDevMenu');
const { default: WorkspaceSidebar } = await import('../panels/WorkspaceSidebar');
const { dataStore } = await import('../../store/data');
const tabwin = await import('../../store/tabwin');
const tabwinState = await import('../../store/tabwin-state');
const { setLanguage } = await import('../../store/language');

const RECT = { x: 100, y: 120, left: 100, top: 120, right: 900, bottom: 720, width: 800, height: 600 };
let rect = RECT;

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function mountCanvas(): void {
  dispose = render(
    () => (
      <>
        <For each={dataStore.panels}>
          {(p) => (
            <Show when={p.kind === 'browser'}>
              <div data-panel-id={p.id}>
                <BrowserDevMenu panelId={p.id} accent="#f00" />
                <BrowserPanelBody panelId={p.id} initialUrl={p.browserUrl ?? ''} minimized={false} onResizeStart={() => {}} />
              </div>
            </Show>
          )}
        </For>
        <WorkspaceSidebar open onClose={() => {}} />
      </>
    ),
    host,
  );
}

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'browser_detach') return Promise.resolve({ windowLabel: 'astral-tabwin-1' });
    if (cmd === 'tabwin_list') return Promise.resolve([]);
    return Promise.resolve(null);
  });
  tabwinState.resetTabwinState();
  rect = RECT;
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...rect, toJSON: () => rect } as unknown as DOMRect;
  };
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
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
  document.querySelectorAll('[data-devmenu]').forEach((n) => n.remove());
  globalThis.requestAnimationFrame = originalRaf;
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('the ⋯ menu entry', () => {
  it('"Open in new window" calls browser_detach with the panel id and closes the menu', async () => {
    const id = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    q<HTMLButtonElement>(`[data-devmenu-button="${id}"]`)!.click();
    const entry = q<HTMLButtonElement>('[data-devmenu-item="new-window"]')!;
    expect(entry.textContent).toContain('Open in new window');
    entry.click();
    await settle();
    expect(calls('browser_detach')).toEqual([['browser_detach', { tabId: id }]]);
    expect(tabwin.isDetached(id)).toBe(true);
    expect(q('[data-devmenu]')).toBeNull();
  });

  it('shows Rust\'s refusal in the menu and detaches nothing', async () => {
    invoke.mockImplementation((cmd: string) => (cmd === 'browser_detach' ? Promise.reject('windows are off on Linux') : Promise.resolve(null)));
    const id = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    q<HTMLButtonElement>(`[data-devmenu-button="${id}"]`)!.click();
    q<HTMLButtonElement>('[data-devmenu-item="new-window"]')!.click();
    await settle();
    expect(tabwin.isDetached(id)).toBe(false);
    expect(q('[data-devmenu]')!.textContent).toContain('windows are off on Linux');
  });
});

describe('the panel body while detached', () => {
  it('sends no bounds and no hide for a detached panel, and places it again on return', async () => {
    const id = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    expect(calls('browser_tab_open')).toHaveLength(1);
    invoke.mockClear();

    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1' });
    await settle();
    // A different frame, which would be sent for a panel on the canvas, must not reach the tab.
    rect = { ...RECT, left: 150, x: 150, right: 950, width: 800 };
    dataStore.movePanel(id, 40, 40);
    await settle();
    expect(calls('browser_tab_set_bounds')).toEqual([]);
    expect(calls('browser_tab_hide')).toEqual([]);
    expect(calls('browser_tabs_hide_all')).toEqual([]);

    // It returns to the frame the canvas last sent: it must still be placed.
    rect = RECT;
    tabwin.handleAttached({ tabId: id });
    await settle();
    expect(calls('browser_tab_set_bounds').length).toBeGreaterThan(0);
    expect((calls('browser_tab_set_bounds')[0]![1] as { tabId: string }).tabId).toBe(id);
  });

  it('a panel restored as detached still registers its tab, without a frame on the canvas', async () => {
    const id = dataStore.spawnBrowserPanel('https://a.test/');
    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1', restored: true });
    mountCanvas();
    await settle();
    const opens = calls('browser_tab_open').filter((c) => (c[1] as { tabId: string }).tabId === id);
    expect(opens).toHaveLength(1);
    expect(calls('browser_tab_set_bounds')).toEqual([]);
  });
});

describe('the workspace sidebar', () => {
  it('marks a detached tab and returns it with "Return to canvas"', async () => {
    const id = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    expect(q(`[data-ws-detached="${id}"]`)).toBeNull();
    expect(q(`[data-ws-return="${id}"]`)).toBeNull();

    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1' });
    await settle();
    expect(q(`[data-ws-detached="${id}"]`)!.textContent).toContain('In its own window');
    const back = q<HTMLButtonElement>(`[data-ws-return="${id}"]`)!;
    expect(back.getAttribute('aria-label')).toBe('Return to canvas');
    back.click();
    await settle();
    expect(calls('browser_attach')).toEqual([['browser_attach', { tabId: id }]]);
  });
});
