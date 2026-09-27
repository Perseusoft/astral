/**
 * Reading "who published this" out of a manifest's `provider` field.
 *
 * The field is a union (`UadpManifestSchema`): either an object with `name` and
 * `domain`, or a bare string from an older manifest. Only a complete identity —
 * a human name AND a checkable domain — can back an attribution header, so this
 * returns null rather than half an answer. Half an answer painted into chrome is
 * worse than none: it looks like the client verified something it did not.
 *
 * `logo_url` is deliberately not part of the result. It is a service-controlled
 * URL, and rendering it would fetch from the service on every panel — the same
 * beacon the font policy exists to prevent, on a shorter fuse, because a logo
 * loads on every render and a font loads once. The chrome shows text.
 */

export interface ProviderIdentity {
  /** Human-readable publisher name, as declared. */
  name: string;
  /** Bare host, lower-cased, no scheme, no path, no port. */
  domain: string;
}

/** Hostname shape: labels of letters/digits/hyphens, at least one dot, a TLD. */
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Normalise a declared domain to a bare host.
 *
 * Accepts what manifests actually contain (`https://x.dev/`, `X.Dev`, `x.dev`)
 * and rejects anything that is not a hostname — including an IP-looking string
 * with a port, credentials, or a path, none of which a reader can eyeball
 * against a URL bar.
 */
export function normalizeDomain(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.replace(/\/.*$/, '');
  if (value.includes('@') || value.includes(':')) return null;
  value = value.replace(/\.$/, '');
  return HOST.test(value) ? value : null;
}

/**
 * The publisher identity, or null when the manifest does not give a complete
 * one. A bare-string provider counts only when the string is itself a hostname,
 * in which case the host is both the name and the domain — that is honest: it
 * shows the reader exactly as much as the manifest committed to.
 */
export function providerIdentity(provider: unknown): ProviderIdentity | null {
  if (typeof provider === 'string') {
    const domain = normalizeDomain(provider);
    return domain ? { name: domain, domain } : null;
  }
  if (!provider || typeof provider !== 'object') return null;
  const record = provider as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const rawDomain = typeof record.domain === 'string' ? record.domain : '';
  const domain = normalizeDomain(rawDomain);
  if (!name || !domain) return null;
  // A name long enough to be a paragraph is a name long enough to hide a
  // sentence in; the header has one line and the reader needs the domain in it.
  return { name: name.slice(0, 64), domain };
}
