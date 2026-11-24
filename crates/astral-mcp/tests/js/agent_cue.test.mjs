// Action cues (#112) against a minimal fake DOM: the cue ops of js/agent.js
// share one host with the test-run markers, so their hand-over is what is
// checked here (a marked run ends, cues draw again; idle cleanup).
//   node --test crates/astral-mcp/tests/js/agent_cue.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const src = readFileSync(fileURLToPath(new URL('../../js/agent.js', import.meta.url)), 'utf8');

function world() {
  const doc = { defaultView: { innerWidth: 1000, innerHeight: 800, frameElement: null } };
  const mk = (tag) => {
    const e = {
      tag, children: [], style: {}, attrs: {}, isConnected: false, className: '', innerHTML: '', ownerDocument: doc,
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { c.isConnected = this.isConnected; c.parent = this; this.children.push(c); return c; },
      remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); },
      getBoundingClientRect() { return { left: 10, top: 10, width: 100, height: 20, x: 10, y: 10, right: 110, bottom: 30 }; },
      scrollIntoView() {},
      attachShadow() { const r = mk('#shadow'); r.adoptedStyleSheets = []; r.isConnected = true; this.shadow = r; return r; },
    };
    return e;
  };
  doc.createElement = mk;
  doc.documentElement = mk('html');
  doc.documentElement.isConnected = true;
  doc.body = null;
  doc.activeElement = mk('input');
  class CSSStyleSheet { replaceSync(c) { this.css = c; } }
  const ctx = { console, crypto: globalThis.crypto, performance, URL, WeakRef, Date, Math, document: doc, CSSStyleSheet, setTimeout, clearTimeout, innerWidth: 1000, innerHeight: 800, location: { href: 'https://x.test/' } };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const call = async (op, args) => JSON.parse(await ctx.__astralDev.call(op, JSON.stringify(args)));
  return { doc, call };
}

test('a cue draws once a marked run has ended, and the host goes when idle', async () => {
  const { doc, call } = world();
  const hosts = () => doc.documentElement.children.length;
  assert.equal((await call('markAction', { caption: 'Click' })).ok, true);
  assert.deepEqual((await call('cue', { kind: 'key', moveMs: 0 })).value, { drawn: false }, 'a marker showing takes precedence');
  await call('clearMarks', {});
  assert.equal(hosts(), 0);
  assert.equal((await call('cue', { kind: 'key', moveMs: 0 })).value.drawn, true);
  assert.equal((await call('cue', { kind: 'key', moveMs: 0 })).value.drawn, true);
  assert.equal(hosts(), 1);
  assert.deepEqual((await call('cueHide', {})).value, { hidden: true });
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal(hosts(), 0, 'no host left once idle');
});

test('the cue styles are a constructable stylesheet, not a style element', async () => {
  const { doc, call } = world();
  await call('cue', { kind: 'key', moveMs: 0 });
  const root = doc.documentElement.children[0].shadow;
  assert.equal(root.adoptedStyleSheets.length, 1);
  assert.ok(!JSON.stringify(root.children[0].children.map((c) => c.tag)).includes('style'));
  await call('clearMarks', {});
});

test('an action tied to the cue document is refused in another document', async () => {
  const { call } = world();
  const c = await call('cue', { kind: 'key', moveMs: 0 });
  assert.equal(typeof c.value.doc, 'string');
  assert.equal((await call('info', { expectDoc: c.value.doc })).ok, true);
  const refused = await call('info', { expectDoc: 'another-document' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /the page changed while the pointer moved/);
  await call('clearMarks', {});
});
