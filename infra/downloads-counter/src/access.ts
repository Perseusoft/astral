/**
 * Cloudflare Access JWT verification for the admin panel host (#124).
 *
 * Access puts the signed token of the logged-in user in the
 * `Cf-Access-Jwt-Assertion` header. We verify that token ourselves (RS256,
 * WebCrypto) against the team's public keys, so a request that reaches the
 * Worker without going through Access (a misconfigured route, a direct hit)
 * gets nothing. `Cf-Access-Authenticated-User-Email` is never read: a plain
 * header proves nothing.
 *
 * Fail closed: no team domain, no AUD or no ADMIN_EMAILS configured means "admin disabled".
 */

export interface AccessConfig {
  /** `<team>.cloudflareaccess.com` */
  teamDomain: string;
  /** The Access application's AUD tag. */
  aud: string;
  /** Lower-case allowlist, never empty: an identity without a matching `email` claim is refused. */
  emails: string[];
}

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
}

const TEAM_DOMAIN = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const CERTS_TTL_MS = 10 * 60 * 1000;
const REFETCH_MIN_MS = 60 * 1000;
const CLOCK_SKEW_S = 30;

export function accessConfig(env: AccessEnv): AccessConfig | null {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  const aud = (env.ACCESS_AUD ?? "").trim();
  if (!aud || !TEAM_DOMAIN.test(teamDomain)) return null;
  const emails = (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  // Empty allowlist would admit any Access identity (service tokens carry no email): disabled instead.
  if (emails.length === 0) return null;
  return { teamDomain, aud, emails };
}

interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
}

let lastAttempt: { teamDomain: string; at: number } | null = null;
let keyCache: { teamDomain: string; at: number; keys: Map<string, CryptoKey> } | null = null;

export function resetAccessKeyCache(): void {
  keyCache = null;
  lastAttempt = null;
}

async function loadKeys(teamDomain: string, now: number): Promise<Map<string, CryptoKey>> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("certs unavailable");
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (jwk.kty !== "RSA" || !jwk.kid || !jwk.n || !jwk.e) continue;
    keys.set(
      jwk.kid,
      await crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
  }
  keyCache = { teamDomain, at: now, keys };
  return keys;
}

async function keyFor(teamDomain: string, kid: string, now: number): Promise<CryptoKey | null> {
  const fresh = keyCache && keyCache.teamDomain === teamDomain && now - keyCache.at < CERTS_TTL_MS;
  if (fresh && keyCache!.keys.has(kid)) return keyCache!.keys.get(kid)!;
  // Unknown kid (a rotation) or an expired cache: refetch, but never more than
  // once a minute, and failed attempts count too: a flood of bad tokens or a
  // down certs endpoint must not turn into a flood of fetches.
  if (lastAttempt && lastAttempt.teamDomain === teamDomain && now - lastAttempt.at < REFETCH_MIN_MS) {
    return null;
  }
  lastAttempt = { teamDomain, at: now };
  return (await loadKeys(teamDomain, now)).get(kid) ?? null;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(part: string): Record<string, unknown> {
  const v: unknown = JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("not an object");
  return v as Record<string, unknown>;
}

export type AccessResult = { ok: true; email: string | null } | { ok: false };

/** Any problem, including a network error fetching the keys, is `{ ok: false }`. */
export async function verifyAccessJwt(
  token: string | null,
  config: AccessConfig,
  now: number = Date.now(),
): Promise<AccessResult> {
  try {
    if (!token) return { ok: false };
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false };
    const [h, p, sig] = parts;
    const header = decodeJson(h);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return { ok: false };

    const key = await keyFor(config.teamDomain, header.kid, now);
    if (!key) return { ok: false };
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlToBytes(sig),
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!valid) return { ok: false };

    const claims = decodeJson(p);
    const nowS = Math.floor(now / 1000);
    if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S < nowS) return { ok: false };
    if (typeof claims.nbf === "number" && claims.nbf - CLOCK_SKEW_S > nowS) return { ok: false };
    if (claims.iss !== `https://${config.teamDomain}`) return { ok: false };
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(config.aud)) return { ok: false };

    const email = typeof claims.email === "string" ? claims.email.toLowerCase() : null;
    if (email === null || !config.emails.includes(email)) {
      return { ok: false };
    }
    return { ok: true, email };
  } catch {
    return { ok: false };
  }
}
