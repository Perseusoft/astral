// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings, General, History (#132): the switch and the inline clear
 * confirmation, with mocked `history_*` commands. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: HistoryCard } = await import('./HistoryCard');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = (sel: string) => host.querySelector<HTMLButtonElement>(sel);
const click = (sel: string) => q(sel)!.click();

let enabled: boolean;
beforeEach(() => {
  enabled = true;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { enabled?: boolean }) => {
    if (cmd === 'history_enabled_get') return enabled;
    if (cmd === 'history_enabled_set') enabled = !!args?.enabled;
    return undefined;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <HistoryCard />, host);
});
afterEach(() => {
  dispose?.();
  host.remove();
  document.body.innerHTML = '';
});

describe('history settings', () => {
  it('reads the current value and writes the switch', async () => {
    enabled = false;
    dispose?.();
    host.innerHTML = '';
    dispose = render(() => <HistoryCard />, host);
    await wait();
    expect(q('[data-history-enabled]')!.getAttribute('aria-checked')).toBe('false');
    click('[data-history-enabled]');
    await wait();
    expect(calls('history_enabled_set')).toEqual([['history_enabled_set', { enabled: true }]]);
    expect(q('[data-history-enabled]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('clearing asks inline first, then clears and shows a done state', async () => {
    await wait();
    click('[data-history-clear]');
    expect(calls('history_clear').length).toBe(0);
    expect(q('[data-history-clear-confirm]')).not.toBeNull();
    click('[data-history-clear-confirm]');
    await wait();
    expect(calls('history_clear').length).toBe(1);
    expect(q('[data-history-cleared]')).not.toBeNull();
    expect(q('[data-history-clear]')).not.toBeNull();
  });

  it('cancel leaves the history alone', async () => {
    await wait();
    click('[data-history-clear]');
    click('[data-history-clear-cancel]');
    expect(calls('history_clear').length).toBe(0);
    expect(q('[data-history-clear]')).not.toBeNull();
    expect(q('[data-history-clear-confirm]')).toBeNull();
  });

  it('shows an error when clearing fails', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'history_clear') throw new Error('boom');
      return true;
    });
    await wait();
    click('[data-history-clear]');
    click('[data-history-clear-confirm]');
    await wait();
    expect(q('[data-history-error]')).not.toBeNull();
  });
});
