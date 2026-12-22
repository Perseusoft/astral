/*astral-devmcp:agent*/
// Astral Developer mode — the agent library.
//
// Runs in an ISOLATED WKContentWorld ("astral-devmcp"), never in the page's
// world: the page shares the DOM with this code but not a single JS global, so
// it cannot see `__astralDev`, cannot replace the functions below, and cannot
// read the ref table. Installed two ways, both idempotent:
//
//   * as a WKUserScript (document start, main frame) so resource timing is
//     observed from the first request of every document, and
//   * prepended to every call Rust makes through callAsyncJavaScript, so a
//     document that was already loaded when Developer mode was turned on gets
//     the library on first use.
//
// Every entry point returns a JSON *string*. Rust parses it and treats every
// field as untrusted page-derived data (the DOM is the page's), validating and
// clamping it before it reaches an agent.
//
// Nothing here reads cookies, storage, or the value of a password field, and
// the storage/cookie getters of this world are replaced with throwing ones so
// the opt-in `evaluate` tool cannot reach them either (best effort: see
// `neuter`). `checkField` compares a field with what was just typed into it
// *inside* this world and returns only a boolean and a length, so native
// typing into a password field can be verified without its value leaving.
//
// Refs (`e12`) belong to the DOCUMENT, not to an MCP session: this library is
// one instance per document, so every session sees the same ref table. A ref
// is issued the first time an element is shown in a snapshot (or returned by
// `find`/an action) and stays bound to that element until it leaves the DOM or
// the document is replaced. Full snapshots never renumber.
//
// The tree pipeline is collect (DOM → plain nodes) → onlyInteractive → shape
// (collapse/compact) → serialize (lines, char cap, lazy ref issue). The last
// three are pure functions over plain objects and are unit-tested under Node
// (tests/js/agent_transforms.test.mjs) through the `__test` export, which
// exists only when the test harness sets `__ASTRAL_DEVMCP_TEST__` in this
// world before loading — a page cannot set globals here.
if (!globalThis.__astralDev) {
  globalThis.__astralDev = (function () {
    'use strict';

    // ── Limits ──────────────────────────────────────────────────────────────
    const MAX_NAME = 120;
    const MAX_VALUE = 200;
    const MAX_TEXT = 300;
    const MAX_MERGED_TEXT = 600;
    const MAX_URL = 300;
    const MAX_DOM_DEPTH = 256;
    const DEFAULT_MAX_CHARS = 40000;
    const HARD_MAX_CHARS = 200000;
    const MAX_HTML = 5 * 1024 * 1024;
    const MAX_RESOURCES = 1000;
    const MAX_WALK = 40000;
    const MAX_FIND = 50;

    // One id per document (this library is re-created by every document). Rust
    // compares it before and after an action to tell a navigation from none.
    const DOC_ID = (function () {
      try {
        const a = new Uint32Array(2);
        crypto.getRandomValues(a);
        return a[0].toString(36) + a[1].toString(36);
      } catch (_) {
        return String(Math.random()).slice(2, 14);
      }
    })();

    // ── Storage/cookie neutering (this world only) ───────────────────────────
    // Same-origin frames are separate realms with their own prototypes, so
    // the block is applied to each frame's realm as this world first reaches
    // it through `contentDocument`/`contentWindow`. Best effort, and said so in
    // the `evaluate` tool's description: `window.frames[i]` and
    // `window.open()` are not intercepted. `evaluate` is off by default.
    function neuterRealm(win) {
      const deny = (what) => ({
        configurable: false,
        get() { throw new Error(what + ' is not available to the Astral developer agent'); },
        set() { throw new Error(what + ' is not available to the Astral developer agent'); },
      });
      const tryDefine = (obj, prop, what) => {
        try { Object.defineProperty(obj, prop, deny(what)); } catch (_) { /* not configurable here */ }
      };
      try {
        tryDefine(win.Document.prototype, 'cookie', 'document.cookie');
        for (const p of ['localStorage', 'sessionStorage', 'indexedDB', 'cookieStore', 'caches']) {
          tryDefine(win, p, p);
          try { tryDefine(win.Window.prototype, p, p); } catch (_) {}
        }
      } catch (_) {}
      for (const Ctor of [win.HTMLIFrameElement, win.HTMLFrameElement]) {
        if (!Ctor) continue;
        for (const prop of ['contentDocument', 'contentWindow']) {
          try {
            const d = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
            if (!d || !d.get || !d.configurable) continue;
            const orig = d.get;
            Object.defineProperty(Ctor.prototype, prop, {
              configurable: false,
              get() {
                const v = orig.call(this);
                try {
                  const w = v && (prop === 'contentWindow' ? v : v.defaultView);
                  if (w && w !== win && !seen.has(w)) { seen.add(w); neuterRealm(w); }
                } catch (_) {}
                return v;
              },
            });
          } catch (_) {}
        }
      }
    }
    const seen = new WeakSet();
    function neuter() { seen.add(window); neuterRealm(window); }
    neuter();

    // ── Requests the agent makes (#149) ─────────────────────────────────────
    // `evaluate` (and run_script's evaluate, and `fromEval`) run in THIS world,
    // which has its own `fetch` and XMLHttpRequest, so the page-world capture
    // (capture.js) never sees a request made from here. These wrappers record
    // it, and `drainResources` hands the records to Rust next to the resource
    // timing. Only code this library runs can reach them: the page has no access
    // to this world, so everything recorded here is the agent's own, and the
    // entries are marked `initiator: "agent"` by Rust to tell them from the
    // page's. The records are raw: Rust redacts headers, URLs and bodies exactly
    // as it does the page's (capture.rs `parse_net`), and nothing here is ever
    // sent to the page.
    const MAX_AGENT_NET = 200;
    const MAX_AGENT_BODY = 64 * 1024;
    const MAX_AGENT_HEADERS = 64;
    const AGENT_BODY_BUDGET = 4 * 1024 * 1024;
    const AGENT_TEXTY = /^(text\/|application\/(json|[\w.+-]*\+json|xml|[\w.+-]*\+xml|javascript|x-www-form-urlencoded|graphql))/i;
    const agentNet = [];
    let droppedAgentNet = 0;
    let agentBodyBytes = 0;
    function agentRecord(entry) {
      for (const f of ['requestBody', 'responseBody']) {
        const b = entry[f];
        if (typeof b !== 'string') continue;
        if (agentBodyBytes + b.length > AGENT_BODY_BUDGET) { entry[f] = null; entry[f === 'requestBody' ? 'requestBodyNote' : 'responseBodyNote'] = 'body budget exhausted until the next drain'; }
        else agentBodyBytes += b.length;
      }
      if (agentNet.length >= MAX_AGENT_NET) { agentNet.shift(); droppedAgentNet++; }
      agentNet.push(entry);
    }
    function agentPairs(h) {
      try {
        if (!h) return [];
        if (typeof Headers === 'function' && h instanceof Headers) return Array.from(h.entries()).slice(0, MAX_AGENT_HEADERS);
        if (Array.isArray(h)) return h.slice(0, MAX_AGENT_HEADERS).map((p) => [String(p[0]), String(p[1])]);
        if (typeof h === 'object') return Object.keys(h).slice(0, MAX_AGENT_HEADERS).map((k) => [k, String(h[k])]);
      } catch (_) {}
      return [];
    }
    function agentUrl(u) { try { return new URL(String(u), location.href).href; } catch (_) { return String(u).slice(0, 2048); } }
    function agentRequestBody(b) {
      if (b == null) return null;
      if (typeof b === 'string') return b.slice(0, MAX_AGENT_BODY);
      if (typeof URLSearchParams === 'function' && b instanceof URLSearchParams) return b.toString().slice(0, MAX_AGENT_BODY);
      return '[non-text body]';
    }
    async function agentReadBody(res) {
      const type = res.headers.get('content-type') || '';
      if (!AGENT_TEXTY.test(type)) return { body: null, note: type ? 'non-text (' + type.slice(0, 60) + ')' : 'no content-type' };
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
          if (out.length >= MAX_AGENT_BODY) { out = out.slice(0, MAX_AGENT_BODY); truncated = true; break; }
        }
      } finally { try { reader.cancel(); } catch (_) {} }
      return { body: out, truncated };
    }
    const nativeFetch = typeof window.fetch === 'function' ? window.fetch : null;
    if (nativeFetch) {
      try {
        window.fetch = function (input, init) {
          const t0 = performance.now();
          const ts = Date.now();
          let method = 'GET';
          let url = '';
          let reqHeaders = [];
          let reqBody = null;
          try {
            const isReq = typeof Request === 'function' && input instanceof Request;
            url = agentUrl(isReq ? input.url : input);
            method = String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase();
            reqHeaders = agentPairs((init && init.headers) || (isReq && input.headers));
            reqBody = agentRequestBody(init && init.body);
          } catch (_) {}
          const p = nativeFetch.apply(this, arguments);
          p.then(async (res) => {
            const entry = {
              kind: 'fetch', method, url, ts, status: res.status, statusText: res.statusText, duration: performance.now() - t0,
              requestHeaders: reqHeaders, responseHeaders: agentPairs(res.headers), requestBody: reqBody,
            };
            try { const r = await agentReadBody(res.clone()); entry.responseBody = r.body; entry.responseBodyNote = r.note || null; entry.responseBodyTruncated = !!r.truncated; }
            catch (_) { entry.responseBodyNote = 'unreadable'; }
            agentRecord(entry);
          }, (err) => {
            agentRecord({
              kind: 'fetch', method, url, ts, status: 0, duration: performance.now() - t0, requestHeaders: reqHeaders, requestBody: reqBody,
              error: String((err && err.message) || err).slice(0, 300),
            });
          });
          return p;
        };
      } catch (_) {}
    }
    const AgentXHR = window.XMLHttpRequest;
    if (AgentXHR && AgentXHR.prototype) {
      try {
        const meta = new WeakMap();
        const oOpen = AgentXHR.prototype.open;
        const oSet = AgentXHR.prototype.setRequestHeader;
        const oSend = AgentXHR.prototype.send;
        AgentXHR.prototype.open = function (method, url) {
          try { meta.set(this, { method: String(method || 'GET').toUpperCase(), url: agentUrl(url), headers: [] }); } catch (_) {}
          return oOpen.apply(this, arguments);
        };
        AgentXHR.prototype.setRequestHeader = function (k, v) {
          const m = meta.get(this);
          if (m && m.headers.length < MAX_AGENT_HEADERS) m.headers.push([String(k), String(v)]);
          return oSet.apply(this, arguments);
        };
        AgentXHR.prototype.send = function (body) {
          const m = meta.get(this);
          if (m) {
            const t0 = performance.now();
            const ts = Date.now();
            const reqBody = agentRequestBody(body);
            const xhr = this;
            let ended = null;
            xhr.addEventListener('abort', function () { ended = 'abort'; });
            xhr.addEventListener('timeout', function () { ended = 'timeout'; });
            xhr.addEventListener('error', function () { ended = 'error'; });
            xhr.addEventListener('loadend', function () {
              const resHeaders = [];
              try {
                for (const line of String(xhr.getAllResponseHeaders() || '').trim().split(/[\r\n]+/)) {
                  const i = line.indexOf(':');
                  if (i > 0 && resHeaders.length < MAX_AGENT_HEADERS) resHeaders.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
                }
              } catch (_) {}
              const entry = {
                kind: 'xhr', method: m.method, url: m.url, ts, status: xhr.status, statusText: xhr.statusText,
                duration: performance.now() - t0, requestHeaders: m.headers, responseHeaders: resHeaders, requestBody: reqBody,
              };
              if (xhr.status === 0) entry.error = ended === 'abort' ? 'canceled' : ended === 'timeout' ? 'timeout' : 'network error, abort or CORS';
              try {
                const type = xhr.getResponseHeader('content-type') || '';
                if ((xhr.responseType === '' || xhr.responseType === 'text') && AGENT_TEXTY.test(type)) {
                  const t = String(xhr.responseText || '');
                  entry.responseBody = t.slice(0, MAX_AGENT_BODY);
                  entry.responseBodyTruncated = t.length > MAX_AGENT_BODY;
                } else if (xhr.responseType === 'json') {
                  const t = JSON.stringify(xhr.response);
                  entry.responseBody = (t || '').slice(0, MAX_AGENT_BODY);
                  entry.responseBodyTruncated = !!t && t.length > MAX_AGENT_BODY;
                } else entry.responseBodyNote = 'non-text (' + (type || xhr.responseType || 'unknown').slice(0, 60) + ')';
              } catch (_) { entry.responseBodyNote = 'unreadable'; }
              agentRecord(entry);
            });
          }
          return oSend.apply(this, arguments);
        };
      } catch (_) {}
    }

    // ── Resource timing ─────────────────────────────────────────────────────
    // PerformanceObserver from this world observes the document's own timeline
    // (measured: see crates/astral-mcp/tests/fixtures/webkit_harness.swift). Entries
    // are buffered here and drained by Rust.
    const resources = [];
    let droppedResources = 0;
    // Per initiatorType: what this document loaded (for the perf summary,
    // independent of the drain above). Cross-origin entries without
    // Timing-Allow-Origin report zero sizes: counted as `restricted`.
    const perfRes = Object.create(null);
    let perfResTypes = 0;
    function perfResource(e, timed) {
      let t = String(e.initiatorType || 'other').slice(0, 32);
      if (!perfRes[t]) {
        if (perfResTypes >= 30) t = 'other';
        if (!perfRes[t]) { perfRes[t] = { count: 0, transfer: 0, decoded: 0, restricted: 0 }; perfResTypes++; }
      }
      const r = perfRes[t];
      r.count++;
      r.transfer += Number(e.transferSize) || 0;
      r.decoded += Number(e.decodedBodySize) || 0;
      if (!timed && !(e.transferSize > 0) && !(e.decodedBodySize > 0)) r.restricted++;
    }
    let lastResourceAt = Date.now();
    function pushResource(e, docDuration) {
      lastResourceAt = Date.now();
      if (resources.length >= MAX_RESOURCES) { resources.shift(); droppedResources++; }
      const timed = e.requestStart > 0 || e.responseStart > e.startTime;
      const ph = (a, b) => (timed && a > 0 && b >= a) ? b - a : 0;
      if (docDuration === undefined) perfResource(e, timed);
      resources.push({
        url: String(e.name),
        initiatorType: String(e.initiatorType || ''),
        startTime: e.startTime,
        duration: docDuration === undefined ? e.duration : docDuration,
        dns: ph(e.domainLookupStart, e.domainLookupEnd),
        connect: ph(e.connectStart, e.connectEnd),
        tls: (timed && e.secureConnectionStart > 0) ? Math.max(0, e.connectEnd - e.secureConnectionStart) : 0,
        ttfb: ph(e.requestStart, e.responseStart),
        download: ph(e.responseStart, e.responseEnd),
        // Waiting before the network: fetchStart → DNS (cache, queueing)
        // and connection ready → request sent (stalled).
        queue: ph(e.fetchStart, e.domainLookupStart) + ph(e.connectEnd || e.domainLookupEnd, e.requestStart),
        transferSize: e.transferSize || 0,
        encodedBodySize: e.encodedBodySize || 0,
        decodedBodySize: e.decodedBodySize || 0,
        nextHopProtocol: String(e.nextHopProtocol || ''),
        responseStatus: typeof e.responseStatus === 'number' ? e.responseStatus : 0,
        detailedTiming: timed,
        ts: Math.round(performance.timeOrigin + e.startTime),
      });
    }
    // Measured: `buffered: true` delivers the backlog *asynchronously*, so a
    // library installed into an already-loaded document would answer its
    // first drain with nothing. The backlog is read synchronously instead and
    // the observer only takes what comes after — no gap (this is one
    // synchronous block) and no duplicates.
    try { for (const e of performance.getEntriesByType('resource')) pushResource(e); } catch (_) {}
    try {
      const po = new PerformanceObserver((list) => { for (const e of list.getEntries()) pushResource(e); });
      po.observe({ type: 'resource' });
    } catch (_) { /* no observer: only the backlog above */ }
    // The document request itself (initiatorType `navigation`), once its
    // response is complete. Its duration is the request's (startTime to
    // responseEnd), not the page load's. Rust keeps it out of the agent's
    // `network_requests` and shows it in the user's DevTools drawer.
    let documentPushed = false;
    function pushDocument() {
      if (documentPushed) return;
      try {
        const n = performance.getEntriesByType('navigation')[0];
        if (!n || !(n.responseEnd > 0)) return;
        documentPushed = true;
        pushResource(n, Math.max(0, n.responseEnd - n.startTime));
      } catch (_) {}
    }
    try {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pushDocument, { once: true });
      else pushDocument();
      window.addEventListener('load', () => setTimeout(pushDocument, 0), { once: true });
    } catch (_) {}

    // ── Page performance (#33) ──────────────────────────────────────────────
    // Load and render timing of this document, from this world (the page
    // cannot see, call or fake any of it; the timeline is the document's
    // own). Everything is feature-detected through
    // PerformanceObserver.supportedEntryTypes — never assumed: WebKit on
    // macOS 27 lists event, first-input, largest-contentful-paint, mark,
    // measure, navigation, paint and resource, and has no layout-shift (CLS),
    // longtask or performance.memory. Rust turns a missing type into an
    // explicit `unsupported`, never into 0.
    //
    // The snapshot is sent with the resource drain whenever it changed:
    // first while loading, again as LCP/INP/CLS evolve and at load, and once
    // more marked `final` on pagehide or when the page is hidden (what Rust
    // drains before the document goes is the last word).
    const PERF_TYPES = (function () {
      try { return Array.from(PerformanceObserver.supportedEntryTypes || []).map(String).slice(0, 40); } catch (_) { return []; }
    })();
    const perfHas = (t) => PERF_TYPES.indexOf(t) >= 0;
    const perf = {
      phase: 'loading', fp: null, fcp: null, lcp: null, lcpEl: null, lcpDone: false,
      cls: 0, clsCur: 0, clsFirst: 0, clsLast: 0,
      inpTop: [], inpIds: new Set(), inpCount: 0,
      lt: { count: 0, total: 0, max: 0, blocking: 0 },
      sent: '',
    };
    // INP: the interaction at the 98th percentile — with n interactions, the
    // floor(n/50)-th longest (the web-vitals approximation, keeping the 10
    // longest). Pure, for the Node tests.
    function inpAdd(st, id, duration) {
      const hit = st.inpTop.find((x) => x.id === id);
      if (hit) { hit.d = Math.max(hit.d, duration); }
      else {
        if (!st.inpIds.has(id)) { if (st.inpIds.size < 10000) st.inpIds.add(id); st.inpCount++; }
        st.inpTop.push({ id, d: duration });
      }
      st.inpTop.sort((a, b) => b.d - a.d);
      if (st.inpTop.length > 10) st.inpTop.length = 10;
    }
    function inpValue(st) {
      if (!st.inpTop.length) return null;
      return st.inpTop[Math.min(st.inpTop.length - 1, Math.floor(st.inpCount / 50))].d;
    }
    // CLS: the largest session window (shifts < 1 s apart, window ≤ 5 s),
    // shifts right after input excluded. Pure, for the Node tests.
    function clsAdd(st, value, startTime, hadRecentInput) {
      if (hadRecentInput) return;
      if (st.clsCur && startTime - st.clsLast < 1000 && startTime - st.clsFirst < 5000) { st.clsCur += value; }
      else { st.clsCur = value; st.clsFirst = startTime; }
      st.clsLast = startTime;
      if (st.clsCur > st.cls) st.cls = st.clsCur;
    }
    function perfObserve(type, fn, extra) {
      if (!perfHas(type)) return;
      try {
        const po = new PerformanceObserver((list) => { for (const e of list.getEntries()) { try { fn(e); } catch (_) {} } });
        po.observe(Object.assign({ type, buffered: true }, extra || {}));
      } catch (_) {}
    }
    function onPaint(e) {
      if (e.name === 'first-paint' && perf.fp == null) perf.fp = e.startTime;
      if (e.name === 'first-contentful-paint' && perf.fcp == null) perf.fcp = e.startTime;
    }
    try { for (const e of performance.getEntriesByType('paint')) onPaint(e); } catch (_) {}
    perfObserve('paint', onPaint);
    perfObserve('largest-contentful-paint', (e) => {
      if (perf.lcpDone) return;
      perf.lcp = e.startTime || e.renderTime || e.loadTime || 0;
      let el = '';
      try { el = e.element ? String(e.element.tagName || '').toLowerCase() : ''; } catch (_) {}
      const u = e.url ? String(e.url).slice(0, 2048) : '';
      perf.lcpEl = (el + (u ? ' ' + u : '')).trim() || null;
    });
    perfObserve('layout-shift', (e) => clsAdd(perf, Number(e.value) || 0, e.startTime, !!e.hadRecentInput));
    const onEvent = (e) => { if (e.interactionId) inpAdd(perf, e.interactionId, e.duration); };
    perfObserve('event', onEvent, { durationThreshold: 40 });
    perfObserve('first-input', onEvent);
    perfObserve('longtask', (e) => {
      const d = Number(e.duration) || 0;
      perf.lt.count++; perf.lt.total += d; perf.lt.max = Math.max(perf.lt.max, d); perf.lt.blocking += Math.max(0, d - 50);
    });
    // LCP stops at the first input (as browsers report it).
    try {
      const stopLcp = () => { perf.lcpDone = true; };
      for (const t of ['keydown', 'pointerdown', 'mousedown']) window.addEventListener(t, stopLcp, { capture: true, once: true });
    } catch (_) {}
    try {
      window.addEventListener('pagehide', () => { perf.phase = 'final'; }, { capture: true });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') perf.phase = 'final'; }, { capture: true });
    } catch (_) {}
    function perfNav() {
      let n = null;
      try { n = performance.getEntriesByType('navigation')[0] || null; } catch (_) {}
      if (!n) return null;
      const d = (a, b) => (a > 0 && b >= a) ? b - a : null;
      const at = (v) => (v > 0 ? v : null);
      return {
        type: String(n.type || ''),
        redirect: d(n.redirectStart, n.redirectEnd),
        dns: d(n.domainLookupStart, n.domainLookupEnd),
        connect: d(n.connectStart, n.connectEnd),
        tls: n.secureConnectionStart > 0 ? d(n.secureConnectionStart, n.connectEnd) : null,
        wait: d(n.requestStart, n.responseStart),
        ttfb: at(n.responseStart),
        download: d(n.responseStart, n.responseEnd),
        domInteractive: at(n.domInteractive),
        dcl: at(n.domContentLoadedEventEnd),
        load: at(n.loadEventEnd),
        transfer: Number(n.transferSize) || 0,
        encoded: Number(n.encodedBodySize) || 0,
        decoded: Number(n.decodedBodySize) || 0,
        protocol: String(n.nextHopProtocol || '').slice(0, 16),
      };
    }
    function perfSnapshot() {
      const nav = perfNav();
      if (perf.phase === 'loading' && nav && nav.load != null) perf.phase = 'loaded';
      let mem = null;
      try {
        const m = performance.memory;
        if (m && typeof m.usedJSHeapSize === 'number') {
          const mb = (v) => Math.round((Number(v) || 0) / 1048576) * 1048576;
          mem = { used: mb(m.usedJSHeapSize), total: mb(m.totalJSHeapSize), limit: mb(m.jsHeapSizeLimit) };
        }
      } catch (_) {}
      let url = '';
      try { url = String(location.href).slice(0, 2048); } catch (_) {}
      return {
        doc: DOC_ID, url, timeOrigin: Math.round(Number(performance.timeOrigin) || 0), phase: perf.phase, types: PERF_TYPES,
        nav, fp: perf.fp, fcp: perf.fcp, lcp: perf.lcp, lcpEl: perf.lcpEl,
        cls: perfHas('layout-shift') ? perf.cls : null,
        inp: inpValue(perf), interactions: perf.inpCount,
        longTasks: perfHas('longtask') ? perf.lt : null,
        res: perfRes, mem,
      };
    }
    // The snapshot when it changed since the last drain, else null.
    function perfDrain() {
      try {
        const s = perfSnapshot();
        const j = JSON.stringify(s);
        if (j === perf.sent) return null;
        perf.sent = j;
        return s;
      } catch (_) { return null; }
    }

    // ── Input probe ─────────────────────────────────────────────────────────
    // Rust delivers native (trusted) input from outside the page; this records
    // what actually arrived, so a native click that hit nothing can fall back
    // to a synthetic one instead of silently doing nothing. Capture-phase
    // listeners on the window, registered at document start, run before any
    // listener the page adds.
    const PROBED = ['pointerdown', 'mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'beforeinput', 'input'];
    let probe = null;
    const probedWindows = new WeakSet();
    function listenOn(win) {
      if (!win || probedWindows.has(win)) return;
      probedWindows.add(win);
      for (const t of PROBED) {
        try {
          win.addEventListener(t, (e) => {
            if (!probe || probe.events.length >= 64) return;
            let onTarget = false;
            try { onTarget = !!probe.el && typeof e.composedPath === 'function' && e.composedPath().includes(probe.el); } catch (_) {}
            probe.events.push({ type: e.type, trusted: e.isTrusted, onTarget });
          }, true);
        } catch (_) {}
      }
    }
    try { listenOn(window); } catch (_) {}
    function armProbe(el) {
      probe = { el: el || null, events: [], at: Date.now() };
      try { if (el && el.ownerDocument && el.ownerDocument.defaultView !== window) listenOn(el.ownerDocument.defaultView); } catch (_) {}
    }
    function probeResult() {
      const ev = probe ? probe.events : [];
      const has = (type, onTarget) => ev.some((e) => e.type === type && e.trusted && (!onTarget || e.onTarget));
      return {
        doc: DOC_ID,
        armed: !!probe,
        trustedMouseDown: has('mousedown', false) || has('pointerdown', false),
        trustedClick: has('click', false),
        clickOnTarget: has('click', true),
        trustedKeyDown: has('keydown', false),
        trustedInput: has('input', false) || has('beforeinput', false),
        untrusted: ev.filter((e) => !e.trusted).length,
      };
    }

    // ── Text helpers ────────────────────────────────────────────────────────
    function clean(s, max) {
      s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
      return s.length > max ? s.slice(0, max - 1) + '…' : s;
    }
    function q(s) { return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
    // FNV-1a, 32 bit, over UTF-16 code units: a short stable hash of a text.
    function fnv1a(s) {
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return ('0000000' + h.toString(16)).slice(-8);
    }
    function matchText(actual, want, exact) {
      const a = clean(actual, 100000);
      const w = clean(want, 100000);
      if (exact) return a === w;
      return a.toLowerCase().includes(w.toLowerCase());
    }

    // ── Visibility ──────────────────────────────────────────────────────────
    // `soft`: ignore aria-hidden and inert (what a modal sets on the page under
    // it) and judge only what CSS hides.
    function isHidden(el, soft) {
      if (!soft && el.getAttribute('aria-hidden') === 'true') return true;
      if (!soft && el.hasAttribute('inert')) return true;
      if (typeof el.checkVisibility === 'function') {
        // `display: contents` elements report invisible but their children
        // render; let the children decide.
        const st = getComputedStyle(el);
        if (st.display === 'contents') return false;
        return !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
      }
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return true;
      return false;
    }
    // Visible to a user: nothing above hides it and it has a box.
    function isVisible(el) {
      if (!el || !el.isConnected) return false;
      if (el.closest('[aria-hidden="true"],[inert]')) return false;
      if (typeof el.checkVisibility === 'function') {
        const st = getComputedStyle(el);
        if (st.display !== 'contents' && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) return false;
      } else if (isHidden(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0 || el.getClientRects().length > 0;
    }

    // ── Roles ───────────────────────────────────────────────────────────────
    const SENSITIVE_AUTOCOMPLETE = /\b(cc-|one-time-code|current-password|new-password)/i;
    function isPassword(el) {
      return el instanceof HTMLInputElement && (el.type === 'password');
    }
    function isSensitive(el) {
      if (isPassword(el)) return true;
      const ac = el.getAttribute && el.getAttribute('autocomplete');
      return !!(ac && SENSITIVE_AUTOCOMPLETE.test(ac));
    }

    // Layout tables (the whole of HN, mail clients, old CMSs) are not tables
    // to a reader: browsers expose them as plain groups. Roughly WebKit's
    // heuristic, minus the size/border guesses: a table is DATA only when its
    // author said so — an explicit table role, a caption/thead/tfoot/colgroup,
    // a summary or label, or header cells.
    const dataTableMemo = new WeakMap();
    function isDataTable(t) {
      if (!t) return false;
      if (dataTableMemo.has(t)) return dataTableMemo.get(t);
      let r = false;
      const role = (t.getAttribute('role') || '').trim().split(/\s+/)[0];
      if (role === 'presentation' || role === 'none') r = false;
      else if (role === 'table' || role === 'grid' || role === 'treegrid') r = true;
      else if (t.querySelector(':scope > caption, :scope > thead, :scope > tfoot, :scope > colgroup')) r = true;
      else if (t.hasAttribute('summary') || t.hasAttribute('aria-label') || t.hasAttribute('aria-labelledby')) r = true;
      else {
        try {
          r = Array.from(t.rows || []).some((row) => Array.from(row.cells || []).some((c) => c.localName === 'th' || c.hasAttribute('scope') || c.hasAttribute('headers')));
        } catch (_) { r = false; }
      }
      dataTableMemo.set(t, r);
      return r;
    }
    function implicitRole(el) {
      const tag = el.localName;
      switch (tag) {
        case 'a': case 'area': return el.hasAttribute('href') ? 'link' : null;
        case 'button': return 'button';
        case 'summary': return 'button';
        case 'select': return (el.multiple || el.size > 1) ? 'listbox' : 'combobox';
        case 'option': return 'option';
        case 'textarea': return 'textbox';
        case 'img': return (el.getAttribute('alt') === '') ? null : 'img';
        case 'svg': return el.getAttribute('aria-label') ? 'img' : null;
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
        case 'nav': return 'navigation';
        case 'main': return 'main';
        case 'header': return el.closest('article,aside,main,nav,section') ? null : 'banner';
        case 'footer': return el.closest('article,aside,main,nav,section') ? null : 'contentinfo';
        case 'aside': return 'complementary';
        case 'form': return 'form';
        case 'section': return (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) ? 'region' : null;
        case 'article': return 'article';
        case 'ul': case 'ol': case 'menu': return 'list';
        case 'li': return 'listitem';
        case 'dialog': return 'dialog';
        case 'table': return isDataTable(el) ? 'table' : null;
        case 'thead': case 'tbody': case 'tfoot': return null;
        case 'tr': return isDataTable(el.closest('table')) ? 'row' : null;
        case 'td': return isDataTable(el.closest('table')) ? 'cell' : null;
        case 'th': return isDataTable(el.closest('table')) ? 'columnheader' : null;
        case 'details': return 'group';
        case 'fieldset': return 'group';
        case 'progress': return 'progressbar';
        case 'meter': return 'meter';
        case 'iframe': case 'frame': return 'iframe';
        case 'video': return 'video';
        case 'audio': return 'audio';
        case 'p': return 'paragraph';
        case 'hr': return 'separator';
        case 'label': return null;
        case 'input': {
          const t = (el.type || 'text').toLowerCase();
          switch (t) {
            case 'hidden': return null;
            case 'button': case 'submit': case 'reset': case 'image': return 'button';
            case 'checkbox': return el.getAttribute('role') === 'switch' ? 'switch' : 'checkbox';
            case 'radio': return 'radio';
            case 'range': return 'slider';
            case 'number': return 'spinbutton';
            case 'search': return 'searchbox';
            case 'file': return 'button';
            default: return 'textbox';
          }
        }
        default: return null;
      }
    }
    function roleOf(el) {
      const explicit = (el.getAttribute('role') || '').trim().split(/\s+/)[0];
      if (explicit && explicit !== 'none' && explicit !== 'presentation') return explicit;
      if (explicit === 'none' || explicit === 'presentation') return null;
      return implicitRole(el);
    }
    const NAME_FROM_CONTENT = new Set(['link', 'button', 'heading', 'tab', 'menuitem', 'menuitemcheckbox',
      'menuitemradio', 'option', 'cell', 'gridcell', 'columnheader', 'rowheader', 'checkbox', 'radio', 'switch',
      'treeitem', 'tooltip', 'summary']);
    const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
      'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox',
      'menuitemradio', 'treeitem']);
    const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link']);

    function textOf(node, depth) {
      if (depth > 12) return '';
      let out = '';
      for (const c of node.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1) {
          if (isHidden(c)) continue;
          if (c.localName === 'img') out += ' ' + (c.getAttribute('alt') || '');
          else if (isPassword(c)) continue;
          else {
            // accname: a child with no text contributes its label or tooltip
            // (HN's vote arrow is <a><div title="upvote"></div></a>).
            const inner = textOf(c, depth + 1);
            out += ' ' + (inner.trim() ? inner : (c.getAttribute('aria-label') || c.getAttribute('title') || ''));
          }
        }
        if (out.length > MAX_NAME * 4) break;
      }
      return out;
    }
    function byIds(el, attr) {
      const ids = (el.getAttribute(attr) || '').trim();
      if (!ids) return '';
      const root = el.getRootNode();
      return ids.split(/\s+/).map((id) => {
        const t = root.getElementById ? root.getElementById(id) : document.getElementById(id);
        return t ? textOf(t, 0) : '';
      }).join(' ');
    }
    function nameOf(el, role) {
      let n = byIds(el, 'aria-labelledby');
      if (!n) n = el.getAttribute('aria-label') || '';
      if (!n && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
        if (el.labels && el.labels.length) n = Array.from(el.labels).map((l) => textOf(l, 0)).join(' ');
        if (!n && el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type)) n = el.value || el.type;
        if (!n) n = el.getAttribute('placeholder') || '';
      }
      if (!n && (el.localName === 'img' || el.localName === 'area')) n = el.getAttribute('alt') || '';
      if (!n && el.localName === 'iframe') n = el.getAttribute('title') || '';
      if (!n && el.localName === 'fieldset') { const lg = el.querySelector(':scope > legend'); if (lg) n = textOf(lg, 0); }
      if (!n && el.localName === 'table') { const cp = el.querySelector(':scope > caption'); if (cp) n = textOf(cp, 0); }
      if (!n && role && NAME_FROM_CONTENT.has(role)) n = textOf(el, 0);
      if (!n) n = el.getAttribute('title') || '';
      return clean(n, MAX_NAME);
    }

    // ── Refs ────────────────────────────────────────────────────────────────
    // Never reset: see the header. `nextRef` only grows within a document.
    const refs = new Map();       // ref -> WeakRef<Element>
    let refOf = new WeakMap();    // Element -> ref
    let nextRef = 1;
    function refFor(el) {
      let r = refOf.get(el);
      if (!r) {
        r = 'e' + (nextRef++);
        refOf.set(el, r);
        refs.set(r, new WeakRef(el));
        if (refs.size > 60000) {
          for (const [k, w] of refs) { const e = w.deref(); if (!e || !e.isConnected) refs.delete(k); }
        }
      }
      return r;
    }
    function resolve(ref) {
      if (typeof ref !== 'string' || !/^e\d{1,7}$/.test(ref)) throw new Error('not a ref: ' + String(ref).slice(0, 20));
      const w = refs.get(ref);
      if (!w) {
        if (Number(ref.slice(1)) >= nextRef) {
          throw new Error('stale ref ' + ref + ': it was never issued in the document this tab shows now, so the page navigated or reloaded since the snapshot that showed it (refs belong to one document and are shared by every MCP session). Take a new snapshot.');
        }
        throw new Error('stale ref ' + ref + ': that element was removed from the page. Take a new snapshot, or use a {role, name} locator.');
      }
      const el = w.deref();
      if (!el || !el.isConnected) throw new Error('stale ref ' + ref + ': that element was removed from the page (it re-rendered). Take a new snapshot, or use a {role, name} locator.');
      return el;
    }
    const LIVE_REFS = {
      peek(n) { return refOf.get(n.el) || ('e' + nextRef); },
      commit(n) { return refFor(n.el); },
    };

    function clickable(el, role) {
      if (role && INTERACTIVE.has(role)) return true;
      if (el.hasAttribute('onclick') || el.isContentEditable) return true;
      const ti = el.getAttribute('tabindex');
      if (ti !== null && Number(ti) >= 0) return true;
      return false;
    }
    function looksClickable(el) {
      try {
        if (getComputedStyle(el).cursor !== 'pointer') return false;
        const p = el.parentElement;
        return !(p && getComputedStyle(p).cursor === 'pointer');
      } catch (_) { return false; }
    }

    function states(el, role) {
      const s = [];
      const a = (n) => el.getAttribute(n);
      if (el.disabled || a('aria-disabled') === 'true') s.push('disabled');
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        if (el.indeterminate) s.push('checked=mixed'); else if (el.checked) s.push('checked');
      } else if (a('aria-checked') === 'true') s.push('checked');
      else if (a('aria-checked') === 'mixed') s.push('checked=mixed');
      if (a('aria-pressed') === 'true') s.push('pressed');
      if (a('aria-selected') === 'true' || (el instanceof HTMLOptionElement && el.selected)) s.push('selected');
      if (a('aria-expanded') === 'true' || (el.localName === 'details' && el.open)) s.push('expanded');
      else if (a('aria-expanded') === 'false') s.push('collapsed');
      if (el.required || a('aria-required') === 'true') s.push('required');
      if (el.readOnly || a('aria-readonly') === 'true') s.push('readonly');
      if (a('aria-invalid') === 'true') s.push('invalid');
      if (document.activeElement === el) s.push('focused');
      if (role === 'heading') {
        const m = /^h([1-6])$/.exec(el.localName);
        s.push('level=' + (a('aria-level') || (m ? m[1] : '2')));
      }
      return s;
    }
    function valueOf(el) {
      if (isSensitive(el)) return null;
      if (el instanceof HTMLInputElement) {
        const t = (el.type || 'text').toLowerCase();
        if (['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'hidden'].includes(t)) return null;
        return el.value;
      }
      if (el instanceof HTMLTextAreaElement) return el.value;
      if (el instanceof HTMLSelectElement) {
        return Array.from(el.selectedOptions).map((o) => clean(o.label || o.text, 60)).join(', ');
      }
      if (el.isContentEditable && el === document.activeElement) return textOf(el, 0);
      const vn = el.getAttribute('aria-valuenow');
      if (vn !== null) return el.getAttribute('aria-valuetext') || vn;
      return null;
    }

    // ── Collect: DOM → plain nodes ──────────────────────────────────────────
    // Node: { el, role, name, props[], attrs[], value, interactive, noRef, kids[] }
    // Text: { text }
    function domKids(node) {
      if (node.shadowRoot) return Array.from(node.shadowRoot.childNodes);
      if (node.localName === 'slot' && node.assignedNodes) {
        const a = node.assignedNodes({ flatten: true });
        if (a.length) return a;
      }
      return Array.from(node.childNodes);
    }
    function collect(dom, inNamed, d, out, st) {
      if (d > MAX_DOM_DEPTH) return;
      if (dom.nodeType === 3) {
        if (inNamed) return;
        const t = clean(dom.nodeValue, MAX_TEXT);
        if (t) out.push({ text: t });
        return;
      }
      if (dom.nodeType !== 1) return;
      const el = dom;
      const tag = el.localName;
      if (SKIP_TAGS.has(tag)) return;
      if (isHidden(el)) return;
      if (el instanceof HTMLInputElement && el.type === 'hidden') return;

      let role = roleOf(el);
      const isClick = clickable(el, role);
      if (!role && (isClick || looksClickable(el))) role = 'generic';
      if (role === 'paragraph') role = null; // paragraphs flatten into text

      if (!role) {
        for (const c of domKids(el)) collect(c, inNamed, d + 1, out, st);
        return;
      }

      const name = nameOf(el, role);
      const n = { el, role, name, props: states(el, role), attrs: [], value: null, interactive: role === 'generic' || isClick || INTERACTIVE.has(role), kids: [] };
      if (isPassword(el)) n.props.push('password');
      else if (isSensitive(el)) n.props.push('sensitive');
      if (role === 'generic' && !isClick) n.props.push('clickable');
      if (role === 'link') {
        const href = el.getAttribute('href') || '';
        if (href && !/^javascript:/i.test(href)) n.attrs.push('url=' + clean(href, MAX_URL));
      }
      const v = valueOf(el);
      if (v != null && v !== '' && role !== 'heading') n.value = clean(v, MAX_VALUE);

      if (tag === 'iframe' || tag === 'frame') {
        st.iframes++;
        let doc = null;
        try { doc = el.contentDocument; } catch (_) { doc = null; }
        if (!doc || !doc.documentElement) {
          st.opaqueIframes++;
          n.attrs.push('cross-origin: opaque');
          const src = el.getAttribute('src');
          if (src) n.attrs.push('src=' + clean(src, MAX_URL));
          out.push(n);
          return;
        }
        collect(doc.body || doc.documentElement, false, d + 1, n.kids, st);
        out.push(n);
        return;
      }

      if (tag === 'select') {
        // Options are listed so the agent can pick one by label.
        for (const o of el.options) {
          if (o.disabled && !o.selected) continue;
          const label = clean(o.label || o.text, MAX_NAME);
          n.kids.push({
            role: 'option', name: label, props: o.selected ? ['selected'] : [],
            attrs: o.value !== (o.label || o.text) ? ['value=' + clean(o.value, 80)] : [],
            value: null, interactive: true, noRef: true, kids: [],
          });
        }
        out.push(n);
        return;
      }

      const kids = domKids(el);
      const nameFromContent = NAME_FROM_CONTENT.has(role) && !!name;
      // Leaves that got their whole name from their content add nothing by
      // descending — unless an element hides inside.
      const hasElementKids = kids.some((k) => k.nodeType === 1);
      if (!hasElementKids && (nameFromContent || kids.every((k) => k.nodeType !== 1 && !clean(k.nodeValue || '', 1)))) {
        out.push(n);
        return;
      }
      for (const c of kids) collect(c, nameFromContent, d + 1, n.kids, st);
      out.push(n);
    }

    // ── Pure transforms (unit-tested under Node) ────────────────────────────
    // Unnamed wrappers that carry no meaning of their own. Hoisted when they
    // hold a single child; in compact mode, also the list/row/cell family and
    // dropped when empty.
    const WRAPPERS = new Set(['generic', 'group', 'rowgroup', 'none', 'presentation', 'section', 'div', 'span']);
    const WRAPPERS_COMPACT = new Set(['generic', 'group', 'rowgroup', 'none', 'presentation', 'section', 'div', 'span',
      'listitem', 'list', 'row', 'cell', 'gridcell', 'region', 'article']);
    // Kept in compact mode even with no name and nothing inside.
    const KEEP_EMPTY = new Set(['iframe', 'video', 'audio', 'progressbar', 'meter']);
    // Context kept around actionable elements in interactive mode.
    const CONTEXT_ROLES = new Set(['navigation', 'main', 'banner', 'contentinfo', 'form', 'dialog', 'alertdialog',
      'search', 'complementary', 'region', 'menu', 'menubar', 'tablist', 'toolbar', 'table', 'grid', 'iframe']);

    const PUNCT_ONLY = /^[\s|·•\-–—/\\()[\]{},.;:»«>]*$/;
    function mergeTexts(items) {
      const out = [];
      for (const it of items) {
        const last = out[out.length - 1];
        if (it.text != null && last && last.text != null) {
          out[out.length - 1] = { text: clean(last.text + ' ' + it.text, MAX_MERGED_TEXT) };
        } else out.push(it);
      }
      return out;
    }
    function isWrapper(n, compact) {
      return !n.interactive && !n.name && !(n.props && n.props.length) && !(n.attrs && n.attrs.length) &&
        n.value == null && (compact ? WRAPPERS_COMPACT : WRAPPERS).has(n.role);
    }
    // Collapse wrappers, merge adjacent text; in compact mode also prune empty
    // structure and inline a lone text child into its parent's line.
    function shape(items, opts) {
      const compact = !!(opts && opts.compact);
      const out = [];
      for (const it of items) {
        if (it.text != null) {
          // Separators ("|", "·", "(", ")") carry nothing an agent reads.
          if (!(compact && PUNCT_ONLY.test(it.text))) out.push(it);
          continue;
        }
        const n = Object.assign({}, it, { kids: shape(it.kids || [], opts) });
        if (isWrapper(n, compact)) {
          if (n.kids.length === 0) { if (!compact) out.push(n); continue; }
          if (n.kids.length === 1) { out.push(n.kids[0]); continue; }
        }
        if (compact) {
          if (n.role === 'separator') continue;
          if (!n.kids.length && !n.interactive && !n.name && (n.value == null) && !KEEP_EMPTY.has(n.role)) continue;
          if (!n.name && n.kids.length === 1 && n.kids[0].text != null && n.inline == null) {
            n.inline = n.kids[0].text;
            n.kids = [];
          }
        }
        out.push(n);
      }
      return mergeTexts(out);
    }
    // Only what an agent can act on, plus the headings and labelled/landmark
    // containers that say where it is.
    function actionable(items) {
      return items.some((k) => k.interactive || actionable(k.kids || []));
    }
    function onlyInteractive(items) {
      const out = [];
      for (const it of items) {
        if (it.text != null) continue;
        const kids = onlyInteractive(it.kids || []);
        if (it.interactive) { out.push(Object.assign({}, it, { kids, inline: undefined })); continue; }
        if (it.role === 'heading') { out.push(Object.assign({}, it, { kids: [], inline: undefined })); continue; }
        // A container is context only when something inside it can be acted on.
        if (actionable(kids) && (it.name || CONTEXT_ROLES.has(it.role))) { out.push(Object.assign({}, it, { kids, inline: undefined })); continue; }
        for (const k of kids) out.push(k);
      }
      return out;
    }
    function countNodes(n) {
      let c = 0;
      for (const k of n.kids || []) c += 1 + countNodes(k);
      return c;
    }
    function describe(n, ref) {
      let line = n.role;
      if (n.name) line += ' ' + q(n.name);
      for (const s of n.props || []) line += ' [' + s + ']';
      if (ref) line += ' [ref=' + ref + ']';
      for (const a of n.attrs || []) line += ' [' + a + ']';
      if (n.value != null && n.value !== '') line += ': ' + q(n.value);
      return line;
    }
    // Lines under a char budget. A ref is issued (refApi.commit) only for a
    // line that is actually emitted, so nothing past the cut has a ref an
    // agent never saw.
    function serialize(items, o, refApi) {
      const lines = [];
      let size = 0;
      let truncated = false;
      let skipped = 0;
      let cutInside = null;
      let issued = 0;
      const open = [];
      const maxDepth = o.depth > 0 ? o.depth : Infinity;
      const emit = (level, text) => {
        if (truncated) { skipped++; return false; }
        const l = '  '.repeat(level) + '- ' + text;
        if (size + l.length + 1 > o.maxChars) {
          truncated = true;
          skipped++;
          cutInside = open.length ? open[open.length - 1] : null;
          return false;
        }
        lines.push(l);
        size += l.length + 1;
        return true;
      };
      const visit = (n, level, rel) => {
        if (truncated) { skipped += 1 + countNodes(n); return; }
        if (n.text != null) { emit(level, 'text: ' + n.text); return; }
        const ref = n.noRef ? null : refApi.peek(n);
        const kids = n.kids || [];
        const cut = kids.length > 0 && rel >= maxDepth;
        let line = describe(n, ref);
        if (cut) line += ' [+' + countNodes(n) + ' below: depth limit]';
        else if (n.inline != null) line += ': ' + n.inline;
        else if (kids.length) line += ':';
        if (!emit(level, line)) { skipped += countNodes(n); return; }
        if (ref) { refApi.commit(n); issued++; }
        if (cut || !kids.length) return;
        open.push(ref);
        for (const k of kids) visit(k, level + 1, rel + 1);
        open.pop();
      };
      let base = 0;
      if (o.header) { emit(0, o.header); base = 1; }
      for (const n of items) visit(n, base, 1);
      if (truncated) {
        lines.push('- [truncated at ' + o.maxChars + ' characters: ' + skipped + ' more nodes not shown' +
          (cutInside ? ', cut inside ' + cutInside : '') +
          '. Nodes past the cut have no refs yet: use interactive=true, a depth, snapshot(ref=…) on a container, or raise maxChars]');
      }
      return { tree: lines.join('\n'), truncated, skipped, cutInside, issued };
    }

    // ── Snapshot ────────────────────────────────────────────────────────────
    function snapshot(args) {
      const maxChars = Math.min(Math.max(Number(args.maxChars) || DEFAULT_MAX_CHARS, 1000), HARD_MAX_CHARS);
      const opts = {
        compact: !!args.compact,
        interactive: !!args.interactive,
        depth: Number(args.depth) > 0 ? Math.min(Math.floor(Number(args.depth)), 100) : 0,
      };
      const st = { iframes: 0, opaqueIframes: 0 };
      const items = [];
      if (args.ref) collect(resolve(args.ref), false, 0, items, st);
      else collect(document.body || document.documentElement, false, 0, items, st);
      let shaped = opts.interactive ? onlyInteractive(items) : items;
      shaped = shape(shaped, opts);
      const header = args.ref ? null : 'document ' + q(clean(document.title, MAX_NAME)) + ' [url=' + clean(location.href, MAX_URL) + ']';
      const before = nextRef;
      const out = serialize(shaped, { maxChars, depth: opts.depth, header }, LIVE_REFS);
      return {
        url: location.href,
        title: document.title,
        doc: DOC_ID,
        tree: out.tree,
        refs: out.issued,
        newRefs: nextRef - before,
        truncated: out.truncated,
        notShown: out.skipped,
        cutInside: out.cutInside,
        iframes: st.iframes,
        opaqueIframes: st.opaqueIframes,
      };
    }

    // ── Locators ────────────────────────────────────────────────────────────
    // {role, name, text, css, nth, exact}: resolved against the live DOM with the
    // same role/name rules the snapshot uses, so what a snapshot shows as
    // `button "Save"` is found by {role: "button", name: "Save"}. Name and
    // text match case-insensitively by substring unless exact=true.
    function effectiveRole(el) {
      let r = roleOf(el);
      if (!r && clickable(el, null)) r = 'generic';
      return r;
    }
    function findAll(loc, soft) {
      if (!loc || typeof loc !== 'object') throw new Error('a locator is an object {role, name, text, css, nth, exact}');
      const role = loc.role ? String(loc.role).toLowerCase() : null;
      const name = loc.name != null ? String(loc.name) : null;
      const text = loc.text != null ? String(loc.text) : null;
      const css = loc.css != null && String(loc.css).trim() !== '' ? String(loc.css).trim() : null;
      const exact = !!loc.exact;
      if (!role && name == null && text == null && !css) throw new Error('a locator needs role, name, text or css');
      if (css) {
        // Reject a selector the engine cannot parse once, with a clear error.
        try { document.createDocumentFragment().querySelector(css); } catch (_) { throw new Error('invalid CSS selector ' + JSON.stringify(css.slice(0, 80))); }
      }
      const out = [];
      const stack = [document.body || document.documentElement];
      let walked = 0;
      while (stack.length) {
        const el = stack.pop();
        if (!el || el.nodeType !== 1) continue;
        if (++walked > MAX_WALK) break;
        if (SKIP_TAGS.has(el.localName) || isHidden(el, soft)) continue;
        const kids = domKids(el);
        if (el.localName === 'iframe' || el.localName === 'frame') {
          let doc = null;
          try { doc = el.contentDocument; } catch (_) { doc = null; }
          if (doc && (doc.body || doc.documentElement)) kids.push(doc.body || doc.documentElement);
        }
        for (let i = kids.length - 1; i >= 0; i--) if (kids[i].nodeType === 1) stack.push(kids[i]);
        if (css) { let m = false; try { m = el.matches(css); } catch (_) {} if (!m) continue; }
        const r = effectiveRole(el);
        if (role) { if (r !== role) continue; } else if (!r && text == null && !css) continue;
        if (name != null && !matchText(nameOf(el, r), name, exact)) continue;
        if (text != null && !matchText(textOf(el, 0), text, exact)) continue;
        out.push(el);
      }
      // A text-only locator matches every ancestor of the text too: keep the
      // innermost elements.
      if (text != null && !role && !css) return out.filter((a) => !out.some((b) => b !== a && a.contains(b)));
      return out;
    }
    function locDesc(loc) {
      const parts = [];
      if (loc.role) parts.push('role=' + String(loc.role));
      if (loc.name != null) parts.push('name' + (loc.exact ? '=' : '~') + JSON.stringify(String(loc.name)).slice(0, 80));
      if (loc.text != null) parts.push('text' + (loc.exact ? '=' : '~') + JSON.stringify(String(loc.text)).slice(0, 80));
      if (loc.css != null) parts.push('css=' + JSON.stringify(String(loc.css)).slice(0, 80));
      if (loc.nth != null) parts.push('nth=' + loc.nth);
      return parts.join(' ');
    }
    function brief(el) {
      const r = effectiveRole(el);
      const n = r ? nameOf(el, r) : clean(textOf(el, 0), 60);
      return (r || el.localName) + (n ? ' ' + q(clean(n, 60)) : '') + ' [ref=' + refFor(el) + ']';
    }
    function locate(loc) {
      const all = findAll(loc);
      if (loc.nth != null && all.length) {
        const i = Math.floor(Number(loc.nth));
        if (!(i >= 0) || i >= all.length) throw new Error('nth=' + loc.nth + ' but ' + all.length + ' element(s) match ' + locDesc(loc));
        return all[i];
      }
      if (all.length === 1) return all[0];
      if (!all.length) {
        let hint = '';
        if (loc.role) {
          const same = findAll({ role: loc.role }).slice(0, 6).map(brief);
          if (same.length) hint = '. Visible ' + loc.role + ' elements: ' + same.join(', ');
        }
        // Present but under an open dialog or popup (aria-hidden / inert)?
        const under = hiddenMatches(loc, 6);
        if (under.length) {
          const cover = under.find((u) => u.obscuredBy);
          const list = under.map((u) => (u.role || 'element') + (u.name ? ' ' + q(clean(u.name, 60)) : '') + ' [ref=' + u.ref + ']').join(', ');
          if (openLayer()) {
            hint = '. ' + under.length + ' element(s) match but are hidden from the page while something else is open on top: ' + list +
              (cover ? '; covered by ' + (cover.obscuredBy.role || cover.obscuredBy.tag) + (cover.obscuredBy.name ? ' ' + q(clean(cover.obscuredBy.name, 60)) : '') + ' [ref=' + cover.obscuredBy.ref + ']' : '') +
              '. Close it (Escape or its close button) and retry';
          } else {
            // No dialog or popover is open: something else set aria-hidden or inert.
            hint = '. ' + under.length + ' element(s) match but are hidden by aria-hidden or inert on the page itself (no open dialog or popover was found): ' + list;
          }
        }
        throw new Error('no visible element matches ' + locDesc(loc) + hint);
      }
      throw new Error(all.length + ' elements match ' + locDesc(loc) + ': ' + all.slice(0, 6).map(brief).join(', ') +
        (all.length > 6 ? ', …' : '') + '. Pass nth (0-based), exact=true, or a ref');
    }
    function target(args) {
      if (args.ref) return resolve(args.ref);
      if (args.locator) return locate(args.locator);
      throw new Error('pass ref (from a snapshot or find) or locator {role, name}');
    }
    // Elements that match but sit under an aria-hidden or inert subtree: what a
    // modal or popup does to the page below it. Named so the agent can tell
    // "not there" from "there, but something is open on top".
    // Is a dialog or popover actually open? Only then is "close it" advice.
    function openLayer() {
      for (const sel of ['dialog[open]', '[aria-modal="true"]', '[role="dialog"]', '[role="alertdialog"]', ':popover-open']) {
        try { if (document.querySelector(sel)) return true; } catch (_) { /* selector not supported here */ }
      }
      return false;
    }
    function hiddenMatches(loc, limit) {
      let alt = [];
      try { alt = findAll(loc, true); } catch (_) { return []; }
      return alt.slice(0, limit).map((el) => {
        const r = effectiveRole(el);
        return { ref: refFor(el), role: r, name: r ? nameOf(el, r) : '', text: clean(textOf(el, 0), 80), obscuredBy: coverOf(el) };
      });
    }
    function find(args) {
      const all = findAll(args);
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), MAX_FIND);
      const hidden = all.length ? [] : hiddenMatches(args, Math.min(limit, 6));
      return {
        doc: DOC_ID,
        count: all.length,
        // Only when count is 0: matches the page hides from the accessibility tree.
        hiddenByDialog: hidden.length ? hidden : undefined,
        matches: all.slice(0, limit).map((el) => {
          const r = effectiveRole(el);
          const v = valueOf(el);
          return {
            ref: refFor(el),
            role: r,
            name: r ? nameOf(el, r) : '',
            text: clean(textOf(el, 0), 80),
            value: v == null ? null : clean(v, 80),
            states: states(el, r),
            // What is on top of it right now (a popup, a dialog), or null.
            obscuredBy: coverOf(el),
          };
        }),
      };
    }

    // ── Fingerprint ─────────────────────────────────────────────────────────
    // What the future test mode keys its locator cache on. Shape (stable):
    //   { role, name, tag, textHash, text, id, testId, css, nth, count, frame }
    // role/name as the snapshot shows them; textHash = FNV-1a/32 hex of the
    // whitespace-normalised text (first 200 chars); id only when it does not
    // look generated; testId from data-testid/data-test/data-qa/data-cy; css
    // a selector unique in its document, anchored on the nearest stable id or
    // test id; nth/count = index among elements with the same role+exact name;
    // frame = css of the same-origin iframe holding it, or null.
    const TEST_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy'];
    function stableToken(s) {
      if (!s || s.length > 64) return false;
      if (/\d{4,}/.test(s)) return false;                 // timestamps, counters
      if (/[0-9a-f]{8,}/i.test(s) && /\d/.test(s)) return false; // hashes
      if (/^:r[0-9a-z]+:$/i.test(s) || /^(ember|react|vue|ng|mui|radix|headlessui).*\d/i.test(s)) return false;
      if (s.includes(':')) return false;
      return true;
    }
    function testIdOf(el) {
      for (const a of TEST_ATTRS) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v) return { attr: a, value: v };
      }
      return null;
    }
    function cssEscape(s) {
      if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s);
      return String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
    }
    function uniqueIn(doc, sel) {
      try { return doc.querySelectorAll(sel).length === 1; } catch (_) { return false; }
    }
    function cssPath(el) {
      const doc = el.ownerDocument;
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && parts.length < 10) {
        const id = cur.getAttribute('id');
        if (id && stableToken(id) && uniqueIn(doc, '#' + cssEscape(id))) { parts.unshift('#' + cssEscape(id)); break; }
        const tid = testIdOf(cur);
        if (tid) {
          const sel = '[' + tid.attr + '="' + tid.value.replace(/["\\]/g, '\\$&') + '"]';
          if (uniqueIn(doc, sel)) { parts.unshift(sel); break; }
        }
        let seg = cur.localName;
        const nm = cur.getAttribute('name');
        if (nm && /^(input|select|textarea|button|form)$/.test(seg) && nm.length < 60) seg += '[name="' + nm.replace(/["\\]/g, '\\$&') + '"]';
        else {
          const p = cur.parentElement;
          if (p) {
            const same = Array.from(p.children).filter((c) => c.localName === cur.localName);
            if (same.length > 1) seg += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
          }
        }
        parts.unshift(seg);
        if (cur.parentElement === null || cur.parentElement === doc.documentElement) break;
        cur = cur.parentElement;
      }
      return parts.join(' > ');
    }
    function fingerprint(el) {
      const role = effectiveRole(el);
      const name = role ? nameOf(el, role) : '';
      const text = clean(textOf(el, 0), 200);
      const id = el.getAttribute('id');
      const tid = testIdOf(el);
      let nth = 0;
      let count = 1;
      try {
        if (role) {
          const same = findAll({ role, name, exact: true });
          count = same.length;
          nth = Math.max(0, same.indexOf(el));
        }
      } catch (_) {}
      let frame = null;
      try {
        const fe = el.ownerDocument.defaultView.frameElement;
        if (fe) frame = cssPath(fe);
      } catch (_) {}
      return {
        role,
        name,
        tag: el.localName,
        textHash: fnv1a(text),
        text: clean(text, 40),
        id: id && stableToken(id) ? id : null,
        testId: tid ? tid.value.slice(0, 80) : null,
        css: cssPath(el),
        nth,
        count,
        frame,
      };
    }

    // ── Pointing (for native and synthetic clicks) ──────────────────────────
    function frameOffset(doc) {
      let x = 0;
      let y = 0;
      let w = doc.defaultView;
      while (w && w !== window && w.frameElement) {
        const fe = w.frameElement;
        const r = fe.getBoundingClientRect();
        x += r.left + fe.clientLeft;
        y += r.top + fe.clientTop;
        w = fe.ownerDocument.defaultView;
      }
      return { x, y };
    }
    function deepHit(doc, x, y) {
      let hit = doc.elementFromPoint(x, y);
      for (let i = 0; hit && hit.shadowRoot && i < 20; i++) {
        const inner = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    }
    function hits(el, hit) {
      if (!hit) return false;
      if (hit === el || el.contains(hit)) return true;
      // A shadow-DOM host hit test returns something inside the host.
      try { if (el.shadowRoot && el.shadowRoot.contains(hit)) return true; } catch (_) {}
      // Clicking a field's <label> lands on the field.
      if (hit.localName === 'label' && hit.control === el) return true;
      return false;
    }
    function inView(r, win) {
      return r.top >= 0 && r.left >= 0 && r.bottom <= win.innerHeight && r.right <= win.innerWidth;
    }
    function rectOf(el) {
      let r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        const rs = el.getClientRects();
        if (rs.length) r = rs[0];
      }
      return r;
    }
    function bringIntoView(el) {
      const win = el.ownerDocument.defaultView;
      let r = rectOf(el);
      if (!inView(r, win)) {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        r = rectOf(el);
      }
      try {
        const fe = win.frameElement;
        if (fe && !inView(fe.getBoundingClientRect(), fe.ownerDocument.defaultView)) {
          fe.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          r = rectOf(el);
        }
      } catch (_) {}
      return r;
    }
    // What a hit-test landed on, as the agent should name it: the nearest
    // element with a role (a dialog, a popup) or else the element itself.
    function describeCover(hit, doc) {
      let o = hit;
      while (o && o !== doc.body && !effectiveRole(o)) o = o.parentElement;
      o = o && o !== doc.body ? o : hit;
      const role = effectiveRole(o);
      return { role: role || null, name: role ? nameOf(o, role) : clean(textOf(o, 0), 60), tag: o.localName, ref: refFor(o) };
    }
    // Is something else on top of this element, at the points a click would
    // try? Does not scroll. null: nothing covers it, or it is not on screen
    // (a click scrolls it into view first) or has no box.
    function coverOf(el) {
      try {
        const doc = el.ownerDocument;
        const win = doc.defaultView;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 || r.height > 0)) return null;
        if (r.bottom <= 0 || r.right <= 0 || r.top >= win.innerHeight || r.left >= win.innerWidth) return null;
        const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
        let first = null;
        for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.15], [0.5, 0.85]]) {
          const hit = deepHit(doc, clamp(r.left + r.width * fx, 0, win.innerWidth - 1), clamp(r.top + r.height * fy, 0, win.innerHeight - 1));
          if (hits(el, hit)) return null;
          if (first === null) first = hit;
        }
        return first ? describeCover(first, doc) : null;
      } catch (_) { return null; }
    }
    function point(args) {
      const el = target(args);
      if (el.disabled) throw new Error('the element is disabled');
      const doc = el.ownerDocument;
      const win = doc.defaultView;
      const r = bringIntoView(el);
      if (r.width === 0 && r.height === 0) throw new Error('the element has no box on screen (not rendered)');
      const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
      const cands = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.15], [0.5, 0.85]];
      let chosen = null;
      let firstHit = null;
      for (const [fx, fy] of cands) {
        const x = clamp(r.left + r.width * fx, 0, win.innerWidth - 1);
        const y = clamp(r.top + r.height * fy, 0, win.innerHeight - 1);
        let hit = null;
        try { hit = deepHit(doc, x, y); } catch (_) { hit = null; }
        if (firstHit === null) firstHit = hit;
        if (hits(el, hit)) { chosen = { x, y }; break; }
      }
      let obscuredBy = null;
      if (!chosen) {
        chosen = { x: clamp(r.left + r.width / 2, 0, win.innerWidth - 1), y: clamp(r.top + r.height / 2, 0, win.innerHeight - 1) };
        obscuredBy = firstHit ? describeCover(firstHit, doc) : { role: null, name: '', tag: '(nothing: off-screen)', ref: null };
      }
      const off = frameOffset(doc);
      armProbe(el);
      return {
        x: off.x + chosen.x,
        y: off.y + chosen.y,
        ref: refFor(el),
        doc: DOC_ID,
        url: location.href,
        fingerprint: fingerprint(el),
        obscuredBy,
        viewport: { w: window.innerWidth, h: window.innerHeight },
      };
    }

    // ── Synthetic actions (fallback, or input: "synthetic") ─────────────────
    function mouse(el, type, c, extra) {
      const Ctor = type.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, Object.assign({
        bubbles: true, cancelable: true, composed: true, view: el.ownerDocument.defaultView,
        clientX: c.x, clientY: c.y, button: 0, buttons: type.endsWith('down') ? 1 : 0,
        pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }, extra || {})));
    }
    function click(args) {
      const el = target(args);
      if (el.disabled) throw new Error('the element is disabled');
      const r = bringIntoView(el);
      const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const n = Math.min(Math.max(Number(args.clickCount) || 1, 1), 3);
      for (let i = 1; i <= n; i++) {
        mouse(el, 'pointerover', c); mouse(el, 'mouseover', c);
        mouse(el, 'pointerdown', c, { detail: i }); mouse(el, 'mousedown', c, { detail: i });
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
        mouse(el, 'pointerup', c, { detail: i }); mouse(el, 'mouseup', c, { detail: i });
        mouse(el, 'click', c, { detail: i });
        if (i === 2) mouse(el, 'dblclick', c, { detail: 2 });
      }
      return { clicked: true, ref: refFor(el), doc: DOC_ID, fingerprint: fingerprint(el) };
    }

    function nativeSetter(el) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      return Object.getOwnPropertyDescriptor(proto, 'value').set;
    }
    function submitFrom(el) {
      const form = el.form || (el.closest && el.closest('form'));
      if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return 'form'; }
      key(el, 'Enter');
      return 'enter';
    }
    function checkTypable(el, allowPassword) {
      if (isPassword(el) && !allowPassword) {
        throw new Error('typing into a password field is off. The user can enable it in Astral → Settings → Developer → "Type into password fields"');
      }
      if (el.disabled || el.readOnly) throw new Error('the element is disabled or read-only');
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable)) {
        throw new Error('the element is not a text field (' + el.localName + ')');
      }
    }
    // The element that has keyboard focus, looking through open shadow roots
    // and same-origin iframes; null when only the page itself has it.
    function activeDeep() {
      let el = document.activeElement;
      for (let i = 0; el && i < 20; i++) {
        let next = null;
        try {
          if (el.shadowRoot && el.shadowRoot.activeElement) next = el.shadowRoot.activeElement;
          else if ((el.localName === 'iframe' || el.localName === 'frame') && el.contentDocument && el.contentDocument.activeElement) next = el.contentDocument.activeElement;
        } catch (_) { next = null; }
        if (!next || next === el) break;
        el = next;
      }
      if (!el || el === document.body || el === document.documentElement || el.localName === 'body' || el.localName === 'html') return null;
      return el;
    }
    // True when keyboard focus sits on something this page library cannot look
    // inside: a cross-origin iframe, or a custom element whose shadow root is
    // closed. Then "is an editable field focused?" has no answer here.
    function focusOpaque() {
      let el = document.activeElement;
      for (let i = 0; el && i < 20; i++) {
        let next = null;
        try {
          if (el.shadowRoot && el.shadowRoot.activeElement) next = el.shadowRoot.activeElement;
          else if (el.localName === 'iframe' || el.localName === 'frame') {
            if (!el.contentDocument) return true;
            next = el.contentDocument.activeElement;
          } else if (!el.shadowRoot && el.localName.includes('-')) return true;
        } catch (_) { return true; }
        if (!next || next === el) break;
        el = next;
      }
      return false;
    }
    function isEditable(el) {
      return !!el && !el.disabled && !el.readOnly && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || !!el.isContentEditable);
    }
    // Focused text input of any kind: not a checkbox, button, range, etc., for
    // which Backspace is not an edit.
    const NON_TEXT_INPUTS = ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden'];
    function takesTextKeys(el) {
      if (!el) return false;
      if (el instanceof HTMLInputElement) return !el.disabled && !NON_TEXT_INPUTS.includes(String(el.type).toLowerCase());
      if (el instanceof HTMLTextAreaElement) return !el.disabled;
      return !!el.isContentEditable;
    }
    // The field an action types into: the ref/locator, else whatever has focus.
    function typeTarget(args) {
      if (args.ref || args.locator) return target(args);
      const el = activeDeep();
      if (!el) throw new Error('no element has focus: pass ref or locator, or click the field first');
      if (!isEditable(el)) {
        throw new Error('the focused element is not an editable field (' + el.localName + '): pass ref or locator, or click the field first');
      }
      return el;
    }
    function type(args) {
      const el = typeTarget(args);
      const text = String(args.text == null ? '' : args.text);
      checkTypable(el, args.allowPassword);
      bringIntoView(el);
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const next = args.append ? el.value + text : text;
        el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }));
        nativeSetter(el).call(el, next);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        if (!args.append) document.execCommand('selectAll', false);
        document.execCommand('insertText', false, text);
      }
      let submitted = null;
      if (args.submit) submitted = submitFrom(el);
      return { typed: text.length, submitted, ref: refFor(el), doc: DOC_ID, fingerprint: fingerprint(el) };
    }

    // Native typing, step 1: focus the field and select what it holds (or put
    // the caret at the end for append), and remember what it should hold
    // afterwards so `checkField` can verify without returning the value.
    let pendingField = null;
    function rawValue(el) {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
      return (el.innerText || '').replace(/\n$/, '');
    }
    function focusField(args) {
      const el = typeTarget(args);
      const text = String(args.text == null ? '' : args.text);
      checkTypable(el, args.allowPassword);
      bringIntoView(el);
      el.focus({ preventScroll: true });
      const multiline = el instanceof HTMLTextAreaElement || (!(el instanceof HTMLInputElement) && el.isContentEditable);
      const before = rawValue(el);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        try {
          if (args.append) el.setSelectionRange(el.value.length, el.value.length);
          else el.select();
        } catch (_) {
          // email/number inputs refuse selection ranges; select() still works.
          if (!args.append) { try { el.select(); } catch (_) {} }
        }
      } else {
        const sel = el.ownerDocument.getSelection();
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        if (args.append) range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const typed = multiline ? text : text.replace(/[\r\n]+/g, '');
      pendingField = { el, before, expected: args.append ? before + typed : typed };
      armProbe(el);
      const active = el.ownerDocument.activeElement === el;
      // sensitive: a password (or one-time-code/card) field, so the caller can
      // keep what was typed out of reports and logs.
      return { ref: refFor(el), doc: DOC_ID, url: location.href, multiline, focused: active, sensitive: isSensitive(el), fingerprint: fingerprint(el) };
    }
    function checkField() {
      if (!pendingField) return { doc: DOC_ID, known: false };
      const el = pendingField.el;
      if (!el.isConnected) return { doc: DOC_ID, known: false };
      const now = rawValue(el);
      return {
        doc: DOC_ID,
        known: true,
        matches: now === pendingField.expected,
        changed: now !== pendingField.before,
        length: now.length,
        expectedLength: pendingField.expected.length,
      };
    }

    function select(args) {
      const el = target(args);
      if (!(el instanceof HTMLSelectElement)) throw new Error('the element is not a <select> (' + el.localName + ')');
      const want = (Array.isArray(args.values) ? args.values : [args.values]).map((v) => String(v));
      const picked = [];
      for (const o of el.options) {
        const hit = want.includes(o.value) || want.includes(clean(o.label || o.text, 1000));
        if (el.multiple) o.selected = hit; else if (hit && !picked.length) { el.value = o.value; }
        if (hit) picked.push(o.value);
      }
      if (!picked.length) throw new Error('no option matches ' + JSON.stringify(want).slice(0, 200));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { selected: el.multiple ? picked : [el.value], ref: refFor(el), doc: DOC_ID, url: location.href, fingerprint: fingerprint(el) };
    }

    // ── Upload (#151) ───────────────────────────────────────────────────────
    // The bytes come from Astral's Rust side, which read them from folders the
    // user allowed: this world never receives a path or a handle. They arrive
    // in chunks under a token (`uploadBegin`, `uploadChunk`), and
    // `uploadApply` builds the FileList with a DataTransfer (there is no
    // native setInputFiles in a page) and fires input and change.
    // `uploadTarget` only looks: it finds the <input type=file> and says what
    // it accepts, so nothing is read from disk for a target that is wrong.
    // The limits repeat the Rust ones (upload.rs): a second wall, not the first.
    const UPLOAD_MAX_FILES = 10;
    const UPLOAD_MAX_FILE = 25 * 1024 * 1024;
    const UPLOAD_MAX_TOTAL = 50 * 1024 * 1024;
    const UPLOAD_TTL_MS = 120000;
    const uploads = new Map();
    function isFileInput(el) {
      return !!el && el.nodeType === 1 && el.localName === 'input' && String(el.type).toLowerCase() === 'file';
    }
    function uploadSweep() {
      const now = Date.now();
      for (const [k, v] of uploads) if (now - v.at > UPLOAD_TTL_MS) uploads.delete(k);
    }
    // A file input is usually hidden behind a styled button, so a css-only
    // locator is matched on the DOM, not on what is visible.
    function uploadCandidate(args) {
      if (args.ref) return resolve(args.ref);
      const loc = args.locator;
      if (!loc) throw new Error('pass ref (from a snapshot or find) or a locator, e.g. {css: "input[type=file]"}');
      if (loc.css != null && String(loc.css).trim() !== '' && !loc.role && loc.name == null && loc.text == null) {
        const css = String(loc.css).trim();
        let all;
        try { all = Array.from(document.querySelectorAll(css)); } catch (_) { throw new Error('invalid CSS selector ' + JSON.stringify(css.slice(0, 80))); }
        const inputs = all.filter(isFileInput);
        const pool = inputs.length ? inputs : all;
        if (pool.length) {
          if (loc.nth != null) {
            const i = Math.floor(Number(loc.nth));
            if (!(i >= 0) || i >= pool.length) throw new Error('nth=' + loc.nth + ' but ' + pool.length + ' element(s) match ' + locDesc(loc));
            return pool[i];
          }
          if (pool.length === 1) return pool[0];
          throw new Error(pool.length + ' elements match ' + locDesc(loc) + ': ' + pool.slice(0, 6).map(brief).join(', ') + '. Pass nth (0-based) or a ref');
        }
      }
      return locate(loc);
    }
    function fileInputHint() {
      const all = Array.from(document.querySelectorAll('input[type=file]')).slice(0, 5);
      return all.length ? ' File inputs on this page: ' + all.map(brief).join(', ') + '.' : ' This page has no <input type=file> in its main document.';
    }
    function uploadTarget(args) {
      let el = uploadCandidate(args);
      let via = null;
      if (!isFileInput(el)) {
        let inner = null;
        // Only the two links that are safe to follow: a <label> bound to a
        // file input, and an element that holds exactly one.
        if (el.localName === 'label' && isFileInput(el.control)) { inner = el.control; via = 'label'; }
        else if (typeof el.querySelectorAll === 'function') {
          const found = Array.from(el.querySelectorAll('input[type=file]'));
          if (found.length === 1) { inner = found[0]; via = 'descendant'; }
        }
        if (!inner) {
          throw new Error('the target is ' + brief(el) + ', not a file input, and it does not wrap exactly one: target the <input type=file> itself (a hidden one is found by locator {css: "input[type=file]"}).' + fileInputHint());
        }
        el = inner;
      }
      if (el.disabled) throw new Error('the file input is disabled');
      if (el.webkitdirectory) throw new Error('this input takes a folder (webkitdirectory), which upload does not support');
      return {
        ref: refFor(el), doc: DOC_ID, url: location.href, multiple: !!el.multiple, accept: String(el.accept || '').slice(0, 200), via,
        fingerprint: fingerprint(el),
      };
    }
    function uploadBegin(args) {
      uploadSweep();
      const token = String(args.token || '');
      if (!/^[a-f0-9]{12,64}$/.test(token)) throw new Error('bad upload token');
      if (uploads.size >= 4) throw new Error('too many uploads in flight in this page');
      const el = resolve(args.ref);
      if (!isFileInput(el)) throw new Error('the element is not a file input');
      const list = Array.isArray(args.files) ? args.files : [];
      if (!list.length || list.length > UPLOAD_MAX_FILES) throw new Error('an upload takes 1 to ' + UPLOAD_MAX_FILES + ' files');
      let total = 0;
      const files = list.map((f) => {
        const size = Number(f && f.size);
        if (!f || typeof f.name !== 'string' || !f.name || f.name.length > 200 || typeof f.type !== 'string' || f.type.length > 100 || !Number.isInteger(size) || size < 0 || size > UPLOAD_MAX_FILE) {
          throw new Error('a file of the upload is not valid');
        }
        total += size;
        return { name: f.name, type: f.type, size, got: 0, parts: [] };
      });
      if (total > UPLOAD_MAX_TOTAL) throw new Error('the upload is larger than ' + (UPLOAD_MAX_TOTAL >> 20) + ' MB');
      if (files.length > 1 && !el.multiple) throw new Error('the input takes one file (no multiple attribute)');
      uploads.set(token, { el, files, at: Date.now() });
      return { staged: files.length };
    }
    function uploadChunk(args) {
      const st = uploads.get(String(args.token || ''));
      if (!st) throw new Error('the upload was lost (the page changed or took too long): nothing was attached');
      const f = st.files[Number(args.i)];
      if (!f) throw new Error('no such file in the upload');
      const bin = atob(String(args.data || ''));
      if (f.got + bin.length > f.size) throw new Error('more bytes than the file declared');
      const bytes = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
      f.parts.push(bytes);
      f.got += bytes.length;
      st.at = Date.now();
      return { got: f.got };
    }
    function uploadApply(args) {
      const token = String(args.token || '');
      const st = uploads.get(token);
      if (!st) throw new Error('the upload was lost (the page changed or took too long): nothing was attached');
      uploads.delete(token);
      const el = st.el;
      if (!el.isConnected) throw new Error('the file input left the page while the files were being sent: nothing was attached');
      if (st.files.some((f) => f.got !== f.size)) throw new Error('the upload is incomplete: nothing was attached');
      if (typeof DataTransfer !== 'function' || typeof File !== 'function') throw new Error('this engine cannot build a FileList (no DataTransfer), so it cannot attach files');
      const dt = new DataTransfer();
      const stamp = Date.now();
      for (const f of st.files) dt.items.add(new File(f.parts, f.name, { type: f.type, lastModified: stamp }));
      el.files = dt.files;
      if (!el.files || el.files.length !== st.files.length) throw new Error('the page did not take the files');
      // What the browser does when a person picks files: input, then change.
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        attached: Array.from(el.files).map((f) => ({ name: f.name, size: f.size, type: f.type })),
        ref: refFor(el), doc: DOC_ID, url: location.href, fingerprint: fingerprint(el),
      };
    }
    function uploadAbort(args) {
      uploads.delete(String(args.token || ''));
      return { aborted: true };
    }

    function tabbables() {
      return Array.from(document.querySelectorAll('a[href],button,input,select,textarea,[tabindex],[contenteditable]'))
        .filter((e) => !e.disabled && e.tabIndex >= 0 && !isHidden(e));
    }
    function key(targetEl, combo) {
      const parts = String(combo).split('+');
      const k = parts.pop();
      const mods = new Set(parts.map((p) => p.toLowerCase()));
      const init = {
        key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true, composed: true,
        shiftKey: mods.has('shift'), ctrlKey: mods.has('control') || mods.has('ctrl'),
        altKey: mods.has('alt') || mods.has('option'), metaKey: mods.has('meta') || mods.has('cmd'),
      };
      const down = targetEl.dispatchEvent(new KeyboardEvent('keydown', init));
      if (down && k.length === 1) targetEl.dispatchEvent(new KeyboardEvent('keypress', init));
      let effect = null;
      if (down) {
        if (k === 'Enter' && (targetEl instanceof HTMLInputElement) && targetEl.form && typeof targetEl.form.requestSubmit === 'function') {
          targetEl.form.requestSubmit(); effect = 'submitted';
        } else if (k === 'Tab') {
          const list = tabbables();
          const i = list.indexOf(document.activeElement);
          const next = list[(i + (init.shiftKey ? -1 : 1) + list.length) % list.length];
          if (next) { next.focus(); effect = 'focus-moved'; }
        } else if (k === 'Escape' && document.activeElement && document.activeElement.blur) {
          effect = 'escape';
        }
      }
      targetEl.dispatchEvent(new KeyboardEvent('keyup', init));
      return effect;
    }
    const KEY_RE = /^((Shift|Control|Ctrl|Alt|Option|Meta|Cmd)\+){0,3}([A-Za-z0-9]{1,12}|.)$/;
    function pressKey(args) {
      const combo = String(args.key || '');
      if (!KEY_RE.test(combo)) throw new Error('unsupported key: use names like Enter, Tab, Escape, ArrowDown, a, Shift+Tab');
      const el = (args.ref || args.locator) ? target(args) : (document.activeElement || document.body);
      const effect = key(el, combo);
      return { pressed: combo, effect, doc: DOC_ID, fingerprint: (args.ref || args.locator) ? fingerprint(el) : null };
    }
    // Would this action submit something? Read-only: in-process callers
    // (Astral's own chat) ask the user before an action that may submit a
    // form, send, pay, delete or post. Gated, in this order:
    //   1. a click on a <label> that resolves to a submit control (the control);
    //   2. a native submit: a submit button / <input type=submit|image> with a
    //      form, Enter in a form's text field, Enter or Space on that button;
    //   3. a pressable control (button, [role=button|menuitem|menuitemradio|
    //      menuitemcheckbox], link, input type=button, anything with onclick or
    //      tabindex; or, when none encloses the target, the target's own text)
    //      whose visible label, aria-label, value or title has a RISKY word as a
    //      whole word among its first 6 words (send, pay, delete, checkout, ...),
    //      after NFKC, dropping format characters (zero-width) and leading
    //      symbols or emoji;
    //   4. Enter (without Shift) or Ctrl/Meta+Enter in a <textarea> or
    //      [contenteditable], inside a form or not.
    // NOT gated: a page script that calls fetch on its own, a <select>
    // onchange, navigating to a GET URL (a link whose label is not risky, the
    // navigate tool), Enter in an <input> that is outside a form (a search box).
    // A false positive only costs a prompt, so it asks.
    // args: {ref|locator, key?}. A target that does not resolve is reported as
    // not submitting: the action itself then fails with its own error.
    const RISKY_WORDS = [
      'send', 'submit', 'pay', 'buy', 'purchase', 'order', 'place order', 'checkout', 'check out', 'delete', 'remove', 'confirm', 'transfer', 'publish', 'post', 'sign', 'accept', 'unsubscribe', 'cancel subscription',
      'enviar', 'pagar', 'comprar', 'pedir', 'eliminar', 'borrar', 'confirmar', 'transferir', 'publicar', 'firmar', 'aceptar',
    ];
    const RISKY_SINGLE = new Set(RISKY_WORDS.filter((w) => w.indexOf(' ') < 0));
    const RISKY_PHRASES = RISKY_WORDS.filter((w) => w.indexOf(' ') >= 0);
    const PRESSABLE = 'button, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], a, input[type=button], input[type=submit], input[type=image], [onclick], [tabindex]';
    // A label as a person reads it: NFKC, no format characters (zero-width
    // space, joiners, bidi marks), one space between words, no leading
    // symbols, emoji or punctuation, lower case.
    function normLabel(t) {
      let s = String(t == null ? '' : t);
      try { s = s.normalize('NFKC'); } catch (_) {}
      return s.replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase();
    }
    // A RISKY word as a whole word among the first 6 words (or at the start of
    // the first word, so "Payments" still asks), or a risky phrase there.
    function labelIsRisky(t) {
      const l = normLabel(t);
      if (!l) return false;
      const words = l.split(/[^\p{L}\p{N}']+/u).filter(Boolean).slice(0, 6);
      if (!words.length) return false;
      if (words.some((w) => RISKY_SINGLE.has(w))) return true;
      for (const w of RISKY_SINGLE) if (words[0].startsWith(w)) return true;
      const head = ' ' + words.join(' ') + ' ';
      return RISKY_PHRASES.some((p) => head.indexOf(' ' + p + ' ') >= 0);
    }
    function submitCheck(args) {
      const keyed = typeof args.key === 'string' && args.key !== '';
      let el = null;
      if (args.ref || args.locator) {
        try { el = target(args); } catch (_) { return { submits: false, unresolved: true }; }
      } else if (keyed) {
        el = activeDeep() || document.activeElement;
      }
      return submitCheckEl(el, args, keyed);
    }
    function submitCheckEl(el, args, keyed) {
      if (!el || el.nodeType !== 1) return { submits: false };
      // A click on a label (for= or wrapping) is a click on its control.
      if (!keyed && el.closest) {
        const lab = el.closest('label');
        if (lab && lab.control && lab.control.nodeType === 1) el = lab.control;
      }
      const submitterOf = (e) => {
        const c = e.closest ? e.closest('button, input') : null;
        if (!c || !c.form || c.disabled) return null;
        if (c.localName === 'button') return c.type === 'submit' ? c : null;
        return (c.type === 'submit' || c.type === 'image') ? c : null;
      };
      const labelsOf = (c, own) => {
        let visible = '';
        try { visible = textOf(c, 0); } catch (_) {}
        const attr = c.getAttribute && c.getAttribute('aria-label');
        // An element that merely holds the click shows its text, not a field value or title.
        return (own ? [attr, visible] : [attr, visible, c.value, c.title]).map((t) => clean(t, 80)).filter(Boolean);
      };
      const riskyControl = (e) => {
        let c = e.closest ? e.closest(PRESSABLE) : null;
        let own = false;
        if (!c) {
          // Nothing pressable around it: the clicked element's own text (not a field's).
          if (['input', 'textarea', 'select'].indexOf(e.localName) >= 0) return null;
          c = e;
          own = true;
        }
        if (c.disabled) return null;
        const hit = labelsOf(c, own).find(labelIsRisky);
        return hit ? { control: c, label: hit } : null;
      };
      const NON_TEXT = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color', 'hidden']);
      const isEnter = keyed && /(^|\+)(enter|return)$/i.test(args.key);
      const isSpace = keyed && (/(^|\+)(space|spacebar)$/i.test(args.key) || args.key === ' ');
      let control = null;
      if (!keyed) {
        control = submitterOf(el);
      } else if (isEnter) {
        control = submitterOf(el);
        if (!control && el.localName === 'input' && el.form && !NON_TEXT.has(el.type)) control = el;
      } else if (isSpace) {
        control = submitterOf(el);
      }
      const form = control && control.form;
      if (!control || !form) {
        // Not a native submit. A button-like control with a risky label.
        if (!keyed || isEnter || isSpace) {
          const r = riskyControl(el);
          if (r) {
            const how = keyed ? 'Press ' + clean(args.key, 20) + ' on' : 'Click';
            return { submits: true, description: how + ' "' + clean(r.label, 60) + '" (a control whose label suggests it sends, pays, deletes or otherwise changes something)' };
          }
        }
        // Enter (no Shift), or Ctrl/Meta+Enter, in a text area or editable region,
        // in a form or not (chat boxes and comment boxes send on Enter).
        // Enter in an <input> outside a form is not gated: a search box would ask every time.
        if (isEnter && (!/shift\+/i.test(args.key) || /(control|ctrl|meta|cmd)\+/i.test(args.key))) {
          const editable = el.localName === 'textarea' || el.isContentEditable === true;
          if (editable) return { submits: true, description: 'Press ' + clean(args.key, 20) + ' in a text box (it may send or post what is typed)' };
        }
        return { submits: false };
      }
      const textual = control.localName === 'input' && !NON_TEXT.has(control.type);
      const label = clean(textual ? (control.getAttribute('aria-label') || control.name || control.type) : (control.value || textOf(control, 0) || control.getAttribute('aria-label') || control.title || ''), 60);
      let action = '';
      try { const u = new URL(form.action, location.href); action = u.origin + u.pathname; } catch (_) {}
      const how = keyed ? 'Press ' + clean(args.key, 20) + ' in' : 'Click';
      const fname = clean(form.getAttribute('aria-label') || form.getAttribute('name') || form.id || '', 40);
      return {
        submits: true,
        description: how + ' ' + (label ? '"' + label + '"' : 'a control') + ' to submit the form' + (fname ? ' "' + fname + '"' : '') + ' (' + String(form.method || 'get').toUpperCase() + (action ? ' ' + clean(action, 120) : '') + ')',
      };
    }
    // Native key presses, step 1: focus the target (if any) and arm the probe.
    function focusTarget(args) {
      let el = null;
      if (args.ref || args.locator) {
        el = target(args);
        bringIntoView(el);
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
      }
      const active = document.activeElement;
      armProbe(el || active || null);
      return {
        doc: DOC_ID,
        url: location.href,
        ref: el ? refFor(el) : null,
        fingerprint: el ? fingerprint(el) : null,
        focused: el ? el.ownerDocument.activeElement === el : !!active,
        // Does the focused element take Backspace as text editing? When not, a
        // native Backspace or Alt/Cmd+Arrow is the browser's back command.
        editable: takesTextKeys(activeDeep()),
        activeTag: (activeDeep() || {}).localName || null,
        // Focus is on a cross-origin frame or a closed shadow root: the page
        // library cannot tell whether a text field has it.
        focusUnknown: focusOpaque(),
      };
    }

    function scroll(args) {
      let el = null;
      if (args.ref || args.locator) {
        el = target(args);
        if (args.dx || args.dy) el.scrollBy({ left: Number(args.dx) || 0, top: Number(args.dy) || 0, behavior: 'instant' });
        else el.scrollIntoView({ block: 'center', behavior: 'instant' });
      } else {
        const se = document.scrollingElement || document.documentElement;
        if (args.to === 'top') se.scrollTo({ top: 0, behavior: 'instant' });
        else if (args.to === 'bottom') se.scrollTo({ top: se.scrollHeight, behavior: 'instant' });
        else window.scrollBy({ left: Number(args.dx) || 0, top: Number(args.dy) || (window.innerHeight * 0.8), behavior: 'instant' });
      }
      const se = document.scrollingElement || document.documentElement;
      return {
        scrollX: window.scrollX, scrollY: window.scrollY, scrollHeight: se.scrollHeight, viewportHeight: window.innerHeight,
        doc: DOC_ID, fingerprint: el ? fingerprint(el) : null,
      };
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    async function poll(timeoutMs, test) {
      const deadline = Date.now() + Math.min(Math.max(Number(timeoutMs) || 0, 0), 30000);
      for (;;) {
        const r = test();
        if (r.pass || Date.now() >= deadline) return r;
        await sleep(100);
      }
    }

    async function waitFor(args) {
      const timeout = Math.min(Math.max(Number(args.timeoutMs) || 5000, 50), 30000);
      const gone = !!args.gone;
      const text = args.text != null ? String(args.text).toLowerCase() : null;
      const ref = args.ref ? String(args.ref) : null;
      const deadline = Date.now() + timeout;
      const test = () => {
        if (text != null) {
          const has = ((document.body && document.body.innerText) || '').toLowerCase().includes(text);
          return gone ? !has : has;
        }
        if (ref != null) {
          let el = null;
          try { el = resolve(ref); } catch (_) { el = null; }
          const vis = !!el && !isHidden(el);
          return gone ? !vis : vis;
        }
        return true;
      };
      while (Date.now() < deadline) {
        if (test()) return { met: true, waitedMs: timeout - (deadline - Date.now()) };
        await sleep(100);
      }
      return { met: test(), waitedMs: timeout };
    }

    // ── Verify ──────────────────────────────────────────────────────────────
    // pass/fail + one line of evidence, never a tree. timeoutMs > 0 retries
    // (every 100 ms) until it passes, like a test runner's expect.
    function innermostWithText(want) {
      const lw = want.toLowerCase();
      const tw = document.createTreeWalker(document.body || document.documentElement, 4 /* SHOW_TEXT */);
      let n = tw.nextNode();
      let walked = 0;
      while (n && walked++ < MAX_WALK) {
        if (clean(n.nodeValue, 100000).toLowerCase().includes(lw) && n.parentElement && isVisible(n.parentElement)) {
          let el = n.parentElement;
          while (el && el !== document.body && !effectiveRole(el)) el = el.parentElement;
          return el && el !== document.body ? el : n.parentElement;
        }
        n = tw.nextNode();
      }
      return null;
    }
    function verifyText(args) {
      const want = clean(args.text, 2000);
      if (!want) throw new Error('`text` must not be empty');
      const exact = !!args.exact;
      return poll(args.timeoutMs, () => {
        const body = document.body || document.documentElement;
        if (exact) {
          const tw = document.createTreeWalker(body, 1 /* SHOW_ELEMENT */);
          let el = tw.nextNode();
          let walked = 0;
          while (el && walked++ < MAX_WALK) {
            if (!SKIP_TAGS.has(el.localName) && (el.textContent || '').includes(want.slice(0, 50)) &&
                clean(el.innerText, 100000) === want && isVisible(el)) {
              return { pass: true, evidence: 'an element shows exactly this text: ' + brief(el) };
            }
            el = tw.nextNode();
          }
        } else if (clean(body.innerText, Infinity).toLowerCase().includes(want.toLowerCase())) {
          const el = innermostWithText(want);
          return { pass: true, evidence: 'visible' + (el ? ' in ' + brief(el) : ' in the page text') };
        }
        const inDom = clean(body.textContent, Infinity).toLowerCase().includes(want.toLowerCase());
        return { pass: false, evidence: inDom ? 'the text is in the DOM but not visible (hidden, collapsed or off-layout)' : 'the text is not on the page' + (exact ? ' as the whole text of one element' : '') };
      });
    }
    function verifyElement(args) {
      const state = String(args.state || 'visible');
      const STATES = ['visible', 'hidden', 'enabled', 'disabled', 'checked', 'unchecked', 'focused'];
      if (!STATES.includes(state)) throw new Error('state must be one of ' + STATES.join(', '));
      return poll(args.timeoutMs, () => {
        let els = [];
        let why = '';
        if (args.ref) {
          try { els = [resolve(args.ref)]; } catch (e) { why = String(e.message || e); }
        } else {
          const loc = { role: args.role, name: args.name, text: args.text, css: args.css, exact: args.exact };
          // Hidden elements are skipped by findAll, which is what "hidden" wants.
          els = findAll(loc);
          if (args.nth != null) els = els[Math.floor(Number(args.nth))] ? [els[Math.floor(Number(args.nth))]] : [];
          if (!els.length) why = 'no visible element matches ' + locDesc(Object.assign({}, loc, { nth: args.nth }));
        }
        const vis = els.filter(isVisible);
        if (state === 'hidden') {
          return vis.length ? { pass: false, evidence: 'visible: ' + brief(vis[0]) } : { pass: true, evidence: why || 'present but not visible' };
        }
        if (!vis.length) return { pass: false, evidence: why || 'present but not visible: ' + brief(els[0]) };
        const el = vis[0];
        const disabled = !!(el.disabled || (el.matches && el.matches(':disabled')) || el.getAttribute('aria-disabled') === 'true');
        const checked = (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) ? el.checked : el.getAttribute('aria-checked') === 'true';
        const focused = el.ownerDocument.activeElement === el;
        const ok = { visible: true, enabled: !disabled, disabled, checked, unchecked: !checked, focused }[state];
        const facts = [disabled ? 'disabled' : 'enabled'];
        if (checked) facts.push('checked');
        if (focused) facts.push('focused');
        return { pass: !!ok, evidence: brief(el) + ': visible, ' + facts.join(', ') + (vis.length > 1 ? ' (' + vis.length + ' matches; checked the first)' : '') };
      });
    }
    function verifyValue(args) {
      const want = String(args.value == null ? '' : args.value);
      const exact = args.exact !== false;
      return poll(args.timeoutMs, () => {
        let el;
        try { el = target(args); } catch (e) { return { pass: false, evidence: String(e.message || e) }; }
        if (isSensitive(el)) throw new Error('the value of a password or sensitive field is never read');
        let actual;
        if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) actual = el.checked ? 'on' : 'off';
        else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) actual = el.value;
        else if (el instanceof HTMLSelectElement) actual = Array.from(el.selectedOptions).map((o) => o.value).join(', ');
        else if (el.isContentEditable) actual = rawValue(el);
        else actual = el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow') || clean(textOf(el, 0), 1000);
        let pass = exact ? actual === want : actual.toLowerCase().includes(want.toLowerCase());
        if (!pass && el instanceof HTMLSelectElement) {
          const labels = Array.from(el.selectedOptions).map((o) => clean(o.label || o.text, 200)).join(', ');
          pass = exact ? labels === want : labels.toLowerCase().includes(want.toLowerCase());
          if (pass) actual = labels;
        }
        return { pass, evidence: brief(el) + ' has ' + JSON.stringify(clean(actual, 200)) };
      });
    }

    // ── Readable text (read_page fallback) ──────────────────────────────────
    function readable(args) {
      const maxText = Math.min(Math.max(Number(args.maxText) || 8000, 500), 50000);
      const maxLinks = Math.min(Math.max(Number(args.maxLinks) || 150, 0), 500);
      const body = document.body || document.documentElement;
      // Readability-style: the block holding the most paragraph text wins.
      let main = document.querySelector('main, [role="main"], article');
      if (!main || clean(main.innerText, 100000).length < 200) {
        const score = new Map();
        for (const p of body.querySelectorAll('p, pre, blockquote, li')) {
          const len = clean(p.textContent, 100000).length;
          if (len < 40) continue;
          const links = Array.from(p.querySelectorAll('a')).reduce((s, a) => s + (a.textContent || '').length, 0);
          const v = Math.max(0, len - links);
          for (let el = p.parentElement, w = 1; el && w > 0.2; el = el.parentElement, w /= 2) score.set(el, (score.get(el) || 0) + v * w);
        }
        let best = null;
        let bestScore = 0;
        for (const [el, s] of score) if (s > bestScore) { best = el; bestScore = s; }
        main = best && clean(best.innerText, 100000).length >= 200 ? best : body;
      }
      let text = String(main.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      const truncated = text.length > maxText;
      if (truncated) text = text.slice(0, maxText - 1) + '…';
      const headings = [];
      for (const h of body.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')) {
        if (headings.length >= 60) break;
        if (!isVisible(h)) continue;
        const m = /^h([1-6])$/.exec(h.localName);
        const t = clean(h.innerText || h.textContent, 160);
        if (t) headings.push({ level: Number(h.getAttribute('aria-level')) || (m ? Number(m[1]) : 2), text: t });
      }
      const links = [];
      const seenLinks = new Set();
      let linksTotal = 0;
      for (const a of document.links) {
        let href = '';
        try { href = new URL(a.href, location.href).href; } catch (_) { continue; }
        if (!/^https?:/i.test(href)) continue;
        const t = clean(a.innerText || a.getAttribute('aria-label') || a.title || '', 120);
        if (!t) continue;
        const k = t + '\u0000' + href;
        if (seenLinks.has(k)) continue;
        seenLinks.add(k);
        linksTotal++;
        if (links.length < maxLinks && isVisible(a)) links.push({ text: t, href: clean(href, MAX_URL) });
      }
      const out = { url: location.href, title: document.title, text, truncated, headings, links, linksTotal };
      if (!text) out.emptyBecause = whyEmpty(body);
      return out;
    }
    // Why the readable text is empty, as far as the page lets us tell: still
    // loading, nothing rendered, content in a closed shadow root or a
    // cross-origin iframe (neither can be read from here), or only hidden.
    function whyEmpty(body) {
      const why = [];
      const rs = document.readyState;
      if (rs !== 'complete') why.push('the document is still ' + rs + ': read again once it has loaded');
      if (!body.childElementCount) {
        why.push('nothing is rendered yet (the body has no elements): a script-built page may still be starting, wait_for it and read again');
        return why;
      }
      let closed = 0;
      let frames = 0;
      let sameOriginFrames = 0;
      let walked = 0;
      const stack = [body];
      while (stack.length && walked < 5000) {
        const el = stack.pop();
        walked++;
        if (el.localName && el.localName.includes('-') && !el.shadowRoot && !el.childElementCount && !(el.textContent || '').trim()) closed++;
        if (el.localName === 'iframe' || el.localName === 'frame') {
          let doc = null;
          try { doc = el.contentDocument; } catch (_) { doc = null; }
          if (doc) sameOriginFrames++; else frames++;
        }
        for (const k of el.children) stack.push(k);
        if (el.shadowRoot) for (const k of el.shadowRoot.children) stack.push(k);
      }
      if (closed) why.push(closed + ' custom element(s) have no light-DOM content: their text is probably in a closed shadow root, which cannot be read (use snapshot or a css locator)');
      if (frames) why.push(frames + ' iframe(s) show another origin, which cannot be read from here');
      if (sameOriginFrames) why.push(sameOriginFrames + ' same-origin iframe(s) hold the content: readable text covers the top document only, use snapshot');
      if ((body.textContent || '').trim()) why.push('the page has text but none of it is visible (hidden by CSS)');
      if (!why.length) why.push('the page has no visible text');
      return why;
    }

    // The DOM as HTML, with every value a password manager would guard
    // removed from the copy (never from the page).
    const SECRET_NAME = /(token|csrf|xsrf|secret|key|nonce|auth|session|pass)/i;
    function html() {
      const clone = document.documentElement.cloneNode(true);
      for (const i of clone.querySelectorAll('input')) {
        const t = (i.getAttribute('type') || '').toLowerCase();
        const nm = (i.getAttribute('name') || '') + ' ' + (i.getAttribute('id') || '');
        if (t === 'password' || (t === 'hidden' && SECRET_NAME.test(nm)) || SENSITIVE_AUTOCOMPLETE.test(i.getAttribute('autocomplete') || '')) {
          i.removeAttribute('value');
        }
      }
      for (const m of clone.querySelectorAll('meta[name]')) {
        if (SECRET_NAME.test(m.getAttribute('name') || '')) m.removeAttribute('content');
      }
      let out = '<!doctype html>' + clone.outerHTML;
      let truncated = false;
      if (out.length > MAX_HTML) { out = out.slice(0, MAX_HTML); truncated = true; }
      return { url: location.href, title: document.title, html: out, truncated };
    }

    function drainResources() {
      const out = resources.splice(0, resources.length);
      const dropped = droppedResources; droppedResources = 0;
      const agentRequests = agentNet.splice(0, agentNet.length);
      const droppedAgentRequests = droppedAgentNet; droppedAgentNet = 0; agentBodyBytes = 0;
      return { resources: out, dropped, agentRequests, droppedAgentRequests, lastResourceMsAgo: Date.now() - lastResourceAt, perf: perfDrain() };
    }

    function info() {
      return { doc: DOC_ID, url: location.href, title: document.title, readyState: document.readyState, lastResourceMsAgo: Date.now() - lastResourceAt };
    }

    async function evaluate(args) {
      // Indirect eval: global scope of THIS world, not the page's.
      let v = (0, eval)(String(args.expression));
      if (v && typeof v.then === 'function') v = await v;
      let json;
      try { json = JSON.stringify(v === undefined ? null : v); } catch (_) { json = JSON.stringify(String(v)); }
      if (json === undefined) json = 'null';
      if (json.length > 100000) json = JSON.stringify(json.slice(0, 100000) + '… [truncated]');
      return { result: JSON.parse(json) };
    }

    // `type({fromEval})` / `fill({fromEval})` (#139): evaluate an expression in
    // THIS document and hand the string to Rust, which types it into a field of
    // the same document. The value goes to Rust only; the agent never gets it
    // (see tools.rs `type_from_eval`). Errors never carry it either: a thrown
    // message is withheld, because a page can put the value in it.
    //
    // A value equal to, or containing, what a password field of this document
    // holds is refused. That catches the direct copy and nothing cleverer (a
    // transformed or partial value gets through): documented, not a guarantee.
    async function evalValue(args) {
      if (args.expectOrigin && location.origin !== args.expectOrigin) {
        throw new Error('refused: the tab left ' + String(args.expectOrigin).slice(0, 200) + ' before the expression ran');
      }
      let v;
      try {
        v = (0, eval)(String(args.expression));
        if (v && typeof v.then === 'function') v = await v;
      } catch (_) {
        throw new Error('the fromEval expression threw an error (its message is withheld: it could carry the value)');
      }
      if (typeof v === 'number' || typeof v === 'boolean') v = String(v);
      if (typeof v !== 'string') throw new Error('the fromEval expression must give a string, number or boolean (got ' + (v === null ? 'null' : typeof v) + ')');
      if (v.length > 10000) throw new Error('the fromEval value is longer than 10000 characters');
      if (v) {
        let secrets = [];
        try { secrets = Array.from(document.querySelectorAll('input')).filter((el) => isPassword(el) && el.value).map((el) => el.value); } catch (_) {}
        if (secrets.some((p) => v === p || (p.length >= 4 && v.includes(p)))) {
          throw new Error('refused: the value comes from a password field, and a password never moves to another field through fromEval');
        }
      }
      return { value: v, origin: location.origin, doc: DOC_ID };
    }

    // ── Test-run action markers ─────────────────────────────────────────────
    // During an agent's test run (run_script + astral.test) each action is
    // shown on the page: a box around the target, a ripple at the click point
    // and a caption. For the person watching the tab and for the run's
    // screenshots. It lives in a CLOSED shadow root under an aria-hidden,
    // pointer-events:none host, and the caption is CSS generated content, so
    // snapshots, find/verify* and hit-testing (elementFromPoint, the click
    // occlusion check) never see it. It follows its element (requestAnimationFrame
    // loop, cancelled by clearMarks), removes itself after holdMs and on
    // clearMarks (end of the run); a navigation takes it away with the page.
    let markHost = null;
    let markRootEl = null;
    let markTimer = 0;
    let markFrame = 0;
    const MARK_CSS = ':host{all:initial}' +
      '.box{position:fixed;border:3px solid #ff3b6b;border-radius:6px;box-shadow:0 0 0 4px rgba(255,59,107,.25);transition:opacity .3s}' +
      '.dot{position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:#ff3b6b;box-shadow:0 0 0 3px #fff}' +
      '.ring{position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:3px solid #ff3b6b;animation:astral-ripple 1s ease-out infinite}' +
      '@keyframes astral-ripple{from{transform:scale(1);opacity:1}to{transform:scale(4);opacity:0}}' +
      '.cap{position:fixed;max-width:60vw;padding:6px 10px;border-radius:8px;background:rgba(20,20,28,.92);color:#fff;font:600 13px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 14px rgba(0,0,0,.35)}' +
      '.cap::after{content:attr(data-caption)}';
    function markRoot(onRoot) {
      if (markHost && markHost.isConnected && markRootEl) return markRootEl;
      const host = document.createElement('astral-test-marker');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
      markRootEl = host.attachShadow({ mode: 'closed' });
      (onRoot ? document.documentElement : (document.body || document.documentElement)).appendChild(host);
      markHost = host;
      return markRootEl;
    }
    function clearMarks() {
      cueReset();
      clearTimeout(markTimer);
      markTimer = 0;
      if (markFrame) cancelAnimationFrame(markFrame);
      markFrame = 0;
      if (markHost) markHost.remove();
      markHost = null;
      markRootEl = null;
      return { cleared: true };
    }
    function markAction(args) {
      let rect = null;
      let sensitive = false;
      let password = false;
      let markEl = null;
      if (markFrame) cancelAnimationFrame(markFrame);
      markFrame = 0;
      if (args.ref || args.locator) {
        try {
          const el = target(args);
          sensitive = isSensitive(el);
          password = isPassword(el);
          if (el.ownerDocument === document) {
            bringIntoView(el);
            const r = el.getBoundingClientRect();
            if (r.width > 0 || r.height > 0) { rect = r; markEl = el; }
          }
        } catch (_) {}
      }
      cueReset();
      const root = markRoot();
      root.innerHTML = '';
      const style = document.createElement('style');
      style.textContent = MARK_CSS;
      root.appendChild(style);
      const add = (cls, css) => { const d = document.createElement('div'); d.className = cls; d.style.cssText = css; root.appendChild(d); return d; };
      let boxEl = null;
      let dotEl = null;
      let ringEl = null;
      let capEl = null;
      const vw = innerWidth;
      const vh = innerHeight;
      let x = null;
      let y = null;
      if (rect) {
        x = Math.round(rect.left + rect.width / 2);
        y = Math.round(rect.top + rect.height / 2);
        boxEl = add('box', `left:${rect.left - 4}px;top:${rect.top - 4}px;width:${rect.width + 8}px;height:${rect.height + 8}px`);
        if (args.pointer !== false) {
          ringEl = add('ring', `left:${x}px;top:${y}px`);
          dotEl = add('dot', `left:${x}px;top:${y}px`);
        }
      }
      // {text} is what is being typed: masked for a password or other
      // sensitive field, which the caller learns from `sensitive`.
      const typed = sensitive ? '••••••' : String(args.typed == null ? '' : args.typed).slice(0, 60);
      // Guide mode sends the wording to use for a sensitive field.
      const sc = sensitive && args.secretCaptions;
      const caption = (sc ? String(password ? sc.password : sc.other) : String(args.caption || '').replace('{text}', typed)).slice(0, 160);
      const capPos = (r) => ({
        top: r ? (r.bottom + 44 < innerHeight ? r.bottom + 12 : Math.max(8, r.top - 40)) : 12,
        left: r ? Math.max(8, Math.min(r.left, innerWidth - 320)) : 12,
      });
      if (caption) {
        const p = capPos(rect);
        capEl = add('cap', `left:${p.left}px;top:${p.top}px`);
        capEl.setAttribute('data-caption', caption);
      }
      // Follow the element while the marker is shown: the action may change
      // the layout (an error message pushes the button down). Each frame the
      // marker is re-placed from a fresh rect. If the element leaves the DOM
      // (or has no box any more) the marker is hidden, not left behind: a
      // box over the wrong element misleads more than no box. The loop is
      // cancelled by clearMarks and when the hold ends.
      if (markEl) {
        const follow = () => {
          markFrame = 0;
          if (!markHost || !markRootEl) return;
          const show = markEl.isConnected;
          const r = show ? markEl.getBoundingClientRect() : null;
          const visible = !!r && (r.width > 0 || r.height > 0);
          for (const d of [boxEl, dotEl, ringEl, capEl]) if (d) d.style.visibility = visible ? '' : 'hidden';
          if (visible) {
            const cx = Math.round(r.left + r.width / 2);
            const cy = Math.round(r.top + r.height / 2);
            if (boxEl) {
              boxEl.style.left = (r.left - 4) + 'px';
              boxEl.style.top = (r.top - 4) + 'px';
              boxEl.style.width = (r.width + 8) + 'px';
              boxEl.style.height = (r.height + 8) + 'px';
            }
            for (const d of [dotEl, ringEl]) if (d) { d.style.left = cx + 'px'; d.style.top = cy + 'px'; }
            if (capEl) { const p = capPos(r); capEl.style.left = p.left + 'px'; capEl.style.top = p.top + 'px'; }
          }
          markFrame = requestAnimationFrame(follow);
        };
        markFrame = requestAnimationFrame(follow);
      }
      clearTimeout(markTimer);
      const hold = Math.min(Math.max(Number(args.holdMs) || 2500, 300), 15000);
      markTimer = setTimeout(clearMarks, hold);
      return {
        found: !!rect, sensitive, password, x, y, vw, vh,
        box: rect ? { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) } : null,
      };
    }

    // ── Action cues (#112) ──────────────────────────────────────────────────
    // While an agent acts on a shared tab the person watching sees its pointer
    // glide to the target, a ripple on a click and a ring on a field being
    // typed in. Same host and closed shadow root as the test-run markers
    // (pointer-events:none, aria-hidden, isolated world), so snapshots, find,
    // verify* and hit-testing never see it. CSS transitions only, no rAF loop:
    // nothing runs while idle, and the cue removes itself CUE_IDLE_MS after
    // the last action. Never carries text: a typed value is not shown, and a
    // sensitive field gets the ring only. A test-run marker showing takes
    // precedence (it already draws the pointer).
    const CUE_IDLE_MS = 1600;
    const CUE_CSS = '.cue{position:fixed;left:0;top:0;width:0;height:0}' +
      '.cp{position:fixed;left:0;top:0;width:20px;height:24px;background:#4f46e5;clip-path:polygon(0 0,0 100%,28% 76%,48% 100%,66% 91%,46% 68%,80% 68%);transition-property:transform;transition-timing-function:cubic-bezier(.22,.8,.3,1)}' +
      '.cr{position:fixed;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid #4f46e5;opacity:0;animation:astral-cue-ripple .55s ease-out}' +
      '@keyframes astral-cue-ripple{from{transform:scale(.3);opacity:.9}to{transform:scale(1.6);opacity:0}}' +
      '.cf{position:fixed;border:2px solid #4f46e5;border-radius:5px;box-shadow:0 0 0 3px rgba(79,70,229,.22)}' +
      '.cl{position:fixed;right:14px;bottom:14px;max-width:60vw;padding:5px 9px;border-radius:7px;background:rgba(79,70,229,.94);color:#fff;font:600 12px/1.3 ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';
    let cueBox = null;
    let cuePointer = null;
    let cueRing = null;
    let cueAt = null;
    let cueTimer = 0;
    function cueReset() {
      clearTimeout(cueTimer);
      cueTimer = 0;
      if (cueBox) cueBox.remove();
      cueBox = null; cuePointer = null; cueRing = null;
      // cueAt is kept: the next cue starts from where the pointer was.
    }
    function cueIdle() {
      cueReset();
      cueAt = null;
      // Take the host away only when no test-run marker is using it.
      if (markHost && !markTimer) { markHost.remove(); markHost = null; markRootEl = null; }
    }
    function cueHide() {
      if (cueBox) cueBox.style.display = 'none';
      return { hidden: !!cueBox };
    }
    function ensureCueBox() {
      const root = markRoot(true);
      if (!cueBox) {
        cueBox = document.createElement('div');
        cueBox.className = 'cue';
        // A constructable stylesheet: a `<style>` element in the shadow root
        // would be refused by a page whose CSP has a strict style-src.
        let sheeted = false;
        try {
          if (!root.__cueSheet) {
            const sh = new CSSStyleSheet();
            sh.replaceSync(CUE_CSS);
            root.adoptedStyleSheets = [...root.adoptedStyleSheets, sh];
            root.__cueSheet = true;
          }
          sheeted = true;
        } catch (_) {}
        if (!sheeted) {
          const st = document.createElement('style');
          st.textContent = CUE_CSS;
          cueBox.appendChild(st);
        }
        root.appendChild(cueBox);
        cuePointer = null; cueRing = null;
      }
    }
    // `astral.fetch` (#138): no element to point at, so a small label says what
    // is being requested. Method and path only, never the query or a body.
    function cueFetch(args) {
      return cueLabel(('astral.fetch ' + String(args.method || 'GET') + ' ' + String(args.path || '')).slice(0, 120));
    }
    // `astral.upload` (#151) draws the same label: the file names and sizes,
    // never a path (Astral's Rust side only ever sends names).
    function cueLabel(text) {
      ensureCueBox();
      cueBox.style.display = '';
      const old = cueBox.querySelector('.cl');
      if (old) old.remove();
      const l = document.createElement('div');
      l.className = 'cl';
      l.textContent = String(text).slice(0, 120);
      cueBox.appendChild(l);
      clearTimeout(cueTimer);
      cueTimer = setTimeout(cueIdle, CUE_IDLE_MS);
      return { drawn: true, doc: DOC_ID };
    }
    function cue(args) {
      // A test-run marker already shows this action.
      if (markHost && markTimer) return { drawn: false };
      const kind = String(args.kind || '');
      if (kind === 'fetch') return cueFetch(args);
      if (kind === 'upload') return cueLabel('astral.upload ' + String(args.label || ''));
      let el = null;
      if (args.ref || args.locator) { try { el = target(args); } catch (_) {} }
      else if (kind === 'key') { el = document.activeElement; if (el === document.body || el === document.documentElement) el = null; }
      if (!el || el.ownerDocument !== document) return { drawn: false };
      bringIntoView(el);
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 || r.height > 0)) return { drawn: false };
      const moveMs = Math.min(Math.max(Number(args.moveMs) || 0, 0), 1000);
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      ensureCueBox();
      cueBox.style.display = '';
      if (!cuePointer) {
        cuePointer = document.createElement('div');
        cuePointer.className = 'cp';
        const from = cueAt || { x: Math.max(0, x - 70), y: Math.max(0, y - 50) };
        cuePointer.style.transitionDuration = '0ms';
        cuePointer.style.transform = 'translate(' + from.x + 'px,' + from.y + 'px)';
        cueBox.appendChild(cuePointer);
        void cuePointer.getBoundingClientRect(); // commit the start before the move
      }
      cuePointer.style.transitionDuration = moveMs + 'ms';
      cuePointer.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      cueAt = { x, y };
      if (cueRing) { cueRing.remove(); cueRing = null; }
      if (kind === 'type' || kind === 'select' || kind === 'key') {
        cueRing = document.createElement('div');
        cueRing.className = 'cf';
        cueRing.style.cssText = 'left:' + (r.left - 3) + 'px;top:' + (r.top - 3) + 'px;width:' + (r.width + 6) + 'px;height:' + (r.height + 6) + 'px';
        cueBox.appendChild(cueRing);
      }
      if (kind === 'click') {
        const rp = document.createElement('div');
        rp.className = 'cr';
        rp.style.cssText = 'left:' + x + 'px;top:' + y + 'px;animation-delay:' + moveMs + 'ms;animation-fill-mode:backwards';
        cueBox.appendChild(rp);
        setTimeout(() => rp.remove(), moveMs + 700);
      }
      clearTimeout(cueTimer);
      cueTimer = setTimeout(cueIdle, CUE_IDLE_MS + moveMs);
      return { drawn: true, doc: DOC_ID };
    }

    // ── Screenshot evidence (#134, #136, #139) ─────────────────────────────
    // `shotBegin` prepares one screenshot and `shotEnd` undoes it: it finds
    // the region (a selector or a clip in document px), paints opaque boxes
    // over `mask` selectors and over every password field (best effort: the
    // light DOM and open shadow roots of this document; not iframes, canvas
    // or a value the page shows some other way), and can draw a read-only
    // DevTools drawer from data Astral's host already redacted (never
    // headers; every string goes in as textContent). The boxes are part of
    // the page's pixels, so the image leaves the engine already covered.
    // Same closed shadow root and isolated world as the cues: snapshots and
    // find never see it. Removed by shotEnd, whatever happened in between.
    let shotHost = null;
    let shotRoot = null;
    let shotExpected = 0;
    // Which begin owns the cover, and the host's inline style as it read back
    // after being set (a page that edits it from a script changes it).
    let shotToken = null;
    let shotCss = '';
    let shotSeq = 0;
    // Scrollable ancestors that scrollIntoView moved (restored by shotEnd) and
    // the document boxes of the annotated elements when they were drawn.
    let shotAnc = new Map();
    let shotAnnoRects = [];
    const SHOT_MAX_MASKS = 500;
    // The inline declarations the cover host needs to be seen; every one is
    // !important, which beats any page stylesheet rule, !important or not.
    const SHOT_HOST_CSS = 'position:absolute!important;left:0!important;top:0!important;width:0!important;height:0!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;visibility:visible!important;opacity:1!important;transform:none!important;filter:none!important;clip-path:none!important;mix-blend-mode:normal!important;clip:auto!important;mask:none!important;contain:none!important;content-visibility:visible!important;zoom:1!important;';
    function shotDeep(sel, onlyInputs) {
      const out = [];
      const walk = (root) => {
        let list;
        try { list = root.querySelectorAll(sel); } catch (_) { throw new Error('invalid CSS selector: ' + String(sel).slice(0, 80)); }
        for (const el of list) out.push(el);
        for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
      };
      walk(document);
      return onlyInputs ? out.filter(isSensitive) : out;
    }
    // The state of the cover as the engine took the picture: still in the
    // document, still showing, still holding every box it was given. The
    // host discards the image when this says otherwise (a page can remove or
    // hide the cover from its own scripts).
    // A property an engine does not report (undefined) is not held against the
    // cover; one it reports must be what the cover set.
    function shotSame(v, want) { return v === undefined || v === '' || v === want; }
    function shotState(token) {
      const h = shotHost;
      if (token !== undefined && token !== null && token !== shotToken) return { connected: false, intact: false, boxes: 0, expected: shotExpected, foreign: true };
      if (!h) return { connected: false, intact: false, boxes: 0, expected: shotExpected };
      const connected = h.isConnected === true;
      const boxes = shotRoot ? shotRoot.childElementCount : 0;
      let shown = false;
      try {
        const cs = getComputedStyle(h);
        shown = cs.display !== 'none' && cs.visibility === 'visible' && Number(cs.opacity) === 1 && cs.transform === 'none' && cs.filter === 'none' && cs.clipPath === 'none'
          && h.style.cssText === shotCss
          && shotSame(cs.overflow, 'visible') && shotSame(cs.position, 'absolute') && shotSame(cs.zIndex, '2147483647')
          && shotSame(cs.clip, 'auto') && shotSame(cs.maskImage === undefined ? cs.webkitMaskImage : cs.maskImage, 'none')
          && shotSame(cs.contain, 'none') && shotSame(cs.contentVisibility, 'visible');
      } catch (_) { /* unreadable: not intact */ }
      return { connected, boxes, expected: shotExpected, intact: connected && shown && boxes >= shotExpected };
    }
    function shotEnd(args) {
      const token = args && args.token;
      const state = shotState(token);
      // A token that is not the current cover's: that cover belongs to another
      // begin. It is left alone and this end reports not intact.
      if (state.foreign) return Object.assign({ cleared: false }, state);
      // Did an annotated element move or resize since its mark was drawn?
      let moved = false;
      for (const m of shotAnnoRects) {
        const r = m.el.getBoundingClientRect();
        if (!m.el.isConnected || Math.abs(r.left + window.scrollX - m.x) > 2 || Math.abs(r.top + window.scrollY - m.y) > 2 || Math.abs(r.width - m.w) > 2 || Math.abs(r.height - m.h) > 2) moved = true;
      }
      shotAnnoRects = [];
      for (const [n, p] of shotAnc) { try { n.scrollTop = p.top; n.scrollLeft = p.left; } catch (_) { /* gone */ } }
      shotAnc = new Map();
      if (shotHost) shotHost.remove();
      shotHost = null;
      shotRoot = null;
      shotToken = null;
      const s = args && args.scroll;
      if (s && typeof s.x === 'number' && typeof s.y === 'number' && (s.x !== window.scrollX || s.y !== window.scrollY)) {
        window.scrollTo({ left: s.x, top: s.y, behavior: 'instant' });
      }
      return Object.assign({ cleared: true, annotationsMoved: moved }, state);
    }

    // ── Screenshot annotations (#216) ──────────────────────────────────────
    // `annotate` arrives validated by the host (shots.rs): a fixed shape list,
    // a fixed palette, plain-text labels. Targets are resolved here, with the
    // same ref/locator code the actions use, before the cover exists (so the
    // cover can never be matched). The marks are inline SVG built with
    // createElementNS and textContent only; no HTML, no free CSS.
    const SHOT_COLORS = { red: '#e5322d', blue: '#1f6feb', green: '#1a7f37', orange: '#e8710a', yellow: '#f5c400', purple: '#8250df', black: '#111111', white: '#ffffff' };
    const SHOT_INK = { yellow: '#111111', white: '#111111' };
    const SHOT_STROKE = 3;
    const SHOT_FONT = '700 14px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
    // Text is drawn with every inherited text property pinned, so a page rule on
    // the host cannot mask, space or transform it.
    const SHOT_TEXT_STYLE = 'font:' + SHOT_FONT + ';letter-spacing:normal;word-spacing:normal;text-transform:none;-webkit-text-security:none;text-shadow:none;';
    const SHOT_MAX_ANNOTATIONS = 20;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    // scrollIntoView also scrolls every scrollable ancestor: remember where they
    // were, so shotEnd can put them back.
    function shotScrollInto(el, o) {
      let n = el;
      for (let i = 0; n && i < 40; i++) {
        n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
        if (n && n !== document.documentElement && n !== document.body && !shotAnc.has(n) && (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)) {
          shotAnc.set(n, { top: n.scrollTop, left: n.scrollLeft });
        }
      }
      el.scrollIntoView(o);
    }
    // Is the box wholly outside a scroll container it sits in (clipped away)?
    // A box that is only partly clipped is left where it is.
    function shotClipped(el, r) {
      let n = el.parentElement;
      for (let i = 0; n && i < 40; i++, n = n.parentElement) {
        if (n === document.documentElement || n === document.body) break;
        let cs = null;
        try { cs = getComputedStyle(n); } catch (_) { cs = null; }
        if (!cs || !/(auto|scroll|hidden|clip)/.test(String(cs.overflowX || cs.overflow) + ' ' + String(cs.overflowY || cs.overflow))) continue;
        const pr = n.getBoundingClientRect();
        if (r.bottom <= pr.top || r.top >= pr.bottom || r.right <= pr.left || r.left >= pr.right) return true;
      }
      return false;
    }
    // Find the elements the shapes point at. A target that is not found is an
    // error naming the annotation. With no region and no fullPage, the first
    // element that is off screen is scrolled into view (shotEnd scrolls back).
    function shotResolve(list, autoScroll) {
      if (!Array.isArray(list)) throw new Error('annotate must be a list');
      if (list.length > SHOT_MAX_ANNOTATIONS) throw new Error('annotate takes at most ' + SHOT_MAX_ANNOTATIONS + ' shapes');
      let scrolled = false;
      return list.map((a, i) => {
        const where = 'annotate[' + i + '] (' + String(a && a.shape).slice(0, 20) + ')';
        const spot = (s, what) => {
          if (!s || typeof s !== 'object') throw new Error(where + ': ' + what + ' is missing');
          if (typeof s.x === 'number' && typeof s.y === 'number') return { x: s.x, y: s.y };
          let el;
          try { el = s.ref ? resolve(s.ref) : locate(s.locator); } catch (e) { throw new Error(where + ': ' + what + ': ' + (e && e.message ? e.message : String(e))); }
          const r = el.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0)) throw new Error(where + ': ' + what + ' has no box on screen (not rendered)');
          if (autoScroll && !scrolled && (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth || shotClipped(el, r))) {
            shotScrollInto(el, { block: 'center', inline: 'nearest', behavior: 'instant' });
            scrolled = true;
          }
          return { el };
        };
        return { a, t: spot(a.target, 'the target'), f: a.from ? spot(a.from, 'from') : null, where };
      });
    }
    // Draw the resolved marks as one SVG over the whole document, below the
    // mask boxes (appended before them) so a password cover stays on top.
    function shotDrawAnnotations(root, o, items, docW, docH, view) {
      const mk = (tag, attrs, text) => {
        const n = document.createElementNS(SVG_NS, tag);
        for (const k of Object.keys(attrs || {})) n.setAttribute(k, String(attrs[k]));
        if (text != null) n.textContent = text;
        return n;
      };
      const svg = mk('svg', { width: docW, height: docH, viewBox: '0 0 ' + docW + ' ' + docH });
      // `all:initial` first: nothing the page sets on the host (stroke-opacity, text
      // properties, filters…) inherits into the marks.
      svg.style.cssText = 'all:initial;display:block;position:absolute;left:0;top:0;overflow:visible;pointer-events:none;';
      const boxOf = (s) => {
        if (s.el) {
          const r = s.el.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0)) return null;
          return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, pt: false };
        }
        return { x: s.x - 20, y: s.y - 20, w: 40, h: 40, pt: true };
      };
      const num = (v) => Math.round(v * 10) / 10;
      // A light pill gets a dark edge so a white or yellow one still shows on a white page.
      const edge = (color) => (SHOT_INK[color] ? '#111111' : '#ffffff');
      const pill = (x, y, text, color) => {
        const w = Math.min(text.length * 8.2 + 16, 520);
        const px = Math.max(4, Math.min(x, docW - w - 4));
        const g = mk('g');
        g.appendChild(mk('rect', { x: num(px), y: num(y), width: num(w), height: 24, rx: 6, fill: SHOT_COLORS[color], stroke: edge(color), 'stroke-width': 1.5 }));
        const t = mk('text', { x: num(px + 8), y: num(y + 17), fill: SHOT_INK[color] || '#ffffff', stroke: 'none', style: SHOT_TEXT_STYLE }, text);
        g.appendChild(t);
        return g;
      };
      const labelAbove = (b, text, color) => pill(b.x, b.y - 32 >= 4 ? b.y - 32 : b.y + b.h + 8, text, color);
      const highlights = [];
      const marks = [];
      const skipped = [];
      const outside = [];
      const rects = [];
      let drawn = 0;
      items.forEach((it, idx) => {
        const a = it.a;
        const b = boxOf(it.t);
        if (!b) { skipped.push(idx); return; }
        drawn++;
        for (const s of [it.t, it.f]) {
          if (s && s.el) { const r = s.el.getBoundingClientRect(); rects.push({ el: s.el, x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height }); }
        }
        if (view) {
          const vx = b.x + o.left;
          const vy = b.y + o.top;
          if (vx + b.w <= view.x || vx >= view.x + view.w || vy + b.h <= view.y || vy >= view.y + view.h) outside.push(idx);
        }
        const color = Object.hasOwn(SHOT_COLORS, a.color) ? a.color : 'red';
        const stroke = { fill: 'none', stroke: SHOT_COLORS[color], 'stroke-width': SHOT_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const label = a.text != null ? String(a.text) : null;
        if (a.shape === 'highlight') {
          highlights.push({ x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 });
        } else if (a.shape === 'rect') {
          marks.push(mk('rect', Object.assign({ x: num(b.x - 4), y: num(b.y - 4), width: num(b.w + 8), height: num(b.h + 8), rx: 4 }, stroke)));
          if (label) marks.push(labelAbove(b, label, color));
        } else if (a.shape === 'circle') {
          if (b.w > b.h * 3) {
            // A wide element (an input): a pill that hugs it, not a huge flat ellipse.
            const px = Math.min(16, b.w * 0.08);
            const py = Math.min(8, b.h * 0.4);
            marks.push(mk('rect', Object.assign({ x: num(b.x - px), y: num(b.y - py), width: num(b.w + 2 * px), height: num(b.h + 2 * py), rx: num((b.h + 2 * py) / 2) }, stroke)));
          } else {
            // Square-ish: an ellipse through the corners, with the extra capped.
            const rx = b.w / 2 + Math.min(b.w / 2 * 0.25 + 6, 40);
            const ry = b.h / 2 + Math.min(b.h / 2 * 0.25 + 6, 40);
            marks.push(mk('ellipse', Object.assign({ cx: num(cx), cy: num(cy), rx: num(rx), ry: num(ry) }, stroke)));
          }
          if (label) marks.push(labelAbove(b, label, color));
        } else if (a.shape === 'step') {
          // Outside the target, never over its label: to its left, centered
          // vertically; with no room there, above its top-left corner.
          let sx = cx;
          let sy = cy;
          if (!b.pt) {
            if (b.x - 22 >= 16) { sx = b.x - 22; sy = cy; } else if (b.y - 22 >= 16) { sx = Math.max(16, b.x + 14); sy = b.y - 22; } else { sx = 16; sy = cy; }
          }
          marks.push(mk('circle', { cx: num(sx), cy: num(sy), r: 14, fill: SHOT_COLORS[color], stroke: edge(color), 'stroke-width': 2 }));
          marks.push(mk('text', { x: num(sx), y: num(sy + 5), 'text-anchor': 'middle', fill: SHOT_INK[color] || '#ffffff', stroke: 'none', style: SHOT_TEXT_STYLE }, String(a.n)));
        } else if (a.shape === 'text') {
          marks.push(b.pt ? pill(cx, cy, label || '', color) : labelAbove(b, label || '', color));
        } else if (a.shape === 'arrow') {
          let tx = cx;
          let ty = cy;
          let fx;
          let fy;
          if (it.f) {
            const fb = boxOf(it.f);
            if (fb) { fx = fb.x + fb.w / 2; fy = fb.y + fb.h / 2; }
          }
          if (fx === undefined) {
            // Outside the target and clear of its step badge (on the left): the
            // tail is above its right part (below it when there is no room), the
            // label sits above the tail.
            if (b.pt) {
              fx = Math.max(6, cx - 80);
              fy = Math.max(36, cy - 60);
            } else {
              fx = b.x + b.w * 0.75;
              fy = b.y >= 100 ? b.y - 60 : b.y + b.h + 60;
            }
          }
          if (!b.pt) {
            // Stop at the edge of the box (a little outside it), not at its middle.
            const dx = cx - fx;
            const dy = cy - fy;
            const hx = b.w / 2 + 6;
            const hy = b.h / 2 + 6;
            // Where the segment from the tail to the middle enters the box.
            const entry = (d, half) => (d === 0 ? -Infinity : 1 - half / Math.abs(d));
            const t = Math.max(entry(dx, hx), entry(dy, hy));
            if (t > 0 && t < 1) { tx = fx + dx * t; ty = fy + dy * t; }
          }
          const ang = Math.atan2(ty - fy, tx - fx);
          const head = 14;
          const bx = tx - Math.cos(ang) * head * 0.8;
          const by = ty - Math.sin(ang) * head * 0.8;
          marks.push(mk('line', Object.assign({ x1: num(fx), y1: num(fy), x2: num(bx), y2: num(by) }, stroke)));
          const p = (k) => num(tx - Math.cos(ang + k) * head) + ',' + num(ty - Math.sin(ang + k) * head);
          marks.push(mk('polygon', { points: num(tx) + ',' + num(ty) + ' ' + p(0.45) + ' ' + p(-0.45), fill: SHOT_COLORS[color], stroke: SHOT_COLORS[color], 'stroke-width': 1, 'stroke-linejoin': 'round' }));
          if (label) {
            const w = Math.min(label.length * 8.2 + 16, 520);
            marks.push(pill(fx - w / 2, fy - 30 >= 4 ? fy - 30 : fy + 6, label, color));
          }
        }
      });
      if (highlights.length) {
        // Holes that overlap are merged first, so an even-odd fill cannot dim their overlap.
        let holes = highlights.slice();
        for (let again = true; again;) {
          again = false;
          outer: for (let i = 0; i < holes.length; i++) {
            for (let j = i + 1; j < holes.length; j++) {
              const p = holes[i];
              const q = holes[j];
              if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) {
                const x = Math.min(p.x, q.x);
                const y = Math.min(p.y, q.y);
                holes.splice(j, 1);
                holes[i] = { x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y };
                again = true;
                break outer;
              }
            }
          }
        }
        // One even-odd path: the whole document minus one hole per target.
        let d = 'M0 0H' + docW + 'V' + docH + 'H0Z';
        for (const h of holes) d += 'M' + num(h.x) + ' ' + num(h.y) + 'h' + num(h.w) + 'v' + num(h.h) + 'h' + num(-h.w) + 'Z';
        svg.appendChild(mk('path', { d, 'fill-rule': 'evenodd', fill: '#000000', 'fill-opacity': 0.6, stroke: 'none' }));
        // A ring round each target so it reads on dark pages too: white inside a dark edge.
        for (const h of holes) {
          const ring = { x: num(h.x), y: num(h.y), width: num(h.w), height: num(h.h), rx: 4, fill: 'none' };
          svg.appendChild(mk('rect', Object.assign({}, ring, { stroke: '#000000', 'stroke-opacity': 0.7, 'stroke-width': 6 })));
          svg.appendChild(mk('rect', Object.assign({}, ring, { stroke: '#ffffff', 'stroke-width': 2.5 })));
        }
      }
      for (const m of marks) svg.appendChild(m);
      root.appendChild(svg);
      shotAnnoRects = rects;
      return { drawn, skipped, outside };
    }
    // Whatever fails after the page was scrolled or the cover painted is undone
    // here: the scroll, the scrolled ancestors and the cover all go back.
    function shotBegin(args) {
      shotEnd({});
      const scroll = { x: window.scrollX, y: window.scrollY };
      try {
        return shotBeginRun(args, scroll);
      } catch (e) {
        shotEnd({ scroll });
        throw e;
      }
    }
    function shotBeginRun(args, scroll) {
      let region = null;
      if (args.selector) {
        const el = shotDeep(String(args.selector), false).find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
        if (!el) throw new Error('no visible element matches the selector');
        shotScrollInto(el, { block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        region = { x: Math.floor(r.left), y: Math.floor(r.top), w: Math.ceil(r.width), h: Math.ceil(r.height) };
      } else if (args.clip) {
        const c = args.clip;
        const de = document.documentElement;
        const docW = Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0);
        const docH = Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0);
        if (c.x >= docW || c.y >= docH) throw new Error('the clip is outside the page (the page is ' + docW + 'x' + docH + ' CSS px)');
        const inView = c.x >= scroll.x && c.y >= scroll.y && c.x + c.w <= scroll.x + window.innerWidth && c.y + c.h <= scroll.y + window.innerHeight;
        if (!inView) window.scrollTo({ left: c.x, top: c.y, behavior: 'instant' });
        region = { x: c.x - window.scrollX, y: c.y - window.scrollY, w: c.w, h: c.h };
      } else if (args.viewport) {
        region = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
      }
      let annotations = [];
      if (args.annotate && args.annotate.length) {
        annotations = shotResolve(args.annotate, !args.selector && !args.clip && !args.fullPage);
      }
      // Sensitive fields first; then the caller's selectors. Over the cap is an
      // error, never a slice: a field that fell off the end would be photographed.
      const wantSet = new Set(shotDeep('input', true));
      for (const sel of (args.masks || [])) for (const el of shotDeep(String(sel), false)) wantSet.add(el);
      if (wantSet.size > SHOT_MAX_MASKS) throw new Error('too many elements to mask (' + wantSet.size + ', at most ' + SHOT_MAX_MASKS + '): use a narrower mask selector or a smaller region');
      const wants = [...wantSet];
      const host = document.createElement('astral-shot-cover');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = SHOT_HOST_CSS;
      const root = host.attachShadow({ mode: 'closed' });
      document.documentElement.appendChild(host);
      shotHost = host;
      shotRoot = root;
      shotCss = host.style.cssText;
      const token = 'shot' + (++shotSeq) + '-' + Math.random().toString(36).slice(2);
      shotToken = token;
      const o = host.getBoundingClientRect();
      const box = (css, text) => { const d = document.createElement('div'); d.style.cssText = css; if (text != null) d.textContent = text; root.appendChild(d); return d; };
      // Under the mask boxes: a password cover is always drawn on top.
      let annotatedInfo = { drawn: 0, skipped: [], outside: [] };
      if (annotations.length) {
        const de = document.documentElement;
        // clientWidth/Height, not innerWidth/Height: the inner size counts a
        // classic scrollbar, and an SVG that wide would add scrollable overflow.
        const docW = Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0, de.clientWidth);
        const docH = Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0, de.clientHeight);
        const view = region || (args.fullPage ? null : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
        annotatedInfo = shotDrawAnnotations(root, o, annotations, docW, docH, view);
      }
      let masked = 0;
      for (const el of wants) {
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        box('position:absolute;background:#000;left:' + (r.left - o.left - 2) + 'px;top:' + (r.top - o.top - 2) + 'px;width:' + (r.width + 4) + 'px;height:' + (r.height + 4) + 'px');
        masked++;
      }
      let drawn = false;
      const dr = args.drawer;
      if (dr && typeof dr === 'object') {
        drawn = true;
        const mono = 'font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;';
        const panel = box('position:fixed;left:0;right:0;bottom:0;height:min(48vh,400px);box-sizing:border-box;display:flex;flex-direction:column;background:#1b1c21;color:#e6e6ea;border-top:1px solid #3b3c45;' + mono);
        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex;gap:14px;align-items:center;padding:5px 10px;border-bottom:1px solid #3b3c45;background:#24252c;font:600 11px/1.2 -apple-system,BlinkMacSystemFont,sans-serif;';
        for (const [i, t] of ['Network'].entries()) { const b = document.createElement('div'); b.textContent = t; b.style.cssText = 'padding:3px 0;color:' + (i === 0 ? '#fff;border-bottom:2px solid #7c83ff' : '#9a9aa6'); bar.appendChild(b); }
        const note = document.createElement('div');
        note.textContent = 'redacted capture';
        note.style.cssText = 'margin-left:auto;color:#9a9aa6;font-weight:500';
        bar.appendChild(note);
        panel.appendChild(bar);
        const body = document.createElement('div');
        body.style.cssText = 'display:flex;flex:1;min-height:0;';
        panel.appendChild(body);
        const list = document.createElement('div');
        list.style.cssText = 'flex:' + (dr.detail ? '0 0 42%' : '1') + ';overflow:hidden;border-right:' + (dr.detail ? '1px solid #3b3c45' : '0') + ';';
        for (const row of (dr.rows || []).slice(0, 40)) {
          const d = document.createElement('div');
          d.textContent = String(row.text).slice(0, 200);
          d.style.cssText = 'padding:2px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' + (row.selected ? 'background:#34365a;' : '') + (row.bad ? 'color:#ff8a8a;' : '');
          list.appendChild(d);
        }
        if (!(dr.rows || []).length) { const d = document.createElement('div'); d.textContent = 'No requests captured yet.'; d.style.cssText = 'padding:8px 10px;color:#9a9aa6'; list.appendChild(d); }
        body.appendChild(list);
        if (dr.detail) {
          const pane = document.createElement('div');
          pane.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;';
          const head = document.createElement('div');
          head.textContent = String(dr.detail.title).slice(0, 200);
          head.style.cssText = 'padding:4px 10px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          const tabs = document.createElement('div');
          tabs.style.cssText = 'padding:0 10px 4px;color:#9a9aa6;border-bottom:1px solid #3b3c45;';
          tabs.textContent = String(dr.detail.tab);
          const pre = document.createElement('div');
          pre.textContent = String(dr.detail.text).slice(0, 6000);
          pre.style.cssText = 'flex:1;min-height:0;overflow:hidden;white-space:pre-wrap;word-break:break-all;padding:6px 10px;';
          pane.appendChild(head); pane.appendChild(tabs); pane.appendChild(pre);
          body.appendChild(pane);
        }
      }
      shotExpected = root.childElementCount;
      return { token, region, masked, drawn, annotated: annotatedInfo.drawn, skipped: annotatedInfo.skipped, outside: annotatedInfo.outside, scroll, changed: masked > 0 || drawn || annotatedInfo.drawn > 0 || scroll.x !== window.scrollX || scroll.y !== window.scrollY };
    }

    // close_tab: how many fields hold something the user typed and nothing has
    // sent. Counts only; never a value, and password fields are not looked at.
    function dirtyForms() {
      let n = 0;
      for (const el of document.querySelectorAll('input, textarea, select')) {
        if (el.tagName === 'INPUT') {
          const t = (el.type || 'text').toLowerCase();
          if (t === 'password' || t === 'hidden' || t === 'file' || t === 'button' || t === 'submit' || t === 'reset' || t === 'image') continue;
          if (t === 'checkbox' || t === 'radio') { if (el.checked !== el.defaultChecked) n++; continue; }
        }
        if (el.tagName === 'SELECT') { if (Array.from(el.options).some((o) => o.selected !== o.defaultSelected)) n++; continue; }
        if (el.value !== el.defaultValue) n++;
      }
      for (const el of document.querySelectorAll('[contenteditable=""], [contenteditable="true"]')) {
        if (document.activeElement === el && (el.textContent || '').trim()) n++;
      }
      return { dirty: n };
    }

    const OPS = {
      dirtyForms, snapshot, find, point, click, type, submitCheck, focusField, checkField, select, pressKey, focusTarget, scroll, waitFor,
      uploadTarget, uploadBegin, uploadChunk, uploadApply, uploadAbort,
      verifyText, verifyElement, verifyValue, readable, html, drainResources, info, evaluate, evalValue, probe: probeResult,
      markAction, clearMarks, cue, cueHide, shotBegin, shotEnd,
      // The responsive layout probe (js/layout.js, appended to this library
      // by scripts.rs): looked up at call time, so its load order is free.
      layoutCheck: (a) => layout().check(a),
      layoutMarks: (a) => layout().marks(a),
      layoutClear: () => layout().clear(),
      layoutMeasure: () => layout().measure(),
    };
    function layout() {
      const l = globalThis.__astralLayout;
      if (!l) throw new Error('the layout probe is not loaded in this page');
      return l;
    }

    async function call(op, argsJson) {
      try {
        const fn = Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op] : null;
        if (!fn) throw new Error('unknown op ' + String(op).slice(0, 40));
        const args = argsJson ? JSON.parse(argsJson) : {};
        // An action tied to the document a cue was drawn in (#112): if the
        // page navigated during the pointer's glide, this is a new document.
        if (args && args.expectDoc != null && args.expectDoc !== DOC_ID) throw new Error('the page changed while the pointer moved (a new document loaded): nothing was done, look again and retry');
        const value = await fn(args || {});
        return JSON.stringify({ ok: true, value });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 700) });
      }
    }
    const api = { call };
    if (globalThis.__ASTRAL_DEVMCP_TEST__ === true) {
      api.__test = { submitCheck, submitCheckEl, shape, onlyInteractive, serialize, mergeTexts, describe, fnv1a, stableToken, matchText, KEY_RE, inpAdd, inpValue, clsAdd, perfSnapshot };
    }
    return Object.freeze(api);
  })();
}
