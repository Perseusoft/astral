import type { APIRoute } from "astro";
import { siteUrl } from "../lib/docs-links";
import { getDocs } from "../i18n/docs";
import { DOCS_SLUGS, LOCALES, LOCALE_INFO, docsMarkdownPath, type DocsSlug } from "../i18n/locales";

// /llms.txt, in the llmstxt.org format. Titles and blurbs come from the English
// docs dictionary, so a new page appears here once it is in DOCS_SLUGS.
const SECTIONS: { title: string; slugs: DocsSlug[] }[] = [
  { title: "Start here", slugs: ["index", "connect"] },
  { title: "Reference", slugs: ["tools"] },
  { title: "Testing and CI", slugs: ["test-runs", "saved-tests", "ci"] },
  { title: "More", slugs: ["guides", "platforms"] },
];

export const GET: APIRoute = () => {
  const pages = getDocs("en").ui.pages;
  const covered = SECTIONS.flatMap((s) => s.slugs);
  const missing = DOCS_SLUGS.filter((s) => !covered.includes(s));
  if (missing.length) throw new Error(`llms.txt sections do not list: ${missing.join(", ")}`);

  const lines = [
    "# Astral",
    "",
    "> Astral is an agentic browser. Its Developer mode lets an AI agent drive a real browser tab over MCP (the Model Context Protocol): read pages, click and type, inspect the network and console, and run tests that leave a report with evidence.",
    "",
    "Every docs page below is plain Markdown, written for an agent to read. The same pages exist as HTML at https://astrallab.dev/docs. `llms-full.txt` has all of them in one file.",
  ];
  for (const section of SECTIONS) {
    lines.push("", `## ${section.title}`, "");
    for (const slug of section.slugs) {
      lines.push(`- [${pages[slug].title}](${siteUrl(docsMarkdownPath("en", slug))}): ${pages[slug].blurb}`);
    }
  }
  lines.push("", "## Other languages", "");
  for (const locale of LOCALES.filter((l) => l !== "en")) {
    lines.push(`- [${LOCALE_INFO[locale].label}](${siteUrl(docsMarkdownPath(locale))}): the docs in ${LOCALE_INFO[locale].label}, starting at the index.`);
  }
  lines.push("", "## Optional", "", `- [Full docs in one file](${siteUrl("/llms-full.txt")}): every English docs page, concatenated in navigation order.`, "");
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
