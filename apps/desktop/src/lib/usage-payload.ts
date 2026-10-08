import type { TokenUsage } from '../store/chat';

/**
 * Read the `usage` block off an `agent:response` payload.
 *
 * Every field the status line can draw has to be named here, and this list has
 * already been short once: it used to stop at `result_count`, so a turn that
 * really did call two services and run a search showed a bare result count and
 * no provider badge — and during that bug's diagnosis the missing badge was
 * read as "no provider answered" rather than "nobody passed the field on".
 *
 * `requested_model` is the one that must never go missing again. It is present
 * only on a turn the user's chosen model did NOT answer, and dropping it here
 * restores exactly the condition this whole change exists to remove: a status
 * line naming a model the user did not pick, with nothing to say so.
 *
 * `byok_fallback` was exactly that condition, found while fixing it: Rust has
 * stamped it since the keychain fallback was made non-silent, and this list
 * never named it, so "your own key could not be read and Astral answered on its
 * own tier" was on the wire and on no screen. A field written on one side and
 * read on neither is the same bug as a field read on one side and written on
 * neither.
 *
 * Lives outside the component so that list is testable. A field added to the
 * Rust side and forgotten here is invisible in the UI and has no failing test
 * to announce it, which is how it goes unnoticed for a release.
 */
export function readUsagePayload(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;

  const prompt = num(u.prompt_tokens) ?? 0;
  const completion = num(u.completion_tokens) ?? 0;

  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: num(u.total_tokens) ?? prompt + completion,
    cost_usd: num(u.cost_usd),
    model: str(u.model),
    requested_model: str(u.requested_model),
    byok_fallback: str(u.byok_fallback),
    provider: str(u.provider),
    search_mode: u.search_mode === 'uadp' || u.search_mode === 'web' ? u.search_mode : undefined,
    response_time_ms: num(u.response_time_ms),
    result_count: num(u.result_count),
    services_called: strings(u.services_called),
    search_queries: strings(u.search_queries),
    pages_crawled: num(u.pages_crawled),
    llm_calls: num(u.llm_calls),
  };
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function strings(v: unknown): string[] | undefined {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
}
