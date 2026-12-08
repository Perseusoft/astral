#!/usr/bin/env node
// DevLab — local fake web app + fake API for testing Astral developer tools.
// Zero dependencies: only Node >= 20 built-ins. Binds 127.0.0.1 only.
//
//   node tools/devlab/server.mjs [--port 4555]

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { randomUUID, randomBytes, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openapi } from './openapi.mjs';

const HOST = '127.0.0.1';
const PUBLIC_DIR = resolve(fileURLToPath(new URL('./public/', import.meta.url)));
// HTML templates for the auth pages; not served as static files (so /account stays guarded).
const PAGES_DIR = resolve(fileURLToPath(new URL('./pages/', import.meta.url)));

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
/** How many times /__devlab/ads/ad.js was served (ad-blocker fixture). */
let adHits = 0;
/** @type {Map<string, {user: string, createdAt: string, email?: string, remember?: boolean, via?: string}>} */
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
    auth: { logins: 0, failedLogins: 0, lockouts: 0, registrations: 0, resetEmails: 0, resetEmailsSuppressed: 0, resetsCompleted: 0 },
  };
}
let counters = freshCounters();
let nextOrderId = 1000;

const PRODUCTS = [
  { id: 'p-1', name: 'Mechanical keyboard', price: 89.9, stock: 12, category: 'peripherals' },
  { id: 'p-2', name: 'Wireless mouse', price: 34.5, stock: 40, category: 'peripherals' },
  { id: 'p-3', name: '27" monitor', price: 279.0, stock: 5, category: 'displays' },
  { id: 'p-4', name: 'USB-C cable, 2 m', price: 9.99, stock: 150, category: 'accessories' },
  { id: 'p-5', name: 'Headset with mic', price: 59.0, stock: 0, category: 'audio' },
  { id: 'p-6', name: 'Laptop stand', price: 24.75, stock: 18, category: 'accessories' },
];

// Stable config payload for the ETag / 304 endpoint.
const CONFIG = {
  currency: 'EUR',
  locale: 'en-US',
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
  if (parts.db != null) items.push(`db;dur=${parts.db};desc="Database"`);
  items.push(`cache;desc=${parts.cache ?? 'miss'}`);
  if (parts.ext != null) items.push(`ext;dur=${parts.ext};desc="External service"`);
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
      return apiError(req, res, 401, 'invalid_credentials', 'Incorrect username or password', { timing: { db } });
    }
    const token = randomBytes(18).toString('base64url');
    // Legacy demo/demo login maps onto the seeded demo@devlab.test account so /account works too.
    sessions.set(token, { user: 'demo', email: 'demo@devlab.test', via: 'legacy', createdAt: new Date().toISOString() });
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
      return apiError(req, res, 401, 'unauthenticated', 'You must sign in to view the profile', {
        timing: { db },
        headers: { 'WWW-Authenticate': 'Cookie realm="devlab"' },
      });
    }
    sendJson(req, res, 200, {
      user: s.user,
      name: 'Demo User',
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
      return apiError(req, res, 422, 'invalid_order', 'The order must contain at least one item', { timing: { db } });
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
    apiError(req, res, 500, 'payment_gateway_error', 'The payment gateway did not respond (simulated)', {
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
      'Server-Timing': 'db;dur=40;desc="Database", cache;desc=miss, stream;desc="chunked ~1200ms"',
      'X-Powered-By': 'DevLab',
    });
    res.write('{"title":"Sales report","rows":[');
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
          region: ['north', 'south', 'east', 'west'][row % 4],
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
    apiError(req, res, 503, 'service_unavailable', 'Service temporarily unavailable', {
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

  // OpenAPI description of the /api routes, for the Swagger UI and Scalar pages.
  'GET /openapi.json': async (req, res) => {
    sendJson(req, res, 200, openapi, { cache: 'no-cache' });
  },
  'GET /docs': async (req, res) => {
    await serveFile(req, res, 'docs.html');
  },
  'GET /scalar': async (req, res) => {
    await serveFile(req, res, 'scalar.html');
  },
  'HEAD /docs': async (req, res) => {
    await serveFile(req, res, 'docs.html');
  },
  'HEAD /scalar': async (req, res) => {
    await serveFile(req, res, 'scalar.html');
  },

  'GET /__devlab/state': async (req, res) => {
    sendJson(req, res, 200, {
      bootId: BOOT_ID,
      activeSessions: sessions.size,
      nextOrderId,
      ...counters,
      authState: {
        users: [...users.values()].map((u) => ({ name: u.name, email: u.email, createdAt: u.createdAt })),
        locked: [...loginFailures].filter(([, f]) => f.lockedUntil > now()).map(([email, f]) => ({ email, lockedUntil: new Date(f.lockedUntil).toISOString() })),
        mailbox: mailbox.length,
        resetTokens: resetTokens.size,
        faults: [...activeFaults],
        clockOffsetMs,
      },
    });
  },

  'POST /__devlab/reset': async (req, res) => {
    counters = freshCounters();
    sessions.clear();
    nextOrderId = 1000;
    resetAuthState();
    sendJson(req, res, 200, { ok: true, reset: true });
  },
};

// ---------------------------------------------------------------------------
// Auth flows: /login, /register, /forgot-password, /reset-password, /account
// ---------------------------------------------------------------------------
//
// Users live in memory (scrypt-hashed passwords). A fake clock offset lets
// tests jump past the 60 s lockout and the 15 min reset-token expiry without
// waiting. Fault switches inject deliberate bugs so e2e tests can prove that
// they actually detect regressions.

const SEED_USERS = [{ name: 'Demo User', email: 'demo@devlab.test', password: 'Demo1234!' }];
const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 60_000;
const RESET_TOKEN_TTL_MS = 15 * 60_000;
const REMEMBER_MAX_AGE_S = 30 * 24 * 3600;
const LOGIN_SLOW_MS = 2500;
const GENERIC_FORGOT_MESSAGE = "If that email is registered, we've sent you a link to reset your password.";

const FAULTS = {
  'reset-500': 'POST /api/auth/reset returns 500 (the token is not consumed).',
  'login-slow': 'POST /api/auth/login takes an extra 2.5 s.',
  'mail-missing': 'POST /api/auth/forgot answers as usual but delivers no email.',
  'reset-ignores-password': 'POST /api/auth/reset returns 200 but does not change the password.',
  'console-error-on-account': '/api/account omits `preferences`; the /account page logs console.error.',
};

const PASSWORD_RULES = [
  { id: 'length', text: 'At least 8 characters', test: (p) => p.length >= 8 },
  { id: 'upper', text: 'One uppercase letter', test: (p) => /\p{Lu}/u.test(p) },
  { id: 'lower', text: 'One lowercase letter', test: (p) => /\p{Ll}/u.test(p) },
  { id: 'digit', text: 'One number', test: (p) => /\d/.test(p) },
];
const PASSWORD_MAX = 128;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @type {Map<string, {name: string, email: string, salt: Buffer, hash: Buffer, createdAt: string, lastLoginAt: string | null}>} */
const users = new Map();
/** Failed-login tracking keyed by email (also for unknown emails, so lockout does not leak existence). */
/** @type {Map<string, {count: number, lockedUntil: number}>} */
const loginFailures = new Map();
/** @type {Map<string, {email: string, createdAt: number, expiresAt: number, usedAt: number | null}>} */
const resetTokens = new Map();
/** Newest first. */
/** @type {Array<{id: string, to: string, from: string, subject: string, text: string, link: string, path: string, sentAt: string, expiresAt: string}>} */
let mailbox = [];
let nextMailId = 1;
/** @type {Set<string>} */
const activeFaults = new Set();
let clockOffsetMs = 0;

const now = () => Date.now() + clockOffsetMs;
const normEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const str = (v) => (typeof v === 'string' ? v : '');

function hashPassword(password, salt = randomBytes(16)) {
  return { salt, hash: scryptSync(password, salt, 32) };
}

function verifyPassword(user, password) {
  return timingSafeEqual(scryptSync(password, user.salt, 32), user.hash);
}

function createUser({ name, email, password }) {
  const user = { name, email: normEmail(email), ...hashPassword(password), createdAt: new Date(now()).toISOString(), lastLoginAt: null };
  users.set(user.email, user);
  return user;
}

function resetAuthState() {
  users.clear();
  for (const u of SEED_USERS) createUser(u);
  loginFailures.clear();
  resetTokens.clear();
  mailbox = [];
  nextMailId = 1;
  activeFaults.clear();
  clockOffsetMs = 0;
}
resetAuthState();

/** Faults active for this request: global switches + `?fault=a,b` + `X-DevLab-Fault: a,b`. */
function faultOn(req, url, name) {
  if (activeFaults.has(name)) return true;
  const local = [...url.searchParams.getAll('fault'), str(req.headers['x-devlab-fault'])]
    .flatMap((s) => s.split(','))
    .map((s) => s.trim());
  return local.includes(name);
}

function passwordProblems(password) {
  const failed = PASSWORD_RULES.filter((r) => !r.test(password)).map((r) => r.id);
  if (password.length > PASSWORD_MAX) failed.push('max');
  return failed;
}

function passwordFieldError(password) {
  if (!password) return 'Enter a password';
  const failed = passwordProblems(password);
  if (failed.length === 0) return null;
  if (failed.includes('max')) return `Password cannot be longer than ${PASSWORD_MAX} characters`;
  const texts = PASSWORD_RULES.filter((r) => failed.includes(r.id)).map((r) => r.text.toLowerCase());
  return `Password needs: ${texts.join(', ')}`;
}

function authError(req, res, status, code, message, more = {}, opts = {}) {
  sendJson(req, res, status, { error: { code, message, requestId: req.devlabId, ...more } }, opts);
}

function validationError(req, res, fields, opts = {}) {
  authError(req, res, 422, 'validation_failed', 'Check the highlighted fields', { fields }, opts);
}

/** Session for the request, but only if it maps to an existing account. */
function accountSessionOf(req) {
  const s = sessionOf(req);
  if (!s?.email) return null;
  const user = users.get(s.email);
  return user ? { session: s, user } : null;
}

function startSession(user, { remember = false, via = 'auth' } = {}) {
  const token = randomBytes(18).toString('base64url');
  sessions.set(token, { user: user.email, email: user.email, remember, via, createdAt: new Date(now()).toISOString() });
  user.lastLoginAt = new Date(now()).toISOString();
  const maxAge = remember ? `; Max-Age=${REMEMBER_MAX_AGE_S}` : '';
  return [`devlab_session=${token}; ${SESSION_COOKIE_ATTRS}${maxAge}`, `devlab_user=${encodeURIComponent(user.email)}; Path=/; SameSite=Lax${maxAge}`];
}

const CLEAR_SESSION_COOKIES = [`devlab_session=; ${SESSION_COOKIE_ATTRS}; Max-Age=0`, `devlab_user=; Path=/; SameSite=Lax; Max-Age=0`];

function endSession(req) {
  const s = sessionOf(req);
  if (s) sessions.delete(s.token);
  return Boolean(s);
}

/** Only same-site absolute paths, never `//host` or `/\host`. */
function safeNext(raw, fallback = '/account') {
  const v = str(raw);
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : fallback;
}

function publicUser(user) {
  return { name: user.name, email: user.email, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt };
}

function checkResetToken(token) {
  if (!token) return { ok: false, status: 400, reason: 'missing', message: 'The reset link is missing its token.' };
  const rec = resetTokens.get(token);
  if (!rec) return { ok: false, status: 404, reason: 'unknown', message: 'This reset link is not valid.' };
  if (rec.usedAt) return { ok: false, status: 410, reason: 'used', message: 'This link has already been used. Request a new one.' };
  if (rec.expiresAt <= now()) return { ok: false, status: 410, reason: 'expired', message: 'This link has expired (links are valid for 15 minutes). Request a new one.' };
  return { ok: true, rec };
}

function maskEmail(email) {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}${'•'.repeat(Math.max(1, local.length - 1))}@${domain}`;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Serve an HTML template from pages/, replacing `{{key}}` with escaped values. */
async function servePage(req, res, name, { status = 200, vars = {}, headers = {} } = {}) {
  let html = await readFile(join(PAGES_DIR, name), 'utf8');
  html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? escapeHtml(vars[k]) : ''));
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
    'X-Request-Id': req.devlabId,
    ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : html);
}

function redirect(req, res, location, status = 302, headers = {}) {
  res.writeHead(status, { Location: location, 'Cache-Control': 'no-store', 'X-Request-Id': req.devlabId, ...headers });
  res.end();
}

/** Keep `?fault=` when redirecting so per-request faults survive navigation. */
function withFaultQuery(path, url) {
  const f = url.searchParams.getAll('fault');
  if (f.length === 0) return path;
  const sep = path.includes('?') ? '&' : '?';
  return path + sep + f.map((v) => `fault=${encodeURIComponent(v)}`).join('&');
}

function logoutResponse(req, res, url) {
  endSession(req);
  redirect(req, res, withFaultQuery('/login?logged_out=1', url), 303, { 'Set-Cookie': CLEAR_SESSION_COOKIES });
}

function renderMailbox(req, url) {
  const to = normEmail(url.searchParams.get('to'));
  const list = to ? mailbox.filter((m) => m.to === to) : mailbox;
  const items = list
    .map(
      (m) => `
      <li class="card mail" data-testid="mail-item" data-mail-id="${escapeHtml(m.id)}" data-to="${escapeHtml(m.to)}" aria-labelledby="${escapeHtml(m.id)}-subject">
        <h2 id="${escapeHtml(m.id)}-subject" data-testid="mail-subject">${escapeHtml(m.subject)}</h2>
        <dl class="kv">
          <dt>To</dt><dd data-testid="mail-to">${escapeHtml(m.to)}</dd>
          <dt>From</dt><dd>${escapeHtml(m.from)}</dd>
          <dt>Sent</dt><dd data-testid="mail-sent-at"><time datetime="${escapeHtml(m.sentAt)}">${escapeHtml(m.sentAt)}</time></dd>
        </dl>
        <pre class="mail-body" data-testid="mail-body">${escapeHtml(m.text)}</pre>
        <p><a class="btn primary" href="${escapeHtml(m.path)}" data-testid="mail-reset-link">Reset password</a></p>
      </li>`,
    )
    .join('');
  const body = list.length
    ? `<ol class="mailbox" aria-label="Received emails" data-testid="mailbox-list">${items}</ol>`
    : `<p class="card" data-testid="mailbox-empty">No emails${to ? ` for ${escapeHtml(to)}` : ''} yet.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>DevLab — Mailbox</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
  <script src="/theme.js"></script>
</head>
<body data-page="mailbox">
  <header class="topbar" role="banner">
    <div class="brand"><span class="logo" aria-hidden="true">◆</span><span class="brand-name">DevLab</span><span class="brand-sub">Fake mailbox</span></div>
    <nav aria-label="Main" class="topnav">
      <a href="/" data-testid="nav-home">Store</a>
      <a href="/login" data-testid="nav-login">Sign in</a>
      <a href="/__devlab/mailbox" aria-current="page" data-testid="nav-mailbox">Mailbox</a>
    </nav>
  </header>
  <main id="main" class="narrow">
    <div class="card-head">
      <h1>DevLab mailbox</h1>
      <div class="row">
        <a class="btn small" href="/__devlab/mailbox${to ? `?to=${encodeURIComponent(to)}` : ''}" data-testid="mailbox-refresh">Refresh</a>
        <form method="post" action="/__devlab/mailbox/clear"><button type="submit" class="btn small ghost" data-testid="mailbox-clear">Empty mailbox</button></form>
      </div>
    </div>
    <p class="hint" data-testid="mailbox-count">${list.length} email(s)${to ? ` for ${escapeHtml(to)}` : ''}. Newest first. JSON at <a href="/__devlab/mailbox.json">/__devlab/mailbox.json</a>.</p>
    ${body}
  </main>
</body>
</html>`;
}

/** @type {Record<string, (req: any, res: any, url: URL) => Promise<void>>} */
const authRoutes = {
  // ---- Pages --------------------------------------------------------------
  'GET /login': async (req, res, url) => {
    if (accountSessionOf(req)) return redirect(req, res, safeNext(url.searchParams.get('next')));
    await servePage(req, res, 'login.html');
  },
  'GET /register': async (req, res) => {
    if (accountSessionOf(req)) return redirect(req, res, '/account');
    await servePage(req, res, 'register.html');
  },
  'GET /forgot-password': async (req, res) => servePage(req, res, 'forgot-password.html'),
  'GET /reset-password': async (req, res, url) => {
    const check = checkResetToken(str(url.searchParams.get('token')));
    if (!check.ok) {
      return servePage(req, res, 'reset-invalid.html', { status: check.status, vars: { reason: check.reason, message: check.message } });
    }
    await servePage(req, res, 'reset-password.html', { vars: { email: maskEmail(check.rec.email) } });
  },
  'GET /account': async (req, res, url) => {
    const a = accountSessionOf(req);
    if (!a) return redirect(req, res, withFaultQuery('/login?next=%2Faccount', url));
    await servePage(req, res, 'account.html', {
      vars: {
        name: a.user.name,
        email: a.user.email,
        createdAt: a.user.createdAt,
        sessionKind: a.session.remember ? 'Persistent (remember me, 30 days)' : 'Browser session (ends when the browser closes)',
      },
    });
  },
  'GET /logout': async (req, res, url) => logoutResponse(req, res, url),
  'POST /logout': async (req, res, url) => logoutResponse(req, res, url),

  // ---- JSON API -----------------------------------------------------------
  'GET /api/auth/password-rules': async (req, res) => {
    sendJson(req, res, 200, { rules: PASSWORD_RULES.map(({ id, text }) => ({ id, text })), maxLength: PASSWORD_MAX }, { cache: 'public, max-age=3600' });
  },

  'POST /api/auth/login': async (req, res, url) => {
    const body = await readJsonBody(req);
    if (faultOn(req, url, 'login-slow')) await sleep(LOGIN_SLOW_MS);
    const db = jitter(60);
    await sleep(db);
    const email = normEmail(body.email);
    const password = str(body.password);
    if (!email || !password) {
      return authError(req, res, 400, 'missing_fields', 'Enter your email and password', {}, { timing: { db } });
    }
    let f = loginFailures.get(email);
    if (f && f.lockedUntil && f.lockedUntil <= now()) {
      loginFailures.delete(email);
      f = undefined;
    }
    const lockedResponse = (until) => {
      const retryAfter = Math.max(1, Math.ceil((until - now()) / 1000));
      authError(req, res, 423, 'account_locked',
        `Account temporarily locked after too many failed attempts. Try again in ${retryAfter} seconds.`,
        { retryAfter, lockedUntil: new Date(until).toISOString() },
        { timing: { db }, headers: { 'Retry-After': String(retryAfter) } });
    };
    if (f?.lockedUntil) return lockedResponse(f.lockedUntil);

    const user = users.get(email);
    if (!user || !verifyPassword(user, password)) {
      counters.auth.failedLogins++;
      f = f ?? { count: 0, lockedUntil: 0 };
      f.count++;
      loginFailures.set(email, f);
      if (f.count >= MAX_FAILED_LOGINS) {
        f.lockedUntil = now() + LOCK_MS;
        counters.auth.lockouts++;
        return lockedResponse(f.lockedUntil);
      }
      const left = MAX_FAILED_LOGINS - f.count;
      return authError(req, res, 401, 'invalid_credentials',
        `Incorrect email or password. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`,
        { attemptsRemaining: left }, { timing: { db } });
    }
    loginFailures.delete(email);
    counters.auth.logins++;
    const remember = body.remember === true;
    sendJson(req, res, 200, { ok: true, user: publicUser(user), remember, redirect: safeNext(body.next) }, {
      timing: { db },
      headers: { 'Set-Cookie': startSession(user, { remember }) },
    });
  },

  'POST /api/auth/register': async (req, res) => {
    const body = await readJsonBody(req);
    const db = jitter(80);
    await sleep(db);
    const name = str(body.name).trim();
    const email = normEmail(body.email);
    const password = str(body.password);
    const confirm = str(body.confirm);
    /** @type {Record<string, string>} */
    const fields = {};
    if (!name) fields.name = 'Enter your name';
    else if (name.length > 80) fields.name = 'Name cannot be longer than 80 characters';
    if (!email) fields.email = 'Enter your email';
    else if (!EMAIL_RE.test(email)) fields.email = 'Enter a valid email address (e.g. name@example.com)';
    const pwErr = passwordFieldError(password);
    if (pwErr) fields.password = pwErr;
    if (!confirm) fields.confirm = 'Re-enter your password';
    else if (confirm !== password) fields.confirm = 'Passwords do not match';
    if (Object.keys(fields).length) return validationError(req, res, fields, { timing: { db } });
    if (users.has(email)) {
      return authError(req, res, 409, 'email_taken', 'An account with that email already exists', { fields: { email: 'An account with that email already exists' } }, { timing: { db } });
    }
    const user = createUser({ name, email, password });
    counters.auth.registrations++;
    sendJson(req, res, 201, { ok: true, user: publicUser(user), redirect: '/account' }, {
      timing: { db },
      headers: { Location: '/account', 'Set-Cookie': startSession(user) },
    });
  },

  'POST /api/auth/forgot': async (req, res, url) => {
    const body = await readJsonBody(req);
    const ext = jitter(120);
    await sleep(ext);
    const email = normEmail(body.email);
    if (!email || !EMAIL_RE.test(email)) {
      return validationError(req, res, { email: 'Enter a valid email address (e.g. name@example.com)' }, { timing: { ext } });
    }
    const user = users.get(email);
    if (user) {
      if (faultOn(req, url, 'mail-missing')) {
        counters.auth.resetEmailsSuppressed++;
      } else {
        const token = randomBytes(24).toString('base64url');
        const created = now();
        resetTokens.set(token, { email, createdAt: created, expiresAt: created + RESET_TOKEN_TTL_MS, usedAt: null });
        const path = `/reset-password?token=${token}`;
        const link = `http://${req.headers.host ?? `${HOST}:${PORT}`}${path}`;
        mailbox.unshift({
          id: `mail-${nextMailId++}`,
          to: email,
          from: 'no-reply@devlab.test',
          subject: 'Reset your DevLab password',
          text:
            `Hi ${user.name},\n\n` +
            `We received a request to reset the password for your DevLab account.\n` +
            `Open this link to choose a new one (it expires in 15 minutes and can only be used once):\n\n` +
            `${link}\n\n` +
            `If you didn't ask for this, you can ignore this email.`,
          link,
          path,
          token,
          sentAt: new Date(created).toISOString(),
          expiresAt: new Date(created + RESET_TOKEN_TTL_MS).toISOString(),
        });
        counters.auth.resetEmails++;
      }
    }
    sendJson(req, res, 200, { ok: true, message: GENERIC_FORGOT_MESSAGE }, { timing: { ext } });
  },

  'GET /api/auth/reset': async (req, res, url) => {
    const check = checkResetToken(str(url.searchParams.get('token')));
    if (!check.ok) return authError(req, res, check.status, `token_${check.reason}`, check.message, { reason: check.reason });
    sendJson(req, res, 200, { ok: true, email: maskEmail(check.rec.email), expiresAt: new Date(check.rec.expiresAt).toISOString() });
  },

  'POST /api/auth/reset': async (req, res, url) => {
    const body = await readJsonBody(req);
    const db = jitter(70);
    await sleep(db);
    const check = checkResetToken(str(body.token));
    if (!check.ok) return authError(req, res, check.status, `token_${check.reason}`, check.message, { reason: check.reason }, { timing: { db } });
    const password = str(body.password);
    const confirm = str(body.confirm);
    /** @type {Record<string, string>} */
    const fields = {};
    const pwErr = passwordFieldError(password);
    if (pwErr) fields.password = pwErr;
    if (!confirm) fields.confirm = 'Re-enter your password';
    else if (confirm !== password) fields.confirm = 'Passwords do not match';
    if (Object.keys(fields).length) return validationError(req, res, fields, { timing: { db } });
    if (faultOn(req, url, 'reset-500')) {
      return authError(req, res, 500, 'internal_error', 'Internal error while updating the password (simulated)', {}, { timing: { db } });
    }
    check.rec.usedAt = now();
    const user = users.get(check.rec.email);
    if (user && !faultOn(req, url, 'reset-ignores-password')) {
      Object.assign(user, hashPassword(password));
      loginFailures.delete(user.email);
      // A password reset signs the account out everywhere.
      for (const [t, s] of sessions) if (s.email === user.email) sessions.delete(t);
    }
    counters.auth.resetsCompleted++;
    sendJson(req, res, 200, { ok: true, message: 'Password updated. You can now sign in.', redirect: '/login?reset=1' }, { timing: { db } });
  },

  'POST /api/auth/logout': async (req, res) => {
    const hadSession = endSession(req);
    sendJson(req, res, 200, { ok: true, hadSession }, { headers: { 'Set-Cookie': CLEAR_SESSION_COOKIES } });
  },

  'GET /api/auth/me': async (req, res) => {
    const a = accountSessionOf(req);
    if (!a) return authError(req, res, 401, 'unauthenticated', 'You are not signed in');
    sendJson(req, res, 200, { user: publicUser(a.user), session: { createdAt: a.session.createdAt, remember: Boolean(a.session.remember) } }, { cache: 'private, no-store' });
  },

  'GET /api/account': async (req, res, url) => {
    const db = jitter(40);
    await sleep(db);
    const a = accountSessionOf(req);
    if (!a) return authError(req, res, 401, 'unauthenticated', 'You must sign in to view your account', {}, { timing: { db } });
    const data = { ...publicUser(a.user), preferences: { language: 'en-US', newsletter: false } };
    // Fault: drop `preferences`; the account page then hits a TypeError and logs console.error.
    if (faultOn(req, url, 'console-error-on-account')) delete data.preferences;
    sendJson(req, res, 200, data, { timing: { db }, cache: 'private, no-store' });
  },

  // ---- Admin --------------------------------------------------------------
  'GET /__devlab/faults': async (req, res) => {
    sendJson(req, res, 200, { faults: Object.entries(FAULTS).map(([name, description]) => ({ name, on: activeFaults.has(name), description })) });
  },

  'POST /__devlab/faults': async (req, res) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return authError(req, res, 400, 'invalid_body', 'Send an object {"fault-name": "on" | "off"}');
    }
    const entries = Object.entries(body);
    const unknown = entries.map(([k]) => k).filter((k) => k !== 'all' && !(k in FAULTS));
    if (unknown.length) return authError(req, res, 400, 'unknown_fault', `Unknown fault: ${unknown.join(', ')}`, { known: Object.keys(FAULTS) });
    for (const [name, value] of entries) {
      const on = value === true || value === 'on';
      const off = value === false || value === 'off';
      if (!on && !off) return authError(req, res, 400, 'invalid_value', `Invalid value for ${name}: use "on" or "off"`);
      const names = name === 'all' ? Object.keys(FAULTS) : [name];
      for (const n of names) on ? activeFaults.add(n) : activeFaults.delete(n);
    }
    sendJson(req, res, 200, { ok: true, active: [...activeFaults] });
  },

  'GET /__devlab/clock': async (req, res) => {
    sendJson(req, res, 200, { offsetMs: clockOffsetMs, now: new Date(now()).toISOString() });
  },

  'POST /__devlab/clock': async (req, res) => {
    const body = await readJsonBody(req);
    if (Number.isFinite(body.advanceMs)) clockOffsetMs += body.advanceMs;
    else if (Number.isFinite(body.offsetMs)) clockOffsetMs = body.offsetMs;
    else return authError(req, res, 400, 'invalid_body', 'Send {"advanceMs": n} or {"offsetMs": n}');
    sendJson(req, res, 200, { ok: true, offsetMs: clockOffsetMs, now: new Date(now()).toISOString() });
  },

  'GET /__devlab/mailbox': async (req, res, url) => {
    const html = renderMailbox(req, url);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(html),
      'Cache-Control': 'no-store',
      'X-Request-Id': req.devlabId,
    });
    res.end(html);
  },

  'GET /__devlab/mailbox.json': async (req, res, url) => {
    const to = normEmail(url.searchParams.get('to'));
    const messages = to ? mailbox.filter((m) => m.to === to) : mailbox;
    sendJson(req, res, 200, { total: messages.length, messages });
  },

  // Ad-blocker fixture (#19): a page that loads a script the test list blocks.
  // `/__devlab/ads/hits` counts how many times the server actually served ad.js,
  // so a blocked request is visible as a count that did not move.
  'GET /__devlab/ads/page.html': async (req, res) => {
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>DevLab ads</title></head><body><h1 id="ads-title">Ad fixture</h1><p>The ad script below is blocked when the ad blocker is on.</p><div class="devlab-ad" id="static-ad">Static advertisement</div><script src="/__devlab/ads/ad.js"></script></body></html>';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store', 'X-Request-Id': req.devlabId });
    res.end(html);
  },

  'GET /__devlab/ads/ad.js': async (req, res) => {
    adHits++;
    const js = "window.__adRan = true; var d = document.createElement('div'); d.className = 'devlab-ad'; d.textContent = 'Advertisement'; document.body.appendChild(d);";
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': Buffer.byteLength(js), 'Cache-Control': 'no-store', 'X-Request-Id': req.devlabId });
    res.end(js);
  },

  'GET /__devlab/ads/hits': async (req, res) => {
    sendJson(req, res, 200, { adJs: adHits });
  },

  'POST /__devlab/mailbox/clear': async (req, res) => {
    mailbox = [];
    if (/application\/json/.test(str(req.headers.accept))) return sendJson(req, res, 200, { ok: true });
    redirect(req, res, '/__devlab/mailbox', 303);
  },
};
Object.assign(routes, authRoutes);

// GET /api/orders/:id — used by the /orders/:id detail page.
async function orderDetail(req, res, id) {
  const db = jitter(35);
  await sleep(db);
  sendJson(req, res, 200, {
    id,
    status: 'shipped',
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    items: [{ productId: 'p-1', qty: 1 }, { productId: 'p-4', qty: 2 }],
    total: 109.88,
  }, { timing: { db } });
}


// ---------------------------------------------------------------------------
// Streams (#161): a WebSocket echo/push endpoint, an SSE endpoint and a
// streamed fetch body, for Astral's stream tools. The WebSocket handshake and
// framing are implemented here (RFC 6455, enough for text, binary, ping and
// close) so the lab stays dependency-free.
// ---------------------------------------------------------------------------

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** @type {Set<import('node:net').Socket>} */
const wsClients = new Set();
/** @type {Set<import('node:http').ServerResponse>} */
const sseClients = new Set();
let wsSeq = 0;
let ssePushId = 100;

/** One unmasked server frame. */
function wsFrame(opcode, payload) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]) : (() => {
    const b = Buffer.alloc(10);
    b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2);
    return b;
  })();
  return Buffer.concat([head, payload]);
}
const wsText = (sock, text) => { if (!sock.destroyed) sock.write(wsFrame(1, Buffer.from(String(text)))); };
function wsClose(sock, code = 1000, reason = '') {
  if (sock.destroyed) return;
  const r = Buffer.from(reason);
  const body = Buffer.alloc(2 + r.length);
  body.writeUInt16BE(code, 0); r.copy(body, 2);
  sock.write(wsFrame(8, body));
  sock.end();
}

/** Parses client frames out of `buf`; returns the unconsumed rest. */
function wsDrain(sock, state, chunk) {
  state.buf = Buffer.concat([state.buf, chunk]);
  for (;;) {
    const b = state.buf;
    if (b.length < 2) return;
    const opcode = b[0] & 0x0f;
    const fin = (b[0] & 0x80) !== 0;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
    if (!masked) return wsClose(sock, 1002, 'client frames must be masked');
    if (len > 4 * 1024 * 1024) return wsClose(sock, 1009, 'too big');
    if (b.length < off + 4 + len) return;
    const mask = b.subarray(off, off + 4);
    const data = Buffer.from(b.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    state.buf = b.subarray(off + 4 + len);
    if (opcode === 8) { wsClose(sock, 1000, 'bye'); return; }
    if (opcode === 9) { sock.write(wsFrame(10, data)); continue; }
    if (opcode === 10) continue;
    if (opcode === 1 || opcode === 2) { state.kind = opcode; state.parts = [data]; }
    else if (opcode === 0) state.parts.push(data);
    if (!fin) continue;
    wsMessage(sock, state.kind, Buffer.concat(state.parts));
    state.parts = [];
  }
}

/** What the lab does with a client message: echo it; `{"cmd":"close"}` closes; `{"cmd":"burst","n":3}` pushes n messages. */
function wsMessage(sock, kind, data) {
  if (kind === 2) { sock.write(wsFrame(2, data)); return; }
  const text = data.toString('utf8');
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (parsed && parsed.cmd === 'close') return wsClose(sock, 4000, 'closed on request');
  if (parsed && parsed.cmd === 'burst') {
    const n = Math.min(Number(parsed.n) || 3, 50);
    for (let i = 1; i <= n; i++) wsText(sock, JSON.stringify({ event: 'burst', i, of: n }));
    return;
  }
  wsText(sock, JSON.stringify({ event: 'echo', echo: parsed === undefined ? text : parsed }));
}

function wsUpgrade(req, sock) {
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  const origin = req.headers.origin;
  const key = req.headers['sec-websocket-key'];
  const okOrigin = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if (url.pathname !== '/ws' || !key || !okOrigin || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    sock.write(`HTTP/1.1 ${okOrigin ? 404 : 403} ${okOrigin ? 'Not Found' : 'Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    sock.destroy();
    return;
  }
  const wanted = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
  sock.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` + (wanted.length ? `Sec-WebSocket-Protocol: ${wanted[0]}\r\n` : '') + '\r\n',
  );
  const state = { buf: Buffer.alloc(0), parts: [], kind: 1 };
  wsClients.add(sock);
  wsSeq++;
  counters.byRoute['WS /ws'] = (counters.byRoute['WS /ws'] ?? 0) + 1;
  sock.on('data', (chunk) => wsDrain(sock, state, chunk));
  sock.on('close', () => wsClients.delete(sock));
  sock.on('error', () => wsClients.delete(sock));
  wsText(sock, JSON.stringify({ event: 'welcome', connection: wsSeq, protocol: wanted[0] ?? null }));
}

/** Everything the lab pushes: to every WebSocket as text, to every SSE client as a `data:` event. */
function pushToStreams(text) {
  for (const s of wsClients) wsText(s, text);
  for (const r of sseClients) r.write(`id: ${++ssePushId}\ndata: ${text.replace(/\n/g, ' ')}\n\n`);
  return { websockets: wsClients.size, sse: sseClients.size };
}

let openFetches = 0;
const streamRoutes = {
  // Server-sent events: a hello, a named `price` event, then whatever is pushed.
  'GET /api/streams/sse': async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Request-Id': req.devlabId });
    res.write('retry: 500\n\n');
    res.write(`id: 1\ndata: ${JSON.stringify({ event: 'sse-hello' })}\n\n`);
    res.write(`event: price\nid: 2\ndata: ${JSON.stringify({ sym: 'ACME', px: 10 })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
  },
  // A streamed fetch body: NDJSON lines 300 ms apart, then the end.
  'GET /api/streams/ndjson': async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Request-Id': req.devlabId });
    for (let seq = 1; seq <= 3; seq++) {
      if (res.destroyed) return;
      res.write(JSON.stringify({ seq, done: seq === 3, token: 'ndjson-secret-token-0123456789' }) + '\n');
      if (seq < 3) await sleep(300);
    }
    res.end();
  },
  // An NDJSON body that never ends, a line every 100 ms: for a page that cancels
  // its reader. `openFetches` in /api/streams/state says how many are still open.
  'GET /api/streams/open': async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Request-Id': req.devlabId });
    openFetches++;
    let seq = 0;
    const timer = setInterval(() => res.write(JSON.stringify({ seq: ++seq }) + '\n'), 100);
    res.on('close', () => { clearInterval(timer); openFetches--; });
  },
  // Pushes `{text}` (any text; JSON is typical) to every WebSocket and SSE client.
  'POST /api/streams/push': async (req, res) => {
    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text : JSON.stringify(body ?? {});
    sendJson(req, res, 200, { pushed: true, ...pushToStreams(text.slice(0, 10_000)) });
  },
  'GET /api/streams/state': async (req, res) => {
    sendJson(req, res, 200, { websockets: wsClients.size, sse: sseClients.size, connections: wsSeq, openFetches });
  },
};
Object.assign(routes, streamRoutes);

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

async function serveFile(req, res, relPath, { cache = 'no-cache', status = 200, headers = {} } = {}) {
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
    ...headers,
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
      apiError(req, res, 404, 'not_found', `Not found: ${req.method} ${path}`);
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'X-Request-Id': req.devlabId }).end();
    } else if (path === '/csp/strict.html') {
      // A page under a strict style-src, for Astral's overlays (#112).
      await serveFile(req, res, 'csp/strict.html', { headers: { 'Content-Security-Policy': "default-src 'self'; style-src 'self'" } });
    } else if (path === '/upload') {
      // A file input that shows what the page received (Astral's `upload`, #151).
      await serveFile(req, res, 'upload.html');
    } else if (path === '/assets/version.js') {
      serveVersionAsset(req, res);
    } else if (/^\/orders\/\d+\/?$/.test(path)) {
      await serveFile(req, res, 'order.html');
    } else if (path === '/' || path === '/settings' || path === '/index.html') {
      // /settings is a pushState route rendered by the SPA in index.html.
      await serveFile(req, res, 'index.html');
    } else if (!(await serveFile(req, res, path.slice(1)))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Request-Id': req.devlabId });
      res.end('404 — not found');
    }
  } catch (err) {
    const status = err?.status ?? 500;
    if (!res.headersSent) apiError(req, res, status, 'server_error', String(err?.message ?? err));
    else res.destroy();
  }
  counters.byStatus[res.statusCode] = (counters.byStatus[res.statusCode] ?? 0) + 1;
});

server.on('upgrade', wsUpgrade);

server.on('error', (err) => {
  console.error(`[devlab] ${err.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  console.log(`[devlab] DevLab listening on http://${HOST}:${port}/  (Ctrl+C to quit)`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    server.closeAllConnections?.();
    process.exit(0);
  });
}
