// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

const OUT = resolve(__dirname, '../../../crates/astral-mcp/js/reader.js');

/**
 * The injected reader script (#119), run against fixture pages in jsdom.
 * Not proven here: a real WKWebView isolated world; only the script's logic.
 */

const PARA =
  'The committee met on Tuesday to discuss the long-running proposal, and after several hours of debate the members agreed on a revised schedule, a smaller budget and a firm date for the public hearing.';

const ARTICLE = `<!doctype html><html lang="en"><head><title>Council agrees new schedule | The Daily</title></head><body>
<header><nav><a href="/">Home</a><a href="/news">News</a><a href="/about">About</a></nav></header>
<main><article>
<h1>Council agrees new schedule</h1>
<p class="byline">By Ada Writer</p>
<p>${PARA}</p>
<p>${PARA} <a href="/hearing">Details of the hearing</a> were published later.</p>
<img src="/img/hall.jpg" alt="The council hall">
<p>${PARA}</p>
<p>${PARA}</p>
<script>window.stolen = 1</script>
</article></main>
<aside><ul><li><a href="/a">Ad</a></li></ul></aside>
<footer>Copyright</footer></body></html>`;

const HOME = `<!doctype html><html><head><title>Home</title></head><body>
<nav><a href="/a">One</a><a href="/b">Two</a><a href="/c">Three</a></nav>
<ul><li><a href="/1">Story</a></li><li><a href="/2">Story</a></li></ul></body></html>`;

let before = '';

function run(html: string, op: string, args: object = {}) {
  document.open();
  document.write(html);
  document.close();
  before = document.documentElement.outerHTML;
  // eslint-disable-next-line no-eval
  (0, eval)(readFileSync(OUT, 'utf8'));
  const raw = (globalThis as unknown as { __astralReader: { call(o: string, a: string): string } }).__astralReader.call(op, JSON.stringify(args));
  return JSON.parse(raw) as { ok: boolean; value?: any; error?: string };
}

describe('reader script', () => {
  it('detects an article page and not a link list', () => {
    expect(run(ARTICLE, 'readerDetect').value).toEqual({ readerable: true });
    expect(run(HOME, 'readerDetect').value).toEqual({ readerable: false });
  });

  it('extracts title, byline, text and images, leaving the page untouched', () => {
    const r = run(ARTICLE, 'readerExtract', { maxChars: 50000 });
    expect(r.ok).toBe(true);
    const a = r.value.article;
    expect(a.title).toContain('Council agrees new schedule');
    expect(a.text).toContain('revised schedule');
    expect(a.text).not.toContain('Copyright');
    expect(a.html).toContain('<img');
    expect(a.html).toContain('hall.jpg');
    expect(a.truncated).toBe(false);
    // Readability worked on a clone: the page's own DOM is byte-for-byte what it was.
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('readerText caps the text, reports the full length and omits html', () => {
    const a = run(ARTICLE, 'readerText', { maxChars: 500 }).value.article;
    expect(a.text.length).toBeLessThanOrEqual(500);
    expect(a.truncated).toBe(true);
    expect(a.length).toBeGreaterThan(500);
    expect('html' in a).toBe(false);
  });

  it('returns no article for a page without one, and an error for an unknown op', () => {
    expect(run(HOME, 'readerText').value.article).toBeNull();
    expect(run(HOME, 'nope').ok).toBe(false);
  });

  it('readerText gives an article only to a page that passes the readerable check; the view does not need to', () => {
    const SHORT = `<!doctype html><html><body><p>${PARA}</p><p>${PARA}</p></body></html>`;
    expect(run(SHORT, 'readerDetect').value.readerable).toBe(false);
    expect(run(SHORT, 'readerText').value.article).toBeNull();
    expect(run(SHORT, 'readerExtract').value.article).not.toBeNull();
  });

  it('stays under the host cap by UTF-8 size: drops the HTML, then shortens the text, instead of failing', () => {
    const big = `<p>${'é'.repeat(900)} ${'ü'.repeat(900)}</p>`.repeat(450);
    const page = `<!doctype html><html><body><article><h1>Big</h1>${big}</article></body></html>`;
    const raw = (() => {
      run(page, 'readerDetect');
      return (globalThis as unknown as { __astralReader: { call(o: string, a: string): string } }).__astralReader.call('readerExtract', JSON.stringify({ maxChars: 200000 }));
    })();
    expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(1_900_000);
    const a = JSON.parse(raw).value.article;
    expect(a.truncated || a.htmlTruncated).toBe(true);
    expect(a.text.length).toBeGreaterThan(1000);
  });
});
