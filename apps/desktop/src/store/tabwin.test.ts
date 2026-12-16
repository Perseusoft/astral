import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const tabwin = await import('./tabwin');
const state = await import('./tabwin-state');
const { dataStore } = await import('./data');
import type { TabWinSummary } from '../tabwin/types';

const win = (over: Partial<TabWinSummary>): TabWinSummary => ({
  windowLabel: 'astral-tabwin-1',
  kind: 'detached',
  title: 'Example',
  client: null,
  project: null,
  tabIds: ['panel-a'],
  activeTabId: 'panel-a',
  ...over,
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  state.resetTabwinState();
  dataStore.clear();
});

describe('tab keys and a detached page', () => {
  it('the tab keys ignore a focused panel whose page is in its own window, and detaching clears the focus', async () => {
    const { focusPanel, focusedPanelId } = await import('./panel-focus');
    const { applyTabShortcut, newTab } = await import('./browser-tabs');
    const id = dataStore.spawnBrowserPanel('https://example.com/');
    focusPanel(id);
    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1' });
    expect(focusedPanelId()).toBeNull();
    // Even if the focus comes back (a click on the empty shell), the keys do not act on it.
    focusPanel(id);
    expect(applyTabShortcut({ kind: 'close' })).toBe(false);
    expect(dataStore.panels.some((p) => p.id === id)).toBe(true);
    expect(newTab(id)).toBeNull();
    expect(dataStore.panels.find((p) => p.id === id)?.browserTabs?.length ?? 1).toBe(1);
  });

  it('newTab still works in a panel whose page is attached', async () => {
    const { newTab } = await import('./browser-tabs');
    const id = dataStore.spawnBrowserPanel('https://example.com/');
    expect(newTab(id)).not.toBeNull();
  });
});

describe('detached and attached events', () => {
  it('browser:detached marks the tab as in its window, with the window label', () => {
    tabwin.handleDetached({ tabId: 'panel-a', windowLabel: 'astral-tabwin-1' });
    expect(tabwin.isDetached('panel-a')).toBe(true);
    expect(tabwin.detachedInfo('panel-a')).toEqual({ windowLabel: 'astral-tabwin-1', restored: false });
    expect(tabwin.isDetached('panel-b')).toBe(false);
  });

  it('browser:detached with restored remembers it came back from the last session', () => {
    tabwin.handleDetached({ tabId: 'panel-a', windowLabel: 'astral-tabwin-2', restored: true });
    expect(tabwin.detachedInfo('panel-a')?.restored).toBe(true);
  });

  it('browser:attached shows the panel again and keeps it in the store', () => {
    const id = dataStore.spawnBrowserPanel('https://example.com/');
    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1' });
    tabwin.handleAttached({ tabId: id });
    expect(tabwin.isDetached(id)).toBe(false);
    expect(dataStore.panels.some((p) => p.id === id)).toBe(true);
  });

  it('browser:attached with closed removes the panel', () => {
    const id = dataStore.spawnBrowserPanel('https://example.com/');
    tabwin.handleDetached({ tabId: id, windowLabel: 'astral-tabwin-1' });
    tabwin.handleAttached({ tabId: id, closed: true });
    expect(tabwin.isDetached(id)).toBe(false);
    expect(dataStore.panels.some((p) => p.id === id)).toBe(false);
  });

  it('browser:attached for a tab with no panel is harmless', () => {
    expect(() => tabwin.handleAttached({ tabId: 'ghost', closed: true })).not.toThrow();
  });
});

describe('window list sync', () => {
  it('rebuilds the detached set from tabwin_list, and ignores agent windows', async () => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === 'tabwin_list'
        ? [
            win({ windowLabel: 'astral-tabwin-1', tabIds: ['panel-a'] }),
            win({ windowLabel: 'astral-agentwin-claude-1', kind: 'agent', title: 'Claude Code · astral', tabIds: ['panel-mcp-1', 'panel-mcp-2'] }),
          ]
        : null,
    );
    await tabwin.syncTabWindows();
    expect(tabwin.isDetached('panel-a')).toBe(true);
    expect(tabwin.isDetached('panel-mcp-1')).toBe(false);
    expect(tabwin.windowOfTab('panel-mcp-2')?.title).toBe('Claude Code · astral');
    expect(tabwin.windowOfTab('nope')).toBeUndefined();
  });

  it('a later list drops a tab that is no longer in a window', async () => {
    tabwin.handleDetached({ tabId: 'panel-a', windowLabel: 'astral-tabwin-1' });
    invoke.mockResolvedValue([]);
    await tabwin.syncTabWindows();
    expect(tabwin.isDetached('panel-a')).toBe(false);
  });

  it('a failing tabwin_list leaves the state alone', async () => {
    tabwin.handleDetached({ tabId: 'panel-a', windowLabel: 'astral-tabwin-1' });
    invoke.mockRejectedValue('Command not found');
    await tabwin.syncTabWindows();
    expect(tabwin.isDetached('panel-a')).toBe(true);
  });
});

describe('actions', () => {
  it('detachPanel calls browser_detach and records the window', async () => {
    invoke.mockResolvedValue({ windowLabel: 'astral-tabwin-3' });
    await tabwin.detachPanel('panel-a');
    expect(invoke).toHaveBeenCalledWith('browser_detach', { tabId: 'panel-a' });
    expect(tabwin.detachedInfo('panel-a')?.windowLabel).toBe('astral-tabwin-3');
  });

  it('detachPanel does nothing for a tab already in a window', async () => {
    tabwin.handleDetached({ tabId: 'panel-a', windowLabel: 'astral-tabwin-1' });
    await tabwin.detachPanel('panel-a');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('detachPanel rejects with Rust\'s message and marks nothing', async () => {
    invoke.mockRejectedValue('windows are not supported here');
    await expect(tabwin.detachPanel('panel-a')).rejects.toBe('windows are not supported here');
    expect(tabwin.isDetached('panel-a')).toBe(false);
  });

  it('attachPanel calls browser_attach', async () => {
    await tabwin.attachPanel('panel-a');
    expect(invoke).toHaveBeenCalledWith('browser_attach', { tabId: 'panel-a' });
  });
});
