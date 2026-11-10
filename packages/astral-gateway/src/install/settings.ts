/**
 * Install-credential policy, read from the environment.
 *
 * ── What an install credential is, and what it is not ────────────────────
 *
 * The gateway spends real money on the operator's provider keys. Until now the
 * only thing standing in front of that was rate (per IP per minute), a counter
 * keyed on a header the caller sets (`X-Astral-Device-Id`), and the monthly
 * dollar ceiling. Nothing identified the caller, so no abuse could be isolated
 * and none of it could be cut off short of lowering the ceiling for everybody.
 *
 * An install credential fixes exactly that one thing: it makes every paid call
 * attributable to an install **the gateway itself issued a credential to**, and
 * therefore revocable. It is NOT proof that the caller is Astral. It cannot be:
 * anything we could ship inside the Tauri binary to prove "I am Astral" ships
 * to every user and to every attacker who downloads the app. So we do not try.
 * Enrolment is open — rate-limited and recorded, but open — and the honest
 * summary is below in `GATEWAY_ENROLL_PER_IP_DAY`.
 *
 * ── Why these values are read per call rather than frozen at import ──────
 *
 * `config.ts` snapshots the environment once at module evaluation, which is
 * right for a provider chain but wrong for a posture an operator flips during a
 * staged rollout — and, more practically, it makes the three modes untestable
 * in a single process. `resolveInstallSettings(env)` takes the environment as an
 * argument for the same reason `openapi/reference.ts` does: a refusal no test
 * can reach is a refusal nobody will notice breaking.
 *
 * Boot still validates: `index.ts` logs `installBootLine()`, which resolves and
 * therefore throws on a malformed value before the server accepts a request.
 */

/** How hard the gateway insists on an install credential for paid paths. */
export type InstallMode =
  /** Ignore the credential entirely. Pre-change behaviour, for local dev. */
  | "off"
  /**
   * Default. A valid credential is honoured and metered to its install; an
   * ABSENT one falls back to the device/IP keying that shipped before this
   * change, so a client that predates install support keeps working. A PRESENT
   * but unacceptable one is still refused — tolerating a forgery would make the
   * whole mechanism decorative.
   */
  | "optional"
  /** Paid paths refuse anything without a valid credential. */
  | "required";

/**
 * Whether a paid call must prove it holds the install's private key.
 *
 * `optional`: an install that enrolled a public key MUST still present a valid
 * `X-Astral-Install-Sig` (a keyed install is never tolerated without proof);
 * installs enrolled before keys existed pass as before. `required`: enrolment
 * without a `public_key` is refused and every paid call needs a valid proof.
 */
export type InstallPop = "optional" | "required";

export interface InstallSettings {
  mode: InstallMode;
  pop: InstallPop;
  /** Lifetime of an issued token, in seconds. */
  ttlSeconds: number;
  /** Clients should refresh once past this age; 80% of the TTL. */
  renewAfterSeconds: number;
  /** New installs one IP may mint per UTC day. 0 disables enrolment entirely. */
  enrollPerIpDay: number;
  /** New installs the whole gateway will mint per UTC day. 0 disables. */
  enrollGlobalDay: number;
  /** Operator token for the admin routes. Empty means they are not mounted. */
  adminToken: string;
}

const MODES: ReadonlySet<string> = new Set(["off", "optional", "required"]);

function intFrom(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  min: number
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = parseInt(raw, 10);
  if (isNaN(value) || value < min) {
    throw new Error(`${name} must be an integer >= ${min}`);
  }
  return value;
}

export function resolveInstallSettings(
  env: Record<string, string | undefined>
): InstallSettings {
  const rawMode = (env.GATEWAY_INSTALL_MODE ?? "optional").trim().toLowerCase();
  if (!MODES.has(rawMode)) {
    throw new Error(
      `GATEWAY_INSTALL_MODE must be one of off|optional|required (got "${rawMode}")`
    );
  }

  const rawPop = (env.GATEWAY_INSTALL_POP ?? "optional").trim().toLowerCase();
  if (rawPop !== "optional" && rawPop !== "required") {
    throw new Error(`GATEWAY_INSTALL_POP must be one of optional|required (got "${rawPop}")`);
  }

  // Credentials are ignored in `off`, so no call could ever present a valid
  // proof: every paid call would be refused and clients would re-enrol in a loop.
  if (rawMode === "off" && rawPop === "required") {
    throw new Error(
      "GATEWAY_INSTALL_MODE=off cannot be combined with GATEWAY_INSTALL_POP=required: " +
        "the credential is ignored, so every paid call would be refused. " +
        "Use GATEWAY_INSTALL_MODE=optional|required, or unset GATEWAY_INSTALL_POP."
    );
  }

  const ttlDays = intFrom(env, "GATEWAY_INSTALL_TTL_DAYS", 30, 1);
  const ttlSeconds = ttlDays * 86_400;

  const adminToken = (env.GATEWAY_ADMIN_TOKEN ?? "").trim();
  if (adminToken && adminToken.length < 32) {
    throw new Error("GATEWAY_ADMIN_TOKEN, when set, must be at least 32 characters");
  }

  return {
    mode: rawMode as InstallMode,
    pop: rawPop as InstallPop,
    ttlSeconds,
    // 80% of the lifetime. A client that refreshes here has a fifth of the TTL
    // of slack before anything breaks, which is what makes the refresh path
    // survive a laptop that was closed for a fortnight.
    renewAfterSeconds: Math.floor(ttlSeconds * 0.8),
    enrollPerIpDay: intFrom(env, "GATEWAY_ENROLL_PER_IP_DAY", 5, 0),
    enrollGlobalDay: intFrom(env, "GATEWAY_ENROLL_GLOBAL_DAY", 500, 0),
    adminToken,
  };
}

/** The live posture. Resolved per call so a test can flip the mode in-process. */
export function installSettings(): InstallSettings {
  return resolveInstallSettings(process.env);
}

/** One line for the boot banner, so the posture is visible in the log. */
export function installBootLine(settings: InstallSettings = installSettings()): string {
  const admin = settings.adminToken
    ? "admin routes on"
    : "admin routes off (use scripts/install-admin.ts)";
  const enrol =
    `enrol ${settings.enrollPerIpDay}/ip/day, ${settings.enrollGlobalDay}/day global, ` +
    `proof of possession ${settings.pop}`;

  switch (settings.mode) {
    case "off":
      return `[install] credentials IGNORED (GATEWAY_INSTALL_MODE=off) — paid paths are anonymous · ${admin}`;
    case "optional":
      return (
        `[install] credentials optional — a valid one is metered to its install, an absent one ` +
        `falls back to device/IP, a forged one is refused · ${enrol} · ${admin}`
      );
    case "required":
      return `[install] credentials REQUIRED on paid paths · ${enrol} · ${admin}`;
  }
}
