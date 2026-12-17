// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * With the agentic chat off (#209) the input bar only searches and opens URLs: no agent turn and
 * no message in the chat history. Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: InputBar } = await import('./InputBar');
const { setChatEnabled } = await import('../../store/chat-enabled');
const { chatStore } = await import('../../store/chat');
const { dataStore } = await import('../../store/data');

let dispose: (() => void) | undefined;
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const field = () => document.querySelector<HTMLInputElement>('input[type="text"]')!;
const submit = async (text: string) => {
  field().value = text;
  field().dispatchEvent(new Event('input', { bubbles: true }));
  field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settle();
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  chatStore.clearMessages();
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  setChatEnabled(false);
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <InputBar />, host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  setChatEnabled(true);
});

describe('the input bar with the agentic chat off', () => {
  it('uses the search placeholder, not the one that asks the agent', () => {
    expect(field().placeholder).toBe('Search or type a URL...');
  });

  it('opens a URL in a browser tab without an agent turn or a chat message', async () => {
    await submit('example.com/page');
    expect(dataStore.panels.some((p) => p.kind === 'browser' && p.browserUrl === 'https://example.com/page')).toBe(true);
    expect(invoke.mock.calls.filter((c) => String(c[0]).startsWith('agent_'))).toEqual([]);
    expect(chatStore.messages).toHaveLength(0);
  });

  it('searches for anything else, again without a chat message', async () => {
    await submit('best espresso grinder');
    const tab = dataStore.panels.find((p) => p.kind === 'browser');
    expect(tab?.browserUrl).toContain('espresso');
    expect(chatStore.messages).toHaveLength(0);
    expect(invoke.mock.calls.filter((c) => String(c[0]).startsWith('agent_'))).toEqual([]);
  });
});
