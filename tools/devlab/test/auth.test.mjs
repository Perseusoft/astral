// End-to-end tests for the DevLab auth flows + fault switches.
//   node --test tools/devlab/test/
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
let child;
let base;

before(async () => {
  child = spawn(process.execPath, [SERVER, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    child.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.on('exit', (code) => reject(new Error(`server exited (${code})`)));
  });
});

after(() => child?.kill('SIGTERM'));

beforeEach(async () => {
  await fetch(`${base}/__devlab/reset`, { method: 'POST' });
});

/** Minimal cookie-jar client. */
function client() {
  const jar = new Map();
  async function req(method, path, body, headers = {}) {
    const h = { ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (!value || attrs.some((a) => /max-age=0/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, value);
    }
    const ct = res.headers.get('content-type') ?? '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { res, status: res.status, data };
  }
  return {
    jar,
    get: (p, h) => req('GET', p, undefined, h),
    post: (p, b, h) => req('POST', p, b ?? {}, h),
  };
}

const DEMO = { email: 'demo@devlab.test', password: 'Demo1234!' };
const admin = client();
const setFaults = (f) => admin.post('/__devlab/faults', f);
const advanceClock = (ms) => admin.post('/__devlab/clock', { advanceMs: ms });
const mailbox = async (to) => (await admin.get(`/__devlab/mailbox.json${to ? `?to=${encodeURIComponent(to)}` : ''}`)).data;

async function requestReset(email) {
  const r = await client().post('/api/auth/forgot', { email });
  assert.equal(r.status, 200);
  return r;
}

// ---------------------------------------------------------------------------

test('login success sets HttpOnly session and /account greets the user', async () => {
  const c = client();
  const r = await c.post('/api/auth/login', DEMO);
  assert.equal(r.status, 200);
  assert.equal(r.data.redirect, '/account');
  const setCookie = r.res.headers.getSetCookie().find((x) => x.startsWith('devlab_session='));
  assert.match(setCookie, /HttpOnly/);
  assert.doesNotMatch(setCookie, /Max-Age/, 'without remember-me the session cookie is a browser-session cookie');
  const page = await c.get('/account');
  assert.equal(page.status, 200);
  assert.match(page.data, /Hola, Usuaria Demo/);
  assert.match(page.data, /data-testid="account-email">demo@devlab\.test</);
});

test('remember-me makes the session cookie persistent', async () => {
  const r = await client().post('/api/auth/login', { ...DEMO, remember: true });
  const setCookie = r.res.headers.getSetCookie().find((x) => x.startsWith('devlab_session='));
  assert.match(setCookie, /Max-Age=2592000/);
  assert.match(setCookie, /HttpOnly/);
});

test('/account redirects to /login when not authenticated', async () => {
  const r = await client().get('/account');
  assert.equal(r.status, 302);
  assert.equal(r.res.headers.get('location'), '/login?next=%2Faccount');
});

test('/login redirects to /account when already authenticated', async () => {
  const c = client();
  await c.post('/api/auth/login', DEMO);
  const r = await c.get('/login');
  assert.equal(r.status, 302);
  assert.equal(r.res.headers.get('location'), '/account');
});

test('wrong password: 401 with attempts remaining; 5th attempt locks for 60 s (423)', async () => {
  const c = client();
  for (let i = 1; i <= 4; i++) {
    const r = await c.post('/api/auth/login', { ...DEMO, password: 'nope' });
    assert.equal(r.status, 401);
    assert.equal(r.data.error.code, 'invalid_credentials');
    assert.equal(r.data.error.attemptsRemaining, 5 - i);
    assert.match(r.data.error.message, /Correo o contraseña incorrectos/);
  }
  const locked = await c.post('/api/auth/login', { ...DEMO, password: 'nope' });
  assert.equal(locked.status, 423);
  assert.equal(locked.data.error.code, 'account_locked');
  assert.equal(locked.res.headers.get('retry-after'), '60');
  assert.match(locked.data.error.message, /bloqueada/);

  // Even the right password is refused while locked.
  assert.equal((await c.post('/api/auth/login', DEMO)).status, 423);

  await advanceClock(61_000);
  assert.equal((await c.post('/api/auth/login', DEMO)).status, 200);
});

test('unknown email behaves like a wrong password (no account enumeration)', async () => {
  const r = await client().post('/api/auth/login', { email: 'nadie@devlab.test', password: 'x' });
  assert.equal(r.status, 401);
  assert.equal(r.data.error.code, 'invalid_credentials');
});

test('legacy demo/demo login still works and maps onto the seed account', async () => {
  const c = client();
  const r = await c.post('/api/login', { user: 'demo', password: 'demo' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user, 'demo');
  const page = await c.get('/account');
  assert.equal(page.status, 200);
  assert.match(page.data, /Hola, Usuaria Demo/);
});

test('register: validation, duplicate 409, success logs in', async () => {
  const c = client();
  const bad = await c.post('/api/auth/register', { name: '', email: 'no-es-correo', password: 'abc', confirm: 'abd' });
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys(bad.data.error.fields).sort(), ['confirm', 'email', 'name', 'password']);

  const dup = await c.post('/api/auth/register', { name: 'Otra', email: 'DEMO@devlab.test', password: 'Valida123', confirm: 'Valida123' });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error.code, 'email_taken');

  const ok = await c.post('/api/auth/register', { name: 'Ana Pruebas', email: 'ana@devlab.test', password: 'Valida123', confirm: 'Valida123' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.redirect, '/account');
  const page = await c.get('/account');
  assert.match(page.data, /Hola, Ana Pruebas/);
});

test('register + logout + login', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Leo', email: 'leo@devlab.test', password: 'Clave1234', confirm: 'Clave1234' });
  const out = await c.post('/logout');
  assert.equal(out.status, 303);
  assert.equal(out.res.headers.get('location'), '/login?logged_out=1');
  assert.equal((await c.get('/account')).status, 302);
  assert.equal((await c.post('/api/auth/login', { email: 'leo@devlab.test', password: 'Clave1234' })).status, 200);
  assert.equal((await c.get('/account')).status, 200);
});

test('forgot password: generic answer, mailbox entry, single-use reset, old password fails', async () => {
  const unknown = await requestReset('nadie@devlab.test');
  const known = await requestReset(DEMO.email);
  assert.equal(unknown.data.message, known.data.message);
  assert.match(known.data.message, /Si el correo existe, te enviamos un enlace/);

  const mb = await mailbox(DEMO.email);
  assert.equal(mb.total, 1);
  const mail = mb.messages[0];
  assert.match(mail.path, /^\/reset-password\?token=/);
  assert.equal((await mailbox('nadie@devlab.test')).total, 0);

  const html = (await admin.get('/__devlab/mailbox')).data;
  assert.match(html, /data-testid="mail-reset-link"/);

  const page = await client().get(mail.path);
  assert.equal(page.status, 200);
  assert.match(page.data, /Restablecer contraseña/);

  const weak = await client().post('/api/auth/reset', { token: mail.token, password: 'debil', confirm: 'debil' });
  assert.equal(weak.status, 422);
  assert.ok(weak.data.error.fields.password);

  const ok = await client().post('/api/auth/reset', { token: mail.token, password: 'Nueva5678', confirm: 'Nueva5678' });
  assert.equal(ok.status, 200);

  assert.equal((await client().post('/api/auth/login', DEMO)).status, 401);
  assert.equal((await client().post('/api/auth/login', { email: DEMO.email, password: 'Nueva5678' })).status, 200);

  const reuse = await client().post('/api/auth/reset', { token: mail.token, password: 'Otra56789', confirm: 'Otra56789' });
  assert.equal(reuse.status, 410);
  assert.equal(reuse.data.error.reason, 'used');
  const usedPage = await client().get(mail.path);
  assert.equal(usedPage.status, 410);
  assert.match(usedPage.data, /data-reason="used"/);
  assert.match(usedPage.data, /Enlace no válido/);
});

test('reset token expires after 15 minutes; unknown/missing tokens are rejected', async () => {
  await requestReset(DEMO.email);
  const { token, path } = (await mailbox()).messages[0];
  await advanceClock(15 * 60_000 + 1000);
  const page = await client().get(path);
  assert.equal(page.status, 410);
  assert.match(page.data, /data-reason="expired"/);
  assert.equal((await client().post('/api/auth/reset', { token, password: 'Nueva5678', confirm: 'Nueva5678' })).status, 410);
  assert.equal((await client().get('/reset-password?token=nope')).status, 404);
  assert.equal((await client().get('/reset-password')).status, 400);
});

test('password reset signs out existing sessions', async () => {
  const c = client();
  await c.post('/api/auth/login', DEMO);
  await requestReset(DEMO.email);
  const { token } = (await mailbox()).messages[0];
  await client().post('/api/auth/reset', { token, password: 'Nueva5678', confirm: 'Nueva5678' });
  assert.equal((await c.get('/account')).status, 302);
});

// ---- Faults -------------------------------------------------------------

test('fault admin: list, toggle, reject unknown, cleared by /__devlab/reset', async () => {
  const list = await admin.get('/__devlab/faults');
  assert.deepEqual(list.data.faults.map((f) => f.name).sort(), ['console-error-on-account', 'login-slow', 'mail-missing', 'reset-500', 'reset-ignores-password']);
  assert.equal((await setFaults({ 'reset-500': 'on' })).data.active[0], 'reset-500');
  assert.equal((await setFaults({ bogus: 'on' })).status, 400);
  assert.equal((await setFaults({ 'reset-500': 'maybe' })).status, 400);
  await admin.post('/__devlab/reset');
  assert.deepEqual((await admin.get('/__devlab/state')).data.authState.faults, []);
});

test('fault reset-500: reset endpoint fails and the token stays usable', async () => {
  await requestReset(DEMO.email);
  const { token } = (await mailbox()).messages[0];
  await setFaults({ 'reset-500': 'on' });
  const r = await client().post('/api/auth/reset', { token, password: 'Nueva5678', confirm: 'Nueva5678' });
  assert.equal(r.status, 500);
  await setFaults({ 'reset-500': 'off' });
  assert.equal((await client().post('/api/auth/reset', { token, password: 'Nueva5678', confirm: 'Nueva5678' })).status, 200);
});

test('fault via ?fault= query applies to that request only', async () => {
  await requestReset(DEMO.email);
  const { token } = (await mailbox()).messages[0];
  const body = { token, password: 'Nueva5678', confirm: 'Nueva5678' };
  assert.equal((await client().post('/api/auth/reset?fault=reset-500', body)).status, 500);
  assert.equal((await client().post('/api/auth/reset', body)).status, 200);
});

test('fault login-slow delays login by ~2.5 s', async () => {
  await setFaults({ 'login-slow': 'on' });
  const t0 = performance.now();
  const r = await client().post('/api/auth/login', DEMO);
  assert.equal(r.status, 200);
  assert.ok(performance.now() - t0 >= 2500);
});

test('fault mail-missing: same generic answer, no email delivered', async () => {
  const r = await client().post('/api/auth/forgot?fault=mail-missing', { email: DEMO.email });
  assert.equal(r.status, 200);
  assert.match(r.data.message, /Si el correo existe/);
  assert.equal((await mailbox()).total, 0);
  const empty = (await admin.get('/__devlab/mailbox')).data;
  assert.match(empty, /data-testid="mailbox-empty"/);
});

test('fault reset-ignores-password: reset "succeeds" but the old password still works', async () => {
  await requestReset(DEMO.email);
  const { token } = (await mailbox()).messages[0];
  await setFaults({ 'reset-ignores-password': 'on' });
  assert.equal((await client().post('/api/auth/reset', { token, password: 'Nueva5678', confirm: 'Nueva5678' })).status, 200);
  assert.equal((await client().post('/api/auth/login', DEMO)).status, 200);
  assert.equal((await client().post('/api/auth/login', { email: DEMO.email, password: 'Nueva5678' })).status, 401);
});

test('fault console-error-on-account drops preferences from /api/account', async () => {
  const c = client();
  await c.post('/api/auth/login', DEMO);
  assert.ok((await c.get('/api/account')).data.preferences);
  await setFaults({ 'console-error-on-account': 'on' });
  assert.equal((await c.get('/api/account')).data.preferences, undefined);
});

test('/__devlab/reset clears users, mailbox, lockouts and clock', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Tmp', email: 'tmp@devlab.test', password: 'Clave1234', confirm: 'Clave1234' });
  await requestReset(DEMO.email);
  await advanceClock(5000);
  await admin.post('/__devlab/reset');
  const s = (await admin.get('/__devlab/state')).data.authState;
  assert.deepEqual(s.users.map((u) => u.email), ['demo@devlab.test']);
  assert.equal(s.mailbox, 0);
  assert.equal(s.clockOffsetMs, 0);
  assert.equal((await c.get('/account')).status, 302);
});

test('auth pages and existing pages are served', async () => {
  for (const p of ['/', '/login', '/register', '/forgot-password', '/orders/42', '/settings']) {
    const r = await client().get(p);
    assert.equal(r.status, 200, p);
  }
  // Templates are not reachable as static files (keeps /account guarded).
  assert.equal((await client().get('/account.html')).status, 404);
});
