// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { createSignal } = await import('solid-js');

/** The per-tab "save password?" banner and its three actions. Runs under `vitest.solid.config.ts`. */

const calls: Array<[string, unknown]> = [];
let failNext: string | null = null;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
    if (failNext) {
      const message = failNext;
      failNext = null;
      throw message;
    }
    return null;
  }),
}));
const handlers: Array<(e: { payload: unknown }) => void> = [];
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.push(cb);
    return () => {};
  }),
}));

const { PasswordOfferBanner } = await import('./PasswordOfferBanner');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let setUrl: (u: string) => void;
let setHidden: (h: boolean) => void;
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const emit = async (payload: unknown) => {
  handlers.forEach((h) => h({ payload }));
  await settle();
};
const offer = (over: object = {}) => ({ tabId: 't1', origin: 'https://example.com', username: 'ana', isUpdate: false, offerId: 'offer-1', ...over });
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);

beforeEach(async () => {
  setLanguage('en');
  calls.length = 0;
  failNext = null;
  handlers.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => {
    const [url, set] = createSignal('https://example.com/login');
    const [hidden, hide] = createSignal(false);
    setUrl = set;
    setHidden = hide;
    return <PasswordOfferBanner tabId="t1" url={url()} hidden={hidden()} />;
  }, host);
  await settle();
});
afterEach(() => {
  dispose?.();
  host.remove();
});

describe('PasswordOfferBanner', () => {
  it('is a polite live region and shows nothing until an offer arrives', () => {
    expect(q('[role="status"]')?.getAttribute('aria-live')).toBe('polite');
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('ignores offers for another tab', async () => {
    await emit(offer({ tabId: 'other' }));
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('asks to save and resolves with save', async () => {
    await emit(offer());
    expect(q('[data-passwords-offer]')?.textContent).toContain('Save password for ana on example.com?');
    q('[data-passwords-offer-save]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'save', offerId: 'offer-1' }]);
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('says update for a changed password and resolves never / dismiss', async () => {
    await emit(offer({ isUpdate: true }));
    expect(q('[data-passwords-offer]')?.textContent).toContain('Update password for ana on example.com?');
    q('[data-passwords-offer-never]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'never', offerId: 'offer-1' }]);
    await emit(offer());
    q('[data-passwords-offer-dismiss]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'dismiss', offerId: 'offer-1' }]);
  });

  it('goes away when the tab navigates to another origin, not within the same one', async () => {
    await emit(offer());
    setUrl('https://example.com/home');
    await settle();
    expect(q('[data-passwords-offer]')).not.toBeNull();
    setUrl('https://evil.test/');
    await settle();
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('answers with the offerId of the latest offer: a swapped login replaces the one shown', async () => {
    await emit(offer({ username: 'ana', offerId: 'offer-1' }));
    await emit(offer({ username: 'mallory', offerId: 'offer-2' }));
    expect(q('[data-passwords-offer]')?.textContent).toContain('mallory');
    q('[data-passwords-offer-save]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'save', offerId: 'offer-2' }]);
    expect(calls).not.toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'save', offerId: 'offer-1' }]);
  });

  it('keeps the offer and shows Rust\'s message when the answer fails, so the user can retry', async () => {
    await emit(offer());
    failNext = 'passwords: keychain: locked';
    q('[data-passwords-offer-save]')!.click();
    await settle();
    expect(q('[data-passwords-offer]')).not.toBeNull();
    expect(q('[data-passwords-offer]')?.textContent).toContain('Passwords: keychain: locked');
    expect(q<HTMLButtonElement>('[data-passwords-offer-save]')!.disabled).toBe(false);
    q('[data-passwords-offer-save]')!.click();
    await settle();
    expect(calls.filter(([c]) => c === 'passwords_pending_resolve')).toHaveLength(2);
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('keeps the offer while the panel is minimised and shows it again when restored', async () => {
    await emit(offer());
    expect(q('[data-passwords-offer]')).not.toBeNull();
    setHidden(true);
    await settle();
    expect(q('[data-passwords-offer]')).toBeNull();
    // An offer that arrives while minimised is kept too.
    await emit(offer({ username: 'bob', offerId: 'offer-9' }));
    expect(q('[data-passwords-offer]')).toBeNull();
    setHidden(false);
    await settle();
    expect(q('[data-passwords-offer]')?.textContent).toContain('bob');
    q('[data-passwords-offer-save]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'save', offerId: 'offer-9' }]);
  });
});
