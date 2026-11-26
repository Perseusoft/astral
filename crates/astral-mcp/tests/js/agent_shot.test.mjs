// Screenshot evidence (#134, #136, #139): the shotBegin / shotEnd ops of
// js/agent.js against a minimal fake DOM: the region, the boxes drawn over
// masked elements and password fields, the drawer's text, and the clean-up.
//   node --test crates/astral-mcp/tests/js/agent_shot.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const src = readFileSync(fileURLToPath(new URL('../../js/agent.js', import.meta.url)), 'utf8');

function world() {
  const doc = { defaultView: { innerWidth: 1000, innerHeight: 800, frameElement: null } };
  const scrolls = [];
  const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, x: l, y: t, right: l + w, bottom: t + h });
  class HTMLInputElement {}
  const mk = (tag, box = [0, 0, 0, 0]) => ({
    tag, children: [], style: {}, attrs: {}, isConnected: false, className: '', textContent: '', ownerDocument: doc,
    get childElementCount() { return this.children.length; },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    appendChild(c) { c.isConnected = this.isConnected; c.parent = this; this.children.push(c); return c; },
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); },
    getBoundingClientRect() { return rect(...box); },
    scrollIntoView() { this.scrolled = true; },
    attachShadow() { const r = mk('#shadow'); r.isConnected = true; this.shadow = r; return r; },
  });
  const input = (type, box, ac) => { const e = mk('input', box); Object.setPrototypeOf(e, HTMLInputElement.prototype); e.type = type; if (ac) e.attrs.autocomplete = ac; return e; };
  const pass = input('password', [10, 10, 200, 20]);
  const hidden = input('password', [0, 0, 0, 0]);
  const email = input('text', [10, 50, 200, 20]);
  const card = mk('div', [100, 200, 300, 150]);
  const table = { '#card': [card], '#email': [email], '.nope': [], input: [pass, hidden, email] };
  doc.querySelectorAll = (sel) => {
    if (sel === '*') return [];
    if (sel.includes('[')) throw new SyntaxError('bad selector');
    return table[sel] || [];
  };
  doc.createElement = (t) => mk(t);
  doc.documentElement = Object.assign(mk('html', [0, 0, 1000, 3000]), { scrollWidth: 1000, scrollHeight: 3000 });
  doc.documentElement.isConnected = true;
  doc.body = null;
  const ctx = { console, crypto: globalThis.crypto, performance, URL, WeakRef, Date, Math, document: doc, HTMLInputElement, setTimeout, clearTimeout, innerWidth: 1000, innerHeight: 800, scrollX: 0, scrollY: 0, location: { href: 'https://x.test/' } };
  ctx.getComputedStyle = (el) => ({ display: 'block', visibility: 'visible', opacity: '1', transform: 'none', filter: 'none', clipPath: 'none', ...(el.computed || {}) });
  ctx.scrollTo = (o) => { scrolls.push(o); ctx.scrollX = o.left; ctx.scrollY = o.top; };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const call = async (op, args) => JSON.parse(await ctx.__astralDev.call(op, JSON.stringify(args)));
  const covers = () => doc.documentElement.children.filter((c) => c.tag === 'astral-shot-cover');
  return { doc, call, covers, scrolls, ctx };
}

test('password fields are covered even when nothing is asked, and only the visible ones', async () => {
  const { call, covers } = world();
  const r = await call('shotBegin', {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.masked, 1);
  assert.equal(r.value.region, null);
  const [host] = covers();
  assert.equal(host.shadow.children.length, 1);
  assert.match(host.shadow.children[0].style.cssText, /background:#000/);
  assert.equal((await call('shotEnd', {})).ok, true);
  assert.equal(covers().length, 0, 'removed afterwards');
});

test('mask selectors add boxes; a selector that matches nothing is not an error; a bad one is', async () => {
  const { call, covers } = world();
  assert.equal((await call('shotBegin', { masks: ['#email', '.nope'] })).value.masked, 2);
  await call('shotEnd', {});
  assert.equal(covers().length, 0);
  const bad = await call('shotBegin', { masks: ['a[b'] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /invalid CSS selector/);
});

test('a selector gives the element region; a clip scrolls the page and shotEnd scrolls it back', async () => {
  const { call, scrolls, ctx } = world();
  const s = await call('shotBegin', { selector: '#card' });
  assert.deepEqual(s.value.region, { x: 100, y: 200, w: 300, h: 150 });
  await call('shotEnd', {});
  const none = await call('shotBegin', { selector: '.nope' });
  assert.equal(none.ok, false);
  assert.match(none.error, /no visible element/);

  const c = await call('shotBegin', { clip: { x: 50, y: 1500, w: 400, h: 300 } });
  assert.deepEqual(c.value.region, { x: 0, y: 0, w: 400, h: 300 });
  assert.deepEqual(c.value.scroll, { x: 0, y: 0 });
  assert.equal(ctx.scrollY, 1500);
  await call('shotEnd', { scroll: c.value.scroll });
  assert.equal(ctx.scrollY, 0);
  assert.equal(scrolls.length, 2);

  const out = await call('shotBegin', { clip: { x: 0, y: 5000, w: 10, h: 10 } });
  assert.equal(out.ok, false);
  assert.match(out.error, /outside the page/);
});

test('the viewport region is the whole view', async () => {
  const { call } = world();
  assert.deepEqual((await call('shotBegin', { viewport: true })).value.region, { x: 0, y: 0, w: 1000, h: 800 });
});

test('the drawer shows only the text it was given, as text', async () => {
  const { call, covers } = world();
  const r = await call('shotBegin', { drawer: { rows: [{ text: '1 GET /a 200', selected: false }, { text: '<img src=x onerror=1>', bad: true }], detail: { title: 'POST /pay', tab: 'Response', text: '{"ok":true}' } } });
  assert.equal(r.value.drawn, true);
  const flat = [];
  const walk = (n) => { flat.push(n); n.children.forEach(walk); };
  walk(covers()[0].shadow);
  const texts = flat.map((n) => n.textContent).filter(Boolean);
  assert.ok(texts.includes('<img src=x onerror=1>'), 'markup stays text');
  assert.ok(texts.includes('{"ok":true}') && texts.includes('Response') && texts.includes('redacted capture'));
  assert.ok(!texts.some((t) => /header/i.test(t)), 'no headers tab');
  assert.ok(!flat.some((n) => n.tag === 'img'), 'no element built from text');
  await call('shotEnd', {});
  assert.equal(covers().length, 0);
});

test('shotEnd reports an intact cover, and a cover the page removed or hid is not intact', async () => {
  let w = world();
  await w.call('shotBegin', {});
  const ok = (await w.call('shotEnd', {})).value;
  assert.deepEqual([ok.intact, ok.connected, ok.boxes, ok.expected], [true, true, 1, 1]);

  w = world();
  await w.call('shotBegin', {});
  w.covers()[0].remove();
  assert.equal((await w.call('shotEnd', {})).value.intact, false, 'removed by the page');

  w = world();
  await w.call('shotBegin', {});
  w.covers()[0].computed = { opacity: '0' };
  assert.equal((await w.call('shotEnd', {})).value.intact, false, 'made transparent');

  w = world();
  await w.call('shotBegin', {});
  w.covers()[0].shadow.children.length = 0;
  assert.equal((await w.call('shotEnd', {})).value.intact, false, 'boxes gone');

  assert.equal((await world().call('shotEnd', {})).value.intact, false, 'no cover at all (the document changed)');
});

test('the cover host carries every visibility property as !important inline', async () => {
  const w = world();
  await w.call('shotBegin', {});
  const css = w.covers()[0].style.cssText;
  for (const p of ['visibility:visible', 'opacity:1', 'transform:none', 'filter:none', 'clip-path:none', 'display:block']) assert.ok(css.includes(p + '!important'), p);
});

test('sensitive fields are masked first and too many masks is an error, never a slice', async () => {
  const w = world();
  // 600 distinct elements behind one selector, plus the password field.
  const many = Array.from({ length: 600 }, (_, i) => { const e = w.doc.createElement('div'); e.getBoundingClientRect = () => ({ left: i, top: 0, width: 5, height: 5 }); return e; });
  const orig = w.doc.querySelectorAll;
  w.doc.querySelectorAll = (sel) => (sel === '.many' ? many : orig(sel));
  const r = await w.call('shotBegin', { masks: ['.many'] });
  assert.equal(r.ok, false);
  assert.match(r.error, /too many elements to mask/);
  assert.equal(w.covers().length, 0, 'no cover is left behind');
  w.doc.querySelectorAll = (sel) => (sel === '.many' ? many.slice(0, 100) : orig(sel));
  const ok = await w.call('shotBegin', { masks: ['.many'] });
  assert.equal(ok.value.masked, 101, 'the password field and all 100');
  assert.match(w.covers()[0].shadow.children[0].style.cssText, /left:8px/, 'the password field (left 10) is the first box');
});

test('shotEnd with a token reports intact only for the begin that owns the cover (#137)', async () => {
  const w = world();
  const a = (await w.call('shotBegin', { masks: ['#email'] })).value;
  assert.ok(a.token, 'begin returns a token');
  // A second begin replaces the cover (the first one's masks are gone).
  const b = (await w.call('shotBegin', {})).value;
  assert.notEqual(a.token, b.token);
  const late = (await w.call('shotEnd', { token: a.token })).value;
  assert.equal(late.intact, false, 'the first begin no longer owns the cover');
  assert.equal(w.covers().length, 1, 'the second begin cover is left alone');
  assert.equal((await w.call('shotEnd', { token: b.token })).value.intact, true);
  assert.equal(w.covers().length, 0);
  // No token: ends whatever is there (clean-up after a timeout).
  await w.call('shotBegin', {});
  assert.equal((await w.call('shotEnd', {})).value.cleared, true);
  assert.equal(w.covers().length, 0);
});

test('the cover host also pins clip, mask, contain, content-visibility and zoom (#138)', async () => {
  const w = world();
  await w.call('shotBegin', {});
  const css = w.covers()[0].style.cssText;
  for (const p of ['clip:auto', 'mask:none', 'contain:none', 'content-visibility:visible', 'zoom:1', 'overflow:visible', 'position:absolute', 'z-index:2147483647']) assert.ok(css.includes(p + '!important'), p);
});

test('a page that edits the cover inline style or its computed clip, mask, contain or position is not intact (#138)', async () => {
  const cases = [
    (h) => { h.style.cssText = 'display:block'; },
    (h) => { h.computed = { overflow: 'hidden' }; },
    (h) => { h.computed = { position: 'static' }; },
    (h) => { h.computed = { zIndex: '1' }; },
    (h) => { h.computed = { clip: 'rect(0px, 0px, 0px, 0px)' }; },
    (h) => { h.computed = { maskImage: 'linear-gradient(red, red)' }; },
    (h) => { h.computed = { contain: 'paint' }; },
    (h) => { h.computed = { contentVisibility: 'hidden' }; },
  ];
  for (const [i, tamper] of cases.entries()) {
    const w = world();
    await w.call('shotBegin', {});
    tamper(w.covers()[0]);
    assert.equal((await w.call('shotEnd', {})).value.intact, false, 'case ' + i);
  }
  const w = world();
  await w.call('shotBegin', {});
  w.covers()[0].computed = { overflow: 'visible', position: 'absolute', zIndex: '2147483647', clip: 'auto', maskImage: 'none', contain: 'none', contentVisibility: 'visible' };
  assert.equal((await w.call('shotEnd', {})).value.intact, true, 'the expected computed values stay intact');
});
