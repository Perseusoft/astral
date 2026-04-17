/**
 * LLM provider chain with automatic fallback.
 *
 * Reads an ordered list of providers from env (LLM_PROVIDER_CHAIN) and
 * tries them in order. When a provider returns a quota/rate-limit error
 * or times out, the chain moves on to the next. A short in-memory
 * circuit breaker prevents hammering providers that are currently hot.
 *
 * All providers expose the OpenAI-compatible /chat/completions shape,
 * so tool_calls / function-calling work uniformly across Gemini,
 * NVIDIA NIM, Anthropic (via OpenAI shim), etc.
 */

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

export interface ChatCompletionRequest {
  messages: any[];
  tools?: any[];
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
  /** Optional: override the provider's default model for this call. */
  model?: string;
  /**
   * Force the model to call at least one tool ("required") instead of
   * leaving it to the model's discretion ("auto", default).
   * Used when the user's message has a clear data intent so smaller
   * models can't silently skip tool use on multi-turn conversations.
   */
  tool_choice?: "auto" | "required" | "none";
}

export interface ChatCompletionResult {
  /** Raw OpenAI-compatible response body. */
  raw: any;
  /** Which provider actually served the request. */
  provider: string;
  /** Which model string came back from the provider. */
  model: string;
}

/* ────────────────────────────────────────────────────────────────────
 * Provider chain parsing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Public-facing aliases. Keep internal ids server-side and expose neutral
 * labels to clients (UI dropdowns, network tab, response payloads).
 * Most providers are exposed by their actual model family (qwen, llama,
 * gemini) — no alias needed. Aliases are only used when we want to hide
 * the upstream vendor (e.g. a direct "nvidia" provider).
 */
const PUBLIC_ALIAS: Record<string, string> = {};

function toPublicId(id: string): string {
  return PUBLIC_ALIAS[id] ?? id;
}

function fromPublicId(publicId: string): string {
  const entry = Object.entries(PUBLIC_ALIAS).find(([, alias]) => alias === publicId);
  return entry ? entry[0] : publicId;
}

/**
 * NVIDIA NIM model aliases — all share one API key + endpoint, but expose
 * distinct ids to the frontend so users can pick their preferred model
 * without us needing five separate env keys.
 */
const NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1";
const NVIDIA_MODELS: Record<string, string> = {
  qwen:     "qwen/qwen3-next-80b-a3b-instruct",
  llama:    "meta/llama-3.3-70b-instruct",
  gptoss:   "openai/gpt-oss-20b",
  nemotron: "nvidia/nemotron-3-nano-30b-a3b",
  deepseek: "deepseek-ai/deepseek-v3.1",
};

/** Built-in defaults for non-NVIDIA providers. Overridden by env. */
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
};

function envUpper(id: string): string {
  return id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

/**
 * Load a single provider's config from env, returning null if disabled.
 *
 * NVIDIA-hosted models (qwen, llama, gptoss, nemotron, deepseek) all resolve
 * to a single NVIDIA key/endpoint but keep distinct ids so the frontend can
 * list them as separate choices. Every other provider has its own key.
 */
function loadProvider(id: string): ProviderConfig | null {
  // NVIDIA-hosted model? Single key + endpoint, per-id model override optional.
  if (NVIDIA_MODELS[id]) {
    const apiKey = process.env.LLM_NVIDIA_API_KEY ?? "";
    if (!apiKey) return null;
    const endpoint = process.env.LLM_NVIDIA_ENDPOINT ?? NVIDIA_ENDPOINT;
    const model = process.env[`LLM_${envUpper(id)}_MODEL`] ?? NVIDIA_MODELS[id];
    return { id, endpoint, model, apiKey };
  }

  // Non-NVIDIA provider — requires its own LLM_<ID>_API_KEY.
  // Exception: Ollama runs locally without an API key.
  const prefix = `LLM_${envUpper(id)}_`;
  const apiKey = process.env[`${prefix}API_KEY`] ?? "";

  const defaults = PROVIDER_DEFAULTS[id] ?? { endpoint: "", model: "" };
  const endpoint = process.env[`${prefix}ENDPOINT`] ?? defaults.endpoint;
  const model = process.env[`${prefix}MODEL`] ?? defaults.model;

  // Ollama: no API key needed — just check that endpoint is reachable
  if (id === "ollama") {
    const ollamaEndpoint = endpoint || "http://localhost:11434/v1";
    const ollamaModel = model || "gemma4:27b";
    // Enable if OLLAMA_ENABLED=true or if ollama is in the provider chain
    const enabled = process.env.OLLAMA_ENABLED === "true" || process.env.LLM_PROVIDER_CHAIN?.includes("ollama");
    if (!enabled) return null;
    return { id: "ollama", endpoint: ollamaEndpoint, model: ollamaModel, apiKey: "ollama" };
  }

  if (!apiKey) return null;
  if (!endpoint || !model) return null;

  return { id, endpoint, model, apiKey };
}

/** Parse LLM_PROVIDER_CHAIN into an ordered list of available providers. */
export function loadProviderChain(): ProviderConfig[] {
  const raw = process.env.LLM_PROVIDER_CHAIN ?? "";
  const ids = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  // Back-compat: if no chain is defined, synthesise a single provider from
  // the legacy GATEWAY_LLM_* vars so existing deploys keep working.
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
    else if (id !== "ollama") console.warn(`[providers] "${id}" listed in LLM_PROVIDER_CHAIN but missing LLM_${envUpper(id)}_API_KEY — skipped`);
  }
  return chain;
}

/* ────────────────────────────────────────────────────────────────────
 * Circuit breaker — cooldown providers that just failed hard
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

/** True if the error/response means "try the next provider". */
function shouldFallover(status: number, bodyText: string): boolean {
  if (status === 429) return true; // rate limit / quota
  if (status === 402) return true; // payment required
  if (status === 403 && /quota|exceed|limit/i.test(bodyText)) return true;
  if (status >= 500) return true; // server errors
  if (status === 401 && /quota|exceed/i.test(bodyText)) return true;
  return false;
}

/* ────────────────────────────────────────────────────────────────────
 * Core call with fallback
 * ──────────────────────────────────────────────────────────────────── */

export interface CallOptions {
  /** Per-request timeout in ms (default 30s). */
  timeoutMs?: number;
  /** Force-use a single provider by id (for /v1/llm direct calls). */
  forceProvider?: string;
}

function buildBody(provider: ProviderConfig, req: ChatCompletionRequest) {
  const body: any = {
    model: req.model ?? provider.model,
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

/**
 * Non-streaming chat completion with provider fallback.
 * Returns the raw OpenAI-compatible body + which provider served it.
 */
export async function callChatCompletion(
  chain: ProviderConfig[],
  req: ChatCompletionRequest & { model?: string },
  opts: CallOptions = {}
): Promise<ChatCompletionResult> {
  if (chain.length === 0) {
    throw Object.assign(new Error("No LLM providers configured. Set LLM_PROVIDER_CHAIN + LLM_<ID>_API_KEY."), { status: 500 });
  }

  const defaultTimeout = opts.timeoutMs ?? 30_000;
  // Resolve public alias (e.g. "turbo") back to the internal id ("nvidia").
  const resolvedForce = opts.forceProvider ? fromPublicId(opts.forceProvider) : undefined;
  const candidates = resolvedForce
    ? chain.filter((p) => p.id === resolvedForce)
    : chain;

  if (candidates.length === 0) {
    throw Object.assign(new Error(`Provider "${opts.forceProvider}" not configured`), { status: 400 });
  }

  let lastError: Error | null = null;

  for (const provider of candidates) {
    if (isInCooldown(provider.id) && !opts.forceProvider) {
      continue;
    }

    // Ollama on CPU needs more time than cloud providers
    const timeoutMs = provider.id === "ollama" ? Math.max(defaultTimeout, 90_000) : defaultTimeout;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${provider.endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
        },
        body: JSON.stringify(buildBody(provider, req)),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text();
        if (shouldFallover(res.status, text)) {
          markCooldown(provider.id, `HTTP ${res.status}`);
          lastError = new Error(`[${provider.id}] ${res.status}: ${text.slice(0, 200)}`);
          continue;
        }
        // Non-falloverable error (4xx bad request, etc.) — surface immediately
        throw Object.assign(new Error(`[${provider.id}] ${res.status}: ${text.slice(0, 300)}`), {
          status: res.status,
        });
      }

      const raw = (await res.json()) as any;
      const realModel = raw.model ?? provider.model;

      // When the provider is aliased, return the alias as the model string
      // too — hides raw model names like "qwen/..." from the network tab.
      const publicId = toPublicId(provider.id);
      const isAliased = publicId !== provider.id;

      return {
        raw,
        provider: publicId,
        model: isAliased ? publicId : realModel,
      };
    } catch (err: any) {
      if (err.status && err.status < 500 && err.status !== 429) throw err;
      if (err.name === "AbortError") {
        markCooldown(provider.id, "timeout");
      }
      lastError = err;
      console.warn(`[providers] "${provider.id}" failed:`, err.message);
      continue;
    } finally {
      clearTimeout(timer);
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
 * Streaming chat completion with provider fallback on *pre-stream* errors only.
 * Once the stream starts, mid-stream failures cannot be recovered transparently.
 */
export async function callChatCompletionStream(
  chain: ProviderConfig[],
  req: ChatCompletionRequest & { model?: string },
  opts: CallOptions = {}
): Promise<{ stream: ReadableStream<Uint8Array>; provider: string; model: string }> {
  if (chain.length === 0) {
    throw Object.assign(new Error("No LLM providers configured."), { status: 500 });
  }

  const defaultStreamTimeout = opts.timeoutMs ?? 30_000;
  const resolvedForce = opts.forceProvider ? fromPublicId(opts.forceProvider) : undefined;
  const candidates = resolvedForce
    ? chain.filter((p) => p.id === resolvedForce)
    : chain;

  let lastError: Error | null = null;

  for (const provider of candidates) {
    if (isInCooldown(provider.id) && !resolvedForce) continue;

    const timeoutMs = provider.id === "ollama" ? Math.max(defaultStreamTimeout, 90_000) : defaultStreamTimeout;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${provider.endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
        },
        body: JSON.stringify(buildBody(provider, { ...req, stream: true })),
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
        throw Object.assign(new Error(`[${provider.id}] ${res.status}: ${text.slice(0, 300)}`), {
          status: res.status,
        });
      }

      if (!res.body) {
        clearTimeout(timer);
        throw new Error(`[${provider.id}] no response body for stream`);
      }

      // Timeout cleared only on error; the stream manages its own lifecycle.
      clearTimeout(timer);
      const publicId = toPublicId(provider.id);
      const isAliased = publicId !== provider.id;
      return { stream: res.body, provider: publicId, model: isAliased ? publicId : provider.model };
    } catch (err: any) {
      clearTimeout(timer);
      if (err.status && err.status < 500 && err.status !== 429) throw err;
      if (err.name === "AbortError") markCooldown(provider.id, "timeout");
      lastError = err;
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

/**
 * Public chain description for UI dropdowns.
 * Emits the aliased id plus a cooldown flag so the client can show an
 * "out of quota — retry later" badge without seeing raw upstream errors.
 */
export function describeChainPublic(chain: ProviderConfig[]) {
  return chain
    .filter((p) => p.id !== "ollama") // Ollama is an internal fallback, not a user-selectable provider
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

/**
 * Best-guess of which provider will serve the next request.
 * Used by callers (agent, chat proxy) to pick the right system prompt
 * before building the conversation. Resolves alias → internal id.
 */
export function expectedProviderId(
  chain: ProviderConfig[],
  forceProvider?: string
): string {
  if (forceProvider) return fromPublicId(forceProvider);
  const live = chain.find((p) => !isInCooldown(p.id));
  return (live ?? chain[0])?.id ?? "";
}
