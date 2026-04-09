/**
 * /v1/llm — Universal LLM proxy endpoint.
 *
 * Astral desktop calls this instead of hitting Claude/NVIDIA directly.
 * API keys stay server-side. Full usage metrics returned.
 */

import { Elysia, t } from "elysia";
import { llmComplete, getProviders } from "../llm/multi-provider.js";

const llmBody = t.Object({
  system: t.String({ maxLength: 8000 }),
  user: t.String({ minLength: 1, maxLength: 16000 }),
  max_tokens: t.Optional(t.Number({ minimum: 1, maximum: 4096 })),
  temperature: t.Optional(t.Number({ minimum: 0, maximum: 2 })),
  provider: t.Optional(t.Union([t.Literal("anthropic"), t.Literal("openai-compat")])),
  model: t.Optional(t.String()),
  tools: t.Optional(t.Array(t.Any())),
});

export const llmRoutes = new Elysia({ prefix: "/v1" })

  // ─── LLM completion (used by Tauri desktop) ────────────────────────────
  .post(
    "/llm",
    async ({ body }) => {
      const result = await llmComplete({
        system: body.system,
        user: body.user,
        max_tokens: body.max_tokens,
        temperature: body.temperature,
        provider: body.provider as any,
        model: body.model,
        tools: body.tools,
      });

      return {
        content: result.content,
        model: result.model,
        provider: result.provider,
        usage: result.usage,
        raw_blocks: result.raw_blocks,
      };
    },
    { body: llmBody }
  )

  // ─── Provider info ─────────────────────────────────────────────────────
  .get("/llm/providers", () => getProviders());
