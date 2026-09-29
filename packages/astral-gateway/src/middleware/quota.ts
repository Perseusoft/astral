/**
 * Free-tier spend quota — admission control for cost-bearing routes.
 *
 * Runs BEFORE any handler, so no LLM provider is ever contacted for a request
 * that is over quota. Order of checks is cheapest-first:
 *
 *   1. Global monthly budget (one indexed SELECT + one conditional UPDATE).
 *   2. Per-device daily allowance (one conditional UPDATE).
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
import { headerBag, resolveDeviceKey } from "../metering/identity.js";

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
 * Routes that must never consume quota, checked explicitly by path.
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
 */
const EXEMPT_PATHS: ReadonlySet<string> = new Set([
  "/health",
  "/v1/quota",
  "/v1/chat/providers",
  "/v1/llm/providers",
  "/v1/tts/voices",
  "/v1/agent/readability",
  "/v1/mark/resolve",
]);

function isMeteredRequest(request: Request): boolean {
  if (request.method !== "POST") return false;
  return !EXEMPT_PATHS.has(new URL(request.url).pathname);
}

export const quotaGuard = new Elysia({ name: "gateway-quota" })
  // ─── Admission ────────────────────────────────────────────────────────
  .onBeforeHandle(
    { as: "global" },
    ({ set, request, auth }: { set: any; request: Request; auth?: GatewayAuth }) => {
      if (!isMeteredRequest(request)) return;

      // Authenticated callers are not on the free tier. They still go through
      // the real-cost accounting (every LLM call is recorded regardless), but
      // the free-tier quota is not theirs to exhaust.
      const freeTier = !auth?.authenticated;

      const headers = headerBag(request);
      const fallbackHost = new URL(request.url).hostname;
      // A missing or malformed X-Astral-Device-Id falls back to the IP key, so
      // dropping the header is not a route to unlimited free use.
      const device = resolveDeviceKey(headers, fallbackHost);

      const store = getMeteringStore();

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

      // ── 2. Per-device daily allowance ─────────────────────────────────
      // Operator devices in GATEWAY_UNMETERED_DEVICE_IDS skip this allowance
      // ONLY. The global reservation above still applies to them, so a leaked
      // device id costs an unfair share of the month, never an unbounded bill.
      const unmetered =
        device.kind === "device" &&
        config.metering.unmeteredDeviceIds.has(device.key.slice("dev:".length));

      if (!unmetered && config.metering.deviceDailyLimit > 0) {
        const consumed = store.tryConsumeDevice(device.key, config.metering.deviceDailyLimit);
        if (!consumed.ok) {
          // Hand the money back — this request will not spend anything.
          if (reservedMicros > 0) store.releaseSpend(reservedMicros);
          set.status = 402;
          return quotaBody("device");
        }
      }

      const meter: RequestMeter = {
        deviceKey: device.key,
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
