/**
 * Where a UADP response keeps the objects it is about.
 *
 * A response body is an envelope: some metadata, and one array of objects under
 * a key the service chose for itself — `items` on most services, `articles` on a
 * newspaper, `rides` on a taxi. Every layer that has to count or render those
 * objects needs the same list of keys, and until now each layer kept its own.
 *
 * That divergence is not theoretical. The Rust agent read 22 keys and this
 * client read 12: a service answering with `articles` was counted as 20 results
 * by the agent (which wrote the status line) and read as *no list at all* by the
 * store, which then showed the envelope itself as a single row. The user got one
 * meaningless panel under a line promising twenty — the data was there and the
 * reader could not see it.
 *
 * So the keys live here, once, and the parity with the Rust side is asserted by
 * a test that reads `FALLBACK_DATA_KEYS` out of `mind.rs` rather than trusting
 * two hand-maintained lists to stay equal. Rust is the source: it is the half
 * that decides what the model is told, and a client that renders less than the
 * model describes is the failure above.
 */

/**
 * The envelope keys that may hold the object list, in priority order.
 *
 * The order matters as much as the membership: both sides take the FIRST
 * non-empty array, so a body carrying both `items` and `results` must resolve to
 * the same array in Rust and here, or the count and the content disagree again.
 * Keep this identical to `FALLBACK_DATA_KEYS` in
 * `apps/desktop/src-tauri/src/agent_runtime/mind.rs` — `envelope-items.test.ts`
 * fails if it drifts.
 */
export const UADP_LIST_KEYS = [
  'items', 'posts', 'videos', 'tracks', 'products', 'transactions',
  'accounts', 'emails', 'messages', 'articles', 'orders', 'events',
  'rides', 'titles', 'results', 'data', 'content', 'feed',
  'conversations', 'notifications', 'playlists', 'artists',
] as const;

export interface ItemList {
  /** The objects the response is about. Empty means the answer was empty. */
  objects: readonly unknown[];
  /**
   * The envelope key the list came from, when it came from one.
   *
   * `null` for a bare array (the transport handed over the list itself) and for
   * a lone object with no list key anywhere.
   */
  key: string | null;
  /**
   * The body itself is being read as one object, because it carried no list.
   *
   * Worth naming rather than inferring: this is the right answer for a service
   * that returns a single thing (one account, one order), and it is also the
   * shape that turns an unrecognised envelope into a one-row panel of metadata.
   * The difference between those two is the key list above, which is why it is
   * now shared.
   */
  wrapped: boolean;
}

/**
 * Read the object list out of whatever a transport handed over.
 *
 * Tolerant by design — `data` is a response body, a bare array, or a single
 * object, and none of those is an error. An empty list is an answer: a body
 * whose only array is empty reports no objects rather than being wrapped as one,
 * because "the service found nothing" must not render as "the service found one
 * thing that happens to be its own envelope".
 */
export function readItemList(data: unknown): ItemList {
  if (Array.isArray(data)) return { objects: data, key: null, wrapped: false };

  if (typeof data === 'object' && data !== null) {
    const body = data as Record<string, unknown>;
    // First non-empty array wins, exactly as Rust does it. An empty array still
    // counts as "this is where the list lives" — remembered in `emptyKey` so the
    // caller is told the answer was empty instead of being handed the envelope.
    let emptyKey: string | null = null;
    for (const key of UADP_LIST_KEYS) {
      const value = body[key];
      if (!Array.isArray(value)) continue;
      if (value.length > 0) return { objects: value, key, wrapped: false };
      if (emptyKey === null) emptyKey = key;
    }
    if (emptyKey !== null) return { objects: [], key: emptyKey, wrapped: false };
    return { objects: [data], key: null, wrapped: true };
  }

  return { objects: [], key: null, wrapped: false };
}
