import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "../db/index.js";
import { authMiddleware, requireScope } from "../middleware/auth.js";

export const profileRoutes = new Elysia({ prefix: "/profile" })
  .use(authMiddleware)

  // ─── GET /v1/profile ────────────────────────────────────────────────────
  .get("/", async ({ auth, set }) => {
    requireScope(auth, "sentinel:read");

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, auth.user_id))
      .limit(1);

    if (!user) {
      set.status = 404;
      return { error: "User not found" };
    }

    const [voiceRows, connectorRows, configRows, agentRows, shortcutRows] =
      await Promise.all([
        db
          .select()
          .from(schema.voiceConfigs)
          .where(eq(schema.voiceConfigs.userId, auth.user_id))
          .limit(1),
        db
          .select()
          .from(schema.connectors)
          .where(eq(schema.connectors.userId, auth.user_id)),
        db
          .select()
          .from(schema.componentConfigs)
          .where(eq(schema.componentConfigs.userId, auth.user_id)),
        db
          .select()
          .from(schema.agents)
          .where(eq(schema.agents.userId, auth.user_id)),
        db
          .select()
          .from(schema.shortcuts)
          .where(eq(schema.shortcuts.userId, auth.user_id)),
      ]);

    const voice = voiceRows[0];

    return {
      base: {
        user_id: user.id,
        display_name: user.displayName,
        locale: user.locale,
        avatar_seed: user.avatarSeed,
        created_at: Math.floor(user.createdAt.getTime() / 1000),
        updated_at: Math.floor(user.updatedAt.getTime() / 1000),
      },
      ext: {
        "astral.voice": voice
          ? {
              tts_model: voice.ttsModel,
              tts_voice: voice.ttsVoice,
              stt_model: voice.sttModel,
              stt_language: voice.sttLanguage,
              speaking_speed: voice.speakingSpeed,
              wake_word_enabled: voice.wakeWordEnabled,
            }
          : null,
        "astral.connectors": connectorRows.map((c) => ({
          service_id: c.serviceId,
          service_name: c.serviceName,
          uadp_endpoint: c.uadpEndpoint,
          encrypted_token: c.encryptedToken,
          token_iv: c.tokenIv,
          scopes: c.scopes,
          connected_at: Math.floor(c.connectedAt.getTime() / 1000),
          expires_at: c.expiresAt ? Math.floor(c.expiresAt.getTime() / 1000) : null,
        })),
        "astral.components": configRows.map((cc) => ({
          uadp_type: cc.uadpType,
          config: cc.config,
          updated_at: Math.floor(cc.updatedAt.getTime() / 1000),
        })),
        "astral.agents": agentRows.map((a) => ({
          id: a.id,
          name: a.name,
          system_prompt: a.systemPrompt,
          model: a.model,
          memory: [],
          tools_enabled: a.toolsEnabled,
          created_at: Math.floor(a.createdAt.getTime() / 1000),
          last_active: Math.floor(a.lastActive.getTime() / 1000),
        })),
        "astral.shortcuts": shortcutRows.map((s) => ({
          trigger: s.trigger,
          action: s.action,
          description: s.description,
          icon: s.icon,
        })),
        "astral.input_layer": "text" as const,
      },
      ai_hints: {
        persona: "",
        key_concepts: [],
        user_goals: [],
      },
    };
  })

  // ─── PATCH /v1/profile ──────────────────────────────────────────────────
  .patch(
    "/",
    async ({ auth, body, set }) => {
      requireScope(auth, "sentinel:write");

      const updateData: Record<string, unknown> = {};
      if (body.display_name !== undefined) updateData.displayName = body.display_name;
      if (body.locale !== undefined) updateData.locale = body.locale;
      if (body.avatar_seed !== undefined) updateData.avatarSeed = body.avatar_seed;

      if (Object.keys(updateData).length === 0) {
        set.status = 400;
        return { error: "No fields to update" };
      }

      updateData.updatedAt = new Date();

      const [updated] = await db
        .update(schema.users)
        .set(updateData)
        .where(eq(schema.users.id, auth.user_id))
        .returning();

      if (!updated) {
        set.status = 404;
        return { error: "User not found" };
      }

      return {
        user_id: updated.id,
        display_name: updated.displayName,
        locale: updated.locale,
        avatar_seed: updated.avatarSeed,
        updated_at: Math.floor(updated.updatedAt.getTime() / 1000),
      };
    },
    {
      body: t.Object({
        display_name: t.Optional(t.String({ maxLength: 100 })),
        locale: t.Optional(t.String({ maxLength: 10 })),
        avatar_seed: t.Optional(t.String({ maxLength: 64 })),
      }),
    }
  )

  // ─── GET /v1/profile/voice ──────────────────────────────────────────────
  .get("/voice", async ({ auth, set }) => {
    requireScope(auth, "sentinel:read");

    const [voice] = await db
      .select()
      .from(schema.voiceConfigs)
      .where(eq(schema.voiceConfigs.userId, auth.user_id))
      .limit(1);

    if (!voice) {
      set.status = 404;
      return { error: "Voice config not found" };
    }

    return {
      tts_model: voice.ttsModel,
      tts_voice: voice.ttsVoice,
      stt_model: voice.sttModel,
      stt_language: voice.sttLanguage,
      speaking_speed: voice.speakingSpeed,
      wake_word_enabled: voice.wakeWordEnabled,
    };
  })

  // ─── PATCH /v1/profile/voice ────────────────────────────────────────────
  .patch(
    "/voice",
    async ({ auth, body, set }) => {
      requireScope(auth, "sentinel:write");

      const updateData: Record<string, unknown> = {};
      if (body.tts_model !== undefined) updateData.ttsModel = body.tts_model;
      if (body.tts_voice !== undefined) updateData.ttsVoice = body.tts_voice;
      if (body.stt_model !== undefined) updateData.sttModel = body.stt_model;
      if (body.stt_language !== undefined) updateData.sttLanguage = body.stt_language;
      if (body.speaking_speed !== undefined) updateData.speakingSpeed = body.speaking_speed;
      if (body.wake_word_enabled !== undefined)
        updateData.wakeWordEnabled = body.wake_word_enabled;

      if (Object.keys(updateData).length === 0) {
        set.status = 400;
        return { error: "No fields to update" };
      }

      const [updated] = await db
        .update(schema.voiceConfigs)
        .set(updateData)
        .where(eq(schema.voiceConfigs.userId, auth.user_id))
        .returning();

      if (!updated) {
        // Upsert: create if it doesn't exist
        const [created] = await db
          .insert(schema.voiceConfigs)
          .values({
            id: uuidv7(),
            userId: auth.user_id,
            ...updateData,
          })
          .returning();

        return {
          tts_model: created.ttsModel,
          tts_voice: created.ttsVoice,
          stt_model: created.sttModel,
          stt_language: created.sttLanguage,
          speaking_speed: created.speakingSpeed,
          wake_word_enabled: created.wakeWordEnabled,
        };
      }

      return {
        tts_model: updated.ttsModel,
        tts_voice: updated.ttsVoice,
        stt_model: updated.sttModel,
        stt_language: updated.sttLanguage,
        speaking_speed: updated.speakingSpeed,
        wake_word_enabled: updated.wakeWordEnabled,
      };
    },
    {
      body: t.Object({
        tts_model: t.Optional(t.String()),
        tts_voice: t.Optional(t.String()),
        stt_model: t.Optional(t.String()),
        stt_language: t.Optional(t.String()),
        speaking_speed: t.Optional(t.Number({ minimum: 0.5, maximum: 2.0 })),
        wake_word_enabled: t.Optional(t.Boolean()),
      }),
    }
  );
