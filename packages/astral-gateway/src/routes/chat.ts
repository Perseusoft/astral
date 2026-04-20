import { Elysia, t } from "elysia";
import { authMiddleware } from "../middleware/auth.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { topicFilter } from "../middleware/topic-filter.js";
import { agentChat } from "../agent/agent.js";
import { chatCompletion, chatCompletionStream } from "../llm/proxy.js";
import { callChatCompletionStream, describeChainPublic } from "../llm/providers.js";
import { extractArticle } from "../agent/readability.js";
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
      body: t.String({ maxLength: 50000 }),
      source: t.Optional(t.String({ maxLength: 200 })),
    }),
    { minItems: 1, maxItems: 8 }
  ),
  provider: t.Optional(t.String({ maxLength: 32 })),
  custom_prompt: t.Optional(t.String({ maxLength: 2000 })),
});

const ACTION_PROMPTS: Record<string, string> = {
  summarize:
    "You are Astral's synthesis agent. Produce a sharp, intelligent brief of the source(s) — the kind a busy analyst would write.\n\n" +
    "Structure (strict, NO section labels — do NOT write 'TL;DR:' or 'So what:'):\n" +
    "1) Two to three sentences that crisply explain what happened and why it matters. Lead with the strongest fact.\n" +
    "2) A blank line, then 3–5 bullet points of the most informative concrete details (names, numbers, dates, mechanisms). Each bullet under 22 words.\n" +
    "3) A blank line, then ONE final bold sentence that delivers the takeaway — written as a direct statement, surrounded by ** on both ends.\n\n" +
    "Style rules:\n" +
    "- No headings, no 'Summary:' prefix, no '##', no code fences.\n" +
    "- Never write 'this article' / 'the author' / 'the text' — write about the subject directly.\n" +
    "- Short declarative sentences. Active voice. No hedging ('seems to', 'might be').\n" +
    "- Preserve specifics; drop filler and editorial padding.\n" +
    "- If multiple sources, synthesize across them — do not enumerate one by one.",
  compare:
    "You are Astral's synthesis agent. Compare the provided sources as a clean markdown brief.\n\n" +
    "Structure (no section labels):\n" +
    "1) A single sentence that names what is being compared and the dimension of difference.\n" +
    "2) A blank line, then a markdown table: first column is the attribute, one column per source (use a short source tag).\n" +
    "3) Attributes to cover when relevant: focus, core claim, evidence, stance, audience, notable specifics.\n" +
    "4) A blank line, then 2–3 bullets on the sharpest disagreements or gaps.\n" +
    "5) A blank line, then one bold sentence delivering the verdict — surrounded by ** on both ends.\n\n" +
    "Keep the table compact. No headings other than the table. No code fences.",
  join:
    "You are Astral's synthesis agent. Merge the sources into one coherent brief, as if they were one piece.\n\n" +
    "Structure:\n" +
    "1) A single unifying title as level-2 markdown heading (## Title).\n" +
    "2) Integrated paragraphs (2–4) that weave the facts together and resolve overlaps. No bullet lists.\n" +
    "3) A blank line, then one bold takeaway sentence surrounded by ** on both ends.\n\n" +
    "Keep concrete specifics. Never list sources. Never say 'article 1'. Write it as one continuous piece.",
  speech:
    "You are Astral's voice agent. Rewrite the source(s) as a natural spoken monologue for text-to-speech.\n\n" +
    "Rules:\n" +
    "- 150–220 words, conversational, like a confident narrator in a podcast cold-open.\n" +
    "- Plain text only — no markdown, no bullets, no headings, no URLs, no parentheticals, no source citations.\n" +
    "- Open mid-thought with the strongest fact; no greetings; no 'in this piece'.\n" +
    "- Use commas and periods to control pacing. Short sentences mixed with medium ones.\n" +
    "- Close with a single pointed takeaway sentence.",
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
      const system = body.custom_prompt
        ? "You are Astral's assistant. The user selected text and is asking you to do something specific with it.\n\n" +
          "Rules:\n" +
          "- Do EXACTLY what the user asks — nothing more, nothing less.\n" +
          "- Be concise. No introductions, no 'here is', no filler.\n" +
          "- If asked to format a note: give a clean title + body. That's it.\n" +
          "- If asked to create a task: one clear action line + priority + deadline.\n" +
          "- If asked to summarize: 2-3 bullet points max.\n" +
          "- Use markdown for structure. Keep it tight.\n" +
          "- Do NOT add unsolicited suggestions or commentary."
        : ACTION_PROMPTS[body.action];
      const user = body.custom_prompt
        ? `## User's question\n${body.custom_prompt}\n\n## Selected content\n${formatSources(body.items)}`
        : formatSources(body.items);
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
  )

  // ─── Readability: transform a URL into uadp:article for agentic viewing ──
  .post(
    "/agent/readability",
    async ({ body }) => {
      try {
        const article = await extractArticle(body.url);
        return {
          success: true,
          data: article,
        };
      } catch (e: any) {
        return {
          success: false,
          error: e.message ?? "Failed to extract article",
        };
      }
    },
    {
      body: t.Object({
        url: t.String({ minLength: 10, maxLength: 2048 }),
      }),
    }
  );
