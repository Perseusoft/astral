// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

/**
 * The browser panel header names the page: its <title> (Rust's `browser:page-title`), else the host without
 * `www.` (subdomains stay), from `browser:page-loaded`. Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => {};
  }),
}));

const { browserStore } = await import('./browser');
const open = (id: string, url: string) => browserStore.mount(id, url, { x: 0, y: 0, w: 10, h: 10 }).catch(() => {});
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const fire = async (name: string, payload: unknown) => {
  await settle();
  handlers.get(name)!({ payload });
};

describe('browser panel title', () => {
  it('shows the host without www. when the page has no title, and keeps a subdomain', async () => {
    await open('t1', 'https://www.facebook.com/');
    await fire('browser:page-loaded', { tab_id: 't1', url: 'https://www.facebook.com/' });
    expect(browserStore.title('t1')).toBe('facebook.com');
    await fire('browser:page-title', { tab_id: 't1', title: '' });
    expect(browserStore.title('t1')).toBe('facebook.com');
    await fire('browser:page-loaded', { tab_id: 't1', url: 'https://m.facebook.com/home' });
    expect(browserStore.title('t1')).toBe('m.facebook.com');
  });

  it("uses the page's title when it has one", async () => {
    await open('t2', 'https://www.facebook.com/');
    await fire('browser:page-loaded', { tab_id: 't2', url: 'https://www.facebook.com/' });
    await fire('browser:page-title', { tab_id: 't2', title: 'Facebook – log in or sign up' });
    expect(browserStore.title('t2')).toBe('Facebook – log in or sign up');
  });
});
