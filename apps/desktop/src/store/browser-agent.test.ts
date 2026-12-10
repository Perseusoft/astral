// @vitest-environment jsdom
/**
 * The chat's browser mode (#17), main-window half: the privacy notice per
 * chat, the IPC argument shapes of agent_browser_turn / _stop / _reset, live
 * `chat-browser:step` events folded into the turn's message, how a turn ends
 * (answer, error code, stop), and the tab/sites the chat controls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const ba = await import('./browser-agent');
const { chatStore } = await import('./chat');
const { setChatEnabled } = await import('./chat-enabled');
const { dataStore } = await import('./data');
import type { BrowserTurnResult } from '../lib/commands';

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** agent_browser_turn answers when the test says so. */
function deferTurn(): { resolve: (r: BrowserTurnResult) => void; reject: (e: unknown) => void } {
  let resolve!: (r: BrowserTurnResult) => void;
  let reject!: (e: unknown) => void;
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'agent_browser_turn') {
      return new Promise<BrowserTurnResult>((res, rej) => {
        resolve = res;
        reject = rej;
      });
    }
    return Promise.resolve(cmd === 'agent_browser_stop' ? true : null);
  });
  return {
    resolve: (r) => resolve(r),
    reject: (e) => reject(e),
  };
}

const lastAssistant = () => [...chatStore.messages].reverse().find((m) => m.role === 'assistant')!;

beforeEach(() => {
  setChatEnabled(true); // browser mode needs the agentic chat (#209)
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  handlers.clear();
  ba.resetBrowserAgentForTests('chat-a');
  chatStore.clearMessages();
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('privacy notice', () => {
  it('asks once per chat before the mode turns on', () => {
    expect(ba.setBrowseMode(true)).toBe(false);
    expect(ba.privacyNoticePending()).toBe(true);
    expect(ba.browseEnabled()).toBe(false);
    ba.acceptPrivacyNotice();
    expect(ba.privacyNoticePending()).toBe(false);
    expect(ba.browseEnabled()).toBe(true);
    ba.setBrowseMode(false);
    expect(ba.setBrowseMode(true)).toBe(true);
    expect(ba.privacyNoticePending()).toBe(false);
  });

  it('cancel leaves the mode off', () => {
    ba.toggleBrowseMode();
    ba.dismissPrivacyNotice();
    expect(ba.browseEnabled()).toBe(false);
    expect(ba.privacyNoticePending()).toBe(false);
  });

  it('a new conversation is a new chat: off, and asks again', () => {
    ba.setBrowseMode(true);
    ba.acceptPrivacyNotice();
    const before = ba.currentChatId();
    ba.newBrowserConversation();
    expect(ba.currentChatId()).not.toBe(before);
    expect(ba.browseEnabled()).toBe(false);
    ba.setBrowseMode(true);
    expect(ba.privacyNoticePending()).toBe(true);
  });

  it('asks the shell to show the chat when the mode turns on', () => {
    const shown = vi.fn();
    window.addEventListener(ba.SHOW_CHAT_EVENT, shown);
    ba.setBrowseMode(true);
    expect(shown).not.toHaveBeenCalled();
    ba.acceptPrivacyNotice();
    expect(shown).toHaveBeenCalledTimes(1);
    window.removeEventListener(ba.SHOW_CHAT_EVENT, shown);
  });
});

describe('turning the agentic chat off', () => {
  it('turns Browse mode off and dismisses a pending privacy notice', () => {
    ba.setBrowseMode(true);
    ba.acceptPrivacyNotice();
    expect(ba.browseEnabled()).toBe(true);
    setChatEnabled(false);
    expect(ba.browseEnabled()).toBe(false);
    setChatEnabled(true);
    expect(ba.browseEnabled()).toBe(false);

    ba.resetBrowserAgentForTests('chat-a');
    ba.setBrowseMode(true);
    expect(ba.privacyNoticePending()).toBe(true);
    setChatEnabled(false);
    expect(ba.privacyNoticePending()).toBe(false);
  });

  it('accepting a notice does nothing while the chat is off', () => {
    ba.setBrowseMode(true);
    expect(ba.privacyNoticePending()).toBe(true);
    setChatEnabled(false);
    ba.acceptPrivacyNotice();
    setChatEnabled(true);
    expect(ba.browseEnabled()).toBe(false);
  });
});

describe('a turn', () => {
  it('sends chatId + text, shows steps live, ends with the answer and the sites', async () => {
    const turn = deferTurn();
    ba.installBrowserAgentBridge();
    await vi.waitFor(() => expect(handlers.has('chat-browser:step')).toBe(true));

    const done = ba.runBrowserTurn('  open example.com and find the pay button ');
    expect(calls('agent_browser_turn')).toEqual([['agent_browser_turn', { chatId: 'chat-a', text: 'open example.com and find the pay button' }]]);
    expect(chatStore.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(ba.browseRunning()).toBe(true);
    expect(lastAssistant().browser?.status).toBe('running');

    const step = handlers.get('chat-browser:step')!;
    step({ payload: { chatId: 'chat-a', turnId: 'T1', index: 1, tool: 'open_tab', args: 'url=https://example.com', status: 'running', ts: 1 } });
    step({ payload: { chatId: 'chat-a', turnId: 'T1', index: 1, tool: 'open_tab', args: 'url=https://example.com', status: 'ok', result: 'panel-chat-1', ts: 2 } });
    step({ payload: { chatId: 'chat-a', turnId: 'T1', index: 2, tool: 'snapshot', args: 'tabId=panel-chat-1', status: 'running', tabId: 'panel-chat-1', ts: 3 } });
    // Another turn's or another chat's events are not this turn's.
    step({ payload: { chatId: 'chat-a', turnId: 'OLD', index: 9, tool: 'click', args: '', status: 'ok', ts: 4 } });
    step({ payload: { chatId: 'chat-b', turnId: 'T1', index: 8, tool: 'click', args: '', status: 'ok', ts: 4 } });

    const live = lastAssistant().browser!;
    expect(live.turnId).toBe('T1');
    expect(live.steps.map((s) => [s.index, s.tool, s.status])).toEqual([
      [1, 'open_tab', 'ok'],
      [2, 'snapshot', 'running'],
    ]);
    expect(ba.browserChat().steps).toHaveLength(2);

    turn.resolve({ message: 'There is a **Pay** button.', toolCalls: 2, model: 'openai/gpt-4o-mini', tabId: 'panel-chat-1', origins: ['https://example.com'] });
    await done;

    const m = lastAssistant();
    expect(m.content).toBe('There is a **Pay** button.');
    expect(m.browser).toMatchObject({ status: 'done', toolCalls: 2, model: 'openai/gpt-4o-mini' });
    // A step Rust never finished is not left spinning.
    expect(m.browser!.steps[1]).toMatchObject({ status: 'error', errorCode: 'not_run' });
    expect(ba.browseRunning()).toBe(false);
    expect(ba.browserChat().tabId).toBe('panel-chat-1');
    expect(ba.browserChat().origins).toEqual(['https://example.com']);
  });

  it('attaches the browser tab in front while the chat has none, and only then', async () => {
    const id = dataStore.spawnBrowserPanel('https://shop.example/');
    invoke.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'agent_browser_turn' ? { message: 'ok', toolCalls: 0, model: 'm', tabId: id, origins: ['https://shop.example'] } : null),
    );
    await ba.runBrowserTurn('what is on this page?');
    expect(calls('agent_browser_turn')[0][1]).toEqual({ chatId: 'chat-a', text: 'what is on this page?', tabId: id });
    await ba.runBrowserTurn('and now?');
    expect(calls('agent_browser_turn')[1][1]).toEqual({ chatId: 'chat-a', text: 'and now?' });
  });

  it('does not attach when the user turned that off', async () => {
    dataStore.spawnBrowserPanel('https://shop.example/');
    ba.setAttachFocused(false);
    invoke.mockResolvedValue({ message: 'ok', toolCalls: 0, model: 'm', origins: [] });
    await ba.runBrowserTurn('go');
    expect(calls('agent_browser_turn')[0][1]).toEqual({ chatId: 'chat-a', text: 'go' });
  });

  it.each([
    ['no_byok_key: add an OpenRouter key in Settings → BYOK to let the chat use the browser', 'error', 'no_byok_key'],
    ['model_without_tools: x/y cannot call tools; pick another model for browser mode', 'error', 'model_without_tools'],
    ['limit_reached: 25 tool calls', 'error', 'limit_reached'],
    ['stopped: the user stopped the chat', 'stopped', 'stopped'],
    ['busy: this chat is already working on a browser turn', 'error', 'busy'],
    ['something odd', 'error', 'unknown'],
  ])('ends on %s', async (raw, status, code) => {
    invoke.mockImplementation((cmd: string) => (cmd === 'agent_browser_turn' ? Promise.reject(raw) : Promise.resolve(null)));
    await ba.runBrowserTurn('go');
    expect(lastAssistant().browser).toMatchObject({ status, errorCode: code });
    expect(ba.browseRunning()).toBe(false);
  });

  it('refuses a second send while one runs, without calling Rust again', async () => {
    const turn = deferTurn();
    const first = ba.runBrowserTurn('one');
    await ba.runBrowserTurn('two');
    expect(calls('agent_browser_turn')).toHaveLength(1);
    expect(lastAssistant().browser).toMatchObject({ status: 'error', errorCode: 'busy' });
    turn.resolve({ message: 'done', toolCalls: 0, model: 'm', origins: [] });
    await first;
  });

  it('refuses a message too long for Rust before sending it', async () => {
    await ba.runBrowserTurn('x'.repeat(16_001));
    expect(calls('agent_browser_turn')).toHaveLength(0);
    expect(lastAssistant().browser).toMatchObject({ status: 'error', errorCode: 'invalid_input' });
  });
});

describe('stop and reset', () => {
  it('Stop calls agent_browser_stop with the chat id; the turn ends stopped', async () => {
    const turn = deferTurn();
    const done = ba.runBrowserTurn('go');
    await ba.stopAllBrowserTurns();
    expect(calls('agent_browser_stop')).toEqual([['agent_browser_stop', { chatId: 'chat-a' }]]);
    turn.reject('stopped: the user stopped the chat');
    await done;
    expect(lastAssistant().browser?.status).toBe('stopped');
  });

  it('Stop all leaves idle chats alone', async () => {
    await ba.stopAllBrowserTurns();
    expect(calls('agent_browser_stop')).toHaveLength(0);
  });

  it('Reset forgets the tab and sites, and says so', async () => {
    ba.noteChatTabOpened('chat-a', 'panel-chat-1', 'https://example.com/x');
    expect(ba.browserChat().origins).toEqual(['https://example.com']);
    await ba.resetBrowserChat();
    expect(calls('agent_browser_reset')).toEqual([['agent_browser_reset', { chatId: 'chat-a' }]]);
    expect(ba.browserChat()).toMatchObject({ tabId: null, origins: [] });
    expect(lastAssistant().variant).toBe('notice');
  });

  it('Reset is refused while a turn runs', async () => {
    const turn = deferTurn();
    const done = ba.runBrowserTurn('go');
    await expect(ba.resetBrowserChat()).rejects.toThrow(/busy/);
    expect(calls('agent_browser_reset')).toHaveLength(0);
    turn.resolve({ message: 'ok', toolCalls: 0, model: 'm', origins: [] });
    await done;
  });

  it('a new conversation stops and forgets the old chat in Rust', async () => {
    deferTurn();
    void ba.runBrowserTurn('go');
    ba.newBrowserConversation();
    await settle();
    expect(calls('agent_browser_stop')).toEqual([['agent_browser_stop', { chatId: 'chat-a' }]]);
    expect(calls('agent_browser_reset')).toEqual([['agent_browser_reset', { chatId: 'chat-a' }]]);
  });
});

describe('restored history', () => {
  it('a turn saved mid-run comes back stopped', () => {
    chatStore.restoreMessages([
      {
        id: 'm1',
        role: 'assistant',
        content: '',
        timestamp: 1,
        browser: { chatId: 'old', status: 'running', steps: [{ index: 1, tool: 'click', args: '', status: 'running', ts: 1 }] },
      },
    ]);
    expect(chatStore.messages[0].browser).toMatchObject({ status: 'stopped', errorCode: 'stopped', steps: [{ status: 'error', errorCode: 'not_run' }] });
  });

  it('does nothing while the agentic chat is off: no mode, no event', () => {
    setChatEnabled(false);
    const shown = vi.fn();
    window.addEventListener(ba.SHOW_CHAT_EVENT, shown);
    expect(ba.setBrowseMode(true)).toBe(false);
    expect(ba.browseEnabled()).toBe(false);
    expect(ba.privacyNoticePending()).toBe(false);
    expect(shown).not.toHaveBeenCalled();
    window.removeEventListener(ba.SHOW_CHAT_EVENT, shown);
  });
});
