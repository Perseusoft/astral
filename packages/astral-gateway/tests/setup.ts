/**
 * Preloaded before every test file (see `bunfig.toml`). It clears the handful of
 * environment variables that change the gateway's BEHAVIOUR and that no test
 * sets for itself — so `bun test` answers the same on a developer's laptop, in
 * CI, and on the host that actually runs the deployed gateway.
 *
 * ── Why this file exists ─────────────────────────────────────────────────
 *
 * `bun test` auto-loads `packages/astral-gateway/.env`. On any machine that has
 * ever deployed this gateway, that file holds a real `GATEWAY_API_KEY` — and
 * with a key present, the gate demands `X-Gateway-Sig` on every
 * signed route. The result was 20 of 21 `mark-resolve` tests failing with
 * `401 Unauthorized — missing X-Gateway-Sig`, on a host where nothing in that
 * path had changed, and the blame landing on whatever had been merged last.
 * The same `.env` makes four `readability-route` tests and (before this file)
 * thirty-two install tests fail the same way: 56 failures with one cause.
 *
 * Clearing it in each test file was not enough on its own, because
 * `middleware/gateway-sig.ts` used to snapshot the key at import: whichever file
 * imported it first decided the answer for the whole process. That is fixed
 * there (the key is read per call now), and this file removes the input.
 *
 * ── What it deliberately does NOT touch ──────────────────────────────────
 *
 * Anything a test file pins for itself: `JWT_SECRET`, `GATEWAY_METERING_DB`,
 * `GATEWAY_MONTHLY_BUDGET_USD`, `GATEWAY_DEVICE_DAILY_LIMIT`,
 * `LLM_PROVIDER_CHAIN`. Those are assigned before the dynamic import of
 * `src/config.ts`, so the file's own value already wins over `.env`, and pinning
 * them here would overwrite the values those suites assert on.
 *
 * It also does not pretend to fix the deeper fragility: `src/config.ts` reads
 * the environment ONCE at import, so the first test file to pull it in freezes
 * the budget, the daily limit and the metering database for every file after it.
 * Filename order therefore still matters, which is why
 * `tests/v1-install-credential.test.ts` is named to sort last and pins nothing
 * it asserts. That is fragile on purpose rather than by accident — see the note
 * at the top of that file.
 */

/**
 * Variables cleared, and why each one is dangerous to inherit:
 *
 *   GATEWAY_API_KEY(S)    — turn on the app-signature gate, 401-ing every gated
 *                           route for callers that do not sign. The one that bit.
 *   GATEWAY_SIG_MODE / GATEWAY_INSTALL_POP — tighten the gate; tests set per case.
 *   GATEWAY_INSTALL_MODE  — `required` refuses paid paths with no credential;
 *                           `off` disables the check. Tests set it per case.
 *   GATEWAY_ADMIN_TOKEN   — makes the operator routes exist and unredacts the
 *                           money figures in /v1/quota. Tests set it per case.
 *   GATEWAY_OPENAPI*      — the reference's own settings; with
 *                           NODE_ENV=production a stray GATEWAY_OPENAPI=1 is a
 *                           boot-time throw at import, before any test runs.
 *   NODE_ENV              — flips several fail-closed paths (CORS origins, the
 *                           UADP dev-token refusal).
 *   GATEWAY_UNMETERED_DEVICE_IDS — exempts ids from the daily allowance, which
 *                           would quietly defeat quota assertions.
 *   UADP_DEV_TOKEN        — sends a real bearer at whatever a test stubs.
 */
/**
 * A fallback secret, so a file with STATIC imports can stand on its own.
 *
 * Most test files pin `JWT_SECRET` themselves before a dynamic
 * `await import("../src/…")`, which is the only way to get a value in front of
 * `config.ts`. `tests/language.test.ts` imports `src/routes/chat.js` statically,
 * so no statement inside it can run early enough — it could only ever pass when
 * some earlier file had already pinned the secret, and `bun test
 * tests/language.test.ts` threw "JWT_SECRET must be set". A preload runs before
 * the file is evaluated, so it can.
 *
 * `??=`, never `=`: a file that pins its own value must keep it, and the real
 * environment (CI) must win over a test default.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

const CLEARED = [
  "GATEWAY_API_KEY",
  "GATEWAY_API_KEYS",
  "GATEWAY_SIG_MODE",
  "GATEWAY_INSTALL_MODE",
  "GATEWAY_INSTALL_POP",
  "GATEWAY_ADMIN_TOKEN",
  "GATEWAY_OPENAPI",
  "GATEWAY_OPENAPI_PATH",
  "GATEWAY_OPENAPI_TOKEN",
  "GATEWAY_UNMETERED_DEVICE_IDS",
  "UADP_DEV_TOKEN",
  "NODE_ENV",
] as const;

for (const name of CLEARED) delete process.env[name];

/**
 * The shared quota baseline, pinned for the whole process.
 *
 * `src/config.ts` freezes at the first import, and the order Bun visits test
 * files in is the file system's, not ours: alphabetical on a developer's Mac,
 * different on the CI runner. When `backend-hardening.test.ts` (which pins
 * neither the budget nor the daily limit) came first, config froze at the
 * defaults (limit 20, budget 40) and 13 quota and readability tests failed with
 * a 200 where they expected the 402. So the values every quota assertion reads
 * are set here, before any file runs, and a file that pins the same values
 * again is a no-op. They are ASSIGNED, not `??=`, so a stray `.env` cannot win.
 * A file that needs different values must own a process of its own.
 */
process.env.GATEWAY_MONTHLY_BUDGET_USD = "1000";
process.env.GATEWAY_DEVICE_DAILY_LIMIT = "3";
process.env.GATEWAY_FREE_MAX_TOKENS = "800";
process.env.GATEWAY_FALLBACK_COST_PER_MTOK = "1.00";
process.env.LLM_PROVIDER_CHAIN = "";
const meteringDir = mkdtempSync(join(tmpdir(), "astral-gateway-test-"));
process.env.GATEWAY_METERING_DB = join(meteringDir, "metering.sqlite");
process.on("exit", () => rmSync(meteringDir, { recursive: true, force: true }));
