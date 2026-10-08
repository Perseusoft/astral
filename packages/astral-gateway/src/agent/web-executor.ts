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
  // Extract snippets. DuckDuckGo currently closes this block with </a>, not
  // </span>: the snippet text sits inside the result link. The old pattern
  // only accepted </span> and so matched ZERO snippets against live HTML —
  // verified against a real response: 10 links, 0 snippets. Every web answer
  // was therefore built from titles and URLs with no body text at all, which
  // degraded silently because links still parsed. Accept either closing tag
  // so a future markup change does not reintroduce the same silent failure.
  const snippetRegex = /class="result__snippet"[^>]*>(.*?)<\/(?:a|span|div)>/gs;

  const links = [...html.matchAll(linkRegex)];
  const snippets = [...html.matchAll(snippetRegex)];

  // Loud signal for the next time the markup moves. Links parsing while
  // snippets do not is exactly the shape of the bug above, and it is
  // invisible from the outside: the caller still gets results, just empty ones.
  if (links.length > 0 && snippets.length === 0) {
    console.warn(
      "[web-executor] parsed %d links but 0 snippets — DuckDuckGo markup likely changed; " +
        "search results will have no body text",
      links.length
    );
  }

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
        // No `favicon_url`. It used to be
        // `https://www.google.com/s2/favicons?domain=…`, which meant a single
        // search told Google all ten domains the user was about to consider —
        // from a result list the user had not clicked on and might never click
        // on. The site's own `/favicon.ico` is a much smaller claim, but here
        // it is still ten requests to ten third parties the user never chose to
        // contact, announcing a search they only ran. `source_domain` is on the
        // object and a letter mark drawn from it costs no request at all.
      });
    }
  }

  return items;
}

/* ────────────────────────────────────────────────────────────────────────
 * Search as a tool, not as a brain
 * ──────────────────────────────────────────────────────────────────────── */

/** What `POST /v1/web/search` answers with. */
export interface WebSearchOnlyResult {
  /** The query that was run, echoed so the caller can label the turn. */
  query: string;
  /**
   * Whether a search was actually performed. `true` with an empty `items` means
   * the web had nothing; `false` means the search itself did not happen. Those
   * are different things to tell a user and the client words them differently.
   */
  searched: boolean;
  /** `uadp:web_result` objects, exactly as `executeWebSearch` produced them. */
  items: Record<string, unknown>[];
  response_time_ms: number;
  /** Present only when `searched` is false. Never a stack trace. */
  error?: string;
}

/**
 * Run one search and return the results, with no model involved.
 *
 * ## Why this exists
 *
 * Web mode on the desktop used to be `POST /v1/chat` with `mode: "web"`: the
 * gateway searched AND reasoned, on the operator's provider keys. That made the
 * user's model pick unhonourable on every web turn — forwarding an arbitrary
 * OpenRouter model id would have asked the operator to pay for whatever model
 * the user named — so a user who had configured BYOK precisely so that *he*
 * paid got the operator's Llama instead, twice, and reported it as Astral
 * ignoring his choice.
 *
 * Splitting the search off fixes that without the key ever leaving the user's
 * machine. A DuckDuckGo HTML scrape costs the operator a single fetch and no
 * tokens at all, so the gateway can keep serving it to everyone; the reasoning
 * moves to the device, where the key already lives (`crates/llm-client` reads
 * it from the OS keychain per call and never returns it). The gateway serves
 * the results, the user's model does the thinking, and the status line names
 * the model that actually answered.
 *
 * ## Injectable executor
 *
 * `exec` defaults to the real scraper and is overridden only by tests — the
 * shape of this response is a contract with Rust (`AstralMind::read_web_only`)
 * and asserting it must not require a live DuckDuckGo request.
 */
export async function webSearchOnly(
  query: string,
  exec: (q: string) => Promise<ServiceResult> = executeWebSearch
): Promise<WebSearchOnlyResult> {
  const startTime = Date.now();
  const trimmed = query.trim();

  try {
    const result = await exec(trimmed);
    const data = (result.data ?? {}) as { items?: unknown };
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    // `searched: true` even when `items` is empty. `executeWebSearch` reports
    // `success: false` for a zero-result page, which is not the same event as a
    // search that could not run — conflating them is how "the web has nothing
    // about that" came out as "I could not search", and vice versa.
    return {
      query: trimmed,
      searched: true,
      items,
      response_time_ms: Date.now() - startTime,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn("[web-search] nothing searched for %o: %s", trimmed, message);
    return {
      query: trimmed,
      searched: false,
      items: [],
      response_time_ms: Date.now() - startTime,
      error: "search_unavailable",
    };
  }
}
