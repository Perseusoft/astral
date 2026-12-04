#!/usr/bin/env node
/**
 * Local admin panel server (#176). Runs on the owner's machine only:
 *
 *   pnpm --filter @astral/admin start      # builds dist/ and starts this file
 *
 * It serves the built SPA (dist/) and proxies the SPA's /api calls to the real
 * services, adding the tokens here so the browser never holds one:
 *
 *   /api/gw/*     the gateway's operator routes (allowlist below), X-Astral-Admin-Token
 *   /api/stats    downloads.astrallab.dev/astral-releases/_stats, Authorization: Bearer
 *   /api/health   a FIXED list of URLs
 *
 * Plain Node ESM, no dependencies. Binds 127.0.0.1 only; Host and Origin are checked
 * (DNS rebinding, CSRF). Every /api request also needs the per-launch key, which
 * the terminal link (/?k=<key>) turns into an HttpOnly cookie, so another local
 * process cannot use the proxy. Tokens come from the environment or the macOS keychain, are
 * read once at start and are never logged or sent to the browser.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_PORT = 4590;
export const DEFAULT_GATEWAY_URL = "https://astral-gateway.perseusoft.tech";
export const DEFAULT_STATS_URL = "https://downloads.astrallab.dev/astral-releases/_stats";
export const MIN_TOKEN_LENGTH = 32;
const KEYCHAIN_SERVICE = "astral-admin";
const UPSTREAM_TIMEOUT_MS = 10_000;
const HEALTH_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 4 * 1024;
const MANIFEST_MAX_BYTES = 64 * 1024;
const MANIFEST_READ_CAP = 256 * 1024;
const COOKIE_NAME = "astral_admin";

// PrimeVue (styled mode) injects <style> elements at run time, so style-src needs
// 'unsafe-inline'. Scripts stay 'self' only: no inline script, no eval.
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "cross-origin-resource-policy": "same-origin",
};
const JSON_HEADERS = {
  ...BASE_HEADERS,
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
  "content-type": "application/json",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

// ---------------------------------------------------------------------------
// Gateway allowlist (ported from the former Worker proxy)
// ---------------------------------------------------------------------------

// The gateway mints install ids with crypto.randomUUID(), so that is the only valid shape.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const INSTALL_ID = new RegExp(`^${UUID}$`);

/** Param name -> validator for the values forwarded to the gateway. */
const PARAMS = {
  since: (v) => /^\d{4}-\d{2}-\d{2}(T[0-9:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(v),
  kind: (v) => /^[a-z0-9_-]{1,32}$/.test(v),
  limit: (v) => /^\d{1,3}$/.test(v),
  status: (v) => v === "active" || v === "revoked" || v === "all",
  cursor: (v) => /^[A-Za-z0-9_=.-]{1,200}$/.test(v),
};

const ROUTES = [
  { method: "GET", match: /^admin\/reports\/groups$/, params: ["since", "kind", "limit"] },
  { method: "GET", match: new RegExp(`^admin/reports/${UUID}$`), params: [] },
  { method: "GET", match: /^admin\/installs\/summary$/, params: [] },
  { method: "GET", match: /^admin\/installs$/, params: ["status", "limit", "cursor"] },
  { method: "POST", match: /^install\/revoke$/, params: [], action: "revoke" },
  { method: "POST", match: /^install\/restore$/, params: [], action: "restore" },
];

/** An https origin with no credentials, or null. */
export function httpsOrigin(raw) {
  try {
    const u = new URL(String(raw ?? "").trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** An https URL (path and query kept) with no credentials, or null. */
export function httpsUrl(raw) {
  try {
    const u = new URL(String(raw ?? "").trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

function usable(value) {
  const t = String(value ?? "").trim();
  return t.length >= MIN_TOKEN_LENGTH ? t : null;
}

function keychain(account) {
  return new Promise((resolve) => {
    execFile(
      "security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"],
      { timeout: 5000, maxBuffer: 4096 },
      (err, stdout) => resolve(err ? null : usable(stdout)),
    );
  });
}

/** Environment first, then (macOS only) the keychain. Never throws, never logs. */
export async function loadTokens(env = process.env, platform = process.platform, readKeychain = keychain) {
  const pick = async (envName, account) => {
    const fromEnv = usable(env[envName]);
    if (fromEnv) return fromEnv;
    return platform === "darwin" ? await readKeychain(account) : null;
  };
  return {
    gateway: await pick("ASTRAL_ADMIN_GATEWAY_TOKEN", "gateway-admin-token"),
    stats: await pick("ASTRAL_ADMIN_STATS_TOKEN", "stats-token"),
  };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function send(res, status, body, extra = {}) {
  res.writeHead(status, { ...JSON_HEADERS, ...extra });
  res.end(JSON.stringify(body));
}

const notConfigured = (res, hint) => send(res, 503, { error: "not_configured", hint });

/** Read an upstream body with a size cap. Returns null when too large. */
async function readCapped(upstream, max) {
  const declared = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    void upstream.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!upstream.body) return "";
  const reader = upstream.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readRequestBody(req, max) {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parsePostBody(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "invalid JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { error: "invalid body" };
  const { install_id, reason } = parsed;
  if (typeof install_id !== "string" || !INSTALL_ID.test(install_id)) return { error: "invalid install_id" };
  if (reason === undefined || reason === null) return { value: { install_id } };
  // eslint-disable-next-line no-control-regex -- control characters would forge log lines at the gateway
  if (typeof reason !== "string" || reason.length > 200 || /[\u0000-\u001f\u007f]/.test(reason)) {
    return { error: "invalid reason" };
  }
  return { value: reason === "" ? { install_id } : { install_id, reason } };
}

/** A fresh launch key: 32 random bytes, base64url. */
export function newLaunchKey() {
  return randomBytes(32).toString("base64url");
}

const digest = (v) => createHash("sha256").update(String(v)).digest();

/** Constant-time comparison (on fixed-length digests, so lengths do not leak). */
export function keysMatch(given, expected) {
  return timingSafeEqual(digest(given), digest(expected));
}

function cookieValue(header, name) {
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i !== -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

/**
 * @param {object} opts
 * @param {{gateway: string|null, stats: string|null}} opts.tokens
 * @param {string} opts.distDir
 * @param {string} [opts.gatewayUrl]    https origin, default the production gateway
 * @param {string} [opts.statsUrl]      https URL of the _stats endpoint
 * @param {string} [opts.sentinelHealthUrl] https URL, empty = skip
 * @param {string} opts.launchKey      per-launch key; every /api request needs it as a cookie
 * @param {typeof fetch} [opts.fetch]   injectable for tests
 */
export function createApp(opts) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const tokens = opts.tokens;
  const distDir = path.resolve(opts.distDir);
  const launchKey = String(opts.launchKey ?? "");
  if (launchKey.length < 16) throw new Error("launchKey is required");
  const gatewayOrigin = httpsOrigin(opts.gatewayUrl || DEFAULT_GATEWAY_URL);
  const statsUrl = httpsUrl(opts.statsUrl || DEFAULT_STATS_URL);
  const sentinelRaw = (opts.sentinelHealthUrl ?? "").trim();
  let port = 0;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  // ---- /api/gw ----
  async function handleGateway(req, res, rest, query) {
    const candidates = ROUTES.filter((r) => r.match.test(rest));
    if (candidates.length === 0) return send(res, 404, { error: "not found" });
    const route = candidates.find((r) => r.method === req.method);
    if (!route) return send(res, 405, { error: "method not allowed" });

    if (route.method === "POST") {
      // CSRF: a cross-site form cannot set this header, and Origin must be ours.
      if (req.headers["x-astral-admin"] !== "1" || !allowedOrigins().has(String(req.headers.origin ?? ""))) {
        return send(res, 403, { error: "forbidden" });
      }
    }
    if (!tokens.gateway) {
      return notConfigured(res, "store the gateway admin token: security add-generic-password -s astral-admin -a gateway-admin-token -w (or set ASTRAL_ADMIN_GATEWAY_TOKEN)");
    }
    if (!gatewayOrigin) return send(res, 503, { error: "gateway_url_invalid", message: "gateway URL is not a valid https URL" });

    const target = new URL(`/v1/${rest}`, gatewayOrigin);
    const headers = { accept: "application/json", "x-astral-admin-token": tokens.gateway };
    let body;
    if (route.method === "GET") {
      for (const name of route.params) {
        const v = query.get(name);
        if (v === null || v === "") continue;
        if (!PARAMS[name](v)) return send(res, 400, { error: `invalid ${name}` });
        target.searchParams.set(name, v);
      }
    } else {
      const text = await readRequestBody(req, MAX_BODY_BYTES);
      if (text === null) return send(res, 413, { error: "body too large" });
      const parsed = parsePostBody(text);
      if (parsed.error) return send(res, 400, { error: parsed.error });
      body = JSON.stringify(route.action === "restore" ? { install_id: parsed.value.install_id } : parsed.value);
      headers["content-type"] = "application/json";
    }
    return proxyJson(res, target.toString(), { method: route.method, headers, body }, "gateway");
  }

  /** One upstream call, answered as JSON. Upstream bodies are never echoed on failure. */
  async function proxyJson(res, url, init, who) {
    let upstream;
    let text;
    try {
      upstream = await doFetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (upstream.status >= 300 && upstream.status < 400) {
        void upstream.body?.cancel().catch(() => undefined);
        return send(res, 502, { error: "bad_gateway", message: `the ${who} answered with a redirect` });
      }
      text = await readCapped(upstream, MAX_RESPONSE_BYTES);
    } catch {
      return send(res, 502, { error: "bad_gateway", message: `could not reach the ${who}` });
    }
    if (text === null) return send(res, 502, { error: "bad_gateway", message: `${who} response too large` });
    // 401/403 upstream means the stored token is wrong: not a problem with the browser session.
    if (upstream.status === 401 || upstream.status === 403) {
      return send(res, 502, { error: "gateway_rejected_token", message: `the ${who} rejected the token` });
    }
    if (upstream.status >= 500) return send(res, 502, { error: "bad_gateway", message: `the ${who} failed (HTTP ${upstream.status})` });
    const type = (upstream.headers.get("content-type") ?? "").toLowerCase();
    try {
      JSON.parse(text);
    } catch {
      return send(res, 502, { error: "bad_gateway", message: `the ${who} did not answer with JSON` });
    }
    if (!type.startsWith("application/json")) {
      return send(res, 502, { error: "bad_gateway", message: `the ${who} did not answer with JSON` });
    }
    res.writeHead(upstream.status, JSON_HEADERS);
    res.end(text);
  }

  // ---- /api/stats ----
  async function handleStats(req, res, query) {
    if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
    if (!tokens.stats) {
      return notConfigured(res, "store the stats token: security add-generic-password -s astral-admin -a stats-token -w (or set ASTRAL_ADMIN_STATS_TOKEN)");
    }
    if (!statsUrl) return send(res, 503, { error: "stats_url_invalid", message: "stats URL is not a valid https URL" });
    const target = new URL(statsUrl);
    for (const name of ["from", "to"]) {
      const v = query.get(name);
      if (v === null || v === "") continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return send(res, 400, { error: `invalid ${name}` });
      target.searchParams.set(name, v);
    }
    return proxyJson(res, target.toString(), { method: "GET", headers: { accept: "application/json", authorization: `Bearer ${tokens.stats}` } }, "stats endpoint");
  }

  // ---- /api/health ----
  function healthTargets() {
    const list = [{ name: "Gateway", url: gatewayOrigin ? `${gatewayOrigin}/health` : "" }];
    if (sentinelRaw) list.push({ name: "Sentinel", url: sentinelRaw });
    list.push(
      { name: "Landing", url: "https://astrallab.dev/" },
      { name: "Releases manifest", url: "https://downloads.astrallab.dev/astral-releases/latest.json", manifest: true },
      { name: "astral-test manifest", url: "https://downloads.astrallab.dev/astral-test/latest.json", manifest: true },
    );
    return list;
  }

  async function check(t) {
    const started = Date.now();
    const done = (status, ok, detail) => ({ name: t.name, url: t.url, ok, status, ms: Date.now() - started, ...(detail ? { detail } : {}) });
    const safe = httpsUrl(t.url);
    if (!t.url) return done(0, false, "invalid URL");
    if (!safe) return done(0, false, "not https");
    try {
      // The manifest is read with a small Range request so the download counter does not count a hit.
      const r = await doFetch(safe, {
        method: "GET",
        redirect: "manual",
        headers: t.manifest ? { accept: "application/json", range: `bytes=0-${MANIFEST_MAX_BYTES - 1}` } : { accept: "*/*" },
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      if (r.status >= 300 && r.status < 400) {
        void r.body?.cancel().catch(() => undefined);
        return done(r.status, false, "redirect");
      }
      const ok = r.status >= 200 && r.status < 300;
      if (ok && t.manifest) {
        try {
          const text = await readCapped(r, MANIFEST_READ_CAP);
          if (text === null) return done(r.status, false, "manifest too large");
          const m = JSON.parse(text);
          const v = typeof m.version === "string" ? m.version.slice(0, 40) : null;
          return v ? done(r.status, true, `version ${v}`) : done(r.status, false, "no version in manifest");
        } catch {
          return done(r.status, false, "manifest is not JSON");
        }
      }
      void r.body?.cancel().catch(() => undefined);
      return done(r.status, ok, ok ? undefined : `HTTP ${r.status}`);
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return done(0, false, timeout ? "timeout" : "network error");
    }
  }

  async function handleHealth(req, res) {
    if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
    const checks = await Promise.all(healthTargets().map(check));
    send(res, 200, { ts: new Date().toISOString(), checks });
  }

  // ---- static files ----
  function plain(res, status, text) {
    res.writeHead(status, { ...BASE_HEADERS, "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" });
    res.end(text);
  }

  async function serveStatic(req, res, rawPath) {
    if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Method not allowed");
    let p;
    try {
      p = decodeURIComponent(rawPath);
    } catch {
      return plain(res, 404, "Not found");
    }
    // Encoded or literal separators tricks, NUL and backslashes are never a real asset.
    if (p.includes("\0") || p.includes("\\") || p.split("/").includes("..")) return plain(res, 404, "Not found");
    const hasExt = path.posix.extname(p) !== "";
    const file = path.resolve(distDir, "." + p);
    if (file !== distDir && !file.startsWith(distDir + path.sep)) return plain(res, 404, "Not found");

    let target = file;
    let isIndex = false;
    let info = hasExt ? await stat(file).catch(() => null) : null;
    if (!info || !info.isFile()) {
      if (hasExt) return plain(res, 404, "Not found");
      // SPA route (or the folder itself): the shell.
      target = path.join(distDir, "index.html");
      isIndex = true;
      info = await stat(target).catch(() => null);
      if (!info || !info.isFile()) return plain(res, 503, "admin panel not built (run: pnpm --filter @astral/admin build)");
    }
    const ext = path.extname(target).toLowerCase();
    const html = ext === ".html";
    const headers = {
      ...BASE_HEADERS,
      "content-type": MIME[ext] ?? "application/octet-stream",
      "content-length": String(info.size),
      "cache-control": html || isIndex || !p.startsWith("/assets/") ? "no-store" : "private, max-age=31536000, immutable",
    };
    if (html) headers["content-security-policy"] = CSP;
    res.writeHead(200, headers);
    if (req.method === "HEAD") return void res.end();
    createReadStream(target).on("error", () => res.destroy()).pipe(res);
  }

  // ---- dispatcher ----
  async function onRequest(req, res) {
    // DNS rebinding: only our own origin's host names are served.
    if (!allowedHosts().has(String(req.headers.host ?? "").toLowerCase())) return plain(res, 403, "Forbidden");
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const raw = url.pathname;
    const lower = raw.toLowerCase();
    let decodedLower = lower;
    try {
      decodedLower = decodeURIComponent(raw).toLowerCase();
    } catch {
      // keep raw
    }
    if (lower.startsWith("/api") || decodedLower.startsWith("/api")) {
      if (!keysMatch(cookieValue(req.headers.cookie, COOKIE_NAME), launchKey)) return send(res, 401, { error: "unauthorized" });
      // Every spelling of /api is the API, never the SPA fallback.
      if (raw.startsWith("/api/gw/")) return handleGateway(req, res, raw.slice("/api/gw/".length), url.searchParams);
      const clean = raw.replace(/\/+$/, "");
      if (clean === "/api/stats") return handleStats(req, res, url.searchParams);
      if (clean === "/api/health") return handleHealth(req, res);
      return send(res, 404, { error: "not found" });
    }
    // The terminal link: trade ?k=<key> for the cookie and drop it from the address bar.
    const k = url.searchParams.get("k");
    if ((req.method === "GET" || req.method === "HEAD") && k !== null && keysMatch(k, launchKey)) {
      url.searchParams.delete("k");
      const rest = url.searchParams.toString();
      res.writeHead(302, {
        ...BASE_HEADERS,
        "cache-control": "no-store",
        "set-cookie": `${COOKIE_NAME}=${launchKey}; HttpOnly; SameSite=Strict; Path=/`,
        location: raw.startsWith("//") ? "/" : raw + (rest ? `?${rest}` : ""),
      });
      return void res.end();
    }
    return serveStatic(req, res, raw);
  }

  const server = createServer((req, res) => {
    onRequest(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: "internal error" });
      else res.destroy();
    });
  });

  return {
    server,
    /** Listens on 127.0.0.1 only. Resolves with the bound port. */
    listen(wanted) {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(wanted, "127.0.0.1", () => {
          const addr = server.address();
          port = typeof addr === "object" && addr ? addr.port : wanted;
          resolve(port);
        });
      });
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parsePort(argv) {
  const i = argv.indexOf("--port");
  if (i === -1) return DEFAULT_PORT;
  const n = Number(argv[i + 1]);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error("--port needs a number between 1 and 65535");
  return n;
}

async function main() {
  const port = parsePort(process.argv.slice(2));
  const tokens = await loadTokens();
  // ASTRAL_ADMIN_LAUNCH_KEY exists for tests only; a normal run always generates a fresh key.
  const launchKey = process.env.ASTRAL_ADMIN_LAUNCH_KEY || newLaunchKey();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const app = createApp({
    tokens,
    launchKey,
    distDir: path.join(here, "dist"),
    gatewayUrl: process.env.ASTRAL_ADMIN_GATEWAY_URL,
    statsUrl: process.env.ASTRAL_ADMIN_STATS_URL,
    sentinelHealthUrl: process.env.ASTRAL_ADMIN_SENTINEL_HEALTH_URL,
  });
  const bound = await app.listen(port);
  console.log(`Admin panel: http://127.0.0.1:${bound}/?k=${launchKey}`);
  console.log(`Gateway admin token: ${tokens.gateway ? "yes" : "no"}`);
  console.log(`Stats token: ${tokens.stats ? "yes" : "no"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : "failed to start");
    process.exit(1);
  });
}
