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

function page(html) {
  const dom = new JSDOM('<!doctype html><body>' + html + '</body>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://app.test/' });
  const w = dom.window;
  // jsdom has no isContentEditable.
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true' || this.getAttribute('contenteditable') === ''; } });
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
