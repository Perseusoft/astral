import { config } from "../config.js";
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
 */
export async function chatCompletion(req: ChatRequest): Promise<ChatResponse> {
  const body = buildRequestBody(req.messages, false);

  const res = await fetch(`${config.llm.endpoint}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.llm.apiKey ? { Authorization: `Bearer ${config.llm.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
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
}

/**
 * Streaming chat completion. Returns a ReadableStream of SSE chunks.
 */
export async function chatCompletionStream(req: ChatRequest): Promise<ReadableStream<Uint8Array>> {
  const body = buildRequestBody(req.messages, true);

  const res = await fetch(`${config.llm.endpoint}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.llm.apiKey ? { Authorization: `Bearer ${config.llm.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM stream failed (${res.status}): ${text}`);
  }

  if (!res.body) {
    throw new Error("LLM returned no body for stream request");
  }

  return res.body;
}
