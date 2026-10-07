/**
 * One UADP response, from headers to a labelled payload.
 *
 * The order of operations here is the feature:
 *
 *   1. **Ingest.** Drop any `translation.by: "client"` a service sent (§19.7) —
 *      a service cannot vouch for a translation the user's own client made, and
 *      leaving it there would also make the object look already-translated and
 *      skip the real branch.
 *   2. **Classify.** One of five states, `Content-Language` outranking the
 *      envelope's `lang`, `unknown` never collapsed into success.
 *   3. **Decide.** "Is there anything to translate at all" — asked of the
 *      OBJECTS, because §19.5 lets each carry its own `lang` and a response that
 *      matched the request can still be part foreign — then mode and privacy
 *      tier, which are properties of the request and the service. Each refusal
 *      named. That order matters: a body with nothing to translate is
 *      `not_needed` and never `needs_consent`, because asking the user to approve
 *      turning German into German is a bug wearing a prompt.
 *   4. **Translate, maybe.** In place, whole objects only, stamped with
 *      provenance and the original text. Any failure leaves step 2's payload
 *      untouched and says why.
 *
 * Step 2 is what renders. Steps 3–4 can fail in every way a network and a
 * language model can fail, and the worst they can produce is the content the
 * service actually sent, marked as being in the language it is actually in.
 */

import { parseAcceptLanguage, stripClientDerivations } from "@astral/uadp-core";
import {
  classifyContentLanguage,
  translationDecision,
  translationSource,
  type ContentLanguageReport,
  type LanguagePreference,
} from "./content-language.js";
import type { ServiceLanguageInfo } from "./service-languages.js";
import { translateFields, translationCandidates } from "./translate-fields.js";
import { collectUadpObjects, responseLanguage, stripClientTranslations } from "./uadp-objects.js";

export interface NegotiateOptions {
  serviceId: string;
  info: ServiceLanguageInfo;
  pref: LanguagePreference | null;
  /** Parsed response body. Mutated in place when a translation lands. */
  data: unknown;
  contentLanguage: string | null;
  /** The header we sent, for the report. */
  acceptLanguage: string;
  /** Provider pin, passed through from the caller. */
  provider?: string;
  /** The user authorised remote translation for this `elevated` service. */
  elevatedAuthorized?: boolean;
  /** Skip the LLM entirely (the classification half is still done). */
  translateEnabled?: boolean;
}

export async function negotiateResponse(opts: NegotiateOptions): Promise<ContentLanguageReport> {
  const objects = collectUadpObjects(opts.data);
  const stripped = stripClientTranslations(objects);
  if (stripped > 0) {
    console.warn(
      `[content-language] ${opts.serviceId} sent translation.by="client" on ${stripped} object(s); stripped on ingest`
    );
  }
  // Same rule, same reason, for the other client-only provenance word (§24.3):
  // a service may say it derived an object (`by: "service"`), never that the
  // user's own client did.
  const strippedDerived = stripClientDerivations(objects);
  if (strippedDerived > 0) {
    console.warn(
      `[content-language] ${opts.serviceId} sent derived.by="client" on ${strippedDerived} object(s); stripped on ingest`
    );
  }

  const outcome = classifyContentLanguage({
    pref: opts.pref,
    contentLanguage: opts.contentLanguage,
    bodyLang: responseLanguage(opts.data),
    languages: opts.info.languages,
    declared: opts.info.declared,
    // Judge the answer against what we actually asked for. The header carries
    // the declared variants of the user's tags, so re-reading it is both the
    // honest list and one that cannot drift from what went out.
    sentTags: parseAcceptLanguage(opts.acceptLanguage),
  });

  const report: ContentLanguageReport = { ...outcome, accept_language: opts.acceptLanguage };
  // No preference travelled, so there is no target to translate into and nothing
  // the body could tell us that would supply one (see `translationDecision`).
  // `as_requested` is deliberately NOT short-circuited here: the response matched
  // the request, which says nothing about the objects inside it (§19.5).
  if (outcome.state === "not_negotiated" || !opts.pref) return report;

  // Which objects still need a translator, decided per object. `source` is only
  // the envelope default that an object without its own `lang` inherits, so this
  // is where "Content-Language: de with eight English objects" stops being
  // invisible. Same function `translateFields` will use, so the two cannot
  // disagree about who is a candidate; it is pure string work over the objects
  // already in memory, which is nothing next to the provider call it gates.
  const source = translationSource(outcome);
  const sources =
    source === null
      ? []
      : [
          ...new Set(
            translationCandidates({
              serviceId: opts.serviceId,
              objects,
              from: source,
              to: opts.pref.target,
              languages: opts.info.languages,
            }).map((c) => c.from)
          ),
        ];

  const decision = translationDecision(outcome, opts.pref, {
    elevated: opts.info.elevated,
    elevatedAuthorized: opts.elevatedAuthorized,
    sources,
  });

  if (!decision.translate || opts.translateEnabled === false || decision.source === null) {
    report.translation = {
      translated: 0,
      candidates: 0,
      cached: 0,
      ...(decision.skipped ? { skipped: decision.skipped } : {}),
    };
    return report;
  }

  const result = await translateFields({
    serviceId: opts.serviceId,
    objects,
    from: decision.source,
    to: opts.pref!.target,
    languages: opts.info.languages,
    ...(opts.provider ? { provider: opts.provider } : {}),
  });

  report.translation = {
    translated: result.translated,
    candidates: result.candidates,
    cached: result.cached,
    ...(result.engine ? { engine: result.engine } : {}),
    ...(result.failed ? { failed: result.failed } : {}),
  };
  return report;
}
