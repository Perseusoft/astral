/**
 * Auto-share origin rules (#162): the client-side twin of `autoshare.rs`
 * `parse_origin` / `is_local`. Rust checks again on save; this only lets the
 * UI reject and explain early. A reason is an i18n key suffix, not prose.
 */

export const AUTO_SHARE_MAX_RULES = 20;

export type AutoShareOriginResult =
  | { ok: true; origin: string; local: boolean }
  | { ok: false; reason: 'empty' | 'wildcard' | 'invalid' | 'scheme' | 'bare' };

/** `localhost`, `*.localhost` and `127.0.0.1` are this machine. */
export function isLocalHostname(hostname: string): boolean {
  const h = hostname.replace(/\.$/, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1';
}

/** A typed origin as the exact `scheme://host[:port]` Rust will store, or the reason it is refused. */
export function parseAutoShareOrigin(raw: string): AutoShareOriginResult {
  const text = raw.trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (text.includes('*')) return { ok: false, reason: 'wildcard' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (!url.hostname || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    return { ok: false, reason: 'bare' };
  }
  // `https://x.test/?` and `…/#` leave an empty query or fragment that `URL` hides; the raw text still has it.
  if (/[?#]/.test(text)) return { ok: false, reason: 'bare' };
  return { ok: true, origin: url.origin, local: isLocalHostname(url.hostname) };
}
