/*astral-devmcp:layout*/
// Astral — the responsive layout probe (#39).
//
// One source for every engine: `scripts.rs` appends this file to `agent.js`,
// so it runs wherever the agent library runs (WKWebView, WebView2,
// WebKitGTK, Chrome/Lightpanda over CDP in astral-test), in the same isolated
// world. `agent.js` exposes it as the ops `layoutCheck`, `layoutMarks` and
// `layoutClear`.
//
// `check(opts)` measures the page as laid out right now and returns findings
// for six rules:
//
//   horizontal-overflow  the document is wider than the viewport; each finding
//                        names an element that escapes it (its box, or its
//                        unbreakable text, passes the right edge)
//   overlap              two visible text or interactive boxes intersect by
//                        more than `overlapPx` in both directions
//                        (ancestor/descendant pairs never count)
//   text-clipped         text cut by overflow: hidden/clip, or a long word
//                        that overflows its own box
//   offscreen            an interactive element partly or wholly outside the
//                        horizontal viewport
//   tap-target           an interactive element smaller than tapMin (error) or
//                        tapWarn (warning) CSS px; touch viewports only
//   small-text           text under minFont CSS px (computed); small screens only
//
// Rects are CSS pixels in DOCUMENT coordinates (scroll offsets added), so a
// full-page screenshot can be outlined with them (`marks`). Nothing here
// changes the page except `marks`, which draws in a closed shadow root that
// `clear` removes. Every string returned is page-derived: Rust validates and
// caps all of it.
if (!globalThis.__astralLayout) {
  globalThis.__astralLayout = (function () {
    'use strict';

    const RULES = ['horizontal-overflow', 'overlap', 'text-clipped', 'offscreen', 'tap-target', 'small-text'];
    const MAX_ELEMENTS = 6000;
    const MAX_CANDIDATES = 800;
    const MAX_FINDINGS = 200;
    const MARK_TAG = 'astral-layout-marks';
    const OWN_TAGS = { 'astral-test-marker': 1, 'astral-layout-marks': 1 };
    const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1, BR: 1, WBR: 1, svg: 1 };
    const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[tabindex]:not([tabindex="-1"]),[contenteditable=""],[contenteditable="true"]';

    const num = (v, d, lo, hi) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
    };
    const r1 = (n) => Math.round(n);

    function ident(s) {
      return /^[A-Za-z_][\w-]*$/.test(s) ? s : null;
    }

    // A short selector for a person or an agent to find the element: #id when
    // it is unique, else up to five tag.class:nth-of-type steps.
    function cssPath(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el === document.documentElement) return 'html';
      if (el === document.body) return 'body';
      const id = el.id && ident(el.id);
      if (id && document.querySelectorAll('#' + id).length === 1) return '#' + id;
      const parts = [];
      let e = el;
      while (e && e.nodeType === 1 && parts.length < 5) {
        if (e === document.body) { parts.unshift('body'); break; }
        if (e === document.documentElement) { parts.unshift('html'); break; }
        const eid = e.id && ident(e.id);
        if (eid && e !== el && document.querySelectorAll('#' + eid).length === 1) { parts.unshift('#' + eid); break; }
        let p = e.tagName.toLowerCase();
        const cls = Array.prototype.filter.call(e.classList || [], (c) => ident(c)).slice(0, 2);
        if (cls.length) p += '.' + cls.join('.');
        const parent = e.parentElement;
        if (parent) {
          const same = Array.prototype.filter.call(parent.children, (c) => c.tagName === e.tagName);
          if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(e) + 1) + ')';
        }
        parts.unshift(p);
        e = parent;
      }
      return parts.join(' > ');
    }

    function ownText(el) {
      let s = '';
      for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue;
      return s.replace(/\s+/g, ' ').trim();
    }

    // The union of the element's own text nodes' boxes (viewport coords).
    function textRect(el) {
      const range = document.createRange();
      let u = null;
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        u = u ? { left: Math.min(u.left, r.left), top: Math.min(u.top, r.top), right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom) }
          : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
      return u;
    }

    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    function inter(a, b) {
      return { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
    }
    const w = (r) => r.right - r.left;
    const h = (r) => r.bottom - r.top;

    function check(opts) {
      opts = opts || {};
      const t0 = Date.now();
      const tol = num(opts.overlapPx, 1, 0, 50);
      const tapMin = num(opts.tapMin, 24, 1, 200);
      const tapWarn = Math.max(tapMin, num(opts.tapWarn, 44, 1, 200));
      const minFont = num(opts.minFont, 12, 1, 100);
      const maxFindings = num(opts.max, 50, 1, MAX_FINDINGS);
      const want = new Set(Array.isArray(opts.rules) && opts.rules.length ? opts.rules.filter((r) => RULES.indexOf(r) >= 0) : RULES);
      const de = document.documentElement;
      const body = document.body;
      const vw = de.clientWidth || innerWidth;
      const vh = innerHeight;
      const sx = scrollX;
      const sy = scrollY;
      const touch = typeof opts.touch === 'boolean' ? opts.touch : !!(matchMedia && matchMedia('(pointer: coarse)').matches);
      const smallScreen = typeof opts.smallText === 'boolean' ? opts.smallText : innerWidth <= 600;
      const lang = (de.getAttribute('lang') || '').trim();

      // Ignored selectors: invalid ones are reported, never thrown.
      const ignore = [];
      const badIgnore = [];
      for (const s of Array.isArray(opts.ignore) ? opts.ignore.slice(0, 100) : []) {
        try { document.querySelector(String(s)); ignore.push(String(s)); } catch (_) { badIgnore.push(String(s).slice(0, 120)); }
      }
      const ignoreSel = ignore.join(',');
      const ignored = (el) => {
        if (!ignoreSel) return false;
        try { return !!el.closest(ignoreSel); } catch (_) { return false; }
      };

      const styles = new Map();
      const cs = (el) => {
        let s = styles.get(el);
        if (!s) { s = getComputedStyle(el); styles.set(el, s); }
        return s;
      };
      const isScroll = (v) => v === 'auto' || v === 'scroll' || v === 'overlay';
      const clips = (v) => v !== 'visible';

      // The part of the viewport-coords rect not clipped by ancestors, and
      // whether an ancestor scrolls horizontally (its content is reachable).
      const clipCache = new Map();
      function clipOf(el) {
        const hit = clipCache.get(el);
        if (hit) return hit;
        let r = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
        let scrollX = false;
        for (let p = el.parentElement; p && p !== de && p !== body; p = p.parentElement) {
          const s = cs(p);
          if (clips(s.overflowX) || clips(s.overflowY)) {
            const b = p.getBoundingClientRect();
            if (clips(s.overflowX)) { r.left = Math.max(r.left, b.left); r.right = Math.min(r.right, b.right); if (isScroll(s.overflowX)) scrollX = true; }
            if (clips(s.overflowY)) { r.top = Math.max(r.top, b.top); r.bottom = Math.min(r.bottom, b.bottom); }
          }
          if (s.position === 'fixed') break;
        }
        const out = { rect: r, scrollX };
        clipCache.set(el, out);
        return out;
      }

      function visible(el) {
        const s = cs(el);
        if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0) return null;
        if (typeof el.checkVisibility === 'function') {
          try { if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null; } catch (_) {}
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return null;
        if (el.closest('[aria-hidden="true"],[inert]')) return null;
        return r;
      }

      // ── Walk ──────────────────────────────────────────────────────────────
      const all = [];
      let truncatedWalk = false;
      if (body) {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, {
          acceptNode(n) {
            if (OWN_TAGS[n.localName]) return NodeFilter.FILTER_REJECT;
            if (SKIP_TAGS[n.tagName] || SKIP_TAGS[n.localName]) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          },
        });
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (all.length >= MAX_ELEMENTS) { truncatedWalk = true; break; }
          all.push(n);
        }
      }

      const items = [];
      for (const el of all) {
        if (ignored(el)) continue;
        const r = visible(el);
        if (!r) continue;
        let interactive = false;
        try { interactive = el.matches(INTERACTIVE) && !el.disabled; } catch (_) {}
        const text = ownText(el);
        items.push({ el, r, interactive, text });
      }

      const findings = [];
      const counts = {};
      const docRect = (r) => ({ x: r1(r.left + sx), y: r1(r.top + sy), w: r1(Math.max(0, w(r))), h: r1(Math.max(0, h(r))) });
      function add(rule, severity, el, rect, message, fix, extra) {
        counts[rule] = (counts[rule] || 0) + 1;
        const f = { rule, severity, selector: cssPath(el), rect: docRect(rect), message, fix };
        const t = ownText(el);
        if (t) f.text = t.slice(0, 80);
        if (extra) Object.assign(f, extra);
        findings.push(f);
      }

      // Is el (or the nearest ancestor that is a flex/grid item) a flex/grid
      // child whose min-width is still `auto`?
      function minWidthAuto(el) {
        for (let e = el, i = 0; e && e !== body && i < 4; e = e.parentElement, i++) {
          const p = e.parentElement;
          if (!p) break;
          const pd = cs(p).display;
          if (/flex|grid/.test(pd) && cs(e).minWidth === 'auto') return e;
        }
        return null;
      }
      const hyphenFix = lang ? 'overflow-wrap: anywhere (or hyphens: auto, which works with <html lang="' + lang.slice(0, 20) + '">)'
        : 'overflow-wrap: anywhere, or hyphens: auto together with a lang attribute on <html> (e.g. <html lang="en">)';
      function wrapFix(el) {
        const item = minWidthAuto(el);
        const base = hyphenFix + ' on ' + cssPath(el);
        return item ? 'min-width: 0 on the flex/grid child ' + cssPath(item) + ', then ' + base : base;
      }

      // ── horizontal-overflow ─────────────────────────────────────────────
      const docWidth = Math.max(de.scrollWidth, body ? body.scrollWidth : 0);
      if (want.has('horizontal-overflow') && docWidth > vw + tol) {
        let named = 0;
        for (const it of items) {
          const { el, r } = it;
          const c = clipOf(el);
          if (c.scrollX || c.rect.right < vw + tol) continue; // inside a clip or a horizontal scroller
          const s = cs(el);
          const parent = el.parentElement;
          const parentRight = parent && parent !== body && parent !== de ? Math.min(parent.getBoundingClientRect().right, vw) : vw;
          if (r.right > vw + tol && parentRight <= vw + tol) {
            const sw = s.width;
            let fix;
            const item = minWidthAuto(el);
            if (/^(IMG|VIDEO|CANVAS|IFRAME|svg)$/.test(el.tagName)) fix = 'max-width: 100%; height: auto on ' + cssPath(el);
            else if (item) fix = 'min-width: 0 on the flex/grid child ' + cssPath(item) + ' (and flex-wrap: wrap on its row if it holds several items)';
            else if (/px$/.test(sw) && parseFloat(sw) > vw) fix = 'replace the fixed width (' + sw + ') with max-width: 100% (or width: min(' + sw + ', 100%))';
            else fix = 'max-width: 100% on ' + cssPath(el) + ', or let its content wrap (flex-wrap: wrap)';
            add('horizontal-overflow', 'error', el, r, 'the page is ' + r1(docWidth) + ' px wide in a ' + r1(vw) + ' px viewport: this element reaches ' + r1(r.right) + ' px', fix);
            named++;
          } else if (it.text && s.display !== 'inline' && r.right <= vw + tol && el.scrollWidth > el.clientWidth + tol && !clips(s.overflowX)) {
            const tr = textRect(el);
            if (tr && tr.right > vw + tol) {
              add('horizontal-overflow', 'error', el, { left: r.left, top: r.top, right: tr.right, bottom: r.bottom }, 'the page is ' + r1(docWidth) + ' px wide in a ' + r1(vw) + ' px viewport: an unbreakable word in this element reaches ' + r1(tr.right) + ' px', wrapFix(el));
              named++;
            }
          }
          if (named >= 20) break;
        }
        if (!named) add('horizontal-overflow', 'error', de, { left: 0, top: -sy, right: docWidth, bottom: vh - sy }, 'the page is ' + r1(docWidth) + ' px wide in a ' + r1(vw) + ' px viewport', 'find the element wider than the viewport: max-width: 100% on media, min-width: 0 on flex/grid children, overflow-wrap: anywhere on long words');
      }

      // ── text-clipped ────────────────────────────────────────────────────
      if (want.has('text-clipped')) {
        for (const it of items) {
          const { el, r } = it;
          if (!it.text || it.text.length < 2) continue;
          const s = cs(el);
          if (s.display === 'inline' || el.clientWidth <= 0) continue;
          const over = el.scrollWidth - el.clientWidth;
          if (over <= tol) continue;
          if (clips(s.overflowX)) {
            if (isScroll(s.overflowX)) continue; // the user can scroll to it
            if (s.textOverflow === 'ellipsis') continue; // deliberate truncation
            add('text-clipped', 'error', el, r, 'text is cut off: ' + r1(over) + ' of ' + r1(el.scrollWidth) + ' px are hidden by overflow: ' + s.overflowX, 'let it wrap (white-space: normal; ' + hyphenFix + '), or show the truncation with text-overflow: ellipsis');
          } else {
            const tr = textRect(el);
            if (tr && tr.right > r.right + tol) {
              add('text-clipped', 'error', el, { left: r.left, top: r.top, right: tr.right, bottom: r.bottom }, 'a long word overflows its container by ' + r1(tr.right - r.right) + ' px', wrapFix(el));
            }
          }
        }
      }

      // ── offscreen ───────────────────────────────────────────────────────
      if (want.has('offscreen')) {
        for (const it of items) {
          if (!it.interactive) continue;
          const { el, r } = it;
          const c = clipOf(el);
          if (c.scrollX) continue;
          const seen = inter(box(r), c.rect);
          if (w(seen) <= 1 || h(seen) <= 1) continue; // clipped away: not on screen at all
          const pos = cs(el).position;
          if (r.right <= 0 && (pos === 'absolute' || pos === 'fixed')) continue; // a skip link or an off-canvas menu
          if (r.right > vw + tol || r.left < -tol) {
            const out = r.left >= vw || r.right <= 0;
            add('offscreen', 'error', el, r, (out ? 'this control is outside the viewport' : 'this control is partly outside the viewport') + ': it spans ' + r1(r.left) + '..' + r1(r.right) + ' px of a ' + r1(vw) + ' px viewport',
              'keep it inside the viewport: flex-wrap: wrap on its row, max-width: 100%, and no fixed widths or negative margins on its containers');
          }
        }
      }

      // ── tap-target (touch only) ─────────────────────────────────────────
      if (want.has('tap-target') && touch) {
        for (const it of items) {
          if (!it.interactive) continue;
          const { el, r } = it;
          const s = cs(el);
          // WCAG 2.5.8's inline exception: a link inside a sentence.
          if (el.tagName === 'A' && s.display === 'inline' && el.parentElement && ownText(el.parentElement)) continue;
          let tw = r.width;
          let th = r.height;
          if (el.labels && el.labels.length) {
            for (const l of el.labels) {
              const lr = l.getBoundingClientRect();
              tw = Math.max(tw, lr.width);
              th = Math.max(th, lr.height);
            }
          }
          const m = Math.min(tw, th);
          if (m >= tapWarn) continue;
          const severity = m < tapMin ? 'error' : 'warning';
          add('tap-target', severity, el, r, 'tap target is ' + r1(tw) + 'x' + r1(th) + ' px, under ' + (severity === 'error' ? tapMin + 'x' + tapMin + ' px (WCAG 2.2 target size minimum)' : 'the recommended ' + tapWarn + 'x' + tapWarn + ' px'),
            'min-width: ' + tapWarn + 'px; min-height: ' + tapWarn + 'px on ' + cssPath(el) + ' (or padding that makes it that big)');
        }
      }

      // ── small-text (small screens only) ─────────────────────────────────
      if (want.has('small-text') && smallScreen) {
        for (const it of items) {
          if (!it.text) continue;
          const px = parseFloat(cs(it.el).fontSize);
          if (!(px > 0) || px >= minFont) continue;
          add('small-text', 'error', it.el, textRect(it.el) || it.r, 'text is ' + (Math.round(px * 10) / 10) + ' px (computed), under ' + minFont + ' px on a small screen',
            'font-size: clamp(' + minFont + 'px, 0.75rem + 0.5vw, 1rem) on ' + cssPath(it.el) + ' (never under ' + minFont + ' px)');
        }
      }

      // ── overlap ─────────────────────────────────────────────────────────
      if (want.has('overlap')) {
        const cand = [];
        for (const it of items) {
          if (cand.length >= MAX_CANDIDATES) break;
          if (!it.interactive && !it.text) continue;
          let rr;
          if (it.interactive) rr = box(it.r);
          else {
            const tr = textRect(it.el);
            if (!tr) continue;
            // Glyph boxes may be taller than the line box: keep the element's
            // vertical extent, the text's horizontal one.
            rr = { left: tr.left, right: tr.right, top: Math.max(tr.top, it.r.top), bottom: Math.min(tr.bottom, it.r.bottom) };
          }
          rr = inter(rr, clipOf(it.el).rect);
          if (w(rr) <= tol || h(rr) <= tol) continue;
          cand.push({ el: it.el, rr });
        }
        cand.sort((a, b) => a.rr.left - b.rr.left);
        let n = 0;
        outer: for (let i = 0; i < cand.length; i++) {
          const a = cand[i];
          for (let j = i + 1; j < cand.length; j++) {
            const b = cand[j];
            if (b.rr.left >= a.rr.right - tol) break;
            if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
            const x = inter(a.rr, b.rr);
            if (w(x) > tol && h(x) > tol) {
              add('overlap', 'error', a.el, x, 'overlaps ' + cssPath(b.el) + ' by ' + r1(w(x)) + 'x' + r1(h(x)) + ' px',
                'give both room: remove the negative margin or absolute offset that stacks them, use gap in a flex/grid row, or add the intended overlay to layout.ignore',
                { related: cssPath(b.el) });
              if (++n >= 100) break outer;
            }
          }
        }
      }

      const errors = findings.filter((f) => f.severity === 'error').length;
      findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
      return {
        viewport: { width: innerWidth, height: innerHeight, clientWidth: vw, scrollWidth: docWidth, dpr: devicePixelRatio, touch, smallText: smallScreen, userAgent: String(navigator.userAgent).slice(0, 300) },
        url: String(location.href).slice(0, 500),
        lang: lang.slice(0, 20) || null,
        rules: Array.from(want),
        findings: findings.slice(0, maxFindings),
        total: findings.length,
        errors,
        warnings: findings.length - errors,
        counts,
        checked: items.length,
        truncated: truncatedWalk || findings.length > maxFindings,
        invalidIgnore: badIgnore,
        ms: Date.now() - t0,
      };
    }

    // Outline boxes (document coords) for a full-page screenshot.
    let markHost = null;
    function marks(args) {
      clear();
      const boxes = Array.isArray(args && args.boxes) ? args.boxes.slice(0, 100) : [];
      const host = document.createElement(MARK_TAG);
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:absolute!important;left:0!important;top:0!important;width:0!important;height:0!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = ':host{all:initial}.b{position:absolute;box-sizing:border-box;border:2px solid #e5484d;background:rgba(229,72,77,.12)}.b.warning{border-color:#d4a72c;background:rgba(212,167,44,.12)}' +
        '.l{position:absolute;left:-2px;top:-18px;padding:1px 5px;font:600 11px/14px -apple-system,BlinkMacSystemFont,sans-serif;color:#fff;background:#e5484d;white-space:nowrap}.warning .l{background:#d4a72c}';
      root.appendChild(style);
      let drawn = 0;
      for (const b of boxes) {
        const x = Number(b.x), y = Number(b.y), bw = Number(b.w), bh = Number(b.h);
        if (![x, y, bw, bh].every(Number.isFinite)) continue;
        const d = document.createElement('div');
        d.className = 'b' + (b.severity === 'warning' ? ' warning' : '');
        d.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + Math.max(4, bw) + 'px;height:' + Math.max(4, bh) + 'px';
        const l = document.createElement('div');
        l.className = 'l';
        l.textContent = String(b.label || '').slice(0, 40);
        d.appendChild(l);
        root.appendChild(d);
        drawn++;
      }
      document.documentElement.appendChild(host);
      markHost = host;
      return { drawn };
    }
    function clear() {
      if (markHost) markHost.remove();
      markHost = null;
      for (const n of document.querySelectorAll(MARK_TAG)) n.remove();
      return { cleared: true };
    }

    // The viewport as this document sees it (CSS px).
    function measure() {
      return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
    }

    const api = { check, marks, clear, measure, RULES };
    if (globalThis.__ASTRAL_DEVMCP_TEST__ === true) api.__test = { cssPath, inter };
    return Object.freeze(api);
  })();
}
