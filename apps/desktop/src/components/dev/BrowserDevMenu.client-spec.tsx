// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { For, Show } = await import('solid-js');

/**
 * A browser panel's Dev menu and profile badge, through the real panel body.
 *
 * Pins: the badge shows for non-default profiles only; "Open this page in…"
 * creates a NEW panel whose `browser_tab_open` carries the chosen profile
 * (a live tab's profile cannot change), optionally closing the old one; a
 * default or agent-opened tab sends no `profile` at all; clear site data
 * sends the right kinds with `reload: true` after a confirmation that names
 * the host and the registrable-domain scope; hard reload calls Rust.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { BrowserPanelBody } = await import('../browser/BrowserPanelBody');
const { BrowserDevMenu } = await import('./BrowserDevMenu');
const { ProfileBadge } = await import('./PanelResourceChrome');
const { dataStore } = await import('../../store/data');
const dev = await import('../../store/devmcp');
const { resetBrowserProfilesForTests } = await import('../../store/browser-profiles');
const { setLanguage } = await import('../../store/language');
import type { BrowserProfileInfo } from '../../lib/commands';

const RECT = { x: 100, y: 120, left: 100, top: 120, right: 900, bottom: 720, width: 800, height: 600 };
const PROJECTS: BrowserProfileInfo[] = [
  { id: 'shop', label: 'Shop staging', createdAt: 1_700_000_000_000, uuid: 'u', inUse: false, openTabs: [] },
];

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const item = (id: string) => q<HTMLButtonElement>(`[data-devmenu-item="${id}"]`)!;

function mountCanvas(): void {
  dispose = render(
    () => (
      <For each={dataStore.panels}>
        {(p) => (
          <Show when={p.kind === 'browser'}>
            <div data-panel-id={p.id}>
              <ProfileBadge profile={p.browserProfile} />
              <BrowserDevMenu panelId={p.id} accent="#f00" />
              <BrowserPanelBody panelId={p.id} initialUrl={p.browserUrl ?? ''} minimized={false} onResizeStart={() => {}} profile={p.browserProfile} />
            </div>
          </Show>
        )}
      </For>
    ),
    host,
  );
}

function openMenu(panelId: string): void {
  q<HTMLButtonElement>(`[data-devmenu-button="${panelId}"]`)!.click();
}

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    if (cmd === 'browser_profiles_list') return Promise.resolve(PROJECTS);
    if (cmd === 'browser_tab_clear_site_data') {
      return Promise.resolve({ host: 'app.example.com', cleared: ['example.com'], kinds: args!.kinds, reloaded: true });
    }
    return Promise.resolve(null);
  });
  dev.resetDevMcpForTests();
  resetBrowserProfilesForTests(null);
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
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

const opensOf = (tabId: string) => calls('browser_tab_open').filter((c) => (c[1] as { tabId: string }).tabId === tabId);

describe('profile badge', () => {
  it('is absent for the default profile and present for ephemeral and project panels', async () => {
    const a = dataStore.spawnBrowserPanel('https://a.test/');
    const b = dataStore.spawnBrowserPanel('https://b.test/', { profile: { kind: 'ephemeral' } });
    const c = dataStore.spawnBrowserPanel('https://c.test/', { profile: { kind: 'project', id: 'shop', label: 'Shop staging' } });
    mountCanvas();
    await settle();
    expect(q(`[data-panel-id="${a}"] [data-profile-badge]`)).toBeNull();
    expect(q(`[data-panel-id="${b}"] [data-profile-badge]`)!.getAttribute('data-profile-badge')).toBe('ephemeral');
    expect(q(`[data-panel-id="${b}"] [data-profile-badge]`)!.textContent).toContain('Ephemeral');
    const project = q(`[data-panel-id="${c}"] [data-profile-badge]`)!;
    expect(project.getAttribute('data-profile-badge')).toBe('project');
    expect(project.textContent).toContain('Shop staging');
  });
});

describe('profile reaches browser_tab_open', () => {
  it('a default panel (and an agent-opened tab) sends no profile at all', async () => {
    const a = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    dev.handleOpenTabRequest({ requestId: 'r', tabId: 'panel-mcp-1', url: 'https://agent.test/' });
    await settle();
    expect(opensOf(a)[0][1]).not.toHaveProperty('profile');
    expect(opensOf('panel-mcp-1')[0][1]).not.toHaveProperty('profile');
  });

  it('a project panel sends its profile', async () => {
    const c = dataStore.spawnBrowserPanel('https://c.test/', { profile: { kind: 'project', id: 'shop' } });
    mountCanvas();
    await settle();
    expect(opensOf(c)[0][1]).toMatchObject({ tabId: c, url: 'https://c.test/', profile: { kind: 'project', id: 'shop' } });
  });
});

describe('open this page in another profile', () => {
  it('ephemeral: a new panel with the same URL, created on the ephemeral profile; the old one stays', async () => {
    const a = dataStore.spawnBrowserPanel('https://a.test/page');
    mountCanvas();
    await settle();
    openMenu(a);
    expect(q('[data-devmenu-profile]')!.textContent).toContain('Normal');
    item('open-ephemeral').click();
    await settle();
    expect(dataStore.panels).toHaveLength(2);
    const fresh = dataStore.panels.find((p) => p.id !== a)!;
    expect(fresh.browserProfile).toEqual({ kind: 'ephemeral' });
    expect(fresh.browserUrl).toBe('https://a.test/page');
    expect(opensOf(fresh.id)[0][1]).toMatchObject({ url: 'https://a.test/page', profile: { kind: 'ephemeral' } });
    expect(calls('browser_tab_close')).toHaveLength(0);
  });

  it('project from the list, closing the old panel when asked', async () => {
    const a = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    openMenu(a);
    item('close-old').click();
    item('open-project').click();
    await settle();
    expect(calls('browser_profiles_list')).toHaveLength(1);
    item('project-shop').click();
    await settle();
    expect(dataStore.panels.map((p) => p.id)).not.toContain(a);
    const fresh = dataStore.panels[0];
    expect(fresh.browserProfile).toEqual({ kind: 'project', id: 'shop', label: 'Shop staging' });
    expect(opensOf(fresh.id)[0][1]).toMatchObject({ profile: { kind: 'project', id: 'shop', label: 'Shop staging' } });
    expect(calls('browser_tab_close')).toEqual([['browser_tab_close', { tabId: a }]]);
  });

  it('a new project is named by the user and its id derived the way Rust validates', async () => {
    const a = dataStore.spawnBrowserPanel('https://a.test/');
    mountCanvas();
    await settle();
    openMenu(a);
    item('open-project').click();
    await settle();
    item('project-new').click();
    const input = q<HTMLInputElement>('[data-devmenu-new-name]')!;
    input.value = 'My App (staging)';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(q('[data-devmenu-new-id]')!.textContent).toContain('my-app-staging');
    item('project-create').click();
    await settle();
    const fresh = dataStore.panels.find((p) => p.id !== a)!;
    expect(fresh.browserProfile).toEqual({ kind: 'project', id: 'my-app-staging', label: 'My App (staging)' });
  });
});

describe('clear site data and hard reload', () => {
  it('confirms with the host and the registrable-domain scope, then clears storage kinds and reloads', async () => {
    const a = dataStore.spawnBrowserPanel('https://app.example.com/x', { profile: { kind: 'project', id: 'shop', label: 'Shop staging' } });
    mountCanvas();
    await settle();
    openMenu(a);
    item('clear').click();
    item('clear-storage').click();
    const confirm = q('[data-devmenu-confirm]')!;
    expect(confirm.textContent).toContain('app.example.com');
    expect(q('[data-devmenu-scope-note]')!.textContent).toMatch(/whole registrable domain of app\.example\.com/);
    expect(q('[data-devmenu-scope-note]')!.textContent).toContain('Shop staging');
    expect(calls('browser_tab_clear_site_data')).toHaveLength(0);
    item('clear-confirm').click();
    await settle();
    expect(calls('browser_tab_clear_site_data')).toEqual([
      ['browser_tab_clear_site_data', { tabId: a, kinds: ['localStorage', 'sessionStorage', 'indexedDB'], reload: true }],
    ]);
    expect(q('[data-devmenu-status="ok"]')!.textContent).toContain('example.com');
  });

  it('"Everything" sends kinds ["all"]', async () => {
    const a = dataStore.spawnBrowserPanel('https://example.com/');
    mountCanvas();
    await settle();
    openMenu(a);
    item('clear').click();
    item('clear-all').click();
    item('clear-confirm').click();
    await settle();
    expect(calls('browser_tab_clear_site_data')[0][1]).toEqual({ tabId: a, kinds: ['all'], reload: true });
  });

  it('hard reload is a developer item: absent with the mode off, calls Rust with it on', async () => {
    const off = dataStore.spawnBrowserPanel('https://off.test/');
    mountCanvas();
    await settle();
    openMenu(off);
    expect(q('[data-devmenu-item="hard-reload"]')).toBeNull();
    expect(item('clear')).not.toBeNull();
    dispose?.();
    dataStore.clear();
    dev.applyDevMcpStatus({
      settings: { enabled: true, scope: 'shared', groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false }, slowApiMs: 1000 },
      listening: true,
      platformSupported: true,
      connectCommand: 'x',
      clients: [],
      sharedTabs: [],
    });
    const a = dataStore.spawnBrowserPanel('https://example.com/');
    mountCanvas();
    await settle();
    openMenu(a);
    item('hard-reload').click();
    await settle();
    expect(calls('browser_tab_hard_reload')).toEqual([['browser_tab_hard_reload', { tabId: a }]]);
  });
});
