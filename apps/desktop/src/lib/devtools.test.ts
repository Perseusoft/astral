import { beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../store/language';
import type { NetRequest } from './commands';
import {
  EMPTY_ACTIVITY,
  applyActivity,
  buildConsolePrompt,
  buildCurl,
  buildRequestPrompt,
  consoleErrorCount,
  formatBytes,
  formatClock,
  formatSinceNav,
  groupConsole,
  isErrorRequest,
  matchesConsoleFilter,
  matchesNetFilter,
  mergeEntries,
  mergeNavs,
  mergeRequests,
  navLabel,
  netTypeOf,
  sectionsByNav,
  shellQuote,
  sourceLabel,
  statusLabel,
  statusTone,
  waterfallBar,
  DEFAULT_NET_FILTER,
} from './devtools';
import * as fx from './devtools.fixtures';

beforeEach(() => setLanguage('es'));

describe('mergeRequests', () => {
  it('dedupes by id: the completed copy replaces the pending one', () => {
    const a = mergeRequests([], [fx.ORDER_2_PENDING]);
    const b = mergeRequests(a, [fx.ORDER_2_DONE]);
    expect(b).toHaveLength(1);
    expect(b[0].pending).toBe(false);
    expect(b[0].durationMs).toBe(2_480);
  });

  it('never lets an older copy overwrite a newer one', () => {
    const a = mergeRequests([], [fx.ORDER_2_DONE]);
    const b = mergeRequests(a, [fx.ORDER_2_PENDING]);
    expect(b[0].pending).toBe(false);
    expect(b).toBe(a);
  });

  it('orders by start time, whatever order they arrive in', () => {
    const list = mergeRequests([], [fx.PAY_500, fx.DOC_1, fx.ORDER_1, fx.JS_1]);
    expect(list.map((r) => r.id)).toEqual(['r-doc-1', 'r-js-1', 'r-order-1', 'r-pay-1']);
  });

  it('drops malformed items and keeps the array when nothing changed', () => {
    const a = mergeRequests([], [fx.DOC_1]);
    expect(mergeRequests(a, [null, { id: 3 }, 'x'])).toBe(a);
  });

  it('caps at the newest by seq', () => {
    const many = fx.manyRequests(50);
    const list = mergeRequests([], many, 10);
    expect(list).toHaveLength(10);
    expect(list[0].id).toBe('r-many-40');
  });
});

describe('mergeEntries / mergeNavs / applyActivity', () => {
  it('a re-delivered entry (list overlapping an event) stays one row', () => {
    const a = mergeEntries([], [fx.POLL_2]);
    const b = mergeEntries(a, [fx.POLL_2, fx.POLL_1]);
    expect(b.map((e) => e.seq)).toEqual([12, 13]);
    expect(b[1].count).toBe(2);
  });

  it('keeps one mark per navId, ordered by seq', () => {
    const navs = mergeNavs([], [fx.NAV_SPA, fx.NAV_LOAD, fx.NAV_RELOAD, fx.NAV_LOAD]);
    expect(navs.map((n) => n.navId)).toEqual([1, 2, 3]);
  });

  it('rejects a nav mark whose navId is not a number (Rust sends u64)', () => {
    expect(mergeNavs([], [{ ...fx.NAV_LOAD, navId: 'nav-1' }])).toEqual([]);
  });

  it('tracks the highest seq per list and never goes back', () => {
    let s = applyActivity(EMPTY_ACTIVITY, { requests: [fx.DOC_1, fx.PAY_500], entries: [fx.LOG_BOOT], netSeq: 12, consoleSeq: 3, loaded: true });
    expect(s.netSeq).toBe(12);
    expect(s.consoleSeq).toBe(8);
    expect(s.loaded).toBe(true);
    s = applyActivity(s, { requests: [fx.DOC_2] });
    expect(s.netSeq).toBe(21);
    s = applyActivity(s, { netSeq: 5 });
    expect(s.netSeq).toBe(21);
    s = applyActivity(s, { navigations: [fx.NAV_LOAD, fx.NAV_RELOAD] });
    expect(s.navSeq).toBe(20);
  });
});

describe('sectionsByNav', () => {
  const start = (r: NetRequest) => r.startTs;

  it('cuts one section per navigation, in order, including empty ones', () => {
    const sections = sectionsByNav([fx.DOC_1, fx.PAY_500, fx.DOC_2], fx.ALL_NAVS, start);
    expect(sections.map((s) => s.navId)).toEqual([1, 2, 3]);
    expect(sections.map((s) => s.items.length)).toEqual([2, 1, 0]);
    expect(sections[1].start).toBe(fx.NAV_RELOAD.ts);
  });

  it('puts activity of an unknown navigation in its own section by seq', () => {
    const orphan = { ...fx.DOC_2, navId: 99, seq: 30 };
    const sections = sectionsByNav([fx.DOC_1, orphan], [fx.NAV_LOAD, fx.NAV_SPA], start);
    expect(sections.map((s) => [s.navId, s.nav ? 'known' : 'unknown'])).toEqual([
      [1, 'known'],
      [99, 'unknown'],
      [3, 'known'],
    ]);
    expect(sections[1].start).toBe(orphan.startTs);
  });

  it('with preserve off keeps only the latest navigation', () => {
    const sections = sectionsByNav(fx.ALL_REQUESTS, fx.ALL_NAVS, start, false);
    expect(sections).toHaveLength(1);
    expect(sections[0].navId).toBe(3);
    expect(sections[0].items.map((r) => r.id)).toEqual(['r-receipt-3']);
  });

  it('labels a separator with kind, clock and path', () => {
    const label = navLabel(fx.NAV_RELOAD);
    expect(label).toMatch(/^Página recargada · \d\d:\d\d:\d\d · \/orders\/42$/);
    expect(label).toContain(formatClock(fx.NAV_RELOAD.ts));
  });
});

describe('network filters and formatting', () => {
  it('maps kinds onto the type chips', () => {
    expect(netTypeOf('xhr')).toBe('fetch');
    expect(netTypeOf('stylesheet')).toBe('css');
    expect(netTypeOf('font')).toBeNull();
  });

  it('filters by type, errors, slowness and text', () => {
    const f = { ...DEFAULT_NET_FILTER, slowMs: 1000 };
    const pick = (p: Partial<typeof f>) => fx.ALL_REQUESTS.filter((r) => matchesNetFilter(r, { ...f, ...p })).map((r) => r.id);
    expect(pick({ type: 'doc' })).toEqual(['r-doc-1', 'r-doc-2']);
    expect(pick({ errorsOnly: true })).toEqual(['r-pay-1', 'r-cors-2', 'r-receipt-3']);
    expect(pick({ slowOnly: true })).toEqual(['r-order-2']);
    expect(pick({ text: 'POST' })).toEqual(['r-pay-1']);
    expect(pick({ text: '404' })).toEqual(['r-receipt-3']);
    expect(pick({ type: 'fetch', errorsOnly: true })).toEqual(['r-pay-1', 'r-cors-2', 'r-receipt-3']);
  });

  it('colours statuses by tone', () => {
    expect(statusTone(fx.PAY_500)).toBe('error');
    expect(statusTone(fx.RECEIPT_3)).toBe('warn');
    expect(statusTone(fx.CORS_2)).toBe('failed');
    expect(statusTone(fx.ORDER_2_PENDING)).toBe('pending');
    expect(statusTone(fx.DOC_1)).toBe('ok');
    expect(isErrorRequest(fx.CORS_2)).toBe(true);
    expect(statusLabel(fx.ORDER_2_PENDING)).toBe('(pendiente)');
    expect(statusLabel(fx.CORS_2)).toBe('(falló)');
  });

  it('formats sizes, clocks and navigation-relative times', () => {
    expect(formatBytes(812)).toBe('812 B');
    expect(formatBytes(14_200)).toBe('14,2 kB');
    expect(formatBytes(3_100_000)).toBe('3,1 MB');
    expect(formatBytes(undefined)).toBe('—');
    const ts = new Date(2026, 0, 1, 9, 5, 7).getTime();
    expect(formatClock(ts)).toBe('09:05:07');
    expect(formatSinceNav(1_120, 1_000)).toBe('+120 ms');
    expect(formatSinceNav(3_500, 1_000)).toBe('+2,5 s');
  });

  it('places waterfall bars inside the section span', () => {
    expect(waterfallBar(fx.PAY_500, fx.DT_T0, fx.DT_T0 + 100_000)).toEqual({ left: 41, width: 1 });
    const bar = waterfallBar({ ...fx.DOC_1, startTs: 0, durationMs: 50 }, 0, 100);
    expect(bar).toEqual({ left: 0, width: 50 });
  });
});

describe('buildCurl', () => {
  it('quotes for the shell and keeps (redacted) headers as Rust sent them', () => {
    const curl = buildCurl(fx.PAY_500);
    expect(curl.split(' \\\n  ')).toEqual([
      "curl 'https://shop.example.com/api/orders/42/pay'",
      '-X POST',
      "-H 'content-type: application/json'",
      "-H 'authorization: [redacted]'",
      "-H 'cookie: [redacted]'",
      "-H 'x-request-id: req_9f2c'\\''x'",
      "-H 'accept: application/json'",
      "-H 'accept: text/plain'",
      `--data-raw '{"method":"card","last4":"4242"}'`,
    ]);
  });

  it('omits -X for GET and skips HTTP/2 pseudo-headers', () => {
    const curl = buildCurl({
      ...fx.DOC_1,
      requestHeaders: [
        [':authority', 'shop.example.com'],
        ['accept', 'text/html'],
      ],
    });
    expect(curl).toBe("curl 'https://shop.example.com/orders/42' \\\n  -H 'accept: text/html'");
  });

  it('escapes single quotes', () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});

describe('console', () => {
  it('folds consecutive identical messages and adds their counts', () => {
    const rows = groupConsole([fx.LOG_BOOT, fx.POLL_1, fx.POLL_2, fx.TYPE_ERROR_1]);
    expect(rows.map((r) => [r.entry.text, r.count])).toEqual([
      ['[app] booted in 412 ms', 1],
      ['poll tick', 3],
      ["TypeError: Cannot read properties of null (reading 'id')", 1],
    ]);
    expect(rows[1].lastTs).toBe(fx.POLL_2.ts);
  });

  it('does not fold across navigations', () => {
    expect(groupConsole([fx.TYPE_ERROR_1, fx.TYPE_ERROR_2])).toHaveLength(2);
  });

  it('counts errors with repeats and filters by level and text', () => {
    expect(consoleErrorCount(fx.ALL_ENTRIES)).toBe(2);
    expect(fx.ALL_ENTRIES.filter((e) => matchesConsoleFilter(e, 'warn', ''))).toEqual([fx.WARN_DEPRECATED]);
    expect(fx.ALL_ENTRIES.filter((e) => matchesConsoleFilter(e, 'all', 'BOOTED')).length).toBe(2);
  });

  it('labels a source as file:line', () => {
    expect(sourceLabel(fx.TYPE_ERROR_1.source)).toBe('index-4f2a9c.js:1');
    expect(sourceLabel(undefined)).toBeNull();
  });
});

describe('prompts for the model', () => {
  it('asks why a failed request fails, in Spanish, without secrets', () => {
    const p = buildRequestPrompt(fx.PAY_500, { nav: fx.NAV_LOAD });
    expect(p.startsWith('¿Por qué falla POST /api/orders/42/pay en esta página?')).toBe(true);
    expect(p).toContain('POST https://shop.example.com/api/orders/42/pay → 500 Internal Server Error');
    expect(p).toContain('Acción del usuario: tras click en «Pagar» (button)');
    expect(p).toContain('Server-Timing: db 640 ms (orders update), app 120 ms');
    expect(p).toContain('"error": "PaymentError"');
    expect(p).toContain('x-request-id');
    expect(p).toContain('- accept: application/json\n- accept: text/plain');
    expect(p).toContain('index-4f2a9c.js:1:88412');
    expect(p.toLowerCase()).not.toContain('authorization');
    expect(p.toLowerCase()).not.toContain('cookie');
  });

  it('drops credential headers by name whatever their case, and set-cookie in responses', () => {
    const p = buildRequestPrompt({
      ...fx.ORDER_1,
      requestHeaders: [
        ['Authorization', 'Bearer abc'],
        ['COOKIE', 'sid=1'],
        ['x-trace', 't1'],
      ],
    });
    expect(p).toContain('x-trace: t1');
    expect(p).not.toMatch(/authorization|cookie|Bearer abc|sid=1/i);
  });

  it('gives the failure reason as Rust wrote it', () => {
    expect(buildRequestPrompt(fx.CORS_2)).toContain('CORS: No "Access-Control-Allow-Origin" header');
  });

  it('asks why a slow request is slow', () => {
    const p = buildRequestPrompt(fx.ORDER_2_DONE, { slowMs: 1000 });
    expect(p.startsWith('¿Por qué tarda tanto GET /api/orders/42')).toBe(true);
  });

  it('explains anything else', () => {
    expect(buildRequestPrompt(fx.DOC_1).startsWith('Explícame esta petición de la página: GET /orders/42')).toBe(true);
  });

  it('builds a console prompt with source, count and stack', () => {
    const p = buildConsolePrompt(fx.TYPE_ERROR_1, { nav: fx.NAV_LOAD, count: 3 });
    expect(p.startsWith('¿Por qué aparece este error en la consola de la página?')).toBe(true);
    expect(p).toContain("TypeError: Cannot read properties of null (reading 'id')");
    expect(p).toContain('Ocurrencias: 3');
    expect(p).toContain('index-4f2a9c.js:1:88530');
    expect(p).toContain('at showReceipt');
  });

  it('names the tab, seq and id, and the exact MCP calls that fetch more, when asked to', () => {
    const p = buildRequestPrompt(fx.PAY_500, { mcpTabId: 'browser-1' });
    expect(p).toContain('**Para las herramientas MCP de Astral**: pestaña "browser-1", petición seq 9 (id r-pay-1)');
    // An Error Inbox link points at error_detail, not at the errors list.
    expect(p).toContain('`error_detail({"tabId":"browser-1","id":"3fa2c19b0d4e5f60"})`');
    expect(p).not.toContain('`errors(');
    // A fetch/XHR is found by id (it holds while pending too).
    expect(p).toContain('`network_requests({"tabId":"browser-1","id":"r-pay-1","verbose":true,"includeBodies":true})`');
    // Without a group, an error falls back to the errors list.
    const noGroup = buildRequestPrompt({ ...fx.PAY_500, errorGroupId: undefined }, { mcpTabId: 'browser-1' });
    expect(noGroup).toContain('`errors({"tabId":"browser-1","kinds":["http","network","slow"]})`');
    expect(noGroup).not.toContain('error_detail');
    // A finished sub-resource by seq; a document (no agent seq) by URL + method.
    expect(buildRequestPrompt(fx.JS_1, { mcpTabId: 'browser-1' })).toContain('`network_requests({"tabId":"browser-1","seq":3,"verbose":true,"includeBodies":true})`');
    const doc = buildRequestPrompt(fx.DOC_1, { mcpTabId: 'browser-1' });
    expect(doc).toContain('`network_requests({"tabId":"browser-1","urlContains":"/orders/42","method":"GET","verbose":true,"includeBodies":true})`');
    expect(doc).not.toContain('errors(');
    expect(buildRequestPrompt(fx.PAY_500)).not.toContain('MCP');

    const c = buildConsolePrompt(fx.TYPE_ERROR_2, { mcpTabId: 'browser-1' });
    expect(c).toContain('pestaña "browser-1", mensaje de consola seq 26');
    expect(c).toContain('`console_messages({"tabId":"browser-1","seq":26,"verbose":true})`');
    expect(c).toContain('`error_detail({"tabId":"browser-1","id":"9c41d07e2ab35f18"})`');
    expect(c).not.toContain('`errors(');
    const plain = buildConsolePrompt({ ...fx.TYPE_ERROR_2, errorGroupId: undefined }, { mcpTabId: 'browser-1' });
    expect(plain).toContain('`errors({"tabId":"browser-1","kinds":["console","exception","rejection"]})`');
  });

  it('follows the UI language', () => {
    setLanguage('en');
    expect(buildRequestPrompt(fx.PAY_500).startsWith('Why does POST /api/orders/42/pay fail')).toBe(true);
  });
});

