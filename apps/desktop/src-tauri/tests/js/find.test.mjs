// Find in page (#156): src/commands/js/find.js against jsdom.
//   node --test apps/desktop/src-tauri/tests/js/find.test.mjs
// jsdom has no layout and no Custom Highlight API, so layout queries and the
// highlight registry are stubbed; matching, options, snippets, the cap and
// wrap-around are what is under test. Every call re-evaluates the script, as
// the engines do (no state survives between calls).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(import.meta.url));
let JSDOM;
try {
  ({ JSDOM } = require('jsdom'));
} catch {
  try {
    ({ JSDOM } = require(fileURLToPath(new URL('../../../../../node_modules/jsdom', import.meta.url))));
  } catch {
    // no jsdom: skipped below
  }
}
const src = readFileSync(fileURLToPath(new URL('../../src/commands/js/find.js', import.meta.url)), 'utf8');

function page(html, { highlights = true } = {}) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getClientRects = function () { return [{}]; };
  w.Element.prototype.scrollIntoView = function () { this.__scrolled = (this.__scrolled || 0) + 1; };
  w.Range.prototype.getBoundingClientRect = function () { return { top: 100, height: 10, left: 0, width: 10 }; };
  Object.defineProperty(w.document.documentElement, 'scrollHeight', { value: 1000 });
  if (highlights) {
    const reg = new Map();
    w.CSS = { highlights: reg };
    w.Highlight = class { constructor(...r) { this.ranges = r; } };
    w.CSSStyleSheet = class { replaceSync(c) { this.css = c; this.cssRules = [{ selectorText: '::highlight(astral-find)' }]; } };
    w.document.adoptedStyleSheets = [];
  }
  // The engines run every call in a fresh scope: nothing the script set on its
  // globals is there next time, so each call starts from the bare script.
  const run = (op, arg) => {
    delete w.__astralFind;
    w.eval(src);
    return JSON.parse(w.__astralFind.run(op, arg === undefined ? '' : JSON.stringify(arg)));
  };
  return { w, run, reg: w.CSS && w.CSS.highlights };
}

const skip = JSDOM ? false : 'jsdom is not installed (pnpm install)';

test('finds all matches, case-insensitive by default, with context snippets', { skip }, () => {
  const { run } = page('<p>Alpha beta. The BETA release, then beta again.</p>');
  const r = run('find', { query: 'beta' });
  assert.equal(r.count, 3);
  assert.equal(r.current, 0);
  assert.equal(r.highlight, true);
  assert.equal(r.truncated, false);
  assert.deepEqual(r.matches.map((m) => m.index), [0, 1, 2]);
  assert.equal(r.matches[0].snippet.before, 'Alpha ');
  assert.equal(r.matches[0].snippet.match, 'beta');
  assert.equal(r.matches[1].snippet.match, 'BETA');
  assert.ok(r.matches[2].snippet.after.trim().startsWith('again'));
  assert.ok(r.matches[0].y >= 0 && r.matches[0].y <= 1);
});

test('matchCase and wholeWord narrow the matches', { skip }, () => {
  const { run } = page('<p>cat Cat concat cats</p>');
  assert.equal(run('find', { query: 'cat' }).count, 4);
  assert.equal(run('find', { query: 'cat', matchCase: true }).count, 3);
  assert.equal(run('find', { query: 'cat', wholeWord: true }).count, 2);
  assert.equal(run('find', { query: 'cat', wholeWord: true, matchCase: true }).count, 1);
});

test('matches across inline elements but not across blocks', { skip }, () => {
  const { run } = page('<p>he<b>llo</b> there</p><p>hel</p><p>lo</p>');
  assert.equal(run('find', { query: 'hello' }).count, 1);
});

test('skips script, style, textarea and hidden text, and leaves the DOM alone', { skip }, () => {
  const html = '<p>word</p><script>var word=1</script><style>.word{}</style><textarea>word</textarea><div style="display:none">word</div><input value="word">';
  const { w, run } = page(html);
  const before = w.document.body.innerHTML;
  assert.equal(run('find', { query: 'word' }).count, 1);
  assert.equal(w.document.body.innerHTML, before);
  assert.equal(w.document.querySelector('input').value, 'word');
});

test('snippets collapse whitespace and are about 40 characters of context', { skip }, () => {
  const long = 'x'.repeat(100);
  const { run } = page(`<p>${long}   \n\n  needle   \n  ${long}</p>`);
  const m = run('find', { query: 'needle' }).matches[0].snippet;
  assert.ok(m.before.length <= 40 && m.after.length <= 40);
  assert.ok(!/\s{2}/.test(m.before) && !/\s{2}/.test(m.after));
});

const go = (run, query, from, to, extra = {}) => run('go', { query, from, to, ...extra });

test('next and prev wrap around; go jumps; the current match is highlighted apart', { skip }, () => {
  const { run, reg } = page('<p>a b a b a</p>');
  assert.equal(run('find', { query: 'a' }).count, 3);
  assert.equal(go(run, 'a', 0, 'next').current, 1);
  assert.equal(go(run, 'a', 1, 'next').current, 2);
  assert.equal(go(run, 'a', 2, 'next').current, 0);
  assert.equal(go(run, 'a', 0, 'prev').current, 2);
  const j = go(run, 'a', 2, 1);
  assert.equal(j.current, 1);
  assert.equal(j.count, 3);
  assert.ok(j.y >= 0 && j.y <= 1);
  assert.equal(go(run, 'a', 1, 99).current, 1, 'an out-of-range index keeps the current match');
  assert.equal(reg.get('astral-find-current').ranges.length, 1);
  assert.equal(reg.get('astral-find').ranges.length, 2);
});

test('go follows a page that changed', { skip }, () => {
  const { w, run } = page('<p id="p">hit</p><p>hit</p><p>hit</p>');
  run('find', { query: 'hit' });
  w.document.getElementById('p').remove();
  const m = go(run, 'hit', 1, 'next');
  assert.equal(m.count, 2);
  assert.equal(m.current, 0);
  assert.equal(go(run, 'gone', 0, 'next').current, -1);
});

test('caps the returned matches and flags it', { skip }, () => {
  const { run } = page(`<p>${'ab '.repeat(800)}</p>`);
  const r = run('find', { query: 'ab' });
  assert.equal(r.count, 800);
  assert.equal(r.matches.length, 500);
  assert.equal(r.truncated, true);
  assert.equal(go(run, 'ab', 0, 700).current, 700);
});

test('clear removes the highlights even from a later call; an empty query clears too', { skip }, () => {
  const { run, reg } = page('<p>a a</p>');
  run('find', { query: 'a' });
  assert.ok(reg.has('astral-find'));
  run('clear');
  assert.equal(reg.has('astral-find'), false);
  assert.equal(reg.has('astral-find-current'), false);
  run('find', { query: 'a' });
  assert.equal(run('find', { query: '' }).count, 0);
  assert.equal(reg.has('astral-find'), false);
});

test('the highlight stylesheet is adopted once, however many calls', { skip }, () => {
  const { w, run } = page('<p>a a</p>');
  run('find', { query: 'a' });
  go(run, 'a', 0, 'next');
  go(run, 'a', 1, 'next');
  const ours = w.document.adoptedStyleSheets.filter((x) => x.css && x.css.includes('::highlight(astral-find)'));
  assert.equal(ours.length, 1);
});

test('without the highlight API the current match is selected and highlight is false', { skip }, () => {
  const { w, run } = page('<p>one two one</p>', { highlights: false });
  const r = run('find', { query: 'one' });
  assert.equal(r.highlight, false);
  assert.equal(w.getSelection().toString(), 'one');
  assert.equal(go(run, 'one', 0, 'next').current, 1);
  assert.equal(w.getSelection().rangeCount, 1);
  run('clear');
  assert.equal(w.getSelection().rangeCount, 0);
});

test('same-origin iframes and open shadow roots are searched', { skip }, () => {
  const { w, run } = page('<p>zed</p><div id="h"></div><iframe></iframe>');
  const root = w.document.getElementById('h').attachShadow({ mode: 'open' });
  root.innerHTML = '<span>zed in shadow</span>';
  const fd = w.document.querySelector('iframe').contentDocument;
  fd.defaultView.Element.prototype.getClientRects = () => [{}];
  fd.defaultView.Range.prototype.getBoundingClientRect = () => ({ top: 5, height: 5 });
  fd.body.innerHTML = '<p>zed in frame</p>';
  assert.equal(run('find', { query: 'zed' }).count, 3);
});
