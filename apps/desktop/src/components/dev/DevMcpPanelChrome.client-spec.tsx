// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Developer mode on a panel, and in the top bar, rendered for real.
 *
 * What it pins: the share switch exists only while the mode is on, reflects
 * `sharedTabs` and `devmcp:tab-shared`, and sends `devmcp_set_tab_shared` with
 * Rust's argument names; the banner appears on activity, names the client,
 * fades after `BANNER_IDLE_MS`, and its Stop disconnects; the dot and the top
 * bar indicator follow connected clients.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { DevShareToggle, DevActivityBanner, DevAgentDot, DevUploadNotice } = await import('./DevMcpPanelChrome');
const { DevMcpTopbarIndicator } = await import('../shell/DevMcpTopbarIndicator');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
import type { DevMcpSettings, DevMcpStatus } from '../../lib/commands';

const settings = (over: Partial<DevMcpSettings> = {}): DevMcpSettings => ({
  enabled: true,
  scope: 'shared',
  groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
  ...over,
});
const status = (over: Partial<DevMcpStatus> = {}): DevMcpStatus => ({
  settings: settings(),
  listening: true,
  platformSupported: true,
  connectCommand: 'claude mcp add astral -- astral-mcp',
  clients: [],
  sharedTabs: [],
  ...over,
});

const TAB = 'browser-1';
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function mount(): void {
  dispose = render(
    () => (
      <div>
        <DevMcpTopbarIndicator onOpen={onOpen} />
        <DevAgentDot tabId={TAB} />
        <DevShareToggle tabId={TAB} />
        <DevActivityBanner tabId={TAB} />
        <DevUploadNotice tabId={TAB} />
        <DevUploadNotice tabId="browser-2" />
      </div>
    ),
    host,
  );
}
const onOpen = vi.fn();

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  onOpen.mockReset();
  dev.resetDevMcpForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  vi.useRealTimers();
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe('share with AI', () => {
  it('is not there while the mode is off', () => {
    dev.applyDevMcpStatus(status({ settings: settings({ enabled: false }) }));
    mount();
    expect(q('[data-devmcp-share]')).toBeNull();
  });

  it('toggles with devmcp_set_tab_shared and Rust\'s argument names', async () => {
    dev.applyDevMcpStatus(status());
    mount();
    const button = q('[data-devmcp-share]')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.textContent).toContain('Share with AI');
    button.click();
    await settle();
    expect(calls('devmcp_set_tab_shared')).toEqual([['devmcp_set_tab_shared', { tabId: TAB, shared: true }]]);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.textContent).toContain('Shared with AI');
  });

  it('follows devmcp:tab-shared (an agent opened it, or Rust changed it)', () => {
    dev.applyDevMcpStatus(status());
    mount();
    dev.applyTabShared({ tabId: TAB, shared: true });
    expect(q('[data-devmcp-share]')!.getAttribute('aria-pressed')).toBe('true');
    dev.applyTabShared({ tabId: TAB, shared: false });
    expect(q('[data-devmcp-share]')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows as shared and cannot be pressed when the scope already reaches every browser panel', () => {
    dev.applyDevMcpStatus(status({ settings: settings({ scope: 'browser' }) }));
    mount();
    const button = q('[data-devmcp-share]') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.disabled).toBe(true);
  });
});

describe('the banner', () => {
  beforeEach(() => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, name: 'claude-code', connectedAt: 1 }], sharedTabs: [TAB] }));
  });

  it('appears on activity with the client and the tool, then fades', () => {
    vi.useFakeTimers();
    mount();
    expect(q('[data-devmcp-banner]')).toBeNull();
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: TAB, ok: true, ts: 1 });
    const banner = q('[data-devmcp-banner]')!;
    expect(banner.textContent).toContain('Claude Code is controlling this panel');
    expect(banner.textContent).toContain('click');
    vi.advanceTimersByTime(dev.BANNER_IDLE_MS + 1);
    expect(q('[data-devmcp-banner]')).toBeNull();
    // The dot stays while the client is connected and the tab reachable.
    expect(q(`[data-devmcp-dot="${TAB}"]`)).not.toBeNull();
  });

  it('says "An AI" when the client gave no name', () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 2, connectedAt: 1 }], sharedTabs: [TAB] }));
    mount();
    dev.applyActivity({ sessionId: 2, tool: 'type', tabId: TAB, ok: false, ts: 1 });
    expect(q('[data-devmcp-banner]')!.textContent).toContain('An AI is controlling this panel');
    expect(q('[data-devmcp-banner]')!.textContent).toContain('failed');
  });

  it('Stop disconnects every agent', async () => {
    mount();
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: TAB, ok: true, ts: 1 });
    q('[data-devmcp-stop]')!.click();
    await settle();
    expect(calls('devmcp_disconnect')).toEqual([['devmcp_disconnect']]);
    expect(q('[data-devmcp-banner]')).toBeNull();
    expect(q('[data-devmcp-dot]')).toBeNull();
  });

  it('is in normal flow, not floated over the webview', () => {
    mount();
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: TAB, ok: true, ts: 1 });
    const banner = q('[data-devmcp-banner]')!;
    expect(banner.style.position).toBe('');
    expect(banner.getAttribute('role')).toBe('status');
  });

  it('is not shown for another tab', () => {
    mount();
    dev.applyActivity({ sessionId: 1, tool: 'click', tabId: 'browser-2', ok: true, ts: 1 });
    expect(q('[data-devmcp-banner]')).toBeNull();
  });
});

describe('dot and top bar', () => {
  it('appear only while a client is connected', () => {
    dev.applyDevMcpStatus(status({ sharedTabs: [TAB] }));
    mount();
    expect(q('[data-devmcp-topbar]')).toBeNull();
    expect(q('[data-devmcp-dot]')).toBeNull();
    dev.applyClientEvent({ sessionId: 4, state: 'connected', clientName: 'claude-code', ts: 1 });
    expect(q('[data-devmcp-topbar]')!.textContent).toContain('AI connected');
    expect(q('[data-devmcp-topbar]')!.title).toContain('Claude Code');
    expect(q(`[data-devmcp-dot="${TAB}"]`)).not.toBeNull();
    q('[data-devmcp-topbar]')!.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    dev.applyClientEvent({ sessionId: 4, state: 'disconnected', ts: 2 });
    expect(q('[data-devmcp-topbar]')).toBeNull();
  });

  it('the dot is not drawn on a tab the agent cannot reach', () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, connectedAt: 1 }], sharedTabs: [] }));
    mount();
    expect(q('[data-devmcp-dot]')).toBeNull();
  });
});

describe('upload notice (#151)', () => {
  const upload = { sessionId: 1, client: 'claude-code', tabId: TAB, origin: 'http://fake.test', files: [{ name: 'notes.txt', size: 11 }], bytes: 11, ts: 1 };

  it('shows names, sizes and origin on that tab only, with no in-page cue and no banner', () => {
    vi.useFakeTimers();
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, name: 'claude-code', connectedAt: 1 }], sharedTabs: [TAB] }));
    mount();
    dev.applyUpload(upload);
    const notice = q(`[data-devmcp-upload="${TAB}"]`)!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.getAttribute('aria-live')).toBe('polite');
    expect(notice.textContent).toBe('Claude Code is attaching notes.txt (11 B) to http://fake.test');
    expect(q('[data-devmcp-upload="browser-2"]')).toBeNull();
    expect(q('[data-devmcp-banner]')).toBeNull();
    vi.advanceTimersByTime(6_000);
    expect(q(`[data-devmcp-upload="${TAB}"]`)).not.toBeNull();
    vi.advanceTimersByTime(dev.UPLOAD_NOTICE_MS);
    expect(q(`[data-devmcp-upload="${TAB}"]`)).toBeNull();
  });

  it('stacks several uploads and summarises a long file list', () => {
    mount();
    dev.applyUpload(upload);
    const many = Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.txt`, size: 1 }));
    dev.applyUpload({ ...upload, files: many, bytes: 5 });
    const rows = host.querySelectorAll('[data-devmcp-upload-row]');
    expect(rows.length).toBe(2);
    expect(rows[1]!.textContent).toContain('+2 more');
    expect(rows[1]!.textContent).not.toContain('f4.txt');
  });

  it('labels the upload_files activity row with names, sizes and origin', () => {
    dev.applyDevMcpStatus(status({ clients: [{ sessionId: 1, name: 'claude-code', connectedAt: 1 }], sharedTabs: [TAB] }));
    mount();
    dev.applyActivity({
      sessionId: 1,
      tool: 'upload_files',
      tabId: TAB,
      ok: true,
      ts: 1,
      detail: { origin: 'http://fake.test', files: [{ name: 'notes.txt', size: 11 }], bytes: 11 },
    });
    const text = q('[data-devmcp-banner]')!.textContent!;
    expect(text).toContain('Last: Attaching files');
    expect(text).toContain('notes.txt (11 B) → http://fake.test');
    expect(text).not.toContain('upload_files');
  });
});
