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
const allLogins = [
  { id: 'e1', origin: 'https://example.com', username: 'ana', createdAt: 1, updatedAt: 1, lastUsedAt: null },
  { id: 'x1', origin: 'https://other.test', username: 'olga', createdAt: 1, updatedAt: 1, lastUsedAt: null },
  { id: 'x2', origin: 'http://localhost:3000', username: 'pablo', createdAt: 1, updatedAt: 1, lastUsedAt: null },
];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
    if (c === 'passwords_tab_state') {
      const next = stateReplies.shift();
      return next ? next() : base;
    }
    if (c === 'passwords_list') return allLogins;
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

  it('"Use a login from another site…" lists the other sites, searches them and fills only the one chosen', async () => {
    await mount();
    key()!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-passwords-other-open]')!.click();
    await settle();
    const fillBtn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-passwords-other-fill="${id}"]`);
    // The page's own site is above, not in the picker; nothing is filled by opening it.
    expect(fillBtn('e1')).toBeNull();
    expect(fillBtn('x1')!.textContent).toBe('olga · saved for other.test');
    expect(fillBtn('x2')!.textContent).toBe('pablo · saved for localhost:3000');
    expect(calls.filter(([c]) => c.startsWith('passwords_fill'))).toEqual([]);
    const input = document.querySelector<HTMLInputElement>('[data-passwords-other-search]')!;
    input.value = 'local';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await settle();
    expect(fillBtn('x1')).toBeNull();
    expect(document.querySelector('[data-passwords-menu]')!.textContent).toContain('Fill into example.com');
    // A pointer click right after the picker opened, or before the pointer moved inside it, is ignored.
    const click = (el: HTMLElement, detail: number) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    click(fillBtn('x2')!, 1);
    await settle();
    expect(calls.filter(([c]) => c.startsWith('passwords_fill'))).toEqual([]);
    document.querySelector('[data-passwords-menu]')!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
    click(fillBtn('x2')!, 1);
    await settle();
    expect(calls.filter(([c]) => c.startsWith('passwords_fill'))).toEqual([]);
    await new Promise((r) => setTimeout(r, 520));
    // Enter and Space (detail 0) never wait; a pointer click now counts. The page origin is pinned.
    click(fillBtn('x2')!, 1);
    await settle();
    expect(calls.filter(([c]) => c.startsWith('passwords_fill'))).toEqual([['passwords_fill_other_tab', { tabId: 't1', id: 'x2', pageOrigin: 'https://example.com' }]]);
    expect(menu()).toBeNull();
  });

  it('the suggestion list can open the menu on the picker', async () => {
    await mount();
    window.dispatchEvent(new CustomEvent('astral:passwords-open-picker', { detail: 'other-tab' }));
    await settle();
    expect(menu()).toBeNull();
    window.dispatchEvent(new CustomEvent('astral:passwords-open-picker', { detail: 't1' }));
    await settle();
    expect(document.querySelector('[data-passwords-other-search]')).not.toBeNull();
  });
});
