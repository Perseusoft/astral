/**
 * Markdown twins of the docs pages.
 *
 * The twin of a page is made from the page itself: the page is rendered with
 * Astro's container (the same components and dictionaries as the HTML), the
 * `<article class="doc-prose">` is cut out, and turndown converts it. Nothing
 * here is a hand-written copy of the prose, so the twin cannot drift from the
 * HTML. Sidebar, language switcher, footer and scripts live outside the
 * article and never reach the Markdown.
 */
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { loadRenderers } from "astro:container";
import TurndownService from "turndown";
import { gfm } from "@joplin/turndown-plugin-gfm";
import DocsRoute from "../components/docs/DocsRoute.astro";
import { getDocs } from "../i18n/docs";
import { docsPath, fmt, type DocsSlug, type Locale } from "../i18n/locales";
import { SITE, absolutizeHref, siteUrl } from "./docs-links";

let containerPromise: Promise<AstroContainer> | undefined;
function container(): Promise<AstroContainer> {
  containerPromise ??= (async () => {
    // Same value as getContainerRenderer() of @astrojs/solid-js. Importing that
    // package's entry would bundle its Vite/Babel plugin into the build.
    const renderers = await loadRenderers([{ name: "@astrojs/solid-js", serverEntrypoint: "@astrojs/solid-js/server.js" }]);
    return AstroContainer.create({ renderers, astroConfig: { site: SITE } });
  })();
  return containerPromise;
}

const isHeading = (node: Node | null) => !!node && /^H[1-6]$/.test(node.nodeName);
const hasClass = (node: HTMLElement, name: string) => node.classList?.contains(name) ?? false;

function turndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "_",
    hr: "---",
  });
  td.use(gfm);

  // Interactive islands and anything that is not prose.
  td.remove((node) => {
    const n = node as HTMLElement;
    return ["SCRIPT", "STYLE", "ASTRO-ISLAND", "BUTTON"].includes(n.nodeName) || hasClass(n, "not-prose");
  });

  // `### [`tool_name`](#tool-name)` is noise: the heading is the anchor.
  td.addRule("heading-anchor", {
    filter: (node) => node.nodeName === "A" && isHeading(node.parentNode) && (node.getAttribute("href") ?? "").startsWith("#"),
    replacement: (content) => content,
  });

  // Status badges read as plain text in a table; in a heading they become a suffix.
  td.addRule("badge", {
    filter: (node) => node.nodeName === "SPAN" && hasClass(node as HTMLElement, "badge"),
    replacement: (content, node) => (isHeading(node.parentNode) ? ` (${content.trim()})` : content.trim()),
  });

  // <details><summary>: Markdown has no disclosure widget, so the summary leads a block.
  td.addRule("summary", {
    filter: "summary",
    replacement: (content) => `\n\n**${content.trim()}**\n\n`,
  });

  // Turndown pads "- " to four columns; a plain "- " and "1. " read better.
  td.addRule("list-item", {
    filter: "li",
    replacement: (content, node) => {
      const parent = node.parentNode as HTMLElement;
      let prefix = "- ";
      if (parent.nodeName === "OL") {
        const start = Number(parent.getAttribute("start") ?? 1);
        prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
      }
      const text = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "\n")
        .replace(/\n/g, `\n${" ".repeat(prefix.length)}`);
      return prefix + text + (node.nextSibling && !text.endsWith("\n") ? "\n" : "");
    },
  });

  // Callouts become blockquotes.
  td.addRule("callout", {
    filter: (node) => node.nodeName === "DIV" && hasClass(node as HTMLElement, "callout"),
    replacement: (content) =>
      `\n\n${content
        .trim()
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n")}\n\n`,
  });

  return td;
}

/** The article of a rendered docs page. */
function articleOf(html: string): string {
  const m = html.match(/<article[^>]*\bclass="doc-prose"[^>]*>([\s\S]*?)<\/article>/);
  if (!m) throw new Error("docs page has no <article class=\"doc-prose\">");
  return m[1];
}

/** Renders a docs page to Markdown: H1, a source note with the canonical URL, then the body. */
export async function docsMarkdown(locale: Locale, slug: DocsSlug): Promise<string> {
  const html = await (await container()).renderToString(DocsRoute, { props: { locale, slug } });
  const absolute = articleOf(html).replace(/\bhref="([^"]*)"/g, (_m, href: string) => `href="${absolutizeHref(href.replace(/&amp;/g, "&"))}"`);
  // A badge in a heading is a suffix; the heading text before it may end in a space.
  const body = turndown()
    .turndown(absolute)
    .replace(/^(#{1,6} .*?)\s+\(/gm, "$1 (")
    .trim();
  const source = fmt(getDocs(locale).ui.markdownSource, { url: siteUrl(docsPath(locale, slug)) });
  const heading = body.match(/^# .+\n/);
  if (!heading) throw new Error(`docs page ${locale}/${slug} does not start with an H1`);
  return `${heading[0]}\n> ${source}\n\n${body.slice(heading[0].length).trim()}\n`;
}

export function markdownResponse(body: string): Response {
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}
