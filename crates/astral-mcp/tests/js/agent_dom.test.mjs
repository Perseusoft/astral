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
