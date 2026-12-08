/**
 * What an Astro page or component needs to render itself in the locale of the URL:
 *
 *   const { s, l: lnk, r: rich, locale } = useSite(Astro);
 *   const tx = s.hero;                       // the texts of one namespace
 *   <h1>{tx.t.title}</h1>                    // plain text
 *   <Fragment set:html={rich(tx.t.lead)} />  // text with inline HTML
 *   <a href={lnk("/uadp")}>                  // internal link in the same locale
 */
import { LOCALE_INFO, type Locale } from "../locales";
import { getSiteStrings } from "./catalog";
import { localizePath, richText, splitLocalePath } from "./links";
import type { SiteStrings } from "./en";

export type { SiteStrings };

/** The part of `Astro` that `useSite` reads. */
interface PageContext {
  url: URL;
}

export interface Site {
  locale: Locale;
  info: (typeof LOCALE_INFO)[Locale];
  /** Complete catalog: this locale's texts over English. */
  s: SiteStrings;
  /** Internal link in this locale. */
  l: (path: string) => string;
  /** Catalog text with HTML, links and class aliases resolved. */
  r: (html: string) => string;
}

export function siteFor(locale: Locale): Site {
  return {
    locale,
    info: LOCALE_INFO[locale],
    s: getSiteStrings(locale),
    l: (path) => localizePath(path, locale),
    r: (html) => richText(html, locale),
  };
}

/** The locale comes from the first path segment, so a component needs no prop for it. */
export function useSite(astro: PageContext): Site {
  return siteFor(splitLocalePath(astro.url.pathname).locale);
}
