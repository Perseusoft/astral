import { config } from "../config.js";
import {
  callChatCompletion,
  callChatCompletionStream,
  expectedProviderId,
} from "./providers.js";
import { getSystemPrompt } from "./system-prompt.js";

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
  provider: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/**
 * Prepends the Astral system prompt (provider-aware) to the conversation.
 */
function buildMessages(userMessages: ChatMessage[]): ChatMessage[] {
  const promptProvider = expectedProviderId(config.providers);
  return [
    { role: "system", content: getSystemPrompt("uadp", promptProvider) },
    ...userMessages.filter((m) => m.role !== "system"),
  ];
}

/**
 * Non-streaming chat completion with provider fallback.
 */
export async function chatCompletion(req: ChatRequest): Promise<ChatResponse> {
  const { raw, provider, model } = await callChatCompletion(config.providers, {
    messages: buildMessages(req.messages),
    max_tokens: config.llm.maxTokens,
    temperature: config.llm.temperature,
  });

  const choice = raw.choices?.[0];
  const inTok = raw.usage?.prompt_tokens ?? 0;
  const outTok = raw.usage?.completion_tokens ?? 0;

  return {
    content: choice?.message?.content ?? "",
    model,
    provider,
    usage: {
      prompt_tokens: inTok,
      completion_tokens: outTok,
      total_tokens: inTok + outTok,
    },
  };
}

/**
 * Streaming chat completion with provider fallback on pre-stream errors.
 * Returns the raw SSE stream plus which provider served it.
 */
export async function chatCompletionStream(
  req: ChatRequest
): Promise<{ stream: ReadableStream<Uint8Array>; provider: string; model: string }> {
  return callChatCompletionStream(config.providers, {
    messages: buildMessages(req.messages),
    max_tokens: config.llm.maxTokens,
    temperature: config.llm.temperature,
    stream: true,
  });
}
