import { describe, it, expect, vi, beforeEach } from 'vitest';

const cmds = vi.hoisted(() => ({
  browserTabOpen: vi.fn(),
  browserTabSetBounds: vi.fn(),
  browserTabHide: vi.fn(),
  browserTabNavigate: vi.fn(),
  browserTabClose: vi.fn(),
  browserTabToggleDevtools: vi.fn(),
  browserTabClearSiteData: vi.fn(),
  browserTabHardReload: vi.fn(),
}));

vi.mock('../lib/commands', () => cmds);
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock('./visited-sites', () => ({ recordSiteVisit: () => {} }));

import { browserStore } from './browser';

const B = { x: 10, y: 20, w: 300, h: 200 };

beforeEach(() => {
  for (const fn of Object.values(cmds)) fn.mockReset().mockResolvedValue(undefined);
});

describe('browser store bounds de-duplication', () => {
  it('does not resend an unchanged frame, but sends a changed one', async () => {
    await browserStore.mount('t-dedupe', 'https://a.test', B);
    await browserStore.setBounds('t-dedupe', B);
    expect(cmds.browserTabSetBounds).not.toHaveBeenCalled();
    await browserStore.setBounds('t-dedupe', { ...B, w: 301 });
    expect(cmds.browserTabSetBounds).toHaveBeenCalledTimes(1);
  });

  it('does not re-send hide when already hidden, and shows again on the next frame', async () => {
    await browserStore.mount('t-hide', 'https://a.test', B);
    await browserStore.hide('t-hide');
    await browserStore.hide('t-hide');
    expect(cmds.browserTabHide).toHaveBeenCalledTimes(1);
    await browserStore.setBounds('t-hide', B);
    expect(cmds.browserTabSetBounds).toHaveBeenCalledTimes(1);
  });
});

describe('browser store navigation errors', () => {
  it('rolls back the history push, stops loading and records the error', async () => {
    await browserStore.mount('t-nav', 'https://a.test', B);
    cmds.browserTabNavigate.mockRejectedValueOnce(new Error('blocked'));
    await browserStore.navigate('t-nav', 'https://b.test');
    const p = browserStore.getPanel('t-nav')!;
    expect(p.history).toEqual(['https://a.test']);
    expect(p.current).toBe(0);
    expect(p.isLoading).toBe(false);
    expect(p.error).toBe('blocked');
    expect(p.failedUrl).toBe('https://b.test');
  });

  it('retries the failed URL and clears the error on success', async () => {
    await browserStore.mount('t-retry', 'https://a.test', B);
    cmds.browserTabNavigate.mockRejectedValueOnce(new Error('blocked'));
    await browserStore.navigate('t-retry', 'https://b.test');
    await browserStore.retry('t-retry');
    const p = browserStore.getPanel('t-retry')!;
    expect(cmds.browserTabNavigate).toHaveBeenLastCalledWith('t-retry', 'https://b.test');
    expect(p.error).toBeUndefined();
    expect(p.history).toEqual(['https://a.test', 'https://b.test']);
  });

  it('restores the position when back fails', async () => {
    await browserStore.mount('t-back', 'https://a.test', B);
    await browserStore.navigate('t-back', 'https://b.test');
    cmds.browserTabNavigate.mockRejectedValueOnce(new Error('nope'));
    await browserStore.back('t-back');
    expect(browserStore.getPanel('t-back')!.current).toBe(1);
    expect(browserStore.getPanel('t-back')!.isLoading).toBe(false);
  });
});
