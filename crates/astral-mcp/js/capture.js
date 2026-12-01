/*astral-devmcp:capture*/
// Astral Developer mode — network and console capture.
//
// Runs in the PAGE's world, because that is the only place the page's own
// `fetch`, `XMLHttpRequest` and `console` can be wrapped. That has two
// consequences the Rust side is built around:
//
//   * The page can see this code, call its drain, feed it fake entries or
//     undo the wrapping. Nothing it does here can reach anything but its own
//     capture: Rust pulls from it (callAsyncJavaScript), never the other way,
//     and treats every drained field as untrusted — validated, clamped and
//     re-redacted in `crates/astral-mcp/src/capture.rs`.
//   * Redaction happens here AND in Rust. Here so a credential header is
//     never even copied into the buffer; in Rust because "here" is page-owned.
//
// The two placeholders on the `KEY` and `CFG` lines below are replaced by
// Rust with JSON literals (`serde_json::to_string`) before injection: a random
// per-launch property name and `{"bodies": bool, "full": bool, "slowApiMs": n}`.
//
// Error Inbox: besides the network/console log (kept only when `full`, i.e. on
// a tab an agent can reach), the script reports *error events* (`errs`) on
// every browser panel while Developer mode is on: console.error, uncaught
// exceptions, unhandled rejections, resources that failed to load, fetch/XHR
// answered >= 400 (with a redacted 2 KB body preview), requests that got no
// answer, and API calls slower than `slowApiMs`. Each carries the last user
// action (click / submit / Enter / navigation) if it happened at most 5 s
// before the error — for a request, before the request *started*. Action
// labels are accessible names; a field's value is never read.
//
// DevTools feed (the user's drawer, #16): in `full` mode every fetch/XHR also
// carries a stable per-document id (`rid`), the action that preceded it and
// the page frame that started it (`at`); it is reported once when it starts
// (`pend`) and again when it ends (`net`). Console entries carry the frame
// they were called from (`at`). Navigation marks (`navs`: this document's
// load or reload, and SPA history changes) are kept in every mode — Rust
// numbers navigations with them so history survives reloads.
//
// Streams (#161), in `full` mode: every WebSocket and EventSource the page
// opens and every fetch whose body streams (`text/event-stream`, NDJSON, or a
// text body whose chunks arrive spread out) gets a record with a per-stream
// ring of the last 500 messages (64 KB preview each, binary as its size plus
// the first 64 bytes in hex; text only while `bodies` is on). Unlike the
// network log it is NOT drained: Rust reads it on demand through
// `api.streams(req)` (list, messages, send), so a page nobody asks about pays
// for the ring buffer and nothing else. The wrapping keeps the page's
// semantics: `WebSocket` and `EventSource` are Proxies of the native
// constructors (prototype, instanceof, readyState, binaryType, handlers and
// addEventListener are the native ones), `send` and `close` are Proxies of the
// native methods. Sockets opened in a Worker, in an iframe, or before this
// script ran are not seen here.
(function () {
  'use strict';
  const KEY = __ASTRAL_DEVMCP_KEY__;
  const CFG = __ASTRAL_DEVMCP_CFG__;
  try {
    const existing = Object.getOwnPropertyDescriptor(window, KEY);
    if (existing && existing.value && typeof existing.value.configure === 'function') {
      existing.value.configure(CFG);
      return;
    }
  } catch (_) { return; }

  const MAX_ENTRIES = 1000;
  const MAX_BODY = 64 * 1024;
  const MAX_ARG = 4096;
  const MAX_HEADERS = 64;
  // Bodies held between two drains, all entries together. Rust drains every
  // couple of seconds, so this only bites on a page that floods; past it,
  // entries keep their metadata and lose their bodies.
  const BODY_BUDGET = 4 * 1024 * 1024;
  let bodyBytes = 0;

  const MAX_ERRS = 200;
  const MAX_NAVS = 50;
  const PREVIEW = 2048;
  const ACTION_WINDOW = 5000;

  let enabled = true;
  let bodies = !!(CFG && CFG.bodies);
  let full = !(CFG && CFG.full === false);
  let slowMs = slowOf(CFG);
  let errs = [];
  let droppedErr = 0;
  let net = [];
  let con = [];
  let droppedNet = 0;
  let droppedCon = 0;
  let inflight = 0;
  let lastActivity = Date.now();
  let seq = 0;
  let pend = [];
  let navs = [];

  // ── Carry-over across a navigation ─────────────────────────────────────────
  // A page that fetches and then navigates at once (`await fetch(...);
  // location.assign('/next')`) unloads its document before Rust's next
  // drain, and whatever it captured since the last drain would be lost —
  // `expect.request` would never see that POST. So on `pagehide` the
  // undrained buffers are handed to the next same-origin document of this
  // tab through sessionStorage (per tab, per origin), and taken back — once —
  // when the capture starts there. Entries are already redacted here; bodies
  // are dropped when the hand-off would be large. Pending requests are not
  // carried (the navigation ended them). A cross-origin navigation cannot
  // read the hand-off and loses it, as before.
  const CARRY = KEY + ':carry';
  const CARRY_MAX_AGE = 30000;
  const CARRY_MAX_CHARS = 1024 * 1024;
  (function takeCarry() {
    let raw = null;
    try { raw = window.sessionStorage.getItem(CARRY); if (raw != null) window.sessionStorage.removeItem(CARRY); } catch (_) { return; }
    if (!raw) return;
    try {
      const c = JSON.parse(raw);
      if (!c || typeof c !== 'object' || !(Date.now() - Number(c.ts) < CARRY_MAX_AGE)) return;
      const arr = (x, max) => (Array.isArray(x) ? x.slice(-max) : []);
      net = arr(c.net, MAX_ENTRIES);
      con = arr(c.con, MAX_ENTRIES);
      errs = arr(c.errs, MAX_ERRS);
      navs = arr(c.navs, MAX_NAVS);
      droppedNet = Number(c.droppedNet) || 0;
      droppedCon = Number(c.droppedCon) || 0;
      droppedErr = Number(c.droppedErr) || 0;
    } catch (_) {}
  })();
  function stashCarry() {
    if (!enabled || (!net.length && !con.length && !errs.length && !navs.length)) return;
    try {
      const c = { ts: Date.now(), net, con, errs, navs, droppedNet, droppedCon, droppedErr };
      let json = JSON.stringify(c);
      if (json.length > CARRY_MAX_CHARS) {
        c.net = net.map((e) => Object.assign({}, e, { requestBody: null, responseBody: null, responseBodyNote: 'body not kept across the navigation' }));
        json = JSON.stringify(c);
      }
      if (json.length > CARRY_MAX_CHARS) return;
      window.sessionStorage.setItem(CARRY, json);
      // Handed off: a document restored from the back/forward cache must
      // not report them a second time.
      net = []; con = []; errs = []; navs = []; droppedNet = 0; droppedCon = 0; droppedErr = 0; bodyBytes = 0;
    } catch (_) {}
  }
  // Request ids are unique across documents: a random per-document prefix.
  const DOC = (function () {
    try {
      const a = new Uint32Array(2);
      crypto.getRandomValues(a);
      return a[0].toString(36) + a[1].toString(36);
    } catch (_) {
      return Math.random().toString(36).slice(2, 12);
    }
  })();
  function rid(n) { return DOC + '-' + n; }

  const SENSITIVE = /^(authorization|proxy-authorization|cookie|set-cookie|set-cookie2|x-csrf-token|x-xsrf-token)$|token|key|secret|session|password|signature/i;
  function redactHeaders(pairs) {
    const out = [];
    for (const [k, v] of pairs) {
      if (out.length >= MAX_HEADERS) break;
      const name = String(k).toLowerCase();
      out.push([name, SENSITIVE.test(name) ? '[redacted]' : String(v).slice(0, 1024)]);
    }
    return out;
  }
  function headerPairs(h) {
    try {
      if (!h) return [];
      if (h instanceof Headers) return Array.from(h.entries());
      if (Array.isArray(h)) return h.map((p) => [p[0], p[1]]);
      if (typeof h === 'object') return Object.keys(h).map((k) => [k, h[k]]);
    } catch (_) {}
    return [];
  }
  const TEXTY = /^(text\/|application\/(json|[\w.+-]*\+json|xml|[\w.+-]*\+xml|javascript|x-www-form-urlencoded|graphql))/i;
  function absolute(u) { try { return new URL(String(u), location.href).href; } catch (_) { return String(u); } }

  function budget(entry) {
    for (const f of ['requestBody', 'responseBody']) {
      const b = entry[f];
      if (typeof b !== 'string') continue;
      if (bodyBytes + b.length > BODY_BUDGET) { entry[f] = null; entry.responseBodyNote = 'body budget exhausted until the next drain'; }
      else bodyBytes += b.length;
    }
  }
  function slowOf(c) {
    const n = Number(c && c.slowApiMs);
    return Number.isFinite(n) && n >= 100 ? n : 1500;
  }
  function push(buf, entry, which) {
    if (!enabled || !full) return;
    if (which === 'pend') {
      if (buf.length >= MAX_ENTRIES) buf.shift();
      buf.push(entry);
      return;
    }
    if (which === 'net') budget(entry);
    if (buf.length >= MAX_ENTRIES) { buf.shift(); if (which === 'net') droppedNet++; else droppedCon++; }
    buf.push(entry);
  }

  function bodyOfRequest(b) {
    if (!bodies || b == null) return null;
    if (typeof b === 'string') return b.slice(0, MAX_BODY);
    if (b instanceof URLSearchParams) return b.toString().slice(0, MAX_BODY);
    return '[non-text body]';
  }
  // `tap` (optional): the body is an open-ended one the page may cancel; the
  // read then stops when the page cancels (see stopTap) and after PROBE_MS.
  async function readCapped(res, tap) {
    const type = res.headers.get('content-type') || '';
    if (!TEXTY.test(type)) return { body: null, note: type ? 'non-text (' + type.slice(0, 60) + ')' : 'no content-type' };
    if (!res.body || !res.body.getReader) return { body: null, note: 'unreadable' };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let out = '';
    let truncated = false;
    let timer = null;
    if (tap) {
      tap.others.push(reader);
      if (typeof setTimeout === 'function') { try { timer = setTimeout(() => { truncated = true; try { reader.cancel().catch(() => {}); } catch (_) {} }, PROBE_MS); } catch (_) {} }
    }
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += dec.decode(value, { stream: true });
        if (out.length >= MAX_BODY) { out = out.slice(0, MAX_BODY); truncated = true; break; }
      }
    } finally {
      try { if (timer && typeof clearTimeout === 'function') clearTimeout(timer); } catch (_) {}
      try { reader.cancel().catch(() => {}); } catch (_) {}
    }
    return { body: out, truncated };
  }

  // ── Navigation marks and caller frames (DevTools feed) ────────────────────
  function here() { try { return String(location.href).slice(0, 2048); } catch (_) { return ''; } }
  let lastNavUrl = null;
  function pushNav(kind, ts) {
    if (!enabled) return;
    const url = here();
    if (kind === 'spa' && url === lastNavUrl) return;
    lastNavUrl = url;
    if (navs.length >= MAX_NAVS) navs.shift();
    navs.push({ kind, url, ts });
  }
  // This document's own navigation: a reload, or anything else (a load).
  // Stamped at the navigation's start (timeOrigin), so the document request
  // and every sub-resource of this page sort after it.
  (function () {
    let kind = 'load';
    let ts = Date.now();
    try {
      const n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (n && n.type === 'reload') kind = 'reload';
    } catch (_) {}
    try {
      const o = Number(performance.timeOrigin);
      if (Number.isFinite(o) && o > 0 && o <= ts) ts = Math.round(o);
    } catch (_) {}
    pushNav(kind, ts);
  })();
  // The first page frame (http/https/file URL) of the current stack: where a
  // request was started or console.* was called from. Injected scripts carry
  // no such URL, so this wrapper's own frames are skipped by construction.
  const PAGE_FRAME = /(?:https?|file):\/\/\S+:\d+:\d+/;
  function callerAt() {
    if (!full) return null;
    try {
      const lines = String(new Error().stack || '').split('\n');
      for (const l of lines) {
        if (PAGE_FRAME.test(l)) return l.trim().slice(0, 600);
      }
    } catch (_) {}
    return null;
  }

  // ── Error Inbox: actions, previews, events ───────────────────────────────
  function clip(s) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > 60 ? s.slice(0, 59) + '…' : s;
  }
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,label,[role],[onclick],[tabindex],[contenteditable]';
  function roleOf(el) {
    try {
      const r = el.getAttribute && el.getAttribute('role');
      if (r) return r.split(/\s+/)[0];
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'a') return 'link';
      if (tag === 'button' || tag === 'summary') return 'button';
      if (tag === 'input') {
        const t = String(el.type || 'text').toLowerCase();
        if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button';
        if (t === 'checkbox' || t === 'radio') return t;
        return 'textbox';
      }
      if (tag === 'select') return 'combobox';
      if (tag === 'textarea') return 'textbox';
      return tag || undefined;
    } catch (_) { return undefined; }
  }
  // The accessible name, approximately — and never what the user typed: for
  // fields it is the label, placeholder, name or id, not the value.
  function nameOf(el) {
    try {
      const aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria && aria.trim()) return clip(aria);
      const by = el.getAttribute && el.getAttribute('aria-labelledby');
      if (by) {
        const t = by.split(/\s+/).map((id) => { const n = document.getElementById(id); return n ? n.textContent : ''; }).join(' ');
        if (t.trim()) return clip(t);
      }
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        const t = String(el.type || '').toLowerCase();
        // A button-like input's value is its visible label, not user input.
        if (tag === 'input' && (t === 'button' || t === 'submit' || t === 'reset')) return clip(el.value || t);
        if (tag === 'input' && t === 'image') return clip(el.alt || 'image');
        if (el.labels && el.labels[0]) return clip(el.labels[0].textContent);
        return clip(el.placeholder || el.name || el.id || tag);
      }
      if (el.isContentEditable) return clip(el.getAttribute('placeholder') || el.id || 'editable');
      if (tag === 'img') return clip(el.alt || '');
      const txt = el.innerText != null ? el.innerText : el.textContent;
      if (txt && String(txt).trim()) return clip(txt);
      return clip(el.title || el.id || '');
    } catch (_) { return ''; }
  }
  let lastAction = { kind: 'navigate', label: navLabel(), ts: Date.now() };
  function navLabel() { try { return clip(location.pathname || '/'); } catch (_) { return '/'; } }
  function setAction(kind, el) {
    if (!enabled) return;
    lastAction = { kind, label: el ? nameOf(el) : navLabel(), role: el ? roleOf(el) : undefined, ts: Date.now() };
  }
  function actionAt(t) {
    const a = lastAction;
    return a && t >= a.ts && t - a.ts <= ACTION_WINDOW ? { kind: a.kind, label: a.label, role: a.role, ts: a.ts } : null;
  }
  function elementOf(t) {
    return t && t.nodeType === 1 ? t : (t && t.parentElement) || null;
  }
  try {
    window.addEventListener('click', (e) => {
      const t = elementOf(e.target);
      if (t) setAction('click', (t.closest && t.closest(INTERACTIVE)) || t);
    }, true);
    window.addEventListener('submit', (e) => {
      const f = e.target;
      if (!f) return;
      if (e.submitter) { setAction('submit', e.submitter); return; }
      lastAction = { kind: 'submit', label: clip((f.getAttribute && (f.getAttribute('aria-label') || f.getAttribute('name'))) || f.id || 'form'), role: 'form', ts: Date.now() };
    }, true);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const t = elementOf(e.target);
      if (t) setAction('key', t);
    }, true);
    window.addEventListener('popstate', () => { setAction('navigate', null); pushNav('spa', Date.now()); }, true);
    window.addEventListener('hashchange', () => { setAction('navigate', null); pushNav('spa', Date.now()); }, true);
    if (window.history && typeof history.pushState === 'function') {
      const oPush = history.pushState;
      history.pushState = function () {
        const r = oPush.apply(this, arguments);
        setAction('navigate', null);
        pushNav('spa', Date.now());
        return r;
      };
    }
  } catch (_) {}

  // Which keys and values are credentials. Mirrors
  // crates/astral-mcp/src/redact.rs (see its docs for the reasoning): error
  // codes such as {"code":"payment_gateway_error"} must survive.
  const CRED_KEYS = new Set(['password', 'passwd', 'pwd', 'passcode', 'passphrase', 'secret', 'token', 'accesstoken', 'refreshtoken', 'idtoken',
    'authtoken', 'bearertoken', 'sessiontoken', 'apikey', 'xapikey', 'apisecret', 'clientsecret', 'privatekey', 'secretkey',
    'accesskey', 'secretaccesskey', 'authorization', 'proxyauthorization', 'auth', 'cookie', 'setcookie', 'session',
    'sessionid', 'sid', 'otp', 'totp', 'mfacode', 'pin', 'cvv', 'cvc', 'csrf', 'csrftoken', 'xsrf', 'xsrftoken',
    'codeverifier', 'signature', 'credential', 'credentials', 'jwt']);
  const CRED_WORDS = ['password', 'passwd', 'secret', 'token', 'apikey', 'privatekey', 'credential', 'cookie', 'sessionid', 'authorization', 'accesskey'];
  const AMBIGUOUS_KEYS = new Set(['code', 'key', 'sig']);
  // 0 keep, 1 any scalar, 2 strings, 3 secret-looking values only.
  function keyRule(k) {
    const n = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!n) return 0;
    if (CRED_KEYS.has(n)) return 1;
    if (CRED_WORDS.some((w) => n.includes(w))) return 2;
    return AMBIGUOUS_KEYS.has(n) ? 3 : 0;
  }
  const PREFIXED_KEY = /\b(?:(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{16,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36})/g;
  function redactValues(t) {
    return String(t)
      .replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[redacted-jwt]')
      .replace(/\b(bearer|basic|token)(\s+)([A-Za-z0-9._~+\/=-]{8,})/gi,
        (m, s, sp, v) => (s.toLowerCase() !== 'token' || (/\d/.test(v) && /[A-Za-z]/.test(v)) ? s + sp + '[redacted]' : m))
      .replace(PREFIXED_KEY, '[redacted]');
  }
  function looksSecret(v) {
    v = String(v).trim();
    const wordy = v.split(/[_\-./~]/).every((seg) => /^[A-Za-z]*$/.test(seg) || /^\d{1,4}$/.test(seg));
    return (v.length >= 16 && !wordy && /^[A-Za-z0-9._~+\/=-]+$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v)) || redactValues(v) !== v;
  }
  function redactScalar(k, x) {
    if (x === null || x === undefined) return false;
    const r = keyRule(k);
    return r === 1 || (r === 2 && typeof x === 'string') || (r === 3 && typeof x === 'string' && looksSecret(x));
  }
  function redactJson(v, depth) {
    if (typeof v === 'string') return redactValues(v);
    if (depth > 20 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => redactJson(x, depth + 1));
    const o = {};
    for (const k of Object.keys(v)) {
      const x = v[k];
      o[k] = (x === null || typeof x !== 'object') && redactScalar(k, x) ? '[redacted]' : redactJson(x, depth + 1);
    }
    return o;
  }
  function redactText(t) {
    return redactValues(String(t).replace(/("?)([A-Za-z_][\w.-]{0,63})("?\s*[:=]\s*)("(?:[^"\\]|\\.)*"?|[^\s,&;}\]"]+)/g, (m, q1, k, sep, v) => {
      const quoted = v[0] === '"';
      const inner = v.replace(/^"|"$/g, '');
      const r = keyRule(k);
      const hide = r === 1 || (r === 2 && (quoted || !/^[\d.]+$/.test(inner))) || (r === 3 && looksSecret(inner));
      return hide ? q1 + k + sep + (quoted ? '"[redacted]"' : '[redacted]') : m;
    }));
  }
  // Rust redacts again (the page owns this code); here so a credential is
  // never even kept in the page-side buffer.
  function previewOf(text, cap) {
    const max = cap || PREVIEW;
    const t = String(text == null ? '' : text);
    const s = t.trim();
    if (s[0] === '{' || s[0] === '[') {
      try { return JSON.stringify(redactJson(JSON.parse(s), 0)).slice(0, max); } catch (_) {}
    }
    return redactText(t).slice(0, max);
  }
  async function previewOfResponse(res) {
    try {
      const r = await readCapped(res);
      return r.body == null ? null : previewOf(r.body);
    } catch (_) { return null; }
  }
  function previewOfXhr(xhr) {
    try {
      const type = xhr.getResponseHeader('content-type') || '';
      if ((xhr.responseType === '' || xhr.responseType === 'text') && TEXTY.test(type)) return previewOf(String(xhr.responseText || '').slice(0, MAX_BODY));
      if (xhr.responseType === 'json') return previewOf(JSON.stringify(xhr.response));
    } catch (_) {}
    return null;
  }
  function pushErr(e) {
    if (!enabled) return;
    try { e.pageUrl = String(location.href).slice(0, 2048); } catch (_) {}
    if (!e.ts) e.ts = Date.now();
    if (e.action === undefined) e.action = actionAt(e.ts);
    if (errs.length >= MAX_ERRS) { errs.shift(); droppedErr++; }
    errs.push(e);
  }
  function errorText(x) {
    try {
      if (x instanceof Error) return (x.name || 'Error') + ': ' + x.message;
      if (x && typeof x === 'object' && typeof x.message === 'string') return (x.name ? x.name + ': ' : '') + x.message;
    } catch (_) {}
    return fmt(x);
  }
  // After a request finished: report it if it failed or was slow.
  function requestOutcome(req, status, statusText, durationMs, preview, action) {
    const request = Object.assign({}, req, { status, statusText, durationMs });
    if (status >= 400) {
      request.bodyPreview = preview;
      pushErr({ kind: 'http', request, action });
    } else if (status > 0 && durationMs > slowMs) {
      pushErr({ kind: 'slow', request, action });
    }
  }

  // ── Streams: WebSocket, EventSource, streamed fetch (#161) ────────────────
  const MAX_STREAMS = 60;
  const RING = 500;
  const MSG_CAP = 64 * 1024;
  const HEX_BYTES = 64;
  // Characters of message data held by every ring together; past it a message
  // keeps its metadata and loses its data.
  const STREAM_BUDGET = 16 * 1024 * 1024;
  const SEND_MAX = 1024 * 1024;
  const STREAMY = /^(text\/event-stream|application\/(x-)?ndjson|application\/(x-)?jsonl|application\/stream\+json|application\/json-seq)/i;
  // A text response without a Content-Length is only a stream when its chunks
  // are spread out in time: this long between its first chunk and a later one.
  const SPREAD_MS = 150;
  const SHORT = DOC.slice(0, 4);
  const streams = new Map();
  // Set by the WebSocket wrapper below: sends on the page's own socket.
  let sendOnWs = null;
  let streamChars = 0;
  let streamSeq = 0;
  const hex = (bytes) => { let o = ''; for (let i = 0; i < bytes.length && i < HEX_BYTES; i++) o += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return o; };
  const byteLen = (str) => { try { return typeof TextEncoder === 'function' ? new TextEncoder().encode(str).length : str.length; } catch (_) { return str.length; } };
  function dropStream(s) {
    for (const m of s.msgs) if (m.data) streamChars -= m.data.length;
    s.msgs = []; s.ws = null;
    streams.delete(s.id);
  }
  function openStream(kind, url, extra) {
    if (!enabled || !full) return null;
    const n = ++streamSeq;
    const now = Date.now();
    const s = Object.assign({
      id: ({ websocket: 'ws', eventsource: 'es', fetch: 'fx' })[kind] + n + '-' + SHORT, kind, url: String(url).slice(0, 2048),
      state: 'connecting', openedAt: now, next: 0, total: 0, sent: 0, received: 0, bytes: 0, dropped: 0, lastTs: now, msgs: [], ws: null,
    }, extra);
    streams.set(s.id, s);
    while (streams.size > MAX_STREAMS) {
      let victim = null;
      for (const x of streams.values()) { if (x.state === 'closed') { victim = x; break; } }
      dropStream(victim || streams.values().next().value);
    }
    return s;
  }
  // Adds one message to a stream's ring. `m` carries dir, type, size and what
  // the caller computed; the number and the time are ours.
  function note(s, m) {
    m.n = ++s.next;
    m.ts = Date.now();
    s.lastTs = m.ts;
    if (m.dir === 'in') s.received++; else if (m.dir === 'out') s.sent++;
    if (m.dir !== 'meta') { s.total++; s.bytes += m.size || 0; }
    if (m.data !== undefined) {
      if (streamChars + m.data.length > STREAM_BUDGET) { delete m.data; m.note = 'stream budget exhausted'; }
      else streamChars += m.data.length;
    }
    s.msgs.push(m);
    while (s.msgs.length > RING) { const o = s.msgs.shift(); if (o.data) streamChars -= o.data.length; s.dropped++; }
    return m;
  }
  function textMessage(dir, str, extra) {
    str = typeof str === 'string' ? str : String(str);
    const m = Object.assign({ dir, type: 'text', size: str.length > 4 * MSG_CAP ? str.length : byteLen(str) }, extra);
    if (bodies) {
      m.data = previewOf(str.slice(0, 1024 * 1024), MSG_CAP);
      if (str.length > MSG_CAP) m.truncated = true;
    }
    return m;
  }
  // Binary: its size always, the first bytes in hex while bodies are kept.
  function binaryMessage(dir, data, extra) {
    const m = Object.assign({ dir, type: 'binary', size: 0 }, extra);
    try {
      if (typeof Blob === 'function' && data instanceof Blob) {
        m.size = data.size;
        if (bodies) data.slice(0, HEX_BYTES).arrayBuffer().then((b) => { m.hex = hex(new Uint8Array(b)); }, () => {});
      } else {
        const view = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
        m.size = view.length;
        if (bodies) m.hex = hex(view);
      }
    } catch (_) { m.note = 'unreadable'; }
    return m;
  }
  function payload(dir, data, extra) {
    return typeof data === 'string' ? textMessage(dir, data, extra) : binaryMessage(dir, data, extra);
  }
  // The native one, read now: the page may replace EventTarget's later.
  const nativeAddListener = typeof EventTarget === 'function' ? EventTarget.prototype.addEventListener : null;
  function addListener(target, type, fn) {
    try { (nativeAddListener || target.addEventListener).call(target, type, fn); } catch (_) {}
  }
  function defineMethod(proto, name, fn) {
    try { Object.defineProperty(proto, name, { value: fn, writable: true, enumerable: true, configurable: true }); } catch (_) {}
  }
  function keepConstructor(proto, ctor) {
    try { Object.defineProperty(proto, 'constructor', { value: ctor, writable: true, enumerable: false, configurable: true }); } catch (_) {}
  }

  const NativeWS = window.WebSocket;
  const nativeWsSend = NativeWS && NativeWS.prototype && NativeWS.prototype.send;
  if (typeof NativeWS === 'function' && typeof Proxy === 'function' && typeof nativeWsSend === 'function') {
    const byWs = new WeakMap();
    const trackWs = (ws, args) => {
      let protocols = [];
      try { protocols = args[1] === undefined ? [] : [].concat(args[1]).map((p) => String(p).slice(0, 100)).slice(0, 10); } catch (_) {}
      const s = openStream('websocket', ws.url, { protocols, at: callerAt(), ws });
      if (!s) return;
      byWs.set(ws, s);
      addListener(ws, 'open', () => {
        s.state = 'open';
        try { s.protocol = String(ws.protocol || '').slice(0, 100); s.extensions = String(ws.extensions || '').slice(0, 200); } catch (_) {}
        note(s, { dir: 'meta', type: 'open', size: 0 });
      });
      addListener(ws, 'message', (e) => { note(s, payload('in', e.data)); });
      addListener(ws, 'error', () => { s.error = true; note(s, { dir: 'meta', type: 'error', size: 0 }); });
      addListener(ws, 'close', (e) => {
        s.state = 'closed'; s.closedAt = Date.now(); s.closeCode = e.code; s.closeReason = String(e.reason || '').slice(0, 123); s.wasClean = !!e.wasClean;
        note(s, { dir: 'meta', type: 'close', size: 0, code: e.code, reason: s.closeReason });
        s.ws = null;
      });
    };
    const WSProxy = new Proxy(NativeWS, {
      construct(target, args, newTarget) {
        const ws = Reflect.construct(target, args, newTarget);
        try { if (enabled && full) trackWs(ws, args); } catch (_) {}
        return ws;
      },
    });
    defineMethod(NativeWS.prototype, 'send', new Proxy(nativeWsSend, {
      apply(target, self, args) {
        try {
          const s = byWs.get(self);
          if (s && enabled && self.readyState === 1) note(s, payload('out', args[0], { initiator: 'page' }));
        } catch (_) {}
        return Reflect.apply(target, self, args);
      },
    }));
    keepConstructor(NativeWS.prototype, WSProxy);
    try { window.WebSocket = WSProxy; } catch (_) {}
    sendOnWs = function (s, data, binary) {
      const ws = s.ws;
      if (!ws || ws.readyState !== 1) throw new Error('the WebSocket is not open (state ' + s.state + ')');
      let out = data;
      let m;
      if (binary) {
        const raw = atob(String(data));
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        if (bytes.length > SEND_MAX) throw new Error('at most ' + SEND_MAX + ' bytes');
        out = bytes;
        m = binaryMessage('out', bytes, { initiator: 'agent' });
      } else {
        if (String(data).length > SEND_MAX) throw new Error('at most ' + SEND_MAX + ' characters');
        out = String(data);
        m = textMessage('out', out, { initiator: 'agent' });
      }
      // The native method, not the page's view of it: one record, marked agent.
      Reflect.apply(nativeWsSend, ws, [out]);
      return note(s, m);
    };
  }

  const NativeES = window.EventSource;
  if (typeof NativeES === 'function' && typeof Proxy === 'function' && NativeES.prototype) {
    const byEs = new WeakMap();
    const BUILTIN = { open: 1, message: 1, error: 1 };
    const eventOf = (s, type) => (e) => {
      note(s, textMessage('in', e && e.data !== undefined ? e.data : '', { type: 'event', event: type, id: e && e.lastEventId ? String(e.lastEventId).slice(0, 200) : undefined }));
    };
    const trackEs = (es) => {
      const s = openStream('eventsource', es.url, { at: callerAt(), types: new Set(['message']), errored: false, reconnects: 0 });
      if (!s) return;
      byEs.set(es, s);
      addListener(es, 'open', () => {
        if (s.errored) { s.reconnects++; s.errored = false; }
        s.state = 'open';
        note(s, { dir: 'meta', type: 'open', size: 0, reconnect: s.reconnects > 0 ? s.reconnects : undefined });
      });
      addListener(es, 'message', eventOf(s, 'message'));
      addListener(es, 'error', () => {
        s.errored = true;
        s.state = es.readyState === 2 ? 'closed' : 'reconnecting';
        if (s.state === 'closed') s.closedAt = Date.now();
        note(s, { dir: 'meta', type: 'error', size: 0, reconnecting: s.state === 'reconnecting' });
      });
    };
    const ESProxy = new Proxy(NativeES, {
      construct(target, args, newTarget) {
        const es = Reflect.construct(target, args, newTarget);
        try { if (enabled && full) trackEs(es); } catch (_) {}
        return es;
      },
    });
    const nativeClose = NativeES.prototype.close;
    if (typeof nativeClose === 'function') {
      defineMethod(NativeES.prototype, 'close', new Proxy(nativeClose, {
        apply(target, self, args) {
          try {
            const s = byEs.get(self);
            if (s && s.state !== 'closed') { s.state = 'closed'; s.closedAt = Date.now(); note(s, { dir: 'meta', type: 'close', size: 0 }); }
          } catch (_) {}
          return Reflect.apply(target, self, args);
        },
      }));
    }
    // Server-named events (`event: tick`) are only seen once the page listens for that name.
    const nativeAdd = NativeES.prototype.addEventListener;
    if (typeof nativeAdd === 'function') {
      defineMethod(NativeES.prototype, 'addEventListener', new Proxy(nativeAdd, {
        apply(target, self, args) {
          try {
            const s = byEs.get(self);
            const type = args[0];
            if (s && typeof type === 'string' && !BUILTIN[type] && !s.types.has(type) && s.types.size < 20) {
              s.types.add(type);
              addListener(self, type, eventOf(s, type));
            }
          } catch (_) {}
          return Reflect.apply(target, self, args);
        },
      }));
    }
    keepConstructor(NativeES.prototype, ESProxy);
    try { window.EventSource = ESProxy; } catch (_) {}
  }

  // The body of a fetch response, read from a copy (`clone` is a tee: the page
  // reads its own). A declared stream is registered at once and read to its
  // end. Another text body is only probed, and the probe is bounded: it stops
  // when the page cancels its own branch, after PROBE_BYTES or PROBE_MS, or once
  // the body ended. A tee only releases the connection when BOTH branches are
  // cancelled, so the page's cancel is passed on to the tap (below).
  const PROBE_BYTES = 256 * 1024;
  const PROBE_MS = 2000;
  // A declared stream whose page branch nobody reads (no read in flight, no
  // pipe, no body method running) for this long is let go: only the tap is
  // cancelled, the page's own branch is never touched.
  const IDLE_MS = Math.max(1, Number(CFG && CFG.streamIdleMs) || 30000);
  const tapOfBody = new WeakMap();   // the page's response.body -> its tap
  const tapOfReader = new WeakMap(); // a reader the page took of that body -> the tap
  function tapFetch(res, info) {
    try {
      if (!enabled || !full || !res || !res.body || typeof res.clone !== 'function' || info.method === 'HEAD') return null;
      const type = res.headers.get('content-type') || '';
      const declared = STREAMY.test(type);
      if (!declared && !(TEXTY.test(type) && res.headers.get('content-length') === null && res.status >= 200 && res.status < 300)) return null;
      const copy = res.clone();
      const base = { method: info.method, status: res.status, contentType: type.slice(0, 100), at: info.at, state: 'open' };
      const s = declared ? openStream('fetch', info.url, base) : null;
      const tap = { reader: copy.body.getReader(), others: [], cancelled: false, probe: !declared, started: Date.now(), timer: null, lastRead: Date.now(), pending: 0, busy: false, idle: null, ended: false };
      tapOfBody.set(res.body, tap);
      if (tap.probe && typeof setTimeout === 'function') {
        try { tap.timer = setTimeout(() => stopTap(tap, false), PROBE_MS); } catch (_) {}
      }
      if (s) armIdle(tap);
      readTap(tap, s, info, base, TEXTY.test(type) || declared);
      return s ? s.id : null;
    } catch (_) { return null; }
  }
  // Cancel the tap when the page has not touched its branch for IDLE_MS. The
  // clock is Date.now(); the timer only wakes the check up.
  function armIdle(tap) {
    if (typeof setTimeout !== 'function') return;
    const step = Math.max(10, Math.floor(IDLE_MS / 3));
    const check = () => {
      if (tap.cancelled || tap.ended) return;
      if (!tap.busy && tap.pending === 0 && Date.now() - tap.lastRead >= IDLE_MS) { stopTap(tap, false, 'the page stopped reading'); return; }
      arm();
    };
    const arm = () => {
      try {
        tap.idle = setTimeout(check, step);
        if (tap.idle && typeof tap.idle.unref === 'function') tap.idle.unref();
      } catch (_) {}
    };
    arm();
  }
  function endTap(tap) {
    tap.ended = true;
    try { if (tap.idle && typeof clearTimeout === 'function') clearTimeout(tap.idle); } catch (_) {}
  }
  // The page started a read (or a body method, or a pipe) on its branch.
  function pageReads(tap, p, whole) {
    tap.lastRead = Date.now();
    if (whole) tap.busy = true; else tap.pending++;
    const done = () => { tap.lastRead = Date.now(); if (whole) tap.busy = false; else tap.pending = Math.max(0, tap.pending - 1); };
    try { if (p && typeof p.then === 'function') p.then(done, done); else done(); } catch (_) { done(); }
  }
  // An abort signal handed to pipeTo / pipeThrough cancels the source unless
  // `preventCancel`: the page's branch is cancelled by the engine, not by a
  // JS call, so the tap hears about it here.
  function guardPipe(tap, opts) {
    try {
      if (opts && opts.preventCancel) return;
      const sig = opts && opts.signal;
      if (!sig || typeof sig.addEventListener !== 'function') return;
      if (sig.aborted) stopTap(tap, true);
      else sig.addEventListener('abort', () => stopTap(tap, true), { once: true });
    } catch (_) {}
  }
  function stopTap(tap, byPage, why) {
    if (tap.cancelled) return;
    tap.cancelled = true;
    tap.byPage = byPage;
    tap.why = why;
    endTap(tap);
    try { if (tap.timer && typeof clearTimeout === 'function') clearTimeout(tap.timer); } catch (_) {}
    try { const r = tap.reader.cancel(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (_) {}
    // Other copies read for the net entry hold the connection too once the page let go.
    if (byPage) for (const o of tap.others) { try { o.cancel().catch(() => {}); } catch (_) {} }
  }
  async function readTap(tap, s, info, base, text) {
    const reader = tap.reader;
    const dec = new TextDecoder();
    const held = [];
    let first = 0;
    let bytes = 0;
    try {
      for (;;) {
        if (!enabled || !full) { stopTap(tap, false); break; }
        const r = await reader.read();
        if (r.done) break;
        const now = Date.now();
        bytes += r.value.byteLength;
        if (!s && (bytes > PROBE_BYTES || now - tap.started > PROBE_MS)) { stopTap(tap, false); break; }
        const m = text
          ? textMessage('in', dec.decode(r.value, { stream: true }), { type: 'chunk', size: r.value.byteLength })
          : binaryMessage('in', r.value, { type: 'chunk' });
        m.size = r.value.byteLength;
        if (s) { note(s, m); continue; }
        if (!first) first = now;
        if (held.length < 20) held.push([now, m]);
        if (now - first >= SPREAD_MS) {
          s = openStream('fetch', info.url, base);
          if (!s) { stopTap(tap, false); break; }
          tap.probe = false;
          armIdle(tap);
          try { if (tap.timer && typeof clearTimeout === 'function') clearTimeout(tap.timer); } catch (_) {}
          for (const [t, h] of held) { note(s, h); s.msgs[s.msgs.length - 1].ts = t; }
          held.length = 0;
        }
      }
      endTap(tap);
      try { if (tap.timer && typeof clearTimeout === 'function') clearTimeout(tap.timer); } catch (_) {}
      if (s) { s.state = 'closed'; s.closedAt = Date.now(); note(s, { dir: 'meta', type: 'close', size: 0, reason: tap.byPage ? 'cancelled by the page' : tap.cancelled ? (tap.why || 'capture stopped') : 'end of body' }); }
    } catch (e) {
      endTap(tap);
      try { if (tap.timer && typeof clearTimeout === 'function') clearTimeout(tap.timer); } catch (_) {}
      if (s) {
        s.state = 'closed'; s.closedAt = Date.now(); s.error = !tap.cancelled;
        note(s, tap.cancelled ? { dir: 'meta', type: 'close', size: 0, reason: 'capture stopped' } : { dir: 'meta', type: 'error', size: 0, reason: String((e && e.message) || e).slice(0, 200) });
      }
    }
  }
  // The page cancelling its own branch (`response.body.cancel()` or the cancel
  // of a reader it took) must cancel the tap too, or the connection stays open.
  (function hookCancel() {
    const RS = window.ReadableStream;
    const RD = window.ReadableStreamDefaultReader;
    const pass = (tap) => { try { stopTap(tap, true); } catch (_) {} };
    if (typeof RS === 'function' && RS.prototype && typeof Proxy === 'function') {
      const nativeCancel = RS.prototype.cancel;
      if (typeof nativeCancel === 'function') {
        defineMethod(RS.prototype, 'cancel', new Proxy(nativeCancel, {
          apply(target, self, args) {
            try { const t = tapOfBody.get(self); if (t && !self.locked) pass(t); } catch (_) {}
            return Reflect.apply(target, self, args);
          },
        }));
      }
      // `for await (const c of body)` and `body.values()`: leaving the loop calls
      // the iterator's `return()`, which cancels the stream inside the engine.
      const nativeValues = RS.prototype.values;
      if (typeof nativeValues === 'function') {
        const values = new Proxy(nativeValues, {
          apply(target, self, args) {
            let t = null;
            try { t = self && !self.locked ? tapOfBody.get(self) : null; } catch (_) {}
            const it = Reflect.apply(target, self, args);
            if (t && it && typeof it === 'object') {
              try {
                const keep = args[0] && args[0].preventCancel;
                const next = it.next;
                const ret = it.return;
                if (typeof next === 'function') {
                  Object.defineProperty(it, 'next', { value: function () { const p = Reflect.apply(next, it, arguments); pageReads(t, p, false); return p; }, writable: true, configurable: true });
                }
                if (typeof ret === 'function') {
                  Object.defineProperty(it, 'return', { value: function () { if (!keep) pass(t); return Reflect.apply(ret, it, arguments); }, writable: true, configurable: true });
                }
              } catch (_) {}
            }
            return it;
          },
        });
        defineMethod(RS.prototype, 'values', values);
        try { if (typeof Symbol === 'function' && Symbol.asyncIterator && RS.prototype[Symbol.asyncIterator] === nativeValues) defineMethod(RS.prototype, Symbol.asyncIterator, values); } catch (_) {}
      }
      // `body.pipeTo(dest, { signal })` and `body.pipeThrough(t, { signal })`: an
      // abort, or a destination that fails, cancels the source in the engine.
      const nativePipeTo = RS.prototype.pipeTo;
      if (typeof nativePipeTo === 'function') {
        defineMethod(RS.prototype, 'pipeTo', new Proxy(nativePipeTo, {
          apply(target, self, args) {
            let t = null;
            try { t = self && !self.locked ? tapOfBody.get(self) : null; } catch (_) {}
            const p = Reflect.apply(target, self, args);
            if (t) {
              let keep = false;
              try { keep = !!(args[1] && args[1].preventCancel); } catch (_) {}
              guardPipe(t, args[1]);
              pageReads(t, p, true);
              try { if (p && typeof p.then === 'function') p.then(null, () => { if (!keep) pass(t); }); } catch (_) {}
            }
            return p;
          },
        }));
      }
      const nativePipeThrough = RS.prototype.pipeThrough;
      if (typeof nativePipeThrough === 'function') {
        defineMethod(RS.prototype, 'pipeThrough', new Proxy(nativePipeThrough, {
          apply(target, self, args) {
            let t = null;
            try { t = self && !self.locked ? tapOfBody.get(self) : null; } catch (_) {}
            const r = Reflect.apply(target, self, args);
            if (t) {
              guardPipe(t, args[1]);
              // The end of the pipe is not observable: it counts as being read until the tap ends.
              t.busy = true;
            }
            return r;
          },
        }));
      }
      const nativeGet = RS.prototype.getReader;
      if (typeof nativeGet === 'function') {
        defineMethod(RS.prototype, 'getReader', new Proxy(nativeGet, {
          apply(target, self, args) {
            const r = Reflect.apply(target, self, args);
            try { const t = tapOfBody.get(self); if (t && r && typeof r === 'object') tapOfReader.set(r, t); } catch (_) {}
            return r;
          },
        }));
      }
    }
    if (typeof RD === 'function' && RD.prototype && typeof Proxy === 'function') {
      const nativeCancel = RD.prototype.cancel;
      if (typeof nativeCancel === 'function') {
        defineMethod(RD.prototype, 'cancel', new Proxy(nativeCancel, {
          apply(target, self, args) {
            try { const t = tapOfReader.get(self); if (t) pass(t); } catch (_) {}
            return Reflect.apply(target, self, args);
          },
        }));
      }
      const nativeRead = RD.prototype.read;
      if (typeof nativeRead === 'function') {
        defineMethod(RD.prototype, 'read', new Proxy(nativeRead, {
          apply(target, self, args) {
            const p = Reflect.apply(target, self, args);
            try { const t = tapOfReader.get(self); if (t) pageReads(t, p, false); } catch (_) {}
            return p;
          },
        }));
      }
    }
    // `await response.text()` and friends read the page's branch inside the engine.
    const RP = window.Response;
    if (typeof RP === 'function' && RP.prototype && typeof Proxy === 'function') {
      for (const name of ['text', 'json', 'arrayBuffer', 'blob', 'formData', 'bytes']) {
        const native = RP.prototype[name];
        if (typeof native !== 'function') continue;
        defineMethod(RP.prototype, name, new Proxy(native, {
          apply(target, self, args) {
            const p = Reflect.apply(target, self, args);
            try { const t = self && self.body ? tapOfBody.get(self.body) : null; if (t) pageReads(t, p, true); } catch (_) {}
            return p;
          },
        }));
      }
    }
  })();

  function streamInfo(s) {
    return {
      id: s.id, kind: s.kind, url: s.url, state: s.state, openedAt: s.openedAt, closedAt: s.closedAt, lastTs: s.lastTs,
      protocols: s.protocols, protocol: s.protocol, extensions: s.extensions, method: s.method, status: s.status, contentType: s.contentType,
      closeCode: s.closeCode, closeReason: s.closeReason, wasClean: s.wasClean, error: s.error ? true : undefined, reconnects: s.reconnects || undefined,
      messages: s.total, sent: s.sent, received: s.received, bytes: s.bytes, buffered: s.msgs.length, dropped: s.dropped, next: s.next,
      canSend: s.kind === 'websocket' && !!s.ws && s.ws.readyState === 1, at: s.at || undefined,
    };
  }
  function streamMessages(req) {
    const dir = req.dir === 'in' || req.dir === 'out' ? req.dir : null;
    const limit = Math.max(1, Math.min(500, Number(req.limit) || 100));
    const since = req.since && typeof req.since === 'object' ? req.since : null;
    const one = typeof req.id === 'string' && req.id ? streams.get(req.id) : null;
    if (typeof req.id === 'string' && req.id && !one) throw new Error('no such stream: ' + req.id.slice(0, 60));
    const list = one ? [one] : Array.from(streams.values());
    const out = [];
    const cursors = {};
    for (const s of list) {
      const from = Number(since ? since[s.id] : req.since) || 0;
      cursors[s.id] = Math.max(from, 0);
      for (const m of s.msgs) {
        if (m.n <= from || (dir && m.dir !== dir)) continue;
        out.push(Object.assign({ stream: s.id }, m));
      }
    }
    out.sort((a, b) => a.ts - b.ts || a.n - b.n);
    const shown = out.slice(0, limit);
    for (const m of shown) cursors[m.stream] = Math.max(cursors[m.stream], m.n);
    // A cut list must not skip what was not shown: cursors stay at the last shown.
    return { messages: shown, cursors, more: out.length > shown.length, doc: DOC };
  }
  function streamsApi(reqJson) {
    const req = JSON.parse(reqJson);
    if (req.op === 'list') return JSON.stringify({ doc: DOC, now: Date.now(), streams: Array.from(streams.values()).map(streamInfo) });
    if (req.op === 'messages') return JSON.stringify(streamMessages(req));
    if (req.op === 'send') {
      const want = String(req.expectOrigin || '');
      if (!want || location.origin !== want) throw new Error('refused: the tab left ' + want + ' before the message was sent');
      const s = streams.get(String(req.id));
      if (!s) throw new Error('no such stream: ' + String(req.id).slice(0, 60));
      if (s.kind !== 'websocket' || typeof sendOnWs !== 'function') throw new Error('stream_send only works on a WebSocket the page opened; ' + s.kind + ' streams are one-way');
      const m = sendOnWs(s, req.data, !!req.binary);
      return JSON.stringify({ sent: true, stream: s.id, n: m.n, type: m.type, size: m.size, ts: m.ts });
    }
    throw new Error('unknown streams op');
  }


  // ── fetch ─────────────────────────────────────────────────────────────────
  const origFetch = window.fetch;
  // The wrapper below, kept for `astral.fetch` (#138): a request the agent
  // asks for goes through the same path as the page's own, so it is logged
  // with its headers and bodies like any other.
  let trackedFetch = null;
  if (typeof origFetch === 'function') {
    const wrapped = function (input, init) {
      if (!enabled) return origFetch.apply(this, arguments);
      const id = ++seq;
      const t0 = performance.now();
      const ts = Date.now();
      let method = 'GET';
      let url = '';
      let reqHeaders = [];
      let reqBody = null;
      try {
        const isReq = typeof Request === 'function' && input instanceof Request;
        url = absolute(isReq ? input.url : input);
        method = String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase();
        reqHeaders = redactHeaders(headerPairs((init && init.headers) || (isReq && input.headers)));
        reqBody = bodyOfRequest(init && init.body);
      } catch (_) {}
      inflight++; lastActivity = Date.now();
      const action = actionAt(ts);
      const at = callerAt();
      push(pend, { rid: rid(id), kind: 'fetch', method, url, ts, requestHeaders: reqHeaders, requestBody: reqBody, action, at }, 'pend');
      const p = origFetch.apply(this, arguments);
      p.then(async (res) => {
        const duration = performance.now() - t0;
        const req = { method, url, startTs: ts, requestHeaders: reqHeaders, responseHeaders: redactHeaders(headerPairs(res.headers)) };
        // A streamed body is read by its own tap, never awaited here: it may not end.
        const streamId = tapFetch(res, { method, url, at });
        let preview = null;
        if (res.status >= 400 && !streamId) { try { preview = await previewOfResponse(res.clone()); } catch (_) {} }
        requestOutcome(req, res.status, res.statusText, duration, preview, action);
        const entry = {
          id, rid: rid(id), kind: 'fetch', method, url, ts, status: res.status, statusText: res.statusText,
          duration, requestHeaders: reqHeaders,
          responseHeaders: req.responseHeaders, requestBody: reqBody,
          responseType: res.type, redirected: res.redirected, action, at,
        };
        if (streamId) {
          entry.streamId = streamId;
          if (bodies) entry.responseBodyNote = 'streamed: read it with stream_messages (' + streamId + ')';
        } else if (bodies) {
          try { const tap = res.body ? tapOfBody.get(res.body) : null; const copy = res.clone(); if (tap) tapOfBody.set(res.body, tap); /* clone replaced the page's branch */ const r = await readCapped(copy, tap); entry.responseBody = r.body; entry.responseBodyNote = r.note || null; entry.responseBodyTruncated = !!r.truncated; }
          catch (e) { entry.responseBodyNote = 'unreadable'; }
        }
        push(net, entry, 'net');
      }, (err) => {
        const duration = performance.now() - t0;
        const why = String((err && err.message) || err).slice(0, 300);
        push(net, { id, rid: rid(id), kind: 'fetch', method, url, ts, status: 0, duration,
          requestHeaders: reqHeaders, requestBody: reqBody, error: why, action, at }, 'net');
        // A request the page itself cancelled is not an error.
        if (!(err && err.name === 'AbortError')) {
          pushErr({ kind: 'network', message: why || 'network error', request: { method, url, startTs: ts, requestHeaders: reqHeaders, durationMs: duration }, action });
        }
      }).finally(() => { inflight = Math.max(0, inflight - 1); lastActivity = Date.now(); });
      return p;
    };
    trackedFetch = wrapped;
    try { window.fetch = wrapped; } catch (_) {}
  }

  // ── XMLHttpRequest ────────────────────────────────────────────────────────
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const meta = new WeakMap();
    const oOpen = XHR.prototype.open;
    const oSet = XHR.prototype.setRequestHeader;
    const oSend = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      try { meta.set(this, { method: String(method || 'GET').toUpperCase(), url: absolute(url), headers: [] }); } catch (_) {}
      return oOpen.apply(this, arguments);
    };
    XHR.prototype.setRequestHeader = function (k, v) {
      const m = meta.get(this);
      if (m && m.headers.length < MAX_HEADERS) m.headers.push([k, v]);
      return oSet.apply(this, arguments);
    };
    XHR.prototype.send = function (body) {
      const m = meta.get(this);
      if (enabled && m) {
        const id = ++seq;
        const t0 = performance.now();
        const ts = Date.now();
        const reqBody = bodyOfRequest(body);
        inflight++; lastActivity = Date.now();
        const xhr = this;
        const action = actionAt(ts);
        const at = callerAt();
        push(pend, { rid: rid(id), kind: 'xhr', method: m.method, url: m.url, ts, requestHeaders: redactHeaders(m.headers), requestBody: reqBody, action, at }, 'pend');
        let ended = null;
        xhr.addEventListener('abort', function () { ended = 'abort'; });
        xhr.addEventListener('timeout', function () { ended = 'timeout'; });
        xhr.addEventListener('error', function () { ended = 'error'; });
        xhr.addEventListener('loadend', function () {
          inflight = Math.max(0, inflight - 1); lastActivity = Date.now();
          const resHeaders = [];
          try {
            for (const line of String(xhr.getAllResponseHeaders() || '').trim().split(/[\r\n]+/)) {
              const i = line.indexOf(':');
              if (i > 0) resHeaders.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
            }
          } catch (_) {}
          const entry = {
            id, rid: rid(id), kind: 'xhr', method: m.method, url: m.url, ts, status: xhr.status, statusText: xhr.statusText,
            duration: performance.now() - t0, requestHeaders: redactHeaders(m.headers),
            responseHeaders: redactHeaders(resHeaders), requestBody: reqBody, action, at,
          };
          if (xhr.status === 0) entry.error = ended === 'abort' ? 'canceled' : ended === 'timeout' ? 'timeout' : 'network error, abort or CORS';
          const req = { method: m.method, url: m.url, startTs: ts, requestHeaders: entry.requestHeaders, responseHeaders: entry.responseHeaders };
          if (xhr.status === 0) {
            if (ended !== 'abort') {
              pushErr({ kind: 'network', message: ended === 'timeout' ? 'timeout' : 'network error or CORS', request: Object.assign(req, { durationMs: entry.duration }), action });
            }
          } else {
            requestOutcome(req, xhr.status, xhr.statusText, entry.duration, xhr.status >= 400 ? previewOfXhr(xhr) : null, action);
          }
          if (bodies) {
            try {
              const type = xhr.getResponseHeader('content-type') || '';
              if ((xhr.responseType === '' || xhr.responseType === 'text') && TEXTY.test(type)) {
                const t = String(xhr.responseText || '');
                entry.responseBody = t.slice(0, MAX_BODY);
                entry.responseBodyTruncated = t.length > MAX_BODY;
              } else if (xhr.responseType === 'json') {
                const t = JSON.stringify(xhr.response);
                entry.responseBody = (t || '').slice(0, MAX_BODY);
                entry.responseBodyTruncated = !!t && t.length > MAX_BODY;
              } else entry.responseBodyNote = 'non-text (' + (type || xhr.responseType || 'unknown').slice(0, 60) + ')';
            } catch (_) { entry.responseBodyNote = 'unreadable'; }
          }
          push(net, entry, 'net');
        });
      }
      return oSend.apply(this, arguments);
    };
  }

  // ── console + errors ──────────────────────────────────────────────────────
  function fmt(a) {
    try {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return (a.name || 'Error') + ': ' + a.message + (a.stack ? '\n' + a.stack : '');
      if (typeof a === 'object' && a !== null) {
        if (typeof Node === 'function' && a instanceof Node) return '<' + (a.nodeName || 'node').toLowerCase() + '>';
        return JSON.stringify(a);
      }
      return String(a);
    } catch (_) { return Object.prototype.toString.call(a); }
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const orig = console[level];
    if (typeof orig !== 'function') continue;
    console[level] = function () {
      if (enabled) {
        let text = '';
        for (let i = 0; i < arguments.length && text.length < MAX_ARG; i++) text += (i ? ' ' : '') + fmt(arguments[i]);
        if (full) {
          const c = { level, text: text.slice(0, MAX_ARG), ts: Date.now(), at: callerAt() };
          if (level === 'error' || level === 'warn') {
            for (let i = 0; i < arguments.length; i++) {
              const a = arguments[i];
              if (a instanceof Error && a.stack) { c.stack = String(a.stack).slice(0, MAX_ARG); break; }
            }
          }
          push(con, c, 'con');
        }
        if (level === 'error') {
          try {
            let msg = '';
            let stack = null;
            for (let i = 0; i < arguments.length && msg.length < MAX_ARG; i++) {
              const a = arguments[i];
              msg += (i ? ' ' : '') + (a instanceof Error ? errorText(a) : fmt(a));
              if (!stack && a instanceof Error && a.stack) stack = String(a.stack);
            }
            // No Error passed: where console.error was called from, minus
            // this wrapper's own frame.
            if (!stack) { try { stack = String(new Error().stack || '').split('\n').slice(1).join('\n'); } catch (_) {} }
            pushErr({ kind: 'console', message: msg.slice(0, MAX_ARG), stack: stack ? stack.slice(0, MAX_ARG) : null });
          } catch (_) {}
        }
      }
      return orig.apply(this, arguments);
    };
  }
  const RESOURCE_TAGS = /^(img|script|link|video|audio|source|track|iframe|embed|object|image|input)$/;
  window.addEventListener('error', (e) => {
    if (!enabled || !e) return;
    const t = e.target;
    if (t && t !== window && t.nodeType === 1) {
      // A sub-resource failed to load (capture phase: these do not bubble).
      const tag = String(t.tagName || '').toLowerCase();
      if (!RESOURCE_TAGS.test(tag)) return;
      const src = t.currentSrc || t.src || t.href || (t.getAttribute && (t.getAttribute('src') || t.getAttribute('href'))) || '';
      if (!src) return;
      pushErr({ kind: 'resource', tag, request: { method: 'GET', url: absolute(src) } });
      return;
    }
    if (t !== window && t != null) return;
    const stack = e.error && e.error.stack ? String(e.error.stack).slice(0, MAX_ARG) : null;
    push(con, { level: 'error', kind: 'uncaught', text: String(e.message || 'error').slice(0, MAX_ARG),
      source: String(e.filename || '').slice(0, 500), line: e.lineno || 0, column: e.colno || 0,
      stack, ts: Date.now() }, 'con');
    pushErr({ kind: 'exception', message: String(e.message || (e.error && errorText(e.error)) || 'error').slice(0, MAX_ARG), stack,
      source: e.filename ? { url: String(e.filename).slice(0, 2048), line: e.lineno || 0, col: e.colno || 0 } : null });
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    if (!enabled) return;
    const reason = e && e.reason;
    push(con, { level: 'error', kind: 'unhandledrejection', text: fmt(reason).slice(0, MAX_ARG), ts: Date.now() }, 'con');
    let stack = null;
    try { if (reason && reason.stack) stack = String(reason.stack).slice(0, MAX_ARG); } catch (_) {}
    pushErr({ kind: 'rejection', message: ('Unhandled rejection: ' + errorText(reason)).slice(0, MAX_ARG), stack });
  });

  try { window.addEventListener('pagehide', stashCarry, true); } catch (_) {}

  // `astral.fetch` (#138). The spec comes from Rust, which already refused
  // anything off-origin; every check is repeated HERE, in the same task as the
  // request, so a navigation between Rust's check and this call cannot send it
  // to another site. Same-origin only, the session's cookies and nothing else
  // (`credentials: 'same-origin'`), redirects never followed (an opaque
  // redirect is reported, not chased), text bodies only, capped.
  const FETCH_MAX_BODY = 1024 * 1024;
  const FETCH_TIMEOUT_MS = 20000;
  async function agentFetch(specJson) {
    const spec = JSON.parse(specJson);
    if (typeof trackedFetch !== 'function') throw new Error('fetch is not captured in this page, so the request could not be logged');
    const want = String(spec.expectOrigin || '');
    if (!want || location.origin !== want) throw new Error('refused: the tab left ' + want + ' before the request was sent');
    const u = new URL(String(spec.url), location.href);
    if (u.origin !== want || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) throw new Error('refused: only ' + want + ' can be fetched');
    const method = String(spec.method || 'GET').toUpperCase();
    const init = { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', mode: 'same-origin' };
    if (spec.headers && typeof spec.headers === 'object') init.headers = spec.headers;
    if (typeof spec.body === 'string' && method !== 'GET' && method !== 'HEAD') init.body = spec.body;
    const ctl = new AbortController();
    init.signal = ctl.signal;
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    const t0 = performance.now();
    try {
      const res = await trackedFetch(u.href, init);
      const out = { status: res.status, statusText: String(res.statusText || '').slice(0, 100), type: res.type, redirected: res.type === 'opaqueredirect',
        url: String(res.url || ''), headers: redactHeaders(headerPairs(res.headers)), body: null, bodyNote: null, truncated: false };
      // A response that came from elsewhere (cannot happen with redirect
      // 'manual'; checked anyway): its body is dropped, not returned.
      let finalOrigin = want;
      try { if (res.url) finalOrigin = new URL(res.url).origin; } catch (_) { finalOrigin = ''; }
      if (finalOrigin !== want) { out.bodyNote = 'the response came from another origin; its body was dropped'; }
      else if (res.type === 'opaqueredirect') { out.bodyNote = 'the server answered with a redirect, which astral.fetch does not follow: fetch the final same-origin URL'; }
      else if (method === 'HEAD') { out.bodyNote = 'HEAD has no body'; }
      else {
        const type = res.headers.get('content-type') || '';
        if (!TEXTY.test(type)) out.bodyNote = type ? 'non-text (' + type.slice(0, 60) + '): the body is not returned' : 'no content-type: the body is not returned';
        else if (!res.body || !res.body.getReader) out.bodyNote = 'unreadable';
        else {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let text = '';
          let bytes = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            text += dec.decode(value, { stream: true });
            if (bytes > FETCH_MAX_BODY) { out.truncated = true; try { await reader.cancel(); } catch (_) {} break; }
          }
          out.body = text.slice(0, FETCH_MAX_BODY);
        }
      }
      out.durationMs = Math.round(performance.now() - t0);
      return JSON.stringify(out);
    } finally { clearTimeout(timer); }
  }

  const api = Object.freeze({
    fetch: agentFetch,
    streams: streamsApi,
    drain() {
      const out = { net, con, errs, pend, navs, droppedNet, droppedCon, droppedErr, inflight, lastActivityMsAgo: Date.now() - lastActivity, enabled };
      net = []; con = []; errs = []; pend = []; navs = []; droppedNet = 0; droppedCon = 0; droppedErr = 0; bodyBytes = 0;
      return JSON.stringify(out);
    },
    configure(c) {
      enabled = !(c && c.enabled === false);
      bodies = !!(c && c.bodies);
      full = !(c && c.full === false);
      slowMs = slowOf(c);
      if (!enabled || !full) { net = []; con = []; pend = []; bodyBytes = 0; for (const x of Array.from(streams.values())) dropStream(x); streamChars = 0; }
      if (!enabled) { errs = []; navs = []; }
    },
  });
  try { Object.defineProperty(window, KEY, { value: api, enumerable: false, configurable: false, writable: false }); } catch (_) {}
})();
