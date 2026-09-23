/**
 * Universal LLM completion helper used by /v1/llm.
 *
 * All requests go through the shared provider chain (Gemini → NVIDIA → …)
 * configured via LLM_PROVIDER_CHAIN. API keys never leave the gateway.
 */

import { config } from "../config.js";
import { callChatCompletion, describeChain } from "./providers.js";

export interface LlmRequest {
  system: string;
  user: string;
  max_tokens?: number;
  temperature?: number;
  /** Optional: force a specific provider id (must be in the configured chain). */
  provider?: string;
  /** Optional: override model for this call. */
  model?: string;
  /** Optional: tools for tool_use / function calling. */
  tools?: any[];
}

export interface LlmResponse {
  content: string;
  model: string;
  provider: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost_usd: number;
  };
  raw_blocks?: any[];
}

/**
 * Rough pricing table ($/M tokens). Unknowns fall back to 0.
 *
 * NOTE: this is DISPLAY ONLY — it populates `usage.cost_usd` in the /v1/llm
 * response for the client's benefit. It is NOT the budget accounting. Real
 * spend is recorded inside callChatCompletion() (see metering/meter.ts
 * recordLlmCost), which prefers the provider's own reported `usage.cost` and
 * otherwise falls back to a deliberately-high blended rate. Do not "fix" the
 * ceiling by editing this table; edit GATEWAY_FALLBACK_COST_PER_MTOK.
 */
const PRICING: Record<string, [number, number]> = {
  // Gemini free tier — nominal 0 cost
  "gemini-2.0-flash": [0, 0],
  "gemini-2.5-flash": [0, 0],
  "gemini-1.5-flash": [0, 0],
  // NVIDIA NIM (hosted) — free for developers, priced $0 here
  "qwen/qwen2.5-coder-32b-instruct": [0, 0],
  "meta/llama-3.3-70b-instruct": [0, 0],
  "moonshotai/kimi-k2-instruct": [0, 0],
  // Anthropic
  "claude-haiku-4-5": [0.8, 4.0],
  "claude-sonnet-4-6": [3.0, 15.0],
  "claude-opus-4-6": [15.0, 75.0],
};

function computeCost(model: string, input: number, output: number): number {
  const [inR, outR] = PRICING[model] ?? [0, 0];
  return (input * inR + output * outR) / 1_000_000;
}

/**
 * Shared completion helper. Used by /v1/llm (the desktop's free-tier path),
 * the `visualize` tool's chart-extraction call and /v1/agent/chart-modify.
 *
 * Every one of those goes through callChatCompletion below, which is where
 * the ceiling check and the real-cost recording live — so /v1/llm spend lands
 * in the same monthly total as the agent loop, and a request that makes
 * several calls here pays for all of them.
 */
export async function llmComplete(req: LlmRequest): Promise<LlmResponse> {
  const { raw, provider, model } = await callChatCompletion(
    config.providers,
    {
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      max_tokens: req.max_tokens ?? config.llm.maxTokens,
      temperature: req.temperature ?? config.llm.temperature,
      tools: req.tools,
      model: req.model,
    },
    { forceProvider: req.provider }
  );

  const choice = raw.choices?.[0];
  const content = choice?.message?.content ?? "";
  const inTok = raw.usage?.prompt_tokens ?? 0;
  const outTok = raw.usage?.completion_tokens ?? 0;

  return {
    content,
    model,
    provider,
    usage: {
      prompt_tokens: inTok,
      completion_tokens: outTok,
      total_tokens: inTok + outTok,
      cost_usd: computeCost(model, inTok, outTok),
    },
    raw_blocks: choice?.message?.tool_calls ? choice.message.tool_calls : undefined,
  };
}

/**
 * Public chain description — safe to expose (never includes API keys).
 */
export function getProviders() {
  return {
    chain: describeChain(config.providers),
  };
}
