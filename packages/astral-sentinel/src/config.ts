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
