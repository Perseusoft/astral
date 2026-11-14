// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The frontend half of "Astral as the default browser" (#83): a link the OS
 * hands over opens in a new browser panel, a non-http(s) value does not, and the
 * bridge listens before it takes what Rust queued.
 */
const invoke = vi.fn();
const handlers: Record<string, (e: { payload: unknown }) => void> = {};
const order: string[] = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => {
    order.push(`invoke:${String(args[0])}`);
    return invoke(...args);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    order.push(`listen:${name}`);
    handlers[name] = cb;
    return () => {};
  }),
}));

const { dataStore } = await import('./data');
const bridge = await import('./default-browser');

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const browserUrls = () => dataStore.panels.filter((p) => p.kind === 'browser').map((p) => p.browserUrl);

describe('default browser bridge', () => {
  beforeEach(() => {
    invoke.mockReset();
    order.length = 0;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  it('opens an http(s) link in a new browser panel and refuses everything else', () => {
    const before = browserUrls().length;
    expect(bridge.openIncomingUrl('https://example.com/a')).toMatch(/^browser-/);
    expect(browserUrls().length).toBe(before + 1);
    for (const bad of ['javascript:alert(1)', 'file:///tmp/a.html', 'not a url', 42, null]) {
      expect(bridge.openIncomingUrl(bad)).toBeNull();
    }
    expect(browserUrls().length).toBe(before + 1);
  });

  it('listens first, then opens what Rust queued, and opens later events directly', async () => {
    invoke.mockResolvedValue(['https://queued.example/']);
    const before = browserUrls().length;
    const stop = bridge.installDefaultBrowserBridge();
    await settle();
    expect(order).toEqual([`listen:${bridge.OPEN_URL_EVENT}`, 'invoke:default_browser_take_pending']);
    expect(browserUrls()).toContain('https://queued.example/');
    handlers[bridge.OPEN_URL_EVENT]({ payload: 'https://live.example/' });
    expect(browserUrls().length).toBe(before + 2);
    stop();
  });

  it('reads the status through default_browser_status', async () => {
    invoke.mockResolvedValue({ isDefault: false, canSetDirectly: true, platform: 'macos' });
    const s = await bridge.refreshDefaultBrowserStatus();
    expect(invoke).toHaveBeenCalledWith('default_browser_status');
    expect(s?.isDefault).toBe(false);
    expect(bridge.defaultBrowserStatus()?.platform).toBe('macos');
  });
});
