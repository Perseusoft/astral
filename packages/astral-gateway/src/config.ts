/** Gateway configuration loaded from environment variables. */

// --- Validate critical env vars before building the config object ---

const port = parseInt(process.env.GATEWAY_PORT ?? "4030", 10);
if (isNaN(port)) throw new Error("GATEWAY_PORT must be a number");

const temperature = parseFloat(process.env.GATEWAY_LLM_TEMPERATURE ?? "0.3");
if (isNaN(temperature)) throw new Error("GATEWAY_LLM_TEMPERATURE must be a number");

const maxTokens = parseInt(process.env.GATEWAY_LLM_MAX_TOKENS ?? "2000", 10);
if (isNaN(maxTokens)) throw new Error("GATEWAY_LLM_MAX_TOKENS must be a number");

const jwtSecret = process.env.JWT_SECRET ?? "dev-secret-change-in-production-minimum-32-chars!!";
if (!process.env.JWT_SECRET && process.env.NODE_ENV === "production") {
  throw new Error("JWT_SECRET must be set in production");
}

export const config = {
  port,

  /** LLM provider settings. */
  llm: {
    endpoint: process.env.GATEWAY_LLM_ENDPOINT ?? "https://integrate.api.nvidia.com/v1",
    model: process.env.GATEWAY_LLM_MODEL ?? "meta/llama-3.3-70b-instruct",
    apiKey: process.env.GATEWAY_LLM_API_KEY ?? "",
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

  /** CORS allowed origins. Tauri apps use tauri://localhost or https://tauri.localhost */
  allowedOrigins: (process.env.GATEWAY_ALLOWED_ORIGINS ?? "http://localhost:1420,http://localhost:4321")
    .split(",")
    .map((o) => o.trim())
    .concat(["tauri://localhost", "https://tauri.localhost"]),
} as const;
