/** Gateway configuration loaded from environment variables. */

import { DEFAULT_MAX_BODY_BYTES } from "./limits.js";
import { loadProviderChain, type ProviderConfig } from "./llm/providers.js";

// --- Validate critical env vars before building the config object ---

const port = parseInt(process.env.GATEWAY_PORT ?? "4030", 10);
if (isNaN(port)) throw new Error("GATEWAY_PORT must be a number");

const temperature = parseFloat(process.env.GATEWAY_LLM_TEMPERATURE ?? "0.3");
if (isNaN(temperature)) throw new Error("GATEWAY_LLM_TEMPERATURE must be a number");

const maxTokens = parseInt(process.env.GATEWAY_LLM_MAX_TOKENS ?? "2000", 10);
if (isNaN(maxTokens)) throw new Error("GATEWAY_LLM_MAX_TOKENS must be a number");

// Published in this package's own .env.example and in repo docs as the
// example value. It is long enough (49 chars) to pass a length-only check,
// so it must be explicitly denylisted — anyone can read it and forge JWTs.
const PLACEHOLDER_JWT_SECRET = "dev-secret-change-in-production-minimum-32-chars!!";

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be set and be at least 32 characters");
}
if (jwtSecret === PLACEHOLDER_JWT_SECRET) {
  throw new Error(
    "JWT_SECRET is set to the published placeholder value from .env.example. Generate a real secret: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
  );
}

/* ── Spend metering / free-tier quotas ───────────────────────────────────
 *
 * The gateway serves a free, keyless tier. Users who bring their own
 * OpenRouter key bypass the gateway entirely (the desktop calls OpenRouter
 * direct), so none of these limits touch them.
 *
 * The operator's ceiling is a hard one: the monthly budget must not be
 * exceedable, regardless of how many callers or forged device ids appear.
 */

/*
 * Largest request body the server will accept; Bun answers 413 above it, before
 * any hook or handler runs. The largest legitimate request is
 * POST /v1/agent/readability with client-fetched `html`; `src/limits.ts` states
 * the arithmetic that makes the default cover that route's largest schema-legal
 * body, and a test pins it. Every other route is far below it. Lower it if no
 * client sends `html`.
 */
const maxBodyBytes = parseInt(process.env.GATEWAY_MAX_BODY_BYTES ?? String(DEFAULT_MAX_BODY_BYTES), 10);
if (isNaN(maxBodyBytes) || maxBodyBytes < 1024) {
  throw new Error("GATEWAY_MAX_BODY_BYTES must be an integer >= 1024");
}

/*
 * Per-minute request ceilings. These bound how FAST the free tier can be
 * consumed, not how MUCH it can cost — GATEWAY_MONTHLY_BUDGET_USD is the
 * spend control. Do not lower these believing they cap the bill; they only
 * throttle throughput, and 5/min made ordinary conversation unusable.
 */
const rateLimitAnonymous = parseInt(process.env.GATEWAY_RATE_LIMIT_ANONYMOUS ?? "30", 10);
if (isNaN(rateLimitAnonymous) || rateLimitAnonymous < 1) {
  throw new Error("GATEWAY_RATE_LIMIT_ANONYMOUS must be a positive integer");
}

const rateLimitAuthenticated = parseInt(process.env.GATEWAY_RATE_LIMIT_AUTHENTICATED ?? "30", 10);
if (isNaN(rateLimitAuthenticated) || rateLimitAuthenticated < 1) {
  throw new Error("GATEWAY_RATE_LIMIT_AUTHENTICATED must be a positive integer");
}

/*
 * Operator devices exempt from the PER-DEVICE DAILY quota only.
 *
 * They are deliberately NOT exempt from GATEWAY_MONTHLY_BUDGET_USD. The id
 * travels in a client-supplied header, so a leaked id (a screen recording,
 * an issue, a log) would otherwise become a bearer credential against the
 * operator's wallet. Keeping the monthly ceiling means the worst case of a
 * leak is an unfair share of the budget, never an unbounded bill. If the
 * operator needs more room they raise the budget explicitly.
 */
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unmeteredDeviceIds: ReadonlySet<string> = new Set(
  (process.env.GATEWAY_UNMETERED_DEVICE_IDS ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)
    .map((id) => {
      if (!UUID_V4_RE.test(id)) {
        throw new Error(
          `GATEWAY_UNMETERED_DEVICE_IDS contains a value that is not a UUID v4: "${id}"`
        );
      }
      return id;
    })
);

const monthlyBudgetUsd = parseFloat(process.env.GATEWAY_MONTHLY_BUDGET_USD ?? "40");
if (isNaN(monthlyBudgetUsd) || monthlyBudgetUsd < 0) {
  throw new Error("GATEWAY_MONTHLY_BUDGET_USD must be a non-negative number");
}

/**
 * Per-device requests per UTC day. Default 20.
 *
 * Arithmetic behind the 20, against the $40/month ceiling:
 *   - A free-tier agent turn is capped at GATEWAY_FREE_MAX_TOKENS (800) output
 *     and typically runs 2–3 LLM calls (tool call → tool result → answer) with
 *     a few thousand prompt tokens each: call it ~10k tokens per request.
 *   - Priced at the conservative fallback rate of $1.00 / 1M tokens, that is
 *     ~$0.01 per request.
 *   - 20 requests/day x 30 days x $0.01 = ~$6.00, i.e. ~15% of the $40 ceiling.
 *
 * So a single enthusiastic (or scripted) device can claim at most roughly a
 * seventh of the month before its own counter stops it, and it takes ~7
 * sustained daily users to reach the ceiling — at which point the GLOBAL
 * budget, not this per-device number, is the control that matters.
 *
 * 20 turns/day is also comfortably more than a genuine demo session needs; the
 * intent is "explore UADP", not "use this as your daily assistant". Users who
 * want more bring their own key.
 */
const deviceDailyLimit = parseInt(process.env.GATEWAY_DEVICE_DAILY_LIMIT ?? "20", 10);
if (isNaN(deviceDailyLimit) || deviceDailyLimit < 0) {
  throw new Error("GATEWAY_DEVICE_DAILY_LIMIT must be a non-negative integer");
}

/**
 * Per-ADDRESS requests per UTC day, charged on top of the per-install one.
 * Default 60 (three installs' worth of the 20/day above).
 *
 * This exists because enrolment is open: an install credential makes spend
 * attributable and revocable, but it does not make identities expensive. Without
 * an address-level ceiling, minting `GATEWAY_ENROLL_PER_IP_DAY` installs behind
 * one IP would multiply the daily allowance by exactly that factor and the
 * enrolment limit would mean nothing.
 *
 * It is the one control here that can hit innocents — a shared office NAT, or a
 * carrier-grade one in front of a city — so the default is generous and 0 turns
 * it off. The free tier is a demo with BYOK as the stated escape hatch, which is
 * what makes erring toward the limit tolerable at all.
 */
const ipDailyLimit = parseInt(process.env.GATEWAY_IP_DAILY_LIMIT ?? "60", 10);
if (isNaN(ipDailyLimit) || ipDailyLimit < 0) {
  throw new Error("GATEWAY_IP_DAILY_LIMIT must be a non-negative integer");
}

/**
 * Output-token cap for free-tier requests. Lower than GATEWAY_LLM_MAX_TOKENS
 * (2000) because output tokens are the expensive half of every bill and the
 * free tier exists to demo UADP rendering, not to write essays.
 */
const freeMaxTokens = parseInt(process.env.GATEWAY_FREE_MAX_TOKENS ?? "800", 10);
if (isNaN(freeMaxTokens) || freeMaxTokens < 1) {
  throw new Error("GATEWAY_FREE_MAX_TOKENS must be a positive number");
}

/**
 * Blended $/1M tokens used ONLY when a provider does not report a real cost.
 *
 * Default 1.00. This MUST err high. An underestimate here is the one thing
 * that can let real spend sail past the ceiling: we would keep admitting
 * requests believing there is budget left that has in fact already been spent.
 * Overestimating merely closes the free tier early, which costs nobody money.
 *
 * $1.00/1M is 3x the most expensive model in the default production chain
 * (llama-3.3-70b output on OpenRouter is ~$0.28/1M; gemini-2.5-flash-lite
 * ~$0.30/1M; groq/cerebras cheaper still). Operators who put a Claude- or
 * GPT-4-class model in LLM_PROVIDER_CHAIN MUST raise this to match, or the
 * ceiling stops being a ceiling.
 *
 * Conversely, an operator running a chain that is genuinely free (Gemini free
 * tier, local Ollama) can set this to 0 so notional cost is not charged
 * against a budget that is never actually billed.
 */
const fallbackCostPerMTok = parseFloat(process.env.GATEWAY_FALLBACK_COST_PER_MTOK ?? "1.00");
if (isNaN(fallbackCostPerMTok) || fallbackCostPerMTok < 0) {
  throw new Error("GATEWAY_FALLBACK_COST_PER_MTOK must be a non-negative number");
}

const meteringDbPath = (process.env.GATEWAY_METERING_DB ?? "./data/metering.sqlite").trim();
if (!meteringDbPath) {
  throw new Error("GATEWAY_METERING_DB must be a non-empty path");
}

/** Ordered list of LLM providers. First one is tried first. */
const providerChain: ProviderConfig[] = loadProviderChain();

if (providerChain.length === 0 && process.env.NODE_ENV === "production") {
  throw new Error(
    "No LLM providers configured. Set LLM_PROVIDER_CHAIN (e.g. 'gemini,nvidia') and the matching LLM_<ID>_API_KEY vars."
  );
}

export const config = {
  port,
  /** Hard cap on a request body, enforced by the server (413). */
  maxBodyBytes,

  /**
   * The version this gateway reports for itself.
   *
   * One constant because three places quote it — `/health`, the boot banner and
   * the OpenAPI document's `info.version` — and they were already disagreeing
   * with package.json. A reference that states a version the running server
   * does not is a small lie that costs a long debugging session.
   */
  version: "0.1.0",

  /** LLM provider chain (Gemini → NVIDIA → …). Evaluated in order with fallback. */
  providers: providerChain,

  /** Shared LLM request defaults. */
  llm: {
    /** First provider in the chain — used as the "default" for logs/back-compat. */
    endpoint: providerChain[0]?.endpoint ?? "",
    model: providerChain[0]?.model ?? "",
    apiKey: providerChain[0]?.apiKey ?? "",
    maxTokens,
    /** Lower default (0.3) improves tool-calling reliability vs the old 0.7. */
    temperature,
  },

  /** JWT secret shared with astral-sentinel. */
  jwtSecret,

  /** JWT claim policy. Must match astral-sentinel's JWT_ISSUER / JWT_AUDIENCE. */
  jwt: {
    issuer: process.env.JWT_ISSUER ?? "astral-sentinel",
    audience: process.env.JWT_AUDIENCE ?? "astral",
    /** Reject tokens lacking iss/aud. Default off: legacy tokens stay valid. */
    requireIssAud: process.env.JWT_REQUIRE_ISS_AUD === "true",
  },

  /**
   * Sentinel user ids treated as paid/trusted (comma-separated). Empty by
   * default: a Sentinel JWT alone does not lift any free-tier limit.
   */
  trustedUserIds: new Set(
    (process.env.GATEWAY_TRUSTED_USER_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  ),

  /** Rate limits per minute. */
  rateLimit: {
    authenticated: rateLimitAuthenticated,
    anonymous: rateLimitAnonymous,
  },

  /**
   * Spend metering + free-tier quotas. See the block comments above each
   * value for the reasoning behind the defaults.
   */
  metering: {
    /** Hard monthly ceiling in USD for the whole free tier. */
    monthlyBudgetUsd,
    /** Requests per install (or per device header) per UTC day. */
    deviceDailyLimit,
    /** Requests per client address per UTC day, charged alongside the above. */
    ipDailyLimit,
    /** Device ids exempt from the daily quota. NOT exempt from the monthly ceiling. */
    unmeteredDeviceIds,
    /** Output-token cap applied to free-tier (unauthenticated) requests. */
    freeMaxTokens,
    /** $/1M tokens assumed when a provider reports no real cost. Errs high. */
    fallbackCostPerMTok,
    /** SQLite file holding monthly spend + device counters. */
    dbPath: meteringDbPath,
    /**
     * Tokens assumed for the admission-time reservation. Sized for the
     * pessimistic case: the agent loop runs up to 8 iterations plus a final
     * call, each with a growing prompt and up to `freeMaxTokens` of output.
     * The reservation is refunded when the request settles, so this only
     * bounds how many requests may be in flight at once near the ceiling.
     */
    reserveTokens: 60_000,
  },

  /** UADP services base URL. */
  uadpBaseUrl: process.env.UADP_BASE_URL ?? "https://uadp.perseusoft.tech",

  /**
   * Where `crates/prism-service` listens — `http://astral-prism:47894` on the
   * compose network. Empty means the gateway has no deriver behind it, and
   * `/v1/prism/refract` answers `ok: false, reason: "unavailable"` to
   * everything, which the desktop reads as "derive on the device". A gateway
   * can therefore ship this route before the service is deployed.
   */
  prismServiceUrl: (process.env.PRISM_SERVICE_URL ?? "").trim().replace(/\/$/, ""),

  /**
   * This gateway's own public address, when it is not the one in the request.
   *
   * Only `/v1/mark/resolve` needs it, and only because its answer is an
   * ABSOLUTE url a Rust caller will load with no page to resolve it against.
   * Empty is the normal case and means "use the host the request arrived on",
   * which is right for local dev and for any deployment that is not behind a
   * proxy rewriting the name. Set it when it is: a container that only knows
   * itself as `0.0.0.0:4030` cannot name itself to a client.
   */
  publicUrl: (process.env.GATEWAY_PUBLIC_URL ?? "").trim().replace(/\/$/, ""),

  /** CORS allowed origins. Tauri origins are only appended outside production. */
  allowedOrigins: (() => {
    const base = (process.env.GATEWAY_ALLOWED_ORIGINS ?? "http://localhost:1420")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    if (process.env.NODE_ENV !== "production") {
      base.push("tauri://localhost", "https://tauri.localhost");
    }
    return base;
  })(),
} as const;
