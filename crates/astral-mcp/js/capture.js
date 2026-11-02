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
// per-launch property name and `{"bodies": bool}`.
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

  let enabled = true;
  let bodies = !!(CFG && CFG.bodies);
  let net = [];
  let con = [];
  let droppedNet = 0;
  let droppedCon = 0;
  let inflight = 0;
  let lastActivity = Date.now();
  let seq = 0;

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
  function push(buf, entry, which) {
    if (!enabled) return;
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
  async function readCapped(res) {
    const type = res.headers.get('content-type') || '';
    if (!TEXTY.test(type)) return { body: null, note: type ? 'non-text (' + type.slice(0, 60) + ')' : 'no content-type' };
    if (!res.body || !res.body.getReader) return { body: null, note: 'unreadable' };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let out = '';
    let truncated = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += dec.decode(value, { stream: true });
        if (out.length >= MAX_BODY) { out = out.slice(0, MAX_BODY); truncated = true; break; }
      }
    } finally { try { reader.cancel(); } catch (_) {} }
    return { body: out, truncated };
  }

  // ── fetch ─────────────────────────────────────────────────────────────────
  const origFetch = window.fetch;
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
      const p = origFetch.apply(this, arguments);
      p.then(async (res) => {
        const entry = {
          id, kind: 'fetch', method, url, ts, status: res.status, statusText: res.statusText,
          duration: performance.now() - t0, requestHeaders: reqHeaders,
          responseHeaders: redactHeaders(headerPairs(res.headers)), requestBody: reqBody,
          responseType: res.type, redirected: res.redirected,
        };
        if (bodies) {
          try { const r = await readCapped(res.clone()); entry.responseBody = r.body; entry.responseBodyNote = r.note || null; entry.responseBodyTruncated = !!r.truncated; }
          catch (e) { entry.responseBodyNote = 'unreadable'; }
        }
        push(net, entry, 'net');
      }, (err) => {
        push(net, { id, kind: 'fetch', method, url, ts, status: 0, duration: performance.now() - t0,
          requestHeaders: reqHeaders, requestBody: reqBody, error: String((err && err.message) || err).slice(0, 300) }, 'net');
      }).finally(() => { inflight = Math.max(0, inflight - 1); lastActivity = Date.now(); });
      return p;
    };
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
            id, kind: 'xhr', method: m.method, url: m.url, ts, status: xhr.status, statusText: xhr.statusText,
            duration: performance.now() - t0, requestHeaders: redactHeaders(m.headers),
            responseHeaders: redactHeaders(resHeaders), requestBody: reqBody,
          };
          if (xhr.status === 0) entry.error = 'network error, abort or CORS';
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
        push(con, { level, text: text.slice(0, MAX_ARG), ts: Date.now() }, 'con');
      }
      return orig.apply(this, arguments);
    };
  }
  window.addEventListener('error', (e) => {
    if (!enabled || !e || e.target !== window) return;
    push(con, { level: 'error', kind: 'uncaught', text: String(e.message || 'error').slice(0, MAX_ARG),
      source: String(e.filename || '').slice(0, 500), line: e.lineno || 0, column: e.colno || 0,
      stack: e.error && e.error.stack ? String(e.error.stack).slice(0, MAX_ARG) : null, ts: Date.now() }, 'con');
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    if (!enabled) return;
    push(con, { level: 'error', kind: 'unhandledrejection', text: fmt(e && e.reason).slice(0, MAX_ARG), ts: Date.now() }, 'con');
  });

  const api = Object.freeze({
    drain() {
      const out = { net, con, droppedNet, droppedCon, inflight, lastActivityMsAgo: Date.now() - lastActivity, enabled };
      net = []; con = []; droppedNet = 0; droppedCon = 0; bodyBytes = 0;
      return JSON.stringify(out);
    },
    configure(c) {
      enabled = !(c && c.enabled === false);
      bodies = !!(c && c.bodies);
      if (!enabled) { net = []; con = []; bodyBytes = 0; }
    },
  });
  try { Object.defineProperty(window, KEY, { value: api, enumerable: false, configurable: false, writable: false }); } catch (_) {}
})();
