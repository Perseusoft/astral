// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { createSignal } = await import('solid-js');
const { render } = await import('solid-js/web');

/** "Save for this site?" after a cross-origin fill (#170). Runs under `vitest.solid.config.ts`. */

const calls: Array<[string, unknown]> = [];
let resolveError: string | null = null;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
    if (c === 'passwords_copy_resolve' && resolveError) throw resolveError;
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

const { PasswordCopyBanner } = await import('./PasswordCopyBanner');
const { setLanguage } = await import('../../store/language');

const offer = { tabId: 't1', offerId: 'o1', origin: 'http://localhost:3001', fromOrigin: 'http://localhost:3000', username: 'ana' };
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let setUrl: (u: string | null) => void;
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const fire = async (payload: unknown) => {
  (listeners.get('passwords:offer-copy') ?? []).forEach((h) => h({ payload }));
  await settle();
};
const banner = () => document.querySelector<HTMLElement>('[data-passwords-copy]');
const resolves = () => calls.filter(([c]) => c === 'passwords_copy_resolve');

beforeEach(async () => {
  setLanguage('en');
  calls.length = 0;
  listeners.clear();
  resolveError = null;
  host = document.createElement('div');
  document.body.appendChild(host);
  const [url, set] = createSignal<string | null>('http://localhost:3001/login');
  setUrl = set;
  dispose = render(() => <PasswordCopyBanner tabId="t1" url={url()} />, host);
  await settle();
});
afterEach(() => {
  dispose?.();
  host.remove();
});

describe('PasswordCopyBanner', () => {
  it('shows nothing until Rust offers, and only for its own tab', async () => {
    expect(banner()).toBeNull();
    await fire({ ...offer, tabId: 'other' });
    expect(banner()).toBeNull();
    await fire(offer);
    expect(banner()!.textContent).toContain('Also save the login of ana from localhost:3000 for localhost:3001?');
    const save = document.querySelector<HTMLElement>('[data-passwords-copy-save]')!;
    expect(save.textContent).toBe('Save for localhost:3001');
    // Save is not the highlighted choice.
    expect(save.style.background).not.toContain('accent');
  });

  it('Save asks Rust to copy, quoting the offer id, and closes', async () => {
    await fire(offer);
    document.querySelector<HTMLButtonElement>('[data-passwords-copy-save]')!.click();
    await settle();
    expect(resolves()).toEqual([['passwords_copy_resolve', { tabId: 't1', action: 'save', offerId: 'o1' }]]);
    expect(banner()).toBeNull();
  });

  it('Not now dismisses; an error keeps the banner and shows the reason', async () => {
    await fire(offer);
    resolveError = 'passwords: this offer is no longer current';
    document.querySelector<HTMLButtonElement>('[data-passwords-copy-save]')!.click();
    await settle();
    expect(banner()!.textContent).toContain('this offer is no longer current');
    resolveError = null;
    document.querySelector<HTMLButtonElement>('[data-passwords-copy-dismiss]')!.click();
    await settle();
    expect(resolves()[1]).toEqual(['passwords_copy_resolve', { tabId: 't1', action: 'dismiss', offerId: 'o1' }]);
    expect(banner()).toBeNull();
  });

  it('navigating to another origin drops the offer', async () => {
    await fire(offer);
    setUrl('https://elsewhere.test/');
    await settle();
    expect(banner()).toBeNull();
    expect(resolves()).toEqual([['passwords_copy_resolve', { tabId: 't1', action: 'dismiss', offerId: 'o1' }]]);
  });
});
