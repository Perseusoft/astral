/**
 * The app signature (`X-Gateway-Sig`, astral-gw/2) and the install proof
 * (`X-Astral-Install-Sig`): pure verification, settings and raw-body access.
 *
 * Wire contract: a canonical string of six LF-joined fields,
 *
 *   astral-gw/2 \n METHOD \n path+query \n unix_ms \n sha256(body) \n install id
 *
 * signed twice. `X-Gateway-Sig: v2.<kid>.<unix_ms>.<hex hmac-sha256>` proves the
 * caller holds an app key compiled into an Astral build. `X-Astral-Install-Sig:
 * v1.<unix_ms>.<base64url ed25519>` proves the caller holds the private key of
 * the install its token names (see `install/credential.ts`).
 *
 * ── What this is worth, stated plainly ───────────────────────────────────
 *
 * An app key compiled into a desktop binary can be extracted by someone who
 * tries hard enough. What the gate buys is that a bare URL is useless, every
 * install is metered and revocable, and the keys rotate per release (several
 * kids are accepted at once during the overlap). It is a gate, not secrecy.
 *
 * ── Why the body is hashed from raw bytes ────────────────────────────────
 *
 * Elysia parses bodies, and a re-serialised object is not the string the
 * client signed. The gate clones the request in `onRequest`, before parsing,
 * and everything here verifies against those exact bytes.
 *
 * Settings are read from `process.env` per call (like `install/settings.ts`),
 * so tests flip them in-process. `bun test` auto-loads `.env`, which is why
 * `tests/setup.ts` clears the variables.
 */

import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";

export const SIG_HEADER = "x-gateway-sig";
export const INSTALL_SIG_HEADER = "x-astral-install-sig";
export const CANONICAL_VERSION = "astral-gw/2";

/** Accepted distance between server and client clocks, either direction. */
export const MAX_SKEW_MS = 120_000;

const KID_RE = /^[A-Za-z0-9_-]{1,16}$/;
const MIN_SECRET_LENGTH = 32;

/* ────────────────────────────────────────────────────────────────────────
 * Canonical string
 * ──────────────────────────────────────────────────────────────────────── */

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

/* ────────────────────────────────────────────────────────────────────────
 * Raw body, read once before Elysia parses it
 * ──────────────────────────────────────────────────────────────────────── */

const rawBodies = new WeakMap<Request, Promise<Uint8Array>>();

/**
 * The request body's exact bytes. MUST first be called from `onRequest`: once
 * the framework has consumed the body a clone is impossible, which is why the
 * gate calls it for every gated request whether or not it ends up needing it.
 */
export function readRawBody(request: Request): Promise<Uint8Array> {
  let pending = rawBodies.get(request);
  if (!pending) {
    pending = request.method === "GET" || request.method === "HEAD"
      ? Promise.resolve(new Uint8Array(0))
      : request.clone().arrayBuffer().then((b) => new Uint8Array(b));
    // A consumer that never awaits this must not cause an unhandled rejection.
    pending.catch(() => {});
    rawBodies.set(request, pending);
  }
  return pending;
}

/* ────────────────────────────────────────────────────────────────────────
 * Settings
 * ──────────────────────────────────────────────────────────────────────── */

export interface AppKey {
  kid: string;
  secret: string;
}

export type SigMode = "off" | "optional" | "required";

export interface SigSettings {
  keys: AppKey[];
  /** `off` whenever no key is configured. */
  mode: SigMode;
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
  let keys = parseAppKeys(env.GATEWAY_API_KEYS, "GATEWAY_API_KEYS");
  const legacy = (env.GATEWAY_API_KEY ?? "").trim();
  let legacyOnly = false;
  if (keys.length === 0 && legacy) {
    if (legacy.length < MIN_SECRET_LENGTH) {
      throw new Error("GATEWAY_API_KEY, when set, must be at least 32 characters");
    }
    keys = [{ kid: "0", secret: legacy }];
    legacyOnly = true;
  }

  const rawMode = (env.GATEWAY_SIG_MODE ?? "").trim().toLowerCase();
  // A leftover GATEWAY_API_KEY from the old time-only scheme would become kid 0 and
  // default to `required`, locking out every installed client the moment this
  // gateway boots. Make the operator choose the mode instead of guessing.
  if (legacyOnly && !rawMode) {
    throw new Error(
      "GATEWAY_API_KEY is set (legacy, read as app key id 0) but GATEWAY_SIG_MODE is not: the mode " +
        "would default to required and refuse every client that does not sign yet. Set " +
        "GATEWAY_SIG_MODE=optional (or required) explicitly, or move the key to GATEWAY_API_KEYS=kid:secret."
    );
  }
  if (rawMode && rawMode !== "optional" && rawMode !== "required") {
    throw new Error(`GATEWAY_SIG_MODE must be optional|required (got "${rawMode}")`);
  }
  if (keys.length === 0) return { keys, mode: "off" };
  return { keys, mode: (rawMode || "required") as SigMode };
}

export function sigSettings(): SigSettings {
  return resolveSigSettings(process.env);
}

/** Is the app-signature check on right now? */
export function hmacEnabled(): boolean {
  return sigSettings().mode !== "off";
}

/* ────────────────────────────────────────────────────────────────────────
 * Header parsing and verification
 * ──────────────────────────────────────────────────────────────────────── */

export type SigRefusal = "missing" | "malformed" | "unknown_kid" | "mismatch" | "clock_skew";

export interface ParsedAppSig {
  kid: string;
  tsMs: number;
  mac: string;
}

const TS_RE = /^[0-9]{1,16}$/;

export function parseAppSigHeader(value: string): ParsedAppSig | null {
  const parts = value.trim().split(".");
  if (parts.length !== 4 || parts[0] !== "v2") return null;
  const [, kid, ts, mac] = parts as [string, string, string, string];
  if (!KID_RE.test(kid) || !TS_RE.test(ts) || !/^[0-9a-f]{64}$/.test(mac)) return null;
  return { kid, tsMs: Number(ts), mac };
}

export interface ParsedInstallSig {
  tsMs: number;
  signature: Buffer;
}

export function parseInstallSigHeader(value: string): ParsedInstallSig | null {
  const parts = value.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, ts, b64] = parts as [string, string, string];
  if (!TS_RE.test(ts) || !/^[A-Za-z0-9_-]+$/.test(b64)) return null;
  const signature = Buffer.from(b64, "base64url");
  if (signature.length !== 64) return null;
  return { tsMs: Number(ts), signature };
}

export function isFresh(tsMs: number, nowMs: number): boolean {
  return Math.abs(nowMs - tsMs) <= MAX_SKEW_MS;
}

export function hmacHex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

function macEquals(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type AppSigResult = { ok: true; kid: string } | { ok: false; reason: SigRefusal };

/** Verify a present `X-Gateway-Sig` against the canonical string it claims. */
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
  if (!isFresh(parsed.tsMs, input.nowMs)) return { ok: false, reason: "clock_skew" };
  const expected = hmacHex(
    key.secret,
    canonicalString({
      method: input.method,
      pathAndQuery: input.pathAndQuery,
      tsMs: parsed.tsMs,
      bodySha256: input.bodySha256,
      installId: input.installId,
    })
  );
  return macEquals(parsed.mac, expected) ? { ok: true, kid: key.kid } : { ok: false, reason: "mismatch" };
}

/** A 32-byte Ed25519 public key as base64url, or null when it is not one. */
export function decodePublicKey(b64url: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(b64url)) return null;
  const raw = Buffer.from(b64url, "base64url");
  return raw.length === 32 ? raw : null;
}

/** Verify an Ed25519 signature over `canonical` from the 32 raw public-key bytes. */
export function verifyEd25519(publicKeyB64url: string, canonical: string, signature: Buffer): boolean {
  if (!decodePublicKey(publicKeyB64url)) return false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKeyB64url }, format: "jwk" });
    return verify(null, Buffer.from(canonical, "utf8"), key, signature);
  } catch {
    return false;
  }
}

/* ────────────────────────────────────────────────────────────────────────
 * Which requests the gate covers
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * The POSTs that authenticate with the operator's admin token instead. They
 * hold a secret that never ships in a binary, so the app signature is not
 * theirs to check.
 *
 * Everything else that is a POST is gated BY DEFAULT: a new paid route cannot
 * be added ungated by forgetting to list it. `tests/v1-gate.test.ts` walks the
 * route table to hold that line.
 */
const ADMIN_POSTS: ReadonlySet<string> = new Set(["/v1/install/revoke", "/v1/install/restore"]);

/** Read-only GETs that are nonetheless signed (they reach a provider's API). */
const GATED_GETS: ReadonlySet<string> = new Set(["/v1/llm/providers", "/v1/llm/models"]);

export function isGatedRequest(method: string, pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (method === "POST") return !ADMIN_POSTS.has(path);
  // The framework answers HEAD from the GET handler (so the handler runs), which
  // makes HEAD exactly as gated as GET.
  if (method === "GET" || method === "HEAD") return GATED_GETS.has(path);
  return false;
}

export type GateBody = {
  error: "bad_signature";
  reason: SigRefusal;
  server_time?: number;
};

export function badSignatureBody(reason: SigRefusal, nowMs: number): GateBody {
  return reason === "clock_skew"
    ? { error: "bad_signature", reason, server_time: nowMs }
    : { error: "bad_signature", reason };
}

/** The app-signature verdict for one request. Null means "let it through". */
export async function appSigRefusal(
  request: Request,
  nowMs: number = Date.now(),
  settings: SigSettings = sigSettings()
): Promise<GateBody | null> {
  if (settings.mode === "off") return null;
  const header = request.headers.get(SIG_HEADER);
  if (!header) {
    return settings.mode === "required" ? badSignatureBody("missing", nowMs) : null;
  }
  // The canonical string carries the install id the caller NAMES. The gate does
  // not trust it: the token is verified separately, and this only has to agree
  // with what the client signed. An enrolling client has none yet.
  const installId = await claimedInstallId(request);
  const bodySha256 = sha256Hex(await readRawBody(request));
  const result = verifyAppSig({
    header,
    method: request.method,
    pathAndQuery: pathAndQueryOf(request),
    bodySha256,
    installId,
    keys: settings.keys,
    nowMs,
  });
  return result.ok ? null : badSignatureBody(result.reason, nowMs);
}

/**
 * Install id named by the X-Astral-Install token, read WITHOUT verifying it
 * (the app signature only has to cover the string the client built; the token
 * is authenticated by the install check). Empty when there is no token.
 */
async function claimedInstallId(request: Request): Promise<string> {
  const raw = request.headers.get("x-astral-install")?.trim();
  if (!raw) return "";
  const token = raw.replace(/^bearer\s+/i, "").trim();
  const payload = token.split(".")[1];
  if (!payload) return "";
  try {
    const sub = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : "";
  } catch {
    return "";
  }
}
