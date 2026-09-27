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
 *   3. **Decide.** Mode, privacy tier and "is there anything to translate at
 *      all" — each refusal named.
 *   4. **Translate, maybe.** In place, whole objects only, stamped with
 *      provenance and the original text. Any failure leaves step 2's payload
 *      untouched and says why.
 *
 * Step 2 is what renders. Steps 3–4 can fail in every way a network and a
 * language model can fail, and the worst they can produce is the content the
 * service actually sent, marked as being in the language it is actually in.
 */

import { parseAcceptLanguage } from "@astral/uadp-core";
import {
  classifyContentLanguage,
  translationDecision,
  type ContentLanguageReport,
  type LanguagePreference,
} from "./content-language.js";
import type { ServiceLanguageInfo } from "./service-languages.js";
import { translateFields } from "./translate-fields.js";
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
  if (outcome.state === "as_requested" || outcome.state === "not_negotiated") return report;

  const decision = translationDecision(outcome, opts.pref, {
    elevated: opts.info.elevated,
    elevatedAuthorized: opts.elevatedAuthorized,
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
