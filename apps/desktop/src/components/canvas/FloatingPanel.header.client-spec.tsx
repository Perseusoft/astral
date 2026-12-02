// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Panel header budget (#163), through the real FloatingPanel at 280, 360, 480
 * and 720 px. jsdom has no layout, so the ResizeObserver is mocked and fed the
 * header width; the plan is a pure function of that width.
 *
 * Pins: the AI indicator is always drawn (an icon when narrow); what does not
 * fit is NOT drawn in the header and IS listed, with full text, in the `⋯`
 * menu; "Clear site data" and "Open this page in…" are reachable with
 * Developer mode off.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: FloatingPanel } = await import('./FloatingPanel');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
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
  id: 'p-hdr-1',
  kind: 'browser',
  serviceId: 'browser',
  title: 'Example',
  items: [],
  width: 720,
  height: 500,
  browserUrl: 'https://example.com',
  browserProfile: { kind: 'project', id: 'shop', label: 'Shop staging' },
} as unknown as PanelType;

let observers: Array<(entries: Array<{ contentRect: { width: number } }>) => void> = [];
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const resizeTo = async (width: number) => {
  for (const cb of observers) cb([{ contentRect: { width } }]);
  await settle();
};
const openMenu = async () => {
  q('[data-devmenu-button]')!.click();
  await settle();
};
const inHeader = (sel: string) => q(`[data-tour="panel-header"] ${sel}`);

async function mount(devOn: boolean, width: number) {
  dev.applyDevMcpStatus(status(devOn));
  dispose = render(() => <FloatingPanel panel={panel} />, host);
  await settle();
  await resizeTo(width);
}

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dev.resetDevMcpForTests();
  observers = [];
  globalThis.ResizeObserver = class {
    constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
      observers.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, toJSON: () => ({}) } as DOMRect;
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('panel header budget', () => {
  it('720 px: everything is drawn in full and nothing is listed in the menu', async () => {
    await mount(true, 720);
    expect(inHeader('[data-devmcp-share]')!.textContent).toContain('Share with AI');
    expect(inHeader('[data-profile-badge]')!.textContent).toContain('Shop staging');
    await openMenu();
    expect(q('[data-devmenu-overflow-group]')).toBeNull();
  });

  it('480 px: the least important text compacts to an icon with a tooltip, nothing moves yet', async () => {
    await mount(true, 470);
    const profile = inHeader('[data-profile-badge]')!;
    expect(profile.getAttribute('data-compact')).toBe('true');
    expect(profile.textContent).toBe('');
    expect(profile.getAttribute('aria-label')).toContain('Shop staging');
    expect(inHeader('[data-devmcp-share]')!.textContent).toContain('Share with AI');
    await openMenu();
    expect(q('[data-devmenu-overflow-group]')).toBeNull();
  });

  it('360 px: the profile badge leaves the header and is listed in the menu with its full text', async () => {
    await mount(true, 330);
    expect(inHeader('[data-profile-badge]')).toBeNull();
    expect(inHeader('[data-devmcp-share]')).not.toBeNull();
    await openMenu();
    expect(q('[data-devmenu-overflow="profile"]')!.textContent).toContain('Shop staging');
  });

  it('280 px: only the AI indicator survives of the badges; the rest is in the menu', async () => {
    await mount(true, 280);
    expect(inHeader('[data-devmcp-share]')).not.toBeNull();
    expect(inHeader('[data-devmcp-share]')!.getAttribute('data-compact')).toBe('true');
    expect(inHeader('[data-profile-badge]')).toBeNull();
    expect(inHeader('[data-resource-chip]')).toBeNull();
    await openMenu();
    expect(q('[data-devmenu-overflow="profile"]')).not.toBeNull();
    expect(q('[data-devmenu-item="clear"]')).not.toBeNull();
  });

  it('the AI indicator is present at every width', async () => {
    for (const width of [120, 280, 360, 480, 720]) {
      dispose?.();
      document.body.innerHTML = '';
      host = document.createElement('div');
      document.body.appendChild(host);
      observers = [];
      await mount(true, width);
      expect(inHeader('[data-devmcp-share]'), `width ${width}`).not.toBeNull();
    }
  });

  it('a width that grows again brings the badge back', async () => {
    await mount(true, 280);
    expect(inHeader('[data-profile-badge]')).toBeNull();
    await resizeTo(720);
    expect(inHeader('[data-profile-badge]')).not.toBeNull();
  });
});

describe('site actions with Developer mode off', () => {
  it.each([280, 360, 480, 720])('at %i px "Clear site data" and "Open this page in…" are in the menu, with no developer item', async (width) => {
    await mount(false, width);
    expect(inHeader('[data-devmcp-share]')).toBeNull();
    await openMenu();
    expect(q('[data-devmenu-item="clear"]')).not.toBeNull();
    expect(q('[data-devmenu-item="open-ephemeral"]')).not.toBeNull();
    expect(q('[data-devmenu-item="hard-reload"]')).toBeNull();
    expect(q('[data-devmenu-item="devmode"]')).toBeNull();
  });
});
