/**
 * Reading the language of what a service sent us, and saying it out loud.
 *
 * Two facts arrive from two places and they answer different questions:
 *
 *   - the per-service **report** (`results[].language` on `agent:action_result`,
 *     and `data[].language` from the gateway's `/v1/chat`) says what we asked
 *     this service for and what it answered in;
 *   - the per-object **stamp** (`lang` + `translation` base fields) says what
 *     language THIS object's prose is in and who put it there.
 *
 * The object outlives the report — it gets quoted into chat, read by TTS, saved
 * into a layout — which is why §19.7 puts the provenance on the object. So the
 * badge reads the object first and falls back to the report.
 *
 * Nothing here composes a sentence out of translated fragments: every string is
 * one `t()` key with placeholders, because word order is not universal.
 */

import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';
import { LANGUAGES, language, resolveLanguage } from '../store/language';
import { gatewaySigHeaders } from './commands';

/* ────────────────────────────────────────────────────────────────────
 * The wire shape (mirrors the Rust uadp-client and the gateway)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Five states, not three. `unknown` is the one that matters: a service that
 * labelled nothing has NOT told us the content is in the user's language, and
 * treating that as success is how foreign text ends up presented as though it
 * had been asked for.
 */
export type NegotiationState =
  | 'as_requested'
  | 'fallback'
  | 'unsupported'
  | 'unknown'
  | 'not_negotiated';

export type TranslationSkip =
  | 'mode_never'
  | 'needs_consent'
  | 'not_needed'
  | 'unknown_source'
  | 'elevated_service';

export type TranslationFailure = 'error' | 'timeout' | 'quota' | 'no_provider';

export interface ContentLanguageReport {
  state: NegotiationState;
  requested?: string[];
  /** What the content is in. Null when nothing said so — never a guess. */
  served?: string | null;
  content_language?: string | null;
  body_lang?: string | null;
  presumed?: string | null;
  served_declared?: boolean;
  declared?: boolean;
  accept_language?: string;
  translation?: {
    translated: number;
    candidates: number;
    cached: number;
    engine?: string;
    skipped?: TranslationSkip;
    failed?: TranslationFailure;
  };
}

/** The `translation` base field, as it arrives on an object. */
export interface TranslationStamp {
  from: string;
  by: 'service' | 'client';
  engine?: string;
  ts: number;
  fields: string[];
  original?: Record<string, string>;
}

const NEGOTIATION_STATES: readonly NegotiationState[] = [
  'as_requested',
  'fallback',
  'unsupported',
  'unknown',
  'not_negotiated',
];

/**
 * Narrow an untyped payload into a report.
 *
 * Returns null for anything unrecognised. A malformed report is not turned into
 * a default one: "we do not know what this is" must not render as "everything is
 * fine", which is the whole point of the `unknown` state existing.
 */
export function asContentLanguageReport(value: unknown): ContentLanguageReport | null {
  if (value === null || typeof value !== 'object') return null;
  const state = (value as { state?: unknown }).state;
  if (typeof state !== 'string' || !NEGOTIATION_STATES.includes(state as NegotiationState)) return null;
  return value as ContentLanguageReport;
}

/** The `translation` stamp of an object, when it has a usable one. */
export function translationStamp(obj: unknown): TranslationStamp | null {
  if (obj === null || typeof obj !== 'object') return null;
  const stamp = (obj as { translation?: unknown }).translation;
  if (stamp === null || typeof stamp !== 'object') return null;
  const { from, by, ts, fields } = stamp as Partial<TranslationStamp>;
  if (typeof from !== 'string' || (by !== 'service' && by !== 'client')) return null;
  if (typeof ts !== 'number' || !Array.isArray(fields)) return null;
  return stamp as TranslationStamp;
}

/** The language an object's prose is in, by §19.5 inheritance. */
export function objectLang(obj: unknown, report?: ContentLanguageReport | null): string | null {
  if (obj !== null && typeof obj === 'object') {
    const lang = (obj as { lang?: unknown }).lang;
    if (typeof lang === 'string' && lang.length > 0) return lang;
  }
  return report?.served ?? null;
}

/* ────────────────────────────────────────────────────────────────────
 * Naming a language, in the user's language
 * ──────────────────────────────────────────────────────────────────── */

/**
 * "English" in an English UI, "inglés" in a Spanish one. Falls back to the tag,
 * which is still more honest than naming the wrong language.
 */
export function languageName(tag: string | null | undefined, locale: string = language()): string {
  if (!tag) return t('common.unknown');
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Which language to put this into
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One language the user could read this in, and how they would get it.
 *
 *   - `service` — the publisher says it has this language. Asking THEM for it
 *     beats asking a model to approximate it: it is the author's own words, it
 *     costs no tokens, and it carries no translation stamp because nothing was
 *     translated.
 *   - `machine` — nobody has it but a model can produce it, marked as a
 *     translation, with the original one click away.
 *
 * That ordering is the whole reason this returns a list of kinds rather than a
 * list of tags. Offering "translate to Spanish" for a service that publishes
 * Spanish is offering the worse of two things it already has.
 */
export interface TranslationTarget {
  tag: string;
  kind: 'service' | 'machine';
}

/**
 * The languages worth offering for content currently in `served`.
 *
 * Two rules the gateway enforces anyway, applied here so no impossible option
 * is ever drawn: the source language is never a target (`/v1/uadp/translate`
 * refuses same-to-same), and nothing is offered twice.
 *
 * Machine targets are Astral's own UI languages and nothing else. A longer
 * menu would be easy and dishonest: those are the languages this app can label,
 * explain and read aloud, and a target Astral cannot name in its own chrome is
 * a target it cannot be accountable for.
 */
export function translationTargets(input: {
  /** The language the content is in now. Excluded from the result. */
  served?: string | null;
  /** `languages.content` from the manifest, when the client knows it. */
  contentLanguages?: readonly string[];
}): TranslationTarget[] {
  const out: TranslationTarget[] = [];
  const seen = new Set<string>();
  const same = (tag: string): boolean =>
    !!input.served && primary(tag) === primary(input.served);

  for (const tag of input.contentLanguages ?? []) {
    if (same(tag) || seen.has(primary(tag))) continue;
    seen.add(primary(tag));
    out.push({ tag, kind: 'service' });
  }
  for (const def of LANGUAGES) {
    if (same(def.code) || seen.has(primary(def.code))) continue;
    seen.add(primary(def.code));
    out.push({ tag: def.code, kind: 'machine' });
  }
  return out;
}

/** `es-MX` and `es` are the same language for the purpose of offering it. */
function primary(tag: string): string {
  return tag.toLowerCase().split('-')[0];
}

/* ────────────────────────────────────────────────────────────────────
 * What the user is told
 * ──────────────────────────────────────────────────────────────────── */

export interface LanguageNotice {
  /** The short badge text. */
  label: string;
  /** The tooltip — always present, on every control and every badge. */
  tip: string;
  /**
   * `translated` — machine-translated, the original is one click away.
   * `foreign`    — in another language, untranslated, and saying so.
   * `unstated`   — the service never said what language this is.
   * `none`       — nothing to say: the user got what they asked for.
   */
  kind: 'translated' | 'foreign' | 'unstated' | 'none';
  /** True when a "translate this" action is worth offering. */
  offerTranslation: boolean;
  /** True when a "show original" action is possible (the originals are present). */
  canShowOriginal: boolean;
}

const NO_NOTICE: LanguageNotice = {
  label: '',
  tip: '',
  kind: 'none',
  offerTranslation: false,
  canShowOriginal: false,
};

/**
 * What to show next to one object.
 *
 * The stamp wins over the report because it is the more specific statement and
 * the one that survives the object being copied somewhere else.
 */
export function objectNotice(obj: unknown, report?: ContentLanguageReport | null): LanguageNotice {
  const stamp = translationStamp(obj);
  if (stamp) {
    const source = languageName(stamp.from);
    const hasOriginal = stamp.by === 'client' && !!stamp.original && Object.keys(stamp.original).length > 0;
    return {
      kind: 'translated',
      label: t('language.translated_from', { language: source }),
      tip:
        stamp.by === 'client'
          ? t('language.translated_by_astral_tip', {
              language: source,
              engine: stamp.engine ?? t('language.engine_unknown'),
            })
          : t('language.translated_by_service_tip', { language: source }),
      offerTranslation: false,
      canShowOriginal: hasOriginal,
    };
  }
  return reportNotice(report, objectLang(obj, report));
}

/** What to show for a whole panel, from its service's report. */
export function reportNotice(
  report: ContentLanguageReport | null | undefined,
  lang: string | null = null,
): LanguageNotice {
  if (!report) return NO_NOTICE;
  const served = lang ?? report.served ?? null;
  const mode = report.translation?.skipped;

  /**
   * This OBJECT is in a language the reader did not ask for, whatever the
   * response-level state says.
   *
   * §19.5 makes `lang` per object and the most specific statement wins, so a
   * service may honestly answer `Content-Language: de` with some objects still
   * marked `lang: "en"` — that is the spec's way of saying "here is every German
   * sentence I have, and here is the rest, labelled". The response matched the
   * request and `as_requested` is right about the response; it says nothing about
   * what is inside it. Letting that state silence the badge would present English
   * as the German the reader asked for, which is the one outcome §19 exists to
   * prevent.
   *
   * Judged against what was actually asked for, so `not_negotiated` stays silent
   * on its own: with no `requested` there is nothing for the object to be foreign
   * TO, and inventing a comparison would be the same mislabelling from the other
   * direction.
   */
  const foreignObject =
    lang !== null &&
    (report.requested?.length ?? 0) > 0 &&
    !report.requested!.some((tag) => primary(tag) === primary(lang));

  switch (report.state) {
    case 'as_requested':
    case 'not_negotiated':
      if (!foreignObject) return NO_NOTICE;
      // The response matched; THIS object did not. The reader is in exactly the
      // `fallback` situation — foreign text, in a service that does have their
      // language — so they get the same mark and the same offer.
      return {
        kind: 'foreign',
        label: t('language.content_in', { language: languageName(served) }),
        // Not `fallback_tip`: there the whole answer came back in another
        // language. Here the service answered in the reader's own and has not
        // translated this one item yet, which is a different fact and would be
        // a false accusation if worded as the other.
        tip: t('language.object_foreign_tip', {
          service_language: languageName(served),
          your_language: languageName(report.requested?.[0] ?? language()),
        }),
        offerTranslation: mode !== 'not_needed' && report.translation?.failed !== 'quota',
        canShowOriginal: false,
      };

    case 'unknown':
      return {
        kind: 'unstated',
        label: t('language.unstated'),
        tip: t('language.unstated_tip'),
        // Nothing said what this is, so there is no honest source language to
        // translate FROM (see `unknown_source`). Offer it only if the service at
        // least declared a default the gateway can lean on.
        offerTranslation: mode !== 'unknown_source' && mode !== 'not_needed',
        canShowOriginal: false,
      };

    case 'unsupported':
    case 'fallback':
      return {
        kind: 'foreign',
        label: t('language.content_in', { language: languageName(served) }),
        tip:
          report.state === 'unsupported'
            ? t('language.service_lacks_tip', {
                service_language: languageName(served),
                your_language: languageName(report.requested?.[0] ?? language()),
              })
            : t('language.fallback_tip', {
                service_language: languageName(served),
                your_language: languageName(report.requested?.[0] ?? language()),
              }),
        offerTranslation: mode !== 'not_needed' && report.translation?.failed !== 'quota',
        canShowOriginal: false,
      };
  }
}

/**
 * Why a translation did not happen, in one sentence the user can act on.
 * Empty string when there is nothing to explain.
 */
export function translationStatusText(report: ContentLanguageReport | null | undefined): string {
  const info = report?.translation;
  if (!info) return '';
  if (info.failed) {
    switch (info.failed) {
      case 'quota':
        return t('language.failed_quota');
      case 'timeout':
        return t('language.failed_timeout');
      case 'no_provider':
        return t('language.failed_no_provider');
      default:
        return t('language.failed_error');
    }
  }
  switch (info.skipped) {
    case 'mode_never':
      return t('language.skipped_never');
    case 'needs_consent':
      return t('language.skipped_ask');
    case 'elevated_service':
      return t('language.skipped_elevated');
    case 'unknown_source':
      return t('language.skipped_unknown_source');
    default:
      return '';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Getting back to the service's own words
 * ──────────────────────────────────────────────────────────────────── */

/** Read one original string out of a stamp, by concrete path. */
export function originalText(obj: unknown, path: string): string | null {
  const stamp = translationStamp(obj);
  const text = stamp?.original?.[path];
  return typeof text === 'string' ? text : null;
}

function setAtPath(target: Record<string, unknown>, path: string, value: string): void {
  if (!path.startsWith('$.')) return;
  const segments: Array<string | number> = [];
  for (const raw of path.slice(2).split('.')) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(\[(\d+)\])?$/.exec(raw);
    if (!match) return;
    segments.push(match[1]!);
    if (match[3] !== undefined) segments.push(Number.parseInt(match[3], 10));
  }
  let node: any = target;
  for (const segment of segments.slice(0, -1)) {
    if (node === null || typeof node !== 'object') return;
    node = node[segment as any];
  }
  const last = segments[segments.length - 1]!;
  if (node === null || typeof node !== 'object') return;
  if (typeof node[last as any] !== 'string') return;
  node[last as any] = value;
}

/**
 * A copy of the object showing the service's own words again.
 *
 * This is what "show original" renders. It is a copy, never a mutation: the
 * translated object stays as it is so toggling back costs nothing and the
 * translation is not lost by looking at the source. `lang` goes back to the
 * source language and the stamp is kept, so the badge can still say what is
 * being looked at.
 *
 * Returns the object unchanged when there is nothing to restore — a caller must
 * be able to call this blind.
 */
export function withOriginalText<T>(obj: T): T {
  const stamp = translationStamp(obj);
  if (!stamp?.original || Object.keys(stamp.original).length === 0) return obj;
  const copy = JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
  for (const [path, text] of Object.entries(stamp.original)) setAtPath(copy, path, text);
  copy.lang = stamp.from;
  return copy as T;
}

/* ────────────────────────────────────────────────────────────────────
 * Asking for a translation (the `ask` branch)
 * ──────────────────────────────────────────────────────────────────── */

/** Same resolution the rest of the app uses for the gateway host. */
export const GATEWAY_URL: string =
  (import.meta.env?.VITE_GATEWAY_URL as string | undefined) ||
  (import.meta.env?.DEV ? 'http://localhost:4030' : 'https://astral-gateway.perseusoft.tech');

/** Objects per call — the protocol's `translation_batch_objects_max`. */
export const TRANSLATE_BATCH_MAX = 20;

export interface TranslateResult {
  objects: unknown[];
  translation: {
    translated: number;
    candidates: number;
    cached: number;
    engine?: string;
    skipped?: TranslationSkip;
    failed?: TranslationFailure;
  };
  /** Set when the request itself failed. The caller keeps showing the untranslated content. */
  error?: 'elevated_service' | 'quota_exhausted' | 'network' | 'refused';
}

/**
 * Translate objects the user is already looking at, because the user asked.
 *
 * This is the `translate_content: "ask"` path: consent first, then one cheap
 * call over the objects on screen — not a replay of the whole turn. It goes
 * through the gateway's metered route, so it is spend like any other completion
 * and it is refused when the month's budget is gone.
 *
 * Never throws. A failure returns the objects untouched with an `error`, because
 * the untranslated content is still the content and losing it would be worse
 * than not translating it.
 */
export async function requestTranslation(input: {
  serviceId: string;
  objects: unknown[];
  /** Language the objects are in now, from the report. */
  from: string;
  /** Defaults to the user's UI language. */
  to?: string;
  /** The user authorised sending this elevated-tier service's content to a model. */
  authorizeElevated?: boolean;
  provider?: string;
}): Promise<TranslateResult> {
  const to = input.to ?? resolveLanguage(language());
  const untouched: TranslateResult['translation'] = { translated: 0, candidates: 0, cached: 0 };
  try {
    const res = await fetch(`${GATEWAY_URL}/v1/uadp/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await gatewaySigHeaders()) },
      body: JSON.stringify({
        service_id: input.serviceId,
        from: input.from,
        to,
        objects: input.objects.slice(0, TRANSLATE_BATCH_MAX),
        ...(input.authorizeElevated ? { authorize_elevated: true } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      const error =
        body?.error === 'elevated_service'
          ? 'elevated_service'
          : body?.error === 'quota_exhausted'
            ? 'quota_exhausted'
            : 'refused';
      return { objects: input.objects, translation: untouched, error };
    }
    const body = (await res.json()) as TranslateResult;
    return {
      objects: Array.isArray(body.objects) ? body.objects : input.objects,
      translation: body.translation ?? untouched,
    };
  } catch {
    return { objects: input.objects, translation: untouched, error: 'network' };
  }
}

/**
 * The preference block sent with every gateway chat request.
 *
 * The user's own tag goes first at q=1 — a static service reads the first tag
 * and never weighs `q`. Tauri's IPC path takes the same value under the same
 * name, so the two clients ask for the same thing.
 */
export function contentLanguageRequest(
  translate: 'never' | 'ask' | 'always',
  /**
   * One turn's override, for "ask this service for it in Spanish".
   *
   * Deliberately per-turn and never written back to the language store: asking
   * a publisher for a different language is a question about one panel, not a
   * decision to read the whole app in that language. It is passed straight
   * through as the `Accept-Language` the gateway negotiates with, so a service
   * that does not have it answers in whatever it does have and says so — the
   * same honest path as any other fetch.
   */
  override?: string | null,
): {
  tags: string[];
  translate: 'never' | 'ask' | 'always';
} {
  const tag = typeof override === 'string' && override.trim() ? override.trim() : null;
  return { tags: [tag ?? resolveLanguage(language())], translate };
}

/**
 * Fetch a page on the user's behalf, in the user's language.
 *
 * The HTML scraping path is how Astral reaches services that have no UADP
 * manifest, and its `Accept-Language` was pinned to `en-US` in Rust. A Spanish
 * user then got English pages from every multilingual site, with nothing in the
 * UI to explain why — the one case where they would reasonably conclude that
 * Astral does not support their language at all. The tag is read here rather
 * than at each call site so no caller can forget it; Rust re-validates it and
 * falls back to its old header on junk, so this cannot break scraping.
 */
export function fetchUrlInUserLanguage(url: string): Promise<string> {
  return invoke<string>('fetch_url', { url, language: resolveLanguage(language()) });
}
