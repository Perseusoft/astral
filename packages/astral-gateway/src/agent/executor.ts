/** Executes UADP service calls decided by the LLM. */

import { firstNonEmptyInOrder } from "./first-non-empty.js";
import { config } from "../config.js";
import { SERVICE_PORTS, SERVICE_BY_ID } from "@astral/uadp-core";
import {
  acceptLanguageHeader,
  type ContentLanguageReport,
  type LanguagePreference,
} from "./content-language.js";
import { negotiateResponse } from "./content-language-flow.js";
import { languageInfoFromManifest, type ServiceLanguageInfo } from "./service-languages.js";
import {
  manifestPublisher,
  manifestSurface,
  serviceManifest,
  type ServiceSurface,
} from "./service-manifest.js";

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

/**
 * A service id is a slug, and only a slug.
 *
 * It is pasted onto a base URL below, and `/v1/uadp/translate` takes it from a
 * request body, so the one thing it must not be able to do is change which URL
 * that is. A `?` would turn the rest of the path into a query, a `..` would
 * walk out of the service, and a `@` on a base with no path of its own would
 * hand the host to whatever followed it. None of those are service ids.
 */
const SERVICE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Base URL of a UADP service: the configured Cosmos host, or a local dev port.
 * `""` for anything that is not a service id — every caller already treats an
 * empty base as "unknown service" and refuses.
 */
export function serviceUrl(serviceId: string): string {
  if (!SERVICE_ID_RE.test(serviceId)) return "";
  if (config.uadpBaseUrl) return `${config.uadpBaseUrl.replace(/\/$/, "")}/${serviceId}`;
  const port = SERVICE_PORTS[serviceId];
  return port ? `http://localhost:${port}` : "";
}

export interface ServiceResult {
  serviceId: string;
  success: boolean;
  data: any;
  error?: string;
  /**
   * What language the user asked this service for, what it answered in, and
   * whether anything was machine-translated (§19).
   *
   * Carried on the result and not only in the HTTP exchange, because the payload
   * outlives the exchange: it goes to the model, into the chat history, into a
   * saved layout and into TTS, and at every one of those places "what language
   * is this in?" still has to be answerable. Absent on results that were never
   * negotiated (action drafts, the web-search fallback).
   */
  language?: ContentLanguageReport;
  /**
   * Who published this data: the UADP manifest's `provider` block, forwarded in
   * whatever shape it was published in — a bare hostname string or
   * `{ name, domain }`.
   *
   * Named `publisher` and not `provider` on purpose. The same JSON body carries
   * `AgentResponse.provider`, which is the *LLM* that served the turn, and
   * `ExecuteOptions.provider`, which pins the model for a translation call. Those
   * are Astral's infrastructure; this is the organisation whose name the client
   * prints in its own chrome, above their content. Collapsing the two names would
   * eventually put "from Groq" over a bank statement.
   *
   * Absent when the service publishes nothing usable, with no placeholder
   * substituted. The client then renders "Unidentified source" and refuses to
   * paint that service's declared surface — which is the control working, not a
   * gap to paper over. It is also absent on results that never came from a UADP
   * manifest at all: action drafts and the web-search fallback.
   */
  publisher?: unknown;
  /**
   * The service's map of itself: the manifest's `navigation` block, its `i18n`
   * overlay, and `languages.content` (§18).
   *
   * Without these the client can still build a menu, but only out of the
   * `links[]` that happen to be on a response — ten flat destinations with
   * labels derived from slugs, instead of eleven grouped under the publisher's
   * own headings, in the publisher's own words, in the reader's language, with
   * "this page exists only in English" known BEFORE anything is fetched.
   *
   * The three names are fixed, not chosen here: the client already reads
   * `navigation`, `i18n` and `content_languages`, and the Rust agent sends the
   * same three. A fourth spelling on a third transport is how a finished
   * feature goes quietly inert.
   *
   * Each is absent — never null, never an empty object — when the service
   * published nothing, because "declares no navigation" and "says nothing about
   * navigation" are different facts and the client tells them apart.
   */
  navigation?: unknown;
  i18n?: unknown;
  content_languages?: string[];
  /**
   * The manifest's `ai_hints.rendering` block, verbatim — where a service's
   * declared theme lives (§17, §20).
   *
   * This is the difference between a panel that looks like the publisher and a
   * panel that looks like every other panel. With it the client draws the
   * service's nav bar, its brand lockup and its surface; without it there is no
   * themed region at all, whatever `mark_url` says, because the theme is what
   * the region is made of and the mark is only one thing inside it.
   *
   * `rendering`, not the whole `ai_hints`: `description` and `key_concepts` are
   * prose written for a model to read in a prompt, nothing downstream renders
   * them, and shipping them would put untrimmed service-controlled text in the
   * client's store because it shared a parent key. See `manifestRendering`.
   *
   * Absent when the service published nothing, never `null` — and forwarded
   * unvalidated, because `ThemeSchema` in the renderer is the trust boundary
   * and a gateway that pre-digested it could only restate or contradict it.
   */
  rendering?: unknown;
  /**
   * Where the client may load this service's brand mark from (§20.3).
   *
   * A path on the gateway, never the publisher's own URL: the bytes were
   * fetched once, by us, alongside the manifest, so a reader who loads it tells
   * the publisher nothing. Absent when nothing was declared or the proxy
   * refused what was — including every SVG until a rasteriser lands — and the
   * client then draws the monogram, which is a complete lockup.
   */
  mark_url?: string;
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

/** A response body plus the one header that says what language it is in. */
interface FetchedPayload {
  data: any;
  /** `Content-Language`, or null when the service sent none. Never guessed here. */
  contentLanguage: string | null;
}

/**
 * Fetch one UADP endpoint.
 *
 * `acceptLanguage` is the user's language preference, built by
 * `acceptLanguageHeader` — the user's own tag first at q=1, because a static
 * service reads the first tag and never weighs `q` (§19.2, §19.10). An empty
 * string means no preference travelled and the header is omitted, which is an
 * honest `not_negotiated` rather than a request for English.
 */
async function tryFetch(url: string, acceptLanguage: string): Promise<FetchedPayload | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${resolveUadpToken()}`,
        ...(acceptLanguage ? { "Accept-Language": acceptLanguage } : {}),
      },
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
      return { data, contentLanguage: res.headers.get("content-language") };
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

export interface ExecuteOptions {
  /**
   * The user's content-language preference. Null (or absent) sends no
   * `Accept-Language` and reports `not_negotiated` — a caller that has no
   * preference must not have English invented for it.
   */
  language?: LanguagePreference | null;
  /** Provider pin for any translation call, mirroring the chat request's. */
  provider?: string;
  /** Services for which the user authorised sending `elevated` content to a remote model. */
  elevatedAuthorized?: ReadonlySet<string>;
  /**
   * Re-read each service's manifest instead of trusting the ten-minute cache.
   *
   * Set only when the user asked for this turn — the reload button on a panel.
   * See `ManifestReadOptions.force`.
   */
  refreshManifest?: boolean;
}

export async function executeToolCall(
  toolName: string,
  args: Record<string, any>,
  opts: ExecuteOptions = {}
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

  // ── Language, before the first request ───────────────────────────────────
  // The manifest has to be read first: `languages.content` is what lets the
  // header cover the service's declared variants (asking for `es` where only
  // `es-ES` is declared matches nothing otherwise), and it is the only thing
  // that can tell "this service has no Spanish" apart from "this endpoint
  // answered in English". Cached per service, so this is one extra request per
  // service every ten minutes, not one per tool call. A manifest we cannot read
  // degrades to §19.11's assumption instead of blocking the fetch.
  //
  // One read, three readers. The manifest is fetched here and everything the
  // result carries about the service is derived from those same bytes:
  // languages for negotiation, `provider` for attribution, and the §18 map for
  // the navigation menu. Three separate helper calls would have been three
  // cache lookups — and, the moment `force` exists, three network round trips
  // for one press of a reload button.
  const pref = opts.language ?? null;
  const manifest = await serviceManifest(base, { force: opts.refreshManifest ?? false });
  const info: ServiceLanguageInfo = pref
    ? languageInfoFromManifest(manifest)
    : { languages: { default: "en", content: ["en"], negotiation: "accept_language" }, declared: false, elevated: false };
  const acceptLanguage = pref ? acceptLanguageHeader(pref, info.languages.content) : "";

  // Who published this, and the map of where else it lives. Read
  // unconditionally — unlike the languages block, which is only needed when a
  // preference travelled, attribution is needed on every fetch: a user with no
  // language preference must not end up unable to see who a panel came from,
  // and the service must not lose its right to paint over a setting that has
  // nothing to do with it. The menu is the same argument: which pages a service
  // has does not depend on what language the reader asked for.
  const publisher = manifestPublisher(manifest);
  const surface: ServiceSurface = manifestSurface(manifest, base);

  const negotiate = async (payload: FetchedPayload): Promise<ServiceResult> => {
    const language = await negotiateResponse({
      serviceId,
      info,
      pref,
      data: payload.data,
      contentLanguage: payload.contentLanguage,
      acceptLanguage,
      ...(opts.provider ? { provider: opts.provider } : {}),
      elevatedAuthorized: opts.elevatedAuthorized?.has(serviceId) ?? false,
    });
    return {
      serviceId,
      success: true,
      data: payload.data,
      language,
      // Spread so an unusable `provider` stays absent from the JSON rather than
      // arriving as `publisher: null`, which a client would have to special-case
      // and which reads like a value the service published.
      ...(publisher !== undefined ? { publisher } : {}),
      // Same rule, same reason: `manifestSurface` only puts a key here when the
      // service actually published that block.
      ...surface,
    };
  };

  // Try each endpoint; within one, every query variation (and the bare
  // endpoint, for feeds/accounts) is fetched in parallel and the first
  // non-empty result in PRIORITY order wins — same answer as the old
  // sequential loop, without paying each 5 s timeout one after another.
  for (const ep of endpoints) {
    const attempts: Array<() => Promise<FetchedPayload | null>> = variations.map(
      (q) => () => tryFetch(`${base}${ep}?q=${encodeURIComponent(q)}`, acceptLanguage)
    );
    attempts.push(() => tryFetch(`${base}${ep}`, acceptLanguage));
    const payload = await firstNonEmptyInOrder(attempts);
    if (payload) return negotiate(payload);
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
        // No `publisher`, deliberately, even though `serviceId` is a UADP
        // service's: these items came off the open web, not out of that service's
        // manifest, and attributing them to it would be a false claim about
        // provenance — the precise claim the attribution header exists to make
        // trustworthy.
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
