/**
 * Fetches a URL and extracts clean article content using Mozilla Readability.
 * Falls back to Playwright (headless Chromium) when direct fetch gets blocked
 * (403, captcha, JS-rendered pages).
 */

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { fetchWithBrowser } from "./browser-pool.js";

const MAX_FETCH_BYTES = 5 * 1024 * 1024; // 5 MB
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
  fetched_via: "direct" | "browser";
}

export async function extractArticle(url: string): Promise<AgenticArticle> {
  let html: string;
  let fetchedVia: "direct" | "browser" = "direct";

  // Try direct fetch first (fast, cheap)
  try {
    html = await directFetch(url);
  } catch (directErr: any) {
    // Fall back to Playwright for 403, 406, 429, or any fetch failure
    console.log(
      `[readability] Direct fetch failed (${directErr.message}), falling back to Playwright...`
    );
    try {
      html = await fetchWithBrowser(url);
      fetchedVia = "browser";
    } catch (browserErr: any) {
      throw new Error(
        `Both direct fetch and Playwright failed for ${url}. ` +
          `Direct: ${directErr.message}. Browser: ${browserErr.message}`
      );
    }
  }

  return parseArticle(html, url, fetchedVia);
}

async function directFetch(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Accept-Encoding": "gzip, deflate, br",
      "Cache-Control": "no-cache",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-User": "?1",
      "Upgrade-Insecure-Requests": "1",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
    throw new Error(`Not HTML: ${contentType}`);
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_FETCH_BYTES) {
    throw new Error(
      `Too large: ${(buf.byteLength / 1024 / 1024).toFixed(1)} MB`
    );
  }

  return new TextDecoder().decode(buf);
}

export function parseArticleFromHtml(html: string, url: string): AgenticArticle {
  return parseArticle(html, url, "direct");
}

function parseArticle(
  html: string,
  url: string,
  fetchedVia: "direct" | "browser"
): AgenticArticle {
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
    fetched_via: fetchedVia,
  };
}
