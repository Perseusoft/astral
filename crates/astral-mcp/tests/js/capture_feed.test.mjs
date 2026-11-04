// Unit tests of js/capture.js's DevTools-feed half (#16) under Node, against a
// fake window: request ids, pending reports, actions and initiators, console
// call sites, navigation marks. Run by `cargo test -p astral-mcp`
// (tests/js_transforms.rs) when `node` is on PATH, or directly:
//   node --test crates/astral-mcp/tests/js/capture_feed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const raw = readFileSync(fileURLToPath(new URL('../../js/capture.js', import.meta.url)), 'utf8');

function page(cfg = { bodies: true, full: true, slowApiMs: 1500 }, nav = { type: 'navigate', timeOrigin: 1_799_999_999_000 }, sessionStorage = undefined) {
  let clock = 1_800_000_000_000;
  const listeners = {};
  const fetchQueue = [];
  const loc = { href: 'http://localhost:4555/app', pathname: '/app' };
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
    console: { log() {}, info() {}, warn() {}, debug() {}, error() {} },
    performance: {
      now: () => clock,
      timeOrigin: nav.timeOrigin,
      getEntriesByType: (t) => (t === 'navigation' && nav.type ? [{ type: nav.type }] : []),
    },
    Date: { now: () => clock },
    TextDecoder, Headers, Request, Response, URL, URLSearchParams, JSON, Error, TypeError, Object, Array, String, Number, Math, WeakMap, Promise, Uint32Array,
    location: loc,
    history: { pushState() {} },
    document: { getElementById: () => null },
    XMLHttpRequest: FakeXHR,
    fetch: () => fetchQueue.shift()(),
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
  };
  if (sessionStorage) ctx.sessionStorage = sessionStorage;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(raw.replace('__ASTRAL_DEVMCP_KEY__', '"k"').replace('__ASTRAL_DEVMCP_CFG__', JSON.stringify(cfg)), ctx);
  const api = () => Object.getOwnPropertyDescriptor(ctx, 'k').value;
  return {
    ctx, loc,
    tick: (ms) => { clock += ms; },
    fire: (t, e) => { for (const f of listeners[t] || []) f(e); },
    queue: (f) => fetchQueue.push(f),
    drain: () => JSON.parse(api().drain()),
    configure: (c) => api().configure(c),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

test('a document reports its own navigation, stamped at its start', () => {
  const load = page().drain();
  assert.deepEqual(load.navs, [{ kind: 'load', url: 'http://localhost:4555/app', ts: 1_799_999_999_000 }]);
  const reload = page(undefined, { type: 'reload', timeOrigin: 1_799_999_999_500 }).drain();
  assert.equal(reload.navs[0].kind, 'reload');
  // No navigation timing at all: a load, stamped now.
  const bare = page(undefined, { type: null, timeOrigin: undefined }).drain();
  assert.deepEqual([bare.navs[0].kind, bare.navs[0].ts], ['load', 1_800_000_000_000]);
});

test('navigation marks are kept in errors-only mode too, and SPA changes are marked once per URL', () => {
  const p = page({ full: false });
  p.drain();
  p.loc.href = 'http://localhost:4555/app/orders';
  p.ctx.history.pushState({}, '', '/app/orders');
  p.fire('popstate', {});
  p.loc.href = 'http://localhost:4555/app/orders#2';
  p.fire('hashchange', {});
  const d = p.drain();
  assert.deepEqual(d.navs.map((n) => [n.kind, n.url]), [['spa', 'http://localhost:4555/app/orders'], ['spa', 'http://localhost:4555/app/orders#2']]);
  assert.deepEqual(d.pend, []);
});

test('a fetch is reported when it starts and again when it ends, under one id, with its action and initiator', async () => {
  const p = page();
  p.drain();
  p.fire('click', { target: { nodeType: 1, tagName: 'BUTTON', getAttribute: () => null, closest() { return this; }, innerText: 'Guardar' } });
  p.tick(50);
  let resolve;
  p.queue(() => new Promise((r) => { resolve = r; }));
  const done = p.ctx.fetch('/api/save', { method: 'POST', body: 'a=1', headers: { 'X-Api-Key': 'k', accept: 'json' } });
  const started = p.drain();
  assert.equal(started.pend.length, 1);
  const s = started.pend[0];
  assert.match(s.rid, /^[a-z0-9]+-1$/);
  assert.deepEqual([s.kind, s.method, s.url], ['fetch', 'POST', 'http://localhost:4555/api/save']);
  assert.equal(s.action.label, 'Guardar');
  assert.ok(s.requestHeaders.some(([k, v]) => k === 'x-api-key' && v === '[redacted]'));
  assert.ok(/capture_feed\.test\.mjs:\d+:\d+/.test(s.at), `initiator is the calling frame: ${s.at}`);
  assert.equal(started.net.length, 0);
  p.tick(30);
  resolve(new Response('{"ok":true}', { status: 201, statusText: 'Created', headers: { 'content-type': 'application/json' } }));
  await done;
  await settle();
  const ended = p.drain();
  assert.equal(ended.net.length, 1);
  const e = ended.net[0];
  assert.deepEqual([e.rid, e.status, e.statusText, e.action.label], [s.rid, 201, 'Created', 'Guardar']);
  assert.equal(e.at, s.at);
  assert.equal(e.responseBody, '{"ok":true}');
});

test('XHR start and end share an id; an abort ends as canceled', () => {
  const p = page();
  p.drain();
  const x = new p.ctx.XMLHttpRequest();
  x.open('GET', '/api/list');
  x.send();
  const s = p.drain().pend[0];
  assert.equal(s.kind, 'xhr');
  x.fire('abort');
  x.fire('loadend');
  const e = p.drain().net[0];
  assert.equal(e.rid, s.rid);
  assert.equal(e.error, 'canceled');
});

test('console entries carry their call site, and errors their stack', () => {
  const p = page();
  p.drain();
  p.ctx.console.log('hello', { a: 1 });
  p.ctx.console.warn(new Error('careful'));
  const d = p.drain();
  assert.equal(d.con[0].text, 'hello {"a":1}');
  assert.ok(/capture_feed\.test\.mjs:\d+:\d+/.test(d.con[0].at), d.con[0].at);
  assert.equal(d.con[0].stack, undefined);
  assert.ok(d.con[1].stack.includes('careful') || d.con[1].stack.includes('capture_feed'), d.con[1].stack);
});

test('errors-only mode reports no starts and no call sites; switching to full starts both', async () => {
  const p = page({ full: false });
  p.drain();
  p.queue(() => Promise.resolve(new Response('x', { status: 200 })));
  await p.ctx.fetch('/api/a');
  p.ctx.console.log('quiet');
  await settle();
  let d = p.drain();
  assert.deepEqual([d.pend.length, d.net.length, d.con.length], [0, 0, 0]);
  p.configure({ enabled: true, full: true, bodies: false });
  p.queue(() => Promise.resolve(new Response('x', { status: 200 })));
  await p.ctx.fetch('/api/b');
  await settle();
  d = p.drain();
  assert.deepEqual([d.pend.length, d.net.length], [1, 1]);
  assert.equal(d.pend[0].rid, d.net[0].rid);
  p.configure({ enabled: false });
  assert.deepEqual(p.drain().navs, []);
});

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, size: () => m.size };
}

// #31 regression: `await fetch(POST /api/auth/register); location.assign('/account')`
// — the POST ended after the last drain and the document went away before
// the next one. It must reach the next document's drain, exactly once.
test('a request that ends right before the page navigates is carried to the next document', async () => {
  const store = fakeStorage();
  const before = page(undefined, undefined, store);
  before.drain();
  before.queue(() => Promise.resolve(new Response('{"id":7}', { status: 201, headers: { 'content-type': 'application/json' } })));
  await before.ctx.fetch('/api/auth/register', { method: 'POST', body: '{"email":"a@b.test"}' });
  await settle();
  before.ctx.console.error('about to leave');
  before.fire('pagehide', { persisted: false });
  assert.equal(store.size(), 1, 'handed off');
  assert.equal(before.drain().net.length, 0, 'the old document no longer holds it (no double report from a bfcache restore)');

  const after = page(undefined, { type: 'navigate', timeOrigin: 1_800_000_000_100 }, store);
  const d = after.drain();
  assert.equal(store.size(), 0, 'taken once');
  assert.deepEqual(d.net.map((e) => [e.method, e.url, e.status]), [['POST', 'http://localhost:4555/api/auth/register', 201]]);
  assert.equal(d.con[0].text, 'about to leave');
  assert.equal(d.navs[d.navs.length - 1].kind, 'load', 'the new document still reports its own load, last');
  assert.equal(after.drain().net.length, 0, 'not reported twice');

  // Nothing to carry: nothing is written. A stale hand-off is ignored.
  const quiet = page(undefined, undefined, fakeStorage());
  quiet.drain();
  quiet.fire('pagehide', {});
  const stale = fakeStorage();
  stale.setItem('k:carry', JSON.stringify({ ts: 1, net: [{ kind: 'fetch', url: 'x' }] }));
  assert.equal(page(undefined, undefined, stale).drain().net.length, 0);
});
