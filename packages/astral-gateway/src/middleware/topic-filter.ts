import { Elysia } from "elysia";

/**
 * Patterns that indicate a clearly off-topic request (strict — only block
 * obvious misuse). These are consulted only for messages of 50 characters or
 * more; see `checkTopic`, where the length floor short-circuits ahead of them.
 */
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
 * Returns null if the message is allowed, or a rejection message if not.
 *
 * Despite the name, this is not a topicality judge. There is one rejection
 * band, and all three conditions must hold at once:
 *
 *   1. the message is at least 50 characters, AND
 *   2. it names no service (`ON_TOPIC_KEYWORDS`), AND
 *   3. it matches an `OFF_TOPIC_PATTERNS` entry.
 *
 * Everything else is allowed, including long messages that match nothing — the
 * system prompt handles those far better than a regex can. The band is a cost
 * guard rather than a taste judgement: `/v1/chat` serves anonymous traffic
 * against the operator's budget, so the one abuse worth a middleware is "be my
 * free coding assistant". Ordinary questions get answered; an agentic browser
 * with web search that refused to look up the weather would be refusing its own
 * purpose.
 *
 * Note the order, which is the surprising part: the length floor short-circuits
 * *before* `OFF_TOPIC_PATTERNS` is consulted, so a short message matching a
 * pattern is still allowed. "Write me a story about dragons" (30 chars) passes;
 * the same request padded past 50 does not. The floor's only job is to decide
 * whether the pattern list runs at all — the other two branches return null
 * regardless. Change the floor and you change the width of the band; see
 * `tests/topic-filter.test.ts`, which asserts on that boundary.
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
