import { resolveSigSettings } from "./middleware/app-sig.js";

/**
 * Boot-time security posture warnings. Defaults stay permissive on purpose, so
 * Sentinel does not refuse to start; it makes the posture visible in the log.
 */
export function postureWarnings(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];

  let sig;
  try {
    sig = resolveSigSettings(env);
  } catch (e) {
    out.push(`${(e as Error).message}: Sentinel will not start with it.`);
    sig = { keys: [], mode: "off" as const };
  }
  if (sig.keys.length === 0) {
    out.push(
      "SENTINEL_APP_KEYS is unset: POST /v1/auth/register, /challenge and /verify accept requests that " +
        "are not from an Astral build. Anyone who finds the URL can create accounts and challenges."
    );
  } else if (sig.mode !== "required") {
    out.push(
      `SENTINEL_SIG_MODE=${sig.mode}: a request with no X-Gateway-Sig header is still served. ` +
        "Set SENTINEL_SIG_MODE=required once every supported desktop build signs."
    );
  }

  if (env.JWT_REQUIRE_ISS_AUD !== "true") {
    out.push(
      "JWT_REQUIRE_ISS_AUD is off: tokens without iss/aud claims are still accepted. " +
        "Turn it on once every token in circulation carries them."
    );
  }
  if (env.SENTINEL_STRICT_REGISTRATION !== "true") {
    out.push(
      "SENTINEL_STRICT_REGISTRATION is off: /auth/register accepts a passkey without full attestation verification, " +
        "so anyone can register an account with a self-made key."
    );
  }
  return out;
}

/** Boot line for the app-signature settings. Throws on a malformed key list. */
export function sigBootLine(env: Record<string, string | undefined> = process.env): string {
  const sig = resolveSigSettings(env);
  if (sig.mode === "off") return "[sig] app signature OFF (no SENTINEL_APP_KEYS) — auth routes accept unsigned requests";
  return `[sig] app signature ${sig.mode} · kids: ${sig.keys.map((k) => k.kid).join(",")}`;
}

export function logPostureWarnings(env: Record<string, string | undefined> = process.env): void {
  for (const w of postureWarnings(env)) {
    console.warn(`[security] WARNING: ${w}`);
  }
}
