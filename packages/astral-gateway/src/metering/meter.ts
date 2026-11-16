/**
 * Runtime metering: the process-wide store singleton, the per-request meter,
 * and the single funnel through which every LLM call's cost is recorded.
 *
 * Design note — why cost accounting does NOT depend on the request context
 * ------------------------------------------------------------------------
 * The per-request meter rides on an AsyncLocalStorage so that deep call sites
 * (agent loop, visualize tool, chart-modify) can see "is this a free-tier
 * request?" without threading a parameter through ten signatures.
 *
 * ALS propagation is reliable but it is not something the operator's wallet
 * should *depend* on. So the split is:
 *
 *   - Cost recording (`recordLlmCost`) writes STRAIGHT to the durable store,
 *     unconditionally, with or without a request context. If ALS ever failed
 *     to propagate, we would lose a policy hint — never a dollar.
 *   - The request context carries only policy (free tier? token cap? which
 *     reservation to refund?), and every policy helper FAILS CLOSED when the
 *     context is missing: no context => treat as free tier => tighter limits.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { config } from "../config.js";
import {
  MeteringStore,
  budgetToMicros,
  microsToUsd,
  usdToMicros,
} from "./store.js";

/* ────────────────────────────────────────────────────────────────────
 * Store singleton
 * ──────────────────────────────────────────────────────────────────── */

let store: MeteringStore | null = null;

export function getMeteringStore(): MeteringStore {
  if (!store) {
    store = new MeteringStore({ path: config.metering.dbPath });
    console.log(`[metering] store ready at ${config.metering.dbPath}`);
  }
  return store;
}

/**
 * Test-only: install `next` as the process-wide store and return the one it
 * replaced (null if none was open yet), so a suite can run on a private store
 * and put the previous one back. `bun test` shares one process between files,
 * and the first file to touch the singleton decides where it lives, often in a
 * temp dir that file deletes in its own `afterAll`. Passing null forgets the
 * store, and the next `getMeteringStore()` opens one from config. Nothing is
 * closed here: other files may still hold a reference to the old store.
 */
export function swapMeteringStoreForTests(next: MeteringStore | null): MeteringStore | null {
  const previous = store;
  store = next;
  return previous;
}

/**
 * Monthly ceiling in integer micro-USD. 0 means "unmetered" (opt-in only).
 *
 * Read lazily, never at module scope: config.ts imports llm/providers.ts,
 * which imports this module, so touching `config` during module evaluation
 * would hit the `const config` temporal dead zone.
 */
export function budgetMicros(): number {
  return budgetToMicros(config.metering.monthlyBudgetUsd);
}

/**
 * Admission-time reservation per request, in micro-USD.
 * Derived from the fallback rate x the pessimistic token budget for one
 * request, so it scales automatically when an operator raises either.
 */
export function reserveMicros(): number {
  return Math.max(
    1,
    usdToMicros(
      (config.metering.fallbackCostPerMTok * config.metering.reserveTokens) / 1_000_000
    )
  );
}

/* ────────────────────────────────────────────────────────────────────
 * Per-request meter (policy only — see header note)
 * ──────────────────────────────────────────────────────────────────── */

export interface RequestMeter {
  /** `inst:<uuid>`, `dev:<uuid>` or `ip:<addr>`. */
  deviceKey: string;
  /**
   * The enrolled install this request belongs to, when it presented a credential
   * the gateway issued. Absent for a caller that presented none (which only
   * happens while `GATEWAY_INSTALL_MODE` is `optional` or `off`).
   */
  installId?: string;
  /** True when the caller presented no valid JWT — i.e. the free tier. */
  freeTier: boolean;
  /** Micro-USD held on the month for this request; refunded on settle. */
  reservedMicros: number;
  /** Real cost observed so far, accumulated across EVERY LLM call. */
  spentMicros: number;
  /** Number of provider calls made. */
  llmCalls: number;
  /** True once the reservation has been released. */
  settled: boolean;
  /** Wall-clock admission time, used by the leaked-reservation sweeper. */
  startedAt: number;
}

const als = new AsyncLocalStorage<RequestMeter>();

/**
 * Bind `meter` to the current async execution. Called from the quota plugin's
 * onBeforeHandle; Elysia invokes the route handler further down the same async
 * chain, so the handler and everything it awaits observe the same store.
 */
export function enterMeter(meter: RequestMeter): void {
  als.enterWith(meter);
}

export function currentMeter(): RequestMeter | undefined {
  return als.getStore();
}

/**
 * Is this request on the free tier?
 *
 * FAILS CLOSED: with no request context (background task, unmounted route,
 * anything unexpected) the answer is "yes, free tier", which applies the
 * tighter token cap and hides the expensive tools. Being wrong in this
 * direction degrades an answer; being wrong the other way spends money.
 */
export function isFreeTierRequest(): boolean {
  return currentMeter()?.freeTier ?? true;
}

/**
 * Clamp an output-token request to what this tier is allowed.
 * Free tier gets GATEWAY_FREE_MAX_TOKENS (800); authenticated paths keep the
 * existing GATEWAY_LLM_MAX_TOKENS default (2000).
 */
export function clampMaxTokens(requested?: number, freeCeiling?: number): number {
  const base = requested && requested > 0 ? requested : config.llm.maxTokens;
  if (!isFreeTierRequest()) return base;
  // `freeCeiling` lets a caller raise the free-tier ceiling for a format that
  // genuinely needs the room. A truncated markdown table is a worse failure
  // than a truncated paragraph: what gets cut is the last rows and the closing
  // verdict, i.e. the answer. Never lets a caller go BELOW the configured
  // ceiling by accident — it is a max(), not a replacement.
  const ceiling =
    freeCeiling && freeCeiling > 0
      ? Math.max(config.metering.freeMaxTokens, freeCeiling)
      : config.metering.freeMaxTokens;
  return Math.min(base, ceiling);
}

/* ────────────────────────────────────────────────────────────────────
 * Cost accounting
 * ──────────────────────────────────────────────────────────────────── */

export interface UsageSample {
  /**
   * The provider's own dollar figure for this call, when it reports one.
   * OpenRouter returns this as `usage.cost` (requires usage accounting to be
   * enabled on the request). This is the ONLY exact number available — token
   * math is always an approximation of the provider's real price card.
   */
  costUsd?: number;
  promptTokens?: number;
  completionTokens?: number;
  /**
   * Output-token cap that was requested. Used as the assumed completion size
   * when the provider reports no usage at all (e.g. a stream we hand straight
   * to the client and never parse).
   */
  assumedCompletionTokens?: number;
  /** Assumed prompt size when the provider reports nothing. */
  assumedPromptTokens?: number;
  /** For logs. */
  provider?: string;
  model?: string;
}

/**
 * Estimate a call's cost from tokens.
 *
 * This runs whenever the provider does not report `usage.cost` — which is most
 * of them. An UNDERESTIMATE here is precisely what would let the monthly
 * ceiling be overshot: we would keep admitting requests against budget that has
 * already been spent for real. So every rounding decision in this path goes
 * upward, and the default rate (GATEWAY_FALLBACK_COST_PER_MTOK) is set well
 * above the price of anything in the default provider chain.
 *
 * A single blended input+output rate is used rather than separate rates,
 * because the blended rate is pinned to the *output* price — the expensive
 * half — so counting prompt tokens at the output rate also errs high.
 */
export function estimateCostUsd(sample: UsageSample): number {
  const prompt = sample.promptTokens ?? sample.assumedPromptTokens ?? 0;
  const completion = sample.completionTokens ?? sample.assumedCompletionTokens ?? 0;
  const tokens = prompt + completion;
  if (tokens <= 0) return 0;
  return (tokens * config.metering.fallbackCostPerMTok) / 1_000_000;
}

/**
 * Record one completed LLM call against the month.
 *
 * Called from the provider chokepoint, so it covers every path: the agent
 * loop's per-iteration calls, the `visualize` tool's extra completion, the
 * chart-modify two-step, /v1/llm, /v1/chat/simple and the streaming routes.
 * Each call in a request adds on top of the previous ones — nothing is
 * overwritten and only-the-last-call is never what gets charged.
 *
 * Returns the micro-USD charged, for logging.
 */
export function recordLlmCost(sample: UsageSample): number {
  const reported =
    typeof sample.costUsd === "number" && Number.isFinite(sample.costUsd) && sample.costUsd > 0
      ? sample.costUsd
      : null;

  const usd = reported ?? estimateCostUsd(sample);
  const micros = usdToMicros(usd);

  const meter = currentMeter();
  if (meter) {
    meter.llmCalls += 1;
    meter.spentMicros += micros;
  }

  if (micros > 0) {
    try {
      getMeteringStore().addSpend(micros);
    } catch (e) {
      // Never let a bookkeeping failure take down a request that already
      // succeeded — but shout, because unrecorded spend is invisible spend.
      console.error("[metering] FAILED to record spend:", e);
    }
  }
  return micros;
}

/* ────────────────────────────────────────────────────────────────────
 * Ceiling enforcement
 * ──────────────────────────────────────────────────────────────────── */

/**
 * `scope` is for the client's logs and the operator's eyes; the client renders
 * `message` and `byok_hint`. A third value was added when the per-address
 * ceiling arrived, which is safe precisely because nothing branches on it.
 */
export type QuotaScope = "global" | "device" | "ip";

export interface QuotaExhausted {
  error: "quota_exhausted";
  scope: QuotaScope;
  message: string;
  byok_hint: true;
}

const QUOTA_MESSAGE: Record<QuotaScope, string> = {
  global:
    "Astral's free monthly allowance is spent. Add your own OpenRouter key in Settings to keep chatting — it goes straight to OpenRouter and is never sent to us.",
  device:
    "You've used up today's free requests on this device. They reset at midnight UTC, or add your own OpenRouter key in Settings for unlimited use.",
  // Worded for the honest common case: a shared network, not an accusation.
  ip: "Today's free requests from this network are used up. They reset at midnight UTC, or add your own OpenRouter key in Settings for unlimited use.",
};

export function quotaBody(scope: QuotaScope): QuotaExhausted {
  return {
    error: "quota_exhausted",
    scope,
    message: QUOTA_MESSAGE[scope],
    byok_hint: true,
  };
}

/** Thrown when the ceiling is hit somewhere other than the quota middleware. */
export interface QuotaError extends Error {
  status: number;
  quotaBody: QuotaExhausted;
}

export function quotaError(scope: QuotaScope): QuotaError {
  return Object.assign(new Error("quota_exhausted"), {
    status: 402,
    quotaBody: quotaBody(scope),
  }) as QuotaError;
}

/**
 * Last-line backstop, called from the provider chokepoint immediately before
 * any provider is contacted.
 *
 * The quota middleware is the primary control, but it is only mounted on the
 * routes it is mounted on. This check sits below every one of them and cannot
 * be bypassed by a route that forgot the plugin, so the ceiling holds for the
 * whole process. When the month is spent, no LLM call happens — full stop.
 */
export function assertBudgetAvailable(): void {
  const ceiling = budgetMicros();
  if (ceiling <= 0) return; // budget disabled (0 = unmetered, opt-in)
  const spent = getMeteringStore().spentMicros();
  if (spent >= ceiling) throw quotaError("global");
}

/* ────────────────────────────────────────────────────────────────────
 * Observability snapshot (no secrets)
 * ──────────────────────────────────────────────────────────────────── */

export interface QuotaSnapshot {
  month: string;
  /** Month-to-date spend. Operator only — omitted for everyone else. */
  spend_usd?: number;
  /** The ceiling. Operator only. */
  budget_usd?: number;
  /** Percentage of the ceiling used. Operator only. */
  percent_used?: number;
  /**
   * Whether the global allowance is gone. Always present: this is what a client
   * needs in order to warn a user before a 402 arrives mid-sentence, and it
   * reveals a boolean rather than the operator's bank balance.
   */
  exhausted: boolean;
  /** True when the three money fields above are present. */
  budget_visible: boolean;
  device: {
    /**
     * `install` when a gateway-issued credential was presented, `device` when
     * only a valid X-Astral-Device-Id was, else `anonymous`.
     */
    id_kind: "install" | "device" | "anonymous";
    used_today: number;
    daily_limit: number;
    remaining: number;
  };
  byok_hint: true;
}

/**
 * The quota readout.
 *
 * `includeSpend` is the operator's admin token, nothing else. The route is
 * deliberately open — reading your own remaining allowance has to keep working
 * after you have run out — but how much of the operator's money has been spent
 * this month is not the caller's business, and leaving it readable told an
 * attacker exactly how much of the budget was left to drain and whether their
 * last burst had landed.
 */
export function quotaSnapshot(
  deviceKey: string,
  idKind: "install" | "device" | "anonymous",
  includeSpend = false
): QuotaSnapshot {
  const s = getMeteringStore();
  const month = s.monthSnapshot();
  const used = s.deviceCount(deviceKey);
  const limit = config.metering.deviceDailyLimit;
  const ceiling = budgetMicros();

  return {
    month: month.month,
    ...(includeSpend
      ? {
          spend_usd: Number(month.spentUsd.toFixed(6)),
          budget_usd: microsToUsd(ceiling),
          percent_used:
            ceiling > 0 ? Number(((month.spentMicros / ceiling) * 100).toFixed(2)) : 0,
        }
      : {}),
    exhausted: ceiling > 0 && month.spentMicros >= ceiling,
    budget_visible: includeSpend,
    device: {
      id_kind: idKind,
      used_today: used,
      daily_limit: limit,
      remaining: Math.max(0, limit - used),
    },
    byok_hint: true,
  };
}
