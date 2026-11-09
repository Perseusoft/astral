import { Elysia, t } from "elysia";
import { eq, and, desc, lt, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { MAX_HISTORY_ROWS } from "../config.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

export const historyRoutes = new Elysia({ prefix: "/history" })
  .use(authMiddleware)

  // ─── GET /v1/history?limit=50&cursor= ──────────────────────────────────
  .get(
    "/",
    async ({ auth, query }) => {
      requireScope(auth, "sentinel:history");

      const limit = Math.min(Math.max(parseInt(query.limit ?? "50", 10), 1), 200);
      const cursor = query.cursor;

      let rows;

      if (cursor) {
        const cursorDate = new Date(cursor);
        rows = await db
          .select()
          .from(schema.history)
          .where(
            and(
              eq(schema.history.userId, auth.user_id),
              lt(schema.history.createdAt, cursorDate)
            )
          )
          .orderBy(desc(schema.history.createdAt))
          .limit(limit + 1);
      } else {
        rows = await db
          .select()
          .from(schema.history)
          .where(eq(schema.history.userId, auth.user_id))
          .orderBy(desc(schema.history.createdAt))
          .limit(limit + 1);
      }

      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);
      const nextCursor = hasMore
        ? items[items.length - 1].createdAt.toISOString()
        : null;

      return {
        items: items.map((h) => ({
          id: h.id,
          user_id: h.userId,
          agent_id: h.agentId,
          role: h.role,
          content: h.content,
          metadata: h.metadata,
          created_at: Math.floor(h.createdAt.getTime() / 1000),
        })),
        next_cursor: nextCursor,
      };
    },
    {
      query: t.Object({
        limit: t.Optional(t.String({ maxLength: 6 })),
        cursor: t.Optional(t.String({ maxLength: 64 })),
      }),
    }
  )

  // ─── POST /v1/history ──────────────────────────────────────────────────
  .post(
    "/",
    async ({ auth, body, set }) => {
      requireScope(auth, "sentinel:history");

      const [created] = await db
        .insert(schema.history)
        .values({
          id: uuidv7(),
          userId: auth.user_id,
          agentId: body.agent_id ?? null,
          role: body.role,
          content: body.content,
          metadata: body.metadata ?? null,
        })
        .returning();

      // Per-user row cap: prune the oldest rows beyond MAX_HISTORY_ROWS.
      const stale = await db
        .select({ id: schema.history.id })
        .from(schema.history)
        .where(eq(schema.history.userId, auth.user_id))
        .orderBy(desc(schema.history.createdAt))
        .offset(MAX_HISTORY_ROWS);
      if (stale.length > 0) {
        await db.delete(schema.history).where(
          and(
            eq(schema.history.userId, auth.user_id),
            inArray(schema.history.id, stale.map((r) => r.id))
          )
        );
      }

      set.status = 201;
      return {
        id: created.id,
        user_id: created.userId,
        agent_id: created.agentId,
        role: created.role,
        content: created.content,
        metadata: created.metadata,
        created_at: Math.floor(created.createdAt.getTime() / 1000),
      };
    },
    {
      body: t.Object({
        agent_id: t.Optional(t.Nullable(t.String({ maxLength: 64 }))),
        role: t.String({ maxLength: 20 }),
        content: t.String({ maxLength: 65_536 }),
        metadata: t.Optional(t.Nullable(t.Record(t.String({ maxLength: 128 }), t.Unknown()))),
      }),
    }
  )

  // ─── DELETE /v1/history ────────────────────────────────────────────────
  .delete("/", async ({ auth, set }) => {
    requireScope(auth, "sentinel:history");

    await db
      .delete(schema.history)
      .where(eq(schema.history.userId, auth.user_id));

    set.status = 204;
    return null;
  });
