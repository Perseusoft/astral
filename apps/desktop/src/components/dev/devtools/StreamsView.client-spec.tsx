// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The DevTools "Streams" tab (#161), rendered for real against a mocked
 * `devtools_streams`. Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { StreamsView, STREAM_POLL_MS } = await import('./StreamsView');
import type { StreamInfo, StreamMessage } from '../../../lib/commands';

const info = (id: string, extra: Partial<StreamInfo> = {}): StreamInfo => ({
  id, kind: 'websocket', url: `wss://live.example.com/${id}?token=x`, state: 'open', messages: 2, sent: 1, received: 1, bytes: 2048,
  buffered: 2, dropped: 0, next: 3, canSend: true, ...extra,
});
const msg = (stream: string, n: number, extra: Partial<StreamMessage> = {}): StreamMessage => ({ stream, n, ts: 1_700_000_000_000 + n, dir: 'in', type: 'text', size: 5, ...extra });

let streams: StreamInfo[];
let pages: Record<string, StreamMessage[]>;
let dispose: () => void;
let host: HTMLElement;

function backend() {
  invoke.mockImplementation(async (cmd: string, args: { streamId?: string; since?: number }) => {
    if (cmd !== 'devtools_streams') throw new Error(`unexpected ${cmd}`);
    if (!args.streamId) return { streams };
    const all = pages[args.streamId] ?? [];
    const fresh = all.filter((m) => args.since === undefined || m.n > args.since);
    return { messages: fresh, nextSince: all.length ? all[all.length - 1].n : 0, more: false };
  });
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
async function tickPoll() {
  await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
  await flush();
}
const calls = (id?: string) => invoke.mock.calls.filter((c) => c[0] === 'devtools_streams' && (id ? (c[1] as { streamId?: string }).streamId === id : true));

beforeEach(async () => {
  vi.useFakeTimers();
  invoke.mockReset();
  streams = [info('a'), info('b', { kind: 'eventsource', state: 'closed', url: 'https://live.example.com/sse' })];
  pages = {
    a: [msg('a', 1, { dir: 'out', data: 'hello' }), msg('a', 2, { data: '{"ok":true}' })],
    b: [msg('b', 1, { data: 'tick', event: 'time' })],
  };
  backend();
  host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <StreamsView tabId="browser-1" />, host);
  await flush();
});
afterEach(() => {
  dispose();
  host.remove();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

describe('StreamsView', () => {
  it('lists the connections with kind, host and path, state and counts', () => {
    const opts = host.querySelectorAll('[role="option"]');
    expect(opts).toHaveLength(2);
    expect(opts[0].textContent).toContain('WS');
    expect(opts[0].textContent).toContain('live.example.com/a');
    expect(opts[0].textContent).not.toContain('token');
    expect(opts[0].textContent).toContain('↑ 1');
    expect(opts[1].textContent).toContain('SSE');
    expect(opts[1].getAttribute('data-stream-state')).toBe('closed');
  });

  it('loads the messages of the selected connection and switches on selection', async () => {
    expect(host.querySelectorAll('[data-stream-message]')).toHaveLength(2);
    expect(host.querySelector('[data-stream-json] pre')?.textContent).toContain('"ok": true');
    (host.querySelector('[data-stream-id="b"]') as HTMLElement).click();
    await flush();
    const rows = host.querySelectorAll('[data-stream-message]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('time: tick');
  });

  it('moves the selection with the arrow keys', async () => {
    const list = host.querySelector('[role="listbox"]') as HTMLElement;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await flush();
    expect(host.querySelector('[data-stream-id="b"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('polls incrementally with the since cursor', async () => {
    pages.a.push(msg('a', 3, { data: 'later' }));
    await tickPoll();
    const last = calls('a').at(-1)![1] as { since?: number };
    expect(last.since).toBe(2);
    expect(host.querySelectorAll('[data-stream-message]')).toHaveLength(3);
  });

  it('marks agent-sent messages with the AI badge', async () => {
    expect(host.querySelector('[data-stream-ai]')).toBeNull();
    pages.a.push(msg('a', 3, { dir: 'out', data: 'probe', initiator: 'agent' }));
    await tickPoll();
    expect(host.querySelectorAll('[data-stream-ai]')).toHaveLength(1);
  });

  it('shows binary messages as a size and a hex preview', async () => {
    pages.a.push(msg('a', 3, { type: 'binary', size: 4, hex: 'deadbeef' }));
    await tickPoll();
    expect(host.querySelector('[data-stream-hex]')?.textContent).toBe('de ad be ef');
  });

  it('filters by text and direction', async () => {
    const input = host.querySelector('[data-streams-filter]') as HTMLInputElement;
    input.value = 'hello';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    expect(host.querySelectorAll('[data-stream-message]')).toHaveLength(1);
    input.value = '';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    (host.querySelector('[data-streams-dir="in"]') as HTMLElement).click();
    await flush();
    const rows = host.querySelectorAll('[data-stream-message]');
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-dir')).toBe('in');
  });

  it('stops polling while the document is hidden and resumes when visible', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const before = invoke.mock.calls.length;
    await tickPoll();
    await tickPoll();
    expect(invoke.mock.calls.length).toBe(before);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(invoke.mock.calls.length).toBeGreaterThan(before);
  });

  it('stops polling when the view is unmounted', async () => {
    dispose();
    const before = invoke.mock.calls.length;
    await tickPoll();
    expect(invoke.mock.calls.length).toBe(before);
    dispose = render(() => <div />, host);
  });
});

describe('StreamsView states', () => {
  it('shows an empty state when the page has no streams', async () => {
    dispose();
    host.replaceChildren();
    streams = [];
    dispose = render(() => <StreamsView tabId="browser-1" />, host);
    await flush();
    expect(host.querySelector('[data-streams-empty]')).not.toBeNull();
  });

  it('turns the "reload the tab" refusal into an empty state with a Reload button', async () => {
    dispose();
    host.replaceChildren();
    invoke.mockReset();
    invoke.mockRejectedValue('Stream capture is not running on this page: reload the tab');
    dispose = render(() => <StreamsView tabId="browser-1" />, host);
    await flush();
    const box = host.querySelector('[data-streams-problem]');
    expect(box).not.toBeNull();
    expect(box?.querySelector('button')?.textContent).toBe('Reload');
  });
});
