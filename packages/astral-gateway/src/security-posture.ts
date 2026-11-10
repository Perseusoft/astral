/**
 * Boot-time security posture warnings.
 *
 * The defaults stay permissive on purpose (installed desktops predate the
 * signature and the install credential), so the gateway cannot refuse to start
 * on them. It can make the posture impossible to miss in a production log.
 */
export function postureWarnings(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];

  const key = env.GATEWAY_API_KEY ?? "";
  if (key.length < 32) {
    out.push(
      "GATEWAY_API_KEY is unset: /v1/llm, /v1/tts and the other signed routes accept unsigned requests. " +
        "Anyone who finds the URL is limited only by rate limits and the quota."
    );
  }

  const mode = (env.GATEWAY_INSTALL_MODE ?? "optional").trim().toLowerCase();
  if (mode !== "required") {
    out.push(
      `GATEWAY_INSTALL_MODE=${mode}: paid paths accept requests with no install credential ` +
        "(device/IP keying only). Move to 'required' once every supported desktop build enrols."
    );
  }

  if (env.JWT_REQUIRE_ISS_AUD !== "true") {
    out.push(
      "JWT_REQUIRE_ISS_AUD is off: tokens without iss/aud claims are still accepted. " +
        "Turn it on once every token in circulation carries them."
    );
  }

  if ((env.GATEWAY_BROWSER_FALLBACK ?? "true").toLowerCase() !== "false") {
    out.push(
      "GATEWAY_BROWSER_FALLBACK is on: Chromium renders caller-named pages inside this container. " +
        "Prefer a separate container, or set GATEWAY_BROWSER_FALLBACK=false."
    );
  }
  return out;
}

export function logPostureWarnings(env: Record<string, string | undefined> = process.env): void {
  for (const w of postureWarnings(env)) {
    console.warn(`[security] WARNING: ${w}`);
  }
}
