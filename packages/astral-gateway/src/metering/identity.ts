/**
 * Caller identification for the free-tier quota.
 *
 * Contract with the desktop client:
 *   X-Astral-Device-Id: <uuid v4>
 *
 * A device id is a *fairness* signal, not a security one — anyone can mint a
 * fresh UUID. The monthly budget ceiling is the thing that actually protects
 * the operator's wallet; the device counter only stops one honest client from
 * eating the month on its own.
 *
 * Because it is forgeable, a MISSING or MALFORMED header must never be the
 * cheap path. When we cannot read a valid device id we fall back to the same
 * IP key the rate limiter uses, so stripping the header buys an attacker
 * nothing (and in fact makes them share one bucket with every other
 * header-less caller from that IP).
 *
 * No config import here — kept pure so it is unit-testable.
 */

/** RFC 4122 version-4 UUID, case-insensitive. */
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DEVICE_ID_HEADER = "x-astral-device-id";

export type DeviceKeyKind = "install" | "device" | "anonymous";

export interface DeviceKey {
  /** Storage key for `device_usage.device_key`. */
  key: string;
  /**
   * `install` when a gateway-issued credential was presented and accepted,
   * `device` when only a well-formed UUID v4 device header was, else
   * `anonymous`.
   */
  kind: DeviceKeyKind;
}

/**
 * Client IP, taking the LAST entry of x-forwarded-for (the hop closest to us)
 * so a client-controlled first entry cannot spoof the key. Mirrors the logic in
 * middleware/rate-limit.ts on purpose — the two must agree, otherwise a caller
 * could be rate-limited under one identity and quota'd under another.
 */
export function clientIp(
  headers: Record<string, string | undefined>,
  fallback: string
): string {
  const forwarded = headers["x-forwarded-for"];
  const fromForwarded = forwarded ? forwarded.split(",").pop()?.trim() : undefined;
  return normalizeIp(fromForwarded || headers["x-real-ip"] || fallback);
}

/**
 * Bucket IPv6 addresses by their /64 prefix: a single host routinely owns a
 * whole /64, and keying on the full address would let it mint unlimited
 * rate-limit and quota identities. IPv4 and IPv4-mapped addresses pass
 * through unchanged. Anything that does not parse is returned as-is.
 */
export function normalizeIp(ip: string): string {
  if (!ip.includes(":") || ip.toLowerCase().startsWith("::ffff:")) return ip;
  const bare = ip.replace(/^\[|\]$/g, "").split("%")[0]!;
  if (!/^[0-9a-fA-F:]+$/.test(bare)) return ip;
  const halves = bare.split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves[1] ? halves[1].split(":") : [];
  const groups =
    halves.length === 2
      ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail]
      : head;
  if (groups.length !== 8) return ip;
  return (
    groups
      .slice(0, 4)
      .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
      .join(":") + "::/64"
  );
}

/**
 * Resolve the quota key for a request.
 *
 * @param headers  Lower-cased request headers.
 * @param fallback Host to use when no proxy headers are present.
 */
export function resolveDeviceKey(
  headers: Record<string, string | undefined>,
  fallback: string
): DeviceKey {
  const raw = headers[DEVICE_ID_HEADER]?.trim();
  if (raw && UUID_V4.test(raw)) {
    return { key: `dev:${raw.toLowerCase()}`, kind: "device" };
  }
  return { key: `ip:${clientIp(headers, fallback)}`, kind: "anonymous" };
}

/**
 * Resolve the quota key, preferring an install the gateway itself enrolled.
 *
 * Order of preference, and why:
 *   1. `inst:<uuid>` — the install credential. The gateway issued it, the
 *      registry can revoke it, and it cannot be minted by editing a header.
 *      This is the only one of the three that is attributable.
 *   2. `dev:<uuid>`  — the legacy device header. Kept so a client that predates
 *      install support still gets its own bucket rather than sharing an IP's.
 *   3. `ip:<addr>`   — nothing usable was presented.
 *
 * `installId` is passed in already verified (signature, expiry, and the registry
 * check for revocation) — this function does no trusting of its own.
 */
export function resolveQuotaKey(
  headers: Record<string, string | undefined>,
  fallback: string,
  installId?: string
): DeviceKey {
  if (installId) return { key: installQuotaKey(installId), kind: "install" };
  return resolveDeviceKey(headers, fallback);
}

/** Daily-allowance key for an enrolled install. */
export function installQuotaKey(installId: string): string {
  return `inst:${installId.toLowerCase()}`;
}

/**
 * Daily-allowance key for an IP, charged IN ADDITION to the install's own.
 *
 * Deliberately a different prefix from the `ip:` fallback above. If both used
 * `ip:`, a caller with no device header would be charged twice to one counter
 * and would silently get half the allowance it was promised.
 */
export function ipDailyKey(ip: string): string {
  return `ipd:${ip}`;
}

/** Per-IP enrolment counter — how many new installs one address may mint a day. */
export function enrolIpKey(ip: string): string {
  return `enrol:ip:${ip}`;
}

/** Gateway-wide enrolment counter, so the install population cannot explode. */
export const ENROL_GLOBAL_KEY = "enrol:global";

/** Normalise an Elysia/Fetch `Request` into the lower-cased header bag. */
export function headerBag(request: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  request.headers.forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}
