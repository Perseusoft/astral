/**
 * Whose model produced the prose in a response.
 *
 * ## Why a field and not an inference
 *
 * The desktop client lets the user pick a conversational model and prints its
 * name under every answer. Two of its paths cannot honour that pick, because
 * the model that answers is the operator's: `POST /v1/llm` (the free tier a
 * user with no BYOK key falls back to) and `POST /v1/chat` (the agentic loop,
 * which spends the operator's provider keys). On those turns the status line
 * must say so, or it reads as "the model you chose said this" — a user picked
 * DeepSeek, read `meta-llama/llama-3.3-70b-instruct` under every web answer,
 * and reported it twice as Astral asking for Llama.
 *
 * The client cannot work this out from the response. `model` and `provider`
 * name whatever the chain happened to serve; neither says whose key paid. So
 * the server states it, and the client reads it.
 *
 * ## This constant is the pin
 *
 * It was a constant on the client only. `agent_runtime/mind.rs` read
 * `usage.tier === "astral_free"` and the gateway had never written a `tier`
 * field in its life — the client synthesised the value itself on the two
 * paths it already knew were operator-funded, so the check was reading its own
 * handwriting. That works right up to the moment a third operator-funded path
 * appears, and then it is silent by construction.
 *
 * Both ends now name the same string and both ends have a test on it:
 * `tests/v1-operator-tier.test.ts` asserts the field is present in a real
 * response from both routes, and `mind.rs` asserts it is read from the body.
 *
 * ## What does NOT carry it
 *
 * Routes that return data rather than prose — `POST /v1/web/search`,
 * `POST /v1/mark/resolve`, `POST /v1/agent/readability`. They are
 * operator-funded too (the gateway's network position, its DuckDuckGo fetch),
 * but no model of anyone's answered, so there is nothing for a status line to
 * disclose. `tier` means "this text came from the operator's model", and
 * stamping it on a result list would make the client announce a substitution
 * that did not happen.
 */

/** The operator-funded tier: the gateway's own provider chain, its own model. */
export const OPERATOR_TIER = "astral_free" as const;

export type OperatorTier = typeof OPERATOR_TIER;
