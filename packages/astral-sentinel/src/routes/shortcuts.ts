import { Elysia, t } from "elysia";
import { eq, and } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

const MAX_SHORTCUTS = parseInt(process.env.MAX_SHORTCUTS_PER_USER ?? "100", 10);

export const shortcutRoutes = new Elysia({ prefix: "/shortcuts" })
  .use(authMiddleware)

  // ─── GET /v1/shortcuts ──────────────────────────────────────────────────
  .get("/", async ({ auth }) => {
    requireScope(auth, "sentinel:read");

    const rows = await db
      .select()
      .from(schema.shortcuts)
      .where(eq(schema.shortcuts.userId, auth.user_id));

    return rows.map((s) => ({
      trigger: s.trigger,
      action: s.action,
      description: s.description,
      icon: s.icon,
    }));
  })

  // ─── POST /v1/shortcuts ─────────────────────────────────────────────────
  .post(
    "/",
    async ({ auth, body, set }) => {
      requireScope(auth, "sentinel:write");

      // Check limit
      const existing = await db
        .select({ id: schema.shortcuts.id })
        .from(schema.shortcuts)
        .where(eq(schema.shortcuts.userId, auth.user_id));

      if (existing.length >= MAX_SHORTCUTS) {
        set.status = 422;
        return { error: `Maximum of ${MAX_SHORTCUTS} shortcuts per user` };
      }

      // Check for duplicate trigger
      const [dup] = await db
        .select()
        .from(schema.shortcuts)
        .where(
          and(
            eq(schema.shortcuts.userId, auth.user_id),
            eq(schema.shortcuts.trigger, body.trigger)
          )
        )
        .limit(1);

      if (dup) {
        set.status = 409;
        return { error: `Shortcut with trigger "${body.trigger}" already exists` };
      }

      const [created] = await db
        .insert(schema.shortcuts)
        .values({
          id: uuidv7(),
          userId: auth.user_id,
          trigger: body.trigger,
          action: body.action,
          description: body.description ?? "",
          icon: body.icon ?? "command",
        })
        .returning();

      set.status = 201;
      return {
        trigger: created.trigger,
        action: created.action,
        description: created.description,
        icon: created.icon,
      };
    },
    {
      body: t.Object({
        trigger: t.String({ minLength: 1, maxLength: 100 }),
        action: t.String(),
        description: t.Optional(t.String({ maxLength: 500 })),
        icon: t.Optional(t.String({ maxLength: 50 })),
      }),
    }
  )

  // ─── DELETE /v1/shortcuts/:trigger ──────────────────────────────────────
  .delete("/:trigger", async ({ auth, params, set }) => {
    requireScope(auth, "sentinel:write");

    const trigger = decodeURIComponent(params.trigger);

    await db
      .delete(schema.shortcuts)
      .where(
        and(
          eq(schema.shortcuts.userId, auth.user_id),
          eq(schema.shortcuts.trigger, trigger)
        )
      );

    set.status = 204;
    return null;
  });
