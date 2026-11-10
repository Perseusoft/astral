import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../store/language';
import { loadLocale } from '../i18n';

// Spanish is loaded on demand; these tests assert Spanish output.
beforeAll(async () => {
  await loadLocale('es');
});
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


/* ── Drawer UX pass: readability, folding, problems, the tab summary ──────── */

import {
  ACTION_WINDOW_MS,
  buildTabSummary,
  collapseEmptySections,
  countLabel,
  durationTone,
  gapLabel,
  issueTarget,
  issuesMcpHint,
  localIssues,
  netSummary,
  precedingAction,
  statusPillText,
} from './devtools';

const ACTIVITY = { requests: fx.ALL_REQUESTS, entries: fx.ALL_ENTRIES, navs: fx.ALL_NAVS };

describe('status pill and duration tone', () => {
  it('reads like the status line: code and reason phrase', () => {
    expect(statusPillText(fx.PAY_500)).toBe('500 Internal Server Error');
    expect(statusPillText({ ...fx.RECEIPT_3, statusText: '' })).toBe('404 Not Found');
    expect(statusPillText({ ...fx.DOC_1, status: 299, statusText: undefined })).toBe('299');
    expect(statusPillText(fx.CORS_2)).toBe('(falló)');
    expect(statusPillText(fx.ORDER_2_PENDING)).toBe('(pendiente)');
  });

  it('is slow from slowApiMs and very slow from twice that', () => {
    expect(durationTone(999, 1000)).toBe('normal');
    expect(durationTone(1000, 1000)).toBe('slow');
    expect(durationTone(2000, 1000)).toBe('very-slow');
    expect(durationTone(undefined, 1000)).toBe('normal');
  });

  it('pluralises counts', () => {
    expect(countLabel('devtools.net.sum.requests', 1)).toBe('1 petición');
    expect(countLabel('devtools.net.sum.slow', 2)).toBe('2 lentas');
  });
});

describe('netSummary', () => {
  it('counts errors, slow (not failing), bytes and the span', () => {
    const s = netSummary(fx.ALL_REQUESTS, 1000);
    expect(s.count).toBe(11);
    expect(s.errors).toBe(3);
    expect(s.slow).toBe(1);
    expect(s.bytes).toBe(fx.ALL_REQUESTS.reduce((n, r) => n + (r.sizeBytes ?? 0), 0));
    expect(s.spanMs).toBe(fx.RECEIPT_3.startTs + 55 - fx.DOC_1.startTs);
    expect(netSummary([], 1000)).toEqual({ count: 0, errors: 0, slow: 0, pending: 0, bytes: 0, spanMs: 0 });
  });
});

describe('collapseEmptySections', () => {
  const sections = (items: NetRequest[]) => sectionsByNav(items, fx.ALL_NAVS, (r) => r.startTs);

  it('folds a run of two or more empty navigations into one gap', () => {
    const runs = collapseEmptySections(sections([fx.RECEIPT_3]));
    expect(runs.map((r) => r.kind)).toEqual(['gap', 'section']);
    const gap = runs[0] as Extract<(typeof runs)[number], { kind: 'gap' }>;
    expect(gap.navs.map((n) => n.navId)).toEqual([1, 2]);
  });

  it('leaves a lone empty navigation as its own separator', () => {
    const runs = collapseEmptySections(sections([fx.DOC_1, fx.RECEIPT_3]));
    expect(runs.map((r) => r.kind)).toEqual(['section', 'section', 'section']);
  });

  it('labels the gap by what the navigations were and when the last was', () => {
    const reloads = [fx.NAV_RELOAD, { ...fx.NAV_RELOAD, navId: 9, seq: 90, ts: fx.NAV_RELOAD.ts + 5_000 }];
    expect(gapLabel(reloads, 'console')).toBe(`2 recargas sin mensajes · última ${formatClock(fx.NAV_RELOAD.ts + 5_000)}`);
    expect(gapLabel([fx.NAV_LOAD, fx.NAV_RELOAD, fx.NAV_SPA], 'network')).toMatch(/^3 navegaciones sin peticiones · última \d\d:\d\d:\d\d$/);
    expect(gapLabel([fx.NAV_LOAD], 'network')).toBe(`${navLabel(fx.NAV_LOAD)} · sin peticiones`);
  });
});

describe('precedingAction', () => {
  it('takes the action of the entry’s inbox group first', () => {
    const group = { ...fx.INBOX_TYPE_ERROR, action: { kind: 'submit' as const, label: 'Checkout', ts: 1 } };
    expect(precedingAction(fx.TYPE_ERROR_1, [], [group])?.label).toBe('Checkout');
  });

  it('otherwise the newest request action on the same navigation within the window', () => {
    expect(precedingAction(fx.TYPE_ERROR_1, fx.ALL_REQUESTS)?.label).toBe('Pagar');
    const late = { ...fx.TYPE_ERROR_1, ts: fx.PAY_500.action!.ts + ACTION_WINDOW_MS + 1 };
    expect(precedingAction(late, fx.ALL_REQUESTS)).toBeNull();
    expect(precedingAction(fx.TYPE_ERROR_2, fx.ALL_REQUESTS)).toBeNull();
  });
});

describe('localIssues', () => {
  it('groups failing and slow requests and console errors, newest first', () => {
    const issues = localIssues(ACTIVITY, 1000);
    expect(issues.map((g) => `${g.kind}:${g.id}`)).toEqual([
      'http:local:req:r-receipt-3',
      'console:local:con:26',
      'slow:local:req:r-order-2',
      'network:local:req:r-cors-2',
      'http:local:req:r-pay-1',
    ]);
    const pay = issues.find((g) => g.id === 'local:req:r-pay-1')!;
    expect(pay.message).toBe('POST /api/orders/42/pay → 500 Internal Server Error');
    expect(pay.action?.label).toBe('Pagar');
    expect(pay.request?.durationMs).toBe(812);
    const err = issues.find((g) => g.kind === 'console')!;
    expect(err.count).toBe(2);
    expect(err.firstTs).toBe(fx.TYPE_ERROR_1.ts);
    expect(err.source?.line).toBe(1);
  });

  it('folds repeats of one request and skips pending ones', () => {
    const again = { ...fx.PAY_500, id: 'r-pay-2', seq: 50, startTs: fx.PAY_500.startTs + 9_000 };
    const issues = localIssues({ ...ACTIVITY, requests: [fx.PAY_500, again, fx.ORDER_2_PENDING] }, 1000);
    const http = issues.filter((g) => g.kind === 'http');
    expect(http).toHaveLength(1);
    expect(http[0]).toMatchObject({ id: 'local:req:r-pay-2', count: 2, firstTs: fx.PAY_500.startTs });
    expect(issues.some((g) => g.id.includes('r-order-2'))).toBe(false);
  });

  it('points each card at its row', () => {
    expect(issueTarget({ id: 'local:req:r-pay-1' }, ACTIVITY)).toEqual({ tab: 'network', id: 'r-pay-1' });
    expect(issueTarget({ id: 'local:con:26' }, ACTIVITY)).toEqual({ tab: 'console', seq: 26 });
    expect(issueTarget({ id: fx.INBOX_PAY.id }, ACTIVITY)).toEqual({ tab: 'network', id: 'r-pay-1' });
    expect(issueTarget({ id: fx.INBOX_TYPE_ERROR.id }, ACTIVITY)).toEqual({ tab: 'console', seq: 26 });
    expect(issueTarget({ id: 'local:req:gone' }, ACTIVITY)).toBeNull();
  });

  it('MCP hints name error_detail only for Rust’s groups', () => {
    const hint = issuesMcpHint([fx.INBOX_PAY, { id: 'local:req:r-cors-2' }], 'browser-1');
    expect(hint).toContain('pestaña "browser-1"');
    expect(hint).toContain('`error_detail({"tabId":"browser-1","id":"3fa2c19b0d4e5f60"})`');
    expect(hint).not.toContain('local:');
    expect(hint).toContain('`errors({"tabId":"browser-1"})`');
  });
});

describe('buildTabSummary', () => {
  it('summarises the tab with the numbers an agent needs, and no secrets', () => {
    const text = buildTabSummary({ state: ACTIVITY, issues: fx.INBOX_GROUPS, slowMs: 1000 });
    expect(text).toMatch(/^Revisa la actividad de esta pestaña del navegador/);
    expect(text).toContain('Página: https://shop.example.com/orders/42/receipt');
    expect(text).toContain('11 peticiones · 3 errores · 1 lenta · 2 errores de consola · 1 aviso · 3 navegaciones');
    expect(text).toContain('**Problemas (2)**');
    expect(text).toContain('[Respuesta de API fallida] POST /api/orders/42/pay → 500 · tras click en «Pagar» · id 3fa2c19b0d4e5f60');
    expect(text).toContain('OrderPage.tsx:57');
    expect(text).toContain('- POST /api/orders/42/pay → 500 Internal Server Error · 812 ms · tras click en «Pagar» · seq 9 · id r-pay-1');
    expect(text).toContain('**Peticiones lentas (1)**');
    expect(text).toContain('seq 25 · id r-order-2');
    expect(text).toContain("error: TypeError: Cannot read properties of null (reading 'id') · index-4f2a9c.js:1 · seq 26");
    expect(text).toContain('**Navegaciones**');
    expect(text).not.toMatch(/authorization|cookie|4242|PaymentError/i);
    expect(text).not.toContain('MCP');
  });

  it('adds MCP calls only for a reachable tab', () => {
    const text = buildTabSummary({ state: ACTIVITY, issues: fx.INBOX_GROUPS, slowMs: 1000, mcpTabId: 'browser-1' });
    expect(text).toContain('**Para las herramientas MCP de Astral**: pestaña "browser-1"');
    expect(text).toContain('`errors({"tabId":"browser-1"})`');
    expect(text).toContain('`error_detail({"tabId":"browser-1","id":"9c41d07e2ab35f18"})`');
    expect(text).toContain('`network_requests({"tabId":"browser-1","status":"error"})`');
    expect(text).toContain('`network_requests({"tabId":"browser-1","kind":"api","minDurationMs":1000})`');
    expect(text).toContain('`console_messages({"tabId":"browser-1","level":["error","warn"]})`');
  });

  it('says so when there is nothing wrong', () => {
    const text = buildTabSummary({ state: { requests: [fx.DOC_1], entries: [], navs: [fx.NAV_LOAD] }, issues: [], slowMs: 1000 });
    expect(text).toContain('No se han detectado problemas en esta pestaña.');
    expect(text).not.toContain('Peticiones con error');
  });
});
