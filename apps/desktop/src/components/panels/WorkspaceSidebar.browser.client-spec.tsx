// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Browser panels in the Workspace sidebar's list: a row is named like the
 * panel header (the shown tab's page title, else its host without `www.`),
 * the filter finds it by that name, and a panel with tabs shows how many
 * (#214). Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => {};
  }),
}));

const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar');
const { dataStore } = await import('../../store/data');
const { browserStore } = await import('../../store/browser');
const { newTab, panelDisplayTitle } = await import('../../store/browser-tabs');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = () => new Promise((r) => setTimeout(r, 0));
const row = (id: string) => host.querySelector<HTMLElement>(`[data-workspace-panel="${id}"]`);

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dataStore.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  const input = host.querySelector<HTMLInputElement>('[data-workspace-filter]');
  if (input) {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  host.remove();
});

describe('browser rows in the Workspace list', () => {
  it('are named by the host before the page loads, then by its title, like the header', async () => {
    const id = dataStore.spawnBrowserPanel('https://www.example.test/docs');
    dispose = render(() => <WorkspaceSidebar open onClose={() => {}} />, host);
    expect(row(id)!.textContent).toContain('example.test');
    expect(row(id)!.textContent).not.toContain('Browser');

    await browserStore.mount(id, 'https://www.example.test/docs', { x: 0, y: 0, w: 100, h: 100 });
    handlers.get('browser:page-title')!({ payload: { tab_id: id, title: 'Example Docs' } });
    await settle();
    expect(row(id)!.textContent).toContain('Example Docs');
    expect(panelDisplayTitle(dataStore.panels[0]!)).toBe('Example Docs');
  });

  it('the filter finds a browser panel by its page title', async () => {
    const id = dataStore.spawnBrowserPanel('https://shop.test/');
    const other = dataStore.spawnBrowserPanel('https://news.test/');
    await browserStore.mount(id, 'https://shop.test/', { x: 0, y: 0, w: 100, h: 100 });
    handlers.get('browser:page-title')!({ payload: { tab_id: id, title: 'Cart checkout' } });
    dispose = render(() => <WorkspaceSidebar open onClose={() => {}} />, host);
    const input = host.querySelector<HTMLInputElement>('[data-workspace-filter]')!;
    input.value = 'checkout';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(row(id)).not.toBeNull();
    expect(row(other)).toBeNull();
  });

  it('shows the shown tab\'s name and a tab count for a panel with tabs', async () => {
    const id = dataStore.spawnBrowserPanel('https://one.test/');
    dispose = render(() => <WorkspaceSidebar open onClose={() => {}} />, host);
    expect(host.querySelector(`[data-ws-tab-count="${id}"]`)).toBeNull();
    newTab(id, 'https://two.test/');
    await settle();
    expect(row(id)!.textContent).toContain('two.test');
    const count = host.querySelector<HTMLElement>(`[data-ws-tab-count="${id}"]`)!;
    expect(count.textContent).toBe('2');
    expect(count.getAttribute('aria-label')).toBe('2 tabs');
  });
});
