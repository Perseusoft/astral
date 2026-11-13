import type { APIRoute } from "astro";
import { docsMarkdown, markdownResponse } from "../../../lib/docs-markdown";
import { DOCS_SLUGS, PREFIXED_LOCALES, type DocsSlug, type Locale } from "../../../i18n/locales";

// /es/docs/connect.md, ...: the Markdown twin of /<lang>/docs/<slug>.
export function getStaticPaths() {
  return PREFIXED_LOCALES.flatMap((lang) =>
    DOCS_SLUGS.filter((slug) => slug !== "index").map((slug) => ({ params: { lang, slug }, props: { locale: lang, slug } })),
  );
}
export const GET: APIRoute = async ({ props }) => markdownResponse(await docsMarkdown(props.locale as Locale, props.slug as DocsSlug));
