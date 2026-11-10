/**
 * Fetches a URL and extracts clean article content using Mozilla Readability.
 * Falls back to Playwright (headless Chromium) when direct fetch gets blocked
 * (403, captcha, JS-rendered pages).
 *
 * The URL comes from a caller, so every fetch here goes through `url-guard`:
 * the gateway host can reach loopback, the private network around it and the
 * cloud metadata endpoint, and a route that fetches what it is told hands that
 * reach to whoever calls it. Note the interaction with the fallback below,
 * which is what made the hole deeper rather than shallower: a direct fetch that
 * failed for ANY reason — including "not HTML" — was promoted to a full
 * Chromium page load, so a non-HTML internal target was not refused but
 * escalated. A refusal is therefore final and never falls through.
 */

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { browserFallbackEnabled, fetchWithBrowser } from "./browser-pool.js";
import { BlockedUrlError, assertUrlShape, readCapped, safeFetch } from "./url-guard.js";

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
  /**
   * Deliberately absent.
   *
   * This used to be `https://www.google.com/s2/favicons?domain=…`, which made
   * every render of every article a request to Google carrying the domain the
   * user is reading. That is the same beacon class we removed for remote fonts
   * and refused for a service's `logo_url` — except this one was live, and it
   * originated HERE: the client only drew what the gateway told it to.
   *
   * Not replaced with the site's own `/favicon.ico` either, though that is a
   * far smaller claim. On this path the gateway fetched the page precisely so
   * the user's machine would not have to, and having the client then load an
   * icon from that origin hands the site the user's IP anyway — undoing the
   * one property the server-side fetch was for. The guess is also wrong often
   * enough to matter: sites that declare an icon via `<link rel="icon">` serve
   * a 404 at `/favicon.ico`, so the honest-looking option renders as broken
   * images.
   *
   * `source_domain` travels, and a letter mark drawn from it needs no network
   * at all. The field is left off the object entirely rather than sent empty,
   * so a client can tell "no icon" from "an icon that failed to load".
   */
  image?: string;
  fetched_via: "direct" | "browser";
  /**
   * The mark every derived object carries (`UADP_Flexibility.md` §24). This
   * route is the `structure` rung read aggressively — Readability scores the
   * DOM by text density rather than reading `<article>`/`<h1>` — and says so
   * with the signal `readability`, so a client can weigh the result against
   * one prism derived from the page's own declarations.
   *
   * `by: "gateway"`, not `client`, in BOTH modes: the question `by` answers is
   * who gave the object its shape, and that happened here, on a server, even
   * when the client fetched the HTML. Nothing from this route is cached, so
   * `derived.ts` is always now and a client shows no age (§24.8).
   */
  derived: {
    by: "gateway";
    from: string;
    method: "structure";
    engine: "mozilla-readability";
    ts: number;
    signals: ["readability"];
    synthesized: ["$.ts"];
  };
}

export async function extractArticle(url: string): Promise<AgenticArticle> {
  let html: string;
  let fetchedVia: "direct" | "browser" = "direct";

  // Try direct fetch first (fast, cheap)
  try {
    html = await directFetch(url);
  } catch (directErr: any) {
    // A destination we refused stays refused. The browser fallback exists for
    // sites that block datacenter fetches, not as a second attempt at a door
    // closed on purpose — and Chromium would open it wider, since `page.goto`
    // does not care whether the body is HTML.
    if (directErr instanceof BlockedUrlError) throw directErr;
    if (!browserFallbackEnabled()) throw directErr;
    // Fall back to Playwright for 403, 406, 429, or any fetch failure
    console.log(
      `[readability] Direct fetch failed (${directErr.message}), falling back to Playwright...`
    );
    try {
      html = await fetchWithBrowser(url);
      fetchedVia = "browser";
    } catch (browserErr: any) {
      if (browserErr instanceof BlockedUrlError) throw browserErr;
      throw new Error(
        `Both direct fetch and Playwright failed for ${url}. ` +
          `Direct: ${directErr.message}. Browser: ${browserErr.message}`
      );
    }
  }

  return parseArticle(html, url, fetchedVia);
}

async function directFetch(url: string): Promise<string> {
  const res = await safeFetch(url, {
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
    // No `redirect` option: `safeFetch` follows the chain itself so that every
    // hop is held to the same policy as the first.
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
    throw new Error(`Not HTML: ${contentType}`);
  }

  // Capped while streaming: a body that under-declares its length, or declares
  // none at all, must not be buffered first and measured afterwards.
  return readCapped(res, MAX_FETCH_BYTES);
}

/**
 * Parse HTML the CALLER fetched (the desktop does this from the user's own
 * machine, whose residential IP gets past bot detection the gateway cannot).
 *
 * Nothing is fetched here, so there is no destination to police — but the URL
 * is still stamped into `source_url`, which the client will turn into a link,
 * so it is held to the same scheme and host-shape rules. Resolution deliberately is NOT checked:
 * this path reaches nothing, and a name that will not resolve from the gateway
 * is no reason to refuse a page the user already has in hand.
 */
export function parseArticleFromHtml(html: string, url: string): AgenticArticle {
  assertUrlShape(url);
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

  const now = Math.floor(Date.now() / 1000);
  return {
    uadp_type: "uadp:article",
    id: `web-agentic-${Date.now()}`,
    // Readability yields no publication date; this is retrieval time, and
    // `derived.synthesized` says so.
    ts: now,
    label: article.title ?? "Untitled",
    title: article.title ?? "Untitled",
    summary: article.excerpt ?? article.textContent.slice(0, 200) + "...",
    body_markdown: article.textContent,
    body_html: article.content ?? "",
    author: { name: article.byline ?? domain },
    source_url: url,
    source_domain: domain,
    read_time_min: readTime,
    image: ogImage ?? undefined,
    fetched_via: fetchedVia,
    derived: {
      by: "gateway",
      from: url,
      method: "structure",
      engine: "mozilla-readability",
      ts: now,
      signals: ["readability"],
      synthesized: ["$.ts"],
    },
  };
}
