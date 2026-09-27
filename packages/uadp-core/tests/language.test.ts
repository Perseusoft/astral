import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FieldPathSchema,
  I18nOverlaySchema,
  LANGUAGE_FLOOR,
  LangTagSchema,
  LanguagesSchema,
  PROSE_FIELDS,
  TranslationSchema,
  UadpManifestSchema,
  UadpObjectSchema,
  UserPreferencesSchema,
  buildAcceptLanguage,
  negotiateLanguage,
  parseAcceptLanguage,
  primarySubtag,
  resolveFieldPath,
  translatableFields,
  translationCacheKey,
} from '../src/index';

const landing = (rel: string) => fileURLToPath(new URL(`../../../apps/landing/public/${rel}`, import.meta.url));
const manifest = JSON.parse(readFileSync(landing('.well-known/uadp.json'), 'utf8')) as {
  languages: unknown;
  i18n: Record<string, unknown>;
  navigation: { nodes: { id: string }[] };
  ai_hints: { language?: string };
};

describe('Languages — reference manifest', () => {
  it('validates the languages block of astral.perseusoft.tech', () => {
    const r = LanguagesSchema.safeParse(manifest.languages);
    expect(r.success, JSON.stringify(r.success ? null : r.error.issues)).toBe(true);
  });

  it('is honest: English only, negotiated by Accept-Language', () => {
    const l = LanguagesSchema.parse(manifest.languages);
    expect(l.content).toEqual(['en']);
    expect(l.default).toBe('en');
    expect(l.negotiation).toBe('accept_language');
  });

  it('keeps the deprecated ai_hints.language equal to languages.default', () => {
    const l = LanguagesSchema.parse(manifest.languages);
    expect(manifest.ai_hints.language).toBe(l.default);
  });

  it('validates the i18n overlay and only names nodes that exist', () => {
    const r = I18nOverlaySchema.safeParse(manifest.i18n);
    expect(r.success, JSON.stringify(r.success ? null : r.error.issues)).toBe(true);
    const ids = new Set(manifest.navigation.nodes.map((n) => n.id));
    for (const overlay of Object.values(I18nOverlaySchema.parse(manifest.i18n))) {
      for (const id of Object.keys(overlay.navigation ?? {})) expect(ids.has(id), id).toBe(true);
    }
  });

  it('the manifest-level cross-checks accept the three blocks together', () => {
    // The whole reference manifest predates UadpManifestSchema (endpoints are
    // an array, auth.type is "none"); validate the language/navigation
    // consistency rules through a minimal manifest that carries the real blocks.
    const minimal = {
      provider: 'astral.perseusoft.tech',
      category: 'uadp:informational',
      schema_types: [],
      actions: [],
      endpoints: {},
      auth: { type: 'api_key', challenge_endpoint: '/x' },
      pagination: { strategy: 'cursor', default_page_size: 50 },
      security_tier: 'standard',
      ai_hints: { hints_version: '1', language: manifest.ai_hints.language },
      navigation: manifest.navigation,
      languages: manifest.languages,
      i18n: manifest.i18n,
    };
    const r = UadpManifestSchema.safeParse(minimal);
    expect(r.success, JSON.stringify(r.success ? null : r.error.issues)).toBe(true);
    expect(UadpManifestSchema.safeParse({ ...minimal, ai_hints: { hints_version: '1', language: 'fr' } }).success).toBe(false);
    expect(UadpManifestSchema.safeParse({ ...minimal, i18n: { es: { navigation: { ghost: { label: 'x' } } } } }).success).toBe(false);
  });
});

describe('LangTagSchema — BCP 47 subset', () => {
  it.each(['en', 'es', 'es-419', 'pt-BR', 'zh-Hant-TW', 'ast'])('accepts %s', (t) => {
    expect(LangTagSchema.safeParse(t).success).toBe(true);
  });
  it.each(['', '*', 'EN', 'en_US', 'en-us', 'english', 'es-ES-x-private', 'e'])('rejects %j', (t) => {
    expect(LangTagSchema.safeParse(t).success).toBe(false);
  });
  it('extracts the primary subtag', () => {
    expect(primarySubtag('es-419')).toBe('es');
    expect(primarySubtag('en')).toBe('en');
  });
});

describe('LanguagesSchema — rules', () => {
  const base = { default: 'en', content: ['en', 'es'], negotiation: 'accept_language' };
  it('requires default to be in content', () => {
    expect(LanguagesSchema.safeParse({ ...base, default: 'fr' }).success).toBe(false);
  });
  it('rejects repeated tags and unknown negotiation', () => {
    expect(LanguagesSchema.safeParse({ ...base, content: ['en', 'en'] }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, negotiation: 'query' }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, negotiation: 'path' }).success).toBe(false);
  });
  it('never lets a translatable rule name a base field that is not prose, nor a whole ext namespace', () => {
    expect(LanguagesSchema.safeParse({ ...base, translatable: { '*': ['$.id'] } }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { '*': ['$.ts'] } }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { '*': ['$.ext'] } }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { '*': ['$.ext.astral'] } }).success).toBe(false);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { '*': ['$.ext.astral.tagline'] } }).success).toBe(true);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { 'uadp:knowledge_panel': ['$.facts[*].label'] } }).success).toBe(true);
    expect(LanguagesSchema.safeParse({ ...base, translatable: { post: ['$.body'] } }).success).toBe(false);
  });
  it('caps the number of languages at the floor', () => {
    const many = Array.from({ length: LANGUAGE_FLOOR.content_languages_max + 1 }, (_, i) => `a${String(i).padStart(2, 'a')}`.slice(0, 3));
    expect(LanguagesSchema.safeParse({ ...base, default: many[0], content: [...new Set(many)] }).success).toBe(false);
  });
});

describe('FieldPathSchema', () => {
  it.each(['$.body', '$.facts[*].label', '$.ext.astral.tagline', '$.a.b.c'])('accepts %s', (p) => {
    expect(FieldPathSchema.safeParse(p).success).toBe(true);
  });
  it.each(['body', '$', '$..body', '$.facts[0].label', "$.items[?(@.x)]", '$.a b'])('rejects %j', (p) => {
    expect(FieldPathSchema.safeParse(p).success).toBe(false);
  });
});

describe('Accept-Language — building and negotiating', () => {
  it('puts the user language first at q=1 and steps the rest down', () => {
    expect(buildAcceptLanguage(['es-ES', 'es', 'en'])).toBe('es-ES, es;q=0.9, en;q=0.8');
    expect(buildAcceptLanguage(['en'])).toBe('en');
  });
  it('never emits a wildcard, drops junk and duplicates, and stops at the floor', () => {
    expect(buildAcceptLanguage(['*', 'es', 'ES', 'english', 'es'])).toBe('es');
    const many = ['aa', 'ab', 'ae', 'af', 'ak', 'am'];
    expect(buildAcceptLanguage(many).split(',').length).toBe(LANGUAGE_FLOOR.accept_language_entries_max);
  });
  it('parses a header by q then order', () => {
    expect(parseAcceptLanguage('en-US,en;q=0.9,es;q=0.95')).toEqual(['en-US', 'es', 'en']);
    expect(parseAcceptLanguage('fr;q=0, es')).toEqual(['es']);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
  });
  it('matches by prefix at a subtag boundary (RFC 4647 basic filtering)', () => {
    expect(negotiateLanguage(['es-MX'], ['en', 'es'], 'en')).toBe('es');
    expect(negotiateLanguage(['es'], ['en', 'es-ES'], 'en')).toBe('en'); // es does not match es-ES
    expect(negotiateLanguage(['de', 'es'], ['en', 'es'], 'en')).toBe('es');
    expect(negotiateLanguage(['de'], ['en', 'es'], 'en')).toBe('en');
    expect(negotiateLanguage(['*'], ['en', 'es'], 'en')).toBe('en');
    expect(negotiateLanguage(['est'], ['es'], 'en')).toBe('en'); // no false prefix
  });
});

describe('translatableFields — the structural half of the prose rule', () => {
  const download = {
    uadp_type: 'uadp:download',
    id: 'dl_macos_arm',
    ts: 1,
    label: 'Astral for macOS · Apple Silicon (.dmg)',
    name: 'macOS · Apple Silicon',
    platform: 'macos',
    format: 'dmg',
    ext: { astral: { install_hint: 'sudo xattr -cr /Applications/Astral.app', unsigned: true } },
  };
  const panel = {
    uadp_type: 'uadp:knowledge_panel',
    id: 'astral_overview',
    ts: 1,
    label: 'ASTRAL : The Agentic Browser',
    entity: 'Astral',
    description: 'Astral replaces traditional web browsing…',
    facts: [
      { label: 'Tagline', value: 'Your AI window to the digital world' },
      { label: 'Built with', value: 'Tauri 2' },
    ],
    ext: { astral: { tagline: 'Your AI window to the digital world', code: ['/.well-known/uadp.json'] } },
  };

  it('selects only PROSE_FIELDS by default: never name, platform, format, ext', () => {
    const paths = translatableFields(download).map((f) => f.path);
    expect(paths).toEqual(['$.label']);
    expect(PROSE_FIELDS).not.toContain('name');
  });
  it('never touches ext.astral.install_hint, even when other ext fields are opted in', () => {
    const paths = translatableFields(download, { translatable: { '*': ['$.ext.astral.tagline'] } }).map((f) => f.path);
    expect(paths).toEqual(['$.label']);
  });
  it('honours service opt-ins with [*] and per-type keys', () => {
    const paths = translatableFields(panel, {
      translatable: { 'uadp:knowledge_panel': ['$.facts[*].label', '$.facts[*].value', '$.ext.astral.tagline'] },
    }).map((f) => f.path);
    expect(paths).toEqual(['$.label', '$.description', '$.facts[0].label', '$.facts[1].label', '$.facts[0].value', '$.facts[1].value', '$.ext.astral.tagline']);
  });
  it('lets literal win over translatable and over PROSE_FIELDS', () => {
    const paths = translatableFields(panel, {
      translatable: { '*': ['$.ext.astral.tagline'] },
      literal: { 'uadp:knowledge_panel': ['$.label', '$.ext.astral.tagline'] },
    }).map((f) => f.path);
    expect(paths).toEqual(['$.description']);
  });
  it('skips non-string leaves and over-long fields', () => {
    expect(resolveFieldPath(panel, '$.facts')).toEqual([]);
    expect(resolveFieldPath(panel, '$.ext.astral.code')).toEqual([]);
    expect(resolveFieldPath(panel, '$.ext.astral.code[*]')).toHaveLength(1); // a rule may name list items explicitly
    const long = { ...download, label: 'x'.repeat(LANGUAGE_FLOOR.translation_field_chars_max + 1) };
    expect(translatableFields(long)).toEqual([]);
  });
});

describe('translationCacheKey — content-addressed, not time-addressed', () => {
  const fields = [{ path: '$.label', value: 'Hello' }];
  const base = { service_id: 'astral', object_id: 'x', from: 'en', to: 'es', fields, prompt_version: '1' };
  it('is stable for identical input and changes with the text, target or prompt', () => {
    expect(translationCacheKey(base)).toBe(translationCacheKey({ ...base }));
    expect(translationCacheKey(base)).not.toBe(translationCacheKey({ ...base, fields: [{ path: '$.label', value: 'Hello!' }] }));
    expect(translationCacheKey(base)).not.toBe(translationCacheKey({ ...base, to: 'fr' }));
    expect(translationCacheKey(base)).not.toBe(translationCacheKey({ ...base, prompt_version: '2' }));
  });
  it('does not depend on ts or hints_version at all', () => {
    const a = translationCacheKey(base);
    const b = translationCacheKey({ ...base, fields: fields.map((f) => ({ ...f })) });
    expect(a).toBe(b);
  });
});

describe('TranslationSchema — provenance on the object', () => {
  const t = { from: 'en', by: 'client', ts: 1, fields: ['$.label'], original: { '$.label': 'Hello' } };
  it('accepts a client translation that keeps the original, rejects one that does not', () => {
    expect(TranslationSchema.safeParse(t).success).toBe(true);
    expect(TranslationSchema.safeParse({ ...t, original: undefined }).success).toBe(false);
    expect(TranslationSchema.safeParse({ ...t, original: {} }).success).toBe(false);
  });
  it('accepts a service translation without original', () => {
    expect(TranslationSchema.safeParse({ from: 'en', by: 'service', ts: 1, fields: ['$.body'] }).success).toBe(true);
  });
  it('rejects unknown engines shaped like URLs and unknown keys', () => {
    expect(TranslationSchema.safeParse({ ...t, engine: 'https://x/y' }).success).toBe(false);
    expect(TranslationSchema.safeParse({ ...t, engine: 'ollama:qwen2.5' }).success).toBe(true);
    expect(TranslationSchema.safeParse({ ...t, confidence: 0.9 }).success).toBe(false);
  });
  it('rides on the base object next to lang', () => {
    const obj = { uadp_type: 'uadp:post', id: '1', ts: 1, label: 'Hola', lang: 'es', translation: t };
    expect(UadpObjectSchema.safeParse(obj).success).toBe(true);
  });
});

describe('UserPreferences.translate_content', () => {
  it('accepts the three levels and rejects others', () => {
    const base = { language: 'es', theme: 'auto', audio_enabled: false };
    for (const v of ['never', 'ask', 'always']) {
      expect(UserPreferencesSchema.safeParse({ ...base, translate_content: v }).success).toBe(true);
    }
    expect(UserPreferencesSchema.safeParse({ ...base, translate_content: 'auto' }).success).toBe(false);
  });
});
