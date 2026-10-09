/**
 * The gateway's side of `crates/prism-service`.
 *
 * Prism — the HTML → UADP transformer — is Rust, and it stays Rust: the SSRF
 * guard it fetches through (`uadp_client::browse`) is the one the desktop and
 * the phones share, its parallelism is `rayon`, and the gateway reimplementing
 * either in TypeScript would be a second copy of a thing that must have one.
 * So the gateway does not derive. It forwards one request to the service next
 * to it on the compose network and returns the answer as it came.
 *
 * What the gateway contributes is everything a public surface needs and the
 * service does not have: the signature check, the per-IP rate limit, CORS,
 * and — below — the promise that this route can never make a user wait on a
 * server that is not there. A missing `PRISM_SERVICE_URL`, a refused
 * connection, a timeout: every one of them is `{ ok: false, reason:
 * "unavailable" }` in a bounded time, and the desktop reads every `ok: false`
 * as "do it on the device", which is the path that worked before this existed.
 */

import { config } from "../config.js";

/** The wire shape, shared with `prism_service::Outcome` and the desktop. */
export type PrismOutcome =
  | { ok: true; cached: boolean; age_s: number; object: Record<string, unknown> }
  | { ok: false; reason: "personal" | "blocked" | "fetch_failed" | "busy" | "unavailable"; detail: string };

/**
 * The service fetches for up to 8 s; this leaves it a margin and no more. A
 * desktop waiting here is a desktop not yet fetching for itself.
 */
export const PRISM_TIMEOUT_MS = 10_000;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export async function refractViaPrismService(
  url: string,
  language: string | undefined,
  opts: { fetchImpl?: FetchLike; serviceUrl?: string; timeoutMs?: number } = {}
): Promise<PrismOutcome> {
  const base = (opts.serviceUrl ?? config.prismServiceUrl).replace(/\/+$/, "");
  if (!base) {
    return { ok: false, reason: "unavailable", detail: "PRISM_SERVICE_URL is not set on this gateway" };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${base}/refract`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(language ? { url, language } : { url }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? PRISM_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, reason: "unavailable", detail: `prism-service answered HTTP ${res.status}` };
    }
    const body = (await res.json()) as PrismOutcome;
    if (typeof body !== "object" || body === null || typeof (body as { ok?: unknown }).ok !== "boolean") {
      return { ok: false, reason: "unavailable", detail: "prism-service answered an unreadable body" };
    }
    return body;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: "unavailable", detail: `prism-service unreachable: ${message}` };
  }
}
