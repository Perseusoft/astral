// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings, Content blocking (#19), with mocked `adblock_*` commands. Runs only
 * under `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: AdblockCard } = await import('./AdblockCard');
const { resetAdblockStatusForTests } = await import('../../store/adblock');

const list = { id: 'easylist', name: 'EasyList', url: 'https://example.invalid/e.txt', updatedAt: Date.now() - 3 * 3600_000, ruleCount: 1234, state: 'ready' };
let status: Record<string, unknown>;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

async function mount() {
  dispose = render(() => <AdblockCard />, host);
  await wait();
}

beforeEach(() => {
  resetAdblockStatusForTests();
  status = { enabled: true, supported: true, lists: [list], ready: true };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { enabled?: boolean }) => {
    if (cmd === 'adblock_set_enabled') status = { ...status, enabled: !!args?.enabled };
    return status;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  document.body.innerHTML = '';
});

describe('AdblockCard', () => {
  it('lists each filter list with its rules and age', async () => {
    await mount();
    const row = q('[data-adblock-list="easylist"]').textContent!;
    expect(row).toContain('EasyList');
    expect(row).toContain('Ready');
    expect(row).toContain('3h ago');
    expect(row).toContain('1,234 rules');
  });

  it('the switch calls adblock_set_enabled', async () => {
    await mount();
    expect(q('[data-adblock-enabled]').getAttribute('aria-checked')).toBe('true');
    q('[data-adblock-enabled]').click();
    await wait();
    expect(calls('adblock_set_enabled')[0][1]).toEqual({ enabled: false });
    expect(q('[data-adblock-enabled]').getAttribute('aria-checked')).toBe('false');
  });

  it('disables the update button while the lists download', async () => {
    let finish!: () => void;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'adblock_refresh_lists') await new Promise<void>((r) => (finish = r));
      return status;
    });
    await mount();
    q('[data-adblock-update]').click();
    await wait();
    expect(q<HTMLButtonElement>('[data-adblock-update]').disabled).toBe(true);
    expect(q('[data-adblock-progress]').textContent).toBe('Updating lists...');
    finish();
    await wait();
    expect(q<HTMLButtonElement>('[data-adblock-update]').disabled).toBe(false);
    expect(calls('adblock_refresh_lists')).toHaveLength(1);
  });

  it('disables the controls where blocking is not supported', async () => {
    status = { enabled: true, supported: false, lists: [{ ...list, state: 'unsupported', updatedAt: null, ruleCount: 0 }], ready: false };
    await mount();
    expect(q<HTMLButtonElement>('[data-adblock-enabled]').disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-adblock-update]').disabled).toBe(true);
    expect(q('[data-adblock-card]').textContent).toContain('Not available on this platform yet');
    q('[data-adblock-enabled]').click();
    expect(calls('adblock_set_enabled')).toHaveLength(0);
  });
});
