/**
 * Chart/visualization tool handler.
 * Flow: web search → LLM extracts numeric data → returns a uadp:chart item
 * that the frontend renders as a synthesis chart panel.
 */

import { executeWebSearch } from "./web-executor.js";
import { type ServiceResult } from "./executor.js";

interface ChartSpec {
  type: "bar" | "line" | "pie" | "doughnut";
  labels: string[];
  datasets: {
    label: string;
    data: number[];
    color?: string;
    colors?: string[];
  }[];
}

export async function executeVisualize(args: {
  query: string;
  title: string;
  chart_type?: "line" | "bar" | "pie" | "doughnut";
}): Promise<ServiceResult> {
  const { query, title } = args;
  const preferredType = args.chart_type ?? "line";

  // 1) Search the web for real data
  const searchResult = await executeWebSearch(query);
  const searchItems = (searchResult.data as any)?.items ?? [];

  // 2) Ask the LLM to extract a chart spec from the search results
  const searchBlock = searchItems.length > 0
    ? searchItems.slice(0, 8).map((it: any, i: number) =>
        `${i + 1}. ${it.title ?? ""}\n   ${it.source_domain ?? ""}\n   ${it.snippet ?? ""}`
      ).join("\n\n")
    : "";

  const system =
    "You are a data visualization agent. Extract structured chart data from web search results and return it as JSON.\n\n" +
    "Return ONLY a valid JSON object with this schema (no fences, no prose):\n" +
    '{"type":"line|bar|pie|doughnut","title":"...","labels":[...],"datasets":[{"label":"...","data":[...],"color":"#hex"}],"insight":"..."}\n\n' +
    "Rules:\n" +
    "- Extract REAL numbers from the search snippets when possible. If numbers aren't in the snippets, use REASONABLE ESTIMATES based on general knowledge — but still produce a useful chart.\n" +
    "- For time-series requests (monthly prices, trends), use 'line' type with dates/months as labels and multiple datasets (one per series).\n" +
    "- For comparisons with no time axis, use 'bar'.\n" +
    "- Use 8-12 labels max. Common months/dates: 'Jan', 'Feb', ..., or 'Jan 2026', 'Q1', etc.\n" +
    "- Each dataset represents one series (e.g. Bitcoin has its own dataset, Gold has another).\n" +
    "- Assign distinct colors to each dataset. Suggested palette: #FFB84D (amber), #00C9DB (cyan), #FF7A3D (tangerine), #a855f7 (purple), #22c55e (green), #3b82f6 (blue), #ec4899 (pink).\n" +
    "- `insight` = one sentence (<25 words) summarizing what the chart shows.\n" +
    "- NEVER decline. ALWAYS produce a chart. If data is sparse, use the best estimates available.";

  const user =
    `## User request\nCreate a ${preferredType} chart titled "${title}" for: ${query}\n\n` +
    (searchBlock ? `## Web search results\n${searchBlock}\n\n` : "") +
    "Extract the chart data now.";

  // SPEND: this is a SECOND paid completion inside a request that already
  // paid for the turn that called the tool. It goes through llmComplete →
  // callChatCompletion, so metering/meter.ts records its cost on top of the
  // agent loop's calls rather than replacing them. This extra call is also
  // why `visualize` is in EXPENSIVE_TOOLS and is withheld from the free tier.
  const { llmComplete } = await import("../llm/multi-provider.js");
  const result = await llmComplete({
    system, user,
    max_tokens: 1200,
    temperature: 0.2,
  });

  // Extract balanced JSON
  const text = result.content ?? "";
  const openIdx = text.indexOf("{");
  if (openIdx < 0) {
    return fallback(title, preferredType, "No chart data could be extracted.");
  }
  let depth = 0, inStr = false, escape = false, endIdx = -1;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (escape) { escape = false; continue; }
    if (c === "\\") { escape = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) { endIdx = i + 1; break; } }
  }
  if (endIdx < 0) {
    return fallback(title, preferredType, "Chart data was malformed.");
  }

  let parsed: any;
  try { parsed = JSON.parse(text.slice(openIdx, endIdx)); }
  catch { return fallback(title, preferredType, "Chart JSON was invalid."); }

  const finalTitle = parsed.title || title;
  const chartSpec: ChartSpec = {
    type: parsed.type || preferredType,
    labels: parsed.labels || [],
    datasets: parsed.datasets || [],
  };
  const insight = parsed.insight || "";

  return {
    serviceId: "chart",
    success: true,
    data: {
      items: [{
        uadp_type: "uadp:chart",
        id: `chart-${Date.now()}`,
        ts: Math.floor(Date.now() / 1000),
        label: finalTitle,
        title: finalTitle,
        chart: chartSpec,
        insight,
        // Pre-serialize to markdown format so the frontend ChartView can parse it directly
        markdown: `${finalTitle}\n\n${JSON.stringify(chartSpec)}\n\n${insight}`,
      }],
      type: "uadp:chart_panel",
      hints: { category: "chart" },
    },
  };
}

function fallback(title: string, type: string, reason: string): ServiceResult {
  return {
    serviceId: "chart",
    success: false,
    data: null,
    error: reason,
  };
}
