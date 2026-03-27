/** Gateway configuration loaded from environment variables. */
export const config = {
  port: parseInt(process.env.GATEWAY_PORT ?? "4030", 10),

  /** LLM provider settings. */
  llm: {
    endpoint: process.env.GATEWAY_LLM_ENDPOINT ?? "https://integrate.api.nvidia.com/v1",
    model: process.env.GATEWAY_LLM_MODEL ?? "meta/llama-3.3-70b-instruct",
    apiKey: process.env.GATEWAY_LLM_API_KEY ?? "",
    maxTokens: parseInt(process.env.GATEWAY_LLM_MAX_TOKENS ?? "2000", 10),
    temperature: parseFloat(process.env.GATEWAY_LLM_TEMPERATURE ?? "0.7"),
  },

  /** JWT secret shared with astral-sentinel. */
  jwtSecret: process.env.JWT_SECRET ?? "dev-secret-change-in-production-minimum-32-chars!!",

  /** Rate limits per minute. */
  rateLimit: {
    authenticated: 30,
    anonymous: 5,
  },

  /** CORS allowed origins. Tauri apps use tauri://localhost or https://tauri.localhost */
  allowedOrigins: (process.env.GATEWAY_ALLOWED_ORIGINS ?? "http://localhost:1420,http://localhost:4321")
    .split(",")
    .map((o) => o.trim())
    .concat(["tauri://localhost", "https://tauri.localhost"]),
} as const;
