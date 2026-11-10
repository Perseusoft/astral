/** Sentinel configuration loaded from environment variables. */

// Published in packages/astral-gateway/.env.example and repo docs as the
// example value. Anyone can read it, so it must never be accepted as a
// real secret — accepting it would let an attacker forge JWTs at will.
const PLACEHOLDER_JWT_SECRET = "dev-secret-change-in-production-minimum-32-chars!!";

const jwtSecretEnv = process.env.JWT_SECRET;

if (!jwtSecretEnv || jwtSecretEnv.length < 32) {
  throw new Error("JWT_SECRET must be set and be at least 32 characters");
}

if (jwtSecretEnv === PLACEHOLDER_JWT_SECRET) {
  throw new Error(
    "JWT_SECRET is set to the published placeholder value from .env.example. Generate a real secret: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
  );
}

/** Validated JWT secret as a plain string (e.g. for logging length checks, tests). */
export const jwtSecretString = jwtSecretEnv;

/** Validated JWT secret, encoded for use with `jose`. Single source of truth — shared by
 * the auth middleware and the auth routes so no `??` fallback can silently reintroduce a
 * dev secret in production. */
export const JWT_SECRET = new TextEncoder().encode(jwtSecretEnv);

/** JWT issuer/audience stamped on every token Sentinel issues. */
export const JWT_ISSUER = process.env.JWT_ISSUER ?? "astral-sentinel";
export const JWT_AUDIENCE = process.env.JWT_AUDIENCE ?? "astral";

/**
 * When true, tokens without matching `iss`/`aud` are rejected. Default off so
 * tokens issued before these claims existed (1 h TTL) keep working. When a
 * token DOES carry `iss`/`aud` they are always verified.
 */
export const JWT_REQUIRE_ISS_AUD = process.env.JWT_REQUIRE_ISS_AUD === "true";

/** Default origin matches the gateway's GATEWAY_ALLOWED_ORIGINS default (the desktop dev server). */
const DEFAULT_ALLOWED_ORIGINS = "http://localhost:1420";

/**
 * CORS allowlist. Tauri webviews send `tauri://localhost` /
 * `http(s)://tauri.localhost`; those are always allowed.
 */
export const ALLOWED_ORIGINS: string[] = [
  ...(process.env.SENTINEL_ALLOWED_ORIGINS ?? DEFAULT_ALLOWED_ORIGINS)
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

/** Server-wide request body cap in bytes (default 1 MB). */
export const MAX_BODY_BYTES = parseInt(process.env.SENTINEL_MAX_BODY_BYTES ?? "1048576", 10);

/** Per-user cap on stored history rows; oldest rows are pruned past it. */
export const MAX_HISTORY_ROWS = parseInt(process.env.SENTINEL_MAX_HISTORY_ROWS ?? "5000", 10);

/** Require full WebAuthn attestation verification on /auth/register. Default off. */
export const STRICT_REGISTRATION = process.env.SENTINEL_STRICT_REGISTRATION === "true";

/** WebAuthn relying-party settings (shared by /auth routes). */
export const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? "localhost";
export const WEBAUTHN_ORIGIN = process.env.WEBAUTHN_ORIGIN ?? "http://localhost:1420";

/**
 * Max pending (unused, unexpired) WebAuthn challenges per client key. At the
 * cap a client evicts its own oldest challenge, never another client's.
 */
export const MAX_CHALLENGES_PER_CLIENT = parsePositiveInt(
  process.env.SENTINEL_MAX_CHALLENGES_PER_CLIENT,
  5
);

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
