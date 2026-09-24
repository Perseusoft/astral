/** UADP service tool definitions for the LLM. */

export interface ServiceTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, any>;
      required: string[];
    };
  };
}

import { SERVICE_BY_ID, UADP_SERVICES as ALL_SERVICES } from "@astral/uadp-core";

const webSearchTool: ServiceTool = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Search the real web using DuckDuckGo. Returns web pages, articles, and content from across the internet. Use this for any user query.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
};

const visualizeTool: ServiceTool = {
  type: "function",
  function: {
    name: "visualize",
    description:
      "Create a data visualization chart/graph. Call this whenever the user asks to 'graph', 'chart', 'plot', 'visualize', 'compare prices', 'show me a trend', or anything visual. Works for ANY topic: finance (Bitcoin, stocks, gold), sports stats, population, climate, anything. The tool fetches real data from the web automatically — you don't need to gather data yourself.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "A concise search query that will surface the data needed, e.g. 'Bitcoin vs Gold monthly price 2026', 'Apple vs Microsoft stock Q1 2026', 'world population by continent 2026'.",
        },
        title: {
          type: "string",
          description: "Short chart title (2-6 words), e.g. 'Bitcoin vs Gold 2026', 'Population by Continent'.",
        },
        chart_type: {
          type: "string",
          enum: ["line", "bar", "pie", "doughnut"],
          description: "line for time series/trends, bar for comparisons, pie for proportions. Default: line for time data, bar otherwise.",
        },
      },
      required: ["query", "title"],
    },
  },
};

/**
 * Services included when intent matching yields zero hits (pure chat,
 * greeting, or dashboard-style query). Kept small so we don't inflate
 * the prompt for queries that likely don't need a tool at all.
 */
const FALLBACK_SERVICE_IDS = ["herald", "stream", "market"];

/** Minimum services to include even when intent is clear (lets the LLM pivot). */
const MIN_SERVICES_INCLUDED = 3;

/**
 * Rank services by how well their keywords match the user's latest message.
 * Returns service ids ordered by score, descending. Services with zero hits
 * are dropped.
 */
function rankServicesByIntent(userText: string): string[] {
  const text = userText.toLowerCase();
  const scored = ALL_SERVICES.map((svc) => {
    const score = svc.keywords.reduce(
      (acc, kw) => acc + (text.includes(kw.toLowerCase()) ? 1 : 0),
      0
    );
    return { id: svc.id, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.id);
}

/**
 * True when the user's latest message contains at least one service keyword.
 * Used by the agent loop to force tool_choice="required" on data intents so
 * smaller models (like Qwen) don't silently skip the tool call on turn 2+
 * just because there's conversation history.
 */
export function hasDataIntent(latestUserText: string): boolean {
  if (!latestUserText.trim()) return false;
  // Dashboard-style queries also count as data intent.
  if (/everything|show me (stuff|all)|i'?m bored|what'?s (new|happening)|dashboard|home$/i.test(latestUserText)) {
    return true;
  }
  if (hasChartIntent(latestUserText)) return true;
  return rankServicesByIntent(latestUserText).length > 0;
}

/**
 * True when the user wants a visualization. Used to force the `visualize`
 * tool so chatty models (Qwen, smaller NIM-hosted models) don't just narrate
 * a chart instead of actually calling the tool.
 */
export function hasChartIntent(text: string): boolean {
  if (!text.trim()) return false;
  return /\b(graph|graphic|chart|plot|visuali[sz]e|bar chart|line chart|pie chart|compare.*(price|stock|data|stats)|(price|stock|trend|performance).*chart)\b/i.test(text);
}

/**
 * Pick which UADP services to advertise to the LLM for this turn.
 * Drops ~80% of the prompt weight when the intent is narrow (e.g. "videos"
 * only ships the Stream tool plus 2 fallbacks so the LLM can pivot).
 */
function selectRelevantServices(latestUserText: string): Set<string> {
  if (!latestUserText.trim()) {
    return new Set(FALLBACK_SERVICE_IDS);
  }

  // Dashboard / "show me everything" intents should see all services.
  const broad = /everything|show me (stuff|all)|i'?m bored|what'?s (new|happening)|dashboard|home$/i;
  if (broad.test(latestUserText)) {
    return new Set(ALL_SERVICES.map((s) => s.id));
  }

  const ranked = rankServicesByIntent(latestUserText);
  if (ranked.length === 0) {
    // No keyword matched — ship the small fallback set.
    return new Set(FALLBACK_SERVICE_IDS);
  }

  // Pad to MIN_SERVICES_INCLUDED so the LLM can choose a neighboring service.
  const picked = new Set(ranked);
  for (const id of FALLBACK_SERVICE_IDS) {
    if (picked.size >= MIN_SERVICES_INCLUDED) break;
    picked.add(id);
  }
  return picked;
}

/**
 * Tools that are safe to expose when the user has not enabled demo mode.
 * These tools either operate on public data or require no user identity.
 * All user-scoped services (social feed, banking, email, etc.) are excluded.
 */
export const PUBLIC_SAFE_TOOLS: ReadonlySet<string> = new Set([
  "web_search",
  "visualize",
  "search_herald",
  "search_market",
  "search_stream",
  "search_lyra",
  "search_compass",
  "search_flame",
  "get_directions",
]);

/**
 * Tools whose execution costs materially more than a normal turn and which
 * are therefore withheld from the free tier.
 *
 * `visualize` runs a web search and then a SECOND paid LLM completion (see
 * agent/visualize.ts) purely to extract a chart spec — roughly 2-3x the cost
 * of the turn that triggered it.
 *
 * This is a budget control, unrelated to PUBLIC_SAFE_TOOLS above (which is
 * about which UADP services are reachable).
 */
export const EXPENSIVE_TOOLS: ReadonlySet<string> = new Set(["visualize"]);

/**
 * Build tool definitions for the LLM — search + action tools.
 * When `latestUserText` is provided (UADP mode), the search_* tool set is
 * trimmed to services whose keywords match the user's intent. This cuts
 * prompt tokens by ~60–70% compared to always shipping all 14 tool defs.
 *
 * When `demoMode` is false (the default), the returned list is further
 * restricted to PUBLIC_SAFE_TOOLS — tools that do not touch user identity
 * or fake account data. Pass `demoMode: true` only when the user has
 * explicitly opted into demo mode in Settings.
 *
 * `allowExpensiveTools` is a separate, SPEND concern (not a data-access one):
 * pass false for free-tier requests to drop EXPENSIVE_TOOLS. See below.
 */
export function buildTools(
  mode: "uadp" | "web" = "uadp",
  latestUserText: string = "",
  demoMode: boolean = false,
  allowExpensiveTools: boolean = true
): ServiceTool[] {
  const allowedIds = selectRelevantServices(latestUserText);

  // Search tools — one per relevant service
  const searchTools: ServiceTool[] = ALL_SERVICES.filter((svc) =>
    allowedIds.has(svc.id)
  ).map((svc) => ({
    type: "function" as const,
    function: {
      name: `search_${svc.id}`,
      description: `Search ${svc.id} service. ${svc.description}. Call this when the user wants data from this service.`,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query extracted from the user's request",
          },
          endpoint: {
            type: "string",
            enum: ["/uadp/v1/search", "/uadp/v1/feed", "/uadp/v1/accounts", "/uadp/v1/items", "/uadp/v1/events", "/uadp/v1/inbox"],
            description: "Which endpoint to call. Use /search for queries, /feed for timelines, /accounts for banking, /items for listings, /events for calendar, /inbox for email",
          },
        },
        required: ["query"],
      },
    },
  }));

  // Action tools — cross-service write operations
  const actionTools: ServiceTool[] = [
    {
      type: "function",
      function: {
        name: "compose_email",
        description: "Open the email compose form for the user to send an email. Call this when the user wants to write, send, or compose an email.",
        parameters: {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient email address (if known)" },
            subject: { type: "string", description: "Email subject line" },
            body: { type: "string", description: "Email body text (draft)" },
          },
          required: [],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "create_calendar_event",
        description: "Open the calendar event creation form. Call this when the user wants to add, create, or schedule an event.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Event title" },
            date: { type: "string", description: "Event date (YYYY-MM-DD)" },
            time: { type: "string", description: "Event start time (HH:MM)" },
            duration_minutes: { type: "number", description: "Duration in minutes" },
            location: { type: "string", description: "Event location (if specified)" },
          },
          required: ["title"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "request_ride",
        description: "Request a ride or taxi (Uber, Bolt, Lyft style). Call this when the user wants to order a taxi, get a ride, or go somewhere.",
        parameters: {
          type: "object",
          properties: {
            from: { type: "string", description: "Pickup location" },
            to: { type: "string", description: "Destination" },
            ride_type: { type: "string", enum: ["economy", "comfort", "premium", "xl"], description: "Ride category" },
          },
          required: ["to"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "get_directions",
        description: "Get navigation directions between two places. Call this when the user asks how to get somewhere, wants directions, or needs a route.",
        parameters: {
          type: "object",
          properties: {
            from: { type: "string", description: "Origin (defaults to user's current location if not specified)" },
            to: { type: "string", description: "Destination" },
            mode: { type: "string", enum: ["driving", "walking", "cycling", "transit"], description: "Transport mode" },
          },
          required: ["to"],
        },
      },
    },
  ];

  let tools: ServiceTool[];
  if (mode === "web") {
    tools = [webSearchTool, visualizeTool, ...actionTools];
  } else {
    tools = [...searchTools, visualizeTool, ...actionTools];
  }

  if (!demoMode) {
    tools = tools.filter((t) => PUBLIC_SAFE_TOOLS.has(t.function.name));
  }

  // Spend gate — orthogonal to demoMode above. `visualize` is the single most
  // expensive action the agent can take: a web search PLUS an extra paid
  // completion to extract the chart spec, on top of the turn that called it.
  // The free tier exists to demo UADP rendering, not to fund chart research,
  // so it does not get offered the tool at all. Removing it from the tool list
  // (rather than refusing at execution time) means the model never proposes it
  // and no tokens are wasted on a rejection round-trip.
  if (!allowExpensiveTools) {
    tools = tools.filter((t) => !EXPENSIVE_TOOLS.has(t.function.name));
  }

  return tools;
}
