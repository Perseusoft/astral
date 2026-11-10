import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asContentLanguageReport,
  languageName,
  objectLang,
  objectNotice,
  originalText,
  reportNotice,
  translationStamp,
  translationStatusText,
  withOriginalText,
  type ContentLanguageReport,
} from './content-language';
import { formatDate, formatMoney, formatNumber, localeTag, toDate } from './format-locale';
import { setLanguage } from '../store/language';
import { loadLocale } from '../i18n';

// Spanish is loaded on demand; these tests assert Spanish output.
beforeAll(async () => {
  await loadLocale('es');
});
import {
  DEFAULT_TRANSLATE_CONTENT,
  authorizeElevated,
  elevatedAuthorized,
  resetContentLanguageSession,
  resolveTranslateContent,
  serviceNoticed,
  setTranslateContent,
  shouldNoticeService,
  translateContent,
} from '../store/content-language';

/**
 * The client side of §19: what the user is told about the language of what they
 * are looking at.
 *
 * The rule under test everywhere here is the same one: the UI may never say more
 * than the service and the stamp actually support. A report we cannot read is
 * not a report that everything is fine, an unstated language is not the user's
 * language, and a translation is never shown without a way back to the original.
 */

beforeEach(() => {
  setLanguage('en');
  resetContentLanguageSession();
});

afterEach(() => {
  setLanguage('en');
});

/* ── Reading the wire ─────────────────────────────────────────────────── */

describe('asContentLanguageReport', () => {
  it('accepts the five states and nothing else', () => {
    for (const state of ['as_requested', 'fallback', 'unsupported', 'unknown', 'not_negotiated']) {
      expect(asContentLanguageReport({ state })?.state).toBe(state);
    }
    // A shape we do not recognise must not become a default "all good" report.
    expect(asContentLanguageReport({ state: 'ok' })).toBeNull();
    expect(asContentLanguageReport({ status: 'matched' })).toBeNull();
    expect(asContentLanguageReport(null)).toBeNull();
    expect(asContentLanguageReport('as_requested')).toBeNull();
  });
});

describe('translationStamp', () => {
  const valid = {
    from: 'en',
    by: 'client' as const,
    engine: 'groq:llama-3.3-70b',
    ts: 1790553600,
    fields: ['$.label'],
    original: { '$.label': 'Passkey Security' },
  };

  it('reads a well-formed stamp', () => {
    expect(translationStamp({ translation: valid })?.engine).toBe('groq:llama-3.3-70b');
  });

  it('ignores anything that is not one', () => {
    expect(translationStamp({})).toBeNull();
    expect(translationStamp({ translation: { from: 'en' } })).toBeNull();
    expect(translationStamp({ translation: { ...valid, by: 'someone' } })).toBeNull();
    expect(translationStamp(null)).toBeNull();
  });

  it('prefers the object’s own lang over the report’s', () => {
    const report: ContentLanguageReport = { state: 'fallback', served: 'en' };
    expect(objectLang({ lang: 'fr' }, report)).toBe('fr');
    expect(objectLang({}, report)).toBe('en');
    expect(objectLang({}, { state: 'unknown', served: null })).toBeNull();
  });
});

/* ── What the user is told ────────────────────────────────────────────── */

describe('the mark on foreign content', () => {
  const unsupported: ContentLanguageReport = {
    state: 'unsupported',
    requested: ['es'],
    served: 'en',
    translation: { translated: 0, candidates: 3, cached: 0, skipped: 'needs_consent' },
  };

  it('says nothing when the user got what they asked for', () => {
    expect(reportNotice({ state: 'as_requested', served: 'es' }).kind).toBe('none');
    expect(reportNotice({ state: 'not_negotiated' }).kind).toBe('none');
    expect(reportNotice(null).kind).toBe('none');
  });

  it('names the language the content is in, in the user’s language', () => {
    setLanguage('es');
    const notice = reportNotice(unsupported);
    expect(notice.kind).toBe('foreign');
    expect(notice.label).toBe('En inglés');
    expect(notice.tip).toContain('no ofrece contenido en español');
    expect(notice.offerTranslation).toBe(true);
  });

  it('distinguishes "this service has none" from "not at this endpoint"', () => {
    const lacks = reportNotice(unsupported).tip;
    const fallback = reportNotice({ ...unsupported, state: 'fallback' }).tip;
    expect(lacks).toContain('does not offer content in Spanish');
    expect(fallback).toContain('rather than Spanish');
    expect(lacks).not.toBe(fallback);
  });

  it('never claims a language the service did not state', () => {
    const notice = reportNotice({ state: 'unknown', requested: ['es'], served: null });
    expect(notice.kind).toBe('unstated');
    expect(notice.label).toBe('Language not stated');
    expect(notice.label).not.toContain('English');
  });

  it('does not offer a translation it cannot honestly stamp', () => {
    const notice = reportNotice({
      state: 'unknown',
      requested: ['es'],
      served: null,
      translation: { translated: 0, candidates: 0, cached: 0, skipped: 'unknown_source' },
    });
    expect(notice.offerTranslation).toBe(false);
  });

  it('stops offering once the allowance is gone', () => {
    const notice = reportNotice({
      ...unsupported,
      translation: { translated: 0, candidates: 3, cached: 0, failed: 'quota' },
    });
    expect(notice.offerTranslation).toBe(false);
  });
});

describe('the mark on a translated object', () => {
  const translated = {
    uadp_type: 'uadp:feature',
    id: 'feat_passkey_security',
    label: 'Seguridad con passkeys',
    body: 'Tus claves privadas nunca salen de tu dispositivo.',
    lang: 'es',
    translation: {
      from: 'en',
      by: 'client' as const,
      engine: 'groq:llama-3.3-70b',
      ts: 1790553600,
      fields: ['$.label', '$.body'],
      original: {
        '$.label': 'Passkey Security',
        '$.body': 'Your private keys never leave your device.',
      },
    },
  };

  it('says it was machine-translated, from what, and by whom', () => {
    const notice = objectNotice(translated);
    expect(notice.kind).toBe('translated');
    expect(notice.label).toBe('Translated from English');
    expect(notice.tip).toContain('groq:llama-3.3-70b');
    expect(notice.tip).toContain('Astral');
    expect(notice.canShowOriginal).toBe(true);
  });

  it('credits the service when the service translated it', () => {
    const byService = {
      ...translated,
      translation: { from: 'en', by: 'service' as const, ts: 1, fields: ['$.label'] },
    };
    const notice = objectNotice(byService);
    expect(notice.tip).toContain('service');
    // No `original` to show: the service did not send one, so nothing is promised.
    expect(notice.canShowOriginal).toBe(false);
  });

  it('never offers "show original" without the original text', () => {
    const noOriginal = {
      ...translated,
      translation: { ...translated.translation, original: {} },
    };
    expect(objectNotice(noOriginal).canShowOriginal).toBe(false);
  });

  it('lets the object’s stamp win over the panel’s report', () => {
    const notice = objectNotice(translated, { state: 'unsupported', served: 'en', requested: ['es'] });
    expect(notice.kind).toBe('translated');
  });

  it('falls back to the report for an untranslated object', () => {
    const plain = { uadp_type: 'uadp:feature', id: 'x', label: 'Passkey Security' };
    const notice = objectNotice(plain, { state: 'unsupported', served: 'en', requested: ['es'] });
    expect(notice.kind).toBe('foreign');
  });
});

/* ── Three states, told apart ─────────────────────────────────────────── */

describe('a response that matched the request and is still partly foreign', () => {
  /**
   * perseusoft.tech answering `Accept-Language: de` with `Content-Language: de`
   * over a 58%-complete German catalogue: the response IS German, and eight of
   * its nineteen objects say `lang: "en"` because that is the truth about them
   * (§19.5). `as_requested` is right about the response and must not be allowed
   * to speak for the objects inside it — presenting English as the German the
   * reader asked for is the one outcome §19 exists to prevent.
   */
  const matched = (skipped?: ContentLanguageReport['translation']): ContentLanguageReport => ({
    state: 'as_requested',
    requested: ['de'],
    served: 'de',
    content_language: 'de',
    ...(skipped ? { translation: skipped } : {}),
  });

  const germanObject = { uadp_type: 'uadp:content_section', id: 'de_1', lang: 'de', label: 'Abschnitt 1' };
  const englishObject = { uadp_type: 'uadp:content_section', id: 'en_1', lang: 'en', label: 'Section 1' };
  const translatedObject = {
    uadp_type: 'uadp:content_section',
    id: 'en_2',
    lang: 'de',
    label: 'Abschnitt 2',
    translation: {
      from: 'en',
      by: 'client' as const,
      engine: 'stub:stub-translator',
      ts: 1790553600,
      fields: ['$.label'],
      original: { '$.label': 'Section 2' },
    },
  };

  it('still says nothing about the panel as a whole', () => {
    // The response-level statement is true and uninteresting: no badge on the
    // panel strip, exactly as before.
    expect(reportNotice(matched()).kind).toBe('none');
  });

  it('says nothing about an object that really is in the reader’s language', () => {
    expect(objectNotice(germanObject, matched()).kind).toBe('none');
  });

  it('marks the English object as foreign instead of passing it off as German', () => {
    setLanguage('en');
    const notice = objectNotice(englishObject, matched({
      translated: 8,
      candidates: 8,
      cached: 0,
      skipped: 'needs_consent',
    }));
    expect(notice.kind).toBe('foreign');
    expect(notice.label).toBe('In English');
    expect(notice.offerTranslation).toBe(true);
    // The honest sentence: the service DID answer in German, it just has not
    // translated this item. Not the `fallback` wording, which would accuse it of
    // having answered in the wrong language.
    expect(notice.tip).toBe(
      'This service answered in German, but it has not translated this item yet, so it is in English.',
    );
  });

  it('tells the three states apart on one panel', () => {
    const report = matched({ translated: 0, candidates: 8, cached: 0, skipped: 'mode_never' });
    // 1. The service's own words, in the reader's language.
    expect(objectNotice(germanObject, report).kind).toBe('none');
    // 2. Machine-translated by Astral, with the original one click away.
    const machine = objectNotice(translatedObject, report);
    expect(machine.kind).toBe('translated');
    expect(machine.canShowOriginal).toBe(true);
    // 3. Left in English, marked, with the reason on the report.
    expect(objectNotice(englishObject, report).kind).toBe('foreign');
    expect(translationStatusText(report)).toContain('Translation is off in Settings');
  });

  it('stays silent when nothing was asked for, because nothing is foreign TO anything', () => {
    // `not_negotiated` carries no `requested`, so there is no language the object
    // could be foreign to. Marking it would be mislabelling from the other side.
    const report: ContentLanguageReport = { state: 'not_negotiated' };
    expect(objectNotice(englishObject, report).kind).toBe('none');
    expect(objectNotice(germanObject, report).kind).toBe('none');
  });

  it('does not mark a regional variant of the language that was asked for', () => {
    const report: ContentLanguageReport = { state: 'as_requested', requested: ['es'], served: 'es' };
    const regional = { uadp_type: 'uadp:post', id: 'p', lang: 'es-419', label: 'Hola' };
    expect(objectNotice(regional, report).kind).toBe('none');
  });

  it('offers nothing once the gateway has said there was nothing to do', () => {
    const report = matched({ translated: 0, candidates: 0, cached: 0, skipped: 'not_needed' });
    expect(objectNotice(englishObject, report).offerTranslation).toBe(false);
  });
});

describe('getting back to the service’s own words', () => {
  const panel = {
    uadp_type: 'uadp:knowledge_panel',
    id: 'astral_overview',
    label: 'ASTRAL : el navegador agéntico',
    facts: [{ label: 'Lema', value: 'Tu ventana de IA al mundo digital' }],
    ext: { astral: { install_hint: 'sudo xattr -cr /Applications/Astral.app' } },
    lang: 'es',
    translation: {
      from: 'en',
      by: 'client' as const,
      engine: 'stub:model',
      ts: 1,
      fields: ['$.label', '$.facts[*].value'],
      original: {
        '$.label': 'ASTRAL : The Agentic Browser',
        '$.facts[0].value': 'Your AI window to the digital world',
      },
    },
  };

  it('restores every original string, by concrete path', () => {
    const original = withOriginalText(panel);
    expect(original.label).toBe('ASTRAL : The Agentic Browser');
    expect(original.facts[0].value).toBe('Your AI window to the digital world');
    expect(original.lang).toBe('en');
    // And it is a copy: the translation is not lost by looking at the source.
    expect(panel.label).toBe('ASTRAL : el navegador agéntico');
  });

  it('leaves the literals exactly where they were', () => {
    const original = withOriginalText(panel);
    expect(original.ext.astral.install_hint).toBe('sudo xattr -cr /Applications/Astral.app');
  });

  it('reads one original by path, and nothing it was not given', () => {
    expect(originalText(panel, '$.label')).toBe('ASTRAL : The Agentic Browser');
    expect(originalText(panel, '$.facts[0].label')).toBeNull();
    expect(originalText({ uadp_type: 'x' }, '$.label')).toBeNull();
  });

  it('is safe to call on anything', () => {
    const plain = { uadp_type: 'uadp:post', label: 'hi' };
    expect(withOriginalText(plain)).toBe(plain);
  });
});

describe('why a translation did not happen', () => {
  const cases: Array<[ContentLanguageReport['translation'], string]> = [
    [{ translated: 0, candidates: 1, cached: 0, skipped: 'mode_never' }, 'off in Settings'],
    [{ translated: 0, candidates: 1, cached: 0, skipped: 'needs_consent' }, 'asks before translating'],
    [{ translated: 0, candidates: 1, cached: 0, skipped: 'elevated_service' }, 'sensitive data'],
    [{ translated: 0, candidates: 1, cached: 0, skipped: 'unknown_source' }, 'will not guess'],
    [{ translated: 0, candidates: 1, cached: 0, failed: 'quota' }, 'allowance is spent'],
    [{ translated: 0, candidates: 1, cached: 0, failed: 'timeout' }, 'took too long'],
    [{ translated: 0, candidates: 1, cached: 0, failed: 'error' }, 'failed'],
    [{ translated: 0, candidates: 1, cached: 0, failed: 'no_provider' }, 'No translation model'],
  ];

  it('explains each outcome, and always says the original is what is shown', () => {
    for (const [translation, fragment] of cases) {
      expect(translationStatusText({ state: 'unsupported', translation })).toContain(fragment);
    }
  });

  it('says nothing when there is nothing to explain', () => {
    expect(translationStatusText({ state: 'as_requested' })).toBe('');
    expect(
      translationStatusText({ state: 'unsupported', translation: { translated: 2, candidates: 2, cached: 0 } }),
    ).toBe('');
  });
});

describe('languageName', () => {
  it('names a language in the reader’s language', () => {
    expect(languageName('en', 'en')).toBe('English');
    expect(languageName('en', 'es')).toBe('inglés');
    expect(languageName('es', 'en')).toBe('Spanish');
  });

  it('falls back to the tag rather than to a wrong language', () => {
    expect(languageName('zzz')).toBe('zzz');
    expect(languageName(null)).toBe('Unknown');
  });
});

/* ── The preference ──────────────────────────────────────────────────── */

describe('translate_content', () => {
  it('defaults to ask — neither silent spending nor a silently foreign UI', () => {
    expect(DEFAULT_TRANSLATE_CONTENT).toBe('ask');
    expect(resolveTranslateContent(null)).toBe('ask');
    expect(resolveTranslateContent('auto')).toBe('ask');
  });

  it('round-trips the three modes', () => {
    for (const mode of ['never', 'ask', 'always'] as const) {
      setTranslateContent(mode);
      expect(translateContent()).toBe(mode);
    }
    setTranslateContent('ask');
  });

  it('tells the user about a service once per session', () => {
    expect(serviceNoticed('zinc')).toBe(false);
    expect(shouldNoticeService('zinc')).toBe(true);
    expect(shouldNoticeService('zinc')).toBe(false);
    expect(serviceNoticed('zinc')).toBe(true);
    // Per service, not globally.
    expect(shouldNoticeService('nova')).toBe(true);
  });

  it('keeps an elevated-service authorisation per service and out of storage', () => {
    expect(elevatedAuthorized('zinc')).toBe(false);
    authorizeElevated('zinc');
    expect(elevatedAuthorized('zinc')).toBe(true);
    expect(elevatedAuthorized('orbit')).toBe(false);
    // Session-scoped: closing the app forgets it.
    resetContentLanguageSession();
    expect(elevatedAuthorized('zinc')).toBe(false);
  });
});

/* ── Locale formatting ───────────────────────────────────────────────── */

describe('formatting follows the language setting', () => {
  it('derives the locale from the one setting the user made', () => {
    setLanguage('en');
    expect(localeTag()).toBe('en-US');
    setLanguage('es');
    expect(localeTag()).toBe('es-ES');
  });

  it('formats a date in the user’s locale, not in a hardcoded one', () => {
    const ts = Date.UTC(2026, 2, 27, 12) / 1000; // seconds, as UADP sends them
    setLanguage('en');
    const en = formatDate(ts, { month: 'long', day: 'numeric' });
    setLanguage('es');
    const es = formatDate(ts, { month: 'long', day: 'numeric' });
    expect(en).toContain('March');
    expect(es).toContain('marzo');
    expect(en).not.toBe(es);
  });

  it('accepts seconds, milliseconds and Date, and refuses nonsense', () => {
    expect(toDate(1790380800)?.getUTCFullYear()).toBe(2026);
    expect(toDate(1790380800000)?.getUTCFullYear()).toBe(2026);
    expect(toDate(new Date(0))?.getTime()).toBe(0);
    expect(toDate(null)).toBeNull();
    expect(toDate('not a date')).toBeNull();
    expect(formatDate(undefined)).toBe('');
  });

  it('separates numbers the way the user’s locale does', () => {
    setLanguage('en');
    expect(formatNumber(1234567.5, { minimumFractionDigits: 2 })).toBe('1,234,567.50');
    setLanguage('es');
    expect(formatNumber(1234567.5, { minimumFractionDigits: 2 })).toBe('1.234.567,50');
  });

  it('never invents a currency the service did not send', () => {
    setLanguage('en');
    expect(formatMoney(1200, 'USD')).toContain('$1,200.00');
    expect(formatMoney(1200, 'EUR')).toContain('€');
    // No currency in the data → no symbol in the UI.
    const bare = formatMoney(1200, null);
    expect(bare).toBe('1,200.00');
    expect(bare).not.toContain('$');
  });
});

/* ── The IPC contract ────────────────────────────────────────────────── */

describe('the language preference that goes out', () => {
  it('sends the user’s tag and the mode, in that shape', async () => {
    setLanguage('es');
    const { contentLanguageRequest } = await import('./content-language');
    expect(contentLanguageRequest('always')).toEqual({ tags: ['es'], translate: 'always' });
  });

  it('passes the language to fetch_url so scraping is not pinned to en-US', async () => {
    const invoke = vi.fn().mockResolvedValue('<html></html>');
    vi.doMock('@tauri-apps/api/core', () => ({ invoke }));
    vi.resetModules();
    // Fresh module graph, so the language has to be set on the fresh store —
    // the signal above belongs to the instance this test replaced.
    const freshStore = await import('../store/language');
    const { fetchUrlInUserLanguage } = await import('./content-language');
    freshStore.setLanguage('es');
    await fetchUrlInUserLanguage('https://example.com');
    expect(invoke).toHaveBeenCalledWith('fetch_url', {
      url: 'https://example.com',
      language: 'es',
    });
    vi.doUnmock('@tauri-apps/api/core');
    vi.resetModules();
  });
});
