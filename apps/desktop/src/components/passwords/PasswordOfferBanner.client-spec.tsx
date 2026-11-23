// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { createSignal } = await import('solid-js');

/** The per-tab "save password?" banner and its three actions. Runs under `vitest.solid.config.ts`. */

const calls: Array<[string, unknown]> = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (c: string, a?: unknown) => {
    calls.push([c, a]);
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
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const emit = async (payload: unknown) => {
  handlers.forEach((h) => h({ payload }));
  await settle();
};
const offer = (over: object = {}) => ({ tabId: 't1', origin: 'https://example.com', username: 'ana', isUpdate: false, ...over });
const q = (sel: string) => host.querySelector<HTMLElement>(sel);

beforeEach(async () => {
  setLanguage('en');
  calls.length = 0;
  handlers.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => {
    const [url, set] = createSignal('https://example.com/login');
    setUrl = set;
    return <PasswordOfferBanner tabId="t1" url={url()} />;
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
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'save' }]);
    expect(q('[data-passwords-offer]')).toBeNull();
  });

  it('says update for a changed password and resolves never / dismiss', async () => {
    await emit(offer({ isUpdate: true }));
    expect(q('[data-passwords-offer]')?.textContent).toContain('Update password for ana on example.com?');
    q('[data-passwords-offer-never]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'never' }]);
    await emit(offer());
    q('[data-passwords-offer-dismiss]')!.click();
    await settle();
    expect(calls).toContainEqual(['passwords_pending_resolve', { tabId: 't1', action: 'dismiss' }]);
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
});
