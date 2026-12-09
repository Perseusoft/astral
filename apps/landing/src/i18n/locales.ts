/**
 * Locales of the landing site. English is the default and keeps the unprefixed
 * URLs (/docs/..., /uadp); every other locale lives under /<code>/ (/es/docs/...,
 * /zh/uadp). Every page of the site exists in every locale: the texts come from
 * the catalogs in `./site` (marketing pages) and `./docs` (the docs), and a key a
 * locale has not translated yet falls back to English at build time.
 */
export const LOCALES = ["en", "es", "zh", "hi", "ar", "fr", "pt", "ru", "ja", "de", "pl", "it"] as const;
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
  /** Text direction, `<html dir>`. */
  dir: "ltr" | "rtl";
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { htmlLang: "en", hreflang: "en", ogLocale: "en_US", label: "English", dir: "ltr" },
  es: { htmlLang: "es", hreflang: "es", ogLocale: "es_ES", label: "Español", dir: "ltr" },
  zh: { htmlLang: "zh-CN", hreflang: "zh-CN", ogLocale: "zh_CN", label: "简体中文", dir: "ltr" },
  hi: { htmlLang: "hi", hreflang: "hi", ogLocale: "hi_IN", label: "हिन्दी", dir: "ltr" },
  ar: { htmlLang: "ar", hreflang: "ar", ogLocale: "ar_AR", label: "العربية", dir: "rtl" },
  fr: { htmlLang: "fr", hreflang: "fr", ogLocale: "fr_FR", label: "Français", dir: "ltr" },
  pt: { htmlLang: "pt-BR", hreflang: "pt-BR", ogLocale: "pt_BR", label: "Português (Brasil)", dir: "ltr" },
  ru: { htmlLang: "ru", hreflang: "ru", ogLocale: "ru_RU", label: "Русский", dir: "ltr" },
  ja: { htmlLang: "ja", hreflang: "ja", ogLocale: "ja_JP", label: "日本語", dir: "ltr" },
  de: { htmlLang: "de", hreflang: "de", ogLocale: "de_DE", label: "Deutsch", dir: "ltr" },
  pl: { htmlLang: "pl", hreflang: "pl", ogLocale: "pl_PL", label: "Polski", dir: "ltr" },
  it: { htmlLang: "it", hreflang: "it", ogLocale: "it_IT", label: "Italiano", dir: "ltr" },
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
