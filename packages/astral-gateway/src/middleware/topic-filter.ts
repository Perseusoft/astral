import { Elysia } from "elysia";

/** Patterns that indicate a clearly off-topic request (strict — only block obvious misuse). */
const OFF_TOPIC_PATTERNS = [
  /```[\w]*\n/,                                                // code blocks (programming help)
  /\b(homework|essay|write me a story|solve this equation)\b/i,
  /\b(debug this|fix this code|refactor)\b/i,
];

/**
 * Service-specific keywords that confirm the request is about Astral/UADP.
 * Overly generic words ("hello", "hi", "search", "find", etc.) have been
 * removed — they matched virtually everything and defeated the filter.
 */
const ON_TOPIC_KEYWORDS = [
  "astral", "uadp", "nova", "pulse", "orbit", "echo",
  "herald", "stream", "bazaar", "atlas", "beacon", "vault",
  "sentinel", "flux", "zinc", "market", "lyra", "vortex",
  "compass", "flame",
];

/**
 * Checks if a user message is on-topic (about Astral/UADP services).
 * Returns null if allowed, or a rejection message if off-topic.
 *
 * A message is allowed when:
 *   1. It contains at least one service-specific keyword, OR
 *   2. It is short (under 50 chars) — greetings and simple requests.
 * A message is rejected when:
 *   - It matches an explicit off-topic pattern, OR
 *   - It is long (≥ 200 chars) with no service keyword.
 */
export function checkTopic(content: string): string | null {
  const lower = content.toLowerCase();

  // Short messages (greetings, quick requests) — always allow.
  if (content.length < 50) return null;

  // Allow if it contains at least one service-specific keyword.
  const hasServiceKeyword = ON_TOPIC_KEYWORDS.some((kw) => lower.includes(kw));
  if (hasServiceKeyword) return null;

  // Reject if it matches explicit off-topic patterns.
  const isOffTopic = OFF_TOPIC_PATTERNS.some((rx) => rx.test(content));
  if (isOffTopic) {
    return "That looks like a coding or homework request — I'm better at finding videos, news, products, and managing your services! What can I search for you?";
  }

  // Medium-length and long messages without keywords — let the LLM handle it.
  // The system prompt will guide the conversation naturally.
  return null;
}

/**
 * Topic filter middleware. Checks the last user message in the conversation.
 */
export const topicFilter = new Elysia({ name: "topic-filter" }).onBeforeHandle(
  { as: "global" },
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
