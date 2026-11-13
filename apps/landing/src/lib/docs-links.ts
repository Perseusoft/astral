/** Link helpers of the Markdown twins of the docs (pure, so they can be unit-tested). */
import { docsMarkdownPath, parseDocsPath } from "../i18n/locales";

export const SITE = "https://astrallab.dev";

/** Absolute URL of a path on the site. */
export function siteUrl(path: string): string {
  return `${SITE}${path}`;
}

/**
 * Rewrites an `href` of the article: site paths become absolute URLs, and a
 * link to a docs page points at its Markdown twin (anchors are kept).
 */
export function absolutizeHref(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const hash = href.indexOf("#");
  const pathname = hash === -1 ? href : href.slice(0, hash);
  const fragment = hash === -1 ? "" : href.slice(hash);
  const query = pathname.indexOf("?");
  const bare = query === -1 ? pathname : pathname.slice(0, query);
  const docs = parseDocsPath(bare);
  if (docs && !bare.endsWith(".md")) return siteUrl(docsMarkdownPath(docs.locale, docs.slug)) + fragment;
  return siteUrl(pathname) + fragment;
}
