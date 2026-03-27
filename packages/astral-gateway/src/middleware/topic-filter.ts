import { Elysia } from "elysia";

/** Patterns that indicate an off-topic request. */
const OFF_TOPIC_PATTERNS = [
  /```[\w]*\n/,                                                // code blocks
  /\b(homework|essay|write me a story|solve this|calculate)\b/i,
  /\b(recipe|weather forecast|stock price|translate this)\b/i,
  /\b(who is the president|capital of|population of)\b/i,
  /\b(play a game|tell me a joke|sing|poem)\b/i,
];

/** Keywords that confirm the request is about Astral/UADP. */
const ON_TOPIC_KEYWORDS = [
  "astral", "uadp", "browser", "agent", "agentic",
  "service", "manifest", "protocol", "cosmos", "sentinel",
  "passkey", "component", "render", "discovery",
  "nova", "pulse", "orbit", "zinc", "market", "stream",
  "echo", "herald", "lyra", "vortex", "beacon", "compass",
  "flame", "atlas", "download", "install", "gateway",
  "tauri", "webauthn", "ipc", "playground",
  "perseusoft", "configurar", "instalar", "descargar",
];

/**
 * Checks if a user message is on-topic (about Astral/UADP).
 * Returns null if allowed, or a rejection message if off-topic.
 */
export function checkTopic(content: string): string | null {
  const lower = content.toLowerCase();

  // Allow if it contains any on-topic keyword
  const hasOnTopic = ON_TOPIC_KEYWORDS.some((kw) => lower.includes(kw));
  if (hasOnTopic) return null;

  // Reject if it matches off-topic patterns
  const isOffTopic = OFF_TOPIC_PATTERNS.some((rx) => rx.test(content));
  if (isOffTopic) {
    return "I can only help with Astral and UADP topics. Try asking about how Astral works, UADP services, or how to get started.";
  }

  // Short messages without keywords — let the system prompt handle it
  if (content.length < 200) return null;

  // Long messages without any on-topic keyword — likely off-topic
  return "I can only help with Astral and UADP topics. Try asking about how Astral works, UADP services, or how to get started.";
}

/**
 * Topic filter middleware. Checks the last user message in the conversation.
 */
export const topicFilter = new Elysia({ name: "topic-filter" }).onBeforeHandle(
  ({ body, set }: { body: any; set: any }) => {
    const messages = body?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return;

    // Check the last user message
    const lastUser = [...messages].reverse().find((m: any) => m.role === "user");
    if (!lastUser) return;

    const rejection = checkTopic(lastUser.content ?? "");
    if (rejection) {
      set.status = 422;
      return { error: "off_topic", message: rejection };
    }
  }
);
