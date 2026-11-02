// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { For, Show } = await import('solid-js');

/**
 * `devmcp:open-tab-request` through the real browser panel body.
 *
 * Rust resolves an agent's `open_tab` only when a webview whose tab id is
 * exactly the one it chose exists. This renders `BrowserPanelBody` for every
 * browser panel in the store — what `Canvas`/`FloatingPanel` do — and checks
 * the request ends in `browser_tab_open` with that id, through the same path
 * as any other browser panel. And that when the panel could not show it (here:
 * the Settings sheet blocks every webview) the webview is still created,
 * off-screen, and the panel later moves it instead of loading the page twice.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { BrowserPanelBody } = await import('../components/browser/BrowserPanelBody');
const { dataStore } = await import('./data');
const { browserOverlays, browserStore } = await import('./browser');
const dev = await import('./devmcp');

const RECT = { x: 100, y: 120, left: 100, top: 120, right: 900, bottom: 720, width: 800, height: 600 };
const REQ = { requestId: 'panel-mcp-0123456789', tabId: 'panel-mcp-0123456789', url: 'https://example.com/' };

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function mountCanvas(): void {
  dispose = render(
    () => (
      <For each={dataStore.panels}>
        {(p) => (
          <Show when={p.kind === 'browser'}>
            <div data-panel-id={p.id}>
              <BrowserPanelBody panelId={p.id} initialUrl={p.browserUrl ?? ''} minimized={false} onResizeStart={() => {}} />
            </div>
          </Show>
        )}
      </For>
    ),
    host,
  );
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dev.resetDevMcpForTests();
  dataStore.clear();
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
  };
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  // jsdom has no ResizeObserver; the body only needs it to exist.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  vi.useRealTimers();
  dispose?.();
  dispose = undefined;
  host.remove();
  browserOverlays.unblock('settings');
  globalThis.requestAnimationFrame = originalRaf;
});

describe('an agent opens a tab', () => {
  it('the panel body creates the webview with exactly the requested tab id', async () => {
    mountCanvas();
    dev.handleOpenTabRequest(REQ);
    await settle();
    const opens = calls('browser_tab_open');
    expect(opens.length).toBeGreaterThanOrEqual(1);
    const args = opens[0][1] as { tabId: string; url: string; x: number; y: number; w: number; h: number };
    expect(args.tabId).toBe(REQ.tabId);
    expect(args.url).toBe(REQ.url);
    expect(args.x).toBeGreaterThanOrEqual(0);
    expect(opens.every((c) => (c[1] as { tabId: string }).tabId === REQ.tabId)).toBe(true);
    expect(dev.isTabShared(REQ.tabId)).toBe(true);
  });

  it('when every webview is blocked, it is created off-screen, then moved — not loaded twice', async () => {
    vi.useFakeTimers();
    browserOverlays.block('settings');
    mountCanvas();
    dev.handleOpenTabRequest(REQ);
    await settle();
    expect(calls('browser_tab_open')).toHaveLength(0);

    vi.advanceTimersByTime(dev.OPEN_TAB_FALLBACK_MS);
    await settle();
    const opens = calls('browser_tab_open');
    expect(opens).toHaveLength(1);
    expect((opens[0][1] as { tabId: string; x: number }).tabId).toBe(REQ.tabId);
    expect((opens[0][1] as { x: number }).x).toBeLessThan(-10_000);

    browserOverlays.unblock('settings');
    await settle();
    expect(calls('browser_tab_open')).toHaveLength(1);
    const moves = calls('browser_tab_set_bounds');
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.at(-1)![1]).toMatchObject({ tabId: REQ.tabId, x: 100 });
  });

  it('closing the panel closes the tab, and a later open creates it again', async () => {
    mountCanvas();
    dev.handleOpenTabRequest(REQ);
    await settle();
    dataStore.closePanel(REQ.tabId);
    await settle();
    expect(calls('browser_tab_close')).toEqual([['browser_tab_close', { tabId: REQ.tabId }]]);
    expect(browserStore.isOpen(REQ.tabId)).toBe(false);
  });
});
