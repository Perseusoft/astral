/**
 * Fetches a URL and extracts clean article content using Mozilla Readability.
 * Returns a uadp:article object ready for rendering in Astral's agentic mode.
 */

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

const MAX_FETCH_BYTES = 5 * 1024 * 1024; // 5 MB cap on fetched pages
const FETCH_TIMEOUT_MS = 10_000;

export interface AgenticArticle {
  uadp_type: "uadp:article";
  id: string;
  ts: number;
  label: string;
  title: string;
  summary: string;
  body_markdown: string;
  body_html: string;
  author: { name: string };
  source_url: string;
  source_domain: string;
  read_time_min: number;
  favicon_url: string;
  image?: string;
}

export async function extractArticle(url: string): Promise<AgenticArticle> {
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; Astral/1.0; +https://astral.perseusoft.tech)",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
    throw new Error(`Not an HTML page: ${contentType}`);
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_FETCH_BYTES) {
    throw new Error(`Page too large: ${(buf.byteLength / 1024 / 1024).toFixed(1)} MB`);
  }

  const html = new TextDecoder().decode(buf);
  const { document } = parseHTML(html);

  const reader = new Readability(document as any);
  const article = reader.parse();

  if (!article || !article.textContent?.trim()) {
    throw new Error("Could not extract article content from this page");
  }

  let domain = "";
  try {
    domain = new URL(url).hostname.replace("www.", "");
  } catch {}

  const wordCount = article.textContent.split(/\s+/).length;
  const readTime = Math.max(1, Math.ceil(wordCount / 230));

  const ogImage = html.match(
    /property="og:image"[^>]*content="([^"]+)"/
  )?.[1];

  return {
    uadp_type: "uadp:article",
    id: `web-agentic-${Date.now()}`,
    ts: Math.floor(Date.now() / 1000),
    label: article.title ?? "Untitled",
    title: article.title ?? "Untitled",
    summary: article.excerpt ?? article.textContent.slice(0, 200) + "...",
    body_markdown: article.textContent,
    body_html: article.content ?? "",
    author: { name: article.byline ?? domain },
    source_url: url,
    source_domain: domain,
    read_time_min: readTime,
    favicon_url: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`,
    image: ogImage ?? undefined,
  };
}
