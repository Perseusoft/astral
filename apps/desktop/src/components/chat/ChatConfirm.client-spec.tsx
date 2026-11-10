// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The browsing agent's in-chat confirmation (#22), rendered for real: the
 * summary stays text, Decline has focus, Allow and Decline call
 * `chat_confirm_respond`, `chat:confirm-resolved` closes the prompt, several
 * requests can be pending, and a rejected answer shows the request as expired.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const { default: ChatConfirm } = await import('./ChatConfirm');
const store = await import('../../store/chat-confirm');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let unbridge: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const emit = async (name: string, payload: unknown) => {
  handlers.get(name)?.({ payload });
  await settle();
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const request = (id: string, summary = 'Submit a form: Click "Pay now"', origin: string | null = 'https://shop.example') => ({ id, tool: 'submit_form', summary, origin });

beforeEach(async () => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  handlers.clear();
  store.resetChatConfirmForTests();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  host = document.createElement('div');
  document.body.appendChild(host);
  unbridge = store.installChatConfirmBridge();
  await settle();
  dispose = render(() => <ChatConfirm />, host);
});

afterEach(() => {
  dispose?.();
  unbridge?.();
  dispose = undefined;
  unbridge = undefined;
  host.remove();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('ChatConfirm', () => {
  it('renders the summary as text and focuses Decline', async () => {
    const summary = 'Submit a form: <img src=x onerror=alert(1)> "checkout"';
    await emit('chat:confirm-request', request('c1', summary));
    expect(q('[data-chat-confirm-summary]')!.textContent).toBe(summary);
    expect(host.querySelector('img')).toBeNull();
    expect(q('[data-chat-confirm-origin]')!.textContent).toContain('https://shop.example');
    expect(q('[role="alertdialog"]')).not.toBeNull();
    expect(document.activeElement).toBe(q('[data-chat-confirm-decline]'));
  });

  it('Allow and Decline answer with the request id', async () => {
    await emit('chat:confirm-request', request('c1'));
    q<HTMLButtonElement>('[data-chat-confirm-allow]')!.click();
    await settle();
    expect(invoke).toHaveBeenCalledWith('chat_confirm_respond', { id: 'c1', allow: true });
    await emit('chat:confirm-request', request('c2'));
    q<HTMLButtonElement>('[data-chat-confirm="c2"] [data-chat-confirm-decline]')!.click();
    await settle();
    expect(invoke).toHaveBeenCalledWith('chat_confirm_respond', { id: 'c2', allow: false });
  });

  it('chat:confirm-resolved closes the prompt and shows the outcome', async () => {
    await emit('chat:confirm-request', request('c1'));
    await emit('chat:confirm-resolved', { id: 'c1', outcome: 'timeout' });
    expect(q('[data-chat-confirm]')).toBeNull();
    expect(q('[data-chat-confirm-outcome="timeout"]')!.textContent).toContain('Timed out');
  });

  it('keeps two pending requests apart', async () => {
    await emit('chat:confirm-request', request('c1'));
    await emit('chat:confirm-request', request('c2', 'Submit a form: other'));
    expect(host.querySelectorAll('[data-chat-confirm]').length).toBe(2);
    await emit('chat:confirm-resolved', { id: 'c1', outcome: 'allowed' });
    expect(host.querySelectorAll('[data-chat-confirm]').length).toBe(1);
    expect(q('[data-chat-confirm="c2"]')).not.toBeNull();
    expect(q('[data-chat-confirm-outcome="allowed"]')).not.toBeNull();
  });

  it('shows the request as expired when the answer is rejected', async () => {
    invoke.mockRejectedValueOnce('unknown confirmation id');
    await emit('chat:confirm-request', request('c1'));
    q<HTMLButtonElement>('[data-chat-confirm-allow]')!.click();
    await settle();
    expect(q('[data-chat-confirm]')).toBeNull();
    expect(q('[data-chat-confirm-outcome="expired"]')!.textContent).toContain('Expired');
  });
});
