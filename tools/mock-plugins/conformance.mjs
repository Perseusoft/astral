#!/usr/bin/env node
// Astral plugin conformance suite — checks a running plugin against the
// contract in docs/Astral_Plugins_SDK.md (protocol `astral-plugin/1`).
// Zero dependencies: only Node >= 20 built-ins.
//
//   node tools/mock-plugins/conformance.mjs <base_url> [--code 123456 | --pair-code 123456]
//        [--token <token>] [--no-optional] [--skip-keepalive] [--quiet]
//
//   --code / --pair-code  The fixed pairing code your debug build accepts. Enables the
//                         pairing, scope and revocation checks (they need fresh tokens).
//   --token               An already-paired token with every scope the plugin offers.
//                         Without --code, pairing/scope/revocation checks are skipped.
//   --no-optional         Assert the manifest declares only the required actions of its
//                         type (the plugin was started in "required only" mode).
//   --skip-keepalive      Do not wait (up to 20 s) for the SSE keepalive comment.
//
// WARNING: it drives the player (pause, next, seek, volume, queue). Run it
// against a debug instance, not while you listen to music.
//
// Exit code: 0 = conforms (warnings and skips allowed), 1 = at least one failure,
// 2 = usage error or the plugin is unreachable.

import http from 'node:http';

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { base: null, code: null, token: null, noOptional: false, skipKeepalive: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let v;
    if (a.startsWith('--') && a.includes('=')) [a, v] = [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)];
    const val = () => v ?? argv[++i];
    switch (a) {
      case '--code': case '--pair-code': o.code = val(); break;
      case '--token': o.token = val(); break;
      case '--no-optional': o.noOptional = true; break;
      case '--skip-keepalive': o.skipKeepalive = true; break;
      case '--quiet': o.quiet = true; break;
      case '--help': case '-h': usage(); break;
      default:
        if (a.startsWith('--') || o.base) usage(`unexpected argument: ${a}`);
        o.base = a;
    }
  }
  if (!o.base) usage('missing <base_url>');
  let u;
  try { u = new URL(o.base); } catch { usage(`invalid base_url: ${o.base}`); }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) usage('base_url must be http://127.0.0.1:<port> (plugins are loopback only)');
  if (o.code !== null && !/^\d{6}$/.test(o.code)) usage('--code must be 6 digits');
  o.url = u;
  return o;
}
function usage(err) {
  if (err) console.error(`conformance: ${err}`);
  console.error('usage: node tools/mock-plugins/conformance.mjs <base_url> [--code 123456] [--token TOKEN] [--no-optional] [--skip-keepalive]');
  process.exit(2);
}

const OPTS = parseArgs(process.argv.slice(2));
const HOSTNAME = OPTS.url.hostname.replace(/^\[|\]$/g, '');
const PORT = Number(OPTS.url.port || 80);
const HOST_HEADER = `${OPTS.url.hostname}:${PORT}`;
const BASE = `http://${HOST_HEADER}`;
const PROTOCOL = 'astral-plugin/1';
const KNOWN_TYPES = ['music', 'video', 'tasks', 'notes', 'messaging', 'generic'];

// ---------------------------------------------------------------------------
// Type profiles (Astral_Plugins.md §6, SDK §1)
// ---------------------------------------------------------------------------

const PROFILES = {
  music: {
    category: 'uadp:streaming', stateEvent: 'playback_state', stateType: 'uadp:playback_state', readScope: 'player:read',
    required: {
      'playback.state': [['GET', '/uadp/v1/playback'], ['GET', '/uadp/v1/state']],
      'playback.control': [['POST', '/uadp/v1/playback/control']],
    },
    optional: {
      'queue.list': [['GET', '/uadp/v1/queue']],
      'queue.add': [['POST', '/uadp/v1/queue']],
      'queue.play': [['POST', '/uadp/v1/queue/play']],
      'library.list': [['GET', '/uadp/v1/library/tracks']],
      'playlist.list': [['GET', '/uadp/v1/playlists']],
      'playlist.get': [['GET', '/uadp/v1/playlists/:id']],
      'search.catalog': [['GET', '/uadp/v1/search']],
      'playlist.create': [['POST', '/uadp/v1/playlists']],
      'playlist.add': [['POST', '/uadp/v1/playlists/:id/items']],
      'open': [['GET', '/uadp/v1/open']],
    },
  },
  video: { category: 'uadp:streaming', stateEvent: 'playback_state', stateType: 'uadp:playback_state', readScope: 'player:read',
    required: { 'playback.state': null, 'playback.control': null }, optional: {} },
  tasks: { category: 'uadp:productivity', stateEvent: 'tasks_changed', stateType: 'uadp:task_summary', readScope: 'tasks:read',
    required: { 'tasks.list': null }, optional: {} },
  notes: { category: 'uadp:productivity', stateEvent: 'notes_changed', stateType: 'uadp:note_summary', readScope: 'notes:read',
    required: { 'notes.list': null, 'notes.get': null }, optional: {} },
  messaging: { category: 'uadp:messaging', stateEvent: 'inbox_changed', stateType: 'uadp:inbox_summary', readScope: 'inbox:read',
    required: { 'inbox.list': null, 'conversation.get': null }, optional: {} },
  generic: { category: null, stateEvent: null, stateType: null, readScope: null, required: {}, optional: {} },
};

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const results = [];
const color = process.stdout.isTTY ? (c, s) => `\x1b[${c}m${s}\x1b[0m` : (_c, s) => s;
const TAG = { PASS: color(32, 'PASS'), FAIL: color(31, 'FAIL'), SKIP: color(33, 'SKIP'), WARN: color(35, 'WARN') };
function record(status, name, detail) {
  results.push({ status, name, detail });
  if (OPTS.quiet && status === 'PASS') return;
  console.log(`  ${TAG[status]}  ${name}${detail && status !== 'FAIL' ? color(2, `  (${detail})`) : ''}`);
  if (status === 'FAIL' && detail) console.log(detail.split('\n').map((l) => `        ${l}`).join('\n'));
}
class Skip extends Error {}
class CheckFailure extends Error {}
const skip = (reason) => { throw new Skip(reason); };
const warn = (name, detail) => record('WARN', name, detail);
async function check(name, fn) {
  try {
    const note = await fn();
    record('PASS', name, typeof note === 'string' ? note : undefined);
    return true;
  } catch (e) {
    if (e instanceof Skip) record('SKIP', name, e.message);
    else if (e instanceof CheckFailure) record('FAIL', name, e.message);
    else record('FAIL', name, `unexpected error: ${e?.stack ?? e}`);
    return false;
  }
}
function section(title) { if (!OPTS.quiet) console.log(`\n${color(1, title)}`); }

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const errorResponses = [];      // every 4xx/5xx seen, validated at the end
let lastSlot = 0;
const MIN_GAP_MS = 70;          // ≤ ~14 req/s: stay under the 20 req/s limit unless testing it
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const redact = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) =>
  [k, k.toLowerCase() === 'authorization' ? String(v).replace(/(Bearer\s+)(\S{0,6})\S*/, '$1$2…') : v]));

/**
 * @param {string} method
 * @param {string} path
 * @param {{token?: string|null, headers?: Record<string,string>, body?: unknown, rawBody?: string|Buffer, throttle?: boolean, timeoutMs?: number}} [o]
 */
async function request(method, path, o = {}) {
  if (o.throttle !== false) {
    const wait = lastSlot + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastSlot = Date.now();
  }
  const headers = { host: HOST_HEADER, accept: 'application/json', ...(o.headers ?? {}) };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  let payload;
  if (o.rawBody !== undefined) payload = o.rawBody;
  else if (o.body !== undefined) payload = JSON.stringify(o.body);
  if (payload !== undefined) {
    headers['content-type'] = headers['content-type'] ?? 'application/json';
    headers['content-length'] = String(Buffer.byteLength(payload));
  }
  const desc = `${method} ${BASE}${path}  headers=${JSON.stringify(redact(headers))}` +
    (payload !== undefined ? `  body=${payload.length > 200 ? `<${payload.length} bytes>` : payload}` : '');
  const sentAt = Date.now();
  const res = await new Promise((resolve, reject) => {
    const limit = o.timeoutMs ?? 5000;
    let got = null;
    // Absolute deadline (an open SSE stream never goes idle, so a socket idle timeout is not enough).
    const deadline = setTimeout(() => req.destroy(new Error(`no complete response within ${limit} ms`)), limit);
    const req = http.request({ host: HOSTNAME, port: PORT, method, path, headers, setHost: false, agent: false }, (r) => {
      if (String(r.headers['content-type'] ?? '').startsWith('text/event-stream')) {
        // A stream was opened where an error was expected: report what we got and hang up.
        clearTimeout(deadline);
        resolve({ status: r.statusCode, headers: r.headers, buf: Buffer.from('<event stream opened>') });
        req.destroy();
        return;
      }
      got = { status: r.statusCode, headers: r.headers, chunks: [] };
      r.on('data', (c) => got.chunks.push(c));
      r.on('end', () => { clearTimeout(deadline); resolve({ status: r.statusCode, headers: r.headers, buf: Buffer.concat(got.chunks) }); });
      r.on('error', (e) => { clearTimeout(deadline); reject(e); });
    });
    // A server may answer early (413) and close while we are still writing the body:
    // the response we already have is the answer, the EPIPE/ECONNRESET is not.
    req.on('error', (e) => {
      clearTimeout(deadline);
      if (got) setTimeout(() => resolve({ status: got.status, headers: got.headers, buf: Buffer.concat(got.chunks) }), 20);
      else reject(e);
    });
    if (payload !== undefined) req.write(payload);
    req.end();
  }).catch((e) => ({ status: 0, headers: {}, buf: Buffer.from(String(e.message ?? e)), netError: e }));
  const text = res.buf.toString('utf8');
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  const out = { ...res, text, json, desc, sentAt, ms: Date.now() - sentAt };
  if (res.status >= 400) errorResponses.push(out);
  return out;
}

const short = (r) => r.status === 0 ? `network error: ${r.text}` : `${r.status} ${r.text.length > 300 ? r.text.slice(0, 300) + '…' : r.text}`;
function assert(cond, msg, r) {
  if (!cond) throw new CheckFailure(r ? `${msg}\nrequest:  ${r.desc}\nresponse: ${short(r)}` : msg);
}
function expectStatus(r, status, what = '') {
  assert(r.status === status, `expected ${status}${what ? ` ${what}` : ''}, got ${r.status || 'no response'}`, r);
}
function expectError(r, status, codes) {
  const list = Array.isArray(codes) ? codes : [codes];
  assert(r.status === status && r.json && list.includes(r.json.error),
    `expected ${status} { "error": ${list.map((c) => `"${c}"`).join(' | ')} }, got ${r.status || 'no response'}`, r);
}

// ---------------------------------------------------------------------------
// SSE client
// ---------------------------------------------------------------------------

function openSse(path, token, extraHeaders = {}) {
  const headers = { host: HOST_HEADER, accept: 'text/event-stream', ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  const s = { status: null, headers: null, events: [], comments: [], errors: [], openedAt: Date.now(), closed: false, req: null,
    desc: `GET ${BASE}${path}  headers=${JSON.stringify(redact(headers))}`, waiters: new Set(), body: '' };
  const notify = () => { for (const w of [...s.waiters]) w(); };
  s.ready = new Promise((resolve) => {
    s.req = http.request({ host: HOSTNAME, port: PORT, method: 'GET', path, headers, setHost: false, agent: false }, (res) => {
      s.status = res.statusCode;
      s.headers = res.headers;
      resolve(s);
      let buf = '';
      let ev = { event: 'message', data: [] };
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (s.status !== 200) { s.body += chunk; return; }
        buf += chunk;
        let nl;
        while ((nl = buf.search(/\r\n|\n|\r/)) !== -1) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + (buf[nl] === '\r' && buf[nl + 1] === '\n' ? 2 : 1));
          if (line === '') {
            if (ev.data.length) {
              const raw = ev.data.join('\n');
              let data;
              try { data = JSON.parse(raw); } catch { s.errors.push(`event "${ev.event}" data is not JSON: ${raw.slice(0, 120)}`); }
              s.events.push({ event: ev.event, data, raw, at: Date.now() });
              notify();
            }
            ev = { event: 'message', data: [] };
          } else if (line.startsWith(':')) {
            s.comments.push({ text: line.slice(1).trim(), at: Date.now() });
            notify();
          } else {
            const i = line.indexOf(':');
            const field = i === -1 ? line : line.slice(0, i);
            const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
            if (field === 'event') ev.event = value;
            else if (field === 'data') ev.data.push(value);
          }
        }
      });
      res.on('end', () => { s.closed = true; notify(); });
      res.on('error', () => { s.closed = true; notify(); });
    });
    s.req.on('error', (e) => { s.status = 0; s.body = String(e.message); s.closed = true; resolve(s); notify(); });
    s.req.setTimeout(0);
    s.req.end();
  });
  s.close = () => { s.closed = true; s.req.destroy(); };
  // Wait until pred(s) is truthy; returns its value, or undefined on timeout/close.
  s.waitFor = (pred, timeoutMs) => new Promise((resolve) => {
    const v0 = pred(s);
    if (v0) return resolve(v0);
    const t = setTimeout(() => { s.waiters.delete(w); resolve(undefined); }, timeoutMs);
    const w = () => {
      const v = pred(s);
      if (v || s.closed) { clearTimeout(t); s.waiters.delete(w); resolve(v); }
    };
    s.waiters.add(w);
  });
  return s;
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const ID_RE = /^[A-Za-z0-9._:~-]+$/;

function baseFieldProblems(o, where) {
  const p = [];
  if (!isObj(o)) return [`${where} is not an object`];
  if (!isStr(o.uadp_type) || !o.uadp_type.startsWith('uadp:')) p.push(`${where}.uadp_type missing or not "uadp:*"`);
  if (!isStr(o.id)) p.push(`${where}.id missing`);
  else if (!ID_RE.test(o.id)) p.push(`${where}.id "${o.id}" is not URL-safe ([A-Za-z0-9._:~-])`);
  return p;
}

function fullBaseProblems(o, where) {
  const p = baseFieldProblems(o, where);
  if (!isObj(o)) return p;
  if (!isStr(o.uadp_version)) p.push(`${where}.uadp_version missing`);
  if (typeof o.ts !== 'number') p.push(`${where}.ts missing or not a number`);
  if (typeof o.label !== 'string') p.push(`${where}.label missing`);
  return p;
}

function playbackStateProblems(st, where = 'state') {
  const p = fullBaseProblems(st, where);
  if (!isObj(st)) return p;
  if (st.uadp_type !== 'uadp:playback_state') p.push(`${where}.uadp_type is "${st.uadp_type}", expected "uadp:playback_state"`);
  if (typeof st.playing !== 'boolean') p.push(`${where}.playing missing or not boolean`);
  if (!('item' in st)) p.push(`${where}.item missing (use null when nothing is loaded)`);
  else if (st.item !== null) {
    const it = st.item;
    if (!isObj(it)) p.push(`${where}.item is not an object or null`);
    else {
      if (!isStr(it.id)) p.push(`${where}.item.id missing`);
      if (!isStr(it.type)) p.push(`${where}.item.type missing`);
      if (!isStr(it.title)) p.push(`${where}.item.title missing`);
      if (it.thumbnail_url !== undefined && it.thumbnail_url !== null) {
        const ok = typeof it.thumbnail_url === 'string' && (it.thumbnail_url.startsWith('data:') || isLoopbackUrl(it.thumbnail_url));
        if (!ok) p.push(`${where}.item.thumbnail_url must point to the plugin itself or be a data: URL (got ${String(it.thumbnail_url).slice(0, 80)})`);
      }
    }
    if (st.position_s !== undefined && typeof st.position_s !== 'number') p.push(`${where}.position_s is not a number`);
  }
  if (!isObj(st.capabilities)) p.push(`${where}.capabilities missing`);
  else for (const [k, v] of Object.entries(st.capabilities)) if (typeof v !== 'boolean') p.push(`${where}.capabilities.${k} is not boolean`);
  return p;
}

function isLoopbackUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && Number(u.port) === PORT;
  } catch { return false; }
}

function errorFormatProblem(r) {
  const j = r.json;
  if (!isObj(j)) return 'body is not a JSON object';
  if (!isStr(j.error) || !/^[a-z][a-z0-9_]*$/.test(j.error)) return '"error" missing or not a snake_case code';
  if (!isStr(j.message)) return '"message" missing or empty (it is shown to the user)';
  if (j.error === 'scope_missing' && !isStr(j.needed)) return 'scope_missing without "needed"';
  if (j.error === 'rate_limited' && typeof j.retry_after_ms !== 'number') return 'rate_limited without numeric "retry_after_ms"';
  if (!String(r.headers['content-type'] ?? '').startsWith('application/json')) return `content-type is "${r.headers['content-type']}", expected application/json`;
  return null;
}

function listProblems(body, where) {
  const p = [];
  if (!isObj(body)) return [`${where}: body is not an object`];
  if (!Array.isArray(body.items)) p.push(`${where}: "items" is not an array`);
  if (!('cursor' in body)) p.push(`${where}: "cursor" missing (null on the last page)`);
  else if (body.cursor !== null && !isStr(body.cursor)) p.push(`${where}: "cursor" must be a string or null`);
  if (body.total !== undefined && typeof body.total !== 'number') p.push(`${where}: "total" is not a number`);
  for (const [i, it] of (body.items ?? []).entries()) p.push(...baseFieldProblems(it, `${where}.items[${i}]`));
  return p;
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

const ctx = { manifest: null, type: null, profile: null, offered: [], mainToken: null, limitedToken: null, pairedMain: false,
  sse: null, state: null, declared: new Set(), endpointsByKey: new Map(), maxPage: 200 };
const declared = (action) => ctx.declared.has(action);

async function suiteManifest() {
  section('Manifest');
  const r = await request('GET', '/.well-known/uadp.json');
  if (r.status === 0) {
    console.error(`\ncannot reach ${BASE}: ${r.text}`);
    process.exit(2);
  }
  const fetched = await check('GET /.well-known/uadp.json → 200 JSON without a token', () => {
    expectStatus(r, 200);
    assert(isObj(r.json), 'body is not a JSON object', r);
  });
  if (!fetched) return false;
  const m = ctx.manifest = r.json;

  await check('required fields present', () => {
    const missing = ['service_id', 'service_name', 'uadp_version', 'category', 'base_url', 'actions', 'endpoints', 'auth', 'plugin']
      .filter((k) => m[k] === undefined || m[k] === null || m[k] === '');
    assert(missing.length === 0, `missing: ${missing.join(', ')}`);
    assert(/^[a-z0-9][a-z0-9_-]*$/.test(m.service_id), `service_id "${m.service_id}" must match [a-z0-9][a-z0-9_-]*`);
    assert(Array.isArray(m.actions) && m.actions.every(isStr), '"actions" must be an array of strings');
    assert(Array.isArray(m.endpoints) && m.endpoints.every(isObj), '"endpoints" must be an array of objects');
    assert(m.base_url === '/uadp/v1', `base_url is "${m.base_url}", expected "/uadp/v1"`);
  });
  const recommended = ['schema_types', 'realtime', 'ai_hints', 'versioning'].filter((k) => m[k] === undefined);
  if (recommended.length) warn('recommended fields', `missing: ${recommended.join(', ')}`);

  const pluginOk = await check(`plugin.protocol is "${PROTOCOL}" and plugin.type is known`, () => {
    assert(isObj(m.plugin), '"plugin" block missing');
    assert(m.plugin.protocol === PROTOCOL, `plugin.protocol is "${m.plugin.protocol}"`);
    assert(KNOWN_TYPES.includes(m.plugin.type), `plugin.type "${m.plugin.type}" is not one of ${KNOWN_TYPES.join(', ')}`);
  });
  if (!pluginOk) return false;
  ctx.type = m.plugin.type;
  ctx.profile = PROFILES[ctx.type];
  for (const a of m.actions ?? []) ctx.declared.add(a);
  for (const e of m.endpoints ?? []) ctx.endpointsByKey.set(`${e.method} ${e.path}`, e);
  if (!isStr(m.plugin.instance_id)) warn('plugin.instance_id', 'recommended (a UUID per installation)');

  await check('auth block', () => {
    assert(isObj(m.auth), '"auth" missing');
    assert(m.auth.type === 'astral_plugin_token', `auth.type is "${m.auth.type}", expected "astral_plugin_token"`);
    assert(m.auth.pair_endpoint === '/uadp/v1/pair', `auth.pair_endpoint is "${m.auth.pair_endpoint}", expected "/uadp/v1/pair"`);
    assert(Array.isArray(m.auth.scopes) && m.auth.scopes.length > 0 && m.auth.scopes.every(isStr), 'auth.scopes must be a non-empty array of strings');
    ctx.offered = m.auth.scopes;
  });

  await check('every endpoint is well-formed and its scope is offered', () => {
    const problems = [];
    for (const [i, e] of (m.endpoints ?? []).entries()) {
      if (!isStr(e.path) || !e.path.startsWith('/uadp/v1/')) problems.push(`endpoints[${i}].path "${e.path}" must start with /uadp/v1/`);
      if (!['GET', 'POST', 'DELETE'].includes(e.method)) problems.push(`endpoints[${i}].method "${e.method}" must be GET, POST or DELETE`);
      if (!isStr(e.scope)) problems.push(`endpoints[${i}] (${e.path}) has no scope`);
      else if (!ctx.offered.includes(e.scope)) problems.push(`endpoints[${i}] (${e.path}) scope "${e.scope}" is not in auth.scopes`);
    }
    assert(problems.length === 0, problems.join('\n'));
  });

  if (ctx.type !== 'generic') {
    await check(`category matches type "${ctx.type}"`, () => {
      assert(m.category === ctx.profile.category, `category is "${m.category}", expected "${ctx.profile.category}"`);
    });
    await check(`required actions of "${ctx.type}" are declared`, () => {
      const missing = Object.keys(ctx.profile.required).filter((a) => !declared(a));
      assert(missing.length === 0, `missing: ${missing.join(', ')} — Astral would downgrade this plugin to "generic"`);
    });
    await check('each declared action of the profile has its endpoint', () => {
      const all = { ...ctx.profile.required, ...ctx.profile.optional };
      const problems = [];
      for (const a of m.actions) {
        if (!(a in all)) continue;
        const routes = all[a];
        if (!routes) continue; // profile without frozen routes yet (sketch types)
        if (!routes.some(([meth, path]) => ctx.endpointsByKey.has(`${meth} ${path}`))) {
          problems.push(`action "${a}" has no endpoint ${routes.map(([meth, path]) => `${meth} ${path}`).join(' or ')}`);
        }
      }
      assert(problems.length === 0, problems.join('\n'));
    });
    const unknown = m.actions.filter((a) => !(a in ctx.profile.required) && !(a in ctx.profile.optional));
    if (unknown.length) warn('actions outside the profile', `${unknown.join(', ')} — offered only as generic tools`);
  }

  await check('realtime: SSE at /uadp/v1/events with the state event', () => {
    if (ctx.type === 'generic' && m.realtime === undefined) skip('generic plugin without realtime');
    assert(Array.isArray(m.realtime), '"realtime" must be an array');
    const sse = m.realtime.find((x) => x?.transport === 'sse');
    assert(sse, 'no realtime entry with transport "sse"');
    assert(sse.endpoint === '/uadp/v1/events', `sse endpoint is "${sse.endpoint}", expected "/uadp/v1/events"`);
    assert(Array.isArray(sse.event_types), 'event_types must be an array');
    if (ctx.profile.stateEvent) assert(sse.event_types.includes(ctx.profile.stateEvent), `event_types lacks "${ctx.profile.stateEvent}"`);
    if (ctx.type === 'music' && declared('queue.list') && !sse.event_types.includes('queue')) {
      warn('realtime "queue" event', 'queue.list is declared but event_types lacks "queue"; Astral will poll the queue');
    }
  });

  const listActions = ['queue.list', 'library.list', 'playlist.list', 'search.catalog'].filter(declared);
  if (listActions.length) {
    await check('pagination: cursor strategy with max_page_size', () => {
      assert(isObj(m.pagination), `"pagination" missing although lists are declared (${listActions.join(', ')})`);
      assert(m.pagination.strategy === 'cursor', `pagination.strategy is "${m.pagination.strategy}", expected "cursor"`);
      assert(Number.isInteger(m.pagination.max_page_size) && m.pagination.max_page_size > 0 && m.pagination.max_page_size <= 200,
        'pagination.max_page_size must be an integer in 1..200');
      ctx.maxPage = m.pagination.max_page_size;
    });
  }

  if (OPTS.noOptional) {
    await check('--no-optional: only the required actions are declared', () => {
      const extra = m.actions.filter((a) => !(a in ctx.profile.required));
      assert(extra.length === 0, `declares optional actions: ${extra.join(', ')}`);
    });
  }
  return true;
}

async function suiteHostOrigin() {
  section('Host and Origin (before routing)');
  await check('bad Host → 403 forbidden_host', async () => {
    expectError(await request('GET', '/.well-known/uadp.json', { headers: { host: `evil.example:${PORT}` } }), 403, 'forbidden_host');
  });
  await check('Host without the port → 403 forbidden_host', async () => {
    expectError(await request('GET', '/.well-known/uadp.json', { headers: { host: '127.0.0.1' } }), 403, 'forbidden_host');
  });
  await check('Host localhost:<port> is accepted', async () => {
    expectStatus(await request('GET', '/.well-known/uadp.json', { headers: { host: `localhost:${PORT}` } }), 200);
  });
  await check('Origin present → 403 forbidden_origin', async () => {
    expectError(await request('GET', '/.well-known/uadp.json', { headers: { origin: 'https://evil.example' } }), 403, 'forbidden_origin');
  });
  await check('Origin: null → 403 forbidden_origin', async () => {
    expectError(await request('GET', '/.well-known/uadp.json', { headers: { origin: 'null' } }), 403, 'forbidden_origin');
  });
  await check('Origin on the pairing endpoint → 403 forbidden_origin', async () => {
    expectError(await request('POST', '/uadp/v1/pair', { headers: { origin: 'https://evil.example' }, body: { client: 'astral', scopes: [] } }), 403, 'forbidden_origin');
  });
  await check('bad Host is rejected before auth (403, not 401)', async () => {
    expectError(await request('GET', '/uadp/v1/state', { headers: { host: `rebind.example:${PORT}` } }), 403, 'forbidden_host');
  });
}

async function suiteAuth() {
  section('Authentication');
  const stateRoute = ctx.type === 'music' ? '/uadp/v1/playback' : '/uadp/v1/state';
  await check(`no token → 401 token_invalid (GET ${stateRoute})`, async () => {
    expectError(await request('GET', stateRoute), 401, 'token_invalid');
  });
  await check('unknown token → 401 token_invalid', async () => {
    expectError(await request('GET', stateRoute, { token: 'f'.repeat(64) }), 401, 'token_invalid');
  });
  await check('non-Bearer Authorization → 401 token_invalid', async () => {
    expectError(await request('GET', stateRoute, { headers: { authorization: 'Basic YXN0cmFsOmFzdHJhbA==' } }), 401, 'token_invalid');
  });
  await check('no token on the SSE stream → 401 token_invalid', async () => {
    expectError(await request('GET', '/uadp/v1/events', { timeoutMs: 3000 }), 401, 'token_invalid');
  });
}

async function pair(scopes) {
  const begin = await request('POST', '/uadp/v1/pair', { body: { client: 'astral', client_version: 'conformance', scopes } });
  expectStatus(begin, 200, 'from POST /uadp/v1/pair');
  assert(isStr(begin.json?.pairing_id) && ID_RE.test(begin.json.pairing_id), 'pairing_id missing or not URL-safe', begin);
  assert(typeof begin.json?.expires_in === 'number' && begin.json.expires_in > 0, 'expires_in missing', begin);
  const done = await request('POST', `/uadp/v1/pair/${begin.json.pairing_id}`, { body: { code: OPTS.code } });
  expectStatus(done, 200, 'from POST /uadp/v1/pair/{id} with the right code');
  return done;
}

async function suitePairing() {
  section('Pairing');
  if (!OPTS.code) {
    for (const n of ['pairing flow', 'second pairing while one is open → 409', 'wrong code → 401 code_invalid', 'unknown pairing_id → 410']) record('SKIP', n, 'no --code');
    if (!OPTS.token) {
      console.log(color(33, '\n  No --code and no --token: everything that needs a token is skipped.'));
    }
    ctx.mainToken = OPTS.token;
    return;
  }
  await check('pairing: 409 while open, wrong code 401 with attempts_left, right code → token', async () => {
    const scopes = ctx.offered;
    const begin = await request('POST', '/uadp/v1/pair', { body: { client: 'astral', client_version: 'conformance', scopes } });
    expectStatus(begin, 200, 'from POST /uadp/v1/pair');
    const id = begin.json?.pairing_id;
    assert(isStr(id), 'pairing_id missing', begin);
    assert(!JSON.stringify(begin.json).includes(OPTS.code), 'the pairing response contains the code — never return it through the API', begin);
    expectError(await request('POST', '/uadp/v1/pair', { body: { client: 'astral', scopes } }), 409, 'pairing_in_progress');
    const wrong = OPTS.code === '000000' ? '111111' : '000000';
    const bad = await request('POST', `/uadp/v1/pair/${id}`, { body: { code: wrong } });
    expectError(bad, 401, 'code_invalid');
    assert(typeof bad.json.attempts_left === 'number', 'code_invalid without numeric attempts_left', bad);
    const ok = await request('POST', `/uadp/v1/pair/${id}`, { body: { code: OPTS.code } });
    expectStatus(ok, 200, 'with the right code');
    assert(/^[0-9a-f]{64}$/.test(ok.json?.token ?? ''), 'token must be 64 lowercase hex chars (32 random bytes)', ok);
    assert(Array.isArray(ok.json.scopes) && ok.json.scopes.every((s) => scopes.includes(s)), 'granted scopes must be a subset of the requested ones', ok);
    assert(isStr(ok.json.plugin_instance_id), 'plugin_instance_id missing', ok);
    if (OPTS.token) {
      ctx.limitedToken = null; // keep the user-provided main token; this one is revoked below
      const del = await request('DELETE', '/uadp/v1/pair', { token: ok.json.token });
      expectStatus(del, 204, 'from DELETE /uadp/v1/pair');
      ctx.mainToken = OPTS.token;
    } else {
      ctx.mainToken = ok.json.token;
      ctx.pairedMain = true;
    }
    const again = await request('POST', `/uadp/v1/pair/${id}`, { body: { code: OPTS.code } });
    expectError(again, 410, 'pairing_expired');
    return `granted: ${ok.json.scopes.join(', ')}`;
  });
  await check('unknown pairing_id → 410 pairing_expired', async () => {
    expectError(await request('POST', '/uadp/v1/pair/p_does_not_exist', { body: { code: OPTS.code } }), 410, 'pairing_expired');
  });
  await check('pairing with a subset of scopes grants only that subset', async () => {
    const read = ctx.profile.readScope ?? ctx.offered[0];
    assert(ctx.offered.includes(read), `the plugin does not offer its type's read scope "${read}"`);
    const done = await pair([read]);
    assert(JSON.stringify(done.json.scopes) === JSON.stringify([read]), `asked for ["${read}"], granted ${JSON.stringify(done.json.scopes)}`, done);
    ctx.limitedToken = done.json.token;
  });
}

async function suiteState() {
  section('State');
  if (!ctx.mainToken) { record('SKIP', 'state checks', 'no token'); return; }
  await check('valid token but bad Host → 403 forbidden_host', async () => {
    expectError(await request('GET', '/uadp/v1/state', { token: ctx.mainToken, headers: { host: `evil.example:${PORT}` } }), 403, 'forbidden_host');
  });
  await check('valid token but Origin present → 403 forbidden_origin', async () => {
    expectError(await request('GET', '/uadp/v1/state', { token: ctx.mainToken, headers: { origin: `http://127.0.0.1:${PORT}` } }), 403, 'forbidden_origin');
  });
  await check('unknown route with a valid token → 404 not_found', async () => {
    expectError(await request('GET', '/uadp/v1/definitely-not-a-route', { token: ctx.mainToken }), 404, 'not_found');
  });
  if (!ctx.profile.stateType) { record('SKIP', 'canonical state', `type "${ctx.type}" has no canonical state`); return; }
  await check(`GET /uadp/v1/state → ${ctx.profile.stateType}`, async () => {
    const r = await request('GET', '/uadp/v1/state', { token: ctx.mainToken });
    expectStatus(r, 200);
    const problems = ctx.type === 'music' || ctx.type === 'video' ? playbackStateProblems(r.json) : fullBaseProblems(r.json, 'state');
    assert(problems.length === 0, problems.join('\n'), r);
    assert(r.json.uadp_type === ctx.profile.stateType, `uadp_type is "${r.json.uadp_type}"`, r);
    ctx.state = r.json;
  });
  if (ctx.type === 'music') {
    await check('GET /uadp/v1/playback is the same state', async () => {
      const r = await request('GET', '/uadp/v1/playback', { token: ctx.mainToken });
      expectStatus(r, 200);
      const problems = playbackStateProblems(r.json);
      assert(problems.length === 0, problems.join('\n'), r);
      ctx.state = r.json;
    });
  }
}

async function suiteScopes() {
  section('Scopes');
  if (!ctx.limitedToken) { record('SKIP', 'scope_missing checks', OPTS.code ? 'no limited token' : 'needs --code to pair a token with fewer scopes'); return; }
  if (ctx.type !== 'music') { record('SKIP', 'scope_missing checks', `no frozen routes for type "${ctx.type}"`); return; }
  await check('token without player:control → POST /playback/control → 403 scope_missing needed=player:control', async () => {
    const r = await request('POST', '/uadp/v1/playback/control', { token: ctx.limitedToken, body: { action: 'pause' } });
    expectError(r, 403, 'scope_missing');
    assert(r.json.needed === 'player:control', `needed is "${r.json.needed}"`, r);
  });
  if (declared('library.list')) {
    await check('token without library:read → GET /library/tracks → 403 scope_missing needed=library:read', async () => {
      const r = await request('GET', '/uadp/v1/library/tracks', { token: ctx.limitedToken });
      expectError(r, 403, 'scope_missing');
      assert(r.json.needed === 'library:read', `needed is "${r.json.needed}"`, r);
    });
  }
  await check('the limited token can read the state', async () => {
    expectStatus(await request('GET', '/uadp/v1/state', { token: ctx.limitedToken }), 200);
  });
}

async function suiteSse() {
  section('Events (SSE)');
  if (!ctx.mainToken) { record('SKIP', 'SSE checks', 'no token'); return; }
  await check('Origin on the SSE stream → 403 forbidden_origin', async () => {
    expectError(await request('GET', '/uadp/v1/events', { token: ctx.mainToken, headers: { origin: 'https://evil.example' }, timeoutMs: 3000 }), 403, 'forbidden_origin');
  });
  const s = ctx.sse = openSse('/uadp/v1/events', ctx.mainToken);
  await s.ready;
  const opened = await check('GET /uadp/v1/events → 200 text/event-stream', () => {
    assert(s.status === 200, `expected 200, got ${s.status}\nrequest:  ${s.desc}\nresponse: ${s.body.slice(0, 300)}`);
    assert(String(s.headers['content-type'] ?? '').startsWith('text/event-stream'), `content-type is "${s.headers['content-type']}"`);
    const enc = s.headers['content-encoding'];
    assert(!enc || enc === 'identity', `the stream must not be compressed (content-encoding: ${enc})`);
  });
  if (!opened) { s.close(); ctx.sse = null; return; }
  await check('first event is "ready" with protocol and type', async () => {
    const first = await s.waitFor((x) => x.events[0], 3000);
    assert(first, `no event within 3 s\nrequest: ${s.desc}`);
    assert(first.event === 'ready', `first event is "${first.event}", expected "ready"`);
    assert(isObj(first.data) && first.data.protocol === PROTOCOL, `ready.protocol is "${first.data?.protocol}"`);
    assert(first.data.type === ctx.type, `ready.type is "${first.data?.type}", manifest says "${ctx.type}"`);
    if (first.data.scopes !== undefined) assert(Array.isArray(first.data.scopes), 'ready.scopes must be an array');
  });
  if (ctx.profile.stateEvent) {
    await check(`then the full state ("${ctx.profile.stateEvent}")`, async () => {
      const second = await s.waitFor((x) => x.events[1], 3000);
      assert(second, 'no second event within 3 s');
      assert(second.event === ctx.profile.stateEvent, `second event is "${second.event}", expected "${ctx.profile.stateEvent}"`);
      if (ctx.type === 'music' || ctx.type === 'video') {
        const problems = playbackStateProblems(second.data, 'event.data');
        assert(problems.length === 0, problems.join('\n'));
      }
    });
  }
  await check('every event carries one line of JSON data', () => {
    assert(s.errors.length === 0, s.errors.join('\n'));
  });
}

// --- music profile -------------------------------------------------------

const control = (body, token = ctx.mainToken) => request('POST', '/uadp/v1/playback/control', { token, body });
const playbackEvents = (since) => (ctx.sse?.events ?? []).filter((e) => e.event === 'playback_state' && e.at >= since);

async function getAll(path, { limit, max = 100 } = {}) {
  const seen = [];
  let cursor = null;
  const pages = [];
  for (let n = 0; n < max; n++) {
    const q = new URLSearchParams();
    if (limit) q.set('limit', String(limit));
    if (cursor) q.set('cursor', cursor);
    const sep = path.includes('?') ? '&' : '?';
    const r = await request('GET', `${path}${q.size ? sep + q : ''}`, { token: ctx.mainToken });
    pages.push(r);
    expectStatus(r, 200);
    const problems = listProblems(r.json, `page ${n + 1}`);
    assert(problems.length === 0, problems.join('\n'), r);
    if (limit) assert(r.json.items.length <= limit, `page has ${r.json.items.length} items, limit was ${limit}`, r);
    seen.push(...r.json.items);
    cursor = r.json.cursor;
    if (!cursor) return { items: seen, pages };
  }
  throw new CheckFailure(`${path}: cursor chain did not end after ${max} pages`);
}

async function checkList(action, path, { needsItems = false } = {}) {
  if (!declared(action)) { record('SKIP', `${action}: cursors`, 'not declared'); return null; }
  let all = null;
  await check(`${action}: cursors chain without repeating items (limit=7)`, async () => {
    const { items, pages } = await getAll(path, { limit: 7 });
    const ids = items.map((i) => i.id);
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    // Queues may legitimately contain the same track twice; libraries and playlists may not.
    if (action !== 'queue.list') assert(!dup, `item "${dup}" appears twice across pages`);
    const total = pages[0].json.total;
    if (typeof total === 'number') assert(total === items.length, `total says ${total}, pages returned ${items.length}`);
    if (needsItems) assert(items.length > 0, 'the list is empty; the check needs at least one item');
    all = items;
    return `${items.length} items in ${pages.length} pages`;
  });
  return all;
}

async function suiteMusic() {
  section('Profile: music');
  if (!ctx.mainToken) { record('SKIP', 'music profile', 'no token'); return; }
  const sse = ctx.sse;
  let st = (await request('GET', '/uadp/v1/playback', { token: ctx.mainToken })).json;
  const caps = isObj(st?.capabilities) ? st.capabilities : {};

  // Make sure something is loaded and playing.
  if (st?.item === null && declared('queue.add') && declared('library.list')) {
    const lib = await request('GET', '/uadp/v1/library/tracks?limit=1', { token: ctx.mainToken });
    const first = lib.json?.items?.[0];
    if (first) {
      await request('POST', '/uadp/v1/queue', { token: ctx.mainToken, body: { item_id: first.id, next: true } });
      await control({ action: 'next' });
    }
    st = (await request('GET', '/uadp/v1/playback', { token: ctx.mainToken })).json;
  }
  const hasItem = isObj(st?.item);
  const needItem = () => { if (!hasItem) skip('nothing is loaded in the player'); };

  await check('play → 200 with the resulting playback_state', async () => {
    needItem();
    const r = await control({ action: 'play' });
    expectStatus(r, 200);
    const problems = playbackStateProblems(r.json);
    assert(problems.length === 0, problems.join('\n'), r);
    assert(r.json.playing === true, 'playing is not true after play', r);
  });

  await check('toggle flips "playing" and the event arrives in < 500 ms (both directions)', async () => {
    needItem();
    if (!sse) skip('no SSE stream');
    const notes = [];
    for (const expected of [false, true]) {
      const r = await control({ action: 'toggle' });
      expectStatus(r, 200);
      assert(r.json?.playing === expected, `after toggle "playing" is ${r.json?.playing}, expected ${expected}`, r);
      const ev = await sse.waitFor(() => playbackEvents(r.sentAt).find((e) => e.data?.playing === expected), 2000);
      assert(ev, `no playback_state event with playing=${expected} within 2 s of the toggle\nrequest: ${r.desc}`);
      const dt = ev.at - r.sentAt;
      assert(dt < 500, `playback_state with playing=${expected} arrived ${dt} ms after the toggle (limit 500 ms)\nrequest: ${r.desc}`);
      notes.push(`${dt} ms`);
    }
    return notes.join(', ');
  });

  await check('while playing, playback_state at least once per second with advancing position_s', async () => {
    needItem();
    if (!sse) skip('no SSE stream');
    const r = await control({ action: 'play' });
    expectStatus(r, 200);
    const from = Date.now();
    await sleep(2600);
    const evs = playbackEvents(from).filter((e) => e.data?.playing === true);
    assert(evs.length >= 2, `${evs.length} playback_state events in 2.6 s while playing (need ≥ 1/s)`);
    const gaps = evs.slice(1).map((e, i) => e.at - evs[i].at);
    const maxGap = Math.max(evs[0].at - from, ...gaps);
    assert(maxGap <= 1300, `gap of ${maxGap} ms between playback_state events while playing`);
    const p0 = evs[0].data.position_s;
    const p1 = evs.at(-1).data.position_s;
    assert(typeof p0 === 'number' && typeof p1 === 'number' && p1 > p0, `position_s did not advance (${p0} → ${p1})`);
    return `${evs.length} events, max gap ${maxGap} ms`;
  });

  await check('pause is idempotent', async () => {
    needItem();
    for (let i = 0; i < 2; i++) {
      const r = await control({ action: 'pause' });
      expectStatus(r, 200);
      assert(r.json?.playing === false, 'playing is not false after pause', r);
    }
  });

  await check('unknown action → 422 unknown_action', async () => {
    expectError(await control({ action: 'self_destruct' }), 422, 'unknown_action');
  });
  await check('missing action → 422', async () => {
    expectError(await control({}), 422, ['invalid_params', 'unknown_action']);
  });
  await check('invalid JSON body → 422 invalid_params', async () => {
    expectError(await request('POST', '/uadp/v1/playback/control', { token: ctx.mainToken, rawBody: '{"action": ' }), 422, 'invalid_params');
  });
  await check('body > 1 MB → 413 too_large', async () => {
    const big = JSON.stringify({ action: 'pause', pad: 'x'.repeat((1 << 20) + 16) });
    expectError(await request('POST', '/uadp/v1/playback/control', { token: ctx.mainToken, rawBody: big, timeoutMs: 10_000 }), 413, 'too_large');
  });

  // Optional controls: either they work, or capabilities says false and they are 422 unknown_action.
  const duration = st?.item?.duration_s;
  await check(`seek (capabilities.seek=${caps.seek === true})`, async () => {
    needItem();
    if (caps.seek !== true) { expectError(await control({ action: 'seek', position_s: 1 }), 422, 'unknown_action'); return 'not offered → 422 unknown_action'; }
    expectError(await control({ action: 'seek', position_s: -5 }), 422, 'invalid_params');
    if (typeof duration === 'number') expectError(await control({ action: 'seek', position_s: duration + 1000 }), 422, 'invalid_params');
    expectError(await control({ action: 'seek', position_s: 'ten' }), 422, 'invalid_params');
    const r = await control({ action: 'seek', position_s: 10 });
    expectStatus(r, 200);
    assert(typeof r.json.position_s === 'number' && Math.abs(r.json.position_s - 10) < 2, `position_s is ${r.json.position_s} after seek to 10`, r);
  });
  await check(`volume (capabilities.volume=${caps.volume === true})`, async () => {
    if (caps.volume !== true) { expectError(await control({ action: 'volume', value: 0.5 }), 422, 'unknown_action'); return 'not offered → 422 unknown_action'; }
    const before = typeof st.volume === 'number' ? st.volume : 0.8;
    expectError(await control({ action: 'volume', value: 1.5 }), 422, 'invalid_params');
    expectError(await control({ action: 'volume', value: -0.1 }), 422, 'invalid_params');
    const r = await control({ action: 'volume', value: 0.5 });
    expectStatus(r, 200);
    assert(r.json.volume === 0.5, `volume is ${r.json.volume} after setting 0.5`, r);
    await control({ action: 'volume', value: before });
  });
  await check(`shuffle (capabilities.shuffle=${caps.shuffle === true})`, async () => {
    if (caps.shuffle !== true) { expectError(await control({ action: 'shuffle', on: true }), 422, 'unknown_action'); return 'not offered → 422 unknown_action'; }
    expectError(await control({ action: 'shuffle', on: 'yes' }), 422, 'invalid_params');
    const before = st.shuffle === true;
    const r = await control({ action: 'shuffle', on: !before });
    expectStatus(r, 200);
    assert(r.json.shuffle === !before, `shuffle is ${r.json.shuffle} after setting ${!before}`, r);
    expectStatus(await control({ action: 'shuffle', on: before }), 200);
  });
  await check(`repeat (capabilities.repeat=${caps.repeat === true})`, async () => {
    if (caps.repeat !== true) { expectError(await control({ action: 'repeat', mode: 'all' }), 422, 'unknown_action'); return 'not offered → 422 unknown_action'; }
    expectError(await control({ action: 'repeat', mode: 'forever' }), 422, 'invalid_params');
    for (const mode of ['all', 'one', 'off']) {
      const r = await control({ action: 'repeat', mode });
      expectStatus(r, 200);
      assert(r.json.repeat === mode, `repeat is "${r.json.repeat}" after setting "${mode}"`, r);
    }
  });

  // Lists and cursors.
  const library = await checkList('library.list', '/uadp/v1/library/tracks', { needsItems: true });
  await checkList('queue.list', '/uadp/v1/queue');
  const playlists = await checkList('playlist.list', '/uadp/v1/playlists');
  for (const [action, path] of [['library.list', '/uadp/v1/library/tracks'], ['playlist.list', '/uadp/v1/playlists'], ['queue.list', '/uadp/v1/queue']]) {
    if (!declared(action)) continue;
    await check(`${action}: invalid cursor → 422 invalid_params; limit > max_page_size is capped`, async () => {
      expectError(await request('GET', `${path}?cursor=not-a-real-cursor`, { token: ctx.mainToken }), 422, 'invalid_params');
      const r = await request('GET', `${path}?limit=${ctx.maxPage + 50}`, { token: ctx.mainToken });
      if (r.status === 422) { expectError(r, 422, 'invalid_params'); return 'rejected with 422'; }
      expectStatus(r, 200);
      assert(r.json.items.length <= ctx.maxPage, `returned ${r.json.items.length} items, max_page_size is ${ctx.maxPage}`, r);
      return 'capped';
    });
  }

  if (declared('search.catalog')) {
    const word = library?.[0]?.title?.split(/\s+/)?.[0] ?? 'the';
    await check(`search.catalog: q="${word}" pages with cursors and finds the track`, async () => {
      const { items } = await getAll(`/uadp/v1/search?q=${encodeURIComponent(word)}`, { limit: 3 });
      const ids = items.map((i) => i.id);
      assert(new Set(ids).size === ids.length, 'search pages repeat items');
      if (library?.[0]) assert(ids.includes(library[0].id), `searching "${word}" did not return "${library[0].id}"`);
    });
    const minLen = ctx.manifest.search?.min_length;
    if (typeof minLen === 'number' && minLen > 1) {
      await check(`search.catalog: q shorter than min_length (${minLen}) → 422 invalid_params`, async () => {
        expectError(await request('GET', `/uadp/v1/search?q=${'a'.repeat(minLen - 1)}`, { token: ctx.mainToken }), 422, 'invalid_params');
      });
    }
  } else record('SKIP', 'search.catalog', 'not declared');

  if (declared('playlist.get')) {
    await check('playlist.get: returns uadp:playlist with items; unknown id → 404 not_found', async () => {
      if (!playlists?.length) skip('no playlists');
      const r = await request('GET', `/uadp/v1/playlists/${encodeURIComponent(playlists[0].id)}`, { token: ctx.mainToken });
      expectStatus(r, 200);
      const problems = fullBaseProblems(r.json, 'playlist');
      assert(problems.length === 0, problems.join('\n'), r);
      assert(r.json.uadp_type === 'uadp:playlist', `uadp_type is "${r.json.uadp_type}"`, r);
      assert(Array.isArray(r.json.items), 'playlist.items is not an array', r);
      expectError(await request('GET', '/uadp/v1/playlists/no_such_playlist_42', { token: ctx.mainToken }), 404, 'not_found');
    });
  } else record('SKIP', 'playlist.get', 'not declared');

  const thumb = st?.item?.thumbnail_url;
  if (typeof thumb === 'string' && isLoopbackUrl(thumb)) {
    await check('cover: thumbnail_url serves an image with the token, 401 without', async () => {
      const path = new URL(thumb).pathname + new URL(thumb).search;
      const r = await request('GET', path, { token: ctx.mainToken });
      expectStatus(r, 200);
      assert(String(r.headers['content-type'] ?? '').startsWith('image/'), `content-type is "${r.headers['content-type']}"`, r);
      expectError(await request('GET', path), 401, 'token_invalid');
    });
  } else record('SKIP', 'cover', typeof thumb === 'string' ? 'thumbnail_url is a data: URL' : 'no thumbnail_url');

  if (declared('open')) {
    await check('open → 2xx', async () => {
      const r = await request('GET', '/uadp/v1/open', { token: ctx.mainToken });
      assert(r.status >= 200 && r.status < 300, `expected 2xx, got ${r.status}`, r);
    });
  } else record('SKIP', 'open', 'not declared');

  if (declared('queue.add') && declared('queue.play')) {
    await check('queue.add next=true puts the track next, emits "queue", queue.play plays it', async () => {
      const queued = new Set(((await getAll('/uadp/v1/queue')).items).map((i) => i.id));
      const pick = (library ?? []).find((t) => !queued.has(t.id) && t.id !== st?.item_id);
      if (!pick) skip('every library track is already queued');
      const t0 = Date.now();
      const add = await request('POST', '/uadp/v1/queue', { token: ctx.mainToken, body: { item_id: pick.id, next: true } });
      expectStatus(add, 200);
      const q = await request('GET', '/uadp/v1/queue?limit=1', { token: ctx.mainToken });
      assert(q.json?.items?.[0]?.id === pick.id, `queue starts with "${q.json?.items?.[0]?.id}", expected "${pick.id}"`, q);
      if (sse && ctx.manifest.realtime?.find((x) => x.transport === 'sse')?.event_types?.includes('queue')) {
        const ev = await sse.waitFor((x) => x.events.find((e) => e.event === 'queue' && e.at >= t0), 2000);
        assert(ev, 'no "queue" event within 2 s of queue.add');
      }
      expectError(await request('POST', '/uadp/v1/queue', { token: ctx.mainToken, body: { item_id: 'no_such_track_42' } }), 404, 'not_found');
      const play = await request('POST', '/uadp/v1/queue/play', { token: ctx.mainToken, body: { item_id: pick.id } });
      expectStatus(play, 200);
      assert(play.json?.item_id === pick.id || play.json?.item?.id === pick.id, `playing "${play.json?.item?.id}", expected "${pick.id}"`, play);
      expectError(await request('POST', '/uadp/v1/queue/play', { token: ctx.mainToken, body: { item_id: 'no_such_track_42' } }), 404, 'not_found');
    });
  } else record('SKIP', 'queue.add / queue.play', 'not declared');

  await check('next at the end of the queue → 409 invalid_state', async () => {
    needItem();
    if (caps.repeat === true) await control({ action: 'repeat', mode: 'off' });
    if (declared('queue.list') && declared('queue.play')) {
      const { items } = await getAll('/uadp/v1/queue', { limit: ctx.maxPage });
      if (items.length) expectStatus(await request('POST', '/uadp/v1/queue/play', { token: ctx.mainToken, body: { item_id: items.at(-1).id } }), 200);
    }
    for (let i = 0; i < 300; i++) {
      const r = await control({ action: 'next' });
      if (r.status === 409) { expectError(r, 409, 'invalid_state'); return `reached the end after ${i} next`; }
      expectStatus(r, 200, `from next #${i + 1}`);
    }
    throw new CheckFailure('300 consecutive next never returned 409 — is repeat still on, or is the queue endless?');
  });
  await control({ action: 'pause' });
}

async function suiteKeepalive() {
  section('Keepalive');
  if (!ctx.sse) { record('SKIP', 'keepalive', 'no SSE stream'); return; }
  if (OPTS.skipKeepalive) { record('SKIP', 'keepalive comment ≤ 20 s', '--skip-keepalive'); return; }
  await check('SSE keepalive comment within 20 s', async () => {
    const remaining = 20_000 - (Date.now() - ctx.sse.openedAt);
    const c = await ctx.sse.waitFor((x) => x.comments[0], Math.max(0, remaining) + 500);
    assert(c, 'no ":" comment line within 20 s of opening the stream');
    return `after ${c.at - ctx.sse.openedAt} ms`;
  });
}

async function suiteRateLimit() {
  section('Rate limit');
  const token = ctx.limitedToken ?? (OPTS.token && !OPTS.code ? null : ctx.mainToken);
  if (!token) { record('SKIP', '> 20 requests/s → 429', 'needs --code (the burst is done with a throwaway token)'); return; }
  await check('> 20 requests/s → 429 rate_limited with retry_after_ms', async () => {
    const rs = await Promise.all(Array.from({ length: 40 }, () => request('GET', '/uadp/v1/state', { token, throttle: false })));
    const limited = rs.filter((r) => r.status === 429);
    assert(limited.length > 0, `40 parallel requests, none was 429 (statuses: ${[...new Set(rs.map((r) => r.status))].join(', ')})`, rs[0]);
    expectError(limited[0], 429, 'rate_limited');
    const wait = Math.max(...limited.map((r) => (typeof r.json?.retry_after_ms === 'number' ? r.json.retry_after_ms : 1000)));
    await sleep(Math.min(wait, 5000) + 100);
    return `${limited.length}/40 limited`;
  });
}

async function suiteRevoke() {
  section('Revocation');
  if (!ctx.limitedToken) { record('SKIP', 'DELETE /pair then 401', 'needs --code'); return; }
  await check('DELETE /uadp/v1/pair → 204, then the token → 401 token_invalid', async () => {
    const r = await request('DELETE', '/uadp/v1/pair', { token: ctx.limitedToken });
    expectStatus(r, 204);
    expectError(await request('GET', '/uadp/v1/state', { token: ctx.limitedToken }), 401, 'token_invalid');
  });
}

async function suiteErrorFormat() {
  section('Error format');
  await check(`every error response is { "error", "message" } JSON (${errorResponses.length} seen)`, () => {
    const bad = errorResponses.map((r) => [r, errorFormatProblem(r)]).filter(([, p]) => p);
    assert(bad.length === 0, bad.slice(0, 10).map(([r, p]) => `${p}\n  request:  ${r.desc}\n  response: ${short(r)}`).join('\n'));
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(color(1, `Astral plugin conformance — ${PROTOCOL}`));
  console.log(`target: ${BASE}${OPTS.code ? '  (pairing with --code)' : ''}${OPTS.token ? '  (--token given)' : ''}${OPTS.noOptional ? '  (--no-optional)' : ''}`);
  const ok = await suiteManifest();
  if (ok) {
    console.log(color(2, `\n  plugin: ${ctx.manifest.service_id} "${ctx.manifest.service_name}", type ${ctx.type}, ${ctx.manifest.actions.length} actions`));
    await suiteHostOrigin();
    await suiteAuth();
    await suitePairing();
    await suiteState();
    await suiteScopes();
    await suiteSse();
    if (ctx.type === 'music') await suiteMusic();
    else { section(`Profile: ${ctx.type}`); record('SKIP', `profile checks for "${ctx.type}"`, 'only the music profile has frozen routes in astral-plugin/1'); }
    await suiteKeepalive();
    await suiteRateLimit();
    await suiteRevoke();
  }
  await suiteErrorFormat();
  ctx.sse?.close();
  if (ctx.pairedMain && ctx.mainToken) await request('DELETE', '/uadp/v1/pair', { token: ctx.mainToken }); // clean up our own pairing

  const count = (s) => results.filter((r) => r.status === s).length;
  const failed = count('FAIL');
  console.log(`\n${color(1, 'Summary')}: ${count('PASS')} passed, ${failed} failed, ${count('SKIP')} skipped, ${count('WARN')} warnings`);
  if (failed) {
    console.log(color(31, '\nFailures:'));
    for (const r of results.filter((x) => x.status === 'FAIL')) console.log(`  - ${r.name}`);
  }
  process.exit(failed ? 1 : 0);
}

// A plugin that hangs must not hang CI.
setTimeout(() => { console.error('\nconformance: gave up after 180 s (the plugin stopped answering?)'); process.exit(2); }, 180_000).unref();
main().catch((e) => { console.error(e); process.exit(2); });
