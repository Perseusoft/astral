/**
 * LLM provider chain with automatic fallback.
 *
 * Reads an ordered list of providers from env (LLM_PROVIDER_CHAIN) and
 * tries them in order. When a provider returns a quota/rate-limit error
 * or times out, the chain moves on to the next. A short in-memory
 * circuit breaker prevents hammering providers that are currently hot.
 *
 * SDK-backed providers (gemini, anthropic, openai, groq, cerebras, mistral,
 * deepseek-direct, xai, openrouter) use the Vercel AI SDK generateText().
 * Raw-fetch providers (nvidia aliases, ollama, legacy) use the OpenAI-compat
 * /chat/completions endpoint directly — both are mapped to OpenAI shape so
 * agent.ts is untouched.
 *
 * Legal constraint: NVIDIA NIM free tier forbids serving end-users. The nvidia
 * aliases (qwen, llama, gptoss, nemotron, deepseek) are kept in the code for
 * operators who have accepted NIM's commercial ToS, but they MUST NOT appear
 * in the production default chain.
 */

import {
  generateText,
  dynamicTool,
  jsonSchema,
  type LanguageModel,
  type ModelMessage,
  type ToolChoice,
  type DynamicToolCall,
  type ToolSet,
} from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGroq } from "@ai-sdk/groq";
import { createCerebras } from "@ai-sdk/cerebras";
import { createMistral } from "@ai-sdk/mistral";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createXai } from "@ai-sdk/xai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  assertBudgetAvailable,
  clampMaxTokens,
  recordLlmCost,
} from "../metering/meter.js";

export interface ProviderConfig {
  /** Stable id (gemini, nvidia, anthropic, custom). Used in logs + response. */
  id: string;
  /** Base URL of the OpenAI-compatible endpoint (no trailing /chat/completions). */
  endpoint: string;
  /** Default model for this provider. */
  model: string;
  /** Bearer token. Empty string = no auth header. */
  apiKey: string;
}

export interface OpenAIMessage {
  role: string;
  content: string | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface OpenAIToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface OpenAIToolDef {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface OpenAIRawResponse {
  id?: string;
  object?: string;
  model?: string;
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason?: string;
    index?: number;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    /**
     * The provider's OWN dollar figure for this call, when it reports one.
     * OpenRouter returns this (as `usage.cost`) and it is the only exact
     * number we ever get — everything else is token math against a price card
     * we do not control. Present on the OpenRouter SDK path and on any
     * OpenAI-compatible raw-fetch provider that includes it.
     */
    cost?: number;
  };
}

export interface ChatCompletionRequest {
  messages: OpenAIMessage[];
  tools?: OpenAIToolDef[];
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
  /** Optional: override the provider's default model for this call. */
  model?: string;
  /**
   * Force the model to call at least one tool ("required") instead of
   * leaving it to the model's discretion ("auto", default).
   */
  tool_choice?: "auto" | "required" | "none" | { type: "function"; function: { name: string } };
}

export interface ChatCompletionResult {
  /** Raw OpenAI-compatible response body. */
  raw: OpenAIRawResponse;
  /** Which provider actually served the request. */
  provider: string;
  /** Which model string came back from the provider. */
  model: string;
}

/* ────────────────────────────────────────────────────────────────────
 * Provider chain parsing
 * ──────────────────────────────────────────────────────────────────── */

const PUBLIC_ALIAS: Record<string, string> = {};

function toPublicId(id: string): string {
  return PUBLIC_ALIAS[id] ?? id;
}

function fromPublicId(publicId: string): string {
  const entry = Object.entries(PUBLIC_ALIAS).find(([, alias]) => alias === publicId);
  return entry ? entry[0] : publicId;
}

/**
 * NVIDIA NIM model aliases — all share one API key + endpoint.
 * Legal note: NIM free tier forbids serving end-users. These IDs must
 * NEVER appear in the production default chain.
 */
const NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1";
const NVIDIA_MODELS: Record<string, string> = {
  qwen:     "qwen/qwen3-next-80b-a3b-instruct",
  llama:    "meta/llama-3.3-70b-instruct",
  gptoss:   "openai/gpt-oss-20b",
  nemotron: "nvidia/nemotron-3-nano-30b-a3b",
  deepseek: "deepseek-ai/deepseek-v3.1",
};

/** Providers handled by the AI SDK (cloud, key-authenticated). */
const SDK_PROVIDERS = new Set([
  "gemini", "anthropic", "openai", "groq", "cerebras",
  "mistral", "deepseek-direct", "xai", "openrouter",
]);

/** Built-in defaults for all providers. Overridden by env. */
const PROVIDER_DEFAULTS: Record<string, { endpoint: string; model: string }> = {
  gemini: {
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash-lite",
  },
  anthropic: {
    endpoint: "https://api.anthropic.com/v1",
    model: "claude-haiku-4-5",
  },
  groq: {
    endpoint: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
  },
  openai: {
    endpoint: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  ollama: {
    endpoint: "http://localhost:11434/v1",
    model: "gemma4",
  },
  cerebras: {
    endpoint: "https://api.cerebras.ai/v1",
    model: "llama-3.3-70b",
  },
  mistral: {
    endpoint: "https://api.mistral.ai/v1",
    model: "mistral-small-latest",
  },
  "deepseek-direct": {
    endpoint: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  xai: {
    endpoint: "https://api.x.ai/v1",
    model: "grok-3-mini",
  },
  openrouter: {
    endpoint: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct",
  },
};

function envUpper(id: string): string {
  return id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

function loadProvider(id: string): ProviderConfig | null {
  if (NVIDIA_MODELS[id]) {
    const apiKey = process.env.LLM_NVIDIA_API_KEY ?? "";
    if (!apiKey) return null;
    const endpoint = process.env.LLM_NVIDIA_ENDPOINT ?? NVIDIA_ENDPOINT;
    const model = process.env[`LLM_${envUpper(id)}_MODEL`] ?? NVIDIA_MODELS[id];
    return { id, endpoint, model, apiKey };
  }

  const prefix = `LLM_${envUpper(id)}_`;
  const apiKey = process.env[`${prefix}API_KEY`] ?? "";
  const defaults = PROVIDER_DEFAULTS[id] ?? { endpoint: "", model: "" };
  const endpoint = process.env[`${prefix}ENDPOINT`] ?? defaults.endpoint;
  const model = process.env[`${prefix}MODEL`] ?? defaults.model;

  if (id === "ollama") {
    const ollamaEndpoint = endpoint || "http://localhost:11434/v1";
    const ollamaModel = model || "gemma4:27b";
    const enabled =
      process.env.OLLAMA_ENABLED === "true" ||
      process.env.LLM_PROVIDER_CHAIN?.includes("ollama");
    if (!enabled) return null;
    return { id: "ollama", endpoint: ollamaEndpoint, model: ollamaModel, apiKey: "ollama" };
  }

  if (!apiKey) return null;
  if (!endpoint || !model) return null;

  return { id, endpoint, model, apiKey };
}

/** Parse LLM_PROVIDER_CHAIN into an ordered list of available providers. */
export function loadProviderChain(): ProviderConfig[] {
  const raw = process.env.LLM_PROVIDER_CHAIN
    ?? (process.env.NODE_ENV === "production" ? "openrouter,groq,cerebras,gemini" : "");

  const ids = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (ids.length === 0) {
    const legacyKey = process.env.GATEWAY_LLM_API_KEY ?? "";
    if (!legacyKey) return [];
    return [
      {
        id: "legacy",
        endpoint:
          process.env.GATEWAY_LLM_ENDPOINT ?? "https://integrate.api.nvidia.com/v1",
        model: process.env.GATEWAY_LLM_MODEL ?? "meta/llama-3.3-70b-instruct",
        apiKey: legacyKey,
      },
    ];
  }

  const chain: ProviderConfig[] = [];
  for (const id of ids) {
    const p = loadProvider(id);
    if (p) chain.push(p);
    else if (id !== "ollama")
      console.warn(
        `[providers] "${id}" listed in LLM_PROVIDER_CHAIN but missing LLM_${envUpper(id)}_API_KEY — skipped`
      );
  }
  return chain;
}

/* ────────────────────────────────────────────────────────────────────
 * AI SDK model factory
 * ──────────────────────────────────────────────────────────────────── */

function buildSdkModel(cfg: ProviderConfig): LanguageModel | null {
  switch (cfg.id) {
    case "gemini":
      return createGoogleGenerativeAI({ apiKey: cfg.apiKey })(cfg.model);
    case "anthropic":
      return createAnthropic({ apiKey: cfg.apiKey })(cfg.model);
    case "openai":
      return createOpenAI({ apiKey: cfg.apiKey })(cfg.model);
    case "groq":
      return createGroq({ apiKey: cfg.apiKey })(cfg.model);
    case "cerebras":
      return createCerebras({ apiKey: cfg.apiKey })(cfg.model);
    case "mistral":
      return createMistral({ apiKey: cfg.apiKey })(cfg.model);
    case "deepseek-direct":
      return createDeepSeek({ apiKey: cfg.apiKey })(cfg.model);
    case "xai":
      return createXai({ apiKey: cfg.apiKey })(cfg.model);
    case "openrouter":
      // `usage.include` turns on OpenRouter's usage accounting, which is what
      // makes the true per-request dollar cost come back in providerMetadata.
      // Without it we would be guessing at the price of every call.
      return createOpenRouter({ apiKey: cfg.apiKey })(cfg.model, {
        usage: { include: true },
      });
    default:
      return null;
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Message conversion: OpenAI → AI SDK ModelMessage[]
 * ──────────────────────────────────────────────────────────────────── */

function toModelMessages(messages: OpenAIMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const m of messages) {
    if (m.role === "system") {
      out.push({ role: "system", content: m.content ?? "" });
      continue;
    }
    if (m.role === "tool") {
      out.push({
        role: "tool",
        content: [
          {
            type: "tool-result" as const,
            toolCallId: m.tool_call_id ?? "",
            toolName: m.name ?? "",
            output: { type: "text" as const, value: m.content ?? "" },
          },
        ],
      });
      continue;
    }
    if (m.role === "assistant") {
      if (m.tool_calls && m.tool_calls.length > 0) {
        out.push({
          role: "assistant",
          content: [
            ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
            ...m.tool_calls.map((tc) => ({
              type: "tool-call" as const,
              toolCallId: tc.id,
              toolName: tc.function.name,
              input:
                typeof tc.function.arguments === "string"
                  ? JSON.parse(tc.function.arguments)
                  : tc.function.arguments,
            })),
          ],
        });
      } else {
        out.push({ role: "assistant", content: m.content ?? "" });
      }
      continue;
    }
    out.push({ role: "user", content: m.content ?? "" });
  }
  return out;
}

/* ────────────────────────────────────────────────────────────────────
 * Tool conversion: OpenAI defs → AI SDK dynamic tools
 * ──────────────────────────────────────────────────────────────────── */

type SdkToolSet = ToolSet;

function toSdkTools(tools: OpenAIToolDef[]): SdkToolSet {
  const out: SdkToolSet = {};
  for (const t of tools) {
    out[t.function.name] = dynamicTool({
      description: t.function.description,
      inputSchema: jsonSchema(
        (t.function.parameters ?? { type: "object", properties: {} }) as Parameters<typeof jsonSchema>[0]
      ),
      // Agent never executes tools server-side; the executor.ts handles it.
      execute: async (_input: unknown) => _input,
    });
  }
  return out;
}

function toSdkToolChoice(
  choice: ChatCompletionRequest["tool_choice"],
  tools: SdkToolSet
): ToolChoice<SdkToolSet> {
  if (!choice || choice === "auto") return "auto";
  if (choice === "required") return "required";
  if (choice === "none") return "none";
  const name = choice.function.name;
  if (name in tools) return { type: "tool", toolName: name };
  return "auto";
}

/* ────────────────────────────────────────────────────────────────────
 * SDK call → OpenAI-shape response
 * ──────────────────────────────────────────────────────────────────── */

async function callSdkProvider(
  model: LanguageModel,
  req: ChatCompletionRequest,
  providerModel: string
): Promise<OpenAIRawResponse> {
  const sdkTools = req.tools && req.tools.length > 0 ? toSdkTools(req.tools) : undefined;
  const sdkToolChoice =
    sdkTools && req.tool_choice
      ? toSdkToolChoice(req.tool_choice, sdkTools)
      : undefined;

  const result = await generateText({
    model,
    messages: toModelMessages(req.messages),
    maxOutputTokens: req.max_tokens,
    temperature: req.temperature ?? 0.3,
    ...(sdkTools ? { tools: sdkTools } : {}),
    ...(sdkToolChoice ? { toolChoice: sdkToolChoice } : {}),
  });

  const toolCalls: OpenAIToolCall[] = result.dynamicToolCalls.map(
    (tc: DynamicToolCall, i: number) => ({
      id: tc.toolCallId ?? `call_${i}`,
      type: "function" as const,
      function: {
        name: tc.toolName,
        arguments: JSON.stringify(tc.input),
      },
    })
  );

  const hasToolCalls = toolCalls.length > 0;

  // OpenRouter (and only OpenRouter, today) reports the real dollar cost of
  // the call. Surface it so recordLlmCost can charge the actual amount rather
  // than a token estimate.
  const reportedCost = extractReportedCost(result.providerMetadata);

  return {
    model: providerModel,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: result.text || null,
          ...(hasToolCalls ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: hasToolCalls ? "tool_calls" : (result.finishReason ?? "stop"),
      },
    ],
    usage: {
      prompt_tokens: result.usage?.inputTokens ?? 0,
      completion_tokens: result.usage?.outputTokens ?? 0,
      total_tokens: (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0),
      ...(reportedCost !== undefined ? { cost: reportedCost } : {}),
    },
  };
}

/**
 * Pull a real USD cost out of AI SDK provider metadata.
 *
 * Shape (OpenRouter usage accounting):
 *   providerMetadata.openrouter.usage.cost  → number (USD)
 *
 * Returns undefined when the provider reports nothing, which pushes
 * recordLlmCost onto its deliberately-high token estimate.
 */
function extractReportedCost(metadata: unknown): number | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const openrouter = (metadata as Record<string, unknown>)["openrouter"];
  if (!openrouter || typeof openrouter !== "object") return undefined;
  const usage = (openrouter as Record<string, unknown>)["usage"];
  if (!usage || typeof usage !== "object") return undefined;
  const cost = (usage as Record<string, unknown>)["cost"];
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : undefined;
}

/* ────────────────────────────────────────────────────────────────────
 * Circuit breaker
 * ──────────────────────────────────────────────────────────────────── */

const COOLDOWN_MS = 60_000;
const cooldownUntil: Map<string, number> = new Map();

function isInCooldown(id: string): boolean {
  const until = cooldownUntil.get(id);
  if (!until) return false;
  if (Date.now() >= until) {
    cooldownUntil.delete(id);
    return false;
  }
  return true;
}

function markCooldown(id: string, reason: string) {
  cooldownUntil.set(id, Date.now() + COOLDOWN_MS);
  console.warn(`[providers] "${id}" cooling down for ${COOLDOWN_MS / 1000}s (${reason})`);
}

/* ────────────────────────────────────────────────────────────────────
 * Error classification
 * ──────────────────────────────────────────────────────────────────── */

function shouldFallover(status: number, bodyText: string): boolean {
  if (status === 429) return true;
  if (status === 402) return true;
  if (status === 403 && /quota|exceed|limit/i.test(bodyText)) return true;
  if (status >= 500) return true;
  if (status === 401 && /quota|exceed/i.test(bodyText)) return true;
  return false;
}

/* ────────────────────────────────────────────────────────────────────
 * Raw-fetch path (nvidia aliases, ollama, legacy)
 * ──────────────────────────────────────────────────────────────────── */

/** Longest model id the gateway will even look at. */
export const MAX_MODEL_ID_LEN = 100;
const MODEL_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:/@~+-]*$/;

/**
 * Which model a raw-fetch call actually uses.
 *
 * A caller-supplied `model` is honoured only when it is the provider's own
 * configured model or is listed for that provider in GATEWAY_LLM_ALLOWED_MODELS
 * (`provider:model,provider:model`). Anything else — wrong shape, too long, not
 * listed — falls back to the provider's configured model instead of letting a
 * caller pick an arbitrary (expensive) model on the operator's key. The desktop
 * never sends `model` to the gateway, so nothing shipped depends on this.
 */
export function resolveModel(
  provider: { id: string; model: string },
  requested: string | undefined,
  env: Record<string, string | undefined> = process.env
): string {
  if (!requested) return provider.model;
  if (requested.length > MAX_MODEL_ID_LEN || !MODEL_ID_SHAPE.test(requested)) return provider.model;
  if (requested === provider.model) return requested;
  const allowed = (env.GATEWAY_LLM_ALLOWED_MODELS ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  return allowed.includes(`${provider.id}:${requested}`) ? requested : provider.model;
}

function buildRawBody(
  provider: ProviderConfig,
  req: ChatCompletionRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: resolveModel(provider, req.model),
    messages: req.messages,
    max_tokens: req.max_tokens,
    temperature: req.temperature ?? 0.3,
  };
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools;
    body.tool_choice = req.tool_choice ?? "auto";
    body.parallel_tool_calls = true;
  }
  if (req.stream) body.stream = true;
  return body;
}

async function callRawFetch(
  provider: ProviderConfig,
  req: ChatCompletionRequest,
  signal: AbortSignal
): Promise<OpenAIRawResponse> {
  const res = await fetch(`${provider.endpoint}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(provider.apiKey && provider.apiKey !== "ollama"
        ? { Authorization: `Bearer ${provider.apiKey}` }
        : {}),
    },
    body: JSON.stringify(buildRawBody(provider, req)),
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    throw Object.assign(
      new Error(`[${provider.id}] ${res.status}: ${text.slice(0, 300)}`),
      { status: res.status, bodyText: text }
    );
  }

  return res.json() as Promise<OpenAIRawResponse>;
}

/* ────────────────────────────────────────────────────────────────────
 * Core call with fallback
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Rough prompt size from raw characters (~4 chars/token for English).
 *
 * Used only when a provider reports no usage at all. Divides by 3.5 rather
 * than 4 so the estimate lands above the true count: on this path an
 * underestimate is money we spend without recording.
 */
function estimatePromptTokens(messages: OpenAIMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += (m.content ?? "").length;
    if (m.tool_calls) chars += JSON.stringify(m.tool_calls).length;
  }
  return Math.ceil(chars / 3.5);
}

export interface CallOptions {
  /** Per-request timeout in ms (default 30s). */
  timeoutMs?: number;
  /** Force-use a single provider by id (for /v1/llm direct calls). */
  forceProvider?: string;
  /**
   * Raise the free-tier output ceiling for this call only, for formats that
   * genuinely need the room (a comparison table loses its last rows and its
   * closing verdict when truncated — i.e. the answer). Never lowers the
   * configured ceiling; see clampMaxTokens.
   */
  freeCeiling?: number;
}

/**
 * Non-streaming chat completion with provider fallback.
 * SDK-backed providers go through generateText(); raw-fetch providers
 * (nvidia aliases, ollama) use the OpenAI-compat endpoint directly.
 * Response is always mapped to OpenAI shape so agent.ts is unchanged.
 */
export async function callChatCompletion(
  chain: ProviderConfig[],
  req: ChatCompletionRequest,
  opts: CallOptions = {}
): Promise<ChatCompletionResult> {
  if (chain.length === 0) {
    throw Object.assign(
      new Error("No LLM providers configured. Set LLM_PROVIDER_CHAIN + LLM_<ID>_API_KEY."),
      { status: 500 }
    );
  }

  // ── Hard ceiling, last line of defence ────────────────────────────────
  // middleware/quota.ts is the primary control, but it only protects the
  // routes it is mounted on. This sits underneath EVERY caller — agent loop,
  // visualize, chart-modify, /v1/llm, /v1/chat/simple — so a route that
  // forgets the plugin still cannot spend past the month's budget.
  assertBudgetAvailable();

  // Free-tier requests get the lower GATEWAY_FREE_MAX_TOKENS cap. Applied
  // here so it holds for every entry point, not just the agent loop.
  req = { ...req, max_tokens: clampMaxTokens(req.max_tokens, opts.freeCeiling) };

  const defaultTimeout = opts.timeoutMs ?? 30_000;
  const resolvedForce = opts.forceProvider ? fromPublicId(opts.forceProvider) : undefined;
  // A forced provider still has to respect its own cooldown — if it's
  // cooling, fall through to the rest of the chain instead of restricting
  // to (and erroring on) the single forced provider.
  const forcedIsCooling = resolvedForce ? isInCooldown(resolvedForce) : false;
  const candidates = resolvedForce && !forcedIsCooling
    ? chain.filter((p) => p.id === resolvedForce)
    : chain;

  if (candidates.length === 0) {
    throw Object.assign(
      new Error(`Provider "${opts.forceProvider}" not configured`),
      { status: 400 }
    );
  }

  let lastError: Error | null = null;

  for (const provider of candidates) {
    if (isInCooldown(provider.id)) continue;

    const timeoutMs =
      provider.id === "ollama" ? Math.max(defaultTimeout, 90_000) : defaultTimeout;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const useRawFetch = !SDK_PROVIDERS.has(provider.id);
      let raw: OpenAIRawResponse;

      if (useRawFetch) {
        raw = await callRawFetch(provider, req, controller.signal);
      } else {
        const sdkModel = buildSdkModel(provider);
        if (!sdkModel) {
          raw = await callRawFetch(provider, req, controller.signal);
        } else {
          raw = await callSdkProvider(sdkModel, req, provider.model);
        }
      }

      clearTimeout(timer);
      const realModel = (raw.model ?? provider.model) as string;
      const publicId = toPublicId(provider.id);
      const isAliased = publicId !== provider.id;

      // ── Meter every successful completion ───────────────────────────
      // This is the single funnel for non-streaming LLM traffic, so the
      // agent loop's per-iteration calls, the visualize tool's extra
      // completion and the chart-modify two-step all accumulate here. Cost
      // ADDS to the month on each call — the last call never overwrites the
      // earlier ones.
      recordLlmCost({
        costUsd: raw.usage?.cost,
        promptTokens: raw.usage?.prompt_tokens,
        completionTokens: raw.usage?.completion_tokens,
        // If a provider returns no usage block at all, assume it produced the
        // full output budget it was given, and a prompt of comparable size.
        // Overcharging a silent provider is the safe direction.
        assumedCompletionTokens: req.max_tokens ?? 0,
        assumedPromptTokens: estimatePromptTokens(req.messages),
        provider: publicId,
        model: realModel,
      });

      return {
        raw,
        provider: publicId,
        model: isAliased ? publicId : realModel,
      };
    } catch (err: unknown) {
      clearTimeout(timer);
      const e = err as Error & { status?: number; bodyText?: string };

      if (e.status && e.status < 500 && e.status !== 429) throw e;

      if (e.name === "AbortError") {
        markCooldown(provider.id, "timeout");
      } else if (e.status && shouldFallover(e.status, e.bodyText ?? "")) {
        markCooldown(provider.id, `HTTP ${e.status}`);
      } else if (!e.status) {
        const msg = e.message ?? "";
        if (/rate.?limit|quota|429|503/i.test(msg)) {
          markCooldown(provider.id, "sdk rate-limit");
        }
      }

      lastError = e;
      console.warn(`[providers] "${provider.id}" failed:`, e.message);
      continue;
    }
  }

  throw Object.assign(
    new Error(
      `All LLM providers failed or are in cooldown. Last error: ${lastError?.message ?? "unknown"}`
    ),
    { status: 503 }
  );
}

/**
 * Streaming chat completion stays on raw-fetch (SSE).
 * Once the stream starts, mid-stream failures cannot be recovered transparently.
 */
export async function callChatCompletionStream(
  chain: ProviderConfig[],
  req: ChatCompletionRequest,
  opts: CallOptions = {}
): Promise<{ stream: ReadableStream<Uint8Array>; provider: string; model: string }> {
  if (chain.length === 0) {
    throw Object.assign(new Error("No LLM providers configured."), { status: 500 });
  }

  // Same hard ceiling + free-tier token cap as the non-streaming path.
  assertBudgetAvailable();
  req = { ...req, max_tokens: clampMaxTokens(req.max_tokens, opts.freeCeiling) };

  const defaultStreamTimeout = opts.timeoutMs ?? 30_000;
  const resolvedForce = opts.forceProvider ? fromPublicId(opts.forceProvider) : undefined;
  // A forced provider still has to respect its own cooldown — if it's
  // cooling, fall through to the rest of the chain instead of restricting
  // to (and erroring on) the single forced provider.
  const forcedIsCooling = resolvedForce ? isInCooldown(resolvedForce) : false;
  const candidates = resolvedForce && !forcedIsCooling
    ? chain.filter((p) => p.id === resolvedForce)
    : chain;

  let lastError: Error | null = null;

  for (const provider of candidates) {
    if (isInCooldown(provider.id)) continue;

    const timeoutMs =
      provider.id === "ollama"
        ? Math.max(defaultStreamTimeout, 90_000)
        : defaultStreamTimeout;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${provider.endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(provider.apiKey && provider.apiKey !== "ollama"
            ? { Authorization: `Bearer ${provider.apiKey}` }
            : {}),
        },
        body: JSON.stringify(buildRawBody(provider, { ...req, stream: true })),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text();
        if (shouldFallover(res.status, text)) {
          markCooldown(provider.id, `HTTP ${res.status}`);
          lastError = new Error(`[${provider.id}] ${res.status}`);
          clearTimeout(timer);
          continue;
        }
        clearTimeout(timer);
        throw Object.assign(
          new Error(`[${provider.id}] ${res.status}: ${text.slice(0, 300)}`),
          { status: res.status }
        );
      }

      if (!res.body) {
        clearTimeout(timer);
        throw new Error(`[${provider.id}] no response body for stream`);
      }

      clearTimeout(timer);
      const publicId = toPublicId(provider.id);
      const isAliased = publicId !== provider.id;

      // ── Meter the stream up front ───────────────────────────────────
      // The body is handed straight to the client, so we never see the final
      // usage block. Charge the WORST case now — the full output budget plus
      // the measured prompt — rather than charging nothing. An unmetered
      // stream is a hole in the ceiling; an overcharged one just closes the
      // free tier a little early.
      recordLlmCost({
        assumedCompletionTokens: req.max_tokens ?? 0,
        assumedPromptTokens: estimatePromptTokens(req.messages),
        provider: publicId,
        model: provider.model,
      });

      return {
        stream: res.body,
        provider: publicId,
        model: isAliased ? publicId : provider.model,
      };
    } catch (err: unknown) {
      clearTimeout(timer);
      const e = err as Error & { status?: number };
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      if (e.name === "AbortError") markCooldown(provider.id, "timeout");
      lastError = e;
      continue;
    }
  }

  throw Object.assign(
    new Error(`All LLM providers failed. Last error: ${lastError?.message ?? "unknown"}`),
    { status: 503 }
  );
}

/* ────────────────────────────────────────────────────────────────────
 * Introspection (no secrets ever leave the process)
 * ──────────────────────────────────────────────────────────────────── */

export function describeChain(chain: ProviderConfig[]) {
  return chain.map((p) => ({
    id: toPublicId(p.id),
    model: p.model,
    cooldown: isInCooldown(p.id),
    cooldown_until: cooldownUntil.get(p.id) ?? null,
  }));
}

export function describeChainPublic(chain: ProviderConfig[]) {
  return chain
    .filter((p) => p.id !== "ollama")
    .map((p) => {
      const until = cooldownUntil.get(p.id);
      const inCooldown = !!until && until > Date.now();
      return {
        id: toPublicId(p.id),
        cooldown: inCooldown,
        cooldown_ms: inCooldown ? until! - Date.now() : 0,
      };
    });
}

export function expectedProviderId(
  chain: ProviderConfig[],
  forceProvider?: string
): string {
  if (forceProvider) return fromPublicId(forceProvider);
  const live = chain.find((p) => !isInCooldown(p.id));
  return (live ?? chain[0])?.id ?? "";
}
