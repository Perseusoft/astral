import { beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../store/language';
import {
  buildAskPrompt,
  buildErrorReport,
  buildReportForAll,
  errorCategory,
  errorSubtitle,
  errorTitle,
  filterCounts,
  formatDuration,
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

  it('sorts newest first', () => {
    expect(sortGroups(ALL_GROUPS)[0].id).toBe(TYPE_ERROR.id);
    expect(sortGroups(ALL_GROUPS).at(-1)!.id).toBe(RESOURCE.id);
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

  it('centres the snippet on the error line', () => {
    expect(snippetStartLine(TYPE_ERROR.source!.resolved!)).toBe(40);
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
