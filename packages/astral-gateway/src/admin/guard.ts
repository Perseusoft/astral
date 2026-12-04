/**
 * The operator guard for the admin read routes: the same GATEWAY_ADMIN_TOKEN
 * scheme as /v1/install/revoke (X-Astral-Admin-Token or Bearer, constant time,
 * 404 while unset). Read per call so a test can flip it in-process.
 */

import { isAdminRequest } from "../install/credential.js";

export type AdminVerdict = "disabled" | "denied" | "ok";

/** GATEWAY_ADMIN_TOKEN is configured and long enough to be a credential. */
export function adminTokenConfigured(): boolean {
  return (process.env.GATEWAY_ADMIN_TOKEN ?? "").trim().length >= 32;
}

export function adminVerdict(request: Request): AdminVerdict {
  if (!adminTokenConfigured()) return "disabled";
  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((v, k) => { headers[k] = v; });
  return isAdminRequest(headers) ? "ok" : "denied";
}
