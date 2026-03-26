/**
 * Returns the UADP autodiscovery manifest for Astral Sentinel.
 */
export function getUadpManifest() {
  return {
    uadp_version: "1.0",
    service_name: "Astral Sentinel",
    service_type: "identity",
    base_url: "https://account.astral.app/v1",
    auth: {
      type: "webauthn",
      challenge_endpoint: "/auth/challenge",
      verify_endpoint: "/auth/verify",
    },
    pages: ["uadp:astral_profile"],
    ai_hints: {
      persona: "Sistema de identidad y cuenta del usuario de Astral",
      safety_rules: [
        "Nunca exponer tokens en claro",
        "Requerir biometric para operaciones write",
      ],
    },
  };
}
