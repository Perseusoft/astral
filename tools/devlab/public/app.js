// DevLab front-end. Plain JS, no build step, no dependencies.
// Several scenarios are *intentionally* broken (uncaught TypeError, unhandled
// rejection, console.error) — they exist so Astral's dev tools can catch them.
'use strict';

const $ = (sel) => document.querySelector(sel);
const LS_USER = 'devlab:user';
const LS_LOGIN_AT = 'devlab:loginAt';
const LS_VISITS = 'devlab:visits';
const LS_THEME = 'devlab:theme';
const SS_TOKEN = 'devlab:clientToken';
const SS_TAB = 'devlab:tabOpenedAt';
const IDB_NAME = 'devlab-db';

// ---------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------

function log(kind, label, detail) {
  const li = document.createElement('li');
  li.dataset.kind = kind;
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = new Date().toLocaleTimeString('es-ES', { hour12: false }) + '.' + String(Date.now() % 1000).padStart(3, '0');
  const k = document.createElement('span');
  k.className = 'k ' + kind;
  k.textContent = { ok: 'OK', err: 'ERROR', warn: 'AVISO', info: 'INFO', click: 'CLIC' }[kind] ?? kind.toUpperCase();
  const d = document.createElement('span');
  d.textContent = label + (detail ? ' — ' + detail : '');
  li.append(t, k, d);
  const list = $('#activity-log');
  list.prepend(li);
  while (list.children.length > 200) list.lastElementChild.remove();
}

function showResult(text) {
  $('#result').textContent = text;
}

/** fetch() wrapper that records status + elapsed time in the activity log. */
async function timedFetch(url, options = {}) {
  const method = (options.method ?? 'GET').toUpperCase();
  const started = performance.now();
  try {
    const res = await fetch(url, { credentials: 'same-origin', ...options });
    const ms = Math.round(performance.now() - started);
    const reqId = res.headers.get('x-request-id') ?? '—';
    log(res.ok || res.status === 304 ? 'ok' : 'err', `${method} ${url}`, `${res.status} en ${ms} ms (req ${reqId.slice(0, 8)})`);
    return res;
  } catch (err) {
    log('err', `${method} ${url}`, `fallo de red: ${err.message}`);
    throw err;
  }
}

async function withBusy(button, fn) {
  button.setAttribute('aria-busy', 'true');
  try {
    return await fn();
  } finally {
    button.removeAttribute('aria-busy');
  }
}

// ---------------------------------------------------------------------------
// Session + storage state
// ---------------------------------------------------------------------------

let currentUser = null;

function renderSession() {
  const loggedIn = Boolean(currentUser);
  $('#login-form').hidden = loggedIn;
  $('#session-box').hidden = !loggedIn;
  $('#session-status').textContent = loggedIn ? `Sesión iniciada como ${currentUser}` : '';
}

function idbPut(key, value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('prefs');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('prefs', 'readwrite');
      tx.objectStore('prefs').put(value, key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

function idbDelete() {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(IDB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

const listOrNone = (arr) => (arr.length ? arr.join(', ') : '(vacío)');

async function refreshStorage() {
  const cookieNames = document.cookie ? document.cookie.split(';').map((c) => c.split('=')[0].trim()) : [];
  $('[data-testid="storage-cookies"]').textContent = listOrNone(cookieNames);

  const lsKeys = Object.keys(localStorage).sort();
  $('[data-testid="storage-local"]').textContent = listOrNone(lsKeys);
  const ssKeys = Object.keys(sessionStorage).sort();
  $('[data-testid="storage-session"]').textContent = listOrNone(ssKeys);

  let idbText = 'no disponible';
  if (indexedDB.databases) {
    try {
      const dbs = await indexedDB.databases();
      idbText = dbs.length ? 'presente: ' + dbs.map((d) => d.name).join(', ') : '(ninguna base)';
    } catch (e) {
      idbText = 'error: ' + e.message;
    }
  }
  $('[data-testid="storage-idb"]').textContent = idbText;

  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' });
    const me = await res.json();
    currentUser = me.user;
    $('[data-testid="storage-server-cookies"]').textContent = listOrNone(
      me.cookiesSeenByServer.map((c) => (c.httpOnly ? `${c.name} (HttpOnly)` : c.name)),
    );
  } catch (e) {
    $('[data-testid="storage-server-cookies"]').textContent = 'error: ' + e.message;
  }
  renderSession();
}

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget;
  const errBox = $('#login-error');
  errBox.hidden = true;
  log('click', 'Iniciar sesión');
  const res = await timedFetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: form.user.value.trim(), password: form.password.value }),
  });
  const data = await res.json();
  if (!res.ok) {
    errBox.textContent = data.error?.message ?? 'Error al iniciar sesión';
    errBox.hidden = false;
    return;
  }
  localStorage.setItem(LS_USER, data.user);
  localStorage.setItem(LS_LOGIN_AT, new Date().toISOString());
  sessionStorage.setItem(SS_TOKEN, data.clientToken);
  await idbPut('lastLogin', { user: data.user, at: Date.now() }).catch((e) => console.warn('IndexedDB no disponible', e));
  form.reset();
  currentUser = data.user;
  renderSession();
  await refreshStorage();
});

$('#logout-btn').addEventListener('click', async () => {
  log('click', 'Cerrar sesión');
  await timedFetch('/api/logout', { method: 'POST' });
  localStorage.removeItem(LS_USER);
  localStorage.removeItem(LS_LOGIN_AT);
  sessionStorage.removeItem(SS_TOKEN);
  await idbDelete();
  currentUser = null;
  renderSession();
  await refreshStorage();
});

$('#storage-refresh').addEventListener('click', () => {
  log('click', 'Actualizar estado');
  refreshStorage();
});

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
let products = [];

async function loadProducts() {
  const list = $('#product-list');
  const res = await timedFetch('/api/products');
  const data = await res.json();
  products = data.items;
  list.replaceChildren(...products.map((p) => {
    const li = document.createElement('li');
    li.dataset.testid = 'product-' + p.id;
    li.setAttribute('aria-label', p.name);
    li.innerHTML = `<span class="name"></span><span class="price"></span><span></span>`;
    li.children[0].textContent = p.name;
    li.children[1].textContent = eur.format(p.price);
    li.children[2].className = p.stock > 0 ? 'stock' : 'stock-out';
    li.children[2].textContent = p.stock > 0 ? `${p.stock} en stock` : 'Agotado';
    return li;
  }));
  list.setAttribute('aria-busy', 'false');
  $('#products-meta').textContent = `${data.total} productos`;
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

function bearer() {
  // Fake client token — sent so Astral can prove it redacts Authorization.
  let t = sessionStorage.getItem(SS_TOKEN);
  if (!t) t = 'fake-token-anon-' + Math.random().toString(16).slice(2, 10);
  return 'Bearer ' + t;
}

function renderReceipt(data) {
  // BUG (intentional): the 500 body has no `receipt`, so this throws
  // "TypeError: Cannot read properties of undefined (reading 'total')".
  showResult('Pago completado: ' + data.receipt.total.toFixed(2) + ' €');
}

const scenarios = {
  async 'save-order'() {
    const items = [{ productId: 'p-1', qty: 1 }, { productId: 'p-4', qty: 2 }];
    const res = await timedFetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer() },
      body: JSON.stringify({ items, note: 'Pedido de prueba DevLab' }),
    });
    const data = await res.json();
    showResult(res.ok ? `Pedido #${data.id} guardado — total ${eur.format(data.total)}` : `Error: ${data.error?.message}`);
  },

  async 'slow-search'() {
    const q = $('#search-q').value;
    showResult('Buscando… (tarda ~2,5 s)');
    const res = await timedFetch('/api/search?q=' + encodeURIComponent(q));
    const data = await res.json();
    showResult(`Búsqueda "${data.q}": ${data.total} resultado(s) — ${data.items.map((i) => i.name).join(', ') || 'ninguno'}`);
  },

  async checkout() {
    const res = await timedFetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 109.88, currency: 'EUR', method: 'card' }),
    });
    const data = await res.json();
    // Defer rendering to a separate task so the TypeError surfaces as an
    // *uncaught exception* (window "error" event), not as a promise rejection.
    setTimeout(() => renderReceipt(data), 0);
  },

  async profile() {
    const res = await timedFetch('/api/profile');
    const data = await res.json();
    showResult(res.ok ? `Perfil: ${data.name} <${data.email}> — pedidos: ${data.orders}` : `${res.status}: ${data.error.message}`);
  },

  async report() {
    showResult('Descargando reporte (~1,5 MB, en streaming)…');
    const started = performance.now();
    const res = await timedFetch('/api/report');
    const text = await res.text();
    const data = JSON.parse(text);
    showResult(`Reporte: ${data.totalRows} filas, ${(text.length / 1024 / 1024).toFixed(2)} MB, cuerpo completo en ${Math.round(performance.now() - started)} ms`);
  },

  async flaky() {
    const res = await timedFetch('/api/flaky');
    const data = await res.json();
    showResult(res.ok ? `Llamada inestable: OK (intento ${data.attempt})` : `Llamada inestable: ${res.status} — reintentar en ${res.headers.get('retry-after')} s`);
  },

  xhr() {
    return new Promise((resolve) => {
      const started = performance.now();
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/products?source=xhr');
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.responseType = 'json';
      xhr.onload = () => {
        const ms = Math.round(performance.now() - started);
        log(xhr.status < 400 ? 'ok' : 'err', 'XHR GET /api/products?source=xhr', `${xhr.status} en ${ms} ms`);
        showResult(`XHR: ${xhr.response?.total} productos (source=${xhr.response?.source})`);
        resolve();
      };
      xhr.onerror = () => {
        log('err', 'XHR GET /api/products?source=xhr', 'fallo de red');
        resolve();
      };
      xhr.send();
    });
  },

  async config() {
    const res = await timedFetch('/api/config');
    const data = await res.json();
    showResult(`Config (ETag ${res.headers.get('etag')}): servedAt=${data.servedAt}`);
  },

  'console-error'() {
    const err = new Error('Fallo simulado al sincronizar el carrito');
    err.code = 'CART_SYNC_FAILED';
    console.error('[devlab] Error al sincronizar el carrito:', err);
    console.warn('[devlab] Aviso: el inventario podría estar desactualizado', { productId: 'p-5', stock: 0 });
    log('warn', 'console.error + console.warn emitidos');
    showResult('Se emitieron console.error y console.warn.');
  },

  reject() {
    // Intentionally unhandled.
    Promise.reject(new Error('Promesa rechazada sin manejar: cupón inválido'));
    showResult('Se creó una promesa rechazada sin manejador.');
  },

  modal() {
    const dlg = $('#order-dialog');
    dlg.showModal();
    $('#dialog-name').focus();
  },

  navigate() {
    location.assign('/orders/42');
  },

  'spa-settings'() {
    navigateSpa('/settings');
  },
};

const LABELS = Object.fromEntries(
  [...document.querySelectorAll('[data-action]')].map((b) => [b.dataset.action, b.textContent.trim()]),
);

document.querySelector('.actions').addEventListener('click', (ev) => {
  const button = ev.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  log('click', LABELS[action] ?? action);
  // NB: errors from scenarios are not swallowed here on purpose (except
  // network failures already logged by timedFetch).
  withBusy(button, () => scenarios[action]());
});

$('#order-dialog').addEventListener('close', (ev) => {
  const dlg = ev.currentTarget;
  if (dlg.returnValue === 'confirm') {
    log('info', 'Modal confirmado', `cliente: ${$('#dialog-name').value || '(vacío)'}`);
    showResult('Datos de envío guardados.');
  } else {
    log('info', 'Modal cancelado');
  }
  $('#dialog-form').reset();
});

// ---------------------------------------------------------------------------
// Global error capture (mirrors to the activity log; does NOT suppress console)
// ---------------------------------------------------------------------------

window.addEventListener('error', (ev) => {
  log('err', 'Excepción no capturada', ev.message);
});
window.addEventListener('unhandledrejection', (ev) => {
  log('err', 'Promesa rechazada sin manejar', ev.reason?.message ?? String(ev.reason));
});

// ---------------------------------------------------------------------------
// SPA routing (/ and /settings live in this document)
// ---------------------------------------------------------------------------

function renderRoute() {
  const path = location.pathname === '/settings' ? '/settings' : '/';
  for (const view of document.querySelectorAll('[data-view]')) view.hidden = view.dataset.view !== path;
  for (const a of document.querySelectorAll('.topnav a[data-route]')) {
    if (a.dataset.route === path) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = path === '/settings' ? 'DevLab — Ajustes' : 'DevLab — Tienda de pruebas';
}

function navigateSpa(path) {
  if (location.pathname !== path) {
    history.pushState({ path }, '', path);
    log('info', 'pushState', path);
  }
  renderRoute();
  $('#main').focus();
}

document.querySelectorAll('.topnav a[data-route]').forEach((a) =>
  a.addEventListener('click', (ev) => {
    ev.preventDefault();
    navigateSpa(a.dataset.route);
  }),
);
$('#settings-back').addEventListener('click', () => navigateSpa('/'));
window.addEventListener('popstate', () => {
  log('info', 'popstate', location.pathname);
  renderRoute();
});

// ---------------------------------------------------------------------------
// Theme + misc
// ---------------------------------------------------------------------------

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('#theme-toggle').setAttribute('aria-pressed', String(theme === 'light'));
  $('#theme-toggle').textContent = theme === 'light' ? 'Tema oscuro' : 'Tema claro';
}
$('#theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem(LS_THEME, next);
  applyTheme(next);
  refreshStorage();
});
$('#log-clear').addEventListener('click', () => $('#activity-log').replaceChildren());

// Boot
applyTheme(document.documentElement.dataset.theme);
renderRoute();
localStorage.setItem(LS_VISITS, String(Number(localStorage.getItem(LS_VISITS) ?? 0) + 1));
if (!sessionStorage.getItem(SS_TAB)) sessionStorage.setItem(SS_TAB, new Date().toISOString());
const asset = window.DEVLAB_ASSET;
$('#asset-version').textContent = asset ? `asset: ${asset.version} · ${asset.servedAt.slice(11, 19)}` : 'asset: (no cargado)';
log('info', 'Página cargada', asset ? `asset ${asset.version} servido ${asset.servedAt}` : 'sin asset');
loadProducts().catch((e) => console.error('[devlab] no se pudieron cargar los productos', e));
refreshStorage();
