/**
 * The app signature (`X-Gateway-Sig`, astral-sentinel/2) as Sentinel verifies it.
 *
 * Same wire contract as `packages/astral-gateway/src/middleware/gateway-sig.ts`;
 * the verifier is duplicated on purpose (the two packages share no dependency),
 * and both are tested against the same vector file. Sentinel only needs the app
 * signature, with an empty install id: its callers (register, challenge,
 * verify) have no gateway install credential.
 *
 * The first canonical line is the SERVICE label, `astral-sentinel/2` here and
 * `astral-gw/2` at the gateway. The desktop signs both services with one app key,
 * so without the label a signature made for one would verify at the other for the
 * same method, path, body and time.
 *
 *   canonical = astral-sentinel/2 \n METHOD \n path+query \n unix_ms \n sha256(body) \n ""
 *   header    = v2.<kid>.<unix_ms>.<hex hmac-sha256(app key for kid, canonical)>
 *
 * What it is worth: a key compiled into a desktop binary can be extracted, so
 * this is a gate and not secrecy. It makes a bare URL useless for minting
 * accounts and challenges, and the keys rotate per release (several kids are
 * accepted at once). Settings are read per call, so tests flip them in-process.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SIG_HEADER = "x-gateway-sig";
export const CANONICAL_VERSION = "astral-sentinel/2";
export const MAX_SKEW_MS = 120_000;

const KID_RE = /^[A-Za-z0-9_-]{1,16}$/;
const MIN_SECRET_LENGTH = 32;

export interface AppKey {
  kid: string;
  secret: string;
}
export type SigMode = "off" | "optional" | "required";
export interface SigSettings {
  keys: AppKey[];
  mode: SigMode;
}
export type SigRefusal = "missing" | "malformed" | "unknown_kid" | "mismatch" | "clock_skew";
export type GateBody = { error: "bad_signature"; reason: SigRefusal; server_time?: number };

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function canonicalString(parts: {
  method: string;
  pathAndQuery: string;
  tsMs: number | string;
  bodySha256: string;
  installId: string;
}): string {
  return [
    CANONICAL_VERSION,
    parts.method.toUpperCase(),
    parts.pathAndQuery,
    String(parts.tsMs),
    parts.bodySha256,
    parts.installId,
  ].join("\n");
}

/** Path and query exactly as sent (the request URL minus its origin). */
export function pathAndQueryOf(request: Request): string {
  const url = request.url;
  const schemeEnd = url.indexOf("//");
  const start = schemeEnd < 0 ? 0 : url.indexOf("/", schemeEnd + 2);
  return start < 0 ? "/" : url.slice(start);
}

/** Parse `kid:secret[,kid:secret…]`. Throws on anything malformed. */
export function parseAppKeys(raw: string | undefined, name: string): AppKey[] {
  const text = (raw ?? "").trim();
  if (!text) return [];
  const keys: AppKey[] = [];
  for (const entry of text.split(",")) {
    const item = entry.trim();
    const colon = item.indexOf(":");
    const kid = colon < 0 ? "" : item.slice(0, colon);
    const secret = colon < 0 ? "" : item.slice(colon + 1);
    if (!KID_RE.test(kid)) {
      throw new Error(`${name}: each entry must be kid:secret with kid matching [A-Za-z0-9_-]{1,16}`);
    }
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`${name}: the secret for kid "${kid}" must be at least ${MIN_SECRET_LENGTH} characters`);
    }
    if (keys.some((k) => k.kid === kid)) throw new Error(`${name}: duplicate kid "${kid}"`);
    keys.push({ kid, secret });
  }
  return keys;
}

export function resolveSigSettings(env: Record<string, string | undefined>): SigSettings {
  const keys = parseAppKeys(env.SENTINEL_APP_KEYS, "SENTINEL_APP_KEYS");
  const rawMode = (env.SENTINEL_SIG_MODE ?? "").trim().toLowerCase();
  if (rawMode && rawMode !== "optional" && rawMode !== "required") {
    throw new Error(`SENTINEL_SIG_MODE must be optional|required (got "${rawMode}")`);
  }
  if (keys.length === 0) return { keys, mode: "off" };
  return { keys, mode: (rawMode || "required") as SigMode };
}

export function sigSettings(): SigSettings {
  return resolveSigSettings(process.env);
}

export interface ParsedAppSig {
  kid: string;
  tsMs: number;
  mac: string;
}

export function parseAppSigHeader(value: string): ParsedAppSig | null {
  const parts = value.trim().split(".");
  if (parts.length !== 4 || parts[0] !== "v2") return null;
  const [, kid, ts, mac] = parts as [string, string, string, string];
  if (!KID_RE.test(kid) || !/^[0-9]{1,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(mac)) return null;
  return { kid, tsMs: Number(ts), mac };
}

export function hmacHex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

export type AppSigResult = { ok: true; kid: string } | { ok: false; reason: SigRefusal };

export function verifyAppSig(input: {
  header: string;
  method: string;
  pathAndQuery: string;
  bodySha256: string;
  installId: string;
  keys: AppKey[];
  nowMs: number;
}): AppSigResult {
  const parsed = parseAppSigHeader(input.header);
  if (!parsed) return { ok: false, reason: "malformed" };
  const key = input.keys.find((k) => k.kid === parsed.kid);
  if (!key) return { ok: false, reason: "unknown_kid" };
  if (Math.abs(input.nowMs - parsed.tsMs) > MAX_SKEW_MS) return { ok: false, reason: "clock_skew" };
  const expected = Buffer.from(
    hmacHex(
      key.secret,
      canonicalString({
        method: input.method,
        pathAndQuery: input.pathAndQuery,
        tsMs: parsed.tsMs,
        bodySha256: input.bodySha256,
        installId: input.installId,
      })
    ),
    "hex"
  );
  const given = Buffer.from(parsed.mac, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? { ok: true, kid: key.kid }
    : { ok: false, reason: "mismatch" };
}

export function badSignatureBody(reason: SigRefusal, nowMs: number): GateBody {
  return reason === "clock_skew"
    ? { error: "bad_signature", reason, server_time: nowMs }
    : { error: "bad_signature", reason };
}

/** Methods that never change state; the rest are gated by default. */
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

export function isUnsafeMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/**
 * THE OPEN LIST: the only state-changing routes the app signature does NOT
 * guard, as `"METHOD /registered/pattern"`. Every other non-GET/HEAD/OPTIONS
 * route is gated BY DEFAULT, so a new Sentinel POST cannot be added ungated by
 * forgetting to list it; `src/middleware/app-gate.test.ts` walks the real route
 * table to hold that line.
 *
 * Every entry below except one is authenticated by the account's Sentinel JWT
 * (the `authMiddleware` of its module, which verifies the signature and the
 * session row). A JWT can only be minted through the gated `/v1/auth/register`
 * + `/v1/auth/verify`, so the app signature is already established upstream, and
 * the desktop does not sign these calls.
 *
 * The exception is `DELETE /v1/auth/session` (logout): it does NOT verify the
 * JWT. It reads the Bearer string, hashes it and deletes the session row with
 * that hash, so it only ever removes a session whose exact token the caller
 * presents (a bearer-possession check, no signature or expiry check). That is
 * deliberate: logging out with an expired token must still clear the row.
 *
 * The unauthenticated entry points (challenge, register, verify) are NOT here:
 * they are the gated ones, and the only routes the desktop signs.
 */
export const OPEN_ROUTES: ReadonlySet<string> = new Set([
  "DELETE /v1/auth/session",
  "PATCH /v1/profile/",
  "PATCH /v1/profile/voice",
  "PUT /v1/connectors/:service_id",
  "DELETE /v1/connectors/:service_id",
  "PUT /v1/config/components",
  "PATCH /v1/config/components/:type",
  "POST /v1/agents/",
  "PATCH /v1/agents/:id",
  "DELETE /v1/agents/:id",
  "POST /v1/agents/:id/memory",
  "DELETE /v1/agents/:id/memory",
  "POST /v1/shortcuts/",
  "DELETE /v1/shortcuts/:trigger",
  "POST /v1/history/",
  "DELETE /v1/history/",
]);

/**
 * Is a request that matched this registered route pattern gated? Decided from
 * the route the framework matched (not from the raw path), so a path spelling
 * the router accepts is judged as the route it really reaches.
 */
export function isGatedRoute(method: string, routePattern: string): boolean {
  if (!isUnsafeMethod(method)) return false;
  return !OPEN_ROUTES.has(`${method.toUpperCase()} ${routePattern}`);
}

const rawBodies = new WeakMap<Request, Promise<Uint8Array>>();

/** The exact body bytes, cloned before Elysia parses them. */
export function readRawBody(request: Request): Promise<Uint8Array> {
  let pending = rawBodies.get(request);
  if (!pending) {
    pending = request.clone().arrayBuffer().then((b) => new Uint8Array(b));
    pending.catch(() => {});
    rawBodies.set(request, pending);
  }
  return pending;
}

/** The refusal body for this request, or null to let it through. */
export async function appSigRefusal(
  request: Request,
  nowMs: number = Date.now(),
  settings: SigSettings = sigSettings()
): Promise<GateBody | null> {
  if (settings.mode === "off") return null;
  const header = request.headers.get(SIG_HEADER);
  if (!header) return settings.mode === "required" ? badSignatureBody("missing", nowMs) : null;
  const result = verifyAppSig({
    header,
    method: request.method,
    pathAndQuery: pathAndQueryOf(request),
    bodySha256: sha256Hex(await readRawBody(request)),
    installId: "",
    keys: settings.keys,
    nowMs,
  });
  return result.ok ? null : badSignatureBody(result.reason, nowMs);
}
