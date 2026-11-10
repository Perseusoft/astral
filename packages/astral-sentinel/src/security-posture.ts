/**
 * Boot-time security posture warnings. Defaults stay permissive on purpose, so
 * Sentinel does not refuse to start; it makes the posture visible in the log.
 */
export function postureWarnings(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];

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

export function logPostureWarnings(env: Record<string, string | undefined> = process.env): void {
  for (const w of postureWarnings(env)) {
    console.warn(`[security] WARNING: ${w}`);
  }
}
