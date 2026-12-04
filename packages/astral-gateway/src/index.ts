import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { config } from "./config.js";
import { chatRoutes } from "./routes/chat.js";
import { llmRoutes } from "./routes/llm.js";
import { ttsRoutes } from "./routes/tts.js";
import { quotaRoutes } from "./routes/quota.js";
import { installRoutes } from "./routes/install.js";
import { installBootLine } from "./install/settings.js";
import { sigBootLine } from "./security-posture.js";
import { markRoutes } from "./routes/mark.js";
import { prismRoutes } from "./routes/prism.js";
import { healthRoutes } from "./routes/health.js";
import { adminRoutes } from "./routes/admin.js";
import { reportsBootLine, reportsRoutes } from "./routes/reports.js";
import { startReportsMaintenance } from "./reports/store.js";
import { getMeteringStore } from "./metering/meter.js";
import { publicErrorBody } from "./errors.js";
import { logPostureWarnings } from "./security-posture.js";
import { referenceBootLine, referenceRoutes } from "./openapi/reference.js";

const app = new Elysia()
  // ─── Global middleware ──────────────────────────────────────────────────
  .use(
    cors({
      origin: config.allowedOrigins,
      methods: ["GET", "POST", "OPTIONS"],
      // Must list every header our own clients send, or the browser blocks the
      // request at preflight before it ever leaves. Both of these are ours:
      //   x-gateway-sig       — the app signature (astral-gw/2), sent by every
      //                         Astral build (see middleware/gateway-sig.ts)
      //   x-astral-install-sig — the install's proof of possession (Ed25519)
      //   x-astral-device-id  — free-tier quota identity (see metering/identity.ts)
      // Omitting x-gateway-sig broke every browser-side call from a build that
      // had the key: "Request header field x-gateway-sig is not allowed by
      // Access-Control-Allow-Headers".
      //   x-astral-install   — the install credential every paid path checks
      //                        (see install/credential.ts). Without it here, a
      //                        browser-side caller would fail preflight and the
      //                        gateway would never see the credential at all.
      //   x-astral-admin-token — operator-only routes and the money figures in
      //                        /v1/quota. Listed so an operator can use a browser.
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "x-gateway-sig",
        "x-astral-install-sig",
        "x-astral-device-id",
        "x-astral-install",
        "x-astral-admin-token",
      ],
    })
  )

  // ─── Global error handler ──────────────────────────────────────────────
  .onError(({ error, code, set }) => {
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

    // The app-signature gate refuses with an exact body (reason, server_time)
    // that clients act on; pass it through untouched.
    const gate = (error as { gateBody?: unknown }).gateBody;
    if (gate) {
      set.status = 401;
      return gate;
    }

    // Fixed messages for 5xx and validation failures; detail goes to the log.
    const shaped = publicErrorBody(error, code, status as number | undefined, set.status);
    set.status = shaped.status;
    return shaped.body;
  })

  // ─── Install enrolment (must be reachable with no credential) ─────────
  // Mounted before the paid surface because it is what a first run calls to be
  // able to use the paid surface at all. Exempt from the quota guard by path —
  // see middleware/quota.ts — and limited by its own durable per-address and
  // gateway-wide daily allowances.
  .use(installRoutes)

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

  // ─── Shared derivations: prism-service + Valkey behind one signed route ──
  .use(prismRoutes)

  // ─── Error reports from installs (signed) + operator read (admin token) ─
  .use(reportsRoutes)

  // ─── Operator-only read routes for the admin panel (GATEWAY_ADMIN_TOKEN) ─
  .use(adminRoutes)

  // ─── Health check ─────────────────────────────────────────────────────
  .use(healthRoutes)

  // ─── API reference ────────────────────────────────────────────────────
  // Mounted LAST on purpose: the OpenAPI document is generated from this app's
  // route table, so anything registered after this line would be invisible in
  // it. Registers nothing at all unless GATEWAY_OPENAPI=1 — see
  // openapi/reference.ts for why the default is off.
  .use(referenceRoutes)

  // ─── Start ────────────────────────────────────────────────────────────
  .listen({ port: config.port, maxRequestBodySize: config.maxBodyBytes });

// Open the metering database at boot rather than on the first chat request, so
// a bad GATEWAY_METERING_DB path fails loudly here instead of 500-ing a user.
const meteringStore = getMeteringStore();
meteringStore.cleanupOldDeviceRows();
// Installs that enrolled, were never used again, and whose credential is long
// dead. Twice the maximum credential lifetime, so nothing still in circulation
// is dropped. Revoked rows are kept regardless — see the schema comment.
meteringStore.cleanupStaleInstalls(60 * 86_400_000);
const installCounts = meteringStore.installCounts();
console.log(
  `[metering] month-to-date $${meteringStore.monthSnapshot().spentUsd.toFixed(4)} / ` +
    `$${config.metering.monthlyBudgetUsd} · daily limit ${config.metering.deviceDailyLimit}/install, ` +
    `${config.metering.ipDailyLimit}/address`
);
// Resolves the install settings, so a malformed GATEWAY_INSTALL_MODE or TTL is a
// boot failure here rather than a surprise on the first paid request.
console.log(
  `${installBootLine()} · ${installCounts.total} enrolled, ${installCounts.revoked} revoked`
);
// Parses GATEWAY_API_KEYS / GATEWAY_SIG_MODE, so a malformed key is a boot failure.
console.log(sigBootLine());
console.log(referenceBootLine());
logPostureWarnings();
console.log(reportsBootLine());
startReportsMaintenance();

console.log(`
  ╔══════════════════════════════════════════════╗
  ║         astral-gateway v${config.version}                ║
  ║         http://localhost:${config.port}               ║
  ║                                              ║
  ║  Enrol:   POST /v1/install/enroll            ║
  ║  Chat:    POST /v1/chat                      ║
  ║  Stream:  POST /v1/chat/stream               ║
  ║  LLM:     POST /v1/llm                       ║
  ║  Quota:   GET  /v1/quota                     ║
  ║  Mark:    POST /v1/mark/resolve              ║
  ║           GET  /v1/mark/:key                 ║
  ║  Prism:   POST /v1/prism/refract             ║
  ║  Reports: POST /v1/reports                   ║
  ║  Health:  GET  /health                       ║
  ║                                              ║
  ║  Deploy:  astral-gateway.perseusoft.tech      ║
  ╚══════════════════════════════════════════════╝
`);

export type App = typeof app;
