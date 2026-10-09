/**
 * The shared derivation cache, as the desktop uses it — and, more to the
 * point, as the desktop declines to use it.
 *
 * `read-agentic` runs prism on this machine: the user's own address, the
 * user's language, the page never leaves the device. That stays, and it stays
 * the fallback for everything below. What it cannot do is share — two users
 * opening the same link each fetch and each derive it — so the gateway now
 * runs the same prism once, behind `POST /v1/prism/refract`, and this module
 * asks it FIRST.
 *
 * Three things keep "first" from becoming "worse":
 *
 *   1. A URL that is itself a secret never leaves the device. `prism_shareable`
 *      is the same Rust rule the service applies (`prism::cache::shareable_url`),
 *      asked here before any request is made.
 *   2. Every failure is `null`. A gateway that is unreachable, a service that is
 *      not deployed, a cache that is down, a site that blocks datacentre
 *      addresses, a page the service could only call the floor — all `null`,
 *      all in bounded time, and `null` means exactly one thing to the caller:
 *      run the local path.
 *   3. What comes back says what it is. The object carries `derived.by:
 *      "gateway"` and the retrieval time, so the badge can show the age of a
 *      copy that may have been made for someone else (Flexibility §24.8).
 */

/** Mirrors `prism_service::Outcome` and the gateway's `PrismOutcome`. */
export type PrismOutcome =
  | { ok: true; cached: boolean; age_s: number; object: Record<string, unknown> }
  | { ok: false; reason: string; detail?: string };

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** How this attempt ended, for the status line and the dev console. */
export type RemoteStatus =
  | 'hit'
  | 'derived'
  | 'floor'
  | 'kept_local' // the URL is personal; nothing was sent
  | 'refused' // the service answered ok:false
  | 'unreachable';

export interface RemoteResult {
  status: RemoteStatus;
  object: Record<string, unknown> | null;
  detail?: string;
}

/**
 * Longer than the service's own 8 s fetch budget by a margin, and no more: a
 * desktop waiting here is a desktop not yet fetching for itself.
 */
export const REMOTE_TIMEOUT_MS = 10_000;

export interface RemoteOptions {
  gatewayUrl: string;
  language: string;
  /** `prism_shareable` via Tauri; `null` when invoke is unavailable (playground). */
  shareable: ((url: string) => Promise<boolean>) | null;
  signHeaders: () => Promise<Record<string, string>>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export async function refractViaGateway(url: string, opts: RemoteOptions): Promise<RemoteResult> {
  if (opts.shareable) {
    let shareable = false;
    try {
      shareable = await opts.shareable(url);
    } catch {
      shareable = false;
    }
    if (!shareable) return { status: 'kept_local', object: null };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  let outcome: PrismOutcome;
  try {
    const res = await fetchImpl(`${opts.gatewayUrl.replace(/\/+$/, '')}/v1/prism/refract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await opts.signHeaders()) },
      body: JSON.stringify({ url, language: opts.language }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? REMOTE_TIMEOUT_MS),
    });
    if (!res.ok) return { status: 'unreachable', object: null, detail: `HTTP ${res.status}` };
    outcome = (await res.json()) as PrismOutcome;
  } catch (e) {
    return { status: 'unreachable', object: null, detail: (e as Error)?.message };
  }

  if (!outcome || typeof outcome !== 'object' || typeof outcome.ok !== 'boolean') {
    return { status: 'unreachable', object: null, detail: 'unreadable answer' };
  }
  if (!outcome.ok) return { status: 'refused', object: null, detail: `${outcome.reason}: ${outcome.detail ?? ''}` };

  const object = outcome.object;
  const mark = object?.derived as { by?: unknown } | undefined;
  // An object without the gateway's own mark is not something this route can
  // have made; whatever it is, it is not rendered as a derivation.
  if (!object || typeof object !== 'object' || mark?.by !== 'gateway') {
    return { status: 'unreachable', object: null, detail: 'answer is not a gateway derivation' };
  }
  // The floor from a datacentre address is often a bot wall; the device may
  // read the real page. Same rule the local path applies to its own floor.
  if (object.uadp_type === 'uadp:web_page') return { status: 'floor', object: null };

  return { status: outcome.cached ? 'hit' : 'derived', object };
}
