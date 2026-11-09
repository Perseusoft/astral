import { describe, expect, it } from 'vitest';

import { isExternalLink, prepareReportHtml, reportCsp, resolveReportLink } from '../src/model/report';

const ctx = { cspSource: 'https://file+.vscode-resource.vscode-cdn.net', baseHref: 'https://file+.vscode-resource.vscode-cdn.net/out/t/', nonce: 'abc123' };

describe('prepareReportHtml', () => {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\' file: data:; script-src \'unsafe-inline\'"><title>x</title></head><body><p>&lt;script&gt;alert(1)&lt;/script&gt;</p><img src="01.png"><script>var F=[];</script></body></html>';
  const out = prepareReportHtml(html, ctx);

  it('replaces the report CSP with one limited to local webview resources', () => {
    expect(out).not.toContain("script-src 'unsafe-inline'");
    expect(out).not.toContain('file:');
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(out).toContain(`script-src 'nonce-abc123'`);
    expect(out).toContain(`img-src ${ctx.cspSource} data:`);
    expect(out).toContain("connect-src 'none'");
    expect(out).toContain(`<base href="${ctx.baseHref}">`);
  });

  it("nonces only the generator's scripts; escaped content stays inert", () => {
    expect(out).toContain('<script nonce="abc123">var F=[];</script>');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out.match(/<script nonce="abc123">/g)).toHaveLength(2); // + the link handler
  });

  it('builds a CSP without a default source', () => {
    expect(reportCsp('S', 'n').startsWith("default-src 'none'")).toBe(true);
  });
});

describe('resolveReportLink', () => {
  it('only resolves files inside the report folder', () => {
    expect(resolveReportLink('/out/t', '03-step1-failure.dom.txt')).toBe('/out/t/03-step1-failure.dom.txt');
    expect(resolveReportLink('/out/t/', 'frames/000002.png')).toBe('/out/t/frames/000002.png');
    expect(resolveReportLink('/out/t', 'a%20b.png')).toBe('/out/t/a b.png');
    expect(resolveReportLink('/out/t', '../secrets.local.json')).toBeUndefined();
    expect(resolveReportLink('/out/t', '/etc/passwd')).toBeUndefined();
    expect(resolveReportLink('/out/t', 'file:///etc/passwd')).toBeUndefined();
    expect(resolveReportLink('/out/t', 'command:workbench.action.terminal.new')).toBeUndefined();
    expect(resolveReportLink('/out/t', '%2e%2e/x')).toBeUndefined();
  });

  it('recognises external links', () => {
    expect(isExternalLink('https://example.com')).toBe(true);
    expect(isExternalLink('javascript:alert(1)')).toBe(false);
  });
});
