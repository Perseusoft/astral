/**
 * Walking a UADP payload: finding the objects, and cleaning them on ingest.
 *
 * UADP responses do not agree on a container name — `items`, `accounts`,
 * `tracks`, `emails`, `restaurants`, `events` all appear across the Cosmos
 * services and a new service may invent another one tomorrow. So nothing here
 * keys off a name: an object is a UADP object when it says so, with a string
 * `uadp_type`. A whitelist of container names would silently stop finding
 * objects the day a service shipped a new endpoint, and "silently stopped
 * labelling the language" is the one failure this whole feature exists to
 * prevent.
 */

import type { UadpObjectLike } from "./translate-fields.js";

/** Top-level arrays of objects that identify themselves as UADP. Mutable references, by design. */
export function collectUadpObjects(data: unknown): UadpObjectLike[] {
  if (data === null || typeof data !== "object") return [];
  const out: UadpObjectLike[] = [];
  for (const value of Object.values(data as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    for (const entry of value) {
      if (entry !== null && typeof entry === "object" && typeof (entry as any).uadp_type === "string") {
        out.push(entry as UadpObjectLike);
      }
    }
  }
  return out;
}

/**
 * The language an object's prose is in.
 *
 * §19.5 makes `lang` inheritable and the most specific statement wins:
 *
 *     object.lang → response.lang → Content-Language → languages.default
 *
 * `envelope` is the tail of that chain, already resolved by the negotiation —
 * where `Content-Language` outranks the response's own `lang`, because the
 * header is written by whatever served the bytes. An object's OWN `lang` still
 * wins over the envelope: that is the inheritance the protocol fixes, and it is
 * the only way a mixed-language feed can describe itself at all.
 */
export function objectLanguage(obj: UadpObjectLike, envelope: string): string {
  if (typeof obj.lang === "string" && obj.lang.length > 0) return obj.lang;
  return envelope;
}

/** Response-level `lang`, when the envelope carries one. */
export function responseLanguage(data: unknown): string | null {
  if (data === null || typeof data !== "object") return null;
  const lang = (data as Record<string, unknown>).lang;
  return typeof lang === "string" && lang.length > 0 ? lang : null;
}

/**
 * Strip `translation.by: "client"` from anything a service sent us (§19.7).
 *
 * `by: "client"` means "the software in front of the user translated this, and
 * kept the original". A service is not in a position to assert either half. Left
 * in place it would let a service dress its own text up as a translation the
 * user's own client vouched for — with an `original` the user cannot check —
 * and it would make the object look already-translated, so the real translation
 * branch would skip it. Dropped on ingest, the object is simply the service's
 * text in its `lang`, which is what it is.
 *
 * Returns the number of objects cleaned, for logging.
 */
export function stripClientTranslations(objects: readonly UadpObjectLike[]): number {
  let cleaned = 0;
  for (const obj of objects) {
    const translation = obj.translation as { by?: unknown } | undefined;
    if (translation && typeof translation === "object" && translation.by === "client") {
      delete obj.translation;
      cleaned += 1;
    }
  }
  return cleaned;
}
