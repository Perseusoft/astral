import { resolveSigSettings } from "./middleware/gateway-sig.js";

/**
 * Boot-time security posture warnings.
 *
 * The defaults stay permissive on purpose (installed desktops predate the
 * signature and the install credential), so the gateway cannot refuse to start
 * on them. It can make the posture impossible to miss in a production log.
 */
export function postureWarnings(env: Record<string, string | undefined>): string[] {
  const out: string[] = [];

  // Whatever NODE_ENV is: proof of possession says the caller holds an install's
  // key, not that it is Astral. Without the app signature it proves nothing
  // about the caller being an Astral build.
  if ((env.GATEWAY_INSTALL_POP ?? "").trim().toLowerCase() === "required") {
    let sigMode: string = "off";
    try {
      sigMode = resolveSigSettings(env).mode;
    } catch {
      // A malformed key list is reported (and refuses to boot) elsewhere.
    }
    if (sigMode !== "required") {
      out.push(
        "GATEWAY_INSTALL_POP=required without GATEWAY_SIG_MODE=required: proof of possession only shows " +
          "the caller holds an install key, not that it is an Astral build. " +
          "Set GATEWAY_API_KEYS and GATEWAY_SIG_MODE=required as well."
      );
    }
  }

  if (env.NODE_ENV !== "production") return out;

  let sig;
  try {
    sig = resolveSigSettings(env);
  } catch (e) {
    out.push(`${(e as Error).message}: the gateway will not start with it.`);
    sig = { keys: [], mode: "off" as const };
  }
  if (sig.keys.length === 0) {
    out.push(
      "GATEWAY_API_KEYS is unset: POST /v1/llm, /v1/chat, /v1/tts and every other gated route accept " +
        "requests that are not from an Astral build. Anyone who finds the URL is limited only by rate " +
        "limits and the quota."
    );
  } else if (sig.mode !== "required") {
    out.push(
      `GATEWAY_SIG_MODE=${sig.mode}: a request with no X-Gateway-Sig header is still served. ` +
        "Set GATEWAY_SIG_MODE=required once every supported desktop build signs."
    );
  }

  const mode = (env.GATEWAY_INSTALL_MODE ?? "optional").trim().toLowerCase();
  if (mode !== "required") {
    out.push(
      `GATEWAY_INSTALL_MODE=${mode}: paid paths accept requests with no install credential ` +
        "(device/IP keying only). Move to 'required' once every supported desktop build enrols."
    );
  }

  const pop = (env.GATEWAY_INSTALL_POP ?? "optional").trim().toLowerCase();
  if (pop !== "required") {
    out.push(
      `GATEWAY_INSTALL_POP=${pop}: installs enrolled without a public key keep working and ` +
        "enrolment does not need one. Set 'required' once every supported desktop build holds an install key."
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

/** Boot line for the app-signature settings. Throws on a malformed key list. */
export function sigBootLine(env: Record<string, string | undefined> = process.env): string {
  const sig = resolveSigSettings(env);
  if (sig.mode === "off") return "[sig] app signature OFF (no GATEWAY_API_KEYS) — gated routes accept unsigned requests";
  return `[sig] app signature ${sig.mode} · kids: ${sig.keys.map((k) => k.kid).join(",")}`;
}

export function logPostureWarnings(env: Record<string, string | undefined> = process.env): void {
  for (const w of postureWarnings(env)) {
    console.warn(`[security] WARNING: ${w}`);
  }
}
