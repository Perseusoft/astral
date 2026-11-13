import type { APIRoute } from "astro";
import { docsMarkdown, markdownResponse } from "../../lib/docs-markdown";
import { PREFIXED_LOCALES, type Locale } from "../../i18n/locales";

// /es/docs.md, /pt/docs.md, ...: the Markdown twin of /<lang>/docs.
export function getStaticPaths() {
  return PREFIXED_LOCALES.map((lang) => ({ params: { lang }, props: { locale: lang } }));
}
export const GET: APIRoute = async ({ props }) => markdownResponse(await docsMarkdown(props.locale as Locale, "index"));
