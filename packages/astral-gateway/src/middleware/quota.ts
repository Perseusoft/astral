/**
 * Free-tier identity and spend quota — admission control for cost-bearing routes.
 *
 * Runs BEFORE any handler, so no LLM provider is ever contacted for a request
 * that is over quota or unidentified. Order of checks is cheapest-first:
 *
 *   0. Install credential (signature + one primary-key SELECT), so the request
 *      is attributable to an install this gateway enrolled — and so a revoked
 *      one stops here. See the two-phase note below.
 *   1. Global monthly budget (one indexed SELECT + one conditional UPDATE).
 *   2. Per-install (or per-device) daily allowance (one conditional UPDATE).
 *   3. Per-address daily ceiling (one conditional UPDATE), so minting extra
 *      installs behind one address does not multiply step 2.
 *
 * Both reject with HTTP 402 and the exact body the desktop client expects:
 *   {"error":"quota_exhausted","scope":"global"|"device",
 *    "message":"...","byok_hint":true}
 *
 * 402 — not 429 — so the client can tell "you are out of free allowance, bring
 * your own key" apart from "you are going too fast, slow down" (which the rate
 * limiter already answers with 429).
 *
 * ── Why a reservation, not just a check ──────────────────────────────────
 * A plain check-then-spend is a race: N concurrent requests all read "budget
 * remaining" before any of them has paid, all get admitted, and the month
 * overshoots by N-1 requests' worth. So admission ATOMICALLY charges a
 * pessimistic reservation to the month, and the reservation is refunded when
 * the request settles. Real cost is charged separately, as it is incurred, by
 * metering/meter.ts. Worst case we over-count (free tier closes a little
 * early); we can never under-count.
 *
 * ── Hook scope ───────────────────────────────────────────────────────────
 * `{ as: "global" }` is mandatory. An Elysia lifecycle hook with no explicit
 * scope defaults to "local" and is silently dropped the moment the plugin is
 * `.use()`d into another instance — the hook simply never runs and the route
 * is unprotected with no error anywhere. That exact bug was found and fixed in
 * rate-limit.ts; do not "clean up" the scope argument here.
 *
 * ── Why the install check is split across two hooks ──────────────────────
 *
 * Verifying the credential is asynchronous (`jose`), and admission must stay
 * synchronous: it ends in `enterMeter()`, which is `AsyncLocalStorage.enterWith`,
 * and `enterWith` called after an `await` inside a hook does NOT reach the route
 * handler. That was measured on this stack, not assumed — a hook that awaited
 * first and then entered produced `getStore() === undefined` in the handler,
 * which would silently take every deep call site off the free-tier policy.
 *
 * So verification happens in `onRequest` (asynchronous, and global by
 * construction because it fires before routing, so it covers routes mounted on
 * the parent app too) and parks its verdict on a WeakMap keyed by the Request.
 * The synchronous `onBeforeHandle` then reads the verdict, refuses or proceeds,
 * and calls `enterMeter` with no `await` anywhere above it.
 *
 * Refusing in `onBeforeHandle` rather than short-circuiting `onRequest` is also
 * deliberate: a `Response` returned from `onRequest` skips the CORS plugin's
 * response headers, and a browser client would then see an opaque network error
 * instead of a readable 401 telling it to enrol.
 */

import { Elysia } from "elysia";
import { config } from "../config.js";
import type { GatewayAuth } from "./auth.js";
import {
  budgetMicros,
  reserveMicros,
  enterMeter,
  getMeteringStore,
  quotaBody,
  type RequestMeter,
} from "../metering/meter.js";
import {
  clientIp,
  headerBag,
  ipDailyKey,
  resolveDeviceKey,
  resolveQuotaKey,
} from "../metering/identity.js";
import {
  installInvalidBody,
  installRequiredBody,
  requireInstallProof,
  resolveInstallCredential,
  type InstallOutcome,
} from "../install/credential.js";
import { installSettings } from "../install/settings.js";
import { badSignatureBody } from "./gateway-sig.js";
import { gateRefused, gatewayGate } from "./gateway-gate.js";
import { hitRateBucket } from "./rate-limit.js";

/**
 * Live reservations, so they can be refunded when the request finishes.
 * Keyed on the Request object; WeakMap so a dropped connection cannot leak.
 */
const liveMeters = new WeakMap<Request, RequestMeter>();

/**
 * Secondary, strongly-held index used only by the sweeper below. A reservation
 * that is never settled would sit on the month forever and make the budget
 * look spent, so anything older than the sweep window is released.
 */
const unsettled = new Set<RequestMeter>();
const SWEEP_AFTER_MS = 5 * 60_000;

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const meter of unsettled) {
    if (now - meter.startedAt > SWEEP_AFTER_MS) {
      settleMeter(meter);
      console.warn("[quota] released a reservation that was never settled");
    }
  }
}, 60_000);
if (typeof sweeper === "object" && "unref" in sweeper) sweeper.unref();

/** Refund the admission reservation. Idempotent. */
function settleMeter(meter: RequestMeter): void {
  if (meter.settled) return;
  meter.settled = true;
  unsettled.delete(meter);
  if (meter.reservedMicros > 0) {
    try {
      getMeteringStore().releaseSpend(meter.reservedMicros);
    } catch (e) {
      console.error("[quota] failed to release reservation:", e);
    }
  }
}

/**
 * THE OPEN SET — the paths that neither consume quota nor require an install
 * credential, named here once and asserted directly by
 * `tests/v1-open-paths.test.ts`.
 *
 * Stated as a list rather than left to be inferred from a predicate, because the
 * cost of getting it wrong is not an error anywhere: narrowing it silently turns
 * `POST /v1/mark/resolve` into a 401 and every branded panel in the client
 * quietly falls back to a monogram. If you add a route here, or remove one, the
 * test above fails until the intent is restated — which is the point.
 *
 * `{ as: "global" }` is required for the hook to run at all once the plugin is
 * `.use()`d into a route group — but "global" also means the hook propagates
 * OUTWARD to the parent app, so it can end up in front of routes that merely
 * happen to share the process (health checks, the quota readout itself).
 *
 * Rather than reason about how far Elysia propagates the scope in any given
 * composition, cost-bearing routes are opted in by rule and everything else is
 * skipped. The rule: only POSTs are metered, minus the list below.
 *
 *   - /health, /v1/quota              — monitoring; must answer when exhausted
 *   - the provider/voice listings     — free introspection GETs
 *   - /v1/agent/readability           — a POST, but it only fetches and parses
 *                                        HTML; no LLM provider is involved, and
 *                                        it fires alongside an already-metered
 *                                        call whenever an article is opened.
 *   - /v1/mark/resolve                — a POST that fetches one small image and
 *                                        reaches no provider. Metering it would
 *                                        answer "a logo" with 402 and tell the
 *                                        user their free allowance is gone; it
 *                                        is bounded by the per-IP rate limit,
 *                                        which is the control that fits.
 *   - /v1/web/search                  — a POST that scrapes one DuckDuckGo HTML
 *                                        page and reaches no provider. It is the
 *                                        search half of web mode, split out so
 *                                        the reasoning half can run on the
 *                                        user's own key; metering it would
 *                                        charge the free allowance for a turn
 *                                        the operator's models take no part in.
 *                                        Bounded by the per-IP chat limiter.
 *   - /v1/prism/refract               — a POST that forwards to prism-service,
 *                                        which fetches one page and derives a
 *                                        UADP object deterministically; no
 *                                        provider is involved. Bounded by the
 *                                        per-IP rate limit, like the others.
 *   - /v1/reports                     — a POST that appends one error report to
 *                                        the gateway's own disk; no provider and
 *                                        no fetch. Needs the install credential
 *                                        (like every other POST) and has its own
 *                                        20/hour per-install limit (reports/).
 *   - /v1/install/*                   — enrolment and rotation. Demanding a
 *                                        credential to obtain a credential is a
 *                                        closed loop; these have their own
 *                                        durable per-IP and gateway-wide daily
 *                                        allowances in routes/install.ts.
 *
 * This set is "not metered against the paid quota", NOT "needs no credential":
 * `requiresInstallCredential` below is a separate predicate. The four
 * fetch-only POSTs above spend no paid request, so they are unmetered, but they
 * need the install credential and proof like every other gated POST (they
 * fetch a caller-named URL from the gateway's network position). Only the
 * install routes themselves are exempt from the credential.
 */
export const OPEN_PATHS: ReadonlySet<string> = new Set([
  "/health",
  "/v1/quota",
  "/v1/chat/providers",
  "/v1/llm/providers",
  "/v1/tts/voices",
  "/v1/agent/readability",
  "/v1/mark/resolve",
  "/v1/web/search",
  "/v1/prism/refract",
  "/v1/reports",
  "/v1/install/enroll",
  "/v1/install/refresh",
  "/v1/install/revoke",
  "/v1/install/restore",
]);

/**
 * Does this request spend the operator's money (or Edge's quota)?
 *
 * Only POSTs can, and everything in `OPEN_PATHS` cannot. Exported so a test can
 * ask the question directly instead of inferring the answer from an HTTP status.
 */
export function isMeteredRequest(request: Request): boolean {
  if (request.method !== "POST") return false;
  return !OPEN_PATHS.has(new URL(request.url).pathname);
}

/**
 * POSTs that do NOT need an install credential, each for its own reason:
 *
 *   - /v1/install/enroll   — there is no install yet; it is what creates one (its
 *                            proof of possession is checked in routes/install.ts).
 *   - /v1/install/refresh  — checks the token and the install proof itself.
 *   - /v1/install/revoke, /v1/install/restore — operator routes, authenticated by
 *                            the admin token, which never ships in a binary.
 */
const INSTALL_EXEMPT_POSTS: ReadonlySet<string> = new Set([
  "/v1/install/enroll",
  "/v1/install/refresh",
  "/v1/install/revoke",
  "/v1/install/restore",
]);

/**
 * Does this request need an install credential (and its proof)?
 *
 * Every POST except the install routes above. Deliberately NOT the same set as
 * `isMeteredRequest`: the four fetch-bearing routes (`readability`,
 * `mark/resolve`, `web/search`, `prism/refract`) spend no paid request, but they
 * make the gateway fetch a caller-named URL, so the caller must be an install
 * the gateway enrolled (attributable, revocable, rate-bounded per install).
 */
export function requiresInstallCredential(request: Request): boolean {
  if (request.method !== "POST") return false;
  return !INSTALL_EXEMPT_POSTS.has(new URL(request.url).pathname);
}

/**
 * Verdicts from the asynchronous `onRequest` phase, read by the synchronous
 * admission hook. WeakMap so a dropped connection cannot leak, exactly as
 * `liveMeters` above.
 */
const installOutcomes = new WeakMap<Request, InstallOutcome>();

/**
 * The install id the verified credential and proof of this request name, or
 * undefined when none was presented (or the mode is `off`). The only way for a
 * handler to learn who is calling: never read it from a body or a header.
 */
export function installIdOf(request: Request): string | undefined {
  const outcome = installOutcomes.get(request);
  return outcome?.kind === "valid" ? outcome.installId : undefined;
}

/**
 * The 401 body this request earns from the install check, or null. A missing
 * verdict on a path that needs one means the identity hook did not run; that is
 * treated as "nothing presented", which fails closed in `required` mode and
 * changes nothing in the others.
 *
 * Something presented and unusable is refused in every mode except `off`:
 * tolerating a forgery, or a revoked install, would make the mechanism
 * decorative. Nothing presented is refused when the mode, or proof of
 * possession, is `required`; `optional` is the staging state that keeps a client
 * that predates enrolment working.
 */
function installRefusal(request: Request): object | null {
  if (!requiresInstallCredential(request)) return null;
  const settings = installSettings();
  if (settings.mode === "off") return null;
  const outcome: InstallOutcome = installOutcomes.get(request) ?? { kind: "absent" };
  if (outcome.kind === "invalid") return installInvalidBody(outcome.reason);
  // The proof's timestamp is outside the window: same answer as the app
  // signature gives, so one client code path handles both.
  if (outcome.kind === "skew") return badSignatureBody("clock_skew", outcome.serverTime);
  if (outcome.kind === "absent" && (settings.mode === "required" || settings.pop === "required")) {
    return installRequiredBody();
  }
  return null;
}

export const quotaGuard = new Elysia({ name: "gateway-quota" })
  // The app signature is checked first. A request the gate refuses (an absent or
  // bad signature) never reaches the identity hook below: no JWT verification, no
  // SQLite lookup, no Ed25519 verify, no quota, no provider.
  .use(gatewayGate)
  // ─── Identity (async; before routing) ─────────────────────────────────
  // See the header note: this cannot live in the admission hook because that
  // hook must stay synchronous all the way down to `enterMeter`.
  .onRequest(async ({ request }: { request: Request }) => {
    if (!requiresInstallCredential(request)) return;
    // Refused by the app-signature gate already: do none of this work for it.
    if (gateRefused(request)) return;
    if (installSettings().mode === "off") return;
    const resolved = await resolveInstallCredential(headerBag(request));
    installOutcomes.set(request, await requireInstallProof(resolved, request));
  })

  // ─── Refusal, ahead of validation ─────────────────────────────────────
  // `onTransform` (not `onBeforeHandle`) for the reason in gateway-gate.ts: an
  // uncredentialled caller must get the 401, not a 422 describing a body schema.
  .onTransform({ as: "global" }, ({ request }: { request: Request }) => {
    const refused = installRefusal(request);
    if (refused) throw Object.assign(new Error("install_refused"), { status: 401, gateBody: refused });
  })

  // ─── Admission ────────────────────────────────────────────────────────
  .onBeforeHandle(
    { as: "global" },
    ({ set, request, auth }: { set: any; request: Request; auth?: GatewayAuth }) => {
      if (!requiresInstallCredential(request)) return;

      // Only TRUSTED accounts leave the free tier (GATEWAY_TRUSTED_USER_IDS).
      // A Sentinel JWT by itself proves nothing here: registration is free and
      // unauthenticated, so anyone can mint one. Trusted callers still go
      // through the real-cost accounting (every LLM call is recorded
      // regardless), but the free-tier quota is not theirs to exhaust.
      const freeTier = !auth?.trusted;

      const headers = headerBag(request);
      const fallbackHost = new URL(request.url).hostname;
      const store = getMeteringStore();

      // ── 0. Install credential ─────────────────────────────────────────
      // Refused in `onTransform` already (before validation); asked again here
      // so the verdict still holds if a route is ever mounted without that hook.
      const settings = installSettings();
      const refused = installRefusal(request);
      if (refused) {
        set.status = 401;
        return refused;
      }
      const outcome: InstallOutcome =
        settings.mode === "off"
          ? { kind: "absent" }
          : installOutcomes.get(request) ?? { kind: "absent" };

      const installId = outcome.kind === "valid" ? outcome.installId : undefined;

      // The fetch-bearing routes need an install but spend no paid request:
      // nothing is metered and no reservation is taken. They get a per-install
      // per-minute bound instead (same limit as the per-address one), so one
      // enrolled install cannot turn the gateway into a fetch relay.
      if (!isMeteredRequest(request)) {
        if (installId) {
          const bucket = hitRateBucket(`inst:${installId}`, config.rateLimit.anonymous);
          set.headers["X-RateLimit-Limit"] = String(bucket.limit);
          set.headers["X-RateLimit-Remaining"] = String(bucket.remaining);
          set.headers["X-RateLimit-Reset"] = String(Math.ceil(bucket.resetAt / 1000));
          if (!bucket.ok) {
            set.status = 429;
            return {
              error: "Too Many Requests",
              message: "Rate limit exceeded. Try again later.",
              retry_after: Math.max(1, Math.ceil((bucket.resetAt - Date.now()) / 1000)),
            };
          }
        }
        return;
      }

      // An install the gateway issued outranks the device header for metering.
      // With neither, a missing or malformed X-Astral-Device-Id falls back to
      // the IP key, so dropping the header is not a route to unlimited free use.
      const device = resolveQuotaKey(headers, fallbackHost, installId);

      // ── 1. Global monthly budget ──────────────────────────────────────
      // Reserve atomically. If this pushes the month past the ceiling the
      // UPDATE matches nothing and we are done without touching a provider.
      let reservedMicros = 0;
      const ceiling = budgetMicros();
      if (ceiling > 0) {
        const reserve = reserveMicros();
        const reservation = store.tryAddSpend(reserve, ceiling);
        if (!reservation.ok) {
          set.status = 402;
          return quotaBody("global");
        }
        reservedMicros = reserve;
      }

      // ── 2. Per-install (or per-device) daily allowance ────────────────
      // Operator machines in GATEWAY_UNMETERED_DEVICE_IDS skip this allowance
      // ONLY. The global reservation above still applies to them, so a leaked
      // id costs an unfair share of the month, never an unbounded bill.
      //
      // The exemption is still read from the DEVICE header, and now also accepts
      // an install id — both are UUID v4, and an operator who enrols the normal
      // way should not lose the exemption just because the client started
      // sending a credential.
      const headerDevice = resolveDeviceKey(headers, fallbackHost);
      const unmeteredIds = config.metering.unmeteredDeviceIds;
      const unmetered =
        (headerDevice.kind === "device" &&
          unmeteredIds.has(headerDevice.key.slice("dev:".length))) ||
        (installId !== undefined && unmeteredIds.has(installId.toLowerCase()));

      let dailyConsumed = false;
      if (!unmetered && config.metering.deviceDailyLimit > 0) {
        const consumed = store.tryConsumeDevice(device.key, config.metering.deviceDailyLimit);
        if (!consumed.ok) {
          // Hand the money back — this request will not spend anything.
          if (reservedMicros > 0) store.releaseSpend(reservedMicros);
          set.status = 402;
          return quotaBody("device");
        }
        dailyConsumed = true;
      }

      // ── 3. Per-address daily ceiling ──────────────────────────────────
      // Step 2 is per identity, and identities are cheap: enrolment is open, so
      // five installs behind one address would otherwise carry five times the
      // allowance. This charges the address as well, which is what makes the
      // per-IP enrolment limit mean something.
      //
      // Deliberately generous (default 60 = three installs' worth) because it is
      // the one control that can hit innocents: a shared NAT or a carrier-grade
      // one puts real users in the same bucket. Set GATEWAY_IP_DAILY_LIMIT=0 to
      // turn it off where that matters more than the abuse it bounds.
      //
      // Skipped for trusted and operator callers, neither of which is the
      // free tier this bounds.
      if (!unmetered && freeTier && config.metering.ipDailyLimit > 0) {
        const ipKey = ipDailyKey(clientIp(headers, fallbackHost));
        const consumed = store.tryConsumeDevice(ipKey, config.metering.ipDailyLimit);
        if (!consumed.ok) {
          if (reservedMicros > 0) store.releaseSpend(reservedMicros);
          // The step above already took one of this install's own requests for a
          // call that will not happen. Give it back, or an address at its
          // ceiling would quietly drain every install behind it.
          if (dailyConsumed) store.releaseDevice(device.key);
          set.status = 402;
          return quotaBody("ip");
        }
      }

      // Attribution: the operator's `/v1/install/recent` readout is only useful
      // if "which install is spending this" is recorded as it happens.
      if (installId) {
        try {
          store.touchInstall(installId);
        } catch (e) {
          // Bookkeeping, not admission. Never fail a paid request over it.
          console.warn("[install] could not record activity:", e);
        }
      }

      const meter: RequestMeter = {
        deviceKey: device.key,
        ...(installId ? { installId } : {}),
        freeTier,
        reservedMicros,
        spentMicros: 0,
        llmCalls: 0,
        settled: false,
        startedAt: Date.now(),
      };
      liveMeters.set(request, meter);
      unsettled.add(meter);
      // Bind for the rest of this async execution: the handler and everything
      // it awaits (agent loop, visualize, provider chain) sees this meter.
      enterMeter(meter);
    }
  )

  // ─── Settlement ───────────────────────────────────────────────────────
  // Refund the reservation once the request is done. Real cost has already
  // been charged independently by metering/meter.ts as each LLM call landed.
  .onAfterResponse({ as: "global" }, ({ request }: { request: Request }) => {
    const meter = liveMeters.get(request);
    if (meter) settleMeter(meter);
  })

  // Errors bypass onAfterResponse in some paths — settle here too. Returns
  // nothing so the root error handler still produces the response body.
  .onError({ as: "global" }, ({ request }: { request: Request }) => {
    const meter = liveMeters.get(request);
    if (meter) settleMeter(meter);
  });
