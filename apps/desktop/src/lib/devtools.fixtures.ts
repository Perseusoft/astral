/**
 * Realistic DevTools drawer activity, for tests and screenshots. Not imported by the app.
 *
 * An order page: `/orders/42` loads (document, script, stylesheet, image,
 * font, the order JSON), the user clicks «Pagar», `POST /api/orders/42/pay`
 * answers 500 and the page throws reading the missing receipt. The user
 * reloads: the order JSON is slow this time, a pending request is re-sent
 * on completion with the same id, a CORS failure, and the same error again.
 * Then an SPA navigation to the receipt.
 */

import type { ConsoleEntry, ErrorGroup, NavMark, NetRequest, PerfRecord, PerfSample, Vitals } from './commands';

export const DT_TAB = 'browser-1';
export const DT_T0 = Date.UTC(2026, 10, 4, 9, 42, 0);
const ORIGIN = 'https://shop.example.com';

export const NAV_LOAD: NavMark = { seq: 1, navId: 1, url: `${ORIGIN}/orders/42`, ts: DT_T0, kind: 'load' };
export const NAV_RELOAD: NavMark = { seq: 20, navId: 2, url: `${ORIGIN}/orders/42`, ts: DT_T0 + 63_000, kind: 'reload' };
export const NAV_SPA: NavMark = { seq: 40, navId: 3, url: `${ORIGIN}/orders/42/receipt`, ts: DT_T0 + 90_000, kind: 'spa' };

function req(p: Partial<NetRequest> & Pick<NetRequest, 'seq' | 'id' | 'navId' | 'url' | 'kind' | 'startTs'>): NetRequest {
  return {
    method: 'GET',
    status: 200,
    statusText: 'OK',
    pending: false,
    durationMs: 40,
    sizeBytes: 1200,
    requestHeaders: [['accept', '*/*']],
    responseHeaders: [['content-type', 'text/plain']],
    ...p,
  };
}

export const DOC_1 = req({ seq: 2, id: 'r-doc-1', navId: 1, url: `${ORIGIN}/orders/42`, kind: 'document', startTs: DT_T0 + 5, durationMs: 180, sizeBytes: 14_200, responseHeaders: [['content-type', 'text/html']] });
export const JS_1 = req({ seq: 3, id: 'r-js-1', navId: 1, url: `${ORIGIN}/assets/index-4f2a9c.js`, kind: 'script', startTs: DT_T0 + 200, durationMs: 95, sizeBytes: 182_400 });
export const CSS_1 = req({ seq: 4, id: 'r-css-1', navId: 1, url: `${ORIGIN}/assets/index-77ab.css`, kind: 'stylesheet', startTs: DT_T0 + 202, durationMs: 60, sizeBytes: 24_800 });
export const IMG_1 = req({ seq: 5, id: 'r-img-1', navId: 1, url: `${ORIGIN}/img/logo.svg`, kind: 'image', startTs: DT_T0 + 310, durationMs: 22, sizeBytes: 3_100 });
export const FONT_1 = req({ seq: 6, id: 'r-font-1', navId: 1, url: `${ORIGIN}/fonts/inter.woff2`, kind: 'font', startTs: DT_T0 + 315, durationMs: 48, sizeBytes: 48_000 });
export const ORDER_1 = req({
  seq: 7,
  id: 'r-order-1',
  navId: 1,
  url: `${ORIGIN}/api/orders/42`,
  kind: 'fetch',
  startTs: DT_T0 + 420,
  durationMs: 210,
  sizeBytes: 842,
  responseHeaders: [
    ['content-type', 'application/json'],
    ['set-cookie', '[redacted]'],
    ['set-cookie', '[redacted]'],
  ],
  responseBodyPreview: '{"id":42,"total":"59.90","currency":"EUR","status":"unpaid"}',
  timing: { dnsMs: 2, connectMs: 8, tlsMs: 14, ttfbMs: 170, downloadMs: 16 },
});
export const PAY_500 = req({
  seq: 9,
  id: 'r-pay-1',
  navId: 1,
  method: 'POST',
  url: `${ORIGIN}/api/orders/42/pay`,
  kind: 'fetch',
  status: 500,
  statusText: 'Internal Server Error',
  startTs: DT_T0 + 41_000,
  durationMs: 812,
  sizeBytes: 131,
  requestHeaders: [
    ['content-type', 'application/json'],
    ['authorization', '[redacted]'],
    ['cookie', '[redacted]'],
    ['x-request-id', "req_9f2c'x"],
    ['accept', 'application/json'],
    ['accept', 'text/plain'],
  ],
  responseHeaders: [
    ['content-type', 'application/json'],
    ['server-timing', 'db;dur=640;desc="orders update", app;dur=120'],
  ],
  requestBodyPreview: '{"method":"card","last4":"4242"}',
  responseBodyPreview: '{"error":"PaymentError","message":"receipt is null","traceId":"4bf92f3577b34da6"}',
  serverTiming: [
    { name: 'db', dur: 640, desc: 'orders update' },
    { name: 'app', dur: 120 },
  ],
  timing: { ttfbMs: 790, downloadMs: 22 },
  action: { kind: 'click', label: 'Pagar', role: 'button', ts: DT_T0 + 40_990 },
  initiator: `${ORIGIN}/assets/index-4f2a9c.js:1:88412`,
  errorGroupId: '3fa2c19b0d4e5f60',
});

export const DOC_2 = req({ seq: 21, id: 'r-doc-2', navId: 2, url: `${ORIGIN}/orders/42`, kind: 'document', startTs: NAV_RELOAD.ts + 4, durationMs: 160, sizeBytes: 14_200 });
/** First seen pending (a seq of its own, which no agent sees)… */
export const ORDER_2_PENDING: NetRequest = {
  ...req({ seq: 22, id: 'r-order-2', navId: 2, url: `${ORIGIN}/api/orders/42`, kind: 'fetch', startTs: NAV_RELOAD.ts + 400 }),
  pending: true,
  status: undefined,
  statusText: undefined,
  durationMs: undefined,
  sizeBytes: undefined,
};
/** …then re-sent, completed and slow, with the same id and a new seq. */
export const ORDER_2_DONE = req({
  seq: 25,
  id: 'r-order-2',
  navId: 2,
  url: `${ORIGIN}/api/orders/42`,
  kind: 'fetch',
  startTs: NAV_RELOAD.ts + 400,
  durationMs: 2_480,
  sizeBytes: 842,
  responseHeaders: [
    ['content-type', 'application/json'],
    ['server-timing', 'db;dur=2300'],
  ],
  serverTiming: [{ name: 'db', dur: 2300 }],
});
export const CORS_2 = req({
  seq: 23,
  id: 'r-cors-2',
  navId: 2,
  url: 'https://api.payments.example/v1/session',
  kind: 'xhr',
  startTs: NAV_RELOAD.ts + 500,
  status: undefined,
  statusText: undefined,
  durationMs: 30,
  sizeBytes: undefined,
  failed: 'CORS: No "Access-Control-Allow-Origin" header',
});
export const RECEIPT_3 = req({ seq: 41, id: 'r-receipt-3', navId: 3, url: `${ORIGIN}/api/orders/42/receipt`, kind: 'fetch', startTs: NAV_SPA.ts + 30, status: 404, statusText: 'Not Found', durationMs: 55 });

const entry = (p: Partial<ConsoleEntry> & Pick<ConsoleEntry, 'seq' | 'navId' | 'level' | 'text' | 'ts'>): ConsoleEntry => ({
  pageUrl: `${ORIGIN}/orders/42`,
  count: 1,
  ...p,
});

export const LOG_BOOT = entry({ seq: 8, navId: 1, level: 'log', text: '[app] booted in 412 ms', ts: DT_T0 + 650, source: { url: `${ORIGIN}/assets/index-4f2a9c.js`, line: 1, col: 1200 } });
export const WARN_DEPRECATED = entry({ seq: 10, navId: 1, level: 'warn', text: 'componentWillMount is deprecated', ts: DT_T0 + 700 });
export const TYPE_ERROR_1 = entry({
  seq: 11,
  navId: 1,
  level: 'error',
  text: "TypeError: Cannot read properties of null (reading 'id')",
  ts: DT_T0 + 41_830,
  source: { url: `${ORIGIN}/assets/index-4f2a9c.js`, line: 1, col: 88_530 },
  stack: "TypeError: Cannot read properties of null (reading 'id')\n    at showReceipt (index-4f2a9c.js:1:88530)\n    at pay (index-4f2a9c.js:1:88412)",
  errorGroupId: '9c41d07e2ab35f18',
});
export const POLL_1 = entry({ seq: 12, navId: 1, level: 'debug', text: 'poll tick', ts: DT_T0 + 50_000 });
export const POLL_2 = entry({ seq: 13, navId: 1, level: 'debug', text: 'poll tick', ts: DT_T0 + 55_000, count: 2 });
export const LOG_RELOAD = entry({ seq: 24, navId: 2, level: 'info', text: '[app] booted in 380 ms', ts: NAV_RELOAD.ts + 600 });
export const TYPE_ERROR_2 = { ...TYPE_ERROR_1, seq: 26, navId: 2, ts: NAV_RELOAD.ts + 3_000 };

export const ALL_NAVS: NavMark[] = [NAV_LOAD, NAV_RELOAD, NAV_SPA];
export const ALL_REQUESTS: NetRequest[] = [DOC_1, JS_1, CSS_1, IMG_1, FONT_1, ORDER_1, PAY_500, DOC_2, ORDER_2_DONE, CORS_2, RECEIPT_3];
export const ALL_ENTRIES: ConsoleEntry[] = [LOG_BOOT, WARN_DEPRECATED, TYPE_ERROR_1, POLL_1, POLL_2, LOG_RELOAD, TYPE_ERROR_2];

/** `n` small requests on one navigation, for the "1000 rows stays smooth" check. */
export function manyRequests(n: number, navId = 1, start = DT_T0): NetRequest[] {
  return Array.from({ length: n }, (_, i) =>
    req({ seq: 1_000 + i, id: `r-many-${i}`, navId, url: `${ORIGIN}/api/items/${i}`, kind: i % 5 === 0 ? 'image' : 'fetch', startTs: start + i * 10, durationMs: 20 + (i % 40), status: i % 97 === 0 ? 500 : 200 }),
  );
}

/**
 * What Rust's Error Inbox holds for the same story, with the ids the requests
 * and entries above carry in `errorGroupId`: the 500 after «Pagar», and the
 * TypeError it leads to, source-mapped with a snippet.
 */
export const INBOX_PAY: ErrorGroup = {
  id: '3fa2c19b0d4e5f60',
  seq: 30,
  kind: 'http',
  message: 'POST /api/orders/42/pay → 500 Internal Server Error',
  count: 1,
  firstTs: PAY_500.startTs + 812,
  lastTs: PAY_500.startTs + 812,
  pageUrl: `${ORIGIN}/orders/42`,
  request: {
    method: 'POST',
    url: PAY_500.url,
    status: 500,
    durationMs: 812,
    requestHeaders: PAY_500.requestHeaders,
    responseHeaders: PAY_500.responseHeaders,
    responseBodyPreview: PAY_500.responseBodyPreview,
    serverTiming: PAY_500.serverTiming,
  },
  action: PAY_500.action,
};

export const INBOX_TYPE_ERROR: ErrorGroup = {
  id: '9c41d07e2ab35f18',
  seq: 31,
  kind: 'exception',
  message: TYPE_ERROR_1.text,
  count: 2,
  firstTs: TYPE_ERROR_1.ts,
  lastTs: TYPE_ERROR_2.ts,
  pageUrl: `${ORIGIN}/orders/42`,
  source: {
    url: `${ORIGIN}/assets/index-4f2a9c.js`,
    line: 1,
    col: 88_530,
    resolved: {
      file: 'src/pages/OrderPage.tsx',
      line: 57,
      col: 31,
      snippetStart: 55,
      snippet: ['  const res = await pay(order.id, card);', '  const receipt = await res.json().receipt;', '  showReceipt(receipt.id);', '}'],
    },
  },
  stack: TYPE_ERROR_1.stack,
  action: PAY_500.action,
};

export const INBOX_GROUPS: ErrorGroup[] = [INBOX_TYPE_ERROR, INBOX_PAY];

/* ── Page performance (#33) ──────────────────────────────────────────────── */

/** A cross-origin script whose server sends no Timing-Allow-Origin: phases withheld. */
export const CDN_RESTRICTED = req({
  seq: 14,
  id: 'r-cdn-1',
  navId: 1,
  url: 'https://cdn.thirdparty.example/widget.js',
  kind: 'script',
  startTs: DT_T0 + 330,
  durationMs: 140,
  timing: { restricted: true },
});

/** What WebKit gives (macOS 27, measured): no CLS, no long tasks, no memory, no first paint. */
const WEBKIT_SUPPORT: PerfRecord['support'] = { navigation: true, paint: true, lcp: true, cls: false, inp: true, longTasks: false, memory: false };

function vitals(p: Partial<Vitals>): Vitals {
  return {
    ttfb: { status: 'pending' },
    fcp: { status: 'pending' },
    lcp: { status: 'pending' },
    cls: { status: 'unsupported' },
    inp: { status: 'pending' },
    ...p,
  };
}

/**
 * The first load of `/orders/42`: a slow LCP on the hero image, while the
 * page is still loading. Arrives before its navigation mark (`navId: 0`).
 */
export const PERF_LOAD_EARLY: PerfRecord = {
  id: 'doc-a',
  seq: 15,
  navId: 0,
  url: `${ORIGIN}/orders/42`,
  ts: DT_T0,
  updatedTs: DT_T0 + 400,
  phase: 'loading',
  support: WEBKIT_SUPPORT,
  navigation: { navType: 'navigate', dnsMs: 12, connectMs: 40, tlsMs: 22, waitMs: 120, ttfbMs: 190, downloadMs: 30, transferBytes: 14_500, encodedBytes: 14_200, decodedBytes: 52_000, protocol: 'h2' },
  vitals: vitals({ ttfb: { status: 'measured', value: 190, rating: 'good' } }),
  interactions: 0,
  resources: { count: 2, transferBytes: 200_000, decodedBytes: 600_000, restricted: 0, byType: [{ initiatorType: 'script', count: 2, transferBytes: 200_000, decodedBytes: 600_000, restricted: 0 }] },
};

/** …re-sent loaded, with its real `navId` and a new `seq`. */
export const PERF_LOAD: PerfRecord = {
  ...PERF_LOAD_EARLY,
  seq: 16,
  navId: 1,
  updatedTs: DT_T0 + 3_600,
  phase: 'loaded',
  navigation: { ...PERF_LOAD_EARLY.navigation!, domInteractiveMs: 620, domContentLoadedMs: 700, loadMs: 3_400 },
  vitals: vitals({
    ttfb: { status: 'measured', value: 190, rating: 'good' },
    fcp: { status: 'measured', value: 980, rating: 'good' },
    lcp: { status: 'measured', value: 3_240, rating: 'needs-improvement' },
  }),
  lcpElement: `img ${ORIGIN}/img/hero.png`,
  resources: {
    count: 7,
    transferBytes: 2_310_000,
    decodedBytes: 2_900_000,
    restricted: 1,
    byType: [
      { initiatorType: 'img', count: 3, transferBytes: 1_900_000, decodedBytes: 1_950_000, restricted: 0 },
      { initiatorType: 'script', count: 3, transferBytes: 380_000, decodedBytes: 900_000, restricted: 1 },
      { initiatorType: 'link', count: 1, transferBytes: 30_000, decodedBytes: 50_000, restricted: 0 },
    ],
  },
};

/** The reload: faster, the user clicked once, the page has since been left. */
export const PERF_RELOAD: PerfRecord = {
  ...PERF_LOAD,
  id: 'doc-b',
  seq: 27,
  navId: 2,
  ts: NAV_RELOAD.ts,
  updatedTs: NAV_RELOAD.ts + 9_000,
  phase: 'final',
  navigation: { ...PERF_LOAD.navigation!, navType: 'reload', dnsMs: 0, connectMs: 0, tlsMs: 0, waitMs: 90, ttfbMs: 110, loadMs: 1_500, domContentLoadedMs: 600 },
  vitals: vitals({
    ttfb: { status: 'measured', value: 110, rating: 'good' },
    fcp: { status: 'measured', value: 700, rating: 'good' },
    lcp: { status: 'measured', value: 1_300, rating: 'good' },
    inp: { status: 'measured', value: 620, rating: 'poor' },
  }),
  interactions: 1,
  lcpElement: 'h1',
};

function sample(r: PerfRecord, tabId = DT_TAB): PerfSample {
  return {
    tabId,
    navId: r.navId,
    seq: r.seq,
    url: r.url,
    ts: r.ts,
    phase: r.phase,
    navType: r.navigation?.navType,
    vitals: r.vitals,
    domContentLoadedMs: r.navigation?.domContentLoadedMs,
    loadMs: r.navigation?.loadMs,
    transferBytes: (r.navigation?.transferBytes ?? 0) + r.resources.transferBytes,
    resourceCount: r.resources.count,
  };
}

/** A load of the same page in another tab, earlier, slower still. */
export const SAMPLE_OTHER_TAB: PerfSample = {
  ...sample({ ...PERF_LOAD, navId: 7, seq: 3, ts: DT_T0 - 600_000, vitals: vitals({ fcp: { status: 'measured', value: 1_400 }, lcp: { status: 'measured', value: 4_600 } }) }, 'browser-9'),
};

/** `devtools_perf_history` for `/orders/42`, newest first. */
export const PERF_HISTORY: PerfSample[] = [sample(PERF_RELOAD), sample(PERF_LOAD), SAMPLE_OTHER_TAB];
