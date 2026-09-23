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

export type DeviceKeyKind = "device" | "anonymous";

export interface DeviceKey {
  /** Storage key for `device_usage.device_key`. */
  key: string;
  /** `device` when a well-formed UUID v4 was supplied, else `anonymous`. */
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
  return fromForwarded || headers["x-real-ip"] || fallback;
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

/** Normalise an Elysia/Fetch `Request` into the lower-cased header bag. */
export function headerBag(request: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  request.headers.forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}
