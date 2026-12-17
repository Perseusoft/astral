// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The Requests panel reflows with its own width (#212): below 760px the list column is a drawer
 * behind a toggle, below 520px Save / Save as become icon buttons, and Send is always rendered.
 * jsdom has no layout, so a fake ResizeObserver reports the width the test chooses.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const observers: Array<(w: number) => void> = [];
class FakeResizeObserver {
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    observers.push((w) => this.cb([{ contentRect: { width: w } } as ResizeObserverEntry], this as unknown as ResizeObserver));
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', FakeResizeObserver);

const { RequestsPanel } = await import('./RequestsPanel');
const store = await import('../../store/requests');
const dev = await import('../../store/devmcp');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
import type { DevMcpStatus } from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const resize = async (w: number) => {
  observers.forEach((fire) => fire(w));
  await settle();
};

const project = {
  root: '/work/shop', name: 'shop', defaultEnv: 'local',
  envs: [{ name: 'local', baseUrl: 'http://127.0.0.1:4555', origin: 'http://127.0.0.1:4555', protected: false }],
  vars: [], envVars: {},
};
const briefs = [{ id: 'ping', name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping', transport: 'auto', summary: 'ping' }];
const saved = { ping: { version: 1, name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping' } };

beforeEach(async () => {
  setLanguage('en');
  dev.applyDevMcpStatus({
    settings: { enabled: true, scope: 'shared', groups: {} },
    listening: true, platformSupported: true, connectCommand: 'astral-mcp', clients: [], sharedTabs: [],
  } as unknown as DevMcpStatus);
  store.resetRequestsForTests();
  dataStore.clear();
  observers.length = 0;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case 'requests_projects': return [project];
      case 'requests_list': return briefs;
      case 'requests_get': return (saved as Record<string, unknown>)[args.id as string];
      case 'requests_history':
      case 'requests_recents': return [];
      default: return null;
    }
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <RequestsPanel />, host);
  await settle();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe('Requests panel at different widths', () => {
  it('keeps the list column inline when wide', async () => {
    await resize(1000);
    expect(q('[data-requests-left]')).not.toBeNull();
    expect(q('[data-requests-left]')!.dataset.drawer).toBeUndefined();
    expect(q('[data-requests-list-toggle]')).toBeNull();
    expect(q('[data-requests-save]')!.textContent).toBe('Save');
  });

  it('collapses the list into a drawer when narrow, and closes it on pick', async () => {
    await resize(600);
    expect(q('[data-requests-left]')).toBeNull();
    const toggle = q('[data-requests-list-toggle]')!;
    expect(toggle.getAttribute('aria-label')).toBe('Show requests list');
    expect(toggle.title).toBe('Show requests list');
    toggle.click();
    await settle();
    expect(q('[data-requests-left]')!.dataset.drawer).toBe('true');
    q('[data-requests-item="ping"]')!.click();
    await settle();
    expect(q('[data-requests-left]')).toBeNull();
    expect((q('[data-requests-url]') as HTMLInputElement).value).toBe('{{baseUrl}}/ping');
  });

  it('keeps Save, Save as and Send reachable at the narrowest width', async () => {
    await resize(360);
    for (const sel of ['[data-requests-save]', '[data-requests-save-as]', '[data-requests-send]']) {
      expect(q(sel), sel).not.toBeNull();
    }
    expect(q('[data-requests-save]')!.getAttribute('aria-label')).toBe('Save');
    expect(q('[data-requests-save-as]')!.getAttribute('aria-label')).toBe('Save as…');
  });

  it('returns to the inline column when widened again', async () => {
    await resize(600);
    expect(q('[data-requests-left]')).toBeNull();
    await resize(900);
    expect(q('[data-requests-left]')).not.toBeNull();
    expect(q('[data-requests-list-toggle]')).toBeNull();
  });
});
