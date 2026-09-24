/** Executes UADP service calls decided by the LLM. */

import { config } from "../config.js";
import { SERVICE_PORTS, SERVICE_BY_ID } from "@astral/uadp-core";

/** Actual search/data endpoints per service (from UADP manifests). */
const SEARCH_ENDPOINTS: Record<string, string[]> = {
  nova:    ["/uadp/v1/search", "/uadp/v1/feed"],
  pulse:   ["/uadp/v1/explore", "/uadp/v1/feed"],
  orbit:   ["/uadp/v1/accounts"],
  zinc:    ["/uadp/v1/accounts", "/uadp/v1/transactions"],
  market:  ["/uadp/v1/products/search", "/uadp/v1/products"],
  stream:  ["/uadp/v1/search", "/uadp/v1/feed"],
  echo:    ["/uadp/v1/search", "/uadp/v1/inbox"],
  herald:  ["/uadp/v1/search", "/uadp/v1/feed/latest"],
  lyra:    ["/uadp/v1/liked", "/uadp/v1/recently-played", "/uadp/v1/search"],
  vortex:  ["/uadp/v1/catalog", "/uadp/v1/search"],
  beacon:  ["/uadp/v1/search", "/uadp/v1/inbox"],
  compass: ["/uadp/v1/search", "/uadp/v1/rides"],
  flame:   ["/uadp/v1/restaurants", "/uadp/v1/search", "/uadp/v1/orders"],
  atlas:   ["/uadp/v1/events", "/uadp/v1/search"],
};

function serviceUrl(serviceId: string): string {
  if (config.uadpBaseUrl) return `${config.uadpBaseUrl.replace(/\/$/, "")}/${serviceId}`;
  const port = SERVICE_PORTS[serviceId];
  return port ? `http://localhost:${port}` : "";
}

export interface ServiceResult {
  serviceId: string;
  success: boolean;
  data: any;
  error?: string;
}

/** Resolve the UADP bearer token. Fails closed in production when unset. */
function resolveUadpToken(): string {
  const t = process.env.UADP_DEV_TOKEN;
  if (t && t.length > 0) return t;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "UADP_DEV_TOKEN is not set. Refusing to use the literal 'dev-token' fallback in production."
    );
  }
  return "dev-token";
}

const MAX_UADP_RESPONSE_BYTES = parseInt(process.env.GATEWAY_MAX_UADP_BYTES ?? "10485760", 10); // 10 MB default

async function tryFetch(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${resolveUadpToken()}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;

    // Cap response size — a hostile/buggy UADP service could exhaust memory.
    const contentLength = parseInt(res.headers.get("content-length") ?? "0", 10);
    if (contentLength > MAX_UADP_RESPONSE_BYTES) return null;

    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_UADP_RESPONSE_BYTES) return null;
    const data = JSON.parse(new TextDecoder().decode(buf));
    const hasData = data?.items?.length > 0
      || data?.accounts?.length > 0
      || data?.conversations?.length > 0
      || data?.events?.length > 0
      || data?.emails?.length > 0
      || data?.restaurants?.length > 0
      || data?.tracks?.length > 0;
    if (hasData) {
      return data;
    }
    return null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Action tool handlers — simulate write operations for demo
// ---------------------------------------------------------------------------

function handleAction(toolName: string, args: Record<string, any>): ServiceResult | null {
  // SECURITY: every action tool returns a "draft" marked needs_confirm=true
  // and executed=false. No side effect fires until the UI collects an explicit
  // user click. This prevents indirect prompt injection (a hostile UADP
  // service instructing the LLM to e.g. compose_email to an attacker) from
  // causing any real-world action.
  switch (toolName) {
    case "compose_email":
      return {
        serviceId: "echo",
        success: true,
        data: {
          action: "compose_email",
          prefill: { to: args.to ?? "", subject: args.subject ?? "", body: args.body ?? "" },
          uadp_type: "action:compose_email",
          needs_confirm: true,
          executed: false,
        },
      };

    case "create_calendar_event":
      return {
        serviceId: "atlas",
        success: true,
        data: {
          action: "create_calendar_event",
          prefill: {
            title: args.title ?? "",
            date: args.date ?? new Date().toISOString().split("T")[0],
            time: args.time ?? "09:00",
            duration_minutes: args.duration_minutes ?? 60,
            location: args.location ?? "",
          },
          uadp_type: "action:create_event",
          needs_confirm: true,
          executed: false,
        },
      };

    case "request_ride":
      return {
        serviceId: "compass",
        success: true,
        data: {
          items: [
            {
              uadp_type: "uadp:transport",
              id: `ride-${Date.now()}`,
              ts: Math.floor(Date.now() / 1000),
              label: `Ride to ${args.to}`,
              type: "car",
              from: { name: args.from ?? "Current location" },
              to: { name: args.to },
              status: "draft", // was "searching" — not fired until user confirms
              price: { value: Math.floor(Math.random() * 20) + 5, currency: "USD" },
              duration_s: Math.floor(Math.random() * 1800) + 300,
              distance_m: Math.floor(Math.random() * 15000) + 1000,
              needs_confirm: true,
              executed: false,
            },
          ],
          hints: { category: "transport", needs_confirm: true },
        },
      };

    case "get_directions":
      return {
        serviceId: "compass",
        success: true,
        data: {
          items: [
            {
              uadp_type: "uadp:route",
              id: `route-${Date.now()}`,
              ts: Math.floor(Date.now() / 1000),
              label: `Directions to ${args.to}`,
              origin: { name: args.from ?? "Current location" },
              destination: { name: args.to },
              transport_mode: args.mode ?? "driving",
              duration_s: Math.floor(Math.random() * 3600) + 600,
              distance_m: Math.floor(Math.random() * 30000) + 2000,
              steps: [
                { instruction: `Head towards ${args.to}` },
                { instruction: "Continue on main road" },
                { instruction: `Arrive at ${args.to}` },
              ],
            },
          ],
          hints: { category: "maps" },
        },
      };

    default:
      return null;
  }
}

export async function executeToolCall(
  toolName: string,
  args: Record<string, any>
): Promise<ServiceResult> {
  // Check if this is an action tool (not a search)
  const actionResult = handleAction(toolName, args);
  if (actionResult) return actionResult;

  const serviceId = toolName.replace("search_", "");
  const service = SERVICE_BY_ID[serviceId];
  if (!service) return { serviceId, success: false, data: null, error: `Unknown service: ${serviceId}` };

  const base = serviceUrl(serviceId);
  if (!base) return { serviceId, success: false, data: null, error: `No URL for: ${serviceId}` };

  const query = args.query ?? "";
  const endpoints = SEARCH_ENDPOINTS[serviceId] ?? ["/uadp/v1/search", "/uadp/v1/feed"];

  // Build query variations: "macbook pro review" → "macbook pro" → "macbook"
  // Capped to avoid unbounded endpoints × variations fan-out on long queries.
  const MAX_VARIATIONS = 4;
  const variations: string[] = [];
  if (query) {
    const words = query.split(/\s+/).filter((w: string) => w.length > 2);
    const seen = new Set<string>();
    seen.add(query);
    variations.push(query);
    for (let i = words.length - 1; i >= 1 && variations.length < MAX_VARIATIONS; i--) {
      const v = words.slice(0, i).join(" ");
      if (!seen.has(v)) {
        seen.add(v);
        variations.push(v);
      }
    }
  }

  // Try each endpoint with each query variation
  for (const ep of endpoints) {
    if (variations.length > 0) {
      for (const q of variations) {
        const data = await tryFetch(`${base}${ep}?q=${encodeURIComponent(q)}`);
        if (data) return { serviceId, success: true, data };
      }
    }
    // Also try without query (for feeds, accounts, etc.)
    const data = await tryFetch(`${base}${ep}`);
    if (data) return { serviceId, success: true, data };
  }

  // ── UADP came back empty — auto-fallback to web search ───────────────────
  // Keeps the user flow working when Cosmos has no matching data. Web results
  // render as uadp:web_result cards (same shape the WebResult component expects).
  if (query) {
    try {
      const { executeWebSearch } = await import("./web-executor.js");
      // Prefix the query with the service persona so results feel on-topic.
      const contextualQuery = `${query} ${service.label ?? serviceId}`;
      const webRes = await executeWebSearch(contextualQuery);
      if (webRes.success && (webRes.data as any)?.items?.length > 0) {
        return {
          serviceId,
          success: true,
          data: {
            ...(webRes.data as any),
            fallback_from: serviceId,
            type: "uadp:web_search",
          },
        };
      }
    } catch (e) {
      console.warn(`[executor] web fallback failed for ${serviceId}:`, (e as any)?.message);
    }
  }

  return { serviceId, success: false, data: null, error: "No data found" };
}
