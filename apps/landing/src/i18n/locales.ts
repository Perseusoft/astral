/**
 * Locales of the public docs. English is the default and keeps the unprefixed
 * URLs (/docs/...); every other locale lives under /<code>/docs/...
 * Only the docs are translated: the rest of the landing stays English.
 */
export const LOCALES = ["en", "es", "pt", "fr", "de", "it"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Locales served under a prefix. */
export const PREFIXED_LOCALES = LOCALES.filter((l) => l !== DEFAULT_LOCALE);

export interface LocaleInfo {
  /** Value of `<html lang>`. */
  htmlLang: string;
  /** Value of hreflang in `<link rel="alternate">`. */
  hreflang: string;
  /** Open Graph locale. */
  ogLocale: string;
  /** Name of the language in that language, for the switcher. */
  label: string;
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { htmlLang: "en", hreflang: "en", ogLocale: "en_US", label: "English" },
  es: { htmlLang: "es", hreflang: "es", ogLocale: "es_ES", label: "Español" },
  pt: { htmlLang: "pt-BR", hreflang: "pt", ogLocale: "pt_BR", label: "Português" },
  fr: { htmlLang: "fr", hreflang: "fr", ogLocale: "fr_FR", label: "Français" },
  de: { htmlLang: "de", hreflang: "de", ogLocale: "de_DE", label: "Deutsch" },
  it: { htmlLang: "it", hreflang: "it", ogLocale: "it_IT", label: "Italiano" },
};

export function isLocale(value: string | undefined): value is Locale {
  return !!value && (LOCALES as readonly string[]).includes(value);
}

/** The docs pages, in sidebar order. `index` is /docs itself. */
export const DOCS_SLUGS = ["index", "connect", "tools", "test-runs", "saved-tests", "ci", "guides", "platforms"] as const;
export type DocsSlug = (typeof DOCS_SLUGS)[number];

/** Path of a docs page in a locale: `/docs/connect`, `/es/docs/connect`, `/es/docs`. */
export function docsPath(locale: Locale, slug: DocsSlug | string = "index"): string {
  const prefix = locale === DEFAULT_LOCALE ? "" : `/${locale}`;
  return slug === "index" ? `${prefix}/docs` : `${prefix}/docs/${slug}`;
}

/** Path of the Markdown twin of a docs page: `/docs.md`, `/docs/connect.md`, `/es/docs/connect.md`. */
export function docsMarkdownPath(locale: Locale, slug: DocsSlug | string = "index"): string {
  return `${docsPath(locale, slug)}.md`;
}

/** Points the internal docs links of an HTML fragment (written with English paths) at a locale. */
export function localizeLinks(html: string, locale: Locale): string {
  if (locale === DEFAULT_LOCALE) return html;
  return html.replace(/href="\/docs/g, `href="/${locale}/docs`);
}

/** Replaces `{name}` placeholders. A missing variable is left in place. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Parses a docs pathname into its locale and slug, or undefined when it is not a docs page. */
export function parseDocsPath(pathname: string): { locale: Locale; slug: DocsSlug } | undefined {
  const clean = pathname.replace(/\/+$/, "");
  const m = clean.match(/^(?:\/([a-z]{2}))?\/docs(?:\/([a-z-]+))?$/);
  if (!m) return undefined;
  const locale = m[1] ? m[1] : DEFAULT_LOCALE;
  if (!isLocale(locale) || (m[1] && locale === DEFAULT_LOCALE)) return undefined;
  const slug = m[2] ?? "index";
  return (DOCS_SLUGS as readonly string[]).includes(slug) ? { locale, slug: slug as DocsSlug } : undefined;
}
