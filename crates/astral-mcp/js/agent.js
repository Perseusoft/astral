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
// `neuter`).
if (!globalThis.__astralDev) {
  globalThis.__astralDev = (function () {
    'use strict';

    // ── Limits ──────────────────────────────────────────────────────────────
    const MAX_NAME = 120;
    const MAX_VALUE = 200;
    const MAX_TEXT = 300;
    const MAX_URL = 300;
    const MAX_DEPTH = 80;
    const DEFAULT_MAX_CHARS = 40000;
    const HARD_MAX_CHARS = 200000;
    const MAX_HTML = 5 * 1024 * 1024;
    const MAX_RESOURCES = 1000;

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

    // ── Resource timing ─────────────────────────────────────────────────────
    // PerformanceObserver from this world observes the document's own timeline
    // (measured: see crates/astral-mcp/tests/fixtures/webkit_harness.swift). Entries
    // are buffered here and drained by Rust.
    const resources = [];
    let droppedResources = 0;
    let lastResourceAt = Date.now();
    function pushResource(e) {
      lastResourceAt = Date.now();
      if (resources.length >= MAX_RESOURCES) { resources.shift(); droppedResources++; }
      const timed = e.requestStart > 0 || e.responseStart > e.startTime;
      const ph = (a, b) => (timed && a > 0 && b >= a) ? b - a : 0;
      resources.push({
        url: String(e.name),
        initiatorType: String(e.initiatorType || ''),
        startTime: e.startTime,
        duration: e.duration,
        dns: ph(e.domainLookupStart, e.domainLookupEnd),
        connect: ph(e.connectStart, e.connectEnd),
        tls: (timed && e.secureConnectionStart > 0) ? Math.max(0, e.connectEnd - e.secureConnectionStart) : 0,
        ttfb: ph(e.requestStart, e.responseStart),
        download: ph(e.responseStart, e.responseEnd),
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

    // ── Text helpers ────────────────────────────────────────────────────────
    function clean(s, max) {
      s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
      return s.length > max ? s.slice(0, max - 1) + '…' : s;
    }
    function q(s) { return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }

    // ── Visibility ──────────────────────────────────────────────────────────
    function isHidden(el) {
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (el.hasAttribute('inert')) return true;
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
        case 'table': return 'table';
        case 'tr': return 'row';
        case 'td': return 'cell';
        case 'th': return 'columnheader';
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
      'menuitemradio', 'option', 'cell', 'columnheader', 'rowheader', 'checkbox', 'radio', 'switch',
      'treeitem', 'tooltip', 'listitem', 'paragraph', 'summary']);
    const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
      'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox',
      'menuitemradio', 'treeitem']);

    function textOf(node, depth) {
      if (depth > 12) return '';
      let out = '';
      for (const c of node.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1) {
          if (isHidden(c)) continue;
          if (c.localName === 'img') out += ' ' + (c.getAttribute('alt') || '');
          else if (isPassword(c)) continue;
          else out += ' ' + textOf(c, depth + 1);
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
    let refs = new Map();       // ref -> WeakRef<Element>
    let refOf = new WeakMap();  // Element -> ref
    let nextRef = 1;
    function resetRefs() { refs = new Map(); refOf = new WeakMap(); nextRef = 1; }
    function refFor(el) {
      let r = refOf.get(el);
      if (!r) { r = 'e' + (nextRef++); refOf.set(el, r); refs.set(r, new WeakRef(el)); }
      return r;
    }
    function resolve(ref) {
      if (typeof ref !== 'string' || !/^e\d{1,7}$/.test(ref)) throw new Error('not a ref: ' + String(ref).slice(0, 20));
      const w = refs.get(ref);
      const el = w && w.deref();
      if (!el || !el.isConnected) throw new Error('stale ref ' + ref + ': take a new snapshot');
      return el;
    }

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

    // ── Snapshot ────────────────────────────────────────────────────────────
    function snapshot(args) {
      const maxChars = Math.min(Math.max(Number(args.maxChars) || DEFAULT_MAX_CHARS, 1000), HARD_MAX_CHARS);
      let root = document.body || document.documentElement;
      if (args.ref) root = resolve(args.ref); else resetRefs();
      const lines = [];
      let size = 0;
      let truncated = false;
      let skipped = 0;
      let iframes = 0;
      let opaqueIframes = 0;
      const emit = (depth, line) => {
        if (truncated) { skipped++; return false; }
        const l = '  '.repeat(depth) + '- ' + line;
        if (size + l.length + 1 > maxChars) { truncated = true; skipped++; return false; }
        lines.push(l); size += l.length + 1; return true;
      };

      function children(node) {
        if (node.shadowRoot) return Array.from(node.shadowRoot.childNodes);
        if (node.localName === 'slot' && node.assignedNodes) {
          const a = node.assignedNodes({ flatten: true });
          if (a.length) return a;
        }
        return Array.from(node.childNodes);
      }

      function walk(node, depth, inNamedContent) {
        if (truncated && skipped > 0) { skipped++; return; }
        if (depth > MAX_DEPTH) return;
        if (node.nodeType === 3) {
          if (inNamedContent) return;
          const t = clean(node.nodeValue, MAX_TEXT);
          if (t) emit(depth, 'text: ' + t);
          return;
        }
        if (node.nodeType !== 1) return;
        const el = node;
        const tag = el.localName;
        if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'head' || tag === 'meta' || tag === 'link') return;
        if (isHidden(el)) return;
        if (el instanceof HTMLInputElement && el.type === 'hidden') return;

        let role = roleOf(el);
        const isClick = clickable(el, role);
        if (!role && (isClick || looksClickable(el))) role = 'generic';
        if (role === 'paragraph') role = null; // paragraphs flatten into text lines

        if (!role) {
          for (const c of children(el)) walk(c, depth, inNamedContent);
          return;
        }

        const name = nameOf(el, role);
        let line = role;
        if (name) line += ' ' + q(name);
        const st = states(el, role);
        for (const s of st) line += ' [' + s + ']';
        if (isPassword(el)) line += ' [password]';
        else if (isSensitive(el)) line += ' [sensitive]';
        if (role === 'generic' && !isClick) line += ' [clickable]';
        line += ' [ref=' + refFor(el) + ']';
        if (role === 'link') {
          const href = el.getAttribute('href') || '';
          if (href && !/^javascript:/i.test(href)) line += ' [url=' + clean(href, MAX_URL) + ']';
        }
        const v = valueOf(el);
        if (v != null && v !== '' && role !== 'heading') line += ': ' + q(clean(v, MAX_VALUE));

        if (tag === 'iframe' || tag === 'frame') {
          iframes++;
          let doc = null;
          try { doc = el.contentDocument; } catch (_) { doc = null; }
          if (!doc || !doc.documentElement) {
            opaqueIframes++;
            line += ' [cross-origin: opaque in phase 1]';
            const src = el.getAttribute('src');
            if (src) line += ' [src=' + clean(src, MAX_URL) + ']';
            emit(depth, line);
            return;
          }
          if (!emit(depth, line + ':')) return;
          walk(doc.body || doc.documentElement, depth + 1, false);
          return;
        }

        if (tag === 'select') {
          // Options are listed so the agent can pick one by label.
          if (!emit(depth, line + ':')) return;
          for (const o of el.options) {
            if (o.disabled && !o.selected) continue;
            emit(depth + 1, 'option ' + q(clean(o.label || o.text, MAX_NAME)) + (o.selected ? ' [selected]' : '') + (o.value !== (o.label || o.text) ? ' [value=' + clean(o.value, 80) + ']' : ''));
          }
          return;
        }

        const kids = children(el);
        const nameFromContent = NAME_FROM_CONTENT.has(role) && !!name;
        // Leaves that got their whole name from their content add nothing by
        // descending — unless an interactive element hides inside.
        const hasElementKids = kids.some((k) => k.nodeType === 1);
        if (!hasElementKids && (nameFromContent || kids.every((k) => k.nodeType !== 1 && !clean(k.nodeValue || '', 1)))) {
          emit(depth, line);
          return;
        }
        if (!emit(depth, line + ':')) return;
        const before = lines.length;
        for (const c of kids) walk(c, depth + 1, nameFromContent);
        if (lines.length === before && !truncated) {
          // Nothing below was worth a line: drop the trailing colon.
          lines[lines.length - 1] = lines[lines.length - 1].replace(/:$/, '');
        }
      }

      if (!args.ref) {
        emit(0, 'document ' + q(clean(document.title, MAX_NAME)) + ' [url=' + clean(location.href, MAX_URL) + ']');
        walk(root, 1, false);
      } else {
        walk(root, 0, false);
      }
      if (truncated) lines.push('- [truncated: the snapshot hit ' + maxChars + ' characters; ' + skipped + ' more nodes not shown. Pass a ref to snapshot a subtree, scroll, or raise maxChars]');
      return {
        url: location.href,
        title: document.title,
        tree: lines.join('\n'),
        refs: nextRef - 1,
        truncated,
        iframes,
        opaqueIframes,
      };
    }

    // ── Actions ─────────────────────────────────────────────────────────────
    function center(el) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    }
    function mouse(el, type, c, extra) {
      const Ctor = type.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, Object.assign({
        bubbles: true, cancelable: true, composed: true, view: window,
        clientX: c.x, clientY: c.y, button: 0, buttons: type.endsWith('down') ? 1 : 0,
        pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }, extra || {})));
    }
    function click(args) {
      const el = resolve(args.ref);
      if (el.disabled) throw new Error('the element is disabled');
      const c = center(el);
      let obscuredBy = null;
      try {
        const hit = document.elementFromPoint(c.x, c.y);
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) obscuredBy = hit.localName + (hit.id ? '#' + hit.id : '');
      } catch (_) {}
      const n = Math.min(Math.max(Number(args.clickCount) || 1, 1), 3);
      for (let i = 1; i <= n; i++) {
        mouse(el, 'pointerover', c); mouse(el, 'mouseover', c);
        mouse(el, 'pointerdown', c, { detail: i }); mouse(el, 'mousedown', c, { detail: i });
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
        mouse(el, 'pointerup', c, { detail: i }); mouse(el, 'mouseup', c, { detail: i });
        mouse(el, 'click', c, { detail: i });
        if (i === 2) mouse(el, 'dblclick', c, { detail: 2 });
      }
      return { clicked: true, obscuredBy, trusted: false };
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
    function type(args) {
      const el = resolve(args.ref);
      const text = String(args.text == null ? '' : args.text);
      if (isPassword(el) && !args.allowPassword) {
        throw new Error('typing into a password field is off. The user can enable it in Astral → Settings → Developer → "Type into password fields"');
      }
      if (el.disabled || el.readOnly) throw new Error('the element is disabled or read-only');
      center(el);
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const next = args.append ? el.value + text : text;
        el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }));
        nativeSetter(el).call(el, next);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el.isContentEditable) {
        if (!args.append) document.execCommand('selectAll', false);
        document.execCommand('insertText', false, text);
      } else {
        throw new Error('the element is not a text field (' + el.localName + ')');
      }
      let submitted = null;
      if (args.submit) submitted = submitFrom(el);
      return { typed: text.length, submitted };
    }

    function select(args) {
      const el = resolve(args.ref);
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
      return { selected: el.multiple ? picked : [el.value] };
    }

    function tabbables() {
      return Array.from(document.querySelectorAll('a[href],button,input,select,textarea,[tabindex],[contenteditable]'))
        .filter((e) => !e.disabled && e.tabIndex >= 0 && !isHidden(e));
    }
    function key(target, combo) {
      const parts = String(combo).split('+');
      const k = parts.pop();
      const mods = new Set(parts.map((p) => p.toLowerCase()));
      const init = {
        key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true, composed: true,
        shiftKey: mods.has('shift'), ctrlKey: mods.has('control') || mods.has('ctrl'),
        altKey: mods.has('alt'), metaKey: mods.has('meta') || mods.has('cmd'),
      };
      const down = target.dispatchEvent(new KeyboardEvent('keydown', init));
      if (down && k.length === 1) target.dispatchEvent(new KeyboardEvent('keypress', init));
      let effect = null;
      if (down) {
        if (k === 'Enter' && (target instanceof HTMLInputElement) && target.form && typeof target.form.requestSubmit === 'function') {
          target.form.requestSubmit(); effect = 'submitted';
        } else if (k === 'Tab') {
          const list = tabbables();
          const i = list.indexOf(document.activeElement);
          const next = list[(i + (init.shiftKey ? -1 : 1) + list.length) % list.length];
          if (next) { next.focus(); effect = 'focus-moved'; }
        } else if (k === 'Escape' && document.activeElement && document.activeElement.blur) {
          effect = 'escape';
        }
      }
      target.dispatchEvent(new KeyboardEvent('keyup', init));
      return effect;
    }
    function pressKey(args) {
      const combo = String(args.key || '');
      if (!/^((Shift|Control|Ctrl|Alt|Meta|Cmd)\+){0,3}[A-Za-z0-9]{1,12}$|^((Shift|Control|Ctrl|Alt|Meta|Cmd)\+){0,3}.$/.test(combo)) {
        throw new Error('unsupported key: use names like Enter, Tab, Escape, ArrowDown, a, Shift+Tab');
      }
      const target = args.ref ? resolve(args.ref) : (document.activeElement || document.body);
      const effect = key(target, combo);
      return { pressed: combo, effect, trusted: false };
    }

    function scroll(args) {
      if (args.ref) {
        const el = resolve(args.ref);
        if (args.dx || args.dy) el.scrollBy({ left: Number(args.dx) || 0, top: Number(args.dy) || 0, behavior: 'instant' });
        else el.scrollIntoView({ block: 'center', behavior: 'instant' });
      } else {
        const se = document.scrollingElement || document.documentElement;
        if (args.to === 'top') se.scrollTo({ top: 0, behavior: 'instant' });
        else if (args.to === 'bottom') se.scrollTo({ top: se.scrollHeight, behavior: 'instant' });
        else window.scrollBy({ left: Number(args.dx) || 0, top: Number(args.dy) || (window.innerHeight * 0.8), behavior: 'instant' });
      }
      const se = document.scrollingElement || document.documentElement;
      return { scrollX: window.scrollX, scrollY: window.scrollY, scrollHeight: se.scrollHeight, viewportHeight: window.innerHeight };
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
        await new Promise((r) => setTimeout(r, 100));
      }
      return { met: test(), waitedMs: timeout };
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
      return { resources: out, dropped, lastResourceMsAgo: Date.now() - lastResourceAt };
    }

    function info() {
      return { url: location.href, title: document.title, readyState: document.readyState, lastResourceMsAgo: Date.now() - lastResourceAt };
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

    const OPS = { snapshot, click, type, select, pressKey, scroll, waitFor, html, drainResources, info, evaluate };

    async function call(op, argsJson) {
      try {
        const fn = Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op] : null;
        if (!fn) throw new Error('unknown op ' + String(op).slice(0, 40));
        const args = argsJson ? JSON.parse(argsJson) : {};
        const value = await fn(args || {});
        return JSON.stringify({ ok: true, value });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 500) });
      }
    }
    return Object.freeze({ call });
  })();
}
