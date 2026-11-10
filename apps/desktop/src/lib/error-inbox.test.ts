import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../store/language';
import { loadLocale } from '../i18n';

// Spanish is loaded on demand; these tests assert Spanish output.
beforeAll(async () => {
  await loadLocale('es');
});
import {
  buildAskPrompt,
  buildErrorReport,
  buildReportForAll,
  errorCategory,
  errorSubtitle,
  errorTitle,
  filterCounts,
  foreignHost,
  formatDuration,
  messageExtra,
  prettyBody,
  relativeTime,
  requestPath,
  safeHeaders,
  snippetStartLine,
  sortGroups,
  timingBars,
} from './error-inbox';
import {
  ALL_GROUPS,
  CHECKOUT_500,
  CONSOLE,
  CORS,
  FIXTURE_NOW,
  PROFILE_401,
  REJECTION,
  RESOURCE,
  SEARCH_SLOW,
  TYPE_ERROR,
} from './error-inbox.fixtures';

beforeEach(() => setLanguage('es'));

describe('titles', () => {
  it('names a failed request by method, path and status', () => {
    expect(errorTitle(CHECKOUT_500)).toBe('POST /api/checkout → 500');
    expect(errorTitle(PROFILE_401)).toBe('GET /api/profile → 401');
  });

  it('names a slow request by its duration', () => {
    setLanguage('en');
    expect(errorTitle(SEARCH_SLOW)).toBe('GET /api/search?q=zapatillas&page=1 · 2.5 s');
  });

  it('uses the message for JS errors, and keeps it under a request headline', () => {
    expect(errorTitle(TYPE_ERROR)).toBe("TypeError: Cannot read properties of undefined (reading 'id')");
    expect(errorTitle(CORS)).toBe('GET /sdk/config.json');
    expect(errorSubtitle(CORS)).toMatch(/CORS/);
    expect(errorSubtitle(TYPE_ERROR)).toBeNull();
  });

  it('keeps only what the backend message adds to the headline', () => {
    // `POST /api/checkout → 500 Internal Server Error` → the status text.
    expect(messageExtra(CHECKOUT_500)).toBe('Internal Server Error');
    expect(errorSubtitle(CHECKOUT_500)).toBe('Internal Server Error');
    expect(errorSubtitle(PROFILE_401)).toBe('Unauthorized');
    // `GET /x took 2512 ms` says nothing the headline does not.
    expect(messageExtra(SEARCH_SLOW)).toBeNull();
    expect(errorSubtitle(SEARCH_SLOW)).toBeNull();
    // `GET /x failed: <reason>` → the reason.
    expect(messageExtra(CORS)).toMatch(/^CORS: No 'Access-Control-Allow-Origin'/);
    // A status with no text, and a method in another case.
    expect(errorSubtitle({ ...CHECKOUT_500, message: 'POST /api/checkout → 500' })).toBeNull();
    expect(errorSubtitle({ ...CHECKOUT_500, message: 'post /api/checkout → 500 Boom' })).toBe('Boom');
    // A message in another shape is kept whole.
    expect(errorSubtitle({ ...CHECKOUT_500, message: 'upstream exploded' })).toBe('upstream exploded');
  });

  it('names the host when the request left the page origin', () => {
    expect(foreignHost('https://api.other.com:8443/x', 'https://shop.example.com/cart')).toBe('api.other.com:8443');
    expect(foreignHost('https://shop.example.com/api', 'https://shop.example.com/cart')).toBeNull();
    expect(foreignHost('not a url', 'https://shop.example.com/')).toBeNull();
    expect(errorSubtitle(CORS)).toMatch(/^cdn\.payments\.example\.net · CORS/);
    const other = { ...CHECKOUT_500, request: { ...CHECKOUT_500.request!, url: 'https://pay.example.net/api/checkout' } };
    expect(errorTitle(other)).toBe('POST /api/checkout → 500');
    expect(errorSubtitle(other)).toBe('pay.example.net · Internal Server Error');
    // Same-origin resource: the message is the headline, nothing under it.
    expect(errorTitle(RESOURCE)).toBe('<img> failed to load: /img/banner-xmas.webp');
    expect(errorSubtitle(RESOURCE)).toBeNull();
    const cdnImg = { ...RESOURCE, request: { ...RESOURCE.request!, url: 'https://cdn.example.org/img/banner-xmas.webp' } };
    expect(errorSubtitle(cdnImg)).toBe('cdn.example.org');
  });

  it('formats durations and paths', () => {
    setLanguage('en');
    expect(formatDuration(812)).toBe('812 ms');
    expect(formatDuration(2400)).toBe('2.4 s');
    expect(requestPath('not a url')).toBe('not a url');
  });

  it('says how long ago', () => {
    setLanguage('en');
    expect(relativeTime(FIXTURE_NOW - 2_000, FIXTURE_NOW)).toBe('just now');
    expect(relativeTime(FIXTURE_NOW - 20_000, FIXTURE_NOW)).toBe('20s ago');
    expect(relativeTime(FIXTURE_NOW - 5 * 60_000, FIXTURE_NOW)).toBe('5m ago');
  });
});

describe('filters', () => {
  it('puts each kind under one chip', () => {
    expect([TYPE_ERROR, REJECTION, CONSOLE].map((g) => errorCategory(g.kind))).toEqual(['console', 'console', 'console']);
    expect(errorCategory(CHECKOUT_500.kind)).toBe('api');
    expect(errorCategory(CORS.kind)).toBe('network');
    expect(errorCategory(RESOURCE.kind)).toBe('network');
    expect(errorCategory(SEARCH_SLOW.kind)).toBe('slow');
  });

  it('counts per chip', () => {
    expect(filterCounts(ALL_GROUPS)).toEqual({ all: 8, console: 3, api: 2, network: 2, slow: 1 });
  });

  it('sorts most recently changed first, by seq', () => {
    expect(sortGroups(ALL_GROUPS)[0].id).toBe(TYPE_ERROR.id);
    expect(sortGroups(ALL_GROUPS).at(-1)!.id).toBe(RESOURCE.id);
    // seq wins over the page clock.
    const bumped = { ...RESOURCE, seq: 20, lastTs: RESOURCE.lastTs };
    expect(sortGroups([...ALL_GROUPS.filter((g) => g.id !== RESOURCE.id), bumped])[0].id).toBe(RESOURCE.id);
  });
});

describe('details', () => {
  it('drops cookie and authorization headers, whatever the case', () => {
    const names = safeHeaders(CHECKOUT_500.request!.requestHeaders).map(([k]) => k);
    expect(names).toEqual(['content-type', 'x-request-id']);
    expect(safeHeaders([['Set-Cookie', 'x'], ['Proxy-Authorization', 'y']])).toEqual([]);
  });

  it('pretty-prints JSON bodies and leaves the rest alone', () => {
    expect(prettyBody('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', json: true });
    expect(prettyBody('{"a":1, trunc')).toEqual({ text: '{"a":1, trunc', json: false });
    expect(prettyBody('<html>')).toEqual({ text: '<html>', json: false });
  });

  it('numbers the snippet from snippetStart', () => {
    expect(snippetStartLine(TYPE_ERROR.source!.resolved!)).toBe(40);
    // The error on the snippet's first line (centring would say 2).
    expect(snippetStartLine({ file: 'a', line: 3, col: 1, snippet: ['x', 'y', 'z'], snippetStart: 3 })).toBe(3);
  });

  it('centres the snippet on the error line without snippetStart', () => {
    expect(snippetStartLine({ file: 'a', line: 42, col: 1, snippet: ['a', 'b', 'c', 'd', 'e'] })).toBe(40);
    expect(snippetStartLine({ file: 'a', line: 1, col: 1, snippet: ['x', 'y', 'z'] })).toBe(1);
  });

  it('scales server-timing bars to the request', () => {
    const bars = timingBars(CHECKOUT_500.request!);
    expect(bars.map((b) => b.name)).toEqual(['db', 'app']);
    expect(bars[0].pct).toBeCloseTo((640 / 812) * 100);
  });
});

describe('report for AI', () => {
  it('carries the action, the status, the body and the stack', () => {
    const report = buildReportForAll([CHECKOUT_500, TYPE_ERROR]);
    expect(report).toContain('tras click en «Pagar»');
    expect(report).toContain('POST https://shop.example.com/api/checkout → 500');
    expect(report).toContain('"message": "cart.items[0].sku is null"');
    expect(report).toContain('at submitOrder (src/checkout/submitOrder.ts:42:27)');
    expect(report).toContain('src/checkout/submitOrder.ts:42:27');
    expect(report).toMatch(/>42 \| {3}const orderId = body\.order\.id;/);
    expect(report).toContain('db 640 ms (orders insert)');
  });

  it('marks the right snippet line when snippetStart is off-centre', () => {
    const top = { ...TYPE_ERROR, source: { ...TYPE_ERROR.source!, resolved: { file: 'src/a.ts', line: 3, col: 1, snippet: ['hit()', 'b()', 'c()'], snippetStart: 3 } } };
    expect(buildErrorReport(top)).toMatch(/>3 \| hit\(\)\n 4 \| b\(\)\n 5 \| c\(\)/);
  });

  it('does not repeat the request line in the message', () => {
    const report = buildErrorReport(SEARCH_SLOW);
    expect(report).not.toContain('took 2512 ms');
    expect(buildErrorReport(CHECKOUT_500)).toContain('Internal Server Error');
  });

  it('never carries cookie or authorization values', () => {
    const report = buildReportForAll(ALL_GROUPS);
    expect(report).not.toMatch(/SECRET|sk_live|authorization|set-cookie|^\s*- cookie/im);
  });

  it('names the location even without a source map', () => {
    expect(buildErrorReport(REJECTION)).toContain('https://shop.example.com/assets/vendor-91ab.js:3:1022');
  });

  it('asks in the user language', () => {
    expect(buildAskPrompt([CHECKOUT_500])).toMatch(/^¿Por qué falla POST \/api\/checkout → 500\? Aquí está el error:\n\n### /);
    setLanguage('en');
    expect(buildAskPrompt(ALL_GROUPS)).toMatch(/^Why does this page \(8 errors\) fail\?/);
  });
});
