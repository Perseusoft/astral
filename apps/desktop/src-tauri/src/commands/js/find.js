// Find in page for browser panels (#156). Runs in the tab's isolated world
// (Developer mode's world, but nothing here needs Developer mode: the app
// calls it directly).
//
// The engines run a call body in a fresh scope, so a global set by one call is
// NOT there in the next (checked on WKWebView). The script is therefore
// stateless across calls: moving to a match (`go`) re-finds the query, repaints
// and picks the match, and the caller (Rust) remembers the query, the options
// and the current index. The highlights themselves live in the page's
// `CSS.highlights` registry, which is how `clear` finds them again.
//
//   __astralFind.run(op, argJson) -> JSON string
//     'find'   {query, matchCase, wholeWord}
//                -> {count, current, matches:[{index, snippet, y}], truncated, highlight}
//     'go'     {query, matchCase, wholeWord, from, to: <index> | 'next' | 'prev'}
//                -> {count, current, y, highlight}   (the matches are not listed)
//     'clear'  {} -> {}
//
// It never changes the page DOM (no wrapper spans) and never touches a form
// value. Matches are Ranges, painted with the CSS Custom Highlight API; where
// that is missing the current match is selected instead.
(() => {
  if (globalThis.__astralFind) return;

  const MAX_RETURNED = 500;
  const MAX_TRACKED = 10000;
  const CONTEXT = 40;
  const MAX_FRAME_DEPTH = 3;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'HEAD', 'TITLE', 'META', 'LINK']);
  const ALL = 'astral-find';
  const CUR = 'astral-find-current';
  const CSS_TEXT = `::highlight(${ALL}){background-color:#ffe066;color:#111}::highlight(${CUR}){background-color:#ff8a1f;color:#111}`;
  const WORD = /[\p{L}\p{N}_]/u;

  // Live state of the call in progress: the ranges found, and which is current.
  let ranges = [];
  let cur = -1;

  function lower(s) {
    const l = s.toLowerCase();
    if (l.length === s.length) return l;
    let out = '';
    for (const ch of s) {
      const c = ch.toLowerCase();
      out += c.length === ch.length ? c : ch;
    }
    return out;
  }

  const collapse = (s) => s.replace(/\s+/g, ' ');

  function winOf(node) {
    const d = node.ownerDocument || node;
    return d.defaultView || null;
  }

  // Is this element's text on screen? Cached per element for one run.
  function visible(el, cache) {
    if (cache.has(el)) return cache.get(el);
    let ok = true;
    try {
      if (typeof el.checkVisibility === 'function') {
        ok = el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false });
      } else {
        const w = winOf(el);
        const cs = w && w.getComputedStyle(el);
        ok = !!cs && cs.display !== 'none' && cs.visibility !== 'hidden' && el.getClientRects().length > 0;
      }
    } catch {
      ok = true;
    }
    cache.set(el, ok);
    return ok;
  }

  // The nearest ancestor that is not inline: text in the same block is
  // matched as one string, so `<b>he</b>llo` finds "hello".
  function blockOf(el, cache) {
    let n = el;
    const trail = [];
    let found = null;
    while (n && n.nodeType === 1) {
      if (cache.has(n)) { found = cache.get(n); break; }
      trail.push(n);
      const w = winOf(n);
      let d = 'block';
      try { d = w ? w.getComputedStyle(n).display : 'block'; } catch { /* keep block */ }
      // '' (no layout engine) and 'contents' have no box of their own: inline.
      if (d === '' || d === 'contents') d = 'inline';
      if (!d.startsWith('inline') || d === 'inline-block' || d === 'inline-flex' || d === 'inline-grid' || d === 'inline-table') { found = n; break; }
      n = n.parentNode && n.parentNode.nodeType === 11 ? n.parentNode.host : n.parentElement;
    }
    if (!found) found = el;
    for (const t of trail) cache.set(t, found);
    return found;
  }

  // Collect text segments: [{block, nodes:[{node, start}], text}] in document order.
  function segments(root, depth, out, vis, blk) {
    const doc = root.ownerDocument || root;
    const walker = doc.createTreeWalker(root, 1 | 4, {
      acceptNode(n) {
        if (n.nodeType === 1 && SKIP.has(n.tagName)) return 2; // reject subtree
        return 1;
      },
    });
    let seg = null;
    const flush = () => { seg = null; };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) {
        if (n.shadowRoot) { flush(); segments(n.shadowRoot, depth, out, vis, blk); flush(); }
        if (n.tagName === 'IFRAME' && depth < MAX_FRAME_DEPTH) {
          let inner = null;
          try { inner = n.contentDocument; } catch { /* cross-origin */ }
          if (inner && inner.body && visible(n, vis)) { flush(); segments(inner.body, depth + 1, out, vis, blk); flush(); }
        }
        continue;
      }
      const parent = n.parentNode && n.parentNode.nodeType === 11 ? n.parentNode.host : n.parentElement;
      if (!parent || !n.nodeValue || !visible(parent, vis)) { flush(); continue; }
      const block = blockOf(parent, blk);
      if (!seg || seg.block !== block) {
        seg = { block, nodes: [], text: '' };
        out.push(seg);
      }
      seg.nodes.push({ node: n, start: seg.text.length });
      seg.text += n.nodeValue;
    }
  }

  // Map an offset in a segment's text to (node, offset in node).
  function locate(seg, pos, end) {
    const ns = seg.nodes;
    let lo = 0;
    let hi = ns.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ns[mid].start <= pos) lo = mid; else hi = mid - 1;
    }
    // For an end offset that falls on a node boundary, stay in the earlier node.
    if (end && lo > 0 && ns[lo].start === pos) lo -= 1;
    return { node: ns[lo].node, offset: pos - ns[lo].start };
  }

  function makeRange(seg, s, e) {
    const a = locate(seg, s, false);
    const b = locate(seg, e, true);
    const r = a.node.ownerDocument.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    return r;
  }

  function wholeOk(text, s, e) {
    if (s > 0 && WORD.test(text[s - 1])) return false;
    if (e < text.length && WORD.test(text[e])) return false;
    return true;
  }

  // Document-absolute vertical position of a range in the top window, 0..1.
  function yOf(range) {
    let w = winOf(range.startContainer);
    let r;
    try { r = range.getBoundingClientRect(); } catch { return 0; }
    let top = r.top;
    for (let i = 0; w && i <= MAX_FRAME_DEPTH; i++) {
      top += w.scrollY || 0;
      const fe = w.frameElement;
      if (!fe || w === w.parent) break;
      top += fe.getBoundingClientRect().top;
      w = w.parent;
    }
    const doc = (globalThis.document && globalThis.document.documentElement) || {};
    const total = Math.max(doc.scrollHeight || 0, globalThis.innerHeight || 0, 1);
    return Math.min(1, Math.max(0, top / total));
  }

  const isOurs = (sheet) => {
    try { return sheet.cssRules.length > 0 && sheet.cssRules[0].selectorText === `::highlight(${ALL})`; } catch { return false; }
  };

  function ensureSheet(w) {
    const d = w.document;
    try {
      // The page can overwrite adoptedStyleSheets (a DOM property shared across
      // worlds), so the sheet is looked up, and re-adopted, on every paint.
      if (!Array.from(d.adoptedStyleSheets).some(isOurs)) {
        const sheet = new w.CSSStyleSheet();
        sheet.replaceSync(CSS_TEXT);
        d.adoptedStyleSheets = [...d.adoptedStyleSheets, sheet];
      }
      return true;
    } catch {
      return false;
    }
  }

  function canHighlight(w) {
    return !!(w && w.CSS && w.CSS.highlights && w.Highlight && w.CSSStyleSheet && w.document && 'adoptedStyleSheets' in w.document);
  }

  function windows(w, depth, out) {
    out.push(w);
    if (depth >= MAX_FRAME_DEPTH) return out;
    let frames = [];
    try { frames = Array.from(w.document.querySelectorAll('iframe')); } catch { /* ignore */ }
    for (const f of frames) {
      try { if (f.contentWindow && f.contentDocument) windows(f.contentWindow, depth + 1, out); } catch { /* cross-origin */ }
    }
    return out;
  }

  function unpaint() {
    for (const w of windows(globalThis, 0, [])) {
      try { w.CSS.highlights.delete(ALL); w.CSS.highlights.delete(CUR); } catch { /* no registry */ }
    }
  }

  // Returns false when some match could not be painted (so the caller reports highlight:false).
  function paint() {
    unpaint();
    const by = new Map();
    ranges.forEach((r, i) => {
      const w = winOf(r.startContainer);
      if (!by.has(w)) by.set(w, { all: [], cur: null });
      if (i === cur) by.get(w).cur = r; else by.get(w).all.push(r);
    });
    let ok = ranges.length > 0;
    for (const [w, g] of by) {
      if (!canHighlight(w) || !ensureSheet(w)) { ok = false; continue; }
      const all = new w.Highlight(...g.all);
      all.priority = 0;
      w.CSS.highlights.set(ALL, all);
      if (g.cur) {
        const c = new w.Highlight(g.cur);
        c.priority = 1;
        w.CSS.highlights.set(CUR, c);
      }
    }
    return ok;
  }

  function select(range) {
    try {
      const w = winOf(range.startContainer);
      const sel = w.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch { /* no selection API */ }
  }

  function reveal(range) {
    const node = range.startContainer;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return;
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch { /* detached */ }
    // A tall element centres its top, not the match: nudge the match itself.
    try {
      const w = winOf(node);
      const r = range.getBoundingClientRect();
      const delta = r.top + r.height / 2 - w.innerHeight / 2;
      if (Math.abs(delta) > 2 && el.getBoundingClientRect().height > w.innerHeight * 0.5) w.scrollBy(0, delta);
    } catch { /* ignore */ }
  }

  let highlightOk = false;

  function setCurrent(i) {
    cur = i;
    if (i < 0 || !ranges[i]) return;
    if (highlightOk) highlightOk = paint();
    if (!highlightOk) select(ranges[i]);
    reveal(ranges[i]);
  }

  function clear() {
    unpaint();
    // Without the highlight API the current match was shown as the selection.
    if (!canHighlight(globalThis)) {
      for (const w of windows(globalThis, 0, [])) {
        try { w.getSelection().removeAllRanges(); } catch { /* ignore */ }
      }
    }
    ranges = [];
    cur = -1;
  }

  function find(arg) {
    ranges = [];
    cur = -1;
    unpaint();
    const q = String((arg && arg.query) || '');
    const matchCase = !!(arg && arg.matchCase);
    const wholeWord = !!(arg && arg.wholeWord);
    if (!q) { clear(); return { count: 0, current: -1, matches: [], truncated: false, highlight: true }; }
    const to = arg && arg.to;
    const moving = to !== undefined && to !== null;

    const segs = [];
    segments(document, 0, segs, new Map(), new Map());
    const needle = matchCase ? q : lower(q);
    const info = []; // {seg, s, e}
    let capped = false;
    outer: for (const seg of segs) {
      const hay = matchCase ? seg.text : lower(seg.text);
      let from = 0;
      for (;;) {
        const at = hay.indexOf(needle, from);
        if (at < 0) break;
        const end = at + needle.length;
        from = at + Math.max(1, needle.length);
        if (wholeWord && !wholeOk(hay, at, end)) continue;
        if (info.length >= MAX_TRACKED) { capped = true; break outer; }
        info.push({ seg, s: at, e: end });
      }
    }

    const matches = [];
    for (const m of info) {
      try { ranges.push(makeRange(m.seg, m.s, m.e)); } catch { ranges.push(null); }
    }
    // A match that could not become a Range is dropped, keeping indices dense.
    const keep = [];
    ranges = ranges.filter((r, i) => { if (r) keep.push(info[i]); return !!r; });

    const canHl = canHighlight(globalThis);
    highlightOk = canHl;
    let start = 0;
    if (moving && ranges.length) {
      const n = ranges.length;
      const from = Number.isInteger(arg.from) ? arg.from : -1;
      if (to === 'next') start = (from + 1) % n;
      else if (to === 'prev') start = (from - 1 + n) % n;
      else if (Number.isInteger(to) && to >= 0 && to < n) start = to;
      else start = Math.min(Math.max(from, 0), n - 1);
    }
    if (ranges.length) {
      cur = start;
      if (canHl) highlightOk = paint();
      if (!highlightOk) select(ranges[start]);
      reveal(ranges[start]);
    }
    if (moving) {
      return { count: ranges.length, current: ranges.length ? start : -1, y: ranges.length ? yOf(ranges[start]) : 0, highlight: highlightOk || ranges.length === 0 };
    }

    const n = Math.min(keep.length, MAX_RETURNED);
    for (let i = 0; i < n; i++) {
      const { seg, s, e } = keep[i];
      const before = collapse(seg.text.slice(Math.max(0, s - CONTEXT * 3), s));
      const after = collapse(seg.text.slice(e, e + CONTEXT * 3));
      matches.push({
        index: i,
        snippet: {
          before: before.slice(-CONTEXT),
          match: collapse(seg.text.slice(s, e)),
          after: after.slice(0, CONTEXT),
        },
        y: yOf(ranges[i]),
      });
    }
    return { count: ranges.length, current: ranges.length ? 0 : -1, matches, truncated: capped || ranges.length > MAX_RETURNED, highlight: highlightOk || ranges.length === 0 };
  }

  globalThis.__astralFind = {
    run(op, argJson) {
      let arg = {};
      try { arg = argJson ? JSON.parse(argJson) : {}; } catch { arg = {}; }
      let out;
      if (op === 'find') out = find(arg);
      else if (op === 'go') out = find(arg);
      else if (op === 'clear') { clear(); out = {}; } else throw new Error(`unknown find op: ${op}`);
      return JSON.stringify(out);
    },
  };
})();
