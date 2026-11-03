#!/usr/bin/env node
// DevLab — local fake web app + fake API for testing Astral developer tools.
// Zero dependencies: only Node >= 20 built-ins. Binds 127.0.0.1 only.
//
//   node tools/devlab/server.mjs [--port 4555]

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PUBLIC_DIR = resolve(fileURLToPath(new URL('./public/', import.meta.url)));

function parsePort(argv) {
  const i = argv.findIndex((a) => a === '--port' || a.startsWith('--port='));
  if (i === -1) return Number(process.env.DEVLAB_PORT ?? 4555);
  const raw = argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    console.error(`[devlab] invalid --port value: ${raw}`);
    process.exit(2);
  }
  return n;
}
const PORT = parsePort(process.argv.slice(2));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const BOOT_ID = randomBytes(4).toString('hex');
/** @type {Map<string, {user: string, createdAt: string}>} */
const sessions = new Map();

function freshCounters() {
  return {
    startedAt: new Date().toISOString(),
    requests: 0,
    byRoute: /** @type {Record<string, number>} */ ({}),
    byStatus: /** @type {Record<string, number>} */ ({}),
    logins: 0,
    ordersCreated: 0,
    checkoutFailures: 0,
    flaky: { ok: 0, unavailable: 0 },
    authorizationHeadersSeen: 0,
    notModified: 0,
    assetServes: 0,
  };
}
let counters = freshCounters();
let nextOrderId = 1000;

const PRODUCTS = [
  { id: 'p-1', name: 'Teclado mecánico', price: 89.9, stock: 12, category: 'periféricos' },
  { id: 'p-2', name: 'Ratón inalámbrico', price: 34.5, stock: 40, category: 'periféricos' },
  { id: 'p-3', name: 'Monitor 27"', price: 279.0, stock: 5, category: 'pantallas' },
  { id: 'p-4', name: 'Cable USB-C 2 m', price: 9.99, stock: 150, category: 'accesorios' },
  { id: 'p-5', name: 'Auriculares con micro', price: 59.0, stock: 0, category: 'audio' },
  { id: 'p-6', name: 'Soporte para portátil', price: 24.75, stock: 18, category: 'accesorios' },
];

// Stable config payload for the ETag / 304 endpoint.
const CONFIG = {
  currency: 'EUR',
  locale: 'es-ES',
  features: { search: true, checkout: true, reports: true },
  bootId: BOOT_ID,
};
const CONFIG_BODY = JSON.stringify(CONFIG);
const CONFIG_ETAG = `"cfg-${createHash('sha1').update(CONFIG_BODY).digest('hex').slice(0, 12)}"`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (base, spread = 0.15) => Math.round(base * (1 - spread + Math.random() * spread * 2));

function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sessionOf(req) {
  const token = parseCookies(req.headers.cookie).devlab_session;
  if (!token) return null;
  const s = sessions.get(token);
  return s ? { token, ...s } : null;
}

async function readJsonBody(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('invalid JSON body'), { status: 400 });
  }
}

/**
 * Build a Server-Timing header. `parts` are pre-measured fake sub-timings;
 * `app` is the real wall time spent in the handler.
 */
function serverTiming(req, parts = {}) {
  const items = [];
  if (parts.db != null) items.push(`db;dur=${parts.db};desc="Base de datos"`);
  items.push(`cache;desc=${parts.cache ?? 'miss'}`);
  if (parts.ext != null) items.push(`ext;dur=${parts.ext};desc="Servicio externo"`);
  items.push(`app;dur=${(performance.now() - req.devlabStart).toFixed(1)}`);
  return items.join(', ');
}

/**
 * Send a JSON response with the standard realistic header set.
 * @param {import('node:http').IncomingMessage & {devlabStart:number, devlabId:string}} req
 * @param {import('node:http').ServerResponse} res
 */
function sendJson(req, res, status, body, { headers = {}, timing = {}, cache = 'no-store' } = {}) {
  const payload = status === 304 ? '' : JSON.stringify(body);
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cache,
    'X-Request-Id': req.devlabId,
    'Server-Timing': serverTiming(req, timing),
    'X-Powered-By': 'DevLab',
    ...headers,
  };
  if (status !== 304) h['Content-Length'] = Buffer.byteLength(payload);
  res.writeHead(status, h);
  res.end(payload);
}

function apiError(req, res, status, code, message, extra = {}) {
  sendJson(req, res, status, { error: { code, message, requestId: req.devlabId } }, extra);
}

const SESSION_COOKIE_ATTRS = 'Path=/; HttpOnly; SameSite=Lax';

// ---------------------------------------------------------------------------
// API handlers
// ---------------------------------------------------------------------------

/** @type {Record<string, (req: any, res: any, url: URL) => Promise<void>>} */
const routes = {
  'GET /api/products': async (req, res, url) => {
    const db = jitter(30);
    await sleep(db + 8);
    sendJson(req, res, 200, { items: PRODUCTS, total: PRODUCTS.length, source: url.searchParams.get('source') ?? 'fetch' }, {
      timing: { db, cache: 'miss' },
      cache: 'no-cache',
      headers: { 'Set-Cookie': `devlab_last_catalog=${Date.now()}; Path=/; SameSite=Lax; Max-Age=86400` },
    });
  },

  'POST /api/login': async (req, res) => {
    const body = await readJsonBody(req);
    const db = jitter(60);
    await sleep(db);
    if (body.user !== 'demo' || body.password !== 'demo') {
      return apiError(req, res, 401, 'invalid_credentials', 'Usuario o contraseña incorrectos', { timing: { db } });
    }
    const token = randomBytes(18).toString('base64url');
    sessions.set(token, { user: 'demo', createdAt: new Date().toISOString() });
    counters.logins++;
    sendJson(req, res, 200, { ok: true, user: 'demo', clientToken: `fake-token-${randomBytes(6).toString('hex')}` }, {
      timing: { db },
      headers: {
        'Set-Cookie': [
          `devlab_session=${token}; ${SESSION_COOKIE_ATTRS}; Max-Age=3600`,
          `devlab_user=demo; Path=/; SameSite=Lax; Max-Age=3600`,
        ],
      },
    });
  },

  'POST /api/logout': async (req, res) => {
    const s = sessionOf(req);
    if (s) sessions.delete(s.token);
    sendJson(req, res, 200, { ok: true, hadSession: Boolean(s) }, {
      headers: {
        'Set-Cookie': [
          `devlab_session=; ${SESSION_COOKIE_ATTRS}; Max-Age=0`,
          `devlab_user=; Path=/; SameSite=Lax; Max-Age=0`,
        ],
      },
    });
  },

  'GET /api/me': async (req, res) => {
    const s = sessionOf(req);
    const cookies = parseCookies(req.headers.cookie);
    sendJson(req, res, 200, {
      loggedIn: Boolean(s),
      user: s?.user ?? null,
      // Names only — never echo values (the session cookie is HttpOnly).
      cookiesSeenByServer: Object.keys(cookies).map((name) => ({
        name,
        httpOnly: name === 'devlab_session',
      })),
    }, { timing: { db: s ? jitter(5) : undefined, cache: 'hit' } });
  },

  'GET /api/profile': async (req, res) => {
    const db = jitter(45);
    await sleep(db);
    const s = sessionOf(req);
    if (!s) {
      return apiError(req, res, 401, 'unauthenticated', 'Debes iniciar sesión para ver el perfil', {
        timing: { db },
        headers: { 'WWW-Authenticate': 'Cookie realm="devlab"' },
      });
    }
    sendJson(req, res, 200, {
      user: s.user,
      name: 'Usuaria Demo',
      email: 'demo@devlab.local',
      memberSince: s.createdAt,
      orders: counters.ordersCreated,
    }, { timing: { db }, cache: 'private, no-cache' });
  },

  'POST /api/orders': async (req, res) => {
    const body = await readJsonBody(req);
    const auth = req.headers.authorization ?? '';
    const hasBearer = /^Bearer fake-token-/.test(auth);
    if (auth) counters.authorizationHeadersSeen++;
    const db = jitter(90);
    await sleep(db + 25);
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return apiError(req, res, 422, 'invalid_order', 'El pedido debe contener al menos un artículo', { timing: { db } });
    }
    const id = nextOrderId++;
    counters.ordersCreated++;
    const total = body.items.reduce((acc, it) => {
      const p = PRODUCTS.find((x) => x.id === it.productId);
      return acc + (p ? p.price * (Number(it.qty) || 1) : 0);
    }, 0);
    sendJson(req, res, 201, {
      id,
      status: 'created',
      total: Math.round(total * 100) / 100,
      items: body.items,
      // Never echo the token back — only whether one arrived.
      authorizationReceived: hasBearer,
    }, {
      timing: { db },
      headers: {
        Location: `/orders/${id}`,
        'Set-Cookie': `devlab_last_order=${id}; Path=/; SameSite=Lax; Max-Age=86400`,
      },
    });
  },

  'GET /api/search': async (req, res, url) => {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const ext = jitter(2300, 0.03);
    await sleep(ext + 150);
    const items = PRODUCTS.filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.includes(q));
    sendJson(req, res, 200, { q, items, total: items.length }, { timing: { db: 150, ext, cache: 'miss' }, cache: 'no-cache' });
  },

  'POST /api/checkout': async (req, res) => {
    await readJsonBody(req).catch(() => ({}));
    const ext = jitter(180);
    await sleep(ext);
    counters.checkoutFailures++;
    apiError(req, res, 500, 'payment_gateway_error', 'La pasarela de pago no respondió (simulado)', {
      timing: { ext, cache: 'bypass' },
      headers: { 'X-Error-Code': 'PGW_TIMEOUT' },
    });
  },

  'GET /api/report': async (req, res) => {
    // ~1.5 MB JSON, streamed as 12 chunks over ~1.2 s (chunked transfer encoding).
    const CHUNKS = 12;
    const ROWS_PER_CHUNK = 1050;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': req.devlabId,
      'Server-Timing': 'db;dur=40;desc="Base de datos", cache;desc=miss, stream;desc="chunked ~1200ms"',
      'X-Powered-By': 'DevLab',
    });
    res.write('{"title":"Reporte de ventas","rows":[');
    let row = 0;
    for (let c = 0; c < CHUNKS; c++) {
      await sleep(100);
      if (res.destroyed) return;
      const parts = [];
      for (let i = 0; i < ROWS_PER_CHUNK; i++, row++) {
        const p = PRODUCTS[row % PRODUCTS.length];
        parts.push(JSON.stringify({
          row,
          productId: p.id,
          product: p.name,
          qty: (row * 7) % 13 + 1,
          amount: Math.round(p.price * ((row * 7) % 13 + 1) * 100) / 100,
          region: ['norte', 'sur', 'este', 'oeste'][row % 4],
          note: 'x'.repeat(10),
        }));
      }
      res.write((c === 0 ? '' : ',') + parts.join(','));
    }
    res.end(`],"totalRows":${row}}`);
  },

  'GET /api/flaky': async (req, res) => {
    const ext = jitter(80);
    await sleep(ext);
    if (Math.random() < 0.5) {
      counters.flaky.ok++;
      return sendJson(req, res, 200, { ok: true, attempt: counters.flaky.ok + counters.flaky.unavailable }, { timing: { ext } });
    }
    counters.flaky.unavailable++;
    apiError(req, res, 503, 'service_unavailable', 'Servicio temporalmente no disponible', {
      timing: { ext },
      headers: { 'Retry-After': '2' },
    });
  },

  'GET /api/config': async (req, res) => {
    // Cacheable for 1 h with an ETag; revalidation returns 304.
    const inm = req.headers['if-none-match'];
    if (inm && inm.split(',').map((s) => s.trim()).includes(CONFIG_ETAG)) {
      counters.notModified++;
      return sendJson(req, res, 304, null, { cache: 'public, max-age=3600', headers: { ETag: CONFIG_ETAG }, timing: { cache: 'hit' } });
    }
    sendJson(req, res, 200, { ...CONFIG, servedAt: new Date().toISOString() }, {
      cache: 'public, max-age=3600',
      headers: { ETag: CONFIG_ETAG },
      timing: { db: jitter(10), cache: 'miss' },
    });
  },

  'GET /__devlab/state': async (req, res) => {
    sendJson(req, res, 200, { bootId: BOOT_ID, activeSessions: sessions.size, nextOrderId, ...counters });
  },

  'POST /__devlab/reset': async (req, res) => {
    counters = freshCounters();
    sessions.clear();
    nextOrderId = 1000;
    sendJson(req, res, 200, { ok: true, reset: true });
  },
};

// GET /api/orders/:id — used by the /orders/:id detail page.
async function orderDetail(req, res, id) {
  const db = jitter(35);
  await sleep(db);
  sendJson(req, res, 200, {
    id,
    status: 'enviado',
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    items: [{ productId: 'p-1', qty: 1 }, { productId: 'p-4', qty: 2 }],
    total: 109.88,
  }, { timing: { db } });
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function serveFile(req, res, relPath, { cache = 'no-cache', status = 200 } = {}) {
  const abs = normalize(join(PUBLIC_DIR, relPath));
  if (abs !== PUBLIC_DIR && !abs.startsWith(PUBLIC_DIR + sep)) return false;
  let info;
  try {
    info = await stat(abs);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;
  const body = await readFile(abs);
  res.writeHead(status, {
    'Content-Type': MIME[extname(abs)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': cache,
    'X-Request-Id': req.devlabId,
    'Last-Modified': info.mtime.toUTCString(),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

/**
 * /assets/version.js — cached for 1 h WITHOUT validators, and the body embeds
 * the time it was generated. A normal reload reuses the cached copy (old
 * timestamp); a hard reload bypasses the cache (new timestamp).
 */
function serveVersionAsset(req, res) {
  counters.assetServes++;
  const body =
    `// Generated by DevLab server — cached for 1 h (max-age=3600).\n` +
    `window.DEVLAB_ASSET = ${JSON.stringify({ version: `v-${BOOT_ID}-${counters.assetServes}`, servedAt: new Date().toISOString(), serveCount: counters.assetServes })};\n`;
  res.writeHead(200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'public, max-age=3600',
    'X-Request-Id': req.devlabId,
    'Server-Timing': `app;dur=${(performance.now() - req.devlabStart).toFixed(1)}, cache;desc=origin`,
  });
  res.end(body);
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  req.devlabStart = performance.now();
  req.devlabId = randomUUID();
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  const path = url.pathname;

  res.on('finish', () => {
    const ms = (performance.now() - req.devlabStart).toFixed(1);
    console.log(`${req.method} ${req.url} ${res.statusCode} ${ms}ms`);
  });

  if (!path.startsWith('/__devlab/')) counters.requests++;
  const routeKey = `${req.method} ${path}`;

  try {
    const handler = routes[routeKey];
    if (handler) {
      counters.byRoute[routeKey] = (counters.byRoute[routeKey] ?? 0) + 1;
      await handler(req, res, url);
    } else if (req.method === 'GET' && /^\/api\/orders\/\d+$/.test(path)) {
      counters.byRoute['GET /api/orders/:id'] = (counters.byRoute['GET /api/orders/:id'] ?? 0) + 1;
      await orderDetail(req, res, Number(path.split('/').pop()));
    } else if (path.startsWith('/api/') || path.startsWith('/__devlab/')) {
      apiError(req, res, 404, 'not_found', `No existe ${req.method} ${path}`);
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'X-Request-Id': req.devlabId }).end();
    } else if (path === '/assets/version.js') {
      serveVersionAsset(req, res);
    } else if (/^\/orders\/\d+\/?$/.test(path)) {
      await serveFile(req, res, 'order.html');
    } else if (path === '/' || path === '/settings' || path === '/index.html') {
      // /settings is a pushState route rendered by the SPA in index.html.
      await serveFile(req, res, 'index.html');
    } else if (!(await serveFile(req, res, path.slice(1)))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Request-Id': req.devlabId });
      res.end('404 — no encontrado');
    }
  } catch (err) {
    const status = err?.status ?? 500;
    if (!res.headersSent) apiError(req, res, status, 'server_error', String(err?.message ?? err));
    else res.destroy();
  }
  counters.byStatus[res.statusCode] = (counters.byStatus[res.statusCode] ?? 0) + 1;
});

server.on('error', (err) => {
  console.error(`[devlab] ${err.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  console.log(`[devlab] DevLab escuchando en http://${HOST}:${port}/  (Ctrl+C para salir)`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    server.closeAllConnections?.();
    process.exit(0);
  });
}
