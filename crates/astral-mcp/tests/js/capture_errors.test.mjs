// Unit tests of js/capture.js's Error Inbox half under Node, against a fake
// window (no DOM). Run by `cargo test -p astral-mcp` (tests/js_transforms.rs)
// when `node` is on PATH, or directly:
//   node --test crates/astral-mcp/tests/js/capture_errors.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const raw = readFileSync(fileURLToPath(new URL('../../js/capture.js', import.meta.url)), 'utf8');

function el(tag, props = {}, attrs = {}) {
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    closest() { return this; },
    ...props,
  };
}

// A fresh page: fake clock, fetch, XHR, console, listeners.
function page(cfg = { bodies: false, full: true, slowApiMs: 1500 }) {
  let clock = 1_800_000_000_000;
  const listeners = {};
  const consoleCalls = [];
  const fetchQueue = [];
  class FakeXHR {
    constructor() { this.l = {}; this.status = 0; this.statusText = ''; this.responseType = ''; this.responseText = ''; this.headers = {}; }
    open() {}
    setRequestHeader() {}
    send() {}
    addEventListener(t, f) { (this.l[t] = this.l[t] || []).push(f); }
    getAllResponseHeaders() { return Object.entries(this.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n'); }
    getResponseHeader(k) { return this.headers[k] || null; }
    fire(t) { for (const f of this.l[t] || []) f(); }
  }
  const ctx = {
    console: { log() {}, info() {}, warn() {}, debug() {}, error: (...a) => consoleCalls.push(a) },
    performance: { now: () => clock },
    Date: { now: () => clock },
    TextDecoder, Headers, Request, Response, URL, URLSearchParams, JSON, Error, TypeError, Object, Array, String, Number, Math, WeakMap, Promise,
    location: { href: 'http://localhost:4555/checkout?token=abc', pathname: '/checkout' },
    history: { pushState() {} },
    document: { getElementById: () => null },
    XMLHttpRequest: FakeXHR,
    fetch: () => fetchQueue.shift()(),
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const src = raw.replace('__ASTRAL_DEVMCP_KEY__', '"k"').replace('__ASTRAL_DEVMCP_CFG__', JSON.stringify(cfg));
  vm.runInContext(src, ctx);
  return {
    ctx,
    // The global as the script sees it (not the same object as ctx under vm).
    win: vm.runInContext('window', ctx),
    tick: (ms) => { clock += ms; },
    fire: (t, e) => { for (const f of listeners[t] || []) f(e); },
    queue: (f) => fetchQueue.push(f),
    drain: () => JSON.parse(Object.getOwnPropertyDescriptor(ctx, 'k').value.drain()),
    consoleCalls,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

test('a failed fetch after a click carries the action and a redacted preview', async () => {
  const p = page();
  p.fire('click', { target: el('button', { innerText: '  Pagar\n' }) });
  p.tick(200);
  p.queue(() => Promise.resolve(new Response(JSON.stringify({ error: 'card declined', token: 'tok_live', user: { password: 'x' } }), { status: 500, statusText: 'Internal Server Error', headers: { 'content-type': 'application/json', 'set-cookie': 'sid=1' } })));
  await p.ctx.fetch('/api/pay', { method: 'post', headers: { Authorization: 'Bearer abc' } });
  await settle();
  const d = p.drain();
  const e = d.errs.find((x) => x.kind === 'http');
  assert.ok(e, JSON.stringify(d.errs));
  assert.equal(e.request.status, 500);
  assert.equal(e.request.method, 'POST');
  assert.equal(e.request.url, 'http://localhost:4555/api/pay');
  assert.deepEqual(e.action && [e.action.kind, e.action.label, e.action.role], ['click', 'Pagar', 'button']);
  assert.ok(e.request.bodyPreview.includes('card declined'));
  assert.ok(!e.request.bodyPreview.includes('tok_live') && !e.request.bodyPreview.includes('"x"'), e.request.bodyPreview);
  assert.ok(e.request.requestHeaders.every(([k, v]) => k !== 'authorization' || v === '[redacted]'));
  assert.equal(d.net.length, 1, 'full mode keeps the network log too');
});

test('previews keep error codes and hide only credentials (#25)', async () => {
  const p = page();
  const body = { error: { code: 'payment_gateway_error', message: 'Gateway timeout' }, max_tokens: 100, oauth: { code: '4/0AX4XfWh7Qm3Lp9TzKc2vB8nY1sR6dE5uI0oP' }, apiKey: 'k-1', note: 'Bearer abcdefghijkl ghp_abcdefghijklmnopqrstuvwxyz0123456789' };
  p.queue(() => Promise.resolve(new Response(JSON.stringify(body), { status: 502, headers: { 'content-type': 'application/json' } })));
  await p.ctx.fetch('/api/checkout', { method: 'POST' });
  await settle();
  const e = p.drain().errs.find((x) => x.kind === 'http');
  const v = JSON.parse(e.request.bodyPreview);
  assert.equal(v.error.code, 'payment_gateway_error');
  assert.equal(v.max_tokens, 100);
  assert.equal(v.oauth.code, '[redacted]');
  assert.equal(v.apiKey, '[redacted]');
  assert.ok(!v.note.includes('abcdefghijkl') && !v.note.includes('ghp_'), v.note);
  // Text that does not parse: the same rules on key=value pairs.
  p.queue(() => Promise.resolve(new Response('error code=payment_failed password=hunter2 session_id: s1', { status: 500, headers: { 'content-type': 'text/plain' } })));
  await p.ctx.fetch('/api/x');
  await settle();
  const t = p.drain().errs.find((x) => x.kind === 'http').request.bodyPreview;
  assert.ok(t.includes('code=payment_failed') && !t.includes('hunter2') && !t.includes('s1'), t);
});

test('slow calls link to the click that started them; aborts are not errors', async () => {
  const p = page();
  p.fire('click', { target: el('button', { innerText: 'Buscar (lento)' }) });
  p.tick(100);
  let resolve;
  p.queue(() => new Promise((r) => { resolve = r; }));
  const done = p.ctx.fetch('/api/search');
  p.tick(6000); // past the 5 s window by the time it answers
  resolve(new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }));
  await done;
  await settle();
  p.queue(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  await p.ctx.fetch('/api/x').catch(() => {});
  p.queue(() => Promise.reject(new TypeError('Load failed')));
  await p.ctx.fetch('/api/flaky').catch(() => {});
  await settle();
  const d = p.drain();
  const slow = d.errs.find((x) => x.kind === 'slow');
  assert.equal(slow.request.durationMs, 6000);
  assert.equal(slow.action.label, 'Buscar (lento)');
  assert.equal(slow.request.bodyPreview, undefined, 'no body for a success');
  const net = d.errs.filter((x) => x.kind === 'network');
  assert.equal(net.length, 1);
  assert.equal(net[0].message, 'Load failed');
  assert.equal(net[0].action, null, 'the click is more than 5 s old');
});

test('XHR: 401 with preview, timeout as network, abort ignored', () => {
  const p = page();
  const ok = new p.ctx.XMLHttpRequest();
  ok.open('GET', '/api/profile');
  ok.send();
  ok.status = 401; ok.statusText = 'Unauthorized'; ok.headers = { 'content-type': 'application/json' };
  ok.responseText = '{"error":"expired","access_token":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefgh"}';
  ok.fire('loadend');
  const t = new p.ctx.XMLHttpRequest();
  t.open('GET', '/api/slow'); t.send(); t.fire('timeout'); t.fire('loadend');
  const a = new p.ctx.XMLHttpRequest();
  a.open('GET', '/api/a'); a.send(); a.fire('abort'); a.fire('loadend');
  const d = p.drain();
  assert.deepEqual(d.errs.map((e) => e.kind), ['http', 'network']);
  assert.ok(!d.errs[0].request.bodyPreview.includes('eyJ'), d.errs[0].request.bodyPreview);
  assert.equal(d.errs[1].message, 'timeout');
});

test('console.error, exceptions, rejections and resources; Enter never reads a value', () => {
  const p = page({ full: false });
  p.fire('keydown', { key: 'Enter', target: el('input', { type: 'text', value: 'my secret search', placeholder: 'Buscar' }) });
  p.ctx.console.error('Boom', 42);
  assert.equal(p.consoleCalls.length, 1, 'the real console still gets the call');
  const err = new TypeError("undefined is not an object (evaluating 'r.total')");
  p.fire('error', { target: p.win, message: err.message, filename: 'http://localhost:4555/app.js', lineno: 12, colno: 5, error: err });
  p.fire('unhandledrejection', { reason: new Error('nope') });
  p.fire('error', { target: el('img', { src: 'http://localhost:4555/missing.png' }) });
  p.fire('error', { target: el('div') });
  const d = p.drain();
  assert.deepEqual(d.errs.map((e) => e.kind), ['console', 'exception', 'rejection', 'resource']);
  assert.equal(d.errs[0].message, 'Boom 42');
  assert.equal(d.errs[0].action.kind, 'key');
  assert.equal(d.errs[0].action.label, 'Buscar');
  assert.ok(!JSON.stringify(d).includes('my secret search'));
  assert.deepEqual(d.errs[1].source, { url: 'http://localhost:4555/app.js', line: 12, col: 5 });
  assert.equal(d.errs[2].message, 'Unhandled rejection: Error: nope');
  assert.equal(d.errs[3].tag, 'img');
  assert.equal(d.errs[0].pageUrl, 'http://localhost:4555/checkout?token=abc', 'Rust redacts the query');
  assert.equal(d.con.length, 0, 'errors-only mode keeps no console log');
  assert.equal(d.net.length, 0);
});

test('configure switches modes and the slow threshold', async () => {
  const p = page({ full: true, slowApiMs: 1500 });
  Object.getOwnPropertyDescriptor(p.ctx, 'k').value.configure({ enabled: true, full: false, slowApiMs: 100 });
  let resolve;
  p.queue(() => new Promise((r) => { resolve = r; }));
  const done = p.ctx.fetch('/api/a');
  p.tick(150);
  resolve(new Response('ok', { status: 200 }));
  await done;
  await settle();
  const d = p.drain();
  assert.equal(d.errs[0].kind, 'slow');
  assert.equal(d.net.length, 0);
  Object.getOwnPropertyDescriptor(p.ctx, 'k').value.configure({ enabled: false });
  p.ctx.console.error('x');
  assert.equal(p.drain().errs.length, 0);
});
