import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { config } from "./config.js";
import { chatRoutes } from "./routes/chat.js";
import { llmRoutes } from "./routes/llm.js";
import { ttsRoutes } from "./routes/tts.js";

const app = new Elysia()
  // ─── Global middleware ──────────────────────────────────────────────────
  .use(
    cors({
      origin: config.allowedOrigins,
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  )

  // ─── Global error handler ──────────────────────────────────────────────
  .onError(({ error, set }) => {
    const status = (error as { status?: unknown }).status;
    if (status) set.status = status as number;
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

  // ─── Health check ─────────────────────────────────────────────────────
  .get("/health", () => ({
    status: "ok",
    service: "astral-gateway",
    version: "0.1.0",
  }))

  // ─── Start ────────────────────────────────────────────────────────────
  .listen(config.port);

console.log(`
  ╔══════════════════════════════════════════════╗
  ║         astral-gateway v0.1.0                ║
  ║         http://localhost:${config.port}               ║
  ║                                              ║
  ║  Chat:    POST /v1/chat                      ║
  ║  Stream:  POST /v1/chat/stream               ║
  ║  LLM:     POST /v1/llm                       ║
  ║  Health:  GET  /health                       ║
  ║                                              ║
  ║  Deploy:  astral-gateway.perseusoft.tech      ║
  ╚══════════════════════════════════════════════╝
`);

export type App = typeof app;
