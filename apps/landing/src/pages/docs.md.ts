import type { APIRoute } from "astro";
import { docsMarkdown, markdownResponse } from "../lib/docs-markdown";

// /docs.md: the Markdown twin of /docs.
export const GET: APIRoute = async () => markdownResponse(await docsMarkdown("en", "index"));
