import { Elysia, t } from "elysia";
import { eq, and } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

const MAX_AGENTS = parseInt(process.env.MAX_AGENTS_PER_USER ?? "20", 10);

async function agentWithMemory(agent: typeof schema.agents.$inferSelect) {
  const memoryRows = await db
    .select()
    .from(schema.agentMemory)
    .where(eq(schema.agentMemory.agentId, agent.id));

  return {
    id: agent.id,
    name: agent.name,
    system_prompt: agent.systemPrompt,
    model: agent.model,
    memory: memoryRows.map((m) => ({
      id: m.id,
      content: m.content,
      role: m.role as "system" | "user" | "assistant",
      created_at: Math.floor(m.createdAt.getTime() / 1000),
    })),
    tools_enabled: agent.toolsEnabled,
    created_at: Math.floor(agent.createdAt.getTime() / 1000),
    last_active: Math.floor(agent.lastActive.getTime() / 1000),
  };
}

export const agentRoutes = new Elysia({ prefix: "/agents" })
  .use(authMiddleware)

  // ─── GET /v1/agents ─────────────────────────────────────────────────────
  .get("/", async ({ auth }) => {
    requireScope(auth, "sentinel:agents");

    const rows = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.userId, auth.user_id));

    return Promise.all(rows.map(agentWithMemory));
  })

  // ─── POST /v1/agents ────────────────────────────────────────────────────
  .post(
    "/",
    async ({ auth, body, set }) => {
      requireScope(auth, "sentinel:agents");

      const existing = await db
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(eq(schema.agents.userId, auth.user_id));

      if (existing.length >= MAX_AGENTS) {
        set.status = 422;
        return { error: `Maximum of ${MAX_AGENTS} agents per user` };
      }

      const [created] = await db
        .insert(schema.agents)
        .values({
          id: uuidv7(),
          userId: auth.user_id,
          name: body.name,
          systemPrompt: body.system_prompt ?? "",
          model: body.model ?? "claude-sonnet-4-6",
          toolsEnabled: body.tools_enabled ?? [],
        })
        .returning();

      set.status = 201;
      return agentWithMemory(created);
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 200 }),
        system_prompt: t.Optional(t.String()),
        model: t.Optional(t.String()),
        tools_enabled: t.Optional(t.Array(t.String())),
      }),
    }
  )

  // ─── PATCH /v1/agents/:id ───────────────────────────────────────────────
  .patch(
    "/:id",
    async ({ auth, params, body, set }) => {
      requireScope(auth, "sentinel:agents");

      const updateData: Record<string, unknown> = {};
      if (body.name !== undefined) updateData.name = body.name;
      if (body.system_prompt !== undefined) updateData.systemPrompt = body.system_prompt;
      if (body.model !== undefined) updateData.model = body.model;
      if (body.tools_enabled !== undefined) updateData.toolsEnabled = body.tools_enabled;
      updateData.lastActive = new Date();

      const [updated] = await db
        .update(schema.agents)
        .set(updateData)
        .where(
          and(eq(schema.agents.id, params.id), eq(schema.agents.userId, auth.user_id))
        )
        .returning();

      if (!updated) {
        set.status = 404;
        return { error: "Agent not found" };
      }

      return agentWithMemory(updated);
    },
    {
      body: t.Object({
        name: t.Optional(t.String({ maxLength: 200 })),
        system_prompt: t.Optional(t.String()),
        model: t.Optional(t.String()),
        tools_enabled: t.Optional(t.Array(t.String())),
      }),
    }
  )

  // ─── DELETE /v1/agents/:id ──────────────────────────────────────────────
  .delete("/:id", async ({ auth, params, set }) => {
    requireScope(auth, "sentinel:agents");

    await db
      .delete(schema.agents)
      .where(
        and(eq(schema.agents.id, params.id), eq(schema.agents.userId, auth.user_id))
      );

    set.status = 204;
    return null;
  })

  // ─── POST /v1/agents/:id/memory ─────────────────────────────────────────
  .post(
    "/:id/memory",
    async ({ auth, params, body, set }) => {
      requireScope(auth, "sentinel:agents");

      // Verify agent belongs to user
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(
          and(eq(schema.agents.id, params.id), eq(schema.agents.userId, auth.user_id))
        )
        .limit(1);

      if (!agent) {
        set.status = 404;
        return { error: "Agent not found" };
      }

      const [created] = await db
        .insert(schema.agentMemory)
        .values({
          id: uuidv7(),
          agentId: params.id,
          content: body.content,
          role: body.role,
        })
        .returning();

      set.status = 201;
      return {
        id: created.id,
        content: created.content,
        role: created.role,
        created_at: Math.floor(created.createdAt.getTime() / 1000),
      };
    },
    {
      body: t.Object({
        content: t.String(),
        role: t.Union([t.Literal("system"), t.Literal("user"), t.Literal("assistant")]),
      }),
    }
  )

  // ─── DELETE /v1/agents/:id/memory ───────────────────────────────────────
  .delete("/:id/memory", async ({ auth, params, set }) => {
    requireScope(auth, "sentinel:agents");

    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(
        and(eq(schema.agents.id, params.id), eq(schema.agents.userId, auth.user_id))
      )
      .limit(1);

    if (!agent) {
      set.status = 404;
      return { error: "Agent not found" };
    }

    await db
      .delete(schema.agentMemory)
      .where(eq(schema.agentMemory.agentId, params.id));

    set.status = 204;
    return null;
  });
