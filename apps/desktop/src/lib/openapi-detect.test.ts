import { describe, expect, it } from 'vitest';

import type { NetRequest } from './commands';
import { isDocsPage, isOpenApiText, isPrivateHost, isSpecUrl, pastedUrl, specCandidates } from './openapi-detect';

const req = (over: Partial<NetRequest>): NetRequest =>
  ({ seq: 1, id: 'r', navId: 1, method: 'GET', url: '', status: 200, kind: 'fetch', startTs: 1, pending: false, requestHeaders: [], responseHeaders: [], ...over }) as NetRequest;

describe('isSpecUrl', () => {
  it.each([
    'http://127.0.0.1:4565/openapi.json',
    'https://api.example/swagger.json',
    'https://api.example/swagger/v1/swagger.json',
    'https://api.example/v3/api-docs',
    'https://api.example/v2/api-docs?group=a',
    'https://api.example/openapi/v1.json',
    'https://api.example/api-docs',
  ])('%s is a spec path', (u) => expect(isSpecUrl(u)).toBe(true));

  it.each(['https://api.example/', 'https://api.example/docs', 'https://api.example/swagger-ui/index.html', 'https://example.com/data.json', 'file:///openapi.json', 'not a url'])(
    '%s is not',
    (u) => expect(isSpecUrl(u)).toBe(false),
  );
});

describe('isDocsPage', () => {
  it('knows the docs paths of Swagger UI, Redoc, Scalar and FastAPI', () => {
    for (const p of ['/docs', '/swagger-ui/index.html', '/swagger-ui.html', '/redoc', '/scalar', '/reference', '/api-docs/']) {
      expect(isDocsPage(`http://localhost:8000${p}`)).toBe(true);
    }
  });
  it('knows them by title', () => {
    expect(isDocsPage('http://localhost:8000/x', 'Shop API - Swagger UI')).toBe(true);
    expect(isDocsPage('http://localhost:8000/x', 'Home')).toBe(false);
  });
});

describe('specCandidates', () => {
  it('offers the tab URL itself when it is a spec path, with no log needed', () => {
    expect(specCandidates({ pageUrl: 'http://127.0.0.1:4565/openapi.json' })).toEqual([
      { url: 'http://127.0.0.1:4565/openapi.json', sameOrigin: true, guess: false },
    ]);
  });

  it('offers the tab URL when the log shows an OpenAPI body at it, whatever its path', () => {
    const url = 'https://api.example/spec';
    const requests = [req({ url, kind: 'document', responseBodyPreview: '{"openapi":"3.1.0","info":{}}' })];
    expect(specCandidates({ pageUrl: url, requests }).map((c) => c.url)).toEqual([url]);
    expect(specCandidates({ pageUrl: url, requests: [req({ url, kind: 'document', responseBodyPreview: '{"a":1}' })] })).toEqual([]);
  });

  it('finds the spec a Swagger UI page loaded, newest first, and flags another origin', () => {
    const requests = [
      req({ url: 'http://localhost:8000/static/app.js', kind: 'script', startTs: 1 }),
      req({ url: 'http://localhost:8000/openapi.json', startTs: 2 }),
      req({ url: 'https://cdn.example/v3/api-docs', startTs: 3 }),
      req({ url: 'http://localhost:8000/missing.json', status: 404, startTs: 4 }),
    ];
    const got = specCandidates({ pageUrl: 'http://localhost:8000/docs', requests });
    expect(got.map((c) => [c.url, c.sameOrigin, c.guess])).toEqual([
      ['https://cdn.example/v3/api-docs', false, false],
      ['http://localhost:8000/openapi.json', true, false],
    ]);
  });

  it('recognises a spec by its body on a Scalar page, even on an odd path', () => {
    const requests = [req({ url: 'http://localhost:3000/api/spec', responseBodyPreview: '{"swagger":"2.0"}' })];
    expect(specCandidates({ pageUrl: 'http://localhost:3000/scalar', requests }).map((c) => c.url)).toEqual(['http://localhost:3000/api/spec']);
  });

  it('falls back to the well-known paths of the page origin on a Redoc page with an empty log', () => {
    const got = specCandidates({ pageUrl: 'https://api.example/redoc', title: 'Acme API - Redoc', requests: [] });
    expect(got.map((c) => c.url)).toEqual(['https://api.example/openapi.json', 'https://api.example/swagger.json', 'https://api.example/v3/api-docs']);
    expect(got.every((c) => c.guess && c.sameOrigin)).toBe(true);
  });

  it('ignores POSTs, failed and pending requests', () => {
    const requests = [
      req({ url: 'http://localhost:8000/openapi.json', method: 'POST' }),
      req({ url: 'http://localhost:8000/swagger.json', pending: true, status: undefined }),
      req({ url: 'http://localhost:8000/v3/api-docs', failed: 'CORS' }),
    ];
    const got = specCandidates({ pageUrl: 'http://localhost:8000/docs', title: 'FastAPI - Swagger UI', requests });
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((c) => c.guess)).toBe(true);
  });

  it('guesses nothing on a docs path without a docs-UI title (MDN-like)', () => {
    expect(specCandidates({ pageUrl: 'https://developer.example/en-US/docs/Web', title: 'Web APIs', requests: [] })).toEqual([]);
  });

  it('isPrivateHost covers loopback, private ranges and .local', () => {
    for (const h of ['localhost', '127.0.0.1', '::1', '[::1]', '10.1.2.3', '192.168.0.9', '172.16.0.1', '172.31.9.9', 'printer.local']) expect(isPrivateHost(h), h).toBe(true);
    for (const h of ['api.example', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1']) expect(isPrivateHost(h), h).toBe(false);
  });

  it('does nothing on an ordinary page, even with a spec-looking request in the log', () => {
    const requests = [req({ url: 'https://shop.example/openapi.json' })];
    expect(specCandidates({ pageUrl: 'https://shop.example/cart', title: 'Cart', requests })).toEqual([]);
  });

  it('does nothing for a page that is not http(s)', () => {
    expect(specCandidates({ pageUrl: 'about:blank' })).toEqual([]);
    expect(specCandidates({ pageUrl: null })).toEqual([]);
  });

  it('caps the list', () => {
    const requests = Array.from({ length: 9 }, (_, i) => req({ url: `http://localhost:8000/v${i}/openapi.json`, startTs: i }));
    expect(specCandidates({ pageUrl: 'http://localhost:8000/docs', requests })).toHaveLength(4);
  });
});

describe('pasted text', () => {
  it('routes an OpenAPI or Swagger document, not a request', () => {
    expect(isOpenApiText('{"openapi":"3.0.0","info":{"title":"T","version":"1"},"paths":{}}')).toBe(true);
    expect(isOpenApiText('  {"swagger":"2.0"}')).toBe(true);
    expect(isOpenApiText('{"method":"GET","url":"http://x"}')).toBe(false);
    expect(isOpenApiText('{"log":{"entries":[]}}')).toBe(false);
    expect(isOpenApiText("curl -X POST https://x -d '{\"openapi\":1}'")).toBe(false);
    expect(isOpenApiText('[{"openapi":"3"}]')).toBe(false);
  });
  it('routes a cut document by its head', () => {
    expect(isOpenApiText('{"openapi":"3.0.0","paths":{"/a":{"get":')).toBe(true);
  });
  it('knows a bare URL', () => {
    expect(pastedUrl(' https://api.example/openapi.json \n')).toBe('https://api.example/openapi.json');
    expect(pastedUrl('curl https://x')).toBeNull();
    expect(pastedUrl('ftp://x')).toBeNull();
  });
});

describe('guessed spec paths on a loopback docs page (#210)', () => {
  it('guesses on a Swagger UI or Scalar title with an empty log', () => {
    for (const [url, title] of [['http://127.0.0.1:4555/docs', 'API docs (Swagger UI) | DevLab'], ['http://127.0.0.1:4555/scalar', 'API docs (Scalar) | DevLab']] as const) {
      const c = specCandidates({ pageUrl: url, title, requests: [] });
      expect(c[0]).toEqual({ url: 'http://127.0.0.1:4555/openapi.json', sameOrigin: true, guess: true });
    }
  });

  it('guesses on a loopback docs path before the title is set, but not on a public one', () => {
    expect(specCandidates({ pageUrl: 'http://localhost:8000/docs', title: 'localhost', requests: [] })).not.toEqual([]);
    expect(specCandidates({ pageUrl: 'https://developer.example/docs', title: 'Docs', requests: [] })).toEqual([]);
  });
});
