// @vitest-environment jsdom
/**
 * The main window's half of Developer mode (`src-tauri/src/devmcp/mod.rs`).
 *
 * What it pins: the boot order (listeners, then `devmcp_status`, and a status
 * event beats the boot answer), how each event changes what the UI shows, the
 * reachability mirror against `policy.rs`'s table, the IPC argument shapes,
 * and `devmcp:open-tab-request` → a browser panel whose id is exactly the
 * requested tab id, whose webview is created even when the panel cannot show it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
const listenOrder: string[] = [];
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    handlers.set(name, cb);
    listenOrder.push(name);
    return () => handlers.delete(name);
  }),
}));

const dev = await import('./devmcp');
const { dataStore } = await import('./data');
const { browserStore } = await import('./browser');
import type { DevMcpSettings, DevMcpStatus } from '../lib/commands';

const settings = (over: Partial<DevMcpSettings> = {}): DevMcpSettings => ({
  enabled: true,
  scope: 'shared',
  groups: {
    read: true,
    navigate: true,
    interact: true,
    network: true,
    console: true,
    screenshot: true,
    evaluate: false,
    fetch: false,
    passwordFields: false,
  },
  ...over,
});

const status = (over: Partial<DevMcpStatus> = {}): DevMcpStatus => ({
  settings: settings(),
  listening: true,
  platformSupported: true,
  connectCommand: 'claude mcp add astral -- "/x/astral-mcp"',
  clients: [],
  sharedTabs: [],
  ...over,
});

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const emit = (name: string, payload: unknown) => handlers.get(name)!({ payload });

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  handlers.clear();
  listenOrder.length = 0;
  dev.resetDevMcpForTests();
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('boot', () => {
  it('listens to every event before asking for the status, then applies it', async () => {
    let listenersAtAsk = -1;
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'devmcp_status') {
        listenersAtAsk = handlers.size;
        return Promise.resolve(status({ sharedTabs: ['browser-1'] }));
      }
      return Promise.resolve(null);
    });
    const stop = dev.installDevMcpBridge();
    await vi.waitFor(() => expect(dev.devmcpStatusSignal()).not.toBeNull());
    expect(listenersAtAsk).toBe(9);
    expect(new Set(listenOrder)).toEqual(
      new Set(['devmcp:status', 'devmcp:client', 'devmcp:activity', 'devmcp:upload', 'devmcp:stream-send', 'devmcp:tab-shared', 'devmcp:open-tab-request', 'devmcp:activate-tab', 'devmcp:close-tab']),
    );
    expect(dev.isTabShared('browser-1')).toBe(true);
    stop();
    expect(handlers.size).toBe(0);
  });

  it('drops the boot answer when a status event arrived while it was in flight', async () => {
    let answer: (s: DevMcpStatus) => void = () => {};
    invoke.mockImplementation((cmd: string) =>
      cmd === 'devmcp_status' ? new Promise<DevMcpStatus>((r) => (answer = r)) : Promise.resolve(null),
    );
    const stop = dev.installDevMcpBridge();
    await vi.waitFor(() => expect(handlers.has('devmcp:status')).toBe(true));
    await vi.waitFor(() => expect(calls('devmcp_status').length).toBe(1));
    emit('devmcp:status', status({ settings: settings({ scope: 'browser' }) }));
    answer(status({ settings: settings({ scope: 'shared' }) }));
    await settle();
    expect(dev.devmcpSettings()?.scope).toBe('browser');
    stop();
  });

  it('does nothing outside Tauri', () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    dev.installDevMcpBridge();
    expect(handlers.size).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('events', () => {
  it('status replaces settings, clients and shared tabs whole', () => {
    dev.applyDevMcpStatus(
      status({ clients: [{ sessionId: 1, name: 'claude-code', connectedAt: 1 }], sharedTabs: ['a', 'b'] }),
    );
    expect(dev.devmcpEnabled()).toBe(true);
    expect(dev.devmcpClientConnected()).toBe(true);
    expect([...dev.devmcpSharedTabs()].sort()).toEqual(['a', 'b']);
    dev.applyDevMcpStatus(status({ sharedTabs: ['b'] }));
    expect(dev.isTabShared('a')).toBe(false);
    expect(dev.devmcpClientConnected()).toBe(false);
  });

  it('tab-shared adds and removes one tab', () => {
    dev.applyTabShared({ tabId: 'panel-mcp-1', shared: true });
    expect(dev.isTabShared('panel-mcp-1')).toBe(true);
    dev.applyTabShared({ tabId: 'panel-mcp-1', shared: false });
    expect(dev.isTabShared('panel-mcp-1')).toBe(false);
  });

  it('a client event updates the list and asks Rust to reconcile', async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'devmcp_status'
        ? Promise.resolve(status({ clients: [{ sessionId: 7, name: 'claude-code', version: '2.1', connectedAt: 5 }] }))
        : Promise.resolve(null),
    );
    dev.installDevMcpBridge();
    await vi.waitFor(() => expect(handlers.has('devmcp:client')).toBe(true));
    await settle();
    invoke.mockClear();
    emit('devmcp:client', { sessionId: 7, state: 'connected', clientName: 'claude-code', clientVersion: '2.1', ts: 5 });
    expect(dev.devmcpClients()).toEqual([{ sessionId: 7, name: 'claude-code', version: '2.1', connectedAt: 5 }]);
    expect(calls('devmcp_status').length).toBe(1);
  });

  it('a disconnect removes the client and its banners', () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, connectedAt: 1 }], sharedTabs: ['t'] }));
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: 't', ok: true, ts: 2 });
    expect(dev.bannerFor('t')).not.toBeNull();
    dev.applyClientEvent({ sessionId: 1, state: 'disconnected', ts: 3 });
    expect(dev.devmcpClientConnected()).toBe(false);
    expect(dev.bannerFor('t')).toBeNull();
  });
});

describe('the banner', () => {
  beforeEach(() => {
    dev.applyDevMcpStatus(
      status({ clients: [{ sessionId: 1, name: 'claude-code', connectedAt: 1 }], sharedTabs: ['t'] }),
    );
  });

  it('shows who and what for BANNER_IDLE_MS after the last call, then goes', () => {
    vi.useFakeTimers();
    dev.applyActivity({ sessionId: 1, tool: 'snapshot', tabId: 't', ok: true, ts: 1 });
    expect(dev.bannerFor('t')).toEqual({ client: 'Claude Code', chat: false, tool: 'snapshot', ok: true });
    vi.advanceTimersByTime(dev.BANNER_IDLE_MS - 100);
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: 't', ok: false, ts: 2 });
    vi.advanceTimersByTime(dev.BANNER_IDLE_MS - 100);
    expect(dev.bannerFor('t')).toEqual({ client: 'Claude Code', chat: false, tool: 'click', ok: false });
    vi.advanceTimersByTime(200);
    expect(dev.bannerFor('t')).toBeNull();
  });

  it('ignores calls that name no tab, and calls by a client it does not know', () => {
    dev.applyActivity({ sessionId: 1, tool: 'list_tabs', ok: true, ts: 1 });
    expect(dev.bannerFor('t')).toBeNull();
    dev.applyActivity({ sessionId: 99, tool: 'click', tabId: 't', ok: true, ts: 1 });
    expect(dev.bannerFor('t')).toBeNull();
  });

  it('falls back to no name when the client gave none', () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 2, connectedAt: 1 }] }));
    dev.applyActivity({ sessionId: 2, tool: 'click', tabId: 't', ok: true, ts: 1 });
    expect(dev.bannerFor('t')?.client).toBeNull();
  });

  it('turning the mode off clears every banner', () => {
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: 't', ok: true, ts: 1 });
    dev.applyDevMcpStatus(
      status({ settings: settings({ enabled: false }), clients: [{ sessionId: 1, connectedAt: 1 }] }),
    );
    expect(dev.bannerFor('t')).toBeNull();
  });
});

describe("Astral's chat (#17)", () => {
  const CHAT = 2 ** 40 + 7;

  it('keeps the chat banner when Developer mode is off, and names it', () => {
    dev.applyDevMcpStatus(
      status({ settings: settings({ enabled: false }), clients: [{ sessionId: CHAT, name: 'Astral chat', connectedAt: 1 }] }),
    );
    dev.applyActivity({ sessionId: CHAT, tool: 'click', tabId: 'panel-chat-1', ok: true, ts: 1 });
    // The next status (Developer mode still off) must not drop it.
    dev.applyDevMcpStatus(
      status({ settings: settings({ enabled: false }), clients: [{ sessionId: CHAT, name: 'Astral chat', connectedAt: 1 }] }),
    );
    expect(dev.bannerFor('panel-chat-1')).toEqual({ client: 'Astral chat', chat: true, tool: 'click', ok: true });
  });

  it('still drops MCP agents\' activity when the mode is off', () => {
    dev.applyDevMcpStatus(
      status({
        clients: [
          { sessionId: 1, name: 'claude-code', connectedAt: 1 },
          { sessionId: CHAT, name: 'Astral chat', connectedAt: 1 },
        ],
      }),
    );
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: 'a', ok: true, ts: 1 });
    dev.applyActivity({ sessionId: CHAT, tool: 'click', tabId: 'b', ok: true, ts: 1 });
    dev.applyDevMcpStatus(
      status({
        settings: settings({ enabled: false }),
        clients: [
          { sessionId: 1, name: 'claude-code', connectedAt: 1 },
          { sessionId: CHAT, name: 'Astral chat', connectedAt: 1 },
        ],
      }),
    );
    expect(dev.bannerFor('a')).toBeNull();
    expect(dev.bannerFor('b')?.chat).toBe(true);
  });

  it('drops the chat banner once its turn ends (the client leaves)', () => {
    dev.applyDevMcpStatus(status({ settings: settings({ enabled: false }), clients: [{ sessionId: CHAT, connectedAt: 1 }] }));
    dev.applyActivity({ sessionId: CHAT, tool: 'click', tabId: 'b', ok: true, ts: 1 });
    dev.applyClientEvent({ sessionId: CHAT, state: 'disconnected', ts: 2 });
    expect(dev.bannerFor('b')).toBeNull();
  });
});

describe('reachability mirrors policy.rs tab_reachable', () => {
  const cases: Array<[DevMcpSettings['scope'], string, boolean, boolean]> = [
    ['shared', 'browser-1', true, true],
    ['shared', 'browser-1', false, false],
    ['shared', 'streaming-app-netflix', true, false],
    ['browser', 'browser-1', false, true],
    ['browser', 'streaming-app-netflix', true, false],
    ['browser', 'astral-app-netflix', false, false],
    ['browser_and_streaming', 'streaming-app-netflix', false, true],
    ['browser_and_streaming', 'astral-app-netflix', false, true],
  ];
  it.each(cases)('scope %s, tab %s, shared %s → %s', (scope, tab, isShared, expected) => {
    dev.applyDevMcpStatus(status({ settings: settings({ scope }), sharedTabs: isShared ? [tab] : [] }));
    expect(dev.isTabReachable(tab)).toBe(expected);
  });

  it('nothing is reachable while the mode is off', () => {
    dev.applyDevMcpStatus(status({ settings: settings({ enabled: false, scope: 'browser_and_streaming' }) }));
    expect(dev.isTabReachable('browser-1')).toBe(false);
  });

  it('the dot needs a connected client too', () => {
    dev.applyDevMcpStatus(status({ settings: settings({ scope: 'browser' }) }));
    expect(dev.showsAgentDot('browser-1')).toBe(false);
    dev.applyClientEvent({ sessionId: 1, state: 'connected', ts: 1 });
    expect(dev.showsAgentDot('browser-1')).toBe(true);
    expect(dev.showsAgentDot('streaming-app-x')).toBe(false);
  });
});

describe('commands', () => {
  it('set_settings sends the whole settings object and applies the answer', async () => {
    dev.applyDevMcpStatus(status({ settings: settings({ enabled: false }) }));
    const next = settings({ enabled: true, scope: 'browser' });
    invoke.mockResolvedValueOnce(status({ settings: next, listening: true }));
    await dev.updateDevMcpSettings(next);
    expect(calls('devmcp_set_settings')).toEqual([['devmcp_set_settings', { settings: next }]]);
    expect(dev.devmcpSettings()).toEqual(next);
  });

  it('set_settings forwards the code-mode keys untouched', async () => {
    const base = settings();
    const next: DevMcpSettings = { ...base, groups: { ...base.groups, script: true }, compactTools: true };
    dev.applyDevMcpStatus(status());
    invoke.mockResolvedValueOnce(status({ settings: next }));
    await dev.updateDevMcpSettings(next);
    const sentSettings = (calls('devmcp_set_settings')[0][1] as { settings: DevMcpSettings }).settings;
    expect(sentSettings.groups.script).toBe(true);
    expect(sentSettings.compactTools).toBe(true);
    expect(dev.devmcpSettings()).toEqual(next);
  });

  it('puts the settings back when Rust refuses', async () => {
    dev.applyDevMcpStatus(status({ settings: settings({ enabled: false }) }));
    invoke.mockRejectedValueOnce('could not save Developer settings: disk full');
    await expect(dev.updateDevMcpSettings(settings({ enabled: true }))).rejects.toMatch(/disk full/);
    expect(dev.devmcpEnabled()).toBe(false);
  });

  it('set_tab_shared uses Rust argument names and reverts on refusal', async () => {
    await dev.setTabSharedWithAi('browser-1', true);
    expect(calls('devmcp_set_tab_shared')).toEqual([['devmcp_set_tab_shared', { tabId: 'browser-1', shared: true }]]);
    expect(dev.isTabShared('browser-1')).toBe(true);
    invoke.mockRejectedValueOnce('browser-1 is not a tab');
    await dev.setTabSharedWithAi('browser-1', false);
    expect(dev.isTabShared('browser-1')).toBe(true);
  });

  it('disconnect calls devmcp_disconnect and clears the clients', async () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, connectedAt: 1 }] }));
    await dev.disconnectDevMcpClients();
    expect(calls('devmcp_disconnect')).toEqual([['devmcp_disconnect']]);
    expect(dev.devmcpClientConnected()).toBe(false);
  });
});

describe('devmcp:open-tab-request', () => {
  const req = { requestId: 'panel-mcp-abc123def0', tabId: 'panel-mcp-abc123def0', url: 'https://example.com/' };

  it('creates a browser panel whose id is exactly the tab id, shared', () => {
    const id = dev.handleOpenTabRequest(req);
    expect(id).toBe(req.tabId);
    const panel = dataStore.panels.find((p) => p.id === req.tabId);
    expect(panel?.kind).toBe('browser');
    expect(panel?.browserUrl).toBe(req.url);
    expect(panel?.serviceId).toBe('browser');
    expect(dev.isTabShared(req.tabId)).toBe(true);
  });

  it("opens a chat's tab in front, not shared with MCP agents, bound to that chat", async () => {
    const { browserChat, resetBrowserAgentForTests } = await import('./browser-agent');
    resetBrowserAgentForTests('chat-a');
    const chatReq = { requestId: 'panel-chat-0123456789', tabId: 'panel-chat-0123456789', url: 'https://shop.example/cart', owner: { kind: 'chat' as const, chatId: 'chat-a' } };
    dataStore.spawnBrowserPanel('https://other.example/');
    const id = dev.handleOpenTabRequest(chatReq);
    expect(id).toBe(chatReq.tabId);
    expect(dev.isTabShared(chatReq.tabId)).toBe(false);
    const panel = dataStore.panels.find((p) => p.id === chatReq.tabId)!;
    expect(panel.kind).toBe('browser');
    expect(Math.max(...dataStore.panels.map((p) => p.zIndex))).toBe(panel.zIndex);
    expect(browserChat('chat-a').tabId).toBe(chatReq.tabId);
    expect(browserChat('chat-a').origins).toEqual(['https://shop.example']);
  });

  it('refuses an owner it does not know', () => {
    const bad = { ...req, owner: { kind: 'robot', chatId: 'x' } } as unknown as Parameters<typeof dev.handleOpenTabRequest>[0];
    expect(dev.handleOpenTabRequest(bad)).toBeNull();
    expect(dataStore.panels).toHaveLength(0);
  });

  it('is wired to the event', async () => {
    dev.installDevMcpBridge();
    await vi.waitFor(() => expect(handlers.has('devmcp:open-tab-request')).toBe(true));
    emit('devmcp:open-tab-request', req);
    expect(dataStore.panels.map((p) => p.id)).toEqual([req.tabId]);
  });

  it('does not duplicate a panel that already has the id', () => {
    dev.handleOpenTabRequest(req);
    dev.handleOpenTabRequest(req);
    expect(dataStore.panels.filter((p) => p.id === req.tabId)).toHaveLength(1);
  });

  it('ignores what Rust could not have sent', () => {
    expect(dev.handleOpenTabRequest({ ...req, url: 'javascript:alert(1)' })).toBeNull();
    expect(dev.handleOpenTabRequest({ ...req, tabId: 'a b' })).toBeNull();
    expect(dev.handleOpenTabRequest({ ...req, tabId: 'streaming-app-netflix' })).toBeNull();
    expect(dataStore.panels).toHaveLength(0);
  });

  it('creates the webview off-screen with browser_tab_open(tabId) when the panel could not', async () => {
    vi.useFakeTimers();
    dev.handleOpenTabRequest(req);
    expect(calls('browser_tab_open')).toHaveLength(0);
    vi.advanceTimersByTime(dev.OPEN_TAB_FALLBACK_MS);
    const opens = calls('browser_tab_open');
    expect(opens).toHaveLength(1);
    const args = opens[0][1] as { tabId: string; url: string; x: number; y: number };
    expect(args.tabId).toBe(req.tabId);
    expect(args.url).toBe(req.url);
    expect(args.x).toBeLessThan(-10_000);
    expect(browserStore.isOpen(req.tabId)).toBe(true);
    await browserStore.close(req.tabId);
  });

  it('leaves it to the panel when the panel already created it', async () => {
    vi.useFakeTimers();
    dev.handleOpenTabRequest(req);
    void browserStore.mount(req.tabId, req.url, { x: 10, y: 10, w: 800, h: 600 });
    vi.advanceTimersByTime(dev.OPEN_TAB_FALLBACK_MS);
    expect(calls('browser_tab_open')).toHaveLength(1);
    expect((calls('browser_tab_open')[0][1] as { x: number }).x).toBe(10);
    await browserStore.close(req.tabId);
  });
});

describe('devmcp:activate-tab and devmcp:close-tab (#162)', () => {
  const open = (tabId: string) => dataStore.spawnBrowserPanel('https://example.com/', { id: tabId });

  it('brings a panel to the front, restoring it when it was minimized or hidden', () => {
    const a = open('panel-mcp-aaaaaaaaaa');
    const b = open('panel-mcp-bbbbbbbbbb');
    const z = (id: string) => dataStore.panels.find((p) => p.id === id)!.zIndex;
    expect(z(b)).toBeGreaterThan(z(a));
    dataStore.toggleMinimize(a);
    dataStore.hidePanel(b);
    expect(dev.handleActivateTab({ tabId: a })).toBe(true);
    expect(dataStore.panels.find((p) => p.id === a)!.minimized).toBe(false);
    expect(z(a)).toBeGreaterThan(z(b));
    expect(dev.handleActivateTab({ tabId: b })).toBe(true);
    expect(dataStore.panels.find((p) => p.id === b)!.hidden).toBeFalsy();
    expect(z(b)).toBeGreaterThan(z(a));
  });

  it('ignores an id that is not a browser panel here', () => {
    expect(dev.handleActivateTab({ tabId: 'nope' })).toBe(false);
    expect(dev.handleActivateTab({ tabId: 'a b' })).toBe(false);
    expect(dev.handleActivateTab(undefined as unknown as { tabId: string })).toBe(false);
    expect(dev.handleCloseTab({ tabId: 'nope' })).toBe(false);
  });

  it('closes the panel and its webview', async () => {
    const a = open('panel-mcp-cccccccccc');
    expect(dev.handleCloseTab({ tabId: a })).toBe(true);
    expect(dataStore.panels.some((p) => p.id === a)).toBe(false);
    await vi.waitFor(() => expect(calls('browser_tab_close').some((c) => (c[1] as { tabId: string }).tabId === a)).toBe(true));
  });

  it('listens to both events', async () => {
    const stop = dev.installDevMcpBridge();
    await vi.waitFor(() => expect(handlers.has('devmcp:close-tab')).toBe(true));
    const a = open('panel-mcp-dddddddddd');
    const b = open('panel-mcp-eeeeeeeeee');
    emit('devmcp:activate-tab', { tabId: a });
    const z = (id: string) => dataStore.panels.find((p) => p.id === id)!.zIndex;
    expect(z(a)).toBeGreaterThan(z(b));
    emit('devmcp:close-tab', { tabId: b });
    expect(dataStore.panels.some((p) => p.id === b)).toBe(false);
    stop();
  });
});
