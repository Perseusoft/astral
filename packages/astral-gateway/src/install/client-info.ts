/**
 * What an install tells the gateway about itself: app version and OS family.
 * Nothing else is kept (no OS version, no user agent): the operator wants to know
 * which builds are alive, not who runs them.
 *
 * Two carriers, both optional and both validated; anything invalid is ignored:
 *   - the enrol body's `client` string, `astral-desktop/<version> <os>`
 *   - the `X-Astral-App: <version> <os>` header on enrol and refresh
 */

export const APP_HEADER = "x-astral-app";
export const OS_FAMILIES = ["macos", "windows", "linux"] as const;
export type OsFamily = (typeof OS_FAMILIES)[number];

export interface ClientInfo {
  appVersion: string | null;
  os: OsFamily | null;
}

const VERSION_RE = /^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]{1,20})?$/;

export function validVersion(v: unknown): string | null {
  return typeof v === "string" && v.length <= 32 && VERSION_RE.test(v) ? v : null;
}

export function validOs(v: unknown): OsFamily | null {
  return typeof v === "string" && (OS_FAMILIES as readonly string[]).includes(v) ? (v as OsFamily) : null;
}

/** `X-Astral-App: 0.2.13 macos`. Each half is validated on its own. */
export function parseAppHeader(value: string | null | undefined): ClientInfo {
  const parts = (value ?? "").trim().split(/\s+/);
  if (parts.length !== 2) return { appVersion: null, os: null };
  return { appVersion: validVersion(parts[0]), os: validOs(parts[1]) };
}

/** `astral-desktop/0.2.13 macos`, the enrol body's self-reported client string. */
export function parseClientString(client: string | null | undefined): ClientInfo {
  const m = /^astral-desktop\/(\S+) (\S+)$/.exec((client ?? "").trim());
  return m ? { appVersion: validVersion(m[1]), os: validOs(m[2]) } : { appVersion: null, os: null };
}

/** The header wins over the body string, field by field. */
export function clientInfoOf(headerValue: string | null | undefined, client?: string): ClientInfo {
  const h = parseAppHeader(headerValue);
  const c = parseClientString(client);
  return { appVersion: h.appVersion ?? c.appVersion, os: h.os ?? c.os };
}
