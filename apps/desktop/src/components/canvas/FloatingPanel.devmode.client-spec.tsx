// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Developer-only panel chrome (#158): the Dev menu, the memory chip and the
 * error badge are drawn only while Developer mode is on; the profile badge is
 * a normal browsing indicator and stays. Stored data is not touched.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: FloatingPanel } = await import('./FloatingPanel');
const dev = await import('../../store/devmcp');
import type { DevMcpStatus } from '../../lib/commands';
import type { FloatingPanel as PanelType } from '../../store/data';

const status = (enabled: boolean): DevMcpStatus => ({
  settings: {
    enabled,
    scope: 'shared',
    groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
    slowApiMs: 1000,
  },
  listening: true,
  platformSupported: true,
  connectCommand: 'x',
  clients: [],
  sharedTabs: [],
});

const panel = {
  id: 'p-dev-1',
  kind: 'browser',
  serviceId: 'browser',
  title: 'Example',
  items: [],
  browserUrl: 'https://example.com',
  browserProfile: { kind: 'ephemeral' },
} as unknown as PanelType;

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const q = (sel: string) => host.querySelector(sel);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dev.resetDevMcpForTests();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('panel header chrome and Developer mode', () => {
  it('hides the developer chrome with the mode off; the profile badge and the site-action menu stay', async () => {
    dev.applyDevMcpStatus(status(false));
    dispose = render(() => <FloatingPanel panel={panel} />, host);
    await settle();
    // The `⋯` menu stays (clear site data, open in a profile); it holds no developer item.
    expect(q('[data-devmenu-button]')).not.toBeNull();
    expect(q('[data-resource-chip]')).toBeNull();
    expect(q('[data-error-badge]')).toBeNull();
    expect(q('[data-profile-badge="ephemeral"]')).not.toBeNull();
  });

  it('shows the sharing switch with the mode on, and a live switch brings it back', async () => {
    dev.applyDevMcpStatus(status(false));
    dispose = render(() => <FloatingPanel panel={panel} />, host);
    await settle();
    expect(q('[data-devmcp-share]')).toBeNull();
    dev.applyDevMcpStatus(status(true));
    await settle();
    expect(q(`[data-devmenu-button="${panel.id}"]`)).not.toBeNull();
    expect(q('[data-devmcp-share]')).not.toBeNull();
    expect(q('[data-profile-badge="ephemeral"]')).not.toBeNull();
  });
});
