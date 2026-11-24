// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isReaderCandidateUrl, readerHtml, readerLinkTarget } from './reader';

describe('reader helpers', () => {
  it('only web pages are candidates', () => {
    expect(isReaderCandidateUrl('https://example.com/a')).toBe(true);
    expect(isReaderCandidateUrl('http://example.com/')).toBe(true);
    for (const u of ['about:blank', 'file:///etc/hosts', 'javascript:alert(1)', 'not a url', '', null, undefined]) {
      expect(isReaderCandidateUrl(u)).toBe(false);
    }
  });

  it('sanitises the extracted HTML: no scripts, handlers, iframes, forms or styles', () => {
    const hostile =
      '<p onclick="steal()">Hello <a href="javascript:steal()">bad</a> <a href="https://ok.example/x">ok</a></p>' +
      '<script>steal()</script><iframe src="https://evil.example"></iframe>' +
      '<form action="https://evil.example"><input name="pw"><button>Go</button></form>' +
      '<img src="https://img.example/a.jpg" onerror="steal()" style="position:fixed">' +
      '<style>body{display:none}</style><svg onload="steal()"></svg>';
    const out = readerHtml({ html: hostile, text: 'x' });
    expect(out).not.toMatch(/<script|<iframe|<form|<input|<button|<style|<svg|onclick|onerror|onload|javascript:|style=/i);
    expect(out).toContain('Hello');
    expect(out).toContain('href="https://ok.example/x"');
    expect(out).toContain('src="https://img.example/a.jpg"');
  });

  it('falls back to escaped paragraphs when there is no HTML', () => {
    const out = readerHtml({ text: 'First <b>para</b>\n\nSecond & last' });
    expect(out).toBe('<p>First &lt;b&gt;para&lt;/b&gt;</p><p>Second &amp; last</p>');
  });

  it('links go to http(s) only', () => {
    expect(readerLinkTarget('https://a.example/x?y=1')).toBe('https://a.example/x?y=1');
    for (const h of ['javascript:alert(1)', '#top', 'mailto:a@b.c', 'data:text/html,x', '', null]) {
      expect(readerLinkTarget(h)).toBeNull();
    }
  });
});
