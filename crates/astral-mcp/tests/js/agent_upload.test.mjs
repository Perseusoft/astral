// `upload` (#151) in js/agent.js against a real DOM (jsdom): finding the file
// input, and building the FileList from bytes handed in (there is no native
// setInputFiles in a page). jsdom is a root devDependency; without it these
// tests are skipped, loudly.
//   node --test crates/astral-mcp/tests/js/agent_upload.test.mjs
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

/**
 * A page. jsdom has no DataTransfer and its `files` setter only takes a real
 * FileList, so both are stood in for: the DataTransfer keeps the Files it is
 * given, and assigning `input.files` stores them where `files` reads them.
 * What is being tested is what the library puts in them.
 */
function page(html, { dataTransfer = true } = {}) {
  const dom = new JSDOM('<!doctype html><body>' + html + '</body>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://app.test/' });
  const w = dom.window;
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return false; } });
  if (dataTransfer) {
    w.DataTransfer = class {
      constructor() { this.list = []; this.items = { add: (f) => { this.list.push(f); } }; }
      get files() { return this.list; }
    };
  }
  Object.defineProperty(w.HTMLInputElement.prototype, 'files', {
    get() { return this.__files || []; },
    set(v) { this.__files = v; },
    configurable: true,
  });
  w.eval(src);
  const call = async (op, args) => JSON.parse(await w.__astralDev.call(op, JSON.stringify(args || {})));
  return { w, d: w.document, call };
}

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const TOKEN = 'abcdef0123456789abcdef01';

/** Stage and apply `files` ([{name, type, bytes}]) on `ref`. */
async function send(call, ref, files, chunk = 1 << 20) {
  const b = await call('uploadBegin', { token: TOKEN, ref, files: files.map((f) => ({ name: f.name, type: f.type, size: f.bytes.length })) });
  if (!b.ok) return b;
  for (let i = 0; i < files.length; i++) {
    for (let o = 0; o < files[i].bytes.length; o += chunk) {
      const c = await call('uploadChunk', { token: TOKEN, i, data: b64(files[i].bytes.subarray(o, o + chunk)) });
      if (!c.ok) return c;
    }
  }
  return call('uploadApply', { token: TOKEN });
}

async function readBytes(w, file) {
  return new Promise((res, rej) => {
    const r = new w.FileReader();
    r.onload = () => res(Buffer.from(r.result));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}

// ── Finding the input ────────────────────────────────────────────────────────

test('a hidden file input is found by a css-only locator, and its type is reported', opts, async () => {
  const { call } = page('<input id="f" type="file" style="display:none" multiple accept="image/*,.pdf"><button>Attach</button>');
  const t = await call('uploadTarget', { locator: { css: 'input[type=file]' } });
  assert.equal(t.ok, true, JSON.stringify(t));
  assert.equal(t.value.multiple, true);
  assert.equal(t.value.accept, 'image/*,.pdf');
  assert.match(t.value.ref, /^e\d+$/);
  assert.equal(t.value.via, null);
  // The ref it issues works for the next call, hidden or not.
  assert.equal((await call('uploadTarget', { ref: t.value.ref })).ok, true);
});

test('a css locator that matches several inputs asks for nth, and nth picks one', opts, async () => {
  const { call } = page('<input type="file" id="a"><input type="file" id="b" style="display:none">');
  const many = await call('uploadTarget', { locator: { css: 'input[type=file]' } });
  assert.equal(many.ok, false);
  assert.match(many.error, /2 elements match/);
  const second = await call('uploadTarget', { locator: { css: 'input[type=file]', nth: 1 } });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal((await call('uploadTarget', { locator: { css: 'input[type=file]', nth: 5 } })).ok, false);
});

test('a label bound to a file input, and a wrapper holding exactly one, lead to it', opts, async () => {
  const { call, d } = page('<label for="f" id="lab">Choose</label><input id="f" type="file" hidden>' +
    '<div id="zone"><span>Drop here</span><input id="g" type="file" hidden></div>');
  const viaLabel = await call('uploadTarget', { locator: { css: '#lab' } });
  assert.equal(viaLabel.ok, true, JSON.stringify(viaLabel));
  assert.equal(viaLabel.value.via, 'label');
  const viaZone = await call('uploadTarget', { locator: { css: '#zone' } });
  assert.equal(viaZone.ok, true, JSON.stringify(viaZone));
  assert.equal(viaZone.value.via, 'descendant');
  // The two answers are two different inputs.
  assert.notEqual(viaLabel.value.ref, viaZone.value.ref);
  assert.ok(d.getElementById('g'));
});

test('a button is not guessed into an input: the error says to target the input and lists them', opts, async () => {
  const { call } = page('<button id="b">Attach</button><div id="two"><input type="file" id="x" hidden><input type="file" id="y" hidden></div>');
  const r = await call('uploadTarget', { locator: { css: '#b' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /not a file input/);
  assert.match(r.error, /target the <input type=file> itself/);
  assert.match(r.error, /File inputs on this page: .*\[ref=e\d+\]/);
  // A wrapper that holds two is not guessed either.
  const two = await call('uploadTarget', { locator: { css: '#two' } });
  assert.equal(two.ok, false);
  assert.match(two.error, /does not wrap exactly one/);
});

test('a disabled input and a folder input are refused', opts, async () => {
  const { call } = page('<input id="d" type="file" disabled><input id="w" type="file">');
  assert.match((await call('uploadTarget', { locator: { css: '#d' } })).error, /disabled/);
  const { call: call2, w } = page('<input id="w" type="file">');
  Object.defineProperty(w.HTMLInputElement.prototype, 'webkitdirectory', { get() { return true; }, configurable: true });
  assert.match((await call2('uploadTarget', { locator: { css: '#w' } })).error, /folder/);
});

// ── Building the FileList ────────────────────────────────────────────────────

test('the files are built from the bytes, with their names and types, and input then change fire', opts, async () => {
  const { w, d, call } = page('<input id="f" type="file" multiple>');
  const el = d.getElementById('f');
  const seen = [];
  d.addEventListener('input', (e) => seen.push('input:' + e.bubbles + ':' + e.target.id));
  d.addEventListener('change', (e) => seen.push('change:' + e.bubbles + ':' + e.target.id));
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 1]);
  const txt = new TextEncoder().encode('héllo');
  const r = await send(call, t.value.ref, [{ name: 'shot.png', type: 'image/png', bytes: png }, { name: 'notes.txt', type: 'text/plain', bytes: txt }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.attached, [{ name: 'shot.png', size: 7, type: 'image/png' }, { name: 'notes.txt', size: 6, type: 'text/plain' }]);
  assert.deepEqual(seen, ['input:true:f', 'change:true:f'], 'input first, then change, both bubbling like a person picking files');
  assert.equal(el.files.length, 2);
  assert.ok(el.files[0] instanceof w.File);
  assert.deepEqual([...await readBytes(w, el.files[0])], [...png]);
  assert.equal((await readBytes(w, el.files[1])).toString('utf8'), 'héllo');
  // A path is nowhere in what the page can see.
  assert.ok(r.value.attached.every((f) => !f.name.includes('/') && !f.name.includes('\\')), JSON.stringify(r));
  assert.ok(el.files.every((f) => f.name === f.name.split('/').pop() && !f.webkitRelativePath));
});

test('a file sent in several chunks arrives whole, in order', opts, async () => {
  const { w, d, call } = page('<input id="f" type="file">');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const big = Uint8Array.from({ length: 10_000 }, (_, i) => i % 251);
  const r = await send(call, t.value.ref, [{ name: 'big.bin', type: 'application/octet-stream', bytes: big }], 3000);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([...await readBytes(w, d.getElementById('f').files[0])], [...big]);
});

test('uploading again replaces what the input held', opts, async () => {
  const { d, call } = page('<input id="f" type="file">');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  await send(call, t.value.ref, [{ name: 'a.txt', type: 'text/plain', bytes: Uint8Array.from([1]) }]);
  await send(call, t.value.ref, [{ name: 'b.txt', type: 'text/plain', bytes: Uint8Array.from([2, 3]) }]);
  const files = d.getElementById('f').files;
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'b.txt');
});

test('several files into an input without multiple are refused, and nothing is attached', opts, async () => {
  const { d, call } = page('<input id="f" type="file">');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const one = { name: 'a.txt', type: 'text/plain', bytes: Uint8Array.from([1]) };
  const r = await send(call, t.value.ref, [one, { ...one, name: 'b.txt' }]);
  assert.equal(r.ok, false);
  assert.match(r.error, /no multiple attribute/);
  assert.equal(d.getElementById('f').files.length, 0);
});

test('a staging that is wrong is refused: bad token, too many bytes, incomplete, unknown token, limits', opts, async () => {
  const { d, call } = page('<input id="f" type="file" multiple>');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const ref = t.value.ref;
  assert.match((await call('uploadBegin', { token: 'x', ref, files: [{ name: 'a', type: '', size: 1 }] })).error, /bad upload token/);
  assert.equal((await call('uploadBegin', { token: TOKEN, ref, files: [{ name: 'a', type: '', size: 1 }] })).ok, true);
  // More bytes than declared.
  assert.match((await call('uploadChunk', { token: TOKEN, i: 0, data: b64([1, 2]) })).error, /more bytes than the file declared/);
  // Incomplete: nothing attached, and the staging is gone afterwards.
  assert.match((await call('uploadApply', { token: TOKEN })).error, /incomplete/);
  assert.equal(d.getElementById('f').files.length, 0);
  assert.match((await call('uploadChunk', { token: TOKEN, i: 0, data: b64([1]) })).error, /upload was lost/);
  assert.match((await call('uploadApply', { token: 'ffffffffffffffffffff' })).error, /upload was lost/);
  // The library's own limits, a second wall behind Rust's.
  const many = Array.from({ length: 11 }, (_, i) => ({ name: 'f' + i, type: '', size: 1 }));
  assert.match((await call('uploadBegin', { token: TOKEN, ref, files: many })).error, /1 to 10 files/);
  assert.match((await call('uploadBegin', { token: TOKEN, ref, files: [{ name: 'huge', type: '', size: 26 * 1024 * 1024 }] })).error, /not valid/);
  const total = [0, 1, 2].map((i) => ({ name: 'f' + i, type: '', size: 20 * 1024 * 1024 }));
  assert.match((await call('uploadBegin', { token: TOKEN, ref, files: total })).error, /larger than 50 MB/);
  // An abort drops a staging.
  await call('uploadBegin', { token: TOKEN, ref, files: [{ name: 'a', type: '', size: 1 }] });
  assert.equal((await call('uploadAbort', { token: TOKEN })).value.aborted, true);
  assert.match((await call('uploadChunk', { token: TOKEN, i: 0, data: b64([1]) })).error, /upload was lost/);
});

test('an input that left the page, or a page without DataTransfer, attaches nothing and says so', opts, async () => {
  const { d, call } = page('<input id="f" type="file">');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const f = { name: 'a.txt', type: 'text/plain', bytes: Uint8Array.from([1]) };
  await call('uploadBegin', { token: TOKEN, ref: t.value.ref, files: [{ name: f.name, type: f.type, size: 1 }] });
  await call('uploadChunk', { token: TOKEN, i: 0, data: b64(f.bytes) });
  d.getElementById('f').remove();
  assert.match((await call('uploadApply', { token: TOKEN })).error, /left the page/);

  const bare = page('<input id="f" type="file">', { dataTransfer: false });
  const t2 = await bare.call('uploadTarget', { locator: { css: '#f' } });
  const r = await send(bare.call, t2.value.ref, [f]);
  assert.equal(r.ok, false);
  assert.match(r.error, /no DataTransfer/);
  assert.equal(bare.d.getElementById('f').files.length, 0);
});

test('expectDoc stops an upload meant for another document', opts, async () => {
  const { call } = page('<input id="f" type="file">');
  const t = await call('uploadTarget', { locator: { css: '#f' } });
  const r = await call('uploadBegin', { token: TOKEN, ref: t.value.ref, expectDoc: 'not-this-document', files: [{ name: 'a', type: '', size: 1 }] });
  assert.equal(r.ok, false);
  assert.match(r.error, /new document loaded/);
});

test('the upload cue is a label with the file names, drawn in the library\'s own shadow root', opts, async () => {
  const { d, call } = page('<input id="f" type="file">');
  const r = await call('cue', { kind: 'upload', label: 'shot.png (7 B)', moveMs: 0 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.drawn, true);
  assert.ok(r.value.doc);
  // Closed shadow root: nothing of it is reachable from the page's DOM.
  assert.ok(!d.body.innerHTML.includes('shot.png'));
});
