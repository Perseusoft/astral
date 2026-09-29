import { z } from 'zod';

// ---------------------------------------------------------------------------
// Content language — which languages a service serves, how a client asks for
// one, and what travels back so the answer can never be silently mislabelled
// (UADP_Flexibility.md §19)
//
// Negotiation is HTTP's own: the client sends `Accept-Language`, the service
// answers with `Content-Language` and `Vary: Accept-Language`. Nothing here
// invents a query parameter. What this module adds is the part HTTP does not
// carry: the manifest's declaration of what exists, the object-level `lang`
// that survives once the JSON has left the HTTP response, the provenance of a
// machine translation, and the closed rule for which fields a translator may
// touch. Every object is `.strict()`; `$comment` is the one tolerated extra.
// ---------------------------------------------------------------------------

/** Build a closed object: declared keys plus an optional `$comment`, nothing else. */
function closed<T extends z.ZodRawShape>(shape: T) {
  return z.object({ $comment: z.string().optional(), ...shape }).strict();
}

// ---------------------------------------------------------------------------
// Language tags — a BCP 47 subset
// ---------------------------------------------------------------------------

/**
 * `language[-Script][-REGION]`: `en`, `es`, `es-419`, `pt-BR`, `zh-Hant-TW`.
 * Lower-case language, title-case script, upper-case region or three-digit
 * area. No extensions, no private use, no wildcard: `*` is a request, never a
 * declaration, and the client never sends it (§19.2).
 */
export const LangTagSchema = z
  .string()
  .regex(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/, 'expected a BCP 47 tag like es, es-419 or pt-BR');

export type LangTag = z.infer<typeof LangTagSchema>;

/** Primary language subtag: `es-419` → `es`. */
export function primarySubtag(tag: string): string {
  return tag.split('-')[0]!.toLowerCase();
}

// ---------------------------------------------------------------------------
// Field paths — the JSONPath subset a translation rule may name
// ---------------------------------------------------------------------------

/**
 * `$.field`, `$.a.b`, `$.list[*].field`, `$.ext.slug.field`. Dot segments and
 * `[*]` only: no filters, no functions, no recursive descent. A rule names
 * where prose lives; it never computes.
 */
export const FieldPathSchema = z
  .string()
  .max(128)
  .regex(/^\$(\.[A-Za-z_][A-Za-z0-9_]*(\[\*\])?)+$/, 'expected a path like $.body or $.facts[*].label');

export type FieldPath = z.infer<typeof FieldPathSchema>;

/** Base fields a translation rule can never name. `label` is the one base field that is prose. */
export const UNTRANSLATABLE_BASE_FIELDS = ['id', 'ts', 'uadp_type', 'uadp_version', 'ext', 'lang', 'links', 'translation'] as const;

function pathRoot(path: string): string {
  return path.slice(2).split(/[.[]/)[0]!;
}

// ---------------------------------------------------------------------------
// LANGUAGE_FLOOR — the numbers the spec fixes and every client enforces
//
// Normative (UADP_Flexibility.md §19.9). A client MAY be stricter (fewer tags,
// smaller batches); it MUST NOT be looser.
// ---------------------------------------------------------------------------

export const LANGUAGE_FLOOR = {
  /** Most languages a manifest may declare in `languages.content`. */
  content_languages_max: 32,
  /** Most tags a client puts in one `Accept-Language` header. */
  accept_language_entries_max: 4,
  /** Most field paths one `translatable` / `literal` entry may list. */
  translatable_paths_max: 64,
  /** Most objects a client sends to a translator in one call. */
  translation_batch_objects_max: 20,
  /** Most input characters (all prose fields of the batch) in one translator call. */
  translation_batch_chars_max: 16000,
  /** A single field longer than this is never machine-translated; it is shown in its source language, labelled. */
  translation_field_chars_max: 8000,
  /** Most cached translations a client keeps per profile (LRU beyond this). */
  translation_cache_entries_max: 2000,
} as const;

export type LanguageFloor = typeof LANGUAGE_FLOOR;

// ---------------------------------------------------------------------------
// Prose roles — which base / registry fields are translatable by default
// ---------------------------------------------------------------------------

/**
 * Top-level keys that hold human prose on any UADP object. These, and only
 * these, are translatable without a service saying so. Everything else —
 * identifiers, numbers, URLs, code, `name` (a product or download name is a
 * proper noun), nested objects and the whole of `ext` — is literal unless the
 * manifest's `languages.translatable` names it (§19.6).
 */
export const PROSE_FIELDS = [
  'label',
  'title',
  'subtitle',
  'heading',
  'body',
  'body_md',
  'description',
  'summary',
  'snippet',
  'caption',
] as const;

export type ProseField = (typeof PROSE_FIELDS)[number];

// ---------------------------------------------------------------------------
// Manifest block: `languages`
// ---------------------------------------------------------------------------

/**
 * How a client obtains a language. One value in 1.0, and it is HTTP's own.
 * Declared explicitly so that a future mechanism cannot be assumed by omission.
 */
export const NegotiationSchema = z.enum(['accept_language']);

export type Negotiation = z.infer<typeof NegotiationSchema>;

/** `uadp:type` or `*` (every type) → field paths. */
export const FieldPathsByTypeSchema = z.record(
  z.string().regex(/^(uadp:[a-z_]+|\*)$/, 'key must be a uadp:type or *'),
  z.array(FieldPathSchema).min(1).max(LANGUAGE_FLOOR.translatable_paths_max),
);

export type FieldPathsByType = z.infer<typeof FieldPathsByTypeSchema>;

/**
 * The manifest's declaration of language, at the top level of
 * /.well-known/uadp.json. Replaces `ai_hints.language` (single value, which
 * conflated "what the content is in" with "what the agent should reply in").
 */
export const LanguagesSchema = closed({
  /** Served when `Accept-Language` is absent or matches nothing. Must be in `content`. */
  default: LangTagSchema,
  /** Every language the service can serve content in. A tag here is a promise for at least one endpoint, not for all. */
  content: z.array(LangTagSchema).min(1).max(LANGUAGE_FLOOR.content_languages_max),
  negotiation: NegotiationSchema,
  /** Paths, per type, that hold prose beyond PROSE_FIELDS — typically inside `ext`. Opt-in. */
  translatable: FieldPathsByTypeSchema.optional(),
  /** Paths, per type, that look like prose but are literal (a `body` that is a shell command). Opt-out; wins over `translatable`. */
  literal: FieldPathsByTypeSchema.optional(),
}).superRefine((l, ctx) => {
  if (!l.content.includes(l.default)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['default'], message: 'default must be listed in content' });
  }
  if (new Set(l.content).size !== l.content.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['content'], message: 'content must not repeat a tag' });
  }
  for (const [type, paths] of Object.entries(l.translatable ?? {})) {
    for (const p of paths) {
      if ((UNTRANSLATABLE_BASE_FIELDS as readonly string[]).includes(pathRoot(p)) && !p.startsWith('$.ext.')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['translatable', type],
          message: `${p} names a base field that is never prose`,
        });
      }
      if (p === '$.ext' || /^\$\.ext(\[\*\])?$/.test(p) || /^\$\.ext\.[A-Za-z0-9_]+$/.test(p)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['translatable', type],
          message: `${p} would open a whole extension namespace; name the field`,
        });
      }
    }
  }
});

export type Languages = z.infer<typeof LanguagesSchema>;

// ---------------------------------------------------------------------------
// Manifest block: `i18n` — translated user-facing manifest strings
// ---------------------------------------------------------------------------

const SlugSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_.-]*$/);

/**
 * Per-node overlay. The lengths are literals because `navigation.ts` imports
 * this module and so cannot be imported back; they mirror `NAVIGATION_FLOOR`
 * (`label_chars_max` 120, `short_label_chars_max` 32, `description_chars_max`
 * 300) and a test in `navigation.test.ts` holds them equal.
 */
const I18nNodeSchema = closed({
  label: z.string().min(1).max(120).optional(),
  /** The node's menu word (§21.2), translated. Left out when the word is the same in this language. */
  short_label: z.string().min(1).max(32).optional(),
  description: z.string().min(1).max(300).optional(),
  /** section id → translated section label */
  sections: z.record(SlugSchema, z.string().min(1).max(120)).optional(),
});

/**
 * One language's overlay. Only strings a USER reads are here: what the agent
 * reads (persona, key_concepts, safety_rules, user_goals, focus_when) stays in
 * the manifest's own language — a model reads it in any language, and two
 * copies of a safety rule are two chances for them to disagree.
 */
export const I18nOverlayLangSchema = closed({
  service_name: z.string().min(1).max(120).optional(),
  /** navigation node id → translated label / short_label / description / section labels */
  navigation: z.record(z.string().min(1).max(64), I18nNodeSchema).optional(),
  empty_state: closed({
    message: z.string().min(1).max(300).optional(),
    action: z.string().min(1).max(300).optional(),
  }).optional(),
  /** rendering.actions[].id → translated button label */
  actions: z.record(SlugSchema, closed({ label: z.string().min(1).max(60) })).optional(),
  /** rendering.detail.fields[].label (source text) → translated label */
  detail_fields: z.record(z.string().min(1).max(60), z.string().min(1).max(60)).optional(),
});

export type I18nOverlayLang = z.infer<typeof I18nOverlayLangSchema>;

/**
 * language tag → overlay. `$comment` is tolerated at this level too (this
 * repo's manifests annotate every block) and is dropped from the parsed value:
 * a comment is not a language.
 */
export const I18nOverlaySchema = z.preprocess(
  (v) => {
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && '$comment' in v) {
      const { $comment: _comment, ...rest } = v as Record<string, unknown>;
      return rest;
    }
    return v;
  },
  z.record(LangTagSchema, I18nOverlayLangSchema),
);

export type I18nOverlay = z.infer<typeof I18nOverlaySchema>;

// ---------------------------------------------------------------------------
// Object-level provenance: `translation`
// ---------------------------------------------------------------------------

/**
 * Who put the prose of this object into its current `lang`. Absent means the
 * service authored it. A service MAY emit `by: "service"` when it machine-
 * translates upstream content; a service MUST NOT emit `by: "client"` — that
 * value is set by the client, after it translated, and stripped on ingest if
 * a service sends it (§19.7).
 */
export const TranslationSchema = closed({
  /** Language the prose was translated FROM. */
  from: LangTagSchema,
  by: z.enum(['service', 'client']),
  /** Plain name of the engine or model, for the label. Informational; never a URL. */
  engine: z
    .string()
    .min(1)
    .max(64)
    .regex(/^(?!.*:\/\/)[A-Za-z0-9][A-Za-z0-9 ._:/-]*$/, 'engine is a plain name like ollama:qwen2.5, not a URL')
    .optional(),
  /** Unix seconds when the translation was produced. */
  ts: z.number().int().nonnegative(),
  /** Paths that were translated; everything else on the object is the service's own text. */
  fields: z.array(FieldPathSchema).min(1).max(LANGUAGE_FLOOR.translatable_paths_max),
  /** Concrete path (`$.facts[2].label`) → source text. Required when `by: "client"`, so "show original" is always possible. */
  original: z.record(z.string().regex(/^\$(\.[A-Za-z_][A-Za-z0-9_]*(\[[0-9]+\])?)+$/), z.string()).optional(),
}).superRefine((t, ctx) => {
  if (t.by === 'client' && (t.original === undefined || Object.keys(t.original).length === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['original'], message: 'a client translation must keep the original text' });
  }
});

export type Translation = z.infer<typeof TranslationSchema>;

// ---------------------------------------------------------------------------
// Negotiation helpers — the same rule on both ends
// ---------------------------------------------------------------------------

/**
 * Build the `Accept-Language` value a client sends. First tag is the user's
 * language at q=1; each further tag steps down by 0.1. Capped at the floor.
 * Never emits `*`. Duplicates (after case folding) are dropped.
 *
 * `declared` is the service's `languages.content`, when the client has the
 * manifest. Passing it adds the declared VARIANTS of the user's own tags, right
 * behind each tag, because matching does not widen on its own in either
 * direction: a user asking for `es` against a service that only declares
 * `es-ES` gets no match, and so does a user asking for `es-ES` against a
 * service that declares `es`. One is closed by narrowing (`es` →
 * `es, es-ES;q=0.9`), the other by truncating (`es-ES` →
 * `es-ES, es;q=0.9`). Both are the same language and the user should get it.
 *
 * Only variants of tags the user actually sent are added — never another
 * language the service happens to serve. `en;q=0.5` sent on behalf of a Spanish
 * speaker who never said they read English biases the answer (§19.2).
 *
 * The q values are produced from integers (`10 - n` → `0.9`), not from
 * `1 - n * 0.1`, so no float ever reaches the header.
 */
export function buildAcceptLanguage(tags: readonly string[], declared?: readonly string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];

  const push = (tag: string): boolean => {
    const key = tag.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    out.push(out.length === 0 ? tag : `${tag};q=0.${10 - out.length}`);
    return out.length < LANGUAGE_FLOOR.accept_language_entries_max;
  };

  /** Declared tags that are the same language as `tag`, one subtag apart either way. */
  const variantsOf = (tag: string): string[] => {
    const low = tag.toLowerCase();
    return (declared ?? []).filter((d) => {
      const dl = d.toLowerCase();
      return dl !== low && (dl.startsWith(low + '-') || low.startsWith(dl + '-'));
    });
  };

  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag || tag === '*' || !LangTagSchema.safeParse(tag).success) continue;
    if (!push(tag)) return out.join(', ');
    for (const variant of variantsOf(tag)) {
      if (!LangTagSchema.safeParse(variant).success) continue;
      if (!push(variant)) return out.join(', ');
    }
  }
  return out.join(', ');
}

/** Parse an `Accept-Language` header into tags ordered by preference (q desc, then order). */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tagRaw, ...params] = part.split(';');
      const tag = (tagRaw ?? '').trim();
      let q = 1;
      for (const p of params) {
        const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
        if (m) q = Number.parseFloat(m[1]!);
      }
      return { tag, q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((e) => e.tag.length > 0 && e.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((e) => e.tag);
}

/**
 * RFC 4647 basic filtering: a requested tag matches an available tag when they
 * are equal, or when the available tag is a prefix of the requested one at a
 * subtag boundary (`es-MX` requested, `es` available → `es`). The first
 * requested tag that matches wins; nothing matches → `fallback`.
 */
export function negotiateLanguage(requested: readonly string[], available: readonly string[], fallback: string): string {
  const avail = available.map((a) => ({ raw: a, low: a.toLowerCase() }));
  for (const r of requested) {
    if (r === '*') continue;
    const low = r.toLowerCase();
    const exact = avail.find((a) => a.low === low);
    if (exact) return exact.raw;
    const prefix = avail.find((a) => low.startsWith(a.low + '-'));
    if (prefix) return prefix.raw;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Field selection — the executable form of "which fields may be translated"
// ---------------------------------------------------------------------------

export interface ResolvedField {
  /** Concrete path, e.g. `$.facts[2].label`. */
  path: string;
  value: string;
}

/**
 * Resolve one rule path against an object into concrete string fields.
 * Non-string leaves are skipped: a rule that lands on a number or an object
 * selects nothing, by design.
 */
export function resolveFieldPath(obj: unknown, path: string): ResolvedField[] {
  if (!FieldPathSchema.safeParse(path).success) return [];
  const segments = path.slice(2).split('.').map((s) => {
    const star = s.endsWith('[*]');
    return { key: star ? s.slice(0, -3) : s, star };
  });
  const out: ResolvedField[] = [];
  const walk = (node: unknown, i: number, concrete: string): void => {
    if (i === segments.length) {
      if (typeof node === 'string') out.push({ path: concrete, value: node });
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const seg = segments[i]!;
    const child = (node as Record<string, unknown>)[seg.key];
    if (child === undefined) return;
    if (seg.star) {
      if (!Array.isArray(child)) return;
      child.forEach((item, idx) => walk(item, i + 1, `${concrete}.${seg.key}[${idx}]`));
    } else {
      walk(child, i + 1, `${concrete}.${seg.key}`);
    }
  };
  walk(obj, 0, '$');
  return out;
}

/**
 * Every field of `obj` a translator may touch, given the manifest's
 * `languages` block (or none). PROSE_FIELDS at the top level, plus the
 * service's `translatable` for this type and for `*`, minus its `literal`.
 * `ext` is never selected unless a rule names a field inside it. Fields
 * longer than the floor are dropped: they render in source, labelled.
 */
export function translatableFields(
  obj: { uadp_type?: string } & Record<string, unknown>,
  languages?: Pick<Languages, 'translatable' | 'literal'> | null,
): ResolvedField[] {
  const type = typeof obj.uadp_type === 'string' ? obj.uadp_type : '';
  const rules = (table: FieldPathsByType | undefined): string[] => [
    ...(table?.['*'] ?? []),
    ...(type ? (table?.[type] ?? []) : []),
  ];
  const literal = new Set<string>();
  for (const p of rules(languages?.literal)) for (const r of resolveFieldPath(obj, p)) literal.add(r.path);

  const byPath = new Map<string, ResolvedField>();
  for (const key of PROSE_FIELDS) {
    for (const r of resolveFieldPath(obj, `$.${key}`)) byPath.set(r.path, r);
  }
  for (const p of rules(languages?.translatable)) for (const r of resolveFieldPath(obj, p)) byPath.set(r.path, r);

  return [...byPath.values()].filter(
    (r) => !literal.has(r.path) && r.value.length > 0 && r.value.length <= LANGUAGE_FLOOR.translation_field_chars_max,
  );
}

/**
 * Cache key for a machine translation: the exact translator input, the target,
 * and the prompt generation. Not `ts` (an event time, not a content version)
 * and not `hints_version` (the manifest's, not the content's). Same text in,
 * same key; any change to the text is a new key by construction.
 */
export function translationCacheKey(input: {
  service_id: string;
  object_id: string;
  from: string;
  to: string;
  fields: readonly ResolvedField[];
  prompt_version: string;
}): string {
  const body = input.fields.map((f) => `${f.path}\u0000${f.value}`).join('\u0001');
  return [input.service_id, input.object_id, input.from, input.to, input.prompt_version, fnv1a64(body)].join('|');
}

/** 64-bit FNV-1a as hex, for a stable, dependency-free content fingerprint. */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = new TextEncoder().encode(text);
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
