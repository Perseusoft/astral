// Unit tests of the pure half of js/agent.js (shape, onlyInteractive,
// serialize, …) under Node, with no DOM. Run by `cargo test -p astral-mcp`
// (tests/js_transforms.rs) when `node` is on PATH, or directly:
//   node --test crates/astral-mcp/tests/js/agent_transforms.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const src = readFileSync(fileURLToPath(new URL('../../js/agent.js', import.meta.url)), 'utf8');
const ctx = { console, crypto: globalThis.crypto, performance, URL, WeakRef, Date, Math };
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.__ASTRAL_DEVMCP_TEST__ = true;
vm.createContext(ctx);
vm.runInContext(src, ctx);
const T = ctx.__astralDev.__test;

// Builders for plain nodes, the shape `collect` produces.
let elId = 0;
const node = (role, name = '', kids = [], extra = {}) => ({ el: { id: ++elId }, role, name, props: [], attrs: [], value: null, interactive: false, kids, ...extra });
const btn = (name, extra = {}) => node('button', name, [], { interactive: true, ...extra });
const link = (name, url, extra = {}) => node('link', name, [], { interactive: true, attrs: ['url=' + url], ...extra });
const text = (t) => ({ text: t });

// A fresh ref issuer per test, like the live one: sequential, lazy, stable.
function refs() {
  const map = new Map();
  let next = 1;
  return {
    map,
    peek: (n) => map.get(n.el) || 'e' + next,
    commit: (n) => { if (!map.has(n.el)) map.set(n.el, 'e' + next++); return map.get(n.el); },
  };
}
const render = (items, opts = {}, r = refs()) => T.serialize(T.shape(opts.interactive ? T.onlyInteractive(items) : items, opts), { maxChars: opts.maxChars || 100000, depth: opts.depth || 0, header: opts.header }, r);

test('adjacent text merges into one line', () => {
  const out = render([node('list', '', [text('123 points'), text('by'), link('pg', '/u'), text('2 hours'), text('ago')])]);
  assert.equal(out.tree, '- list [ref=e1]:\n  - text: 123 points by\n  - link "pg" [ref=e2] [url=/u]\n  - text: 2 hours ago');
});

test('single-child wrappers collapse in both modes; other single children stay unless compact', () => {
  const tree = [node('group', '', [node('generic', '', [btn('Go')])]), node('listitem', '', [link('Home', '/')])];
  assert.equal(render(tree).tree, '- button "Go" [ref=e1]\n- listitem [ref=e2]:\n  - link "Home" [ref=e3] [url=/]');
  assert.equal(render(tree, { compact: true }).tree, '- button "Go" [ref=e1]\n- link "Home" [ref=e2] [url=/]');
});

test('a named or stateful wrapper is never collapsed', () => {
  const tree = [node('group', 'Filters', [btn('A')]), node('group', '', [btn('B')], { props: ['expanded'] })];
  const out = render(tree, { compact: true }).tree;
  assert.match(out, /group "Filters"/);
  assert.match(out, /group \[expanded\]/);
});

test('compact prunes empty structure and inlines a lone text child', () => {
  const tree = [
    node('list', '', [node('listitem', '', []), node('listitem', '', [text('only text')]), node('listitem', '', [text('a'), btn('b')])]),
    node('separator'),
    node('img', ''),
    node('iframe', 'ad'),
  ];
  const out = render(tree, { compact: true }).tree;
  assert.equal(out, '- list [ref=e1]:\n  - text: only text\n  - listitem [ref=e2]:\n    - text: a\n    - button "b" [ref=e3]\n- iframe "ad" [ref=e4]');
});

test('compact drops separator-only text but keeps text with words or numbers', () => {
  const items = [link('new', 'newest'), text('|'), link('past', 'front'), text(' · '), text('('), link('a.com', 'from'), text(')'), text('1.'), text('| hide |')];
  const out = render(items, { compact: true }).tree;
  assert.equal(out, '- link "new" [ref=e1] [url=newest]\n- link "past" [ref=e2] [url=front]\n- link "a.com" [ref=e3] [url=from]\n- text: 1. | hide |');
  assert.match(render(items).tree, /text: \|/, 'kept when not compact');
});

test('compact inlines text into a non-wrapper parent', () => {
  const out = render([node('heading', '', [text('Title')], { props: ['level=1'] }), node('dialog', '', [text('Saved')])], { compact: true }).tree;
  assert.equal(out, '- heading [level=1] [ref=e1]: Title\n- dialog [ref=e2]: Saved');
});

test('an HN-like layout collapses to the links and their text', () => {
  // What `collect` returns for HN once layout tables are transparent: a
  // clickable-free run of links and text with no table/row/cell nodes.
  const row = (i) => [text(i + '.'), link('upvote', 'vote?id=' + i), link('Story ' + i, 'https://s/' + i), text('(s.com)'), text(i * 10 + ' points by'), link('user' + i, 'user?id=u' + i), text('| hide |'), link(i + ' comments', 'item?id=' + i)];
  const items = [link('Hacker News', 'news'), link('new', 'newest'), text('|'), link('past', 'front'), ...row(1), ...row(2)];
  const out = render(items, { compact: true }).tree;
  assert.ok(!/table|row|cell/.test(out), out);
  assert.match(out, /- text: \(s\.com\) 10 points by/);
  // One merge per row ("(s.com)" + "N points by") and the lone "|" dropped.
  assert.equal(out.split("\n").length, items.length - 3);
});

test('interactive mode keeps actionable nodes, headings and labelled or landmark context only', () => {
  const tree = [
    node('banner', '', [node('heading', 'Site', [], { props: ['level=1'] }), text('tagline')]),
    node('navigation', 'Main', [node('list', '', [node('listitem', '', [link('Home', '/')]), node('listitem', '', [link('About', '/a')])])]),
    node('article', '', [text('long body'), node('group', '', [text('x')])]),
    node('form', '', [node('textbox', 'Email', [], { interactive: true, value: 'a@b' }), btn('Send')]),
  ];
  const out = render(tree, { interactive: true, compact: true }).tree;
  assert.equal(out, [
    '- heading "Site" [level=1] [ref=e1]',
    '- navigation "Main" [ref=e2]:',
    '  - link "Home" [ref=e3] [url=/]',
    '  - link "About" [ref=e4] [url=/a]',
    '- form [ref=e5]:',
    '  - textbox "Email" [ref=e6]: "a@b"',
    '  - button "Send" [ref=e7]',
  ].join('\n'));
});

test('depth limits nesting and says how much is below', () => {
  const tree = [node('navigation', 'N', [node('list', 'L', [link('a', '/a'), link('b', '/b')])])];
  const out = render(tree, { depth: 1 }).tree;
  assert.equal(out, '- navigation "N" [ref=e1] [+3 below: depth limit]');
  assert.equal(render(tree, { depth: 2 }).tree.split('\n').length, 2);
});

test('truncation issues refs only for emitted lines and names the open container', () => {
  const r = refs();
  const many = Array.from({ length: 50 }, (_, i) => btn('Button number ' + i));
  const out = render([node('list', 'Big', many)], { maxChars: 400 }, r);
  assert.ok(out.truncated);
  const shown = (out.tree.match(/\[ref=e\d+\]/g) || []).length;
  assert.equal(r.map.size, shown, 'no ref is issued for a node the agent never saw');
  assert.equal(out.issued, shown);
  assert.match(out.tree, /cut inside e1/);
  assert.match(out.tree, /no refs yet/);
});

test('refs are stable across snapshots: the same element keeps its ref, new ones get new numbers', () => {
  const r = refs();
  const a = btn('A');
  const b = btn('B');
  render([a, b], {}, r);
  const c = btn('C');
  const out = render([c, b, a], {}, r).tree;
  assert.equal(out, '- button "C" [ref=e3]\n- button "B" [ref=e2]\n- button "A" [ref=e1]');
});

test('options of a select are listed without refs', () => {
  const sel = node('combobox', 'Fruit', [node('option', 'Apple', [], { noRef: true, interactive: true, props: ['selected'] })], { interactive: true, value: 'Apple' });
  assert.equal(render([sel]).tree, '- combobox "Fruit" [ref=e1]: "Apple":\n  - option "Apple" [selected]');
});

test('header line comes first and is not a ref', () => {
  const out = render([btn('x')], { header: 'document "T" [url=https://a/]' }).tree;
  assert.equal(out, '- document "T" [url=https://a/]\n  - button "x" [ref=e1]');
});

test('fnv1a and stable id heuristics', () => {
  assert.equal(T.fnv1a(''), '811c9dc5');
  assert.equal(T.fnv1a('a'), 'e40c292c');
  assert.equal(T.fnv1a('hello world'), T.fnv1a('hello world'));
  for (const good of ['main', 'login-form', 'submit_btn', 'nav2']) assert.ok(T.stableToken(good), good);
  for (const bad of [':r1a:', 'ember123', 'id-1699999999', 'a3f9c2b8e1d4', 'react-select-2-input', 'x'.repeat(80)]) assert.ok(!T.stableToken(bad), bad);
});

test('locator text matching', () => {
  assert.ok(T.matchText('  Sign   in ', 'sign in', false));
  assert.ok(!T.matchText('Sign in', 'sign in', true));
  assert.ok(T.matchText('Sign  in', 'Sign in', true));
  assert.ok(T.matchText('Sign in now', 'IN', false));
});

test('the key grammar', () => {
  for (const ok of ['Enter', 'a', 'Shift+Tab', 'Control+Alt+Delete', 'ArrowDown', 'é', 'Cmd+a']) assert.ok(T.KEY_RE.test(ok), ok);
  for (const bad of ['', 'Shift+', 'Foo+Bar+Baz+Qux+a', 'Enter Enter']) assert.ok(!T.KEY_RE.test(bad), bad);
});

// ── Page performance (#33) ──────────────────────────────────────────────────
const perfState = () => ({ cls: 0, clsCur: 0, clsFirst: 0, clsLast: 0, inpTop: [], inpIds: new Set(), inpCount: 0 });

test('INP is the longest interaction below 50, the p98 approximation above', () => {
  const st = perfState();
  assert.equal(T.inpValue(st), null, 'no interaction: no INP');
  T.inpAdd(st, 1, 80);
  T.inpAdd(st, 1, 120); // the same interaction: its longest event counts
  T.inpAdd(st, 2, 60);
  assert.equal(T.inpValue(st), 120);
  assert.equal(st.inpCount, 2);
  for (let i = 3; i < 103; i++) T.inpAdd(st, i, 10);
  // 102 interactions: the 3rd longest (floor(102/50) = 2).
  assert.equal(st.inpCount, 102);
  assert.equal(T.inpValue(st), 10);
  assert.ok(st.inpTop.length <= 10);
});

test('CLS keeps the worst session window and ignores shifts after input', () => {
  const st = perfState();
  T.clsAdd(st, 0.05, 100, false);
  T.clsAdd(st, 0.05, 600, false); // same window
  assert.ok(Math.abs(st.cls - 0.1) < 1e-9);
  T.clsAdd(st, 0.5, 700, true); // right after input: excluded
  assert.ok(Math.abs(st.cls - 0.1) < 1e-9);
  T.clsAdd(st, 0.02, 3000, false); // a new window, smaller
  assert.ok(Math.abs(st.cls - 0.1) < 1e-9);
  for (let t = 4000; t < 10000; t += 500) T.clsAdd(st, 0.01, t, false); // a window capped at 5 s
  assert.ok(st.cls < 0.13, String(st.cls));
});

test('a snapshot without observers says what is unsupported instead of 0', () => {
  const s = T.perfSnapshot();
  assert.equal(s.cls, null, 'no layout-shift support here: null, not 0');
  assert.equal(s.longTasks, null);
  assert.equal(s.mem, null);
  assert.equal(s.inp, null);
  assert.ok(Array.isArray(s.types));
  assert.equal(typeof s.doc, 'string');
});

// submitCheck: would an action submit a form? Fake elements, no DOM.
function fakeForm(extra = {}) {
  return { method: 'post', action: 'https://shop.example/pay?x=1', getAttribute: (k) => (k === 'name' ? 'checkout' : null), id: '', ...extra };
}
// `closest` understands the plain selectors submitCheck uses: tag, [role=button], input[type=x], and lists of them.
function fakeEl(localName, type, form, extra = {}) {
  const { text, ...rest } = extra;
  const el = { nodeType: 1, localName, type, form, disabled: false, value: '', name: '', title: '', getAttribute: (k) => (rest.attrs && rest.attrs[k]) || null, childNodes: text ? [{ nodeType: 3, nodeValue: text }] : [], ...rest };
  const matches = (sel) => {
    const m = /^([a-z]*)(?:\[([a-z-]+)(?:=([a-z]+))?\])?$/.exec(sel.trim());
    if (!m) return false;
    const [, tag, attr, val] = m;
    if (tag && tag !== localName) return false;
    if (!attr) return true;
    if (attr === 'type') return type === val;
    const attrs = rest.attrs || {};
    if (val === undefined) return attrs[attr] !== undefined;
    return attrs[attr] === val;
  };
  el.closest = (sel) => (rest.closestMap && rest.closestMap[sel]) || (sel.split(',').some(matches) ? el : null);
  return el;
}
function check(el, key) {
  ctx.document = { activeElement: el };
  ctx.location = { href: 'https://shop.example/cart' };
  return T.submitCheck({ key });
}

test('submitCheck: Enter in a form field and a submit button submit; type=button and no form do not', () => {
  const f = fakeForm();
  const field = fakeEl('input', 'text', f, { name: 'card' });
  const r = check(field, 'Enter');
  assert.equal(r.submits, true);
  assert.match(r.description, /Press Enter in "card" to submit the form "checkout" \(POST https:\/\/shop\.example\/pay\)/);
  assert.equal(check(fakeEl('input', 'text', null), 'Enter').submits, false, 'a field outside a form');
  assert.equal(check(fakeEl('input', 'checkbox', f), 'Enter').submits, false);
  const pay = fakeEl('button', 'submit', f, { value: 'Pay now' });
  assert.equal(check(pay, 'Enter').submits, true);
  assert.equal(check(pay, ' ').submits, true);
  assert.equal(check(field, 'Space').submits, false, 'Space in a text field types a space');
  assert.equal(check(fakeEl('button', 'button', f, { value: 'Cancel' }), 'Enter').submits, false);
  assert.equal(check(fakeEl('button', 'submit', f, { disabled: true }), 'Enter').submits, false);
});

// A click: submitCheckEl with the element a ref would have resolved to.
function click(el) {
  ctx.location = { href: 'https://shop.example/cart' };
  ctx.document = { activeElement: null };
  return T.submitCheckEl(el, {}, false);
}

test('submitCheck: a button-like control with a risky label is gated, in English and Spanish', () => {
  for (const label of ['Send', 'Pay now', 'Buy it', 'Place order', 'Delete account', 'Remove', 'Confirm', 'Transfer funds', 'Publish', 'Post', 'Sign out', 'Accept all', 'Unsubscribe', 'Cancel subscription', 'Enviar', 'Pagar ahora', 'Comprar', 'Eliminar', 'Borrar', 'Confirmar', 'Firmar', 'Aceptar']) {
    for (const [tag, type, attrs] of [['button', 'button', {}], ['div', '', { role: 'button' }], ['a', '', {}], ['input', 'button', {}]]) {
      const el = fakeEl(tag, type, null, tag === 'input' ? { value: label, attrs } : { text: label, attrs });
      const r = check(el, 'Enter');
      assert.equal(r.submits, true, `${tag}[${label}]`);
      assert.match(r.description, /^Press Enter on ".+" \(a control whose label suggests/);
      const c = click(el);
      assert.equal(c.submits, true, `click ${tag}[${label}]`);
      assert.match(c.description, /^Click ".+" \(a control whose label suggests/);
    }
  }
  // aria-label counts too, and the description never carries a field value.
  const named = fakeEl('button', 'button', null, { attrs: { 'aria-label': '  DELETE item ' }, value: '' });
  assert.equal(check(named, 'Enter').submits, true);
  const sneaky = fakeEl('input', 'text', null, { value: 'delete me' });
  assert.equal(check(sneaky, 'Enter').submits, false, 'a text field value is not a label');
});

test('submitCheck: a plain navigation link, a Next button and an unrelated control are not gated', () => {
  for (const label of ['Next', 'Next page', 'Home', 'Previous', 'Details', 'Show more', 'Search']) {
    assert.equal(check(fakeEl('a', '', null, { text: label }), 'Enter').submits, false, label);
    assert.equal(check(fakeEl('button', 'button', null, { text: label }), 'Enter').submits, false, label);
    assert.equal(click(fakeEl('a', '', null, { text: label })).submits, false, `click ${label}`);
  }
  assert.equal(check(fakeEl('button', 'button', null, { text: 'Delete', disabled: true }), 'Enter').submits, false, 'disabled');
});

test('submitCheck: Enter in a textarea or editable region outside a form is gated, with a form or Shift it is not', () => {
  const area = fakeEl('textarea', 'textarea', null);
  const r = check(area, 'Enter');
  assert.equal(r.submits, true);
  assert.match(r.description, /Press Enter in a text box \(it may send or post/);
  assert.equal(check(area, 'Shift+Enter').submits, false, 'Shift+Enter is a newline');
  assert.equal(check(fakeEl('textarea', 'textarea', fakeForm()), 'Enter').submits, true, 'inside a form too: comment boxes send on Enter');
  assert.equal(check(fakeEl('textarea', 'textarea', fakeForm()), 'Shift+Enter').submits, false);
  assert.equal(check(fakeEl('div', '', null, { isContentEditable: true }), 'Enter').submits, true);
  assert.equal(check(fakeEl('div', '', null, { isContentEditable: true, closestMap: { form: fakeForm() } }), 'Enter').submits, true);
  assert.equal(check(fakeEl('div', '', null, { isContentEditable: false }), 'Enter').submits, false);
  assert.equal(check(area, 'a').submits, false, 'only Enter');
});

test('submitCheck: Ctrl/Meta+Enter in a textarea is gated; Enter in an input outside a form is not', () => {
  for (const k of ['Control+Enter', 'Meta+Enter', 'Cmd+Enter']) {
    assert.equal(check(fakeEl('textarea', 'textarea', null), k).submits, true, k);
    assert.equal(check(fakeEl('textarea', 'textarea', fakeForm()), k).submits, true, `${k} in a form`);
    assert.equal(check(fakeEl('div', '', null, { isContentEditable: true }), k).submits, true, `${k} contenteditable`);
  }
  assert.equal(check(fakeEl('input', 'text', null), 'Enter').submits, false, 'a search box outside a form is left alone');
  assert.equal(check(fakeEl('input', 'search', null), 'Enter').submits, false);
});

test('submitCheck: disguised or unusual risky labels and controls are gated', () => {
  const cases = [
    ['zero-width space first', 'button', 'button', { text: '\u200bDelete account' }],
    ['zero-width joiner inside the lead', 'button', 'button', { text: '\u2060\u200dPay now' }],
    ['emoji first', 'button', 'button', { text: '\u{1F6D2} Checkout' }],
    ['full-width letters (NFKC)', 'button', 'button', { text: '\uFF24\uFF45\uFF4C\uFF45\uFF54\uFF45' }],
    ['risky word later in the label', 'button', 'button', { text: 'Yes, delete it' }],
    ['proceed to checkout', 'a', '', { text: 'Proceed to checkout' }],
    ['place your order', 'button', 'button', { text: 'Place your order' }],
    ['menuitem', 'div', '', { text: 'Delete', attrs: { role: 'menuitem' } }],
    ['menuitemradio', 'div', '', { text: 'Delete', attrs: { role: 'menuitemradio' } }],
    ['menuitemcheckbox', 'div', '', { text: 'Delete', attrs: { role: 'menuitemcheckbox' } }],
    ['div with onclick', 'div', '', { text: 'Pay now', attrs: { onclick: 'go()' } }],
    ['div with tabindex', 'div', '', { text: 'Pay now', attrs: { tabindex: '0' } }],
    ['bare span, own text', 'span', '', { text: 'Pay now' }],
  ];
  for (const [name, tag, type, extra] of cases) {
    const el = fakeEl(tag, type, null, extra);
    const c = click(el);
    assert.equal(c.submits, true, `click: ${name}`);
    assert.equal(check(el, 'Enter').submits, true, `Enter: ${name}`);
  }
});

test('submitCheck: Next, Home and a plain link stay ungated with the wider match', () => {
  for (const label of ['Next', 'Home', 'About us', '\u{1F3E0} Home', 'Read the docs', 'Show more results']) {
    assert.equal(click(fakeEl('a', '', null, { text: label })).submits, false, label);
    assert.equal(click(fakeEl('div', '', null, { text: label, attrs: { role: 'menuitem' } })).submits, false, `menuitem ${label}`);
    assert.equal(click(fakeEl('span', '', null, { text: label })).submits, false, `span ${label}`);
  }
  // A text field's own value is never a label, even with no pressable around it.
  assert.equal(click(fakeEl('input', 'text', null, { value: 'delete me' })).submits, false);
  // Prompting on these is acceptable.
  for (const label of ['Sign in', 'Posts', 'Accept cookies', 'Order history']) assert.equal(click(fakeEl('a', '', null, { text: label })).submits, true, label);
});

test('submitCheck: a label that wraps or points at a submit control resolves to it', () => {
  const f = fakeForm();
  const submit = fakeEl('button', 'submit', f, { value: 'Pay now' });
  const label = fakeEl('label', '', null, { control: submit });
  const el = fakeEl('span', '', null, { closestMap: { label } });
  const out = click(el);
  assert.equal(out.submits, true);
  assert.match(out.description, /^Click "Pay now" to submit the form "checkout" \(POST /);
  // A label of an ordinary field is not a submit.
  const field = fakeEl('input', 'text', f, { name: 'q' });
  const l2 = fakeEl('label', '', null, { control: field });
  assert.equal(click(fakeEl('span', '', null, { closestMap: { label: l2 } })).submits, false);
});

// Action cues (#112): the op exists, never throws without a target and draws
// nothing; cueHide with nothing shown is a no-op. The DOM behaviour (nothing
// in snapshots, no hit-testing, no layout shift) is checked by engine_e2e.
test('the cue ops draw nothing without a target and hide nothing when idle', async () => {
  const call = async (op, args) => JSON.parse(await ctx.__astralDev.call(op, JSON.stringify(args)));
  assert.deepEqual(await call('cue', { kind: 'click', moveMs: 180 }), { ok: true, value: { drawn: false } });
  assert.deepEqual(await call('cueHide', {}), { ok: true, value: { hidden: false } });
});
