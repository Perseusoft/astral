import { Elysia, t } from "elysia";
import { eq, and } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

const MAX_CONNECTORS = parseInt(process.env.MAX_CONNECTORS_PER_USER ?? "50", 10);

export const connectorRoutes = new Elysia({ prefix: "/connectors" })
  .use(authMiddleware)

  // ─── GET /v1/connectors ─────────────────────────────────────────────────
  .get("/", async ({ auth }) => {
    requireScope(auth, "sentinel:connectors");

    const rows = await db
      .select()
      .from(schema.connectors)
      .where(eq(schema.connectors.userId, auth.user_id));

    return rows.map((c) => ({
      service_id: c.serviceId,
      service_name: c.serviceName,
      uadp_endpoint: c.uadpEndpoint,
      encrypted_token: c.encryptedToken,
      token_iv: c.tokenIv,
      scopes: c.scopes,
      connected_at: Math.floor(c.connectedAt.getTime() / 1000),
      expires_at: c.expiresAt ? Math.floor(c.expiresAt.getTime() / 1000) : null,
    }));
  })

  // ─── PUT /v1/connectors/:service_id ─────────────────────────────────────
  .put(
    "/:service_id",
    async ({ auth, params, body, set }) => {
      requireScope(auth, "sentinel:connectors");

      const { service_id } = params;

      // Check if connector already exists (upsert)
      const [existing] = await db
        .select()
        .from(schema.connectors)
        .where(
          and(
            eq(schema.connectors.userId, auth.user_id),
            eq(schema.connectors.serviceId, service_id)
          )
        )
        .limit(1);

      if (existing) {
        const [updated] = await db
          .update(schema.connectors)
          .set({
            serviceName: body.service_name,
            uadpEndpoint: body.uadp_endpoint,
            encryptedToken: body.encrypted_token,
            tokenIv: body.token_iv,
            scopes: body.scopes,
            expiresAt: body.expires_at ? new Date(body.expires_at * 1000) : null,
          })
          .where(eq(schema.connectors.id, existing.id))
          .returning();

        return {
          service_id: updated.serviceId,
          service_name: updated.serviceName,
          uadp_endpoint: updated.uadpEndpoint,
          encrypted_token: updated.encryptedToken,
          token_iv: updated.tokenIv,
          scopes: updated.scopes,
          connected_at: Math.floor(updated.connectedAt.getTime() / 1000),
          expires_at: updated.expiresAt
            ? Math.floor(updated.expiresAt.getTime() / 1000)
            : null,
        };
      }

      // Check limit
      const allConnectors = await db
        .select({ id: schema.connectors.id })
        .from(schema.connectors)
        .where(eq(schema.connectors.userId, auth.user_id));

      if (allConnectors.length >= MAX_CONNECTORS) {
        set.status = 422;
        return { error: `Maximum of ${MAX_CONNECTORS} connectors per user` };
      }

      const [created] = await db
        .insert(schema.connectors)
        .values({
          id: uuidv7(),
          userId: auth.user_id,
          serviceId: service_id,
          serviceName: body.service_name,
          uadpEndpoint: body.uadp_endpoint,
          encryptedToken: body.encrypted_token,
          tokenIv: body.token_iv,
          scopes: body.scopes,
          expiresAt: body.expires_at ? new Date(body.expires_at * 1000) : null,
        })
        .returning();

      set.status = 201;
      return {
        service_id: created.serviceId,
        service_name: created.serviceName,
        uadp_endpoint: created.uadpEndpoint,
        encrypted_token: created.encryptedToken,
        token_iv: created.tokenIv,
        scopes: created.scopes,
        connected_at: Math.floor(created.connectedAt.getTime() / 1000),
        expires_at: created.expiresAt
          ? Math.floor(created.expiresAt.getTime() / 1000)
          : null,
      };
    },
    {
      body: t.Object({
        service_name: t.String({ maxLength: 100 }),
        uadp_endpoint: t.String(),
        encrypted_token: t.String(),
        token_iv: t.String(),
        scopes: t.Array(t.String()),
        expires_at: t.Optional(t.Nullable(t.Number())),
      }),
    }
  )

  // ─── DELETE /v1/connectors/:service_id ──────────────────────────────────
  .delete("/:service_id", async ({ auth, params, set }) => {
    requireScope(auth, "sentinel:connectors");

    await db
      .delete(schema.connectors)
      .where(
        and(
          eq(schema.connectors.userId, auth.user_id),
          eq(schema.connectors.serviceId, params.service_id)
        )
      );

    set.status = 204;
    return null;
  });
