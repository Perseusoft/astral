/**
 * Locale-aware paths for the marketing pages. Pure: no Astro, so it is testable.
 * Pages and catalog texts are written with English (unprefixed) paths; these
 * helpers point them at a locale.
 */
import { DEFAULT_LOCALE, LOCALES, isLocale, type Locale } from "../locales";
import { CLASS_ALIASES } from "./classes";

/** Internal paths that exist once per locale. Assets, feeds and `.txt` files do not. */
const PAGE_PATH = /^\/(?:$|#|404|agentic-browser|manifesto|uadp(?:$|#)|use-cases\/|vs\/|docs)/;

/** True for an English-style path that has a copy in every locale (`/uadp`, `/#download`, `/docs/tools`). */
export function isLocalizablePath(path: string): boolean {
  return PAGE_PATH.test(path) && !path.startsWith("//");
}

/** `/uadp` -> `/zh/uadp`, `/` -> `/zh/`, `/#download` -> `/zh/#download`. English and other paths are unchanged. */
export function localizePath(path: string, locale: Locale): string {
  if (locale === DEFAULT_LOCALE || !isLocalizablePath(path)) return path;
  return path === "/" ? `/${locale}/` : `/${locale}${path}`;
}

/** Splits a pathname into its locale and the English-style path: `/ar/vs/arc` -> `{ar, /vs/arc}`. */
export function splitLocalePath(pathname: string): { locale: Locale; path: string } {
  const m = pathname.match(/^\/([a-z]{2})(\/.*)?$/);
  if (m && isLocale(m[1]) && m[1] !== DEFAULT_LOCALE) return { locale: m[1], path: m[2] ?? "/" };
  return { locale: DEFAULT_LOCALE, path: pathname || "/" };
}

/** The same page in every locale, for the switcher and the hreflang alternates. */
export function alternatePaths(pathname: string): { locale: Locale; path: string }[] {
  // Without the trailing slash of the built file, like the canonical paths the pages declare.
  const { path } = splitLocalePath(pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname);
  return LOCALES.map((locale) => ({ locale, path: localizePath(path, locale) }));
}

/**
 * Renders a catalog text that holds HTML: points its internal `href="/..."` links
 * at `locale` and expands the `class="@cN"` aliases to their Tailwind classes.
 */
export function richText(html: string, locale: Locale): string {
  return html
    .replace(/class="(@c\d+)"/g, (m, alias: string) => (alias in CLASS_ALIASES ? `class="${CLASS_ALIASES[alias]}"` : m))
    .replace(/href="(\/[^"]*)"/g, (m, p: string) => `href="${localizePath(p, locale)}"`)
    // A diagonal arrow points along the reading direction: mirror it in right-to-left locales (see .rtl-flip).
    .replace(/<span aria-hidden="true">↗<\/span>/g, '<span class="rtl-flip" aria-hidden="true">↗</span>');
}

/** localStorage key of the language the visitor picked in the switcher. */
export const LANG_CHOICE_KEY = "astral-lang";

/**
 * The site locale for a browser's `navigator.languages`, or null when none is
 * translated (the visitor then stays on English). The first preference that
 * matches wins. Chinese maps only from Simplified tags: zh-TW, zh-HK, zh-MO and
 * zh-Hant read Traditional script, which the site does not have.
 *
 * Self-contained on purpose: BaseLayout inlines its source into <head> so the
 * redirect runs before the English page paints.
 */
export function detectLocale(languages: readonly string[], supported: readonly string[]): string | null {
  for (const raw of languages) {
    const tag = String(raw || "").toLowerCase();
    const primary = tag.split("-")[0];
    if (primary === "zh") {
      if (/-(hant|tw|hk|mo)(-|$)/.test(tag)) continue;
      if (supported.indexOf("zh") >= 0) return "zh";
      continue;
    }
    if (primary === "en") return null;
    if (supported.indexOf(primary) >= 0) return primary;
  }
  return null;
}
