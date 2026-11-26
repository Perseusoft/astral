// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * A browser panel's address bar and the history (#132): `history_note_typed`
 * on Enter only for a typed address in a default-profile panel, and no
 * `history_query` in a private one. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: the real webview.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { dataStore } = await import('../../store/data');

type Profile = { kind: 'default' } | { kind: 'ephemeral' } | { kind: 'project'; id: string };
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === 'history_query' ? [] : null));
  dataStore.clear();
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

function mount(profile?: Profile) {
  const id = dataStore.spawnBrowserPanel('https://example.test/');
  dispose = render(
    () => <BrowserPanelBody panelId={id} initialUrl="https://example.test/" profile={profile} minimized={false} onResizeStart={() => {}} />,
    host,
  );
}
function address(): HTMLInputElement {
  const inputs = [...host.querySelectorAll<HTMLInputElement>('input')];
  const el = inputs.find((i) => i.type === 'text' || i.type === 'url' || i.type === '');
  if (!el) throw new Error('address input not found');
  return el;
}
async function typeAndEnter(text: string) {
  const el = address();
  el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(10);
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await wait(10);
}

describe('BrowserPanelBody history', () => {
  it('notes a hand-typed address on Enter in a default panel', async () => {
    mount();
    await typeAndEnter('docs.rs/serde');
    expect(calls('history_note_typed')).toEqual([['history_note_typed', { url: 'https://docs.rs/serde' }]]);
  });

  it('does not note a search phrase', async () => {
    mount({ kind: 'default' });
    await typeAndEnter('rust book');
    expect(calls('history_note_typed').length).toBe(0);
  });

  it('does not note in an ephemeral or a project panel', async () => {
    mount({ kind: 'ephemeral' });
    await typeAndEnter('docs.rs/serde');
    expect(calls('history_note_typed').length).toBe(0);
    dispose?.();
    host.innerHTML = '';
    mount({ kind: 'project', id: 'p1' });
    await typeAndEnter('docs.rs/serde');
    expect(calls('history_note_typed').length).toBe(0);
  });

  it('asks no history in an ephemeral panel', async () => {
    mount({ kind: 'ephemeral' });
    await typeAndEnter('rust');
    expect(calls('history_query').length).toBe(0);
  });
});
