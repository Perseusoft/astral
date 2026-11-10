/**
 * The one way the desktop frontend calls a gated gateway route (astral-gw/2).
 *
 * The body is serialised ONCE by the caller into a string; that same string is
 * handed to `gateway_auth_headers` (which signs its SHA-256) and to `fetch`, so
 * the signed bytes and the sent bytes cannot differ. Outside Tauri, or when the
 * backend cannot produce headers, the request goes out unsigned and the
 * gateway's own answer reaches the caller.
 *
 * 401 handling, at most ONE retry per request:
 *  - bad_signature / clock_skew  -> record the server clock, re-sign, retry
 *  - install_required|install_invalid with retry "enrol" -> drop the token,
 *    re-sign (the backend enrols again), retry
 *  - retry "never" -> mark revoked, no retry, the caller gets the response and
 *    shows the gateway's own message
 * The 401 body is read from a clone, so the caller can still read it.
 */
import { gatewayAuthClock, gatewayAuthHeaders, gatewayAuthInvalidate } from './commands';
import { isTauri } from './platform';

function inTauri(): boolean {
  try {
    return typeof window !== 'undefined' && isTauri();
  } catch {
    return false;
  }
}

async function authHeaders(method: string, url: string, body: string): Promise<Record<string, string>> {
  if (!inTauri()) return {};
  try {
    const u = new URL(url);
    return (await gatewayAuthHeaders(method, u.pathname + u.search, body)) ?? {};
  } catch {
    // Free tier unavailable or enrolment refused: send unsigned and let the
    // gateway answer. BYOK flows never come through here.
    return {};
  }
}

interface Refusal {
  error?: string;
  reason?: string;
  retry?: string;
  server_time?: number;
}

async function readRefusal(res: Response): Promise<Refusal | null> {
  try {
    const j = await res.clone().json();
    return j && typeof j === 'object' ? (j as Refusal) : null;
  } catch {
    return null;
  }
}

/** True when the refusal was handled and the request should be re-signed and retried once. */
async function handleRefusal(r: Refusal): Promise<boolean> {
  try {
    if (r.error === 'bad_signature' && r.reason === 'clock_skew' && typeof r.server_time === 'number') {
      await gatewayAuthClock(r.server_time);
      return true;
    }
    if ((r.error === 'install_required' || r.error === 'install_invalid') && r.retry === 'enrol') {
      return (await gatewayAuthInvalidate('enrol')) === true;
    }
    if ((r.error === 'install_required' || r.error === 'install_invalid') && r.retry === 'never') {
      await gatewayAuthInvalidate('never');
    }
  } catch {
    // The backend could not act on it; hand the 401 back as is.
  }
  return false;
}

/** `url` is the absolute gateway URL. `init.body`, when present, must be a string. */
export async function gatewayFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  if (init.body != null && typeof init.body !== 'string') {
    throw new TypeError('gatewayFetch: body must be a string so the signed bytes are the sent bytes');
  }
  const body = typeof init.body === 'string' ? init.body : '';

  const send = async (): Promise<Response> => {
    const headers = new Headers(init.headers);
    for (const [k, v] of Object.entries(await authHeaders(method, url, body))) headers.set(k, v);
    return fetch(url, { ...init, headers });
  };

  const res = await send();
  if (res.status !== 401) return res;
  const refusal = await readRefusal(res);
  if (refusal && inTauri() && (await handleRefusal(refusal))) return send();
  return res;
}
