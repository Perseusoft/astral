import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { config } from "./config.js";
import { chatRoutes } from "./routes/chat.js";
import { llmRoutes } from "./routes/llm.js";
import { ttsRoutes } from "./routes/tts.js";
import { quotaRoutes } from "./routes/quota.js";
import { markRoutes } from "./routes/mark.js";
import { healthRoutes } from "./routes/health.js";
import { getMeteringStore } from "./metering/meter.js";
import { referenceBootLine, referenceRoutes } from "./openapi/reference.js";

const app = new Elysia()
  // ─── Global middleware ──────────────────────────────────────────────────
  .use(
    cors({
      origin: config.allowedOrigins,
      methods: ["GET", "POST", "OPTIONS"],
      // Must list every header our own clients send, or the browser blocks the
      // request at preflight before it ever leaves. Both of these are ours:
      //   x-gateway-sig       — anti-bot HMAC, sent when GATEWAY_API_KEY is
      //                         baked into the desktop build (see gateway-sig.ts)
      //   x-astral-device-id  — free-tier quota identity (see metering/identity.ts)
      // Omitting x-gateway-sig broke every browser-side call from a build that
      // had the key: "Request header field x-gateway-sig is not allowed by
      // Access-Control-Allow-Headers".
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "x-gateway-sig",
        "x-astral-device-id",
      ],
    })
  )

  // ─── Global error handler ──────────────────────────────────────────────
  .onError(({ error, set }) => {
    const status = (error as { status?: unknown }).status;
    if (status) set.status = status as number;

    // Quota rejections raised from below the middleware layer (the provider
    // chokepoint's hard-ceiling backstop) carry the full 402 contract body.
    // Pass it through verbatim so clients see the same shape no matter which
    // layer stopped them.
    const quota = (error as { quotaBody?: unknown }).quotaBody;
    if (quota) {
      set.status = 402;
      return quota;
    }

    if (!set.status || set.status === 200) set.status = 500;
    const message = "message" in error ? (error as { message: string }).message : String(error);
    return { error: message ?? "Internal Server Error" };
  })

  // ─── Chat routes ──────────────────────────────────────────────────────
  .use(chatRoutes)

  // ─── LLM proxy routes (used by Tauri desktop) ────────────────────────
  .use(llmRoutes)

  // ─── TTS routes (Edge neural voices) ─────────────────────────────────
  .use(ttsRoutes)

  // ─── Spend/quota visibility (no auth, no quota guard — see routes/quota) ─
  .use(quotaRoutes)

  // ─── Brand marks: resolve one (signed), then serve it (open) — see routes/mark ─
  .use(markRoutes)

  // ─── Health check ─────────────────────────────────────────────────────
  .use(healthRoutes)

  // ─── API reference ────────────────────────────────────────────────────
  // Mounted LAST on purpose: the OpenAPI document is generated from this app's
  // route table, so anything registered after this line would be invisible in
  // it. Registers nothing at all unless GATEWAY_OPENAPI=1 — see
  // openapi/reference.ts for why the default is off.
  .use(referenceRoutes)

  // ─── Start ────────────────────────────────────────────────────────────
  .listen(config.port);

// Open the metering database at boot rather than on the first chat request, so
// a bad GATEWAY_METERING_DB path fails loudly here instead of 500-ing a user.
const meteringStore = getMeteringStore();
meteringStore.cleanupOldDeviceRows();
console.log(
  `[metering] month-to-date $${meteringStore.monthSnapshot().spentUsd.toFixed(4)} / ` +
    `$${config.metering.monthlyBudgetUsd} · device limit ${config.metering.deviceDailyLimit}/day`
);
console.log(referenceBootLine());

console.log(`
  ╔══════════════════════════════════════════════╗
  ║         astral-gateway v${config.version}                ║
  ║         http://localhost:${config.port}               ║
  ║                                              ║
  ║  Chat:    POST /v1/chat                      ║
  ║  Stream:  POST /v1/chat/stream               ║
  ║  LLM:     POST /v1/llm                       ║
  ║  Quota:   GET  /v1/quota                     ║
  ║  Mark:    POST /v1/mark/resolve              ║
  ║           GET  /v1/mark/:key                 ║
  ║  Health:  GET  /health                       ║
  ║                                              ║
  ║  Deploy:  astral-gateway.perseusoft.tech      ║
  ╚══════════════════════════════════════════════╝
`);

export type App = typeof app;
