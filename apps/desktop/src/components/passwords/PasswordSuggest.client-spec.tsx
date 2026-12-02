// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/** The saved-login suggestions of a tab (#116). Runs under `vitest.solid.config.ts`. */

const calls: Array<[string, unknown]> = [];
let pickError: string | null = null;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
    if (c === 'passwords_suggest_pick' && pickError) throw pickError;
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

const { PasswordSuggest, PICK_GUARD_MS } = await import('./PasswordSuggest');
const { setLanguage } = await import('../../store/language');

const ana = { id: 'e1', origin: 'https://example.com', username: 'ana@example.com', createdAt: 1, updatedAt: 1, lastUsedAt: null };
const bob = { id: 'e2', origin: 'https://example.com', username: 'bob', createdAt: 1, updatedAt: 1, lastUsedAt: null };
const show = (tabId = 't1', suggestionId = 's1') => ({ kind: 'show', tabId, suggestionId, origin: 'https://example.com', entries: [ana, bob] });

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const fire = async (name: string, payload: unknown) => {
  (listeners.get(name) ?? []).forEach((h) => h({ payload }));
  await settle();
};
const box = () => document.querySelector<HTMLElement>('[data-passwords-suggest]');
const option = (id: string) => document.querySelector<HTMLButtonElement>(`[data-passwords-suggest-pick="${id}"]`);
const fills = () => calls.filter(([c]) => c === 'passwords_suggest_pick' || c === 'passwords_fill_tab');
const click = (el: HTMLElement, detail = 1) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

async function mount() {
  dispose = render(() => <PasswordSuggest tabId="t1" />, host);
  await settle();
}
const enter = () => box()!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));

beforeEach(() => {
  setLanguage('en');
  calls.length = 0;
  listeners.clear();
  pickError = null;
  vi.useRealTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  host.remove();
  vi.useRealTimers();
});

describe('PasswordSuggest', () => {
  it('shows nothing until Rust raises a suggestion for this tab', async () => {
    await mount();
    expect(box()).toBeNull();
    await fire('passwords:suggest', show('another-tab'));
    expect(box()).toBeNull();
    await fire('passwords:suggest', show());
    expect(box()).not.toBeNull();
    expect(box()!.getAttribute('aria-label')).toBe('Saved logins for example.com');
    expect(option('e1')!.textContent).toBe('ana@example.com');
    expect(option('e2')!.getAttribute('aria-label')).toBe('Fill the login of bob');
    expect(fills()).toEqual([]);
  });

  it('a pick fills the chosen login through Rust, quoting the list id', async () => {
    await mount();
    await fire('passwords:suggest', show('t1', 'sugg-42'));
    await new Promise((r) => setTimeout(r, PICK_GUARD_MS + 20));
    enter();
    click(option('e2')!);
    await settle();
    expect(fills()).toEqual([['passwords_suggest_pick', { tabId: 't1', suggestionId: 'sugg-42', id: 'e2' }]]);
    expect(box()).toBeNull();
  });

  it('ignores a pointer click unless the pointer moved into the list after it appeared', async () => {
    await mount();
    await fire('passwords:suggest', show());
    await new Promise((r) => setTimeout(r, PICK_GUARD_MS + 20));
    click(option('e1')!);
    await settle();
    expect(fills()).toEqual([]);
    expect(box()).not.toBeNull();
  });

  it('ignores a pointer click right after the list appeared, but not Enter on a focused entry', async () => {
    await mount();
    await fire('passwords:suggest', show());
    enter();
    click(option('e1')!);
    await settle();
    expect(fills()).toEqual([]);
    expect(box()).not.toBeNull();
    // A keyboard activation (detail 0) is deliberate.
    click(option('e1')!, 0);
    await settle();
    expect(fills()).toEqual([['passwords_suggest_pick', { tabId: 't1', suggestionId: 's1', id: 'e1' }]]);
  });

  it('Escape in the list closes it, gives the page the keyboard back, and fills nothing', async () => {
    await mount();
    await fire('passwords:suggest', show());
    option('e1')!.focus();
    key(option('e1')!, 'Escape');
    await settle();
    expect(box()).toBeNull();
    expect(calls).toContainEqual(['passwords_suggest_close', { tabId: 't1', suggestionId: 's1', refocus: true }]);
    expect(fills()).toEqual([]);
  });

  it('Escape or typing in the field (dismiss) and navigation close it', async () => {
    await mount();
    await fire('passwords:suggest', show());
    await fire('passwords:suggest', { kind: 'dismiss', tabId: 't1' });
    expect(box()).toBeNull();
    await fire('passwords:suggest', show());
    await fire('browser:page-loaded', { tab_id: 't1' });
    expect(box()).toBeNull();
    expect(fills()).toEqual([]);
  });

  it('a blur to the page closes it; a blur caused by pressing into the list does not', async () => {
    await mount();
    await fire('passwords:suggest', show());
    await fire('passwords:suggest', { kind: 'blur', tabId: 't1' });
    await new Promise((r) => setTimeout(r, 200));
    expect(box()).toBeNull();
    expect(calls).toContainEqual(['passwords_suggest_close', { tabId: 't1', suggestionId: 's1', refocus: false }]);

    await fire('passwords:suggest', show('t1', 's2'));
    option('e1')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await fire('passwords:suggest', { kind: 'blur', tabId: 't1' });
    await new Promise((r) => setTimeout(r, 200));
    expect(box()).not.toBeNull();
  });

  it('a blur followed at once by a new list (Tab to the next field) leaves the new list up', async () => {
    await mount();
    await fire('passwords:suggest', show('t1', 's1'));
    await fire('passwords:suggest', { kind: 'blur', tabId: 't1' });
    await new Promise((r) => setTimeout(r, 20));
    await fire('passwords:suggest', show('t1', 's2'));
    await new Promise((r) => setTimeout(r, 200));
    expect(box()).not.toBeNull();
    expect(calls.filter(([c]) => c === 'passwords_suggest_close')).toEqual([]);
  });

  it('a click elsewhere in the window closes it', async () => {
    await mount();
    await fire('passwords:suggest', show());
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(box()).toBeNull();
    expect(fills()).toEqual([]);
  });

  it('ArrowDown from the field moves the keyboard into the list; arrows move between logins', async () => {
    await mount();
    await fire('passwords:suggest', show());
    await fire('passwords:suggest', { kind: 'down', tabId: 't1' });
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement).toBe(option('e1'));
    key(option('e1')!, 'ArrowRight');
    expect(document.activeElement).toBe(option('e2'));
    key(option('e2')!, 'ArrowRight');
    // The "Other site…" chip is the last stop, then it wraps.
    expect(document.activeElement).toBe(document.querySelector('[data-passwords-suggest-other]'));
    key(document.activeElement as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(option('e1'));
    expect(fills()).toEqual([]);
  });

  it('a refused pick is announced', async () => {
    pickError = 'passwords: this offer is no longer current';
    await mount();
    await fire('passwords:suggest', show());
    click(option('e1')!, 0);
    await settle();
    expect(document.querySelector('[data-passwords-suggest-live]')!.textContent).toBe('Passwords: this offer is no longer current');
  });

  it('the close button closes without filling', async () => {
    await mount();
    await fire('passwords:suggest', show());
    click(document.querySelector<HTMLButtonElement>('[data-passwords-suggest-close]')!);
    await settle();
    expect(box()).toBeNull();
    expect(fills()).toEqual([]);
  });

  it('unmounting (panel minimised or closed) tells Rust the list is gone', async () => {
    await mount();
    await fire('passwords:suggest', show());
    dispose?.();
    dispose = undefined;
    expect(calls).toContainEqual(['passwords_suggest_close', { tabId: 't1', suggestionId: 's1', refocus: false }]);
    expect(fills()).toEqual([]);
  });

  it('closing clears an earlier pick error', async () => {
    pickError = 'passwords: no password field found on this page';
    await mount();
    await fire('passwords:suggest', show());
    click(option('e1')!, 0);
    await settle();
    const live = () => document.querySelector('[data-passwords-suggest-live]')!.textContent;
    expect(live()).toBe('Passwords: no password field found on this page');
    await fire('passwords:suggest', show('t1', 's2'));
    click(document.querySelector<HTMLButtonElement>('[data-passwords-suggest-close]')!);
    await settle();
    expect(live()).toBe('');
  });

  it('keeps the close button outside the scrolling list of logins', async () => {
    await mount();
    await fire('passwords:suggest', show());
    const list = document.querySelector('[data-passwords-suggest-list]')!;
    expect(list.contains(option('e1'))).toBe(true);
    expect(list.contains(document.querySelector('[data-passwords-suggest-close]'))).toBe(false);
  });

  it('labels a login saved for another origin with where it is from, and offers the picker', async () => {
    await mount();
    const other = { ...ana, id: 'e9', origin: 'http://localhost:3000', username: 'ola' };
    await fire('passwords:suggest', { kind: 'show', tabId: 't1', suggestionId: 's1', origin: 'http://localhost:3001', entries: [{ ...bob, origin: 'http://localhost:3001' }, other] });
    expect(option('e2')!.textContent).toBe('bob');
    expect(option('e9')!.textContent).toBe('ola · from localhost:3000');
    expect(option('e9')!.getAttribute('aria-label')).toBe('Fill the login of ola saved for localhost:3000');
    expect(fills()).toEqual([]);
    // Nothing is pre-selected.
    expect(document.activeElement).not.toBe(option('e9'));
  });

  it('"Other site…" closes the list and asks the key menu for the picker, filling nothing', async () => {
    await mount();
    await fire('passwords:suggest', show());
    const asked: unknown[] = [];
    const h = (e: Event) => asked.push((e as CustomEvent).detail);
    window.addEventListener('astral:passwords-open-picker', h);
    click(document.querySelector<HTMLButtonElement>('[data-passwords-suggest-other]')!);
    await settle();
    window.removeEventListener('astral:passwords-open-picker', h);
    expect(asked).toEqual(['t1']);
    expect(box()).toBeNull();
    expect(fills()).toEqual([]);
  });
});
