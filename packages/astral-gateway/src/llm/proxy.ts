import { config } from "../config.js";
import { llmHeaders, llmUrl } from "./client.js";
import { ASTRAL_SYSTEM_PROMPT } from "./system-prompt.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  stream?: boolean;
}

export interface ChatResponse {
  content: string;
  model: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
  };
}

/**
 * Prepends the Astral system prompt to the conversation messages.
 */
function buildMessages(userMessages: ChatMessage[]): ChatMessage[] {
  return [
    { role: "system", content: ASTRAL_SYSTEM_PROMPT },
    ...userMessages.filter((m) => m.role !== "system"),
  ];
}

/**
 * Build the request body for the OpenAI-compatible endpoint.
 */
function buildRequestBody(messages: ChatMessage[], stream: boolean) {
  return {
    model: config.llm.model,
    messages: buildMessages(messages),
    max_tokens: config.llm.maxTokens,
    temperature: config.llm.temperature,
    stream,
  };
}

/**
 * Non-streaming chat completion. Returns the full response.
 * Enforces a 30-second timeout via AbortController.
 */
export async function chatCompletion(req: ChatRequest): Promise<ChatResponse> {
  const body = buildRequestBody(req.messages, false);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000); // 30s timeout

  try {
    const res = await fetch(llmUrl("/chat/completions"), {
      method: "POST",
      headers: llmHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`LLM request failed (${res.status}): ${text}`);
    }

    const data = await res.json() as any;
    const choice = data.choices?.[0];

    return {
      content: choice?.message?.content ?? "",
      model: data.model ?? config.llm.model,
      usage: {
        prompt_tokens: data.usage?.prompt_tokens ?? 0,
        completion_tokens: data.usage?.completion_tokens ?? 0,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Streaming chat completion. Returns a ReadableStream of SSE chunks.
 * Enforces a 30-second timeout via AbortController.
 */
export async function chatCompletionStream(req: ChatRequest): Promise<ReadableStream<Uint8Array>> {
  const body = buildRequestBody(req.messages, true);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000); // 30s timeout

  try {
    const res = await fetch(llmUrl("/chat/completions"), {
      method: "POST",
      headers: llmHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`LLM stream failed (${res.status}): ${text}`);
    }

    if (!res.body) {
      throw new Error("LLM returned no body for stream request");
    }

    // Timeout cleared only on error; the stream itself manages its own lifecycle.
    clearTimeout(timeout);
    return res.body;
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}
