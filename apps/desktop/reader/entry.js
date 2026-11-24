// Astral reader extraction (#119). Bundled by `build.mjs` into
// `crates/astral-mcp/js/reader.js`, which the host evaluates in the isolated
// content world (never the page's own world), once per call through
// `callAsyncJavaScript`. Nothing here is installed in the page between calls.
//
// Ops (the page-side contract; Rust and the frontend mirror these shapes):
//   readerDetect                  -> { readerable: boolean }
//   readerExtract {maxChars,html} -> { article: Article | null }
//   readerText    {maxChars}      -> same, `html` omitted (the agent's read_page),
//                                    and only when the page passes isProbablyReaderable
//
// Readability works on a CLONE of the document; the page is never modified.
// Every string returned is page-derived and untrusted: the frontend sanitises
// `html` before drawing it and the agent's tool wraps `text` as untrusted data.
import { Readability, isProbablyReaderable } from '@mozilla/readability';

const MAX_ELEMS = 20000;
const MAX_HTML = 600000;
// Under this, Readability has found a fragment, not an article.
const MIN_TEXT = 200;
// The host refuses a reply over 2,000,000 bytes (commands/reader.rs). Stay under
// it by UTF-8 size: drop the HTML first (the view then shows the plain text),
// then shorten the text, rather than fail.
const MAX_REPLY_BYTES = 1900000;

const encoder = new TextEncoder();
const byteLen = (s) => encoder.encode(s).length;

function clip(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function tidy(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function detect() {
  try {
    return { readerable: isProbablyReaderable(document) };
  } catch (_) {
    return { readerable: false };
  }
}

function extract(opts) {
  const maxChars = Math.min(Math.max(Number(opts.maxChars) || 12000, 500), 200000);
  const wantHtml = opts.html === true;
  if (opts.requireReaderable && !detect().readerable) return { article: null };
  const copy = document.cloneNode(true);
  const parsed = new Readability(copy, { maxElemsToParse: MAX_ELEMS, keepClasses: false }).parse();
  if (!parsed || !parsed.textContent) return { article: null };
  const text = tidy(parsed.textContent);
  if (text.length < MIN_TEXT) return { article: null };
  const article = {
    url: location.href,
    title: clip(parsed.title, 300),
    byline: parsed.byline ? clip(parsed.byline, 200) : null,
    siteName: parsed.siteName ? clip(parsed.siteName, 100) : null,
    lang: parsed.lang ? clip(parsed.lang, 20) : null,
    excerpt: parsed.excerpt ? clip(parsed.excerpt, 500) : null,
    length: text.length,
    truncated: text.length > maxChars,
    text: clip(text, maxChars),
  };
  if (wantHtml) {
    const html = String(parsed.content || '');
    article.html = html.length > MAX_HTML ? '' : html;
    article.htmlTruncated = html.length > MAX_HTML;
  }
  return { article };
}

globalThis.__astralReader = {
  call(op, argsJson) {
    try {
      let args = {};
      try { args = argsJson ? JSON.parse(argsJson) : {}; } catch (_) { args = {}; }
      let value;
      if (op === 'readerDetect') value = detect();
      else if (op === 'readerExtract') value = extract({ ...args, html: true });
      else if (op === 'readerText') value = extract({ ...args, html: false, requireReaderable: true });
      else return JSON.stringify({ ok: false, error: 'unknown reader op ' + String(op).slice(0, 40) });
      let out = JSON.stringify({ ok: true, value });
      const a = value && value.article;
      if (a && byteLen(out) > MAX_REPLY_BYTES) {
        if (a.html) {
          a.html = '';
          a.htmlTruncated = true;
          out = JSON.stringify({ ok: true, value });
        }
        // Lop the text by the overshoot (x2: a char may be several bytes), then re-check.
        for (let i = 0; i < 6 && byteLen(out) > MAX_REPLY_BYTES; i++) {
          const over = byteLen(out) - MAX_REPLY_BYTES;
          a.text = clip(a.text, Math.max(500, a.text.length - over * 2 - 1000));
          a.truncated = true;
          out = JSON.stringify({ ok: true, value });
        }
      }
      return out;
    } catch (e) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
    }
  },
};
