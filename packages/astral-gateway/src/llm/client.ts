/** Shared LLM fetch helpers — used by both agent.ts and proxy.ts. */

import { config } from "../config.js";

/** Build the Authorization + Content-Type headers for LLM requests. */
export function llmHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(config.llm.apiKey ? { Authorization: `Bearer ${config.llm.apiKey}` } : {}),
  };
}

/** Build the full URL for an LLM endpoint path. */
export function llmUrl(path: string = "/chat/completions"): string {
  return `${config.llm.endpoint}${path}`;
}
