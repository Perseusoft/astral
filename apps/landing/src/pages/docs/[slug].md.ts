import type { APIRoute } from "astro";
import { docsMarkdown, markdownResponse } from "../../lib/docs-markdown";
import { DOCS_SLUGS, type DocsSlug } from "../../i18n/locales";

// /docs/connect.md, /docs/tools.md, ...: the Markdown twin of /docs/<slug>.
export function getStaticPaths() {
  return DOCS_SLUGS.filter((slug) => slug !== "index").map((slug) => ({ params: { slug }, props: { slug } }));
}
export const GET: APIRoute = async ({ props }) => markdownResponse(await docsMarkdown("en", props.slug as DocsSlug));
