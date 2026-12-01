// Unit tests of js/capture.js's stream capture (#161) under Node, against a
// fake window with a fake WebSocket and EventSource: the wrapping must keep the
// page's semantics, the rings must record what happened (redacted, capped), and
// the agent's send must go through the page's own socket and be marked.
// Run by `cargo test -p astral-mcp` (tests/js_transforms.rs) when `node` is on
// PATH, or directly:
//   node --test crates/astral-mcp/tests/js/capture_streams.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const raw = readFileSync(fileURLToPath(new URL('../../js/capture.js', import.meta.url)), 'utf8');

class FakeWS extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url, protocols) {
    super();
    if (!/^wss?:/.test(String(url))) throw new SyntaxError('bad url');
    this.url = String(url); this.readyState = 0; this.binaryType = 'blob'; this.protocol = ''; this.extensions = '';
    this.sent = []; this.onmessage = null; this.requested = protocols;
  }
  send(d) { if (this.readyState !== 1) throw new Error('InvalidStateError'); this.sent.push(d); }
  close() { this.readyState = 3; }
  // Test side: what the network does.
  _open(protocol = '') { this.readyState = 1; this.protocol = protocol; this.dispatchEvent(new Event('open')); }
  _msg(data) { const e = new Event('message'); e.data = data; this.dispatchEvent(e); if (this.onmessage) this.onmessage(e); }
  _close(code = 1000, reason = '') { this.readyState = 3; const e = new Event('close'); e.code = code; e.reason = reason; e.wasClean = true; this.dispatchEvent(e); }
  _error() { this.dispatchEvent(new Event('error')); }
}
class FakeES extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
  constructor(url) { super(); this.url = String(url); this.readyState = 0; }
  close() { this.readyState = 2; }
  _open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
  _event(type, data, id = '') { const e = new Event(type); e.data = data; e.lastEventId = id; this.dispatchEvent(e); }
  _error(closed = false) { this.readyState = closed ? 2 : 0; this.dispatchEvent(new Event('error')); }
}

function page(cfg = { bodies: true, full: true, slowApiMs: 1500 }, origin = 'http://localhost:4567') {
  let clock = 1_800_000_000_000;
  const fetchQueue = [];
  const loc = { href: origin + '/streams.html', pathname: '/streams.html', origin };
  const ctx = {
    console: { log() {}, info() {}, warn() {}, debug() {}, error() {} },
    performance: { now: () => clock, timeOrigin: clock, getEntriesByType: () => [] },
    Date: { now: () => clock },
    TextDecoder, TextEncoder, Headers, Request, Response, URL, URLSearchParams, JSON, Error, TypeError, Object, Array, String, Number, Math, WeakMap, Promise, Uint32Array,
    EventTarget, Event, Blob, atob, ReadableStream, ReadableStreamDefaultReader, WritableStream, TransformStream, AbortController, setTimeout, clearTimeout,
    location: loc,
    history: { pushState() {} },
    document: { getElementById: () => null },
    XMLHttpRequest: class { open() {} send() {} addEventListener() {} setRequestHeader() {} },
    fetch: () => fetchQueue.shift()(),
    addEventListener() {},
    WebSocket: FakeWS,
    EventSource: FakeES,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(raw.replace('__ASTRAL_DEVMCP_KEY__', '"k"').replace('__ASTRAL_DEVMCP_CFG__', JSON.stringify(cfg)), ctx);
  const api = () => Object.getOwnPropertyDescriptor(ctx, 'k').value;
  const call = (req) => JSON.parse(api().streams(JSON.stringify(req)));
  return {
    ctx, loc, call,
    tick: (ms) => { clock += ms; },
    queue: (f) => fetchQueue.push(f),
    list: () => call({ op: 'list' }).streams,
    msgs: (req = {}) => call(Object.assign({ op: 'messages' }, req)),
    configure: (c) => api().configure(c),
    drain: () => JSON.parse(api().drain()),
  };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

test('the wrapped WebSocket behaves like the page expects: instanceof, constants, handlers, readyState, constructor errors', () => {
  const p = page();
  const WS = p.ctx.WebSocket;
  const ws = new WS('ws://localhost:4567/echo', ['chat']);
  assert.ok(ws instanceof WS && ws instanceof FakeWS, 'instanceof the wrapper and the native class');
  assert.equal(ws.constructor, WS);
  assert.equal(WS.prototype, FakeWS.prototype);
  assert.deepEqual([WS.CONNECTING, WS.OPEN, WS.CLOSING, WS.CLOSED], [0, 1, 2, 3]);
  assert.equal(ws.readyState, 0);
  ws.binaryType = 'arraybuffer';
  assert.equal(ws.binaryType, 'arraybuffer');
  assert.deepEqual(ws.requested, ['chat'], 'the native constructor got the page\'s own arguments');
  assert.throws(() => new WS('http://x'), SyntaxError, 'the native constructor error is the page\'s error');
  const seen = [];
  ws.onmessage = (e) => seen.push(['onmessage', e.data]);
  ws.addEventListener('message', (e) => seen.push(['listener', e.data]));
  ws._open('chat');
  ws._msg('hi');
  assert.deepEqual(seen, [['onmessage', 'hi'], ['listener', 'hi']].sort(), 'both of the page\'s handlers ran');
  assert.equal(ws.readyState, 1);
  // A page that subclasses it still works.
  class Mine extends WS { hello() { return 'hi'; } }
  const m = new Mine('ws://localhost:4567/echo');
  assert.ok(m instanceof Mine && m instanceof WS && m.hello() === 'hi');
  assert.equal(p.list().length, 2);
});

test('a WebSocket is recorded: open with url and protocol, both directions, close code and reason, error', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo?room=7', 'chat');
  ws._open('chat');
  ws.send('{"hello":"world"}');
  ws._msg('{"echo":"hello","token":"FAKE-TOKEN-FOR-REDACTION-TEST"}');
  ws._error();
  ws._close(1011, 'server restart');
  const [s] = p.list();
  assert.match(s.id, /^ws1-[a-z0-9]{4}$/);
  assert.deepEqual([s.kind, s.url, s.state, s.protocol, s.protocols, s.closeCode, s.closeReason, s.error], ['websocket', 'ws://localhost:4567/echo?room=7', 'closed', 'chat', ['chat'], 1011, 'server restart', true]);
  assert.deepEqual([s.sent, s.received, s.messages], [1, 1, 2]);
  const { messages } = p.msgs({ id: s.id });
  assert.deepEqual(messages.map((m) => [m.n, m.dir, m.type]), [[1, 'meta', 'open'], [2, 'out', 'text'], [3, 'in', 'text'], [4, 'meta', 'error'], [5, 'meta', 'close']]);
  assert.equal(messages[1].initiator, 'page');
  assert.equal(messages[1].data, '{"hello":"world"}');
  assert.equal(messages[2].data, '{"echo":"hello","token":"[redacted]"}', 'credentials are redacted before they are kept');
  assert.equal(messages[4].code, 1011);
});

test('cursor and direction filters; a cut list does not skip what was not shown', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo');
  ws._open();
  for (let i = 0; i < 5; i++) { ws.send('out' + i); ws._msg('in' + i); }
  const id = p.list()[0].id;
  assert.deepEqual(p.msgs({ id, dir: 'in' }).messages.map((m) => m.data), ['in0', 'in1', 'in2', 'in3', 'in4']);
  assert.deepEqual(p.msgs({ id, dir: 'out' }).messages.map((m) => m.data), ['out0', 'out1', 'out2', 'out3', 'out4']);
  const first = p.msgs({ id, limit: 3 });
  assert.equal(first.messages.length, 3);
  assert.equal(first.more, true);
  const next = p.msgs({ id, since: first.cursors[id] });
  assert.deepEqual([next.messages[0].n, next.more], [4, false]);
  assert.equal(p.msgs({ id, since: 99 }).messages.length, 0);
  // Without an id: every stream, one cursor each.
  const other = new p.ctx.WebSocket('ws://localhost:4567/push');
  other._open();
  const all = p.msgs({ since: { [id]: 11 } });
  assert.deepEqual(all.messages.map((m) => m.stream), [other && p.list()[1].id]);
  assert.throws(() => p.msgs({ id: 'ws9-nope' }), /no such stream/);
});

test('binary is its size and the first 64 bytes in hex; with bodies off nothing but the size is kept', async () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/bin');
  ws._open();
  ws._msg(new Uint8Array(100).map((_, i) => i).buffer);
  ws._msg(new Blob([new Uint8Array([1, 2, 255])]));
  ws.send(new Uint8Array([9, 8]));
  await settle();
  const id = p.list()[0].id;
  const m = p.msgs({ id }).messages.filter((x) => x.dir !== 'meta');
  assert.deepEqual([m[0].type, m[0].size, m[0].hex.length], ['binary', 100, 128]);
  assert.ok(m[0].hex.startsWith('000102'));
  assert.deepEqual([m[1].size, m[1].hex], [3, '0102ff']);
  assert.deepEqual([m[2].dir, m[2].size, m[2].hex], ['out', 2, '0908']);
  const q = page({ bodies: false, full: true });
  const w = new q.ctx.WebSocket('ws://localhost:4567/x');
  w._open(); w._msg('secret text'); w._msg(new Uint8Array(5).buffer);
  const kept = q.msgs({ id: q.list()[0].id }).messages.filter((x) => x.dir === 'in');
  assert.deepEqual(kept.map((x) => [x.size, x.data, x.hex]), [[11, undefined, undefined], [5, undefined, undefined]]);
});

test('the ring keeps the last 500 messages and counts what it dropped; a message is cut at 64 KB', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/flood');
  ws._open();
  for (let i = 0; i < 520; i++) ws._msg('m' + i);
  ws._msg('x'.repeat(100 * 1024));
  const [s] = p.list();
  assert.deepEqual([s.buffered, s.messages, s.next], [500, 521, 522]);
  assert.equal(s.dropped, 22);
  const all = p.msgs({ id: s.id, limit: 500 }).messages;
  assert.equal(all[0].n, 23);
  const big = all[all.length - 1];
  assert.deepEqual([big.size, big.data.length, big.truncated], [100 * 1024, 64 * 1024, true]);
});

test('the agent sends on the page\'s own socket, marked agent; the page\'s handlers see no echo of it', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo');
  ws._open();
  const id = p.list()[0].id;
  const r = p.call({ op: 'send', id, data: '{"cmd":"ping"}', expectOrigin: 'http://localhost:4567' });
  assert.deepEqual([r.sent, r.type, r.size, r.n], [true, 'text', 14, 2]);
  assert.deepEqual(ws.sent, ['{"cmd":"ping"}'], 'one send on the native socket');
  const out = p.msgs({ id, dir: 'out' }).messages;
  assert.deepEqual(out.map((m) => [m.initiator, m.data]), [['agent', '{"cmd":"ping"}']]);
  // Binary comes as base64.
  const b = p.call({ op: 'send', id, data: Buffer.from([1, 2, 3]).toString('base64'), binary: true, expectOrigin: 'http://localhost:4567' });
  assert.deepEqual([b.type, b.size], ['binary', 3]);
  assert.deepEqual(Array.from(ws.sent[1]), [1, 2, 3]);
  // The page's own send is marked page.
  ws.send('mine');
  assert.equal(p.msgs({ id, dir: 'out' }).messages.at(-1).initiator, 'page');
});

test('the agent cannot send on a closed socket, on another origin, on an EventSource or an unknown stream', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo');
  const id = p.list()[0].id;
  const send = (over) => p.call(Object.assign({ op: 'send', id, data: 'x', expectOrigin: 'http://localhost:4567' }, over));
  assert.throws(() => send(), /not open/, 'still connecting');
  ws._open();
  assert.throws(() => send({ expectOrigin: 'https://evil.example' }), /left https:\/\/evil.example/);
  assert.throws(() => send({ expectOrigin: '' }), /left/);
  assert.throws(() => send({ id: 'ws9-zzzz' }), /no such stream/);
  assert.throws(() => send({ data: 'x'.repeat(1024 * 1024 + 1) }), /at most/);
  const es = new p.ctx.EventSource('http://localhost:4567/sse');
  assert.throws(() => send({ id: p.list().find((s) => s.kind === 'eventsource').id }), /one-way/);
  ws._close();
  assert.throws(() => send(), /not open/);
  assert.deepEqual(ws.sent, []);
  void es;
});

test('an EventSource keeps its semantics and records events, named events, errors, reconnects and close', () => {
  const p = page();
  const ES = p.ctx.EventSource;
  const es = new ES('/sse');
  assert.ok(es instanceof ES && es instanceof FakeES);
  assert.equal(es.constructor, ES);
  assert.equal(ES.OPEN, 1);
  const pageSaw = [];
  es.addEventListener('tick', (e) => pageSaw.push(e.data));
  es._open();
  es._event('message', '{"n":1}', '10');
  es._event('tick', 'T', '11');
  es._error(false);
  es._open();
  es._event('message', 'again');
  es.close();
  assert.deepEqual(pageSaw, ['T']);
  const [s] = p.list();
  assert.deepEqual([s.kind, s.state, s.reconnects, s.received], ['eventsource', 'closed', 1, 3]);
  const m = p.msgs({ id: s.id }).messages;
  assert.deepEqual(m.map((x) => [x.type, x.event, x.id, x.data]).filter((x) => x[0] === 'event'), [['event', 'message', '10', '{"n":1}'], ['event', 'tick', '11', 'T'], ['event', 'message', undefined, 'again']]);
  assert.ok(m.some((x) => x.type === 'error' && x.reconnecting === true));
  assert.equal(m.at(-1).type, 'close');
});

test('a streamed fetch is recorded chunk by chunk while the page still reads the whole body', async () => {
  const p = page();
  let ctl;
  const body = new ReadableStream({ start(c) { ctl = c; } });
  p.queue(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  const res = await p.ctx.fetch('/events', { method: 'POST', body: 'q=1' });
  await settle();
  const net = p.drain().net;
  assert.equal(net.length, 1, 'the request entry does not wait for a body that never ends');
  const sid = net[0].streamId;
  assert.match(sid, /^fx1-/);
  const reader = res.body.getReader();
  const enc = new TextEncoder();
  ctl.enqueue(enc.encode('data: {"a":1}\n\n'));
  await settle();
  p.tick(40);
  ctl.enqueue(enc.encode('data: {"password":"hunter2hunter2"}\n\n'));
  const got = [];
  got.push(new TextDecoder().decode((await reader.read()).value));
  got.push(new TextDecoder().decode((await reader.read()).value));
  assert.deepEqual(got, ['data: {"a":1}\n\n', 'data: {"password":"hunter2hunter2"}\n\n'], 'the page reads its own copy untouched');
  await settle();
  let [s] = p.list();
  assert.deepEqual([s.id, s.kind, s.state, s.method, s.status, s.contentType, s.received], [sid, 'fetch', 'open', 'POST', 200, 'text/event-stream', 2]);
  let m = p.msgs({ id: sid }).messages;
  assert.deepEqual(m.map((x) => [x.type, x.dir]), [['chunk', 'in'], ['chunk', 'in']]);
  assert.ok(m[1].ts - m[0].ts === 40, 'each chunk carries its own time');
  assert.ok(!m[1].data.includes('hunter2'), m[1].data);
  ctl.close();
  await settle();
  [s] = p.list();
  assert.equal(s.state, 'closed');
  assert.equal(p.msgs({ id: sid }).messages.at(-1).type, 'close');
});

test('a text body without a length is a stream only when its chunks are spread out', async () => {
  const p = page();
  const enc = new TextEncoder();
  // Quick chunks: an ordinary chunked response.
  let a;
  p.queue(async () => new Response(new ReadableStream({ start(c) { a = c; } }), { headers: { 'content-type': 'application/json' } }));
  const r1 = await p.ctx.fetch('/api/list');
  a.enqueue(enc.encode('{"x":')); a.enqueue(enc.encode('1}')); a.close();
  assert.equal(await r1.text(), '{"x":1}');
  await settle();
  assert.deepEqual(p.list(), []);
  // Spread out: registered, with the chunks that came before.
  let b;
  p.queue(async () => new Response(new ReadableStream({ start(c) { b = c; } }), { headers: { 'content-type': 'application/json' } }));
  const r2 = await p.ctx.fetch('/api/slow');
  const rd = r2.body.getReader();
  b.enqueue(enc.encode('{"a":1}\n'));
  await rd.read(); await settle();
  p.tick(500);
  b.enqueue(enc.encode('{"a":2}\n'));
  await rd.read(); await settle();
  const [s] = p.list();
  assert.equal(s.kind, 'fetch');
  assert.deepEqual(p.msgs({ id: s.id }).messages.map((x) => x.data), ['{"a":1}', '{"a":2}'], 'JSON chunks are kept normalised and redacted');
  b.close();
  // A body with a length, an image or an error status is never tapped.
  p.queue(async () => new Response('{"ok":1}', { headers: { 'content-type': 'application/json', 'content-length': '8' } }));
  await (await p.ctx.fetch('/api/small')).text();
  await settle();
  assert.equal(p.list().length, 1);
});

// A fetch whose body the test feeds by hand; `src.cancelled` says whether the
// connection (the source of the tee) was released.
function feed(p, type, extra = {}) {
  const src = { cancelled: false, ctl: null };
  const body = new ReadableStream({ start(c) { src.ctl = c; }, cancel() { src.cancelled = true; } });
  p.queue(async () => new Response(body, { status: 200, headers: Object.assign({ 'content-type': type }, extra) }));
  return src;
}

test('the page cancelling its own body or reader cancels the tap, so the connection is released', async () => {
  for (const how of ['body', 'reader']) {
    const p = page();
    const src = feed(p, 'text/event-stream');
    const res = await p.ctx.fetch('/events');
    await settle();
    src.ctl.enqueue(new TextEncoder().encode('data: 1\n\n'));
    await settle();
    assert.equal(src.cancelled, false, 'a page that has not cancelled keeps the connection');
    if (how === 'body') await res.body.cancel(); else await res.body.getReader().cancel();
    await settle();
    assert.equal(src.cancelled, true, how + ': the tap let go too');
    const [s] = p.list();
    assert.equal(s.state, 'closed');
    assert.equal(p.msgs({ id: s.id }).messages.at(-1).reason, 'cancelled by the page');
  }
});

test('leaving a for-await loop over the body cancels the tap; preventCancel does not', async () => {
  for (const keep of [false, true]) {
    const p = page();
    const src = feed(p, 'text/event-stream');
    const res = await p.ctx.fetch('/events');
    await settle();
    src.ctl.enqueue(new TextEncoder().encode('data: 1\n\n'));
    await settle();
    const it = keep ? res.body.values({ preventCancel: true }) : res.body;
    for await (const chunk of it) { assert.ok(chunk.byteLength > 0); break; }
    await settle();
    const [s] = p.list();
    if (keep) { assert.equal(s.state, 'open', 'preventCancel keeps the connection'); continue; }
    assert.equal(src.cancelled, true, 'the iterator return() let go of the connection');
    assert.equal(s.state, 'closed');
    assert.equal(p.msgs({ id: s.id }).messages.at(-1).reason, 'cancelled by the page');
  }
});

test('an aborted pipeTo or pipeThrough cancels the tap; a pipe that is fine does not', async () => {
  for (const how of ['pipeTo', 'pipeThrough', 'pipeTo-done']) {
    const p = page();
    const src = feed(p, 'text/event-stream');
    const res = await p.ctx.fetch('/events');
    await settle();
    src.ctl.enqueue(new TextEncoder().encode('data: 1\n\n'));
    await settle();
    const ac = new AbortController();
    if (how === 'pipeTo') {
      const pr = res.body.pipeTo(new WritableStream(), { signal: ac.signal }).catch(() => {});
      await settle(); ac.abort(); await pr;
    } else if (how === 'pipeThrough') {
      res.body.pipeThrough(new TransformStream(), { signal: ac.signal });
      await settle(); ac.abort();
    } else {
      src.ctl.close();
      await res.body.pipeTo(new WritableStream());
    }
    await settle();
    const [s] = p.list();
    assert.equal(s.state, 'closed', how);
    if (how === 'pipeTo-done') assert.equal(p.msgs({ id: s.id }).messages.at(-1).reason, 'end of body');
    else { if (how !== 'pipeThrough') assert.equal(src.cancelled, true, how + ': connection released'); // a pipeThrough waits for its in-flight write before the engine cancels the source
       assert.equal(p.msgs({ id: s.id }).messages.at(-1).reason, 'cancelled by the page'); }
  }
});

test('a declared stream the page stopped reading is let go; a page that reads, or waits on a read, is not', async () => {
  const cfg = { bodies: true, full: true, slowApiMs: 1500, streamIdleMs: 30 };
  // Nobody reads the page's branch: the tap is cancelled after the idle time, the page's branch is untouched.
  const p = page(cfg);
  const src = feed(p, 'text/event-stream');
  const res = await p.ctx.fetch('/events');
  await settle();
  assert.equal(p.list()[0].state, 'open');
  p.tick(40);
  await settle(); await settle();
  const [s] = p.list();
  assert.equal(s.state, 'closed');
  assert.equal(p.msgs({ id: s.id }).messages.at(-1).reason, 'the page stopped reading');
  assert.equal(src.cancelled, false, 'the page still holds its own branch');
  assert.equal(res.bodyUsed, false);

  // A page parked on a pending read is reading.
  const q = page(cfg);
  feed(q, 'text/event-stream');
  const res2 = await q.ctx.fetch('/events');
  const rd = res2.body.getReader();
  const pending = rd.read();
  await settle();
  q.tick(500);
  await settle(); await settle();
  assert.equal(q.list()[0].state, 'open', 'a read in flight is not idle');
  void pending;

  // So is one consuming the body through a Response method.
  const r = page(cfg);
  feed(r, 'text/event-stream');
  const res3 = await r.ctx.fetch('/events');
  const whole = res3.text();
  await settle();
  r.tick(500);
  await settle(); await settle();
  assert.equal(r.list()[0].state, 'open', 'text() in flight is not idle');
  void whole;
});

test('a page that keeps reading is untouched: the tap does not cancel the shared connection', async () => {
  const p = page();
  const src = feed(p, 'text/event-stream');
  const res = await p.ctx.fetch('/events');
  const rd = res.body.getReader();
  src.ctl.enqueue(new TextEncoder().encode('data: 1\n\n'));
  await rd.read();
  await settle();
  src.ctl.enqueue(new TextEncoder().encode('data: 2\n\n'));
  assert.equal(new TextDecoder().decode((await rd.read()).value), 'data: 2\n\n');
  assert.equal(src.cancelled, false);
  assert.equal(p.list()[0].state, 'open');
});

test('an undeclared text body is probed within bounds: by bytes, by time, and never as a stream when it ends quickly', async () => {
  const enc = new TextEncoder();
  // Bytes: past 256 KB the probe is over, so a later spread-out chunk registers nothing.
  let p = page();
  let src = feed(p, 'application/json');
  let res = await p.ctx.fetch('/api/big');
  let rd = res.body.getReader();
  src.ctl.enqueue(enc.encode('x'.repeat(300 * 1024)));
  await rd.read(); await settle();
  p.tick(500);
  src.ctl.enqueue(enc.encode('y\n'));
  assert.equal((await rd.read()).value.length, 2, 'the page still gets everything');
  await settle();
  assert.deepEqual(p.list(), []);
  // Time: a chunk after PROBE_MS on the clock ends the probe before it can see a spread.
  p = page();
  src = feed(p, 'application/json');
  res = await p.ctx.fetch('/api/late');
  rd = res.body.getReader();
  p.tick(2500);
  src.ctl.enqueue(enc.encode('a\n'));
  await rd.read(); await settle();
  p.tick(500);
  src.ctl.enqueue(enc.encode('b\n'));
  await rd.read(); await settle();
  assert.deepEqual(p.list(), []);
  // Timer: nothing arrives for PROBE_MS, then the probe is cancelled by its own timer.
  p = page();
  src = feed(p, 'application/json');
  res = await p.ctx.fetch('/api/silent');
  rd = res.body.getReader();
  await new Promise((r) => setTimeout(r, 2200));
  src.ctl.enqueue(enc.encode('a\n'));
  await rd.read(); await settle();
  p.tick(500);
  src.ctl.enqueue(enc.encode('b\n'));
  await rd.read(); await settle();
  assert.deepEqual(p.list(), [], 'the probe is over');
  assert.equal(src.cancelled, false, 'and the page keeps its connection');
  // A page cancel on a probe is passed on as well.
  p = page();
  src = feed(p, 'application/json');
  res = await p.ctx.fetch('/api/x');
  await settle();
  await res.body.cancel(); await settle();
  assert.equal(src.cancelled, true);
});

test('a tab nobody can reach records nothing, and turning full off drops what was kept', () => {
  const p = page({ full: false });
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo');
  ws._open(); ws._msg('x');
  assert.deepEqual(p.list(), []);
  assert.ok(ws instanceof p.ctx.WebSocket, 'still the page\'s WebSocket');
  const q = page();
  const w = new q.ctx.WebSocket('ws://localhost:4567/echo');
  w._open();
  assert.equal(q.list().length, 1);
  q.configure({ enabled: true, bodies: true, full: false });
  assert.deepEqual(q.list(), []);
  // Sockets opened while off are not tracked after it is on again.
  q.configure({ enabled: true, bodies: true, full: true });
  w._msg('late');
  assert.deepEqual(q.list(), []);
});

test('streams are not part of the drain: a page nobody asks about pays for the ring buffer and nothing else', () => {
  const p = page();
  const ws = new p.ctx.WebSocket('ws://localhost:4567/echo');
  ws._open(); ws._msg('x');
  assert.deepEqual(Object.keys(p.drain()).sort(), ['con', 'droppedCon', 'droppedErr', 'droppedNet', 'enabled', 'errs', 'inflight', 'lastActivityMsAgo', 'navs', 'net', 'pend']);
  assert.equal(p.list()[0].messages, 1, 'the drain did not take them');
});

test('more than 60 streams: the oldest closed one goes first', () => {
  const p = page();
  const first = new p.ctx.WebSocket('ws://localhost:4567/0');
  first._open(); first._close();
  for (let i = 1; i <= 60; i++) new p.ctx.WebSocket('ws://localhost:4567/' + i);
  const urls = p.list().map((s) => s.url);
  assert.equal(urls.length, 60);
  assert.ok(!urls.includes('ws://localhost:4567/0'));
});
