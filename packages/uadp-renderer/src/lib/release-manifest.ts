/**
 * Release-manifest resolution for `uadp:download` objects.
 *
 * The download objects deliberately carry **no version and no URL**. They carry
 * `ext.astral.resolve = { manifest_url, asset_key, url }`, and the client is
 * expected to fetch the manifest and build the installer URL itself:
 *
 *   installer = `${base_url}/${assets[asset_key]}`
 *
 * That indirection is the point: an object that cannot name a version can never
 * advertise a stale one. So this module is the *only* place a version string may
 * come from, and there is no default, no bundled constant, and no "last known"
 * value to fall back on. When the fetch fails the row renders without a
 * version — never with a guess.
 *
 * One request per manifest URL, shared by every row that names it.
 */

export interface ReleaseManifest {
  version: string;
  date?: string;
  notes?: string;
  base_url: string;
  assets: Record<string, string>;
}

/** Why a resolution failed — maps 1:1 to a translated message in the UI. */
export type ReleaseManifestErrorReason = 'network' | 'http' | 'malformed' | 'timeout';

export class ReleaseManifestError extends Error {
  readonly reason: ReleaseManifestErrorReason;
  constructor(reason: ReleaseManifestErrorReason, message: string) {
    super(message);
    this.name = 'ReleaseManifestError';
    this.reason = reason;
  }
}

/** How long to wait before giving up; a hung request must not hang the row. */
const FETCH_TIMEOUT_MS = 8000;

const cache = new Map<string, Promise<ReleaseManifest>>();

/**
 * Host hook: read a JSON document through the host's own HTTP client.
 *
 * Needed because the release host allowlists exactly one CORS origin, the
 * landing site. A webview `fetch` from `tauri://localhost` gets no
 * `Access-Control-Allow-Origin` and is blocked, so the desktop app routes this
 * through its Rust `fetch_url` command instead. A plain browser (the playground,
 * a dev server) registers nothing and keeps the `fetch` path below.
 */
export type JsonFetcher = (url: string) => Promise<unknown>;

let jsonFetcher: JsonFetcher | null = null;

/** Register the host's JSON reader. Pass null to go back to `fetch`. */
export function setReleaseManifestFetcher(fetcher: JsonFetcher | null): void {
  jsonFetcher = fetcher;
}

function parseManifest(raw: unknown): ReleaseManifest {
  if (!raw || typeof raw !== 'object') {
    throw new ReleaseManifestError('malformed', 'release manifest is not an object');
  }
  const o = raw as Record<string, unknown>;
  const version = typeof o.version === 'string' ? o.version.trim() : '';
  const baseUrl = typeof o.base_url === 'string' ? o.base_url.trim() : '';
  if (!version) throw new ReleaseManifestError('malformed', 'release manifest has no version');
  if (!baseUrl) throw new ReleaseManifestError('malformed', 'release manifest has no base_url');

  const assets: Record<string, string> = {};
  if (o.assets && typeof o.assets === 'object') {
    for (const [key, value] of Object.entries(o.assets as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) assets[key] = value.trim();
    }
  }

  return {
    version,
    base_url: baseUrl,
    assets,
    ...(typeof o.date === 'string' ? { date: o.date } : {}),
    ...(typeof o.notes === 'string' ? { notes: o.notes } : {}),
  };
}

/** Classify a host-client failure from the message it came back with. */
function classifyHostError(err: unknown): ReleaseManifestError {
  const message = err instanceof Error ? err.message : String(err);
  if (/^HTTP \d/i.test(message)) return new ReleaseManifestError('http', message);
  if (/time(d)? ?out/i.test(message)) return new ReleaseManifestError('timeout', message);
  if (/JSON|unexpected token|invalid utf-8/i.test(message)) {
    return new ReleaseManifestError('malformed', message);
  }
  return new ReleaseManifestError('network', message);
}

async function load(url: string): Promise<ReleaseManifest> {
  const host = jsonFetcher;
  if (host) {
    try {
      return parseManifest(await host(url));
    } catch (err) {
      if (err instanceof ReleaseManifestError) throw err;
      throw classifyHostError(err);
    }
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    : undefined;
  try {
    const res = await fetch(url, {
      method: 'GET',
      // The manifest is the live source of truth; a cached copy defeats it.
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) {
      throw new ReleaseManifestError('http', `release manifest returned HTTP ${res.status}`);
    }
    return parseManifest(await res.json());
  } catch (err) {
    if (err instanceof ReleaseManifestError) throw err;
    const name = (err as { name?: string } | null)?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      throw new ReleaseManifestError('timeout', 'release manifest request timed out');
    }
    throw new ReleaseManifestError('network', 'release manifest could not be reached');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Fetch (and cache) a release manifest.
 *
 * Failures are not cached: a row that failed because the machine was offline
 * must be able to retry once it is back.
 */
export function fetchReleaseManifest(
  url: string,
  options?: { force?: boolean },
): Promise<ReleaseManifest> {
  if (options?.force) cache.delete(url);
  const hit = cache.get(url);
  if (hit) return hit;
  const pending = load(url).catch((err: unknown) => {
    cache.delete(url);
    throw err;
  });
  cache.set(url, pending);
  return pending;
}

/**
 * Build the installer URL: `base_url` + '/' + `assets[asset_key]`.
 * Returns null when the manifest does not carry that asset — a platform the
 * release skipped is a row without a link, not a broken link.
 */
export function installerUrl(manifest: ReleaseManifest, assetKey: string): string | null {
  const file = manifest.assets[assetKey];
  if (!file) return null;
  return `${manifest.base_url.replace(/\/+$/, '')}/${file.replace(/^\/+/, '')}`;
}

/**
 * How a version reads in the UI.
 *
 * The live manifest publishes `"v0.1.1"`, already prefixed; another release
 * could publish `"0.1.1"`. Prefixing blindly gives "vv0.1.1", so the prefix is
 * added only when it is missing. The digits themselves are never touched.
 */
export function displayVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return '';
  return /^v/i.test(trimmed) ? trimmed : `v${trimmed}`;
}

/** Test seam: drop every cached manifest. */
export function clearReleaseManifestCache(): void {
  cache.clear();
}
