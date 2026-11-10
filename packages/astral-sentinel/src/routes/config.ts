import { Elysia, t } from "elysia";
import { eq, and } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

export const configRoutes = new Elysia({ prefix: "/config" })
  .use(authMiddleware)

  // ─── GET /v1/config/components ──────────────────────────────────────────
  .get("/components", async ({ auth }) => {
    requireScope(auth, "sentinel:read");

    const rows = await db
      .select()
      .from(schema.componentConfigs)
      .where(eq(schema.componentConfigs.userId, auth.user_id));

    return rows.map((cc) => ({
      uadp_type: cc.uadpType,
      config: cc.config,
      updated_at: Math.floor(cc.updatedAt.getTime() / 1000),
    }));
  })

  // ─── PUT /v1/config/components (replace all) ───────────────────────────
  .put(
    "/components",
    async ({ auth, body }) => {
      requireScope(auth, "sentinel:write");

      // Delete all existing configs for this user
      await db
        .delete(schema.componentConfigs)
        .where(eq(schema.componentConfigs.userId, auth.user_id));

      // Insert the new set
      if (body.length > 0) {
        const values = body.map((entry) => ({
          id: uuidv7(),
          userId: auth.user_id,
          uadpType: entry.uadp_type,
          config: entry.config,
        }));

        await db.insert(schema.componentConfigs).values(values);
      }

      const rows = await db
        .select()
        .from(schema.componentConfigs)
        .where(eq(schema.componentConfigs.userId, auth.user_id));

      return rows.map((cc) => ({
        uadp_type: cc.uadpType,
        config: cc.config,
        updated_at: Math.floor(cc.updatedAt.getTime() / 1000),
      }));
    },
    {
      body: t.Array(
        t.Object({
          uadp_type: t.String({ maxLength: 100 }),
          config: t.Record(t.String({ maxLength: 128 }), t.Unknown()),
        }),
        { maxItems: 100 }
      ),
    }
  )

  // ─── PATCH /v1/config/components/:type ─────────────────────────────────
  .patch(
    "/components/:type",
    async ({ auth, params, body, set }) => {
      requireScope(auth, "sentinel:write");

      const uadpType = decodeURIComponent(params.type);

      const [existing] = await db
        .select()
        .from(schema.componentConfigs)
        .where(
          and(
            eq(schema.componentConfigs.userId, auth.user_id),
            eq(schema.componentConfigs.uadpType, uadpType)
          )
        )
        .limit(1);

      if (existing) {
        const mergedConfig = { ...existing.config, ...body.config };

        const [updated] = await db
          .update(schema.componentConfigs)
          .set({ config: mergedConfig, updatedAt: new Date() })
          .where(eq(schema.componentConfigs.id, existing.id))
          .returning();

        return {
          uadp_type: updated.uadpType,
          config: updated.config,
          updated_at: Math.floor(updated.updatedAt.getTime() / 1000),
        };
      }

      // Create new config entry
      const [created] = await db
        .insert(schema.componentConfigs)
        .values({
          id: uuidv7(),
          userId: auth.user_id,
          uadpType,
          config: body.config,
        })
        .returning();

      set.status = 201;
      return {
        uadp_type: created.uadpType,
        config: created.config,
        updated_at: Math.floor(created.updatedAt.getTime() / 1000),
      };
    },
    {
      body: t.Object({
        config: t.Record(t.String({ maxLength: 128 }), t.Unknown()),
      }),
    }
  );
