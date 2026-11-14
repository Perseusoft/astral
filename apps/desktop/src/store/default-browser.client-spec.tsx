// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The frontend half of "Astral as the default browser" (#83): a link the OS
 * hands over opens in a new browser panel, a non-http(s) value does not, and the
 * bridge listens before it takes what Rust queued.
 */
const invoke = vi.fn();
const order: string[] = [];
const channels: Array<{ onmessage: (m: string) => void }> = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => {
    order.push(`invoke:${String(args[0])}`);
    return invoke(...args);
  },
  Channel: class {
    onmessage: (m: string) => void = () => {};
    constructor() {
      channels.push(this);
    }
  },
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
    channels.length = 0;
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

  it('opens the link in an ordinary tab: default profile, no browserProfile', () => {
    const id = bridge.openIncomingUrl('https://example.com/profile');
    const panel = dataStore.panels.find((p) => p.id === id);
    expect(panel?.kind).toBe('browser');
    expect(panel && 'browserProfile' in panel).toBe(false);
  });

  it('hands Rust a channel, opens what was queued, and opens later messages directly', async () => {
    invoke.mockResolvedValue(['https://queued.example/']);
    const before = browserUrls().length;
    const stop = bridge.installDefaultBrowserBridge();
    await settle();
    expect(order).toEqual(['invoke:default_browser_subscribe']);
    expect(invoke.mock.calls[0][1]).toEqual({ onLink: channels[0] });
    expect(browserUrls()).toContain('https://queued.example/');
    channels[0].onmessage('https://live.example/');
    expect(browserUrls().length).toBe(before + 2);
    // A message that is not http(s) is dropped even if Rust sent it.
    channels[0].onmessage('javascript:alert(1)');
    expect(browserUrls().length).toBe(before + 2);
    stop();
    channels[0].onmessage('https://after-stop.example/');
    expect(browserUrls().length).toBe(before + 2);
  });

  it('opens a link that arrives before the queued list after that list, in order', async () => {
    let resolve!: (v: string[]) => void;
    invoke.mockReturnValue(new Promise<string[]>((r) => (resolve = r)));
    const stop = bridge.installDefaultBrowserBridge();
    await settle();
    const start = browserUrls().length;
    channels[0].onmessage('https://live-first.example/');
    expect(browserUrls().length).toBe(start);
    resolve(['https://queued-first.example/']);
    await settle();
    expect(browserUrls().slice(start)).toEqual(['https://queued-first.example/', 'https://live-first.example/']);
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
