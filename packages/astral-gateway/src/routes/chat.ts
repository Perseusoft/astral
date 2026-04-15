import { Elysia, t } from "elysia";
import { authMiddleware } from "../middleware/auth.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { topicFilter } from "../middleware/topic-filter.js";
import { agentChat } from "../agent/agent.js";
import { chatCompletion, chatCompletionStream } from "../llm/proxy.js";
import { describeChainPublic } from "../llm/providers.js";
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
  );
