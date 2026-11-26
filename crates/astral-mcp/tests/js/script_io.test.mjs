// `astral.fetch` (#138, the page half in js/capture.js) and `type({fromEval})`
// (#139, the `evalValue` op of js/agent.js) under Node, against fake windows.
// Run by `cargo test -p astral-mcp` (tests/js_transforms.rs) or directly:
//   node --test crates/astral-mcp/tests/js/script_io.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const read = (f) => readFileSync(fileURLToPath(new URL(`../../js/${f}`, import.meta.url)), 'utf8');
const captureSrc = read('capture.js');
const agentSrc = read('agent.js');

// ── capture.js: agentFetch ───────────────────────────────────────────────────
function capturePage(origin = 'https://app.test') {
  const calls = [];
  let reply = () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  const loc = { href: origin + '/dash', origin, pathname: '/dash' };
  const ctx = {
    console: { log() {}, info() {}, warn() {}, debug() {}, error() {} },
    performance: { now: () => Date.now(), timeOrigin: Date.now(), getEntriesByType: () => [] },
    Date, setTimeout, clearTimeout, AbortController,
    TextDecoder, Headers, Request, Response, URL, URLSearchParams, JSON, Error, TypeError, Object, Array, String, Number, Math, WeakMap, Promise, Uint32Array,
    location: loc, history: { pushState() {} }, document: { getElementById: () => null },
    XMLHttpRequest: class { open() {} setRequestHeader() {} send() {} addEventListener() {} },
    fetch: (url, init) => { calls.push({ url, init }); return Promise.resolve(reply(url, init)); },
    addEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(captureSrc.replace('__ASTRAL_DEVMCP_KEY__', '"k"').replace('__ASTRAL_DEVMCP_CFG__', JSON.stringify({ bodies: true, full: true, slowApiMs: 1500 })), ctx);
  const api = Object.getOwnPropertyDescriptor(ctx, 'k').value;
  return { api, calls, loc, setReply: (f) => { reply = f; }, ctx };
}
const spec = (o) => JSON.stringify({ url: 'https://app.test/api/me', method: 'GET', headers: {}, expectOrigin: 'https://app.test', ...o });

test('astral.fetch sends through the wrapper, same-origin, with the session and no redirects', async () => {
  const p = capturePage();
  const out = JSON.parse(await p.api.fetch(spec({ headers: { accept: 'application/json' } })));
  assert.equal(out.status, 200);
  assert.equal(out.body, '{"ok":true}');
  assert.equal(p.calls.length, 1);
  const { init } = p.calls[0];
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.mode, 'same-origin');
  // The request went through the capture's wrapper: the page's log has it.
  const drained = JSON.parse(p.api.drain());
  assert.ok(drained.net.some((e) => e.url === 'https://app.test/api/me' && e.kind === 'fetch' && e.status === 200), JSON.stringify(drained.net));
});

test('a request to another origin, or after the tab moved, is refused before anything is sent', async () => {
  const p = capturePage();
  await assert.rejects(p.api.fetch(spec({ url: 'https://evil.test/x' })), /refused/);
  await assert.rejects(p.api.fetch(spec({ url: 'http://app.test/x' })), /refused/);
  await assert.rejects(p.api.fetch(spec({ url: 'https://user:pw@app.test/x' })), /refused/);
  await assert.rejects(p.api.fetch(spec({ url: 'javascript:1' })), /refused/);
  // The tab navigated between Rust's check and this call.
  p.loc.origin = 'https://other.test';
  await assert.rejects(p.api.fetch(spec({})), /tab left/);
  assert.equal(p.calls.length, 0);
});

test('a redirect is reported, never followed, and carries no body', async () => {
  const p = capturePage();
  p.setReply(() => ({ status: 0, statusText: '', type: 'opaqueredirect', url: '', headers: new Headers(), body: null, clone() { return this; } }));
  const out = JSON.parse(await p.api.fetch(spec({})));
  assert.equal(out.redirected, true);
  assert.equal(out.body, null);
  assert.match(out.bodyNote, /redirect/);
});

test('a response that came from elsewhere loses its body; a non-text one is not returned', async () => {
  const p = capturePage();
  p.setReply(() => {
    const r = new Response('secret', { status: 200, headers: { 'content-type': 'text/plain' } });
    Object.defineProperty(r, 'url', { value: 'https://evil.test/x' });
    return r;
  });
  const out = JSON.parse(await p.api.fetch(spec({})));
  assert.equal(out.body, null);
  assert.match(out.bodyNote, /another origin/);
  p.setReply(() => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } }));
  const bin = JSON.parse(await p.api.fetch(spec({})));
  assert.equal(bin.body, null);
  assert.match(bin.bodyNote, /non-text/);
});

test('a body is cut at 1 MB and says so; HEAD and GET never carry a request body', async () => {
  const p = capturePage();
  p.setReply(() => new Response('x'.repeat(1024 * 1024 + 4096), { status: 200, headers: { 'content-type': 'text/plain' } }));
  const out = JSON.parse(await p.api.fetch(spec({})));
  assert.equal(out.truncated, true);
  assert.ok(out.body.length <= 1024 * 1024);
  const q = capturePage();
  await q.api.fetch(spec({ method: 'GET', body: 'a=1' }));
  assert.equal(q.calls[0].init.body, undefined);
});

test('credential headers in the response are redacted page-side too', async () => {
  const p = capturePage();
  p.setReply(() => new Response('{}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'sid=abc', 'x-request-id': 'r1' } }));
  const out = JSON.parse(await p.api.fetch(spec({})));
  const h = Object.fromEntries(out.headers);
  assert.equal(h['x-request-id'], 'r1');
  assert.notEqual(h['set-cookie'], 'sid=abc');
});

// ── agent.js: evalValue ──────────────────────────────────────────────────────
function agentWorld(passwords = []) {
  class HTMLInputElement { constructor(type, value) { this.type = type; this.value = value; } getAttribute() { return null; } }
  const doc = { defaultView: { innerWidth: 1000, innerHeight: 800, frameElement: null }, title: 'Inbox' };
  doc.querySelectorAll = () => passwords.map((v) => new HTMLInputElement('password', v));
  doc.createElement = () => ({ style: {}, setAttribute() {}, appendChild() {}, attachShadow() { return {}; } });
  doc.documentElement = { isConnected: true };
  const ctx = { console, crypto: globalThis.crypto, performance, URL, WeakRef, Date, Math, document: doc, HTMLInputElement, setTimeout, clearTimeout, innerWidth: 1000, innerHeight: 800, location: { href: 'https://app.test/', origin: 'https://app.test' } };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(agentSrc, ctx);
  return async (op, args) => JSON.parse(await ctx.__astralDev.call(op, JSON.stringify(args)));
}

test('evalValue returns a string with the origin and document it ran in', async () => {
  const call = agentWorld();
  const r = await call('evalValue', { expression: 'document.title + "!"', expectOrigin: 'https://app.test' });
  assert.equal(r.ok, true);
  assert.equal(r.value.value, 'Inbox!');
  assert.equal(r.value.origin, 'https://app.test');
  assert.ok(r.value.doc);
  assert.equal((await call('evalValue', { expression: '42' })).value.value, '42');
  assert.equal((await call('evalValue', { expression: 'Promise.resolve("late")' })).value.value, 'late');
});

test('evalValue refuses another origin, a non-string, and never echoes a thrown message', async () => {
  const call = agentWorld();
  const moved = await call('evalValue', { expression: '"x"', expectOrigin: 'https://evil.test' });
  assert.equal(moved.ok, false);
  assert.match(moved.error, /tab left/);
  const obj = await call('evalValue', { expression: '({a: 1})' });
  assert.equal(obj.ok, false);
  assert.match(obj.error, /must give a string/);
  const thrown = await call('evalValue', { expression: 'throw new Error("LEAK-9876")' });
  assert.equal(thrown.ok, false);
  assert.ok(!thrown.error.includes('LEAK-9876'), thrown.error);
  const rejected = await call('evalValue', { expression: 'Promise.reject(new Error("LEAK-5555"))' });
  assert.ok(!rejected.error.includes('LEAK-5555'), rejected.error);
  const big = await call('evalValue', { expression: '"x".repeat(10001)' });
  assert.equal(big.ok, false);
});

test('a value copied from a password field is refused (the direct copy; a transformed one is documented as not caught)', async () => {
  const call = agentWorld(['hunter2-pass']);
  const same = await call('evalValue', { expression: '"hunter2-pass"' });
  assert.equal(same.ok, false);
  assert.match(same.error, /password field/);
  assert.ok(!same.error.includes('hunter2-pass'));
  assert.equal((await call('evalValue', { expression: '"prefix hunter2-pass suffix"' })).ok, false);
  assert.equal((await call('evalValue', { expression: '"someone@example.test"' })).ok, true);
  // The documented limit: a transformed copy is not recognised.
  assert.equal((await call('evalValue', { expression: '"hunter2-pass".split("").reverse().join("")' })).ok, true);
});
