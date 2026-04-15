import { Elysia, t } from "elysia";
import { authMiddleware } from "../middleware/auth.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { topicFilter } from "../middleware/topic-filter.js";
import { agentChat } from "../agent/agent.js";
import { chatCompletion, chatCompletionStream } from "../llm/proxy.js";
import { callChatCompletionStream, describeChainPublic } from "../llm/providers.js";
import { config } from "../config.js";

const messageSchema = t.Object({
  role: t.Union([t.Literal("user"), t.Literal("assistant")]),
  content: t.String({ minLength: 1, maxLength: 16000 }),
});

const chatBody = t.Object({
  messages: t.Array(messageSchema, { minItems: 1, maxItems: 50 }),
  mode: t.Optional(t.Union([t.Literal("uadp"), t.Literal("web")])),
  provider: t.Optional(t.String({ maxLength: 32 })),
});

/** Agentic component action — summarize/compare/join/speech over items. */
const actionBody = t.Object({
  action: t.Union([
    t.Literal("summarize"),
    t.Literal("compare"),
    t.Literal("join"),
    t.Literal("speech"),
  ]),
  /** Opaque source blobs — title + body/summary text. Kept minimal to stay under context. */
  items: t.Array(
    t.Object({
      id: t.String({ maxLength: 128 }),
      title: t.String({ maxLength: 500 }),
      body: t.String({ maxLength: 12000 }),
      source: t.Optional(t.String({ maxLength: 200 })),
    }),
    { minItems: 1, maxItems: 8 }
  ),
  provider: t.Optional(t.String({ maxLength: 32 })),
});

const ACTION_PROMPTS: Record<string, string> = {
  summarize:
    "You are Astral's synthesis agent. Summarize the provided sources into a crisp, structured markdown brief.\n" +
    "Rules:\n" +
    "- Start with a 2-3 sentence TL;DR.\n" +
    "- Follow with 3-6 bullet points of the key facts.\n" +
    "- Use short sentences. No filler. No 'this article/the text'.\n" +
    "- Preserve concrete names, numbers, dates.\n" +
    "- End with a single-line '**So what:**' takeaway.\n" +
    "- Output markdown only, no code fences around the whole response.",
  compare:
    "You are Astral's synthesis agent. Compare the provided sources side-by-side as a markdown table.\n" +
    "Rules:\n" +
    "- First row of table: source titles as columns.\n" +
    "- Rows: the most informative comparable attributes (topic, stance, key claims, evidence, audience).\n" +
    "- Below the table: 2-3 bullets on the sharpest differences.\n" +
    "- End with a '**Bottom line:**' one-liner.\n" +
    "- Output markdown only.",
  join:
    "You are Astral's synthesis agent. Merge the provided sources into one coherent brief, as if they were one article.\n" +
    "Rules:\n" +
    "- Start with a unifying headline (## Heading).\n" +
    "- Integrate the facts into flowing paragraphs, resolving overlaps.\n" +
    "- Keep specifics (names, numbers).\n" +
    "- End with a '**Sources covered:**' list of the source titles.\n" +
    "- Output markdown only.",
  speech:
    "You are Astral's voice agent. Rewrite the provided source(s) into a natural-spoken script suitable for text-to-speech.\n" +
    "Rules:\n" +
    "- Plain sentences, conversational, ~150-220 words.\n" +
    "- No markdown syntax, no bullets, no headings, no URLs.\n" +
    "- No 'hi' opener — dive in.\n" +
    "- Output plain text only.",
};

function formatSources(items: { id: string; title: string; body: string; source?: string }[]): string {
  return items
    .map(
      (it, i) =>
        `--- Source ${i + 1}${it.source ? ` (${it.source})` : ""} ---\nTitle: ${it.title}\n\n${it.body}`
    )
    .join("\n\n");
}

export const chatRoutes = new Elysia({ prefix: "/v1" })
  .use(authMiddleware)
  .use(chatRateLimit)
  .use(topicFilter)

  // ─── Public provider list (aliased ids only, no internal names) ──
  .get("/chat/providers", () => ({
    providers: describeChainPublic(config.providers),
  }))

  // ─── Agentic chat (LLM decides what services to call) ────────────────
  .post(
    "/chat",
    async ({ body }) => {
      const result = await agentChat(body.messages, body.mode ?? "uadp", body.provider);
      return result;
    },
    { body: chatBody }
  )

  // ─── Simple chat (no tool use, just LLM) ──────────────────────────────
  .post(
    "/chat/simple",
    async ({ body }) => {
      const result = await chatCompletion({ messages: body.messages });
      return result;
    },
    { body: chatBody }
  )

  // ─── Streaming chat (SSE) ─────────────────────────────────────────────
  .post(
    "/chat/stream",
    async ({ body }) => {
      const { stream, provider, model } = await chatCompletionStream({
        messages: body.messages,
        stream: true,
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-LLM-Provider": provider,
          "X-LLM-Model": model,
        },
      });
    },
    { body: chatBody }
  )

  // ─── Agentic component action (summarize/compare/join/speech) ────────
  // Streams markdown as SSE so the UI can render tokens live into a
  // synthesis panel. No tool-use — this is pure synthesis over provided
  // source text, which keeps it fast on small NIM models.
  .post(
    "/agent/action",
    async ({ body }) => {
      const system = ACTION_PROMPTS[body.action];
      const user = formatSources(body.items);
      const { stream, provider, model } = await callChatCompletionStream(
        config.providers,
        {
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          max_tokens: body.action === "speech" ? 700 : 1400,
          temperature: 0.4,
          stream: true,
        },
        body.provider ? { forceProvider: body.provider } : undefined,
      );
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-LLM-Provider": provider,
          "X-LLM-Model": model,
          "X-Astral-Action": body.action,
        },
      });
    },
    { body: actionBody }
  );
