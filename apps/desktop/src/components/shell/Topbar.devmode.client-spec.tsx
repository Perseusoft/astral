// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The topbar's Resources button is a Developer-mode surface (#158): absent with
 * the mode off, present with it on. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: Topbar } = await import('./Topbar');
const dev = await import('../../store/devmcp');
import type { DevMcpStatus } from '../../lib/commands';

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

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dev.resetDevMcpForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <Topbar chatHidden={false} onShowChat={() => {}} />, host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('Topbar Resources button', () => {
  it('is absent with Developer mode off and present with it on', async () => {
    dev.applyDevMcpStatus(status(false));
    await settle();
    expect(host.querySelector('[data-resources-open]')).toBeNull();
    dev.applyDevMcpStatus(status(true));
    await settle();
    expect(host.querySelector('[data-resources-open]')).not.toBeNull();
  });
});
