// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The chat's browser mode (#17), rendered for real: the inline turn (steps
 * with spinner/✓/✗, Stop, the answer as safe markdown, the error sentence and
 * its way out), the mode bar (controlling chip, Reset, Off, attach), the
 * privacy notice, and the panel banner's Stop for the chat — which stops the
 * chat's turn and leaves MCP agents connected.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: BrowserTurn } = await import('./BrowserTurn');
const { default: BrowseModeBar } = await import('./BrowseModeBar');
const { default: BrowsePrivacyNotice } = await import('./BrowsePrivacyNotice');
const { DevActivityBanner } = await import('../dev/DevMcpPanelChrome');
const ba = await import('../../store/browser-agent');
const dev = await import('../../store/devmcp');
const { chatStore } = await import('../../store/chat');
const { setChatEnabled } = await import('../../store/chat-enabled');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
const { OPEN_MODEL_PICKER_EVENT } = await import('../../lib/browser-agent');
const { OPEN_SETTINGS_EVENT } = await import('../../lib/tour-steps');
import type { BrowserTurnView } from '../../store/chat';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const mount = (fn: () => import('solid-js').JSX.Element) => {
  dispose = render(fn, host);
};

const view = (over: Partial<BrowserTurnView> = {}): BrowserTurnView => ({
  chatId: 'chat-a',
  status: 'running',
  steps: [],
  ...over,
});

beforeEach(() => {
  setChatEnabled(true); // browser mode needs the agentic chat (#209)
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  ba.resetBrowserAgentForTests('chat-a');
  dev.resetDevMcpForTests();
  chatStore.clearMessages();
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('BrowserTurn', () => {
  it('shows each step with its state, and Stop while running', () => {
    const onStop = vi.fn();
    mount(() => (
      <BrowserTurn
        view={view({
          steps: [
            { index: 1, tool: 'open_tab', args: 'url=https://example.com', status: 'ok', result: 'panel-chat-1', ts: 1 },
            { index: 2, tool: 'click', args: 'ref=e12', status: 'error', errorCode: 'tool_error', result: 'no such ref', ts: 2 },
            { index: 3, tool: 'snapshot', args: 'tabId=panel-chat-1', status: 'running', ts: 3 },
          ],
        })}
        content=""
        onStop={onStop}
      />
    ));
    const rows = [...host.querySelectorAll('[data-browser-step]')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['ok', 'error', 'running']);
    expect(rows[0].textContent).toContain('open_tab');
    expect(rows[0].textContent).toContain('url=https://example.com');
    expect(rows[0].textContent).toContain('✓');
    expect(rows[1].textContent).toContain('✗');
    expect(rows[1].querySelector('[data-step-result]')?.textContent).toBe('no such ref');
    expect(host.textContent).toContain('Working in the browser');
    (host.querySelector('[data-browser-stop]') as HTMLButtonElement).click();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('renders the answer as text-only markdown, without Stop', () => {
    mount(() => (
      <BrowserTurn view={view({ status: 'done', model: 'openai/gpt-4o-mini', toolCalls: 3 })} content={'There is a **Pay** button.\n<img src=x onerror=alert(1)>'} onStop={() => {}} />
    ));
    expect(host.querySelector('[data-browser-stop]')).toBeNull();
    expect(host.querySelector('strong')?.textContent).toBe('Pay');
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(host.textContent).toContain('openai/gpt-4o-mini · 3 browser actions');
  });

  it('no_byok_key explains and opens Settings → API Keys', () => {
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, opened);
    mount(() => <BrowserTurn view={view({ status: 'error', errorCode: 'no_byok_key', errorDetail: 'add a key' })} content="" onStop={() => {}} />);
    expect(host.textContent).toContain('needs your own OpenRouter key');
    (host.querySelector('[data-browser-action="open_keys"]') as HTMLButtonElement).click();
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: 'keys' });
    window.removeEventListener(OPEN_SETTINGS_EVENT, opened);
  });

  it('model_without_tools suggests another model', () => {
    const asked = vi.fn();
    window.addEventListener(OPEN_MODEL_PICKER_EVENT, asked);
    mount(() => <BrowserTurn view={view({ status: 'error', errorCode: 'model_without_tools', errorDetail: 'x/y cannot call tools' })} content="" onStop={() => {}} />);
    expect(host.textContent).toContain("can't use tools");
    (host.querySelector('[data-browser-action="pick_model"]') as HTMLButtonElement).click();
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_MODEL_PICKER_EVENT, asked);
  });

  it('stopped and limit_reached read calmly, with no action', () => {
    mount(() => <BrowserTurn view={view({ status: 'stopped', errorCode: 'stopped', errorDetail: 'the user stopped the chat' })} content="" onStop={() => {}} />);
    expect(host.textContent).toContain('Stopped.');
    expect(host.querySelector('[data-browser-action]')).toBeNull();
    expect(host.textContent).not.toContain('the user stopped the chat');
    dispose?.();
    mount(() => <BrowserTurn view={view({ status: 'error', errorCode: 'limit_reached', errorDetail: '25 tool calls' })} content="" onStop={() => {}} />);
    expect(host.textContent).toContain('25 browser actions or 5 minutes');
  });

  it('speaks Spanish', async () => {
    await (await import('../../i18n')).loadLocale('es');
    setLanguage('es');
    mount(() => <BrowserTurn view={view({ status: 'error', errorCode: 'no_byok_key' })} content="" onStop={() => {}} />);
    expect(host.textContent).toContain('tu propia clave de OpenRouter');
    setLanguage('en');
  });
});

describe('BrowseModeBar', () => {
  it('shows the controlling chip and resets the chat', async () => {
    ba.noteChatTabOpened('chat-a', 'panel-chat-1', 'https://www.example.com/login');
    mount(() => <BrowseModeBar />);
    expect(host.querySelector('[data-browse-sites]')?.textContent).toContain('Controlling example.com');
    (host.querySelector('[data-browse-reset]') as HTMLButtonElement).click();
    await settle();
    expect(calls('agent_browser_reset')).toEqual([['agent_browser_reset', { chatId: 'chat-a' }]]);
    expect(host.querySelector('[data-browse-sites]')).toBeNull();
  });

  it('offers the tab in front when the chat has none', () => {
    dataStore.spawnBrowserPanel('https://shop.example/cart');
    mount(() => <BrowseModeBar />);
    const box = host.querySelector('[data-browse-attach]') as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(host.textContent).toContain('Use the tab in front (shop.example)');
    box.click();
    expect(ba.browserChat().attachFocused).toBe(false);
  });

  it('Off turns the mode off', () => {
    ba.setBrowseMode(true);
    ba.acceptPrivacyNotice();
    mount(() => <BrowseModeBar />);
    (host.querySelector('[data-browse-off]') as HTMLButtonElement).click();
    expect(ba.browseEnabled()).toBe(false);
  });
});

describe('BrowsePrivacyNotice', () => {
  it('says what leaves the device, and turns the mode on when accepted', () => {
    ba.setBrowseMode(true);
    mount(() => <BrowsePrivacyNotice />);
    expect(host.textContent).toContain('sent to the model\'s provider');
    expect(host.textContent).toContain('never sees your saved passwords');
    expect(host.textContent).toContain('stops and asks you');
    (host.querySelector('[data-browse-accept]') as HTMLButtonElement).click();
    expect(ba.browseEnabled()).toBe(true);
  });
});

describe('panel banner for the chat', () => {
  it('names the chat and its Stop stops the chat turn, not the MCP agents', async () => {
    const CHAT = 2 ** 40 + 1;
    dev.applyDevMcpStatus({
      settings: { enabled: false, scope: 'shared', groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false } },
      listening: false,
      platformSupported: true,
      connectCommand: '',
      clients: [{ sessionId: CHAT, name: 'Astral chat', connectedAt: 1 }],
      sharedTabs: [],
    });
    dev.applyActivity({ sessionId: CHAT, tool: 'click', tabId: 'panel-chat-1', ok: true, ts: 1 });
    // A running turn for the banner's Stop to reach.
    let finish!: (v: unknown) => void;
    invoke.mockImplementation((cmd: string) => (cmd === 'agent_browser_turn' ? new Promise((r) => (finish = r)) : Promise.resolve(true)));
    const turn = ba.runBrowserTurn('go');

    mount(() => <DevActivityBanner tabId="panel-chat-1" />);
    expect(host.textContent).toContain('Astral chat');
    (host.querySelector('[data-devmcp-stop]') as HTMLButtonElement).click();
    await settle();
    expect(calls('agent_browser_stop')).toEqual([['agent_browser_stop', { chatId: 'chat-a' }]]);
    expect(calls('devmcp_disconnect')).toHaveLength(0);
    finish({ message: 'ok', toolCalls: 0, model: 'm', origins: [] });
    await turn;
  });
});
