/**
 * Content-language negotiation — the client half of UADP_Flexibility.md §19.
 *
 * `packages/uadp-core/src/language.ts` settled the vocabulary: what a service
 * declares (`languages`), how a client asks (`Accept-Language`), what comes
 * back (`Content-Language`, the object's `lang`), and who put the prose there
 * (`translation`). Nothing was sending the header. This module sends it, reads
 * the answer, and turns it into something the UI can state honestly.
 *
 * ## The one principle
 *
 * An English answer inside a Spanish interface is not a bug. An English answer
 * that the interface presents AS Spanish is. So every outcome here is named, and
 * "the service told us nothing" is never collapsed into "it matched" — that
 * collapse is exactly how foreign content ends up presented as though the user
 * had asked for it.
 *
 * The states below describe a RESPONSE. They are not a verdict on the objects
 * inside it: §19.5 gives every object its own `lang`, so `as_requested` can be
 * perfectly true of a body that is still part English. Anything deciding what to
 * do about the CONTENT has to look at the objects — see `translationDecision`,
 * which used to get this wrong.
 *
 * ## Five states, on the wire as `{ "state": … }`
 *
 * | state           | what happened                                                    | UI |
 * | --------------- | ---------------------------------------------------------------- | -- |
 * | `as_requested`  | the service answered in a language the user asked for            | no mark for the RESPONSE; each object is still judged on its own `lang` |
 * | `fallback`      | it answered in another language it does declare                  | mark + offer to translate |
 * | `unsupported`   | its manifest never declared the language — knowable before asking | mark + say so once per service |
 * | `unknown`       | we asked and nothing labelled the answer                         | mark as unstated; never claim a language |
 * | `not_negotiated`| no preference travelled, so no `Accept-Language` was sent         | nothing to claim |
 *
 * `fallback` and `unsupported` look alike on the wire and are not the same
 * thing. The first is "not at this endpoint, but this service has it" — a
 * per-endpoint gap, since `content` promises a language for at least one
 * endpoint and not for all. The second is "this service does not have it, full
 * stop", which is the only one worth telling the user about as a property of the
 * service, and the only one that is knowable before the request goes out
 * (`predictNegotiation`).
 *
 * Matching is never re-derived here: `negotiateLanguage` from uadp-core is the
 * single implementation of the match rule, used both for the prediction and for
 * reading the answer. The same names and shape are used by the Rust
 * `uadp-client`, so the two client paths cannot drift into negotiating
 * differently for the same user against the same service.
 */

import {
  LANGUAGE_FLOOR,
  LangTagSchema,
  buildAcceptLanguage,
  negotiateLanguage,
  primarySubtag,
  type Languages,
} from "@astral/uadp-core";

/** What the user's profile says about machine translation (`UserPreferences.translate_content`). */
export type TranslateMode = "never" | "ask" | "always";

/** The spec's default: offer, once per service and session, never silently. */
export const DEFAULT_TRANSLATE_MODE: TranslateMode = "ask";

/**
 * The client's language preference for one request.
 *
 * `tags[0]` is the user's own language and goes out at q=1 — a static site reads
 * the first tag and nothing else (§19.2, §19.10), so the order is part of the
 * contract and not a detail.
 */
export interface LanguagePreference {
  /** Requested tags, most-wanted first. Validated BCP-47, capped at the floor. */
  tags: string[];
  /** Language a translation would target. Always `tags[0]`. */
  target: string;
  translate: TranslateMode;
}

export type NegotiationState =
  | "as_requested"
  | "fallback"
  | "unsupported"
  | "unknown"
  | "not_negotiated";

/** What the negotiation actually produced, in a form the UI can label. */
export interface NegotiationOutcome {
  state: NegotiationState;
  /** What we asked for, in order. Empty only for `not_negotiated`. */
  requested: string[];
  /** The language the content is in, or null when nothing said. NEVER a guess. */
  served: string | null;
  /** `Content-Language`, verbatim-ish (first tag). Written by whatever served the bytes. */
  content_language: string | null;
  /** The envelope's own `lang`. Kept, not resolved away — the two can disagree. */
  body_lang: string | null;
  /**
   * The language we would assume if we had to (`languages.default`, §19.11).
   * Never presented as what was served: it is what the service says it serves by
   * default, which is a different claim.
   */
  presumed: string | null;
  /** false when `served` is not in `languages.content` — a service contradicting its own manifest. */
  served_declared: boolean;
  /** false when `languages` was absent or invalid and had to be assumed (§19.11). */
  declared: boolean;
}

/** Why a translation did not happen. Never a silent gap. */
export type TranslationSkip =
  | "mode_never"
  | "needs_consent"
  | "not_needed"
  | "unknown_source"
  | "elevated_service";

export type TranslationFailure = "error" | "timeout" | "quota" | "no_provider";

/**
 * Everything the client needs to state the language situation for one service
 * result. Travels with the data, because the HTTP headers do not: the payload
 * goes on to the model, to the chat history, to a saved layout and to TTS, and
 * "what language is this in?" has to be answerable at every one of those places
 * (§19.1, §19.5).
 */
export interface ContentLanguageReport extends NegotiationOutcome {
  /** The header we actually sent. Empty string when we sent none. */
  accept_language: string;
  /** Present when translation was considered. */
  translation?: {
    /** Objects whose prose was replaced. */
    translated: number;
    /** Objects that were candidates: foreign prose, not already a translation. */
    candidates: number;
    /** Of those, served from the translation cache without a provider call. */
    cached: number;
    engine?: string;
    /** Set when nothing (or not everything) was translated, and why. */
    skipped?: TranslationSkip;
    failed?: TranslationFailure;
  };
}

/* ────────────────────────────────────────────────────────────────────
 * What the client sends
 * ──────────────────────────────────────────────────────────────────── */

/** A 400 for a caller that sent something that is not a language tag. */
function badRequest(message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status: 400 });
}

/**
 * Read a caller-supplied preference.
 *
 * Returns null when no preference travelled at all — that is `not_negotiated`,
 * an honest state, and no `Accept-Language` goes out.
 *
 * A preference that IS present and is not a BCP-47 tag is **rejected**, not
 * quietly turned into English. A display name (`"Spanish"`), a wildcard or a
 * locale-ish blob is a caller bug, and degrading it silently would give a
 * Spanish user English content labelled as what they asked for — the one
 * outcome this module exists to make impossible. These tags also reach an HTTP
 * header sent to third parties and, via `target`, a translator prompt; the
 * schema is the gate for both.
 */
export function parseLanguagePreference(input?: {
  tags?: unknown;
  translate?: unknown;
}): LanguagePreference | null {
  const raw = input?.tags;
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) throw badRequest("content_language.tags must be an array of BCP-47 tags");
  if (raw.length === 0) return null;

  const tags: string[] = [];
  for (const candidate of raw) {
    if (typeof candidate !== "string" || !LangTagSchema.safeParse(candidate.trim()).success) {
      throw badRequest(
        `content_language.tags: "${String(candidate).slice(0, 32)}" is not a BCP-47 language tag (expected es, es-419, pt-BR)`
      );
    }
    const tag = candidate.trim();
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) continue;
    tags.push(tag);
    if (tags.length >= LANGUAGE_FLOOR.accept_language_entries_max) break;
  }

  const translate = input?.translate;
  if (translate !== undefined && translate !== "never" && translate !== "ask" && translate !== "always") {
    throw badRequest("content_language.translate must be never, ask or always");
  }

  return { tags, target: tags[0]!, translate: (translate as TranslateMode) ?? DEFAULT_TRANSLATE_MODE };
}

/**
 * The `Accept-Language` header value for a preference.
 *
 * `declared` is the service's `languages.content` when we have its manifest:
 * `buildAcceptLanguage` uses it to add the declared variants of the user's own
 * tags (`es` → `es, es-ES;q=0.9`), which is the difference between matching a
 * service that only declares `es-ES` and silently falling back to English.
 */
export function acceptLanguageHeader(pref: LanguagePreference, declared?: readonly string[]): string {
  return buildAcceptLanguage(pref.tags, declared);
}

/* ────────────────────────────────────────────────────────────────────
 * What the service declares
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The degraded declaration for a service with no valid `languages` block: a
 * v3.1 manifest, an unreachable one, or a block that failed `LanguagesSchema`.
 * §19.11 fixes the assumption — `default = ai_hints.language ?? "en"`,
 * `content = [default]` — which lands every such service in the "does not have
 * your language" branch rather than in a silent pass.
 */
export function assumedLanguages(defaultTag = "en"): Languages {
  const tag = LangTagSchema.safeParse(defaultTag).success ? defaultTag : "en";
  return { default: tag, content: [tag], negotiation: "accept_language" };
}

/* ────────────────────────────────────────────────────────────────────
 * Reading the answer
 * ──────────────────────────────────────────────────────────────────── */

/**
 * First tag of a `Content-Language` header, or null when absent/unusable.
 *
 * The header is a list (`Content-Language: es, en`) whose first entry is the
 * language of the representation. A value we cannot parse is treated as absent:
 * inventing a tag from it would be the mislabelling this module exists to
 * prevent.
 */
export function parseContentLanguage(header: string | null | undefined): string | null {
  if (!header) return null;
  const first = header.split(",")[0]?.trim() ?? "";
  return first && LangTagSchema.safeParse(first).success ? first : null;
}

/**
 * Can this service serve any of the requested languages, per its own manifest?
 *
 * Answerable before the request goes out, which is what makes `unsupported` a
 * statement about the SERVICE ("this service has no Spanish", worth telling the
 * user once) rather than about one response.
 */
export function canServe(requested: readonly string[], languages: Languages): boolean {
  return negotiateLanguage(requested, languages.content, "") !== "";
}

/** Does what came back match something we asked for? Same rule, one implementation. */
function servedMatchesRequest(requested: readonly string[], served: string): boolean {
  return negotiateLanguage(requested, [served], "") === served;
}

/**
 * Classify one response.
 *
 * Order of the checks, and why:
 *
 * 1. No preference travelled → `not_negotiated`. Nothing was asked, so nothing
 *    can be claimed.
 * 2. A label that matches the request → `as_requested`. Evidence from the bytes
 *    outranks the manifest's promises, in both directions: a service that serves
 *    a language it never declared is believed about THIS response (and marked
 *    `served_declared: false` so the contradiction stays visible).
 * 3. The manifest never declared the language → `unsupported`.
 * 4. Nothing labelled the answer → `unknown`. `presumed` carries
 *    `languages.default` for a caller that wants to say "probably English", but
 *    `served` stays null: a presumption is not an observation.
 * 5. Otherwise → `fallback`.
 *
 * `Content-Language` outranks the envelope's own `lang` on disagreement: the
 * header is written by whatever actually served the bytes, while a `lang` inside
 * a body survives being copied from a translated file into an untranslated one.
 * Both values are kept on the outcome rather than one being resolved away.
 */
export function classifyContentLanguage(input: {
  pref: LanguagePreference | null;
  contentLanguage: string | null | undefined;
  bodyLang?: string | null;
  languages: Languages;
  /**
   * The tags actually sent, when they differ from the user's own — the header
   * carries the declared variants too (`es` → `es, es-ES;q=0.9`), and the answer
   * has to be judged against what we asked for, not against a subset of it.
   * Otherwise a service that correctly serves `es-ES` to a request for `es` gets
   * reported as having no Spanish at all.
   */
  sentTags?: readonly string[];
  /** false when `languages` was assumed rather than declared (§19.11). */
  declared?: boolean;
}): NegotiationOutcome {
  const { languages } = input;
  const content_language = parseContentLanguage(input.contentLanguage);
  const body_lang =
    typeof input.bodyLang === "string" && LangTagSchema.safeParse(input.bodyLang).success
      ? input.bodyLang
      : null;
  const served = content_language ?? body_lang;
  const asked = input.pref
    ? input.sentTags && input.sentTags.length > 0
      ? [...input.sentTags]
      : [...input.pref.tags]
    : [];

  const base = {
    requested: asked,
    served,
    content_language,
    body_lang,
    presumed: languages.default,
    served_declared:
      served !== null && languages.content.some((c) => c.toLowerCase() === served.toLowerCase()),
    declared: input.declared ?? true,
  };

  if (!input.pref) return { ...base, state: "not_negotiated" };
  if (served !== null && servedMatchesRequest(asked, served)) {
    return { ...base, state: "as_requested" };
  }
  if (!canServe(asked, languages)) return { ...base, state: "unsupported" };
  if (served === null) return { ...base, state: "unknown" };
  return { ...base, state: "fallback" };
}

/**
 * The language a translation would be FROM, for the response as a whole.
 *
 * Null when nothing labelled the answer and the service never declared a default
 * we can lean on. Exported because the caller needs it BEFORE the decision is
 * made: it is the envelope language that per-object `lang` inheritance falls back
 * to (§19.5), so working out which objects still need translating requires it,
 * and that answer is in turn an input to `translationDecision`. One rule, read
 * from one place, rather than the same expression written twice and drifting.
 */
export function translationSource(outcome: NegotiationOutcome): string | null {
  return outcome.served ?? (outcome.declared ? outcome.presumed : null);
}

/**
 * Is a machine translation warranted, and allowed? Returns the reason it is
 * not, so the caller can report it instead of leaving the user with unexplained
 * foreign text.
 *
 * `source` is the language a translation would be FROM. It is null when nothing
 * labelled the answer and the service never declared a default we can lean on —
 * and then there is no translation to be had at any price: `translation.from` is
 * a required field, and a translation that cannot say what it came from is not
 * one. That is `unknown_source`, and the UI says "the service did not state a
 * language" rather than inventing one.
 *
 * The `not_needed` guard is a cost stop, not a second negotiation rule. `es-MX`
 * requested against `es` served is a match, but a mislabelling service or an
 * assumed manifest can still put the user's own language in front of a
 * translator, and paying a model to turn Spanish into Spanish is a bug in the
 * bill and in the label.
 *
 * ## Why that stop is not a response-level question
 *
 * It used to be, and that was the bug. §19.5 lets every object carry its own
 * `lang`, so `Content-Language: de` with eight of nineteen objects marked
 * `lang: "en"` is not a service misbehaving — it is the honest way to say "here
 * is every German sentence I have, and here is the rest, labelled". A boolean
 * about the RESPONSE cannot express "translate 8 of 19", so short-circuiting on
 * `as_requested` did not mean "do not translate the objects that are already in
 * the target language", it meant "do not look at the objects at all", and the
 * per-object selection in `translationCandidates` never ran.
 *
 * So the cost stop moved to where the objects are. `sources` is the distinct
 * list of source languages of objects that actually still need translating,
 * computed by the caller that holds the body (the same `objectLanguage`
 * resolution `translateFields` uses, so the two cannot disagree about who is a
 * candidate). Empty means nothing in the body needs a translator and no provider
 * is paid — the same guarantee as before, now derived from evidence rather than
 * from a header. Omitted means the caller has no body to look at, and the
 * envelope-level approximation is used, which is all such a caller can know.
 *
 * What stays response-level is everything that genuinely is a property of the
 * request or the service rather than of one object: the user's mode, the
 * elevated privacy tier, and whether any source language can be named at all.
 * Those are checked here, AFTER the need check, so that a body with nothing to
 * translate is reported as `not_needed` and never as `needs_consent` — asking
 * the user to approve turning German into German is the same bug wearing a
 * prompt.
 *
 * `not_negotiated` is NOT in the same position as `as_requested`, and is left a
 * hard stop on purpose. `as_requested` made a claim about the CONTENT ("this is
 * already in your language") that per-object evidence can refute. With
 * `not_negotiated` no preference travelled at all: `pref` is null, so there is
 * no `target`, and nothing in the body can supply one. Looking at the objects
 * would reveal what languages they are in and still leave us with no language to
 * translate them INTO — and translating into a guessed target is exactly the
 * mislabelling this module exists to prevent.
 */
export function translationDecision(
  outcome: NegotiationOutcome,
  pref: LanguagePreference | null,
  opts: {
    elevated?: boolean;
    elevatedAuthorized?: boolean;
    /**
     * Distinct source languages of the objects that still need translating.
     * Supplied by the caller that holds the body; `[]` means nothing does.
     * Omitted when the caller has no body, and then the envelope is all there is
     * to go on.
     */
    sources?: readonly string[];
  } = {}
): { translate: boolean; source: string | null; skipped?: TranslationSkip } {
  if (!pref || outcome.state === "not_negotiated") {
    return { translate: false, source: outcome.served, skipped: "not_needed" };
  }

  // `unknown` means nothing labelled the answer. The service's declared default
  // is the only evidence left, and it is only evidence when the service actually
  // declared it — a `languages` block we assumed ourselves is our guess, not the
  // service's statement, and we do not stamp a guess as provenance.
  const source = translationSource(outcome);
  if (source === null) return { translate: false, source: null, skipped: "unknown_source" };

  const nothingToDo = opts.sources
    ? opts.sources.length === 0
    : primarySubtag(source) === primarySubtag(pref.target);
  if (nothingToDo) return { translate: false, source, skipped: "not_needed" };

  if (pref.translate === "never") return { translate: false, source, skipped: "mode_never" };
  // §19.8, privacy before cost: banking and government content does not go to a
  // remote model on a preference the user set once, for everything.
  if (opts.elevated && !opts.elevatedAuthorized) {
    return { translate: false, source, skipped: "elevated_service" };
  }
  if (pref.translate === "ask") return { translate: false, source, skipped: "needs_consent" };
  return { translate: true, source };
}
