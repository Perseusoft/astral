/**
 * Live model catalogues, fetched by the gateway instead of by the webview.
 *
 * The settings panel used to call `https://openrouter.ai/api/v1/models`
 * straight from the renderer. Two things wrong with that, neither of them
 * theoretical. It told OpenRouter that this user opened this menu — from their
 * own IP, with their own headers — whether or not they have an account there,
 * which is a beacon fired by the act of looking at a settings page. And it
 * worked only for as long as OpenRouter's CORS policy stayed permissive; the
 * day it tightens, the picker breaks for every user at once with no way to fix
 * it but a release.
 *
 * So the gateway asks, and the answer is shared. One request per half hour
 * serves every client, no user is individually identifiable to the provider,
 * and the dependency on someone else's CORS header is gone.
 *
 * ## What may be fetched
 *
 * A closed map from provider id to URL, and nothing else. No caller — not the
 * client, not a query parameter, not a value from a manifest or a model — can
 * name a URL here. That is the same rule the UADP base URLs follow in Rust, and
 * it is the difference between a proxy and an open relay.
 *
 * ## What is NOT here
 *
 * Every other provider's `/models` endpoint needs the user's own API key, and
 * that key lives in the OS keychain on their machine and is never sent to this
 * server. A gateway cannot list models it has no key for, and it must not ask
 * for one. Those providers get a curated list plus a free-text field on the
 * client — see `apps/desktop/src/lib/model-catalog.ts`, which also explains why
 * the free-text field is not optional.
 */

/** Providers whose catalogue is public and therefore fetchable from here. */
const CATALOG_URLS: Readonly<Record<string, string>> = {
  openrouter: "https://openrouter.ai/api/v1/models",
};

/** A catalogue is a list of names. Anything much bigger is not one. */
const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 6000;
/**
 * Half an hour. A model catalogue changes when a vendor ships, which is weekly
 * at most; a user who just heard about a new model and reopens the panel waits
 * at worst that long, and the provider sees one request per gateway in the
 * meantime.
 */
const TTL_MS = 30 * 60_000;
const FAILURE_TTL_MS = 60_000;
/** More entries than this is not a picker, it is a denial of service on a list. */
const MAX_MODELS = 1000;

export interface CatalogModel {
  id: string;
  name: string;
}

export interface ProviderCatalog {
  provider: string;
  models: CatalogModel[];
  /** When these bytes were fetched, so a client can say how fresh the list is. */
  fetched_at: number;
  /** True when the list came from a live fetch rather than a cached failure. */
  live: boolean;
}

interface CacheEntry {
  catalog: ProviderCatalog;
  expires: number;
}

const cache = new Map<string, CacheEntry>();

/** Exported for tests. */
export function clearModelCatalogCache(): void {
  cache.clear();
}

/**
 * Mark every cached catalogue stale without forgetting it — exported so a test
 * can exercise the "the list expired and the refetch failed" path, which is the
 * one that decides whether a picker empties itself when OpenRouter hiccups.
 */
export function expireModelCatalogCache(): void {
  for (const entry of cache.values()) entry.expires = 0;
}

export function isCatalogProvider(provider: string): boolean {
  return Object.hasOwn(CATALOG_URLS, provider);
}

/**
 * Normalise whatever a provider returns into `{ id, name }`.
 *
 * Defensive on every field: this is third-party JSON, and it ends up as text in
 * a settings list. An entry without a usable id is dropped rather than
 * repaired, and a name is never invented from anything but the id itself.
 */
function normalise(payload: unknown): CatalogModel[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];

  const out: CatalogModel[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim().slice(0, 200) : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 200) : id;
    out.push({ id, name });
    if (out.length >= MAX_MODELS) break;
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The catalogue for one provider, cached.
 *
 * Never throws: a provider that is down, slow or returning nonsense yields an
 * empty list with `live: false`, and the client falls back to its curated list.
 * A settings panel that cannot open because someone else's API is having a bad
 * morning would be a worse failure than a slightly old list.
 */
export async function providerCatalog(provider: string): Promise<ProviderCatalog> {
  const url = CATALOG_URLS[provider];
  if (!url) return { provider, models: [], fetched_at: Date.now(), live: false };

  const cached = cache.get(provider);
  if (cached && cached.expires > Date.now()) return cached.catalog;

  let catalog: ProviderCatalog = { provider, models: [], fetched_at: Date.now(), live: false };
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_CATALOG_BYTES) throw new Error("catalogue too large");
    const models = normalise(JSON.parse(new TextDecoder().decode(buf)));
    if (models.length === 0) throw new Error("catalogue has no usable entries");
    catalog = { provider, models, fetched_at: Date.now(), live: true };
  } catch (e) {
    console.warn(`[models] cannot read the ${provider} catalogue: ${(e as Error)?.message}`);
    // Serve a stale list rather than nothing: an old catalogue is still a
    // catalogue, and the alternative is a picker that empties itself whenever
    // the upstream hiccups.
    if (cached?.catalog.models.length) catalog = { ...cached.catalog, live: false };
  }

  cache.set(provider, {
    catalog,
    expires: Date.now() + (catalog.live ? TTL_MS : FAILURE_TTL_MS),
  });
  return catalog;
}
