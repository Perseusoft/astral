import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * #213: a page that loads in a private (ephemeral) tab is never recorded in the
 * visited-sites list (persisted in localStorage); a normal tab still is.
 */
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return Promise.resolve(() => {});
  },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }));
const recordSiteVisit = vi.fn();
vi.mock('./visited-sites', () => ({ recordSiteVisit: (url: string) => recordSiteVisit(url) }));

const { browserStore } = await import('./browser');
const bounds = { x: 0, y: 0, w: 100, h: 100 };
const load = (tab_id: string, url: string) => handlers.get('browser:page-loaded')!({ payload: { tab_id, url } });

describe('page-loaded and private tabs', () => {
  beforeEach(() => recordSiteVisit.mockClear());

  it('does not record a site loaded in an ephemeral tab', async () => {
    await browserStore.mount('priv-1', 'https://secret.test/', bounds, { kind: 'ephemeral' });
    load('priv-1', 'https://secret.test/');
    expect(recordSiteVisit).not.toHaveBeenCalled();
  });

  it('still records a site loaded in a normal tab', async () => {
    await browserStore.mount('norm-1', 'https://open.test/', bounds);
    load('norm-1', 'https://open.test/');
    expect(recordSiteVisit).toHaveBeenCalledWith('https://open.test/');
  });

  it('records again once the private tab is closed and its id is reused normally', async () => {
    await browserStore.mount('reuse-1', 'https://a.test/', bounds, { kind: 'ephemeral' });
    await browserStore.close('reuse-1');
    await browserStore.mount('reuse-1', 'https://a.test/', bounds);
    load('reuse-1', 'https://a.test/');
    expect(recordSiteVisit).toHaveBeenCalledTimes(1);
  });
});
