// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { sanitizeArticleHtml } from './article-html';

describe('sanitizeArticleHtml', () => {
  it('drops onerror from images and keeps the image lazy', () => {
    const out = sanitizeArticleHtml('<img src=x onerror=alert(1)>');
    expect(out).not.toMatch(/onerror/i);
    expect(out).toContain('loading="lazy"');
    expect(out).toContain('decoding="async"');
  });

  it('removes svg with onload', () => {
    const out = sanitizeArticleHtml('<p>a</p><svg/onload=alert(1)><circle/></svg>');
    expect(out).not.toMatch(/svg|onload/i);
    expect(out).toContain('<p>a</p>');
  });

  it('removes meta refresh', () => {
    const out = sanitizeArticleHtml('<meta http-equiv=refresh content="0;url=https://evil.test"><p>x</p>');
    expect(out).not.toMatch(/meta|refresh|evil/i);
  });

  it('removes style attributes and style elements', () => {
    const out = sanitizeArticleHtml(
      '<style>body{display:none}</style><div style="position:fixed;inset:0">hi</div>',
    );
    expect(out).not.toMatch(/style|position/i);
    expect(out).toContain('hi');
  });

  it.each([
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java&#x09;script:alert(1)',
    '&#106;avascript:alert(1)',
    'JaVaScRiPt&colon;alert(1)',
    'data:text/html,hello',
    'vbscript:x',
  ])('neutralises href %j', (href) => {
    const out = sanitizeArticleHtml(`<a href="${href}">x</a>`);
    expect(out).not.toMatch(/javascript|vbscript|data:/i);
    expect(out).toContain('>x</a>');
  });

  it('removes forms and controls', () => {
    const out = sanitizeArticleHtml(
      '<form action="https://evil.test"><input name=a><button>go</button></form><p>t</p>',
    );
    expect(out).not.toMatch(/<form|<input|<button|evil/i);
    expect(out).toContain('<p>t</p>');
  });

  it('removes iframe, object, base and link', () => {
    const out = sanitizeArticleHtml(
      '<base href="https://evil.test/"><link rel=stylesheet href=x><iframe src=x></iframe><object data=x></object>ok',
    );
    expect(out).toBe('ok');
  });

  it('keeps allowed links and forces rel', () => {
    const out = sanitizeArticleHtml(
      '<a href="https://a.test" target="_blank">a</a><a href="http://b.test">b</a><a href="mailto:x@y.test">c</a>',
    );
    expect(out).toContain('href="https://a.test"');
    expect(out).toContain('href="http://b.test"');
    expect(out).toContain('href="mailto:x@y.test"');
    expect(out).not.toContain('target');
    expect(out.match(/rel="noopener noreferrer"/g)).toHaveLength(3);
  });

  it('keeps allowed structure', () => {
    const html =
      '<h2>T</h2><ul><li>a</li></ul><blockquote>q</blockquote><pre><code>c</code></pre>' +
      '<table><tbody><tr><td>1</td></tr></tbody></table><figure><img src="https://a.test/i.png" alt="i"><figcaption>f</figcaption></figure>';
    const out = sanitizeArticleHtml(html);
    for (const tag of ['h2', 'ul', 'blockquote', 'pre', 'code', 'table', 'figure', 'figcaption']) {
      expect(out).toContain(`<${tag}`);
    }
  });

  it('drops srcset, sizes and data attributes', () => {
    const out = sanitizeArticleHtml('<img src="https://a.test/i.png" srcset="x 2x" sizes="1px" data-x="1">');
    expect(out).not.toMatch(/srcset|sizes|data-x/);
  });

  it('memoizes the result for the same input', () => {
    const html = '<p onclick="x()">same</p>';
    expect(sanitizeArticleHtml(html)).toBe(sanitizeArticleHtml(html));
    expect(sanitizeArticleHtml('')).toBe('');
  });
});
