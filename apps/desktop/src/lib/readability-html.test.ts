import { describe, expect, it } from 'vitest';
import { READABILITY_HTML_MAX_CHARS, capReadabilityHtml } from './readability-html';

describe('capReadabilityHtml', () => {
  it('leaves a page at the limit alone and cuts one char over', () => {
    const at = 'a'.repeat(READABILITY_HTML_MAX_CHARS);
    expect(capReadabilityHtml(at)).toBe(at);
    expect(capReadabilityHtml(at + 'a')).toHaveLength(READABILITY_HTML_MAX_CHARS);
  });

  it('keeps the worst-case JSON body under the gateway default cap', () => {
    // Control characters are the worst case: JSON writes each as six bytes.
    const body = JSON.stringify({ url: 'https://example.com/' + 'a'.repeat(2028), html: capReadabilityHtml('\u0001'.repeat(5_000_000)) });
    expect(Buffer.byteLength(body)).toBeLessThan(6 * 1024 * 1024);
  });

  it('does not leave half a surrogate pair at the cut', () => {
    const html = 'a'.repeat(READABILITY_HTML_MAX_CHARS - 1) + '😀' + 'tail';
    const out = capReadabilityHtml(html);
    expect(out).toHaveLength(READABILITY_HTML_MAX_CHARS - 1);
    expect(out.endsWith('a')).toBe(true);
  });
});
