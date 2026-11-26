// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The topbar's "Open URL" pill and the history (#132): Escape closes the list
 * before the pill, a Private choice shows and asks nothing, and a submit notes
 * the typed address for the default profile only. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: the real database.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: Topbar } = await import('./Topbar');
const { OPEN_URL_BAR_EVENT } = await import('../../lib/tour-steps');

const ROWS = [{ url: 'https://docs.rs/serde', title: 'Serde docs', visitCount: 5, lastVisitMs: 1, source: 'history' }];
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const input = () => host.querySelector<HTMLInputElement>('input[role="combobox"]');
const select = () => host.querySelector<HTMLSelectElement>('select[data-url-profile]')!;
const options = () => [...host.querySelectorAll('[role="option"]')];

async function openPill() {
  window.dispatchEvent(new Event(OPEN_URL_BAR_EVENT));
  await wait(80);
}
async function type(text: string) {
  const el = input()!;
  el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(20);
}
const key = (k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  input()!.dispatchEvent(e);
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === 'history_query' ? ROWS : null));
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <Topbar chatHidden={false} onShowChat={() => {}} />, host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('Topbar URL pill history', () => {
  it('shows history rows and closes the list on the first Escape, the pill on the second', async () => {
    await openPill();
    await type('serde');
    expect(options().length).toBe(1);
    key('Escape');
    await wait(10);
    expect(options().length).toBe(0);
    expect(input()).not.toBeNull();
    key('Escape');
    await wait(10);
    expect(input()).toBeNull();
  });

  it('switching to Private drops the rows and asks nothing more', async () => {
    await openPill();
    await type('serde');
    expect(options().length).toBe(1);
    const before = calls('history_query').length;
    select().value = 'ephemeral';
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await wait(20);
    expect(options().length).toBe(0);
    await type('serde docs');
    expect(options().length).toBe(0);
    expect(calls('history_query').length).toBe(before);
  });

  it('a Private pill never calls history_query or history_note_typed, even on submit', async () => {
    await openPill();
    select().value = 'ephemeral';
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await wait(20);
    await type('docs.rs/serde');
    key('Enter');
    await wait(20);
    expect(calls('history_query').length).toBe(0);
    expect(calls('history_note_typed').length).toBe(0);
  });

  it('submit notes a typed address for the default profile', async () => {
    await openPill();
    await type('docs.rs/serde');
    key('Enter');
    await wait(20);
    expect(calls('history_note_typed')).toEqual([['history_note_typed', { url: 'https://docs.rs/serde' }]]);
  });

  it('submit of a search phrase notes nothing', async () => {
    await openPill();
    await type('rust book');
    key('Enter');
    await wait(20);
    expect(calls('history_note_typed').length).toBe(0);
  });
});
