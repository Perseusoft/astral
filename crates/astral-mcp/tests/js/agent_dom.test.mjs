// js/agent.js against a real DOM (jsdom): focus, locators, coverage, readable
// text. jsdom is a root devDependency (`pnpm install`); without it these tests
// are skipped, loudly, so a bare Rust checkout still runs the rest.
//   node --test crates/astral-mcp/tests/js/agent_dom.test.mjs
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

function page(html, pre) {
  const dom = new JSDOM('<!doctype html><body>' + html + '</body>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://app.test/' });
  const w = dom.window;
  // jsdom has no innerText (no layout) and no isContentEditable.
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true' || this.getAttribute('contenteditable') === ''; } });
  if (pre) pre(w);
  w.eval(src);
  const call = async (op, args) => JSON.parse(await w.__astralDev.call(op, JSON.stringify(args || {})));
  return { w, d: w.document, call };
}

// ── #143: type into the focused element ──────────────────────────────────────
test('type without a target types into the focused text field', opts, async () => {
  const { d, call } = page('<input id="a"><input id="b">');
  d.getElementById('b').focus();
  const f = await call('focusField', { text: 'hi' });
  assert.equal(f.ok, true, JSON.stringify(f));
  assert.equal(f.value.focused, true);
  const t = await call('type', { text: 'hello' });
  assert.equal(t.ok, true, JSON.stringify(t));
  assert.equal(d.getElementById('b').value, 'hello');
  assert.equal(d.getElementById('a').value, '');
});

test('type without a target reaches a focused contenteditable and a shadow-root input', opts, async () => {
  const { d, call } = page('<div id="c" contenteditable="true" tabindex="0">x</div><div id="h"></div>');
  d.getElementById('c').focus();
  const f = await call('focusField', { text: 'y' });
  assert.equal(f.ok, true, JSON.stringify(f));
  assert.equal(f.value.multiline, true);
  d.getElementById('c').blur();
  const root = d.getElementById('h').attachShadow({ mode: 'open' });
  const inner = d.createElement('input');
  root.appendChild(inner);
  inner.focus();
  const t = await call('type', { text: 'deep' });
  assert.equal(t.ok, true, JSON.stringify(t));
  assert.equal(inner.value, 'deep');
});

test('type without a target says why when nothing editable has focus', opts, async () => {
  const { d, call } = page('<button id="b">Go</button><input id="a">');
  let r = await call('type', { text: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.error, /no element has focus/);
  d.getElementById('b').focus();
  r = await call('focusField', { text: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.error, /focused element is not an editable field \(button\)/);
  assert.equal(d.getElementById('a').value, '');
});

// ── #144: CSS locators ───────────────────────────────────────────────────────
const CSS_PAGE = '<div class="ed" id="e1" contenteditable="true">one</div><div class="ed" id="e2" contenteditable="true">two</div>' +
  '<div class="ed" id="gone" style="display:none"></div><button class="ed" id="btn">Save</button><div id="h"></div>';

test('find({css}) returns visible matches, with no role or name needed', opts, async () => {
  const { call } = page(CSS_PAGE);
  const r = await call('find', { css: '.ed' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.count, 3, 'two editors and the button; the display:none one is not visible');
  assert.deepEqual(r.value.matches.map((m) => m.role).sort(), ['button', 'generic', 'generic'].sort());
});

test('a CSS locator combines with role and nth, and acts through locate()', opts, async () => {
  const { d, call } = page(CSS_PAGE);
  const r = await call('find', { css: '.ed', role: 'button' });
  assert.equal(r.value.count, 1);
  assert.equal(r.value.matches[0].name, 'Save');
  d.getElementById('e2').focus();
  const second = await call('focusTarget', { locator: { css: '[contenteditable]', nth: 1 } });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(d.activeElement.id, 'e2');
  const first = await call('focusTarget', { locator: { css: '[contenteditable]', nth: 0 } });
  assert.equal(d.activeElement.id, 'e1');
  assert.ok(first.value.ref);
});

test('a CSS locator that matches several elements asks for nth; a bad selector is a clear error', opts, async () => {
  const { call } = page(CSS_PAGE);
  const amb = await call('focusTarget', { locator: { css: '.ed' } });
  assert.equal(amb.ok, false);
  assert.match(amb.error, /3 elements match css="\.ed"/);
  const bad = await call('find', { css: 'div[' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /invalid CSS selector/);
  const none = await call('focusTarget', { locator: { css: '.nothing' } });
  assert.match(none.error, /no visible element matches css="\.nothing"/);
});

test('a CSS locator reaches into an open shadow root', opts, async () => {
  const { d, call } = page(CSS_PAGE);
  const root = d.getElementById('h').attachShadow({ mode: 'open' });
  const inner = d.createElement('span');
  inner.className = 'inside';
  inner.textContent = 'in the shadow';
  root.appendChild(inner);
  const r = await call('find', { css: '.inside' });
  assert.equal(r.value.count, 1, JSON.stringify(r));
});

// ── #145: find and locator errors name what covers an element ────────────────
// jsdom has no layout: give boxes and a hit test by hand. The popup covers the
// whole viewport; the page under it is `under` (a box too).
function covered(html, { popupSelector }) {
  const p = page(html);
  const { w, d } = p;
  const box = (l, t, wd, h) => ({ left: l, top: t, width: wd, height: h, right: l + wd, bottom: t + h, x: l, y: t });
  Object.defineProperty(w, 'innerWidth', { value: 1000 });
  Object.defineProperty(w, 'innerHeight', { value: 800 });
  const popup = d.querySelector(popupSelector);
  w.HTMLElement.prototype.getBoundingClientRect = function () { return this === popup ? box(0, 0, 1000, 800) : box(100, 100, 200, 30); };
  d.elementFromPoint = () => popup;
  return p;
}

test('find reports obscuredBy for a visible element that something covers', opts, async () => {
  const { call } = covered('<input id="end" aria-label="End date"><button id="free" aria-label="Free">x</button><div role="dialog" aria-label="Date picker"><button aria-label="Pick">1</button></div>', { popupSelector: '[role=dialog]' });
  const r = await call('find', { role: 'textbox', name: 'End date' });
  assert.equal(r.value.count, 1, 'a covered element is still found');
  const m = r.value.matches[0];
  assert.equal(m.obscuredBy.role, 'dialog');
  assert.equal(m.obscuredBy.name, 'Date picker');
  assert.match(m.obscuredBy.ref, /^e\d+$/);
});

test('find reports obscuredBy null when nothing covers the element', opts, async () => {
  const p = page('<input id="end" aria-label="End date">');
  p.w.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 100, top: 100, width: 200, height: 30, right: 300, bottom: 130 });
  p.d.elementFromPoint = () => p.d.getElementById('end');
  const r = await p.call('find', { role: 'textbox' });
  assert.equal(r.value.matches[0].obscuredBy, null);
});

test('a locator that finds nothing names the open popup an aria-hidden page sits under', opts, async () => {
  const { call } = covered('<div id="app" aria-hidden="true"><input id="end" aria-label="End date"></div><div role="dialog" aria-label="Date picker"><button aria-label="Pick">1</button></div>', { popupSelector: '[role=dialog]' });
  const f = await call('find', { role: 'textbox', name: 'End date' });
  assert.equal(f.value.count, 0);
  assert.equal(f.value.hiddenByDialog.length, 1);
  assert.equal(f.value.hiddenByDialog[0].name, 'End date');
  assert.equal(f.value.hiddenByDialog[0].obscuredBy.name, 'Date picker');
  const a = await call('focusTarget', { locator: { role: 'textbox', name: 'End date' } });
  assert.equal(a.ok, false);
  assert.match(a.error, /no visible element matches/);
  assert.match(a.error, /hidden from the page while something else is open on top: textbox "End date"/);
  assert.match(a.error, /covered by dialog "Date picker" \[ref=e\d+\]/);
  const withNth = await call('focusTarget', { locator: { role: 'textbox', name: 'End date', nth: 0 } });
  assert.match(withNth.error, /covered by dialog "Date picker"/);
});

test('a locator hidden by aria-hidden with no open dialog does not say to close anything', opts, async () => {
  const { call } = page('<div aria-hidden="true"><input aria-label="End date"></div><button>Go</button>');
  const a = await call('focusTarget', { locator: { role: 'textbox', name: 'End date' } });
  assert.equal(a.ok, false);
  assert.match(a.error, /hidden by aria-hidden or inert/);
  assert.doesNotMatch(a.error, /Close it|Escape/);
});

test('a locator for something truly absent keeps the plain error', opts, async () => {
  const { call } = page('<button>Go</button>');
  const a = await call('focusTarget', { locator: { role: 'textbox', name: 'Nope' } });
  assert.equal(a.ok, false);
  assert.doesNotMatch(a.error, /hidden from the page/);
  assert.equal((await call('find', { role: 'textbox' })).value.hiddenByDialog, undefined);
});

// ── #146: does the focused element take Backspace? ───────────────────────────
test('focusTarget says whether an editable element has focus', opts, async () => {
  const { d, call } = page('<input id="t"><input id="c" type="checkbox"><button id="b">Go</button><div id="ce" contenteditable="true" tabindex="0"></div>');
  assert.equal((await call('focusTarget', {})).value.editable, false, 'nothing focused: the body');
  assert.equal((await call('focusTarget', { ref: undefined, locator: { role: 'textbox' } })).value.editable, true);
  assert.equal(d.activeElement.id, 't');
  for (const [id, want] of [['c', false], ['b', false], ['ce', true]]) {
    d.getElementById(id).focus();
    const r = await call('focusTarget', {});
    assert.equal(r.value.editable, want, id);
    assert.equal(r.value.activeTag, d.getElementById(id).localName);
  }
});

test('focusTarget flags focus it cannot look into: a cross-origin frame, a closed shadow root', opts, async () => {
  const { d, call } = page('<iframe id="f"></iframe><x-closed id="x" tabindex="0"></x-closed><button id="b">Go</button>');
  assert.equal((await call('focusTarget', {})).value.focusUnknown, false, 'nothing focused');
  d.getElementById('b').focus();
  assert.equal((await call('focusTarget', {})).value.focusUnknown, false, 'a plain button is known');
  d.getElementById('x').focus();
  assert.equal((await call('focusTarget', {})).value.focusUnknown, true, 'a custom element with no visible root');
  const f = d.getElementById('f');
  Object.defineProperty(f, 'contentDocument', { value: null });
  Object.defineProperty(d, 'activeElement', { value: f, configurable: true });
  assert.equal((await call('focusTarget', {})).value.focusUnknown, true, 'a frame that cannot be read');
});

// ── #147: readable text, and why it is empty ─────────────────────────────────
test('readable returns the page text, with no emptyBecause', opts, async () => {
  const { call } = page('<main><p>' + 'Quarterly numbers are in and they look healthy. '.repeat(6) + '</p></main>');
  const r = await call('readable', {});
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.value.text.length > 0);
  assert.equal(r.value.emptyBecause, undefined);
});

test('readable says why the text is empty: nothing rendered, custom elements, iframes', opts, async () => {
  let p = page('');
  let r = await p.call('readable', {});
  assert.equal(r.value.text, '');
  assert.ok(r.value.emptyBecause.some((m) => /nothing is rendered yet/.test(m)), JSON.stringify(r.value.emptyBecause));

  p = page('<app-shell></app-shell><x-card></x-card>');
  r = await p.call('readable', {});
  assert.ok(r.value.emptyBecause.some((m) => /2 custom element\(s\).*closed shadow root/.test(m)), JSON.stringify(r.value.emptyBecause));

  p = page('<iframe src="about:blank"></iframe>');
  r = await p.call('readable', {});
  assert.ok(r.value.emptyBecause.some((m) => /same-origin iframe/.test(m)), JSON.stringify(r.value.emptyBecause));
});

// ── #149: requests the agent makes from evaluate are recorded ────────────────
test('a fetch made from evaluate is recorded with its bodies and handed out by drainResources', opts, async () => {
  let page_fetch_calls = 0;
  const { w, call } = page('', (win) => {
    win.TextDecoder = TextDecoder; // jsdom has none
    win.fetch = async (input, init) => {
      page_fetch_calls++;
      const text = '{"name":"x","token":"abc"}';
      return {
        status: 201, statusText: 'Created', headers: new win.Headers({ 'content-type': 'application/json', 'set-cookie': 'a=b' }),
        body: { getReader() { let done = false; return { read: async () => (done ? { done: true } : ((done = true), { done: false, value: new TextEncoder().encode(text) })), cancel() {} }; } },
        clone() { return this; },
      };
    };
  });
  const r = await call('evaluate', { expression: "fetch('/api/tasks?x=1', { method: 'post', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: '{\"a\":1}' }).then((r) => r.status)" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.result, 201, 'the page code still gets the real response');
  assert.equal(page_fetch_calls, 1);
  await new Promise((res) => setTimeout(res, 20));
  const d = await call('drainResources', {});
  assert.equal(d.value.agentRequests.length, 1, JSON.stringify(d));
  const e = d.value.agentRequests[0];
  assert.equal(e.kind, 'fetch');
  assert.equal(e.method, 'POST');
  assert.equal(e.url, 'https://app.test/api/tasks?x=1');
  assert.equal(e.status, 201);
  assert.equal(e.requestBody, '{"a":1}');
  assert.equal(e.responseBody, '{"name":"x","token":"abc"}', 'raw here: Rust redacts, exactly as for page requests');
  assert.deepEqual(e.requestHeaders.map((h) => h[0].toLowerCase()).sort(), ['authorization', 'content-type']);
  const again = await call('drainResources', {});
  assert.equal(again.value.agentRequests.length, 0, 'a drain empties the buffer');
});

test('a failed fetch from evaluate is recorded with its error', opts, async () => {
  const { call } = page('', (win) => { win.fetch = async () => { throw new TypeError('Load failed'); }; });
  const r = await call('evaluate', { expression: "fetch('/x').catch((e) => e.message)" });
  assert.equal(r.value.result, 'Load failed');
  await new Promise((res) => setTimeout(res, 10));
  const d = await call('drainResources', {});
  assert.equal(d.value.agentRequests[0].status, 0);
  assert.equal(d.value.agentRequests[0].error, 'Load failed');
});

// ── #162: close_tab asks whether a form is half filled ───────────────────────
test('dirtyForms counts edited fields and never reads a password', opts, async () => {
  const { d, call } = page('<form><input id="a" value="x"><input id="p" type="password"><textarea id="t"></textarea><input id="c" type="checkbox"></form>');
  assert.deepEqual((await call('dirtyForms')).value, { dirty: 0 });
  d.getElementById('a').value = 'changed';
  d.getElementById('p').value = 'secret-that-is-not-counted';
  d.getElementById('t').value = 'note';
  d.getElementById('c').checked = true;
  const r = await call('dirtyForms');
  assert.deepEqual(r.value, { dirty: 3 });
  assert.ok(!JSON.stringify(r).includes('secret'));
});
