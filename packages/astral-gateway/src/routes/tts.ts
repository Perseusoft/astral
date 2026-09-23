/**
 * /v1/tts — text-to-speech via Microsoft Edge neural voices.
 *
 * Neural quality, multilingual, free. Uses the same WebSocket endpoint
 * that Edge's "Read aloud" feature uses. No API key required.
 */

import { Elysia, t } from "elysia";
import { synthesizeEdgeTTS, EDGE_VOICES, DEFAULT_VOICE } from "../llm/edge-tts.js";
import { validateSignature } from "../middleware/gateway-sig.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { quotaGuard } from "../middleware/quota.js";

const ttsBody = t.Object({
  text: t.String({ minLength: 1, maxLength: 8000 }),
  voice: t.Optional(t.String({ maxLength: 64 })),
  rate: t.Optional(t.Number({ minimum: -50, maximum: 50 })),
  pitch: t.Optional(t.Number({ minimum: -50, maximum: 50 })),
});

export const ttsRoutes = new Elysia({ prefix: "/v1" })
  .use(chatRateLimit)
  // TTS spends the operator's bandwidth and Edge quota, and it is trivially
  // scriptable, so it consumes the same per-device daily allowance as chat.
  // No LLM call happens here, so the admission reservation is refunded at
  // settle and TTS contributes nothing to the month's dollar total.
  .use(quotaGuard)

  // ─── List available neural voices ──────────────────────────────
  .get("/tts/voices", () => ({
    voices: Object.entries(EDGE_VOICES).map(([id, meta]) => ({ id, ...meta })),
    default: DEFAULT_VOICE,
  }))

  // ─── Synthesize audio (MP3) ─────────────────────────────────────
  // Returns audio/mpeg bytes. Clients play via HTMLAudioElement with
  // a blob URL or an object URL from the response.
  .post(
    "/tts",
    async ({ body, set, headers }) => {
      // Cost-bearing route (TTS synthesis) — require the same HMAC challenge as /v1/llm.
      await validateSignature(headers);
      try {
        const audio = await synthesizeEdgeTTS(body.text, {
          voice: body.voice,
          rate: body.rate ?? 0,
          pitch: body.pitch ?? 0,
        });
        set.headers["Content-Type"] = "audio/mpeg";
        set.headers["Cache-Control"] = "no-store";
        set.headers["X-TTS-Engine"] = "edge";
        set.headers["X-TTS-Voice"] = body.voice ?? DEFAULT_VOICE;
        return new Response(audio as any, {
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "no-store",
            "X-TTS-Engine": "edge",
            "X-TTS-Voice": body.voice ?? DEFAULT_VOICE,
          },
        });
      } catch (e: any) {
        set.status = 502;
        return { error: e?.message ?? "TTS failed" };
      }
    },
    { body: ttsBody }
  );
