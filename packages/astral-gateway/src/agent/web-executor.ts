/** Fetches DuckDuckGo HTML search results and normalizes them to the UADP ServiceResult format. */

import { type ServiceResult } from "./executor.js";

export async function executeWebSearch(query: string): Promise<ServiceResult> {
  const startTime = Date.now();

  // Fetch DuckDuckGo HTML lite
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Astral/1.0)" },
    signal: AbortSignal.timeout(8000),
  });
  const html = await res.text();

  // Parse results with regex
  const items = parseResults(html);

  return {
    serviceId: "web",
    success: items.length > 0,
    data: {
      items,
      type: "uadp:web_search",
      query,
      response_time_ms: Date.now() - startTime,
    },
    error: items.length === 0 ? "No results found" : undefined,
  };
}

function parseResults(html: string): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];

  // Extract result links: class="result__a" href="..."
  const linkRegex = /class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs;
  // Extract snippets: class="result__snippet">...</span>
  const snippetRegex = /class="result__snippet">(.*?)<\/span>/gs;

  const links = [...html.matchAll(linkRegex)];
  const snippets = [...html.matchAll(snippetRegex)];

  for (let i = 0; i < links.length && i < 10; i++) {
    const rawUrl = links[i][1];
    // DDG wraps URLs: //duckduckgo.com/l/?uddg=https%3A%2F%2F...
    const uddgMatch = rawUrl.match(/uddg=([^&]+)/);
    const resolvedUrl = uddgMatch ? decodeURIComponent(uddgMatch[1]) : rawUrl;

    const title = links[i][2].replace(/<[^>]+>/g, "").trim();
    const snippet = (snippets[i]?.[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .trim();

    // Extract domain
    let domain = "";
    try {
      domain = new URL(resolvedUrl).hostname.replace("www.", "");
    } catch {
      // ignore invalid URLs
    }

    if (title && resolvedUrl) {
      items.push({
        uadp_type: "uadp:web_result",
        id: `web-${i}-${Date.now()}`,
        ts: Math.floor(Date.now() / 1000),
        label: title,
        title,
        url: resolvedUrl,
        snippet,
        source_domain: domain,
        favicon_url: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`,
      });
    }
  }

  return items;
}
