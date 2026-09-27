/**
 * Translation cache — keyed on the content, never on the clock.
 *
 * `translationCacheKey` (uadp-core) is the key: service, object id, source,
 * target, prompt version and a hash of the exact text that went to the
 * translator. That choice is load-bearing and §19.8 spells out the two wrong
 * answers it avoids:
 *
 *   - `ts` is the event's time, not the content's version. An edited post keeps
 *     its `ts`, so a `ts` key serves a stale translation of text that changed.
 *   - `hints_version` is the manifest's version, not the content's. It moves
 *     when a label changes in the manifest and stands still while every object
 *     in the feed is rewritten.
 *
 * Because the key is a hash of the input text, the two failure modes are
 * structurally impossible: identical text is always a hit (no re-translation
 * bill on every fetch) and any edit is a new key (no stale text after a real
 * change). Nothing here expires on time — a translation of unchanged text does
 * not go off.
 *
 * ## Why there is no invalidation on `translate_content`
 *
 * §19.8 asks a client cache to be invalidated when the user changes
 * `translate_content`. That rule is written for a per-profile cache living next
 * to the preference. This cache lives in the gateway, is keyed only on service
 * content, and holds nothing derived from a user or a preference. The mode is
 * checked before the cache is ever consulted (`translationDecision`), so
 * switching to `never` cannot surface a cached translation; dropping entries on
 * someone's settings toggle would only make every other caller pay again.
 * `clearTranslationCache()` exists for tests and for a manual flush.
 */

import { LANGUAGE_FLOOR } from "@astral/uadp-core";

export interface CachedTranslation {
  /** Concrete field path → translated text. */
  texts: Record<string, string>;
  /** Engine that produced it, for the provenance stamp on a cache hit. */
  engine: string;
  /** Unix seconds when it was produced. Informational — never an expiry. */
  ts: number;
}

/**
 * Insertion-ordered Map used as an LRU: a hit is re-inserted at the end, and
 * eviction takes the first key. Bounded by `translation_cache_entries_max`
 * (2000) so a long-running gateway cannot grow this without limit.
 */
const cache = new Map<string, CachedTranslation>();

export function getCachedTranslation(key: string): CachedTranslation | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

export function putCachedTranslation(key: string, value: CachedTranslation): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > LANGUAGE_FLOOR.translation_cache_entries_max) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

export function clearTranslationCache(): void {
  cache.clear();
}

export function translationCacheSize(): number {
  return cache.size;
}
