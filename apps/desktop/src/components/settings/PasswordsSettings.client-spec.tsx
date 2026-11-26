// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Passwords, rendered for real with `invoke` mocked on the IPC
 * contract: the list, the in-app delete confirm, and that adding a login empties
 * the password field. Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const entries = [
  { id: 'a', origin: 'https://example.com', username: 'ana', createdAt: 1, updatedAt: 1, lastUsedAt: null },
  { id: 'b', origin: 'https://other.test', username: 'bob', createdAt: 1, updatedAt: 1, lastUsedAt: 1_700_000_000_000 },
];
let store = [...entries];
let supported = true;
const calls: Array<[string, unknown]> = [];
const invoke = vi.fn(async (cmd: string, args?: unknown) => {
  calls.push([cmd, args]);
  if (cmd === 'passwords_list') return store;
  if (cmd === 'passwords_supported') return supported;
  if (cmd === 'passwords_suggest_get') return true;
  if (cmd === 'passwords_never_list') return ['https://never.test'];
  if (cmd === 'passwords_delete') store = store.filter((e) => e.id !== (args as { id: string }).id);
  return null;
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (c: string, a?: unknown) => invoke(c, a) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: PasswordsSettings } = await import('./PasswordsSettings');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);

function type(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(async () => {
  setLanguage('en');
  store = [...entries];
  supported = true;
  calls.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <PasswordsSettings />, host);
  await settle();
});
afterEach(() => {
  dispose?.();
  host.remove();
});

describe('PasswordsSettings', () => {
  it('shows the suggestions switch on by default and turns it off (#116)', async () => {
    const toggle = q<HTMLButtonElement>('[data-passwords-suggest-toggle]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    await settle();
    expect(calls).toContainEqual(['passwords_suggest_set', { enabled: false }]);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });


  it('lists logins grouped by site and the never-save sites', () => {
    expect(host.querySelectorAll('[data-passwords-group]')).toHaveLength(2);
    expect(host.textContent).toContain('ana');
    expect(host.textContent).toContain('other.test');
    expect(host.textContent).toContain('Never used');
    expect(q('[data-passwords-never-row]')?.textContent).toContain('never.test');
  });

  it('asks in the app before deleting and only then calls passwords_delete', async () => {
    const del = vi.spyOn(window, 'confirm');
    q<HTMLButtonElement>('[data-passwords-entry="a"] [data-passwords-delete]')!.click();
    await settle();
    expect(q('[data-passwords-confirm]')).not.toBeNull();
    expect(calls.some(([c]) => c === 'passwords_delete')).toBe(false);
    q<HTMLButtonElement>('[data-passwords-confirm-yes]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_delete', { id: 'a' }]);
    expect(host.querySelector('[data-passwords-entry="a"]')).toBeNull();
    expect(del).not.toHaveBeenCalled();
  });

  it('cancelling the confirm deletes nothing', async () => {
    q<HTMLButtonElement>('[data-passwords-entry="a"] [data-passwords-delete]')!.click();
    await settle();
    q<HTMLButtonElement>('[data-passwords-confirm-cancel]')!.click();
    await settle();
    expect(q('[data-passwords-confirm]')).toBeNull();
    expect(calls.some(([c]) => c === 'passwords_delete')).toBe(false);
  });

  it('filters by the search box', async () => {
    type(q<HTMLInputElement>('[data-passwords-search]')!, 'bob');
    await settle();
    expect(host.querySelectorAll('[data-passwords-group]')).toHaveLength(1);
  });

  it('adds a login and empties the password field', async () => {
    q<HTMLButtonElement>('[data-passwords-add-open]')!.click();
    await settle();
    const pass = q<HTMLInputElement>('[data-passwords-password]')!;
    expect(pass.type).toBe('password');
    expect(pass.getAttribute('autocomplete')).toBe('off');
    type(q<HTMLInputElement>('[data-passwords-site]')!, 'https://new.test');
    type(q<HTMLInputElement>('[data-passwords-username]')!, 'carl');
    type(pass, 'hunter2');
    q<HTMLFormElement>('[data-passwords-add-form]')!.requestSubmit();
    await settle();
    expect(calls).toContainEqual(['passwords_add', { origin: 'https://new.test', username: 'carl', password: 'hunter2' }]);
    // The form closes; and no password is left in the DOM.
    expect(q('[data-passwords-add-form]')).toBeNull();
    expect(host.innerHTML).not.toContain('hunter2');
  });

  it('clears the password field when the add form is cancelled', async () => {
    q<HTMLButtonElement>('[data-passwords-add-open]')!.click();
    await settle();
    type(q<HTMLInputElement>('[data-passwords-password]')!, 'secret-value');
    q<HTMLButtonElement>('[data-passwords-add-cancel]')!.click();
    await settle();
    q<HTMLButtonElement>('[data-passwords-add-open]')!.click();
    await settle();
    expect(q<HTMLInputElement>('[data-passwords-password]')!.value).toBe('');
  });

  it('promises "Astral asks" only where tabs can capture and fill', async () => {
    expect(host.textContent).toContain('fills them only when you ask');
    dispose?.();
    host.remove();
    supported = false;
    host = document.createElement('div');
    document.body.appendChild(host);
    dispose = render(() => <PasswordsSettings />, host);
    await settle();
    expect(calls.some(([c]) => c === 'passwords_supported')).toBe(true);
    expect(host.textContent).not.toContain('fills them only when you ask');
    expect(host.textContent).toContain('not available on this platform yet');
  });
});
