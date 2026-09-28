import { describe, expect, it } from 'vitest';
import { externalRefusal } from './astral-chrome';

/**
 * `openExternal` is the one place a string out of service JSON reaches the
 * operating system. Inside Tauri the opener hands it to whatever application
 * claimed that scheme, which is a far larger surface than a browser tab — so
 * the allowlist is http(s) and the judgement is made by the URL parser, never
 * by a prefix test.
 *
 * The prefix-test failure modes are the point of most of these cases: they are
 * the same shapes that got past the endpoint schemas.
 */
describe('externalRefusal', () => {
  it('opens the two schemes every caller already assumes', () => {
    expect(externalRefusal('https://astral.perseusoft.tech/manifesto')).toBeNull();
    expect(externalRefusal('http://example.com')).toBeNull();
    expect(externalRefusal('HTTPS://EXAMPLE.COM/x')).toBeNull();
  });

  it('refuses a scheme that would reach another application', () => {
    for (const url of [
      'file:///etc/passwd',
      'file://server/share',
      'smb://server/share',
      'vscode://file/etc/passwd',
      'ms-word:ofe|u|http://x/y.docx',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.com/x',
      'mailto:someone@example.com',
    ]) {
      expect(externalRefusal(url), url).toBe('scheme');
    }
  });

  it('cannot be fooled by the shapes a prefix test misses', () => {
    // Leading whitespace and control characters: `startsWith('http')` says no,
    // the URL parser (and the OS) say `javascript:`.
    expect(externalRefusal('\u0000javascript:alert(1)')).not.toBeNull();
    expect(externalRefusal('  javascript:alert(1)')).not.toBeNull();
    // A host that merely CONTAINS https, and a scheme that merely starts with it.
    expect(externalRefusal('httpsx://example.com')).toBe('scheme');
    // Percent-encoded colon: not a scheme at all once parsed.
    expect(externalRefusal('javascript%3Aalert(1)')).toBe('unparseable');
  });

  it('refuses a relative path instead of guessing an origin for it', () => {
    // `/uadp/v1/pages/manifesto` is relative to the SERVICE, whose origin the
    // client does not know. Resolving it against the app's own origin would
    // open `tauri://localhost/...` — somewhere the service never named.
    expect(externalRefusal('/uadp/v1/pages/manifesto')).toBe('unparseable');
    expect(externalRefusal('manifesto')).toBe('unparseable');
    expect(externalRefusal('//evil.example/x')).toBe('unparseable');
  });

  it('refuses nothing at all', () => {
    expect(externalRefusal('')).toBe('empty');
    expect(externalRefusal('   ')).toBe('empty');
  });
});
