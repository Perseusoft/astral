// Screenshot annotations (#216): the `annotate` option of shotBegin in
// js/agent.js against jsdom: targets resolved like action locators, the SVG
// marks (text only as textContent, a fixed palette), the order under the mask
// boxes, and the clean-up. jsdom is a root devDependency; without it the
// tests are skipped, loudly.
//   node --test crates/astral-mcp/tests/js/agent_shot_annotate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../../js/agent.js', import.meta.url)), 'utf8');
let JSDOM = null;
try {
  ({ JSDOM } = await import('jsdom'));
} catch (e) {
  console.error('SKIPPED: jsdom is not installed (' + e.code + '); run `pnpm install`');
}
const opts = { skip: !JSDOM && 'jsdom is not installed' };

function page() {
  const dom = new JSDOM('<!doctype html><body><button id="go">Create account</button><input id="email" type="text" aria-label="Email"><input id="pw" type="password"><form id="f"></form></body>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://app.test/' });
  const w = dom.window;
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return false; } });
  const boxes = { go: [100, 200, 120, 40], email: [100, 100, 200, 30], pw: [100, 150, 200, 30], f: [50, 50, 400, 300] };
  w.HTMLElement.prototype.getBoundingClientRect = function rect() {
    const b = boxes[this.id];
    if (!b) return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 };
    return { left: b[0], top: b[1], width: b[2], height: b[3], right: b[0] + b[2], bottom: b[1] + b[3], x: b[0], y: b[1] };
  };
  Object.defineProperty(w.HTMLElement.prototype, 'offsetParent', { get() { return this.parentNode; } });
  // A scroll position the tests can watch: scrollTo moves it, calls are recorded.
  const scrollCalls = [];
  let sy = 0;
  Object.defineProperty(w, 'scrollY', { get: () => sy, configurable: true });
  Object.defineProperty(w, 'pageYOffset', { get: () => sy, configurable: true });
  w.scrollTo = (o) => { scrollCalls.push(o); sy = o.top ?? 0; };
  const scrollTo = (v) => { sy = v; };
  w.eval(src);
  const call = async (op, args) => JSON.parse(await w.__astralDev.call(op, JSON.stringify(args || {})));
  // The cover's shadow root is closed: capture it as it is attached.
  const roots = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function patched(init) { const r = attach.call(this, init); roots.push(r); return r; };
  return { w, d: w.document, call, roots, boxes, scrollCalls, scrollTo };
}
const kinds = (root) => [...root.querySelector('svg').children].map((n) => n.localName);
const all = (root, sel) => [...root.querySelectorAll(sel)];

test('every shape draws SVG from locators, refs, css and points; the svg sits under the password cover', opts, async () => {
  const p = page();
  const snap = await p.call('snapshot', {});
  assert.equal(snap.ok, true, JSON.stringify(snap));
  const ref = /button "Create account" \[ref=(e\d+)\]/.exec(snap.value.tree)?.[1];
  assert.ok(ref, 'the button has a ref');
  const r = await p.call('shotBegin', { annotate: [
    { shape: 'arrow', target: { locator: { role: 'button', name: 'Create account' } }, from: null, text: 'Click here', color: 'red' },
    { shape: 'circle', target: { locator: { css: '#email' } }, color: 'blue' },
    { shape: 'rect', target: { ref }, color: 'green', text: '<b>x</b>' },
    { shape: 'text', target: { x: 40, y: 80 }, text: 'Step 2: your details', color: 'yellow' },
    { shape: 'step', target: { locator: { css: '#email' } }, n: 1, color: 'purple' },
    { shape: 'highlight', target: { locator: { css: '#f' } } },
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.annotated, 6);
  assert.deepEqual(r.value.skipped, []);
  assert.equal(r.value.changed, true);
  const root = p.roots[0];
  const svg = root.querySelector('svg');
  assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
  const k = kinds(root);
  assert.equal(k[0], 'path', 'the highlight layer is first: one even-odd path, no mask');
  assert.equal(root.querySelector('path').getAttribute('fill-rule'), 'evenodd');
  assert.equal(all(root, 'mask').length, 0);
  assert.match(svg.getAttribute('style') || '', /^all:\s*initial;/, 'the page cannot inherit into the marks');
  for (const t of ['circle', 'line', 'polygon']) assert.ok(k.includes(t), t);
  assert.ok(all(root, 'rect').length >= 3);
  // Text is text: markup stays a string, nothing is built from it.
  assert.ok(all(root, 'text').some((t) => t.textContent === '<b>x</b>'));
  assert.equal(all(root, 'b').length, 0);
  assert.ok(all(root, 'text').some((t) => t.textContent === '1'));
  assert.ok(all(root, 'text').some((t) => t.textContent === 'Step 2: your details'));
  // A default tail sits above the button's right part (box 100..220 x 200..240),
  // clear of the target; the head stops just outside its edge, not at its middle.
  const line = root.querySelector('line');
  assert.deepEqual([line.getAttribute('x1'), line.getAttribute('y1')], ['190', '140']);
  const [x2, y2] = [Number(line.getAttribute('x2')), Number(line.getAttribute('y2'))];
  assert.ok(y2 < 200 && y2 > 140 && x2 > 100 && x2 < 220, x2 + ',' + y2);
  // The step badge is left of the email field (x 100), centered on it, not over it.
  const badge = root.querySelector('circle');
  assert.deepEqual([badge.getAttribute('cx'), badge.getAttribute('cy')], ['78', '115']);
  // A wide field gets a hugging pill, not an ellipse; a highlight gets a ring.
  assert.ok(all(root, 'rect').some((r) => r.getAttribute('x') === '84' && r.getAttribute('width') === '232'), 'pill round the 200x30 field');
  assert.equal(all(root, 'ellipse').length, 0);
  assert.ok(all(root, 'rect').some((r) => r.getAttribute('stroke') === '#ffffff' && r.getAttribute('stroke-width') === '2.5'), 'highlight ring');
  // The password cover is a later sibling, so it is drawn over the marks.
  const kids = [...root.children];
  assert.equal(kids[0].localName, 'svg');
  assert.ok(kids.length >= 2 && kids[1].localName === 'div', 'password box after the svg');
  // Palette only: every color comes from the table.
  const ok = new Set(['#e5322d', '#1f6feb', '#1a7f37', '#e8710a', '#f5c400', '#8250df', '#111111', '#ffffff', '#000000', 'none']);
  for (const n of all(root, '*')) for (const a of ['fill', 'stroke']) { const v = n.getAttribute(a); if (v) assert.ok(ok.has(v), a + '=' + v); }
  const end = await p.call('shotEnd', { token: r.value.token });
  assert.equal(end.value.intact, true);
  assert.equal(p.d.querySelector('astral-shot-cover'), null, 'removed afterwards');
});

test('a target that is not found names the annotation, leaves no cover and keeps the scroll', opts, async () => {
  const p = page();
  const r = await p.call('shotBegin', { annotate: [
    { shape: 'circle', target: { locator: { css: '#email' } } },
    { shape: 'rect', target: { locator: { role: 'button', name: 'Nope' } } },
  ] });
  assert.equal(r.ok, false);
  assert.match(r.error, /annotate\[1\] \(rect\): the target: no visible element matches/);
  assert.equal(p.d.querySelector('astral-shot-cover'), null);
  const stale = await p.call('shotBegin', { annotate: [{ shape: 'circle', target: { ref: 'e999' } }] });
  assert.match(stale.error, /annotate\[0\] \(circle\): the target: stale ref/);
  const bad = await p.call('shotBegin', { annotate: [{ shape: 'circle', target: { locator: { css: 'a[b' } } }] });
  assert.match(bad.error, /annotate\[0\] \(circle\)/);
});

test('too many shapes is an error; no annotate leaves the cover as before', opts, async () => {
  const p = page();
  const many = Array.from({ length: 21 }, () => ({ shape: 'text', target: { x: 1, y: 1 }, text: 'a' }));
  const r = await p.call('shotBegin', { annotate: many });
  assert.equal(r.ok, false);
  assert.match(r.error, /at most 20/);
  const plain = await p.call('shotBegin', {});
  assert.equal(plain.value.annotated, 0);
  assert.equal(p.roots.at(-1).querySelector('svg'), null);
  await p.call('shotEnd', {});
});

test('an element target off screen is scrolled into view only without a region or fullPage; the scroll is restored', opts, async () => {
  const p = page();
  p.boxes.go = [100, 5000, 120, 40];
  const scrolled = [];
  p.w.HTMLElement.prototype.scrollIntoView = function s() { scrolled.push(this.id); };
  const a = await p.call('shotBegin', { annotate: [{ shape: 'rect', target: { locator: { css: '#go' } } }] });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(scrolled, ['go']);
  await p.call('shotEnd', {});
  scrolled.length = 0;
  const b = await p.call('shotBegin', { fullPage: true, annotate: [{ shape: 'rect', target: { locator: { css: '#go' } } }] });
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.deepEqual(scrolled, [], 'a full-page shot needs no scroll');
  await p.call('shotEnd', {});
});

test('a failure after a target was scrolled into view puts the scroll back (invalid mask, too many masks)', opts, async () => {
  for (const masks of [['!!!'], ['div']]) {
    const p = page();
    p.boxes.go = [100, 5000, 120, 40];
    p.w.HTMLElement.prototype.scrollIntoView = function s() { p.scrollTo(5000); };
    if (masks[0] === 'div') {
      const q = p.w.document.querySelectorAll.bind(p.w.document);
      p.w.document.querySelectorAll = (sel) => (sel === 'div' ? Array.from({ length: 600 }, () => p.d.createElement('div')) : q(sel));
    }
    const r = await p.call('shotBegin', { masks, annotate: [{ shape: 'rect', target: { locator: { css: '#go' } } }] });
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(p.w.scrollY, 0, 'scroll restored for masks ' + masks);
    const last = p.scrollCalls.at(-1);
    assert.deepEqual([last.left, last.top, last.behavior], [0, 0, 'instant']);
    assert.equal(p.d.querySelector('astral-shot-cover'), null);
  }
});

test('a scrollable ancestor that scrollIntoView moved is put back by shotEnd', opts, async () => {
  const p = page();
  const box = p.d.createElement('div');
  box.id = 'box';
  p.d.body.insertBefore(box, p.d.body.firstChild);
  const go = p.d.getElementById('go');
  box.appendChild(go);
  Object.defineProperty(box, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
  box.scrollTop = 0;
  p.boxes.go = [100, 5000, 120, 40];
  p.w.HTMLElement.prototype.scrollIntoView = function s() { box.scrollTop = 700; };
  const r = await p.call('shotBegin', { annotate: [{ shape: 'rect', target: { locator: { css: '#go' } } }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(box.scrollTop, 700);
  await p.call('shotEnd', { token: r.value.token });
  assert.equal(box.scrollTop, 0);
});

test('a target clipped away by a scroll container is scrolled into view', opts, async () => {
  const p = page();
  const box = p.d.createElement('div');
  box.id = 'box';
  p.d.body.appendChild(box);
  box.appendChild(p.d.getElementById('go'));
  box.style.overflow = 'auto';
  p.boxes.box = [0, 300, 300, 100];
  p.boxes.go = [100, 600, 120, 40];
  const scrolled = [];
  p.w.HTMLElement.prototype.scrollIntoView = function s() { scrolled.push(this.id); };
  const r = await p.call('shotBegin', { annotate: [{ shape: 'rect', target: { locator: { css: '#go' } } }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(scrolled, ['go']);
});

test('markup in a label is drawn as literal text; unknown or inherited color names fall back to red', opts, async () => {
  const p = page();
  const evil = '<img src=x onerror=alert(1)>';
  const r = await p.call('shotBegin', { annotate: [
    { shape: 'text', target: { x: 10, y: 10 }, text: evil, color: 'toString' },
    { shape: 'text', target: { x: 10, y: 60 }, text: 'x', color: '__proto__' },
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const root = p.roots[0];
  assert.ok(all(root, 'text').some((t) => t.textContent === evil));
  assert.equal(all(root, 'img').length, 0);
  for (const rect of all(root, 'rect')) assert.equal(rect.getAttribute('fill'), '#e5322d');
  for (const t of all(root, 'text')) assert.match(t.getAttribute('style'), /-webkit-text-security:none/);
});

test('shotEnd says when an annotated element moved; an annotation outside the image is listed', opts, async () => {
  const p = page();
  const r = await p.call('shotBegin', { annotate: [
    { shape: 'rect', target: { locator: { css: '#email' } } },
    { shape: 'circle', target: { x: 5000, y: 5000 } },
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.outside, [1]);
  assert.equal(r.value.annotated, 2);
  p.boxes.email = [100, 140, 200, 30];
  const end = await p.call('shotEnd', { token: r.value.token });
  assert.equal(end.value.annotationsMoved, true);
  const r2 = await p.call('shotBegin', { annotate: [{ shape: 'rect', target: { locator: { css: '#email' } } }] });
  assert.equal((await p.call('shotEnd', { token: r2.value.token })).value.annotationsMoved, false);
});

test('overlapping highlights merge into one hole', opts, async () => {
  const p = page();
  p.boxes.pw = [100, 120, 200, 30];
  const r = await p.call('shotBegin', { annotate: [
    { shape: 'highlight', target: { locator: { css: '#email' } } },
    { shape: 'highlight', target: { locator: { css: '#pw' } } },
    { shape: 'highlight', target: { x: 900, y: 700 } },
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = p.roots[0].querySelector('path').getAttribute('d');
  assert.equal((d.match(/M/g) || []).length, 3, 'the page plus two holes (the overlapping pair merged): ' + d);
});
