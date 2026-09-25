/**
 * Output language for the prose the gateway's agents write.
 *
 * The desktop owns the setting (`apps/desktop/src/store/language.ts`) and sends
 * its code on each request. This module is the gateway's closed whitelist and
 * the single place the instruction text lives.
 *
 * ## Scope — prose only
 *
 * Applies to text a human reads. It must NOT be applied to:
 *
 * - the ask triage completion (`TRIAGE_SYSTEM_PROMPT` in ask-search.ts), whose
 *   response is parsed as `{"needs_external":bool,"queries":string[]}` — an
 *   English-keyed machine contract;
 * - the search queries triage emits, which target the open web rather than the
 *   user (see the note on query language in ask-search.ts);
 * - the `chart` action's JSON line, which is parsed by the renderer. The chart
 *   title and insight sentence ARE prose and do follow the language;
 * - the `translate` action's target language, which the user states themselves.
 *   There the setting only supplies the default when they do not — see
 *   `translateFallbackLanguage`.
 *
 * Adding a language is a data change: one entry in `LANGUAGE_NAMES`.
 */

/** Supported codes mapped to their English name, as used inside prompts. */
export const LANGUAGE_NAMES = {
  en: "English",
  es: "Spanish",
} as const;

export type LanguageCode = keyof typeof LANGUAGE_NAMES;

/** English, matching the desktop store's `DEFAULT_LANGUAGE`. */
export const DEFAULT_LANGUAGE: LanguageCode = "en";

/** Longest tag worth parsing. `zh-Hant-TW` is 10 chars. */
const MAX_TAG_CHARS = 16;

/**
 * Narrow an arbitrary caller-supplied tag to a supported language.
 *
 * Never throws. Absent, malformed, oversized or unsupported input degrades to
 * English: the resolved value is interpolated into a system prompt, so only
 * values from the table above may ever reach it. Accepts the primary subtag of
 * a BCP-47 tag (`es-ES`, `es-419`) case-insensitively.
 */
export function resolveLanguage(raw?: string | null): LanguageCode {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_TAG_CHARS) {
    return DEFAULT_LANGUAGE;
  }
  const primary = raw.split(/[-_]/)[0]!.trim().toLowerCase();
  return primary in LANGUAGE_NAMES ? (primary as LanguageCode) : DEFAULT_LANGUAGE;
}

/** The English name of a language, for interpolation into prompts. */
export function languageName(code: LanguageCode): string {
  return LANGUAGE_NAMES[code];
}

/**
 * The instruction appended to a system prompt whose output the user reads.
 *
 * Stated for English too. The user picked a language in Settings, so an English
 * setting should hold even when the selected content or the question is in
 * another language — otherwise the model mirrors whatever it was handed.
 */
export function outputLanguageDirective(code: LanguageCode): string {
  const name = languageName(code);
  return (
    `LANGUAGE\n` +
    `- Write your entire response in ${name}. This is the language the user chose in Astral's settings; follow it even when the source material or the question is in another language.\n` +
    `- This governs your own prose only — headings, table headers, labels, bullets, explanations and verdicts all go in ${name}.\n` +
    `- Do NOT translate proper nouns (people, places, brands, product and service names, article / video / song titles), quoted excerpts, code, identifiers or URLs.\n` +
    `- Do NOT convert data values. Numbers, dates, currency amounts and units are reproduced exactly as the sources give them.`
  );
}

/**
 * The language `translate` falls back to when the user names no target.
 *
 * The user's own instruction always wins: "translate this to German" in a
 * Spanish UI produces German. The setting only replaces the old hardcoded
 * "translate to English" default, which was the wrong guess for a user who had
 * already told Astral they read Spanish.
 */
export function translateFallbackLanguage(code: LanguageCode): string {
  return languageName(code);
}
