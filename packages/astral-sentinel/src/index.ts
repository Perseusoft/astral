import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { getUadpManifest } from "./uadp/discovery.js";
import { appGate } from "./middleware/app-gate.js";
import { rateLimitMiddleware } from "./middleware/ratelimit.js";
import { authRoutes } from "./routes/auth.js";
import { profileRoutes } from "./routes/profile.js";
import { connectorRoutes } from "./routes/connectors.js";
import { configRoutes } from "./routes/config.js";
import { agentRoutes } from "./routes/agents.js";
import { shortcutRoutes } from "./routes/shortcuts.js";
import { historyRoutes } from "./routes/history.js";
import { ALLOWED_ORIGINS, MAX_BODY_BYTES } from "./config.js";
import { logPostureWarnings, sigBootLine } from "./security-posture.js";
import { publicErrorBody } from "./errors.js";

const PORT = parseInt(process.env.SENTINEL_PORT ?? "4009", 10);

const app = new Elysia()
  // ─── Global middleware ──────────────────────────────────────────────────
  .use(
    cors({
      origin: ALLOWED_ORIGINS,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Gateway-Sig",
        "X-Astral-Device-ID",
        "X-Astral-Client-Version",
      ],
    })
  )
  // Unsigned callers are refused before they cost a rate-limit slot or a challenge.
  .use(appGate)
  .use(rateLimitMiddleware)

  // ─── Global error handler ──────────────────────────────────────────────
  .onError(({ error, code, set }) => {
    // The app-signature gate refuses with an exact body clients act on.
    const gate = (error as { gateBody?: unknown }).gateBody;
    if (gate) {
      set.status = 401;
      return gate;
    }
    const status = (error as { status?: number }).status;
    const { status: out, body } = publicErrorBody(error, code, status, set.status);
    set.status = out;
    return body;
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
  .listen({ port: PORT, maxRequestBodySize: MAX_BODY_BYTES });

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

// Parses SENTINEL_APP_KEYS / SENTINEL_SIG_MODE, so a malformed key is a boot failure.
console.log(sigBootLine());
logPostureWarnings();

export type App = typeof app;
