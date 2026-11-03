/**
 * Realistic Error Inbox groups, for tests and screenshots. Not imported by the app.
 * Messages of request kinds are in the shape Rust builds them (`errors.rs`
 * `request_message`): path without origin, then status / reason / duration.
 *
 * A checkout page: "Pagar" posts to /api/checkout, which answers 500, and the
 * page then throws reading the missing order id; search is slow; the profile
 * call is 401; a promise rejects with nobody listening; and one CORS failure.
 */

import type { ErrorGroup } from './commands';

export const FIXTURE_NOW = Date.UTC(2026, 10, 3, 12, 0, 0);
const PAGE = 'https://shop.example.com/cart';

export const CHECKOUT_500: ErrorGroup = {
  id: 'g-checkout',
  seq: 7,
  kind: 'http',
  message: 'POST /api/checkout → 500 Internal Server Error',
  count: 3,
  firstTs: FIXTURE_NOW - 5 * 60_000,
  lastTs: FIXTURE_NOW - 20_000,
  pageUrl: PAGE,
  request: {
    method: 'POST',
    url: 'https://shop.example.com/api/checkout',
    status: 500,
    durationMs: 812,
    requestHeaders: [
      ['content-type', 'application/json'],
      ['authorization', 'Bearer sk_live_SECRET_TOKEN'],
      ['Cookie', 'session=abc123SECRET'],
      ['x-request-id', 'req_9f2c'],
    ],
    responseHeaders: [
      ['content-type', 'application/json; charset=utf-8'],
      ['set-cookie', 'session=zzzSECRET; HttpOnly'],
      ['server-timing', 'db;dur=640;desc="orders insert", app;dur=120'],
    ],
    responseBodyPreview: '{"error":"OrderValidationError","message":"cart.items[0].sku is null","traceId":"4bf92f3577b34da6"}',
    serverTiming: [
      { name: 'db', dur: 640, desc: 'orders insert' },
      { name: 'app', dur: 120 },
    ],
  },
  action: { kind: 'click', label: 'Pagar', role: 'button', ts: FIXTURE_NOW - 21_000 },
};

export const TYPE_ERROR: ErrorGroup = {
  id: 'g-typeerror',
  seq: 8,
  kind: 'exception',
  message: "TypeError: Cannot read properties of undefined (reading 'id')",
  count: 3,
  firstTs: FIXTURE_NOW - 5 * 60_000,
  lastTs: FIXTURE_NOW - 19_000,
  pageUrl: PAGE,
  source: {
    url: 'https://shop.example.com/assets/index-4f2a9c.js',
    line: 1,
    col: 48213,
    resolved: {
      file: 'src/checkout/submitOrder.ts',
      line: 42,
      col: 27,
      snippet: [
        '  const res = await api.post("/api/checkout", cart);',
        '  const body = await res.json();',
        '  const orderId = body.order.id;',
        '  navigate(`/orders/${orderId}`);',
        '}',
      ],
      snippetStart: 40,
    },
  },
  stack:
    "TypeError: Cannot read properties of undefined (reading 'id')\n    at submitOrder (src/checkout/submitOrder.ts:42:27)\n    at async onPay (src/checkout/PayButton.tsx:18:5)\n    at async HTMLButtonElement.handler (src/lib/events.ts:9:3)",
  action: { kind: 'click', label: 'Pagar', role: 'button', ts: FIXTURE_NOW - 21_000 },
};

export const SEARCH_SLOW: ErrorGroup = {
  id: 'g-search',
  seq: 5,
  kind: 'slow',
  message: 'GET /api/search?q=zapatillas&page=1 took 2512 ms',
  count: 2,
  firstTs: FIXTURE_NOW - 3 * 60_000,
  lastTs: FIXTURE_NOW - 2 * 60_000,
  pageUrl: PAGE,
  request: {
    method: 'GET',
    url: 'https://shop.example.com/api/search?q=zapatillas&page=1',
    status: 200,
    durationMs: 2512,
    requestHeaders: [['accept', 'application/json']],
    responseHeaders: [
      ['content-type', 'application/json'],
      ['server-timing', 'search;dur=2210;desc="elastic", render;dur=180'],
    ],
    responseBodyPreview: '{"total":184,"items":[{"sku":"ZP-001","name":"Zapatilla Runner"}]}',
    serverTiming: [
      { name: 'search', dur: 2210, desc: 'elastic' },
      { name: 'render', dur: 180 },
    ],
  },
  action: { kind: 'submit', label: 'Buscar', role: 'search', ts: FIXTURE_NOW - 2 * 60_000 - 3_000 },
};

export const PROFILE_401: ErrorGroup = {
  id: 'g-profile',
  seq: 4,
  kind: 'http',
  message: 'GET /api/profile → 401 Unauthorized',
  count: 1,
  firstTs: FIXTURE_NOW - 6 * 60_000,
  lastTs: FIXTURE_NOW - 6 * 60_000,
  pageUrl: PAGE,
  request: {
    method: 'GET',
    url: 'https://shop.example.com/api/profile',
    status: 401,
    durationMs: 64,
    requestHeaders: [['accept', 'application/json']],
    responseHeaders: [
      ['content-type', 'application/json'],
      ['www-authenticate', 'Bearer realm="shop"'],
    ],
    responseBodyPreview: '{"error":"unauthorized","message":"token expired"}',
  },
};

export const REJECTION: ErrorGroup = {
  id: 'g-rejection',
  seq: 6,
  kind: 'rejection',
  message: 'Unhandled promise rejection: Error: analytics flush failed: 429',
  count: 4,
  firstTs: FIXTURE_NOW - 4 * 60_000,
  lastTs: FIXTURE_NOW - 90_000,
  pageUrl: PAGE,
  source: { url: 'https://shop.example.com/assets/vendor-91ab.js', line: 3, col: 1022 },
  stack: 'Error: analytics flush failed: 429\n    at flush (https://shop.example.com/assets/vendor-91ab.js:3:1022)\n    at https://shop.example.com/assets/vendor-91ab.js:3:1410',
};

export const CORS: ErrorGroup = {
  id: 'g-cors',
  seq: 3,
  kind: 'network',
  message: 'GET /sdk/config.json failed: CORS: No \'Access-Control-Allow-Origin\' header is present on the requested resource.',
  count: 1,
  firstTs: FIXTURE_NOW - 8 * 60_000,
  lastTs: FIXTURE_NOW - 8 * 60_000,
  pageUrl: PAGE,
  request: {
    method: 'GET',
    url: 'https://cdn.payments.example.net/sdk/config.json',
    requestHeaders: [],
    responseHeaders: [],
  },
};

export const CONSOLE: ErrorGroup = {
  id: 'g-console',
  seq: 2,
  kind: 'console',
  message: 'Failed to load translations for "es-ES"',
  count: 1,
  firstTs: FIXTURE_NOW - 9 * 60_000,
  lastTs: FIXTURE_NOW - 9 * 60_000,
  pageUrl: PAGE,
};

export const RESOURCE: ErrorGroup = {
  id: 'g-resource',
  seq: 1,
  kind: 'resource',
  message: '<img> failed to load: /img/banner-xmas.webp',
  count: 1,
  firstTs: FIXTURE_NOW - 10 * 60_000,
  lastTs: FIXTURE_NOW - 10 * 60_000,
  pageUrl: PAGE,
  request: {
    method: 'GET',
    url: 'https://shop.example.com/img/banner-xmas.webp',
    requestHeaders: [],
    responseHeaders: [],
  },
};

export const ALL_GROUPS: ErrorGroup[] = [TYPE_ERROR, CHECKOUT_500, REJECTION, SEARCH_SLOW, PROFILE_401, CORS, CONSOLE, RESOURCE];
