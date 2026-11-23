// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/** The address-bar key: visibility, refresh races, the menu, and the live region. Runs under `vitest.solid.config.ts`. */

type State = {
  supported: boolean;
  eligible: boolean;
  reason: string | null;
  origin: string | null;
  hasPasswordField: boolean;
  entries: Array<{ id: string; origin: string; username: string; createdAt: number; updatedAt: number; lastUsedAt: number | null }>;
};
const entry = { id: 'e1', origin: 'https://example.com', username: 'ana', createdAt: 1, updatedAt: 1, lastUsedAt: null };
const base: State = { supported: true, eligible: true, reason: null, origin: 'https://example.com', hasPasswordField: true, entries: [entry] };

const calls: Array<[string, unknown]> = [];
let stateReplies: Array<() => Promise<State>> = [];
let fillError: string | null = null;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
    if (c === 'passwords_tab_state') {
      const next = stateReplies.shift();
      return next ? next() : base;
    }
    if (c === 'passwords_fill_tab' && fillError) throw fillError;
    return null;
  }),
}));
const listeners = new Map<string, Array<(e: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, [...(listeners.get(name) ?? []), cb]);
    return () => {};
  }),
}));

const { PasswordsKey } = await import('./PasswordsKey');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const fire = async (name: string, payload: unknown) => {
  (listeners.get(name) ?? []).forEach((h) => h({ payload }));
  await settle();
};
const key = () => document.querySelector<HTMLButtonElement>('[data-passwords-key]');
const menu = () => document.querySelector<HTMLElement>('[data-passwords-menu]');
const live = () => document.querySelector<HTMLElement>('[data-passwords-live]');
const states = () => calls.filter(([c]) => c === 'passwords_tab_state').length;

async function mount() {
  dispose = render(() => <PasswordsKey tabId="t1" />, host);
  await settle();
}

beforeEach(() => {
  setLanguage('en');
  calls.length = 0;
  listeners.clear();
  stateReplies = [];
  fillError = null;
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  host.remove();
  document.querySelectorAll('[data-passwords-menu]').forEach((e) => e.remove());
});

describe('PasswordsKey', () => {
  it('renders nothing when the tab is not eligible or not supported', async () => {
    stateReplies = [async () => ({ ...base, eligible: false, reason: 'ephemeral' })];
    await mount();
    expect(key()).toBeNull();
  });

  it('shows the key for an eligible tab even before a password field exists', async () => {
    stateReplies = [async () => ({ ...base, hasPasswordField: false, entries: [] })];
    await mount();
    expect(key()).not.toBeNull();
  });

  it('re-reads the page when clicked, so a form drawn later by a single-page app appears in the menu', async () => {
    stateReplies = [async () => ({ ...base, hasPasswordField: false, entries: [] }), async () => ({ ...base, hasPasswordField: true, entries: [] })];
    await mount();
    expect(states()).toBe(1);
    key()!.click();
    await settle();
    expect(states()).toBe(2);
    expect(menu()).not.toBeNull();
    expect(menu()!.querySelector('[data-passwords-save-page]')).not.toBeNull();
  });

  it('does not open the menu when the refresh made the key go away', async () => {
    stateReplies = [async () => base, async () => ({ ...base, eligible: false, reason: 'shared with an AI agent' })];
    await mount();
    key()!.click();
    await settle();
    expect(menu()).toBeNull();
    expect(key()).toBeNull();
  });

  it('lets only the newest refresh write: a slow older answer is ignored', async () => {
    let releaseOld: (s: State) => void = () => {};
    stateReplies = [() => new Promise<State>((r) => (releaseOld = r)), async () => ({ ...base, entries: [] })];
    await mount();
    await fire('passwords:available', { tabId: 't1', origin: 'https://example.com', count: 0 });
    // The older answer (a stale "not eligible") arrives last and must not win.
    releaseOld({ ...base, eligible: false, reason: 'ephemeral' });
    await settle();
    expect(key()).not.toBeNull();
  });

  it('refreshes on passwords:changed for its own tab only', async () => {
    await mount();
    const before = states();
    await fire('passwords:changed', { tabId: 'other' });
    expect(states()).toBe(before);
    await fire('passwords:changed', { tabId: 't1' });
    expect(states()).toBe(before + 1);
  });

  it('fills the chosen login and announces a failure in a live region', async () => {
    await mount();
    key()!.click();
    await settle();
    fillError = 'passwords: more than one password field; click into the one to fill';
    menu()!.querySelector<HTMLButtonElement>('[data-passwords-fill="e1"]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_fill_tab', { tabId: 't1', id: 'e1' }]);
    expect(live()?.getAttribute('aria-live')).toBe('polite');
    expect(live()?.textContent).toContain('more than one password field');
  });

  it('announces a save from the page and refreshes the key', async () => {
    await mount();
    key()!.click();
    await settle();
    const before = states();
    menu()!.querySelector<HTMLButtonElement>('[data-passwords-save-page]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_save_from_tab', { tabId: 't1' }]);
    expect(live()?.textContent).toContain('Login saved.');
    expect(states()).toBeGreaterThan(before);
  });
});
