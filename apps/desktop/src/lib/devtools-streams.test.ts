import { describe, expect, it } from 'vitest';

import type { StreamMessage } from './commands';
import { appendMessages, filterMessages, hexPreview, needsReload, prettyJson, streamLabel } from './devtools-streams';

const msg = (n: number, extra: Partial<StreamMessage> = {}): StreamMessage => ({ stream: 's', n, ts: n, dir: 'in', type: 'text', size: 1, ...extra });

describe('devtools-streams', () => {
  it('appends only newer messages and caps the window', () => {
    const a = appendMessages([], [msg(1), msg(2), msg(3)], 3);
    expect(appendMessages(a, [msg(3), msg(4)], 3).map((m) => m.n)).toEqual([2, 3, 4]);
    expect(appendMessages(a, [msg(1)], 3)).toBe(a);
  });

  it('filters by direction and text', () => {
    const list = [msg(1, { dir: 'out', data: 'ping' }), msg(2, { data: 'PONG' }), msg(3, { dir: 'meta', type: 'open' })];
    expect(filterMessages(list, { text: '', dir: 'out' }).map((m) => m.n)).toEqual([1]);
    expect(filterMessages(list, { text: 'pong', dir: 'all' }).map((m) => m.n)).toEqual([2]);
    expect(filterMessages(list, { text: '', dir: 'in' }).map((m) => m.n)).toEqual([2]);
  });

  it('pretty-prints JSON objects only', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson('42')).toBeNull();
    expect(prettyJson('{oops')).toBeNull();
  });

  it('previews hex and labels URLs', () => {
    expect(hexPreview('deadbeef', 4)).toBe('de ad be ef');
    expect(hexPreview('dead', 10)).toBe('de ad …');
    expect(streamLabel('wss://x.example.com/ws?token=1')).toBe('x.example.com/ws');
  });

  it('recognises the reload-the-tab refusal', () => {
    expect(needsReload('Stream capture is not running: reload the tab')).toBe(true);
    expect(needsReload(new Error('boom'))).toBe(false);
  });
});
