import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { getUadpManifest } from "./uadp/discovery.js";
import { rateLimitMiddleware } from "./middleware/ratelimit.js";
import { authRoutes } from "./routes/auth.js";
import { profileRoutes } from "./routes/profile.js";
import { connectorRoutes } from "./routes/connectors.js";
import { configRoutes } from "./routes/config.js";
import { agentRoutes } from "./routes/agents.js";
import { shortcutRoutes } from "./routes/shortcuts.js";
import { historyRoutes } from "./routes/history.js";

const PORT = parseInt(process.env.SENTINEL_PORT ?? "4009", 10);

const app = new Elysia()
  // ─── Global middleware ──────────────────────────────────────────────────
  .use(
    cors({
      origin: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Astral-Device-ID",
        "X-Astral-Client-Version",
      ],
    })
  )
  .use(rateLimitMiddleware)

  // ─── Global error handler ──────────────────────────────────────────────
  .onError(({ error, set }) => {
    const status = (error as any).status;
    if (status) {
      set.status = status;
    }
    if (!set.status || set.status === 200) {
      set.status = 500;
    }
    const message = error instanceof Error ? error.message : (error as { message?: string }).message;
    return {
      error: message ?? "Internal Server Error",
    };
  })

  // ─── Public: UADP autodiscovery ────────────────────────────────────────
  .get("/.well-known/uadp.json", () => getUadpManifest())

  // ─── Public + Protected Auth routes ────────────────────────────────────
  // Auth routes handle their own auth (challenge/register are public,
  // verify creates JWT, session delete checks token manually)
  .group("/v1", (app) =>
    app
      .use(authRoutes)
      .use(profileRoutes)
      .use(connectorRoutes)
      .use(configRoutes)
      .use(agentRoutes)
      .use(shortcutRoutes)
      .use(historyRoutes)
  )

  // ─── Health check ──────────────────────────────────────────────────────
  .get("/health", () => ({ status: "ok", service: "astral-sentinel", version: "0.1.0" }))

  // ─── Start ─────────────────────────────────────────────────────────────
  .listen(PORT);

console.log(`
  ╔══════════════════════════════════════════════╗
  ║         astral-sentinel v0.1.0               ║
  ║         http://localhost:${PORT}               ║
  ║                                              ║
  ║  UADP:  /.well-known/uadp.json              ║
  ║  Auth:  /v1/auth/*                           ║
  ║  API:   /v1/*                                ║
  ╚══════════════════════════════════════════════╝
`);

export type App = typeof app;
