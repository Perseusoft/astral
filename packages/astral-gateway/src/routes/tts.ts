/**
 * /v1/tts — text-to-speech via Microsoft Edge neural voices.
 *
 * Neural quality, multilingual, free. Uses the same WebSocket endpoint
 * that Edge's "Read aloud" feature uses. No API key required.
 */

import { Elysia, t } from "elysia";
import { synthesizeEdgeTTS, EDGE_VOICES, DEFAULT_VOICE } from "../llm/edge-tts.js";
import { gatewayGate } from "../middleware/gateway-gate.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { quotaGuard } from "../middleware/quota.js";
import {
  ANONYMOUS,
  PAID_UNAUTHORIZED,
  QUOTA_EXHAUSTED,
  RATE_LIMITED,
  SIGNED,
  TAG,
} from "../openapi/document.js";

const ttsBody = t.Object({
  text: t.String({ minLength: 1, maxLength: 8000 }),
  voice: t.Optional(t.String({ maxLength: 64 })),
  rate: t.Optional(t.Number({ minimum: -50, maximum: 50 })),
  pitch: t.Optional(t.Number({ minimum: -50, maximum: 50 })),
});

export const ttsRoutes = new Elysia({ prefix: "/v1" })
  // Unsigned callers are refused before rate limiting, quota or a provider.
  .use(gatewayGate)
  .use(chatRateLimit)
  // TTS spends the operator's bandwidth and Edge quota, and it is trivially
  // scriptable, so it consumes the same per-device daily allowance as chat.
  // No LLM call happens here, so the admission reservation is refunded at
  // settle and TTS contributes nothing to the month's dollar total.
  .use(quotaGuard)

  // ─── List available neural voices ──────────────────────────────
  .get(
    "/tts/voices",
    () => ({
      voices: Object.entries(EDGE_VOICES).map(([id, meta]) => ({ id, ...meta })),
      default: DEFAULT_VOICE,
    }),
    {
      detail: {
        tags: [TAG.tts],
        summary: "List the available neural voices",
        description:
          "A static table plus the default voice id. Anonymous, exempt from the rate " +
          "limiter and from quota — nothing is synthesised and no network call is made.",
        ...ANONYMOUS,
        responses: {
          200: { description: "`{ voices: [{ id, … }], default }`." },
        },
      },
    }
  )

  // ─── Synthesize audio (MP3) ─────────────────────────────────────
  // Returns audio/mpeg bytes. Clients play via HTMLAudioElement with
  // a blob URL or an object URL from the response.
  .post(
    "/tts",
    async ({ body, set, headers }) => {
      // Cost-bearing route (TTS synthesis) — require the same HMAC challenge as /v1/llm.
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
      } catch (e: unknown) {
        console.warn("[tts] synthesis failed:", e);
        set.status = 502;
        return { error: "TTS failed" };
      }
    },
    {
      body: ttsBody,
      detail: {
        tags: [TAG.tts],
        summary: "Synthesise speech (MP3)",
        description:
          "Returns `audio/mpeg` bytes over the same WebSocket endpoint Edge's " +
          "\"Read aloud\" uses. No provider key is involved and no LLM is called, so " +
          "this contributes nothing to the month's dollar total — the admission " +
          "reservation is refunded at settle.\n\n" +
          "It still consumes the per-install daily allowance, because it spends the " +
          "operator's bandwidth and Edge quota and is trivially scriptable — and for " +
          "the same reason it is behind the install credential like every other metered " +
          "POST, refused with 401 under `GATEWAY_INSTALL_MODE=required`.\n\n" +
          "Signed in the same friction-only, conditional sense as the other " +
          "cost-bearing POSTs.",
        ...SIGNED,
        responses: {
          200: {
            description:
              "MP3 bytes. `X-TTS-Engine` and `X-TTS-Voice` name what produced them; " +
              "`Cache-Control: no-store`.",
            content: { "audio/mpeg": {} },
          },
          401: PAID_UNAUTHORIZED,
          402: QUOTA_EXHAUSTED,
          429: RATE_LIMITED,
          502: { description: "Edge TTS failed. `{ error }`." },
        },
      },
    }
  );
