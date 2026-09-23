/** Gateway configuration loaded from environment variables. */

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

/** Ordered list of LLM providers. First one is tried first. */
const providerChain: ProviderConfig[] = loadProviderChain();

if (providerChain.length === 0 && process.env.NODE_ENV === "production") {
  throw new Error(
    "No LLM providers configured. Set LLM_PROVIDER_CHAIN (e.g. 'gemini,nvidia') and the matching LLM_<ID>_API_KEY vars."
  );
}

export const config = {
  port,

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

  /** Rate limits per minute. */
  rateLimit: {
    authenticated: 30,
    anonymous: 5,
  },

  /** UADP services base URL. */
  uadpBaseUrl: process.env.UADP_BASE_URL ?? "https://uadp.perseusoft.tech",

  /** CORS allowed origins. Tauri origins are only appended outside production. */
  allowedOrigins: (() => {
    const base = (process.env.GATEWAY_ALLOWED_ORIGINS ?? "http://localhost:1420,http://localhost:4321")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    if (process.env.NODE_ENV !== "production") {
      base.push("tauri://localhost", "https://tauri.localhost");
    }
    return base;
  })(),
} as const;
