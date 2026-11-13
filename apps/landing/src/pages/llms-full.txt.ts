import type { APIRoute } from "astro";
import { docsMarkdown } from "../lib/docs-markdown";
import { DOCS_SLUGS } from "../i18n/locales";

// /llms-full.txt: every English docs page, in navigation order. Each page keeps
// its H1 and its "Source:" line (the canonical URL), which head the section.
export const GET: APIRoute = async () => {
  const pages: string[] = [];
  for (const slug of DOCS_SLUGS) pages.push(await docsMarkdown("en", slug));
  const body = `# Astral documentation, complete\n\n> The complete English documentation of Astral, one page after another. Index: https://astrallab.dev/llms.txt\n\n---\n\n${pages.join("\n---\n\n")}`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
