/**
 * Merging and auditing of the site catalogs. Pure: no Astro, no DOM, so the
 * Vitest run can import it.
 */
import { LOCALES, type Locale } from "../locales";
import { en, type SiteStrings } from "./en";
import type { SiteOverride } from "./types";
import { es } from "./es";
import { zh } from "./zh";
import { hi } from "./hi";
import { ar } from "./ar";
import { fr } from "./fr";
import { pt } from "./pt";
import { ru } from "./ru";
import { ja } from "./ja";
import { de } from "./de";
import { pl } from "./pl";
import { it } from "./it";

/** The catalog each locale supplies. English is the complete source of truth. */
export const OVERRIDES: Record<Locale, SiteOverride> = { en, es, zh, hi, ar, fr, pt, ru, ja, de, pl, it };

type Json = string | Json[] | { [k: string]: Json };

/** Every string leaf of a catalog, as `path.to.key` or `path.to.list[2].key`. */
export function leaves(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  }
  return [];
}

/** Overlays `over` on `base`, key by key. An absent or empty string keeps the base text. */
export function mergeStrings<T>(base: T, over: unknown): T {
  if (typeof base === "string") return (typeof over === "string" && over !== "" ? over : base) as T;
  if (Array.isArray(base)) {
    const o = Array.isArray(over) ? over : [];
    return base.map((b, i) => mergeStrings(b, o[i])) as T;
  }
  if (base && typeof base === "object") {
    const o = over && typeof over === "object" ? (over as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(base as Record<string, unknown>).map(([k, v]) => [k, mergeStrings(v, o[k])])) as T;
  }
  return base;
}

const cache = new Map<Locale, SiteStrings>();

/** The complete catalog of a locale: its own texts over the English ones. */
export function getSiteStrings(locale: Locale): SiteStrings {
  let s = cache.get(locale);
  if (!s) {
    s = mergeStrings(en, OVERRIDES[locale]);
    cache.set(locale, s);
  }
  return s;
}

/** Keys of the English catalog that `locale` has not translated yet (they render in English). */
export function missingKeys(locale: Locale): string[] {
  const own = new Map(leaves(OVERRIDES[locale] as Json).filter(([, v]) => v !== ""));
  return leaves(en as Json)
    .map(([p]) => p)
    .filter((p) => !own.has(p));
}

/** Keys a locale defines that English does not: a typo, or a key English dropped. */
export function extraKeys(locale: Locale): string[] {
  const known = new Set(leaves(en as Json).map(([p]) => p));
  return leaves(OVERRIDES[locale] as Json)
    .map(([p]) => p)
    .filter((p) => !known.has(p));
}

export const NON_DEFAULT_LOCALES = LOCALES.filter((l) => l !== "en");
