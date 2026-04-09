/**
 * Multi-provider LLM client — routes to Claude, NVIDIA, OpenAI-compat based on config.
 * All API keys stay server-side. Clients never see them.
 */

import { config } from "../config.js";

export interface LlmRequest {
  system: string;
  user: string;
  max_tokens?: number;
  temperature?: number;
  /** Optional: override provider for this call */
  provider?: "anthropic" | "openai-compat";
  /** Optional: override model */
  model?: string;
  /** Optional: tools for tool_use (Anthropic web_search, etc.) */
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
  /** Raw content blocks (for web search results, tool calls, etc.) */
  raw_blocks?: any[];
}

// Pricing per million tokens
const PRICING: Record<string, [number, number]> = {
  "claude-haiku-4-5": [0.80, 4.00],
  "claude-sonnet-4-6": [3.00, 15.00],
  "claude-opus-4-6": [15.00, 75.00],
  // Defaults for unknown models
  "default-anthropic": [1.00, 5.00],
  "default-openai": [0.50, 2.00],
};

function computeCost(model: string, provider: string, input: number, output: number): number {
  const key = PRICING[model] ? model : provider === "anthropic" ? "default-anthropic" : "default-openai";
  const [inputRate, outputRate] = PRICING[key] || [0.50, 2.00];
  return (input * inputRate / 1_000_000) + (output * outputRate / 1_000_000);
}

/**
 * Detect provider from config or explicit request.
 */
function resolveProvider(req: LlmRequest): "anthropic" | "openai-compat" {
  if (req.provider) return req.provider;
  const anthropicKey = process.env.ANTHROPIC_API_KEY || "";
  if (anthropicKey && anthropicKey.startsWith("sk-ant-")) return "anthropic";
  return "openai-compat";
}

/**
 * Call Anthropic Messages API.
 */
async function callAnthropic(req: LlmRequest): Promise<LlmResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY!;
  const model = req.model || process.env.CLAUDE_MODEL || "claude-haiku-4-5";

  const body: any = {
    model,
    max_tokens: req.max_tokens ?? config.llm.maxTokens,
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  };

  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools;
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });

  const data = await res.json() as any;

  if (data.error) {
    throw new Error(`Anthropic error: ${data.error.message}`);
  }

  // Extract text from content blocks
  let content = "";
  const rawBlocks: any[] = [];
  if (Array.isArray(data.content)) {
    for (const block of data.content) {
      if (block.type === "text") content += block.text;
      rawBlocks.push(block);
    }
  }

  const inputTokens = data.usage?.input_tokens ?? 0;
  const outputTokens = data.usage?.output_tokens ?? 0;

  return {
    content,
    model: data.model ?? model,
    provider: "anthropic",
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      cost_usd: computeCost(model, "anthropic", inputTokens, outputTokens),
    },
    raw_blocks: rawBlocks.length > 1 ? rawBlocks : undefined,
  };
}

/**
 * Call OpenAI-compatible API (NVIDIA NIM, Mistral, Gemini, etc.)
 */
async function callOpenAICompat(req: LlmRequest): Promise<LlmResponse> {
  const model = req.model || config.llm.model;
  const endpoint = config.llm.endpoint;
  const apiKey = config.llm.apiKey;

  const body = {
    model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    max_tokens: req.max_tokens ?? config.llm.maxTokens,
    temperature: req.temperature ?? config.llm.temperature,
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };

  const res = await fetch(`${endpoint}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });

  const data = await res.json() as any;
  const content = data.choices?.[0]?.message?.content ?? "";
  const inputTokens = data.usage?.prompt_tokens ?? 0;
  const outputTokens = data.usage?.completion_tokens ?? 0;

  return {
    content,
    model: data.model ?? model,
    provider: "openai-compat",
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      cost_usd: computeCost(model, "openai-compat", inputTokens, outputTokens),
    },
  };
}

/**
 * Universal LLM call — routes to the right provider.
 */
export async function llmComplete(req: LlmRequest): Promise<LlmResponse> {
  const provider = resolveProvider(req);

  if (provider === "anthropic") {
    return callAnthropic(req);
  }
  return callOpenAICompat(req);
}

/**
 * Get available providers and their status.
 */
export function getProviders() {
  const anthropicKey = process.env.ANTHROPIC_API_KEY || "";
  const nvidiaKey = config.llm.apiKey || "";

  return {
    anthropic: {
      available: !!anthropicKey && anthropicKey.startsWith("sk-ant-"),
      model: process.env.CLAUDE_MODEL || "claude-haiku-4-5",
    },
    "openai-compat": {
      available: !!nvidiaKey,
      endpoint: config.llm.endpoint,
      model: config.llm.model,
    },
  };
}
