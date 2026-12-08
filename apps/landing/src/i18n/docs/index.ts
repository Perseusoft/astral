import { localizeLinks, type Locale } from "../locales";
import { en, type DocsDict } from "./en";
import { es } from "./es";
import { pt } from "./pt";
import { fr } from "./fr";
import { de } from "./de";
import { it } from "./it";
import { zh } from "./zh";
import { hi } from "./hi";
import { ar } from "./ar";
import { ru } from "./ru";
import { ja } from "./ja";
import { pl } from "./pl";

export type { DocsDict };

export const DOCS: Record<Locale, DocsDict> = { en, es, zh, hi, ar, fr, pt, ru, ja, de, pl, it };

export function getDocs(locale: Locale): DocsDict {
  return DOCS[locale];
}

/** Returns a function that renders a dictionary HTML fragment with its internal docs links in `locale`. */
export function makeR(locale: Locale): (html: string) => string {
  return (html) => localizeLinks(html, locale);
}
