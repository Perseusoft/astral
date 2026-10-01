import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  I18nOverlaySchema,
  LanguagesSchema,
  LinkSchema,
  NAVIGATION_FLOOR,
  NavigationNodeSchema,
  NavigationSchema,
  PrimaryEntrySchema,
  ServiceThemeSchema,
  TranslationSchema,
  UadpManifestSchema,
  closed,
  ignoredKeyPath,
  lintBlock,
  readBlock,
  type IgnoredKey,
} from '../src/index';

// ---------------------------------------------------------------------------
// The regression these tests exist to prevent happened twice: `short_label`
// (v3.4) and `emphasis` (v3.5) were each added to a closed object, and each
// time a client at the previous schema lost the WHOLE navigation block to the
// one key it had not seen. The property that must hold, for the next addition
// and not just for those two, is:
//
//   a document carrying a key a client has never seen still yields a usable
//   block, equal to the block without that key, and the client can say what
//   it ignored — while a publisher linting the same document is told, loudly,
//   that the key is not in the vocabulary.
//
// No test below names a key the vocabulary has. They inject keys that no
// vocabulary will ever have, at EVERY closed object of a real document, and
// hold the property there. A test naming `emphasis` would pass forever while
// the property quietly broke for `whatever_comes_next`.
// ---------------------------------------------------------------------------

const landing = (rel: string) => fileURLToPath(new URL(`../../../apps/landing/public/${rel}`, import.meta.url));
const manifest = JSON.parse(readFileSync(landing('.well-known/uadp.json'), 'utf8')) as {
  navigation: { nodes: Record<string, unknown>[]; primary: Record<string, unknown>[] };
  languages: unknown;
  i18n: unknown;
  ai_hints: { rendering: { theme: unknown } };
};

/** A key no vocabulary will ever name. The number keeps every injected key distinct. */
const MARK = 'zz_not_in_any_vocabulary';

/**
 * What a future field might hold, including things a renderer must never
 * see: a URL, CSS, a script-shaped string, nested structure. If any of these
 * reaches `data`, tolerance has become a smuggling route.
 */
const FUTURE_VALUES: unknown[] = [
  'a word',
  7,
  true,
  null,
  { url: 'https://evil.example/x.css', css: '* { display: none }' },
  ['javascript:alert(1)'],
  { nested: { deeper: [1, 2, { more: 'still' }] } },
];

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Peel the wrappers Zod puts around a schema (`superRefine`, `preprocess`, `.optional()`, …). */
function unwrap(s: z.ZodTypeAny): z.ZodTypeAny {
  const d = s._def as { typeName: string; schema?: z.ZodTypeAny; innerType?: z.ZodTypeAny; type?: z.ZodTypeAny; getter?: () => z.ZodTypeAny };
  switch (d.typeName) {
    case 'ZodEffects':
      return unwrap(d.schema!);
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
    case 'ZodReadonly':
      return unwrap(d.innerType!);
    case 'ZodBranded':
      return unwrap(d.type!);
    case 'ZodLazy':
      return unwrap(d.getter!());
    default:
      return s;
  }
}

/**
 * Walk a schema and a document together and call `visit` at every OBJECT the
 * vocabulary defines that the document actually has. Records are walked
 * through but not visited: a record's keys are data (a language tag, a node
 * id), and a key added to one is not "a new field", it is a new entry.
 * Throws on a schema kind it does not know, so that a vocabulary that grows a
 * new shape grows this walker with it rather than being silently skipped.
 */
function eachObject(
  schema: z.ZodTypeAny,
  doc: unknown,
  path: (string | number)[],
  visit: (obj: Record<string, unknown>, path: (string | number)[], schema: z.AnyZodObject) => void,
): void {
  const s = unwrap(schema);
  const d = s._def as {
    typeName: string;
    type?: z.ZodTypeAny;
    valueType?: z.ZodTypeAny;
    items?: z.ZodTypeAny[];
    options?: z.ZodTypeAny[];
  };
  switch (d.typeName) {
    case 'ZodObject': {
      if (!isPlainObject(doc)) return;
      const obj = s as z.AnyZodObject;
      visit(doc, path, obj);
      for (const [k, child] of Object.entries(obj.shape as Record<string, z.ZodTypeAny>)) {
        if (k in doc) eachObject(child, doc[k], [...path, k], visit);
      }
      return;
    }
    case 'ZodArray':
      if (!Array.isArray(doc)) return;
      doc.forEach((item, i) => eachObject(d.type!, item, [...path, i], visit));
      return;
    case 'ZodRecord':
      if (!isPlainObject(doc)) return;
      for (const [k, v] of Object.entries(doc)) eachObject(d.valueType!, v, [...path, k], visit);
      return;
    case 'ZodTuple':
      if (!Array.isArray(doc)) return;
      d.items!.forEach((item, i) => eachObject(item, doc[i], [...path, i], visit));
      return;
    case 'ZodUnion': {
      const opt = d.options!.find((o) => o.safeParse(doc).success) ?? d.options![0]!;
      eachObject(opt, doc, path, visit);
      return;
    }
    case 'ZodString':
    case 'ZodNumber':
    case 'ZodBoolean':
    case 'ZodEnum':
    case 'ZodLiteral':
      return;
    default:
      throw new Error(`eachObject does not know ${d.typeName} at ${path.join('.') || '<root>'}; teach it`);
  }
}

/** Every object schema reachable from `schema`, whether or not a document would exercise it. */
function objectSchemas(schema: z.ZodTypeAny, path: string, out: { path: string; schema: z.AnyZodObject }[] = []) {
  const s = unwrap(schema);
  const d = s._def as { typeName: string; type?: z.ZodTypeAny; valueType?: z.ZodTypeAny; items?: z.ZodTypeAny[]; options?: z.ZodTypeAny[] };
  switch (d.typeName) {
    case 'ZodObject': {
      const obj = s as z.AnyZodObject;
      out.push({ path, schema: obj });
      for (const [k, child] of Object.entries(obj.shape as Record<string, z.ZodTypeAny>)) objectSchemas(child, `${path}.${k}`, out);
      break;
    }
    case 'ZodArray':
      objectSchemas(d.type!, `${path}[]`, out);
      break;
    case 'ZodRecord':
      objectSchemas(d.valueType!, `${path}{}`, out);
      break;
    case 'ZodTuple':
      d.items!.forEach((item, i) => objectSchemas(item, `${path}[${i}]`, out));
      break;
    case 'ZodUnion':
      d.options!.forEach((o, i) => objectSchemas(o, `${path}|${i}`, out));
      break;
    default:
      break;
  }
  return out;
}

/** The document with one never-seen key added to every closed object it has, and the list of what was added. */
function injectEverywhere(schema: z.ZodTypeAny, doc: unknown): { doc: unknown; injected: IgnoredKey[] } {
  const copy = JSON.parse(JSON.stringify(doc)) as unknown;
  const injected: IgnoredKey[] = [];
  let n = 0;
  eachObject(schema, copy, [], (obj, path) => {
    const key = `${MARK}_${n}`;
    obj[key] = FUTURE_VALUES[n % FUTURE_VALUES.length];
    injected.push({ path, key });
    n += 1;
  });
  return { doc: copy, injected };
}

const names = (ks: readonly IgnoredKey[]) => ks.map(ignoredKeyPath).sort();

/** A word no closed list will ever have. Word-shaped, so the report may quote it. */
const WORD = 'zz_not_in_any_list';

/** Every enum-valued field of an object schema, with whether the field is optional. */
function enumFields(obj: z.AnyZodObject): { key: string; optional: boolean }[] {
  const out: { key: string; optional: boolean }[] = [];
  for (const [key, child] of Object.entries(obj.shape as Record<string, z.ZodTypeAny>)) {
    if ((unwrap(child)._def as { typeName: string }).typeName !== 'ZodEnum') continue;
    out.push({ key, optional: child.isOptional() });
  }
  return out;
}

/**
 * The document with a never-named WORD in every closed list the vocabulary
 * has, and — beside it — the same document with those fields simply absent.
 *
 * Two copies from one walk, because "as if absent" is the claim being tested
 * and the only way to test it without naming a field is to build the absent
 * document the same way. `which` picks optional fields or required ones: the
 * two have different right answers (§23.7) and the test says both.
 */
function injectWordsEverywhere(
  schema: z.ZodTypeAny,
  doc: unknown,
  which: 'optional' | 'required',
): { future: unknown; without: unknown; fields: IgnoredKey[] } {
  const future = JSON.parse(JSON.stringify(doc)) as unknown;
  const without = JSON.parse(JSON.stringify(doc)) as unknown;
  const fields: IgnoredKey[] = [];
  eachObject(schema, future, [], (obj, path, objSchema) => {
    for (const { key, optional } of enumFields(objSchema)) {
      if (optional !== (which === 'optional')) continue;
      obj[key] = WORD;
      const twin = at(without, path);
      if (isPlainObject(twin)) delete twin[key];
      fields.push({ path, key, word: WORD });
    }
  });
  return { future, without, fields };
}

/** Walk a path into a document, for the twin above. */
function at(doc: unknown, path: readonly (string | number)[]): unknown {
  let cur: unknown = doc;
  for (const seg of path) {
    if (Array.isArray(cur) && typeof seg === 'number') cur = cur[seg];
    else if (isPlainObject(cur) && typeof seg === 'string') cur = cur[seg];
    else return undefined;
  }
  return cur;
}

const translationDoc = { from: 'en', by: 'client', ts: 1, fields: ['$.body'], original: { '$.body': 'Hello' } };
const linkDoc = { rel: 'alternate', href: '/uadp/v1/page', hreflang: 'es', label: 'Español', $comment: 'why' };

/** The vocabularies, each with a real document: the reference manifest where it has one, a synthetic one where it does not. */
const vocabularies: [string, z.ZodTypeAny, () => unknown][] = [
  ['navigation', NavigationSchema, () => manifest.navigation],
  ['theme', ServiceThemeSchema, () => manifest.ai_hints.rendering.theme],
  ['languages', LanguagesSchema, () => manifest.languages],
  ['i18n', I18nOverlaySchema, () => manifest.i18n],
  ['translation', TranslationSchema, () => translationDoc],
  ['link', LinkSchema, () => linkDoc],
];

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

describe('readBlock — a key the client has never seen degrades to "not yet", never to "nothing declared"', () => {
  it.each(vocabularies)('%s: the block survives a never-seen key at every object, equal to the block without it', (_name, schema, doc) => {
    const clean = readBlock(schema, doc());
    expect(clean.ok, JSON.stringify(clean.ok ? null : clean.issues)).toBe(true);
    if (!clean.ok) return;
    expect(clean.ignored).toEqual([]);

    const { doc: future, injected } = injectEverywhere(schema, doc());
    expect(injected.length, 'the walker found no object to inject into; the fixture is not exercising the vocabulary').toBeGreaterThan(0);

    const r = readBlock(schema, future);
    expect(r.ok, JSON.stringify(r.ok ? null : r.issues)).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual(clean.data);
    expect(names(r.ignored)).toEqual(names(injected));
  });

  it.each(vocabularies)('%s: what was ignored is not in the data and its value is not in the report', (_name, schema, doc) => {
    const { doc: future } = injectEverywhere(schema, doc());
    const r = readBlock(schema, future);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const data = JSON.stringify(r.data);
    expect(data).not.toContain(MARK);
    expect(data).not.toContain('evil.example');
    expect(data).not.toContain('javascript:');
    // The report names keys and places. A value in it would be a second channel out of the document.
    const report = JSON.stringify(r.ignored);
    expect(report).not.toContain('evil.example');
    expect(report).not.toContain('display: none');
    for (const k of r.ignored) expect(Object.keys(k).sort()).toEqual(['key', 'path']);
  });

  it.each(vocabularies)('%s: the same document is refused by lintBlock, and the unknown keys are named apart from everything else', (_name, schema, doc) => {
    expect(lintBlock(schema, doc()).ok).toBe(true);
    const { doc: future, injected } = injectEverywhere(schema, doc());
    const lint = lintBlock(schema, future);
    expect(lint.ok).toBe(false);
    expect(names(lint.unknown)).toEqual(names(injected));
    // Nothing else is wrong with the document: every issue is an unknown key. The lint is loud about exactly one thing.
    expect(lint.issues.every((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  it.each(vocabularies)('%s: the document handed in is not touched', (_name, schema, doc) => {
    const { doc: future } = injectEverywhere(schema, doc());
    const before = JSON.stringify(future);
    readBlock(schema, future);
    expect(JSON.stringify(future)).toBe(before);
  });

  it('a future key inside a block of the whole manifest is ignored at its path, and the manifest is read', () => {
    // The reference manifest's navigation inside the smallest manifest the
    // top-level schema accepts. (The reference manifest itself does not pass
    // `UadpManifestSchema` at the top level — `endpoints` is an array there —
    // which is a fact about that schema, not about this reader.)
    const navigation = JSON.parse(JSON.stringify(manifest.navigation)) as { nodes: Record<string, unknown>[] };
    navigation.nodes[0]![`${MARK}_0`] = 'x';
    const m = {
      provider: 'astral.perseusoft.tech',
      category: 'uadp:informational',
      schema_types: ['uadp:content_section'],
      actions: ['page.get'],
      endpoints: { page: '/uadp/v1/page' },
      auth: { type: 'webauthn', challenge_endpoint: '/uadp/v1/auth/challenge' },
      pagination: { strategy: 'cursor', default_page_size: 20 },
      security_tier: 'standard',
      navigation,
    };
    const r = readBlock(UadpManifestSchema, m);
    expect(r.ok, JSON.stringify(r.ok ? null : r.issues)).toBe(true);
    if (!r.ok) return;
    expect(r.ignored).toEqual([{ path: ['navigation', 'nodes', 0], key: `${MARK}_0` }]);
    expect(r.data.navigation?.nodes).toHaveLength(manifest.navigation.nodes.length);
  });
});

// ---------------------------------------------------------------------------
// The same property, one step in: a WORD the client has never seen
//
// Adding a word to a closed list was the same regression as adding a key — a
// deployed client refused the object for `emphasis: "secondary"` exactly as it
// had refused it for `emphasis` itself — and §23.7 now answers it the same
// way. These tests inject a word NO list will ever have into EVERY closed list
// of a real document; none of them names `emphasis`, `entrance` or `rel`, so
// they go on holding for the sixth `rel` rather than for today's five.
// ---------------------------------------------------------------------------

describe('readBlock — a word the client has never seen', () => {
  // Not every vocabulary has a closed list of each kind — `i18n` has none at
  // all — so the per-vocabulary tests below skip what is not there, and this
  // one holds that the suite is not vacuous: both kinds exist, are found by
  // walking the schemas, and are therefore exercised somewhere above.
  it('the walk finds closed lists of both kinds, so neither case below is empty everywhere', () => {
    const count = (which: 'optional' | 'required') =>
      vocabularies.reduce((n, [, schema, doc]) => n + injectWordsEverywhere(schema, doc(), which).fields.length, 0);
    expect(count('optional')).toBeGreaterThan(0);
    expect(count('required')).toBeGreaterThan(0);
  });

  it.each(vocabularies)('%s: an unknown word on an OPTIONAL field reads exactly as that field being absent', (_name, schema, doc) => {
    const { future, without, fields } = injectWordsEverywhere(schema, doc(), 'optional');
    if (fields.length === 0) return; // this vocabulary has no optional closed list

    const r = readBlock(schema, future);
    expect(r.ok, JSON.stringify(r.ok ? null : r.issues)).toBe(true);
    if (!r.ok) return;

    // The claim, stated as the document that means the same thing: a client
    // that does not know the word reads what a client reads when the publisher
    // said nothing — which is what every optional key's fallback is written for.
    const absent = readBlock(schema, without);
    expect(absent.ok, JSON.stringify(absent.ok ? null : absent.issues)).toBe(true);
    if (!absent.ok) return;
    expect(r.data).toEqual(absent.data);

    expect(names(r.ignored)).toEqual(names(fields));
    expect(JSON.stringify(r.data)).not.toContain(WORD);
  });

  it.each(vocabularies)('%s: an unknown word on a REQUIRED field fails, and fails as the missing field it became', (_name, schema, doc) => {
    const { future, fields } = injectWordsEverywhere(schema, doc(), 'required');
    if (fields.length === 0) return; // not every vocabulary has a required closed list

    const r = readBlock(schema, future);
    expect(r.ok, 'a required word the client cannot read is not something to be tolerant about').toBe(false);
    if (r.ok) return;
    // It fails saying what is actually wrong — the field is now missing, not
    // "invalid" — and it still says which words it did not understand.
    expect(r.issues.some((i) => i.code === 'invalid_type')).toBe(true);
    expect(r.ignored.length).toBeGreaterThan(0);
  });

  it('a word is reported with its place AND the word — that is the line a developer needs', () => {
    const r = readBlock(NavigationSchema, {
      home: 'home',
      nodes: [{ id: 'home', label: 'Home', endpoint: '/uadp/v1/page' }],
      primary: [{ node: 'home', emphasis: WORD }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ignored).toEqual([{ path: ['primary', 0], key: 'emphasis', word: WORD }]);
    expect(r.ignored.map(ignoredKeyPath)).toEqual([`primary[0].emphasis: ${WORD}`]);
  });

  it.each<[string, unknown]>([
    ['a URL', 'https://evil.example/x.css'],
    ['a stylesheet', '* { display: none }'],
    ['a script', 'javascript:alert(1)'],
    ['a sentence', 'please render this verbatim somewhere visible'],
    ['something long', 'x'.repeat(400)],
  ])('%s where a word belongs is dropped like a word and quoted like a key — not at all', (_label, value) => {
    const r = readBlock(NavigationSchema, {
      home: 'home',
      nodes: [{ id: 'home', label: 'Home', endpoint: '/uadp/v1/page' }],
      primary: [{ node: 'home', emphasis: value }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Reported as a field, with no `word`: the report quotes tokens, and this
    // is not one. Nothing of the value reaches the data or the diagnostic.
    expect(r.ignored).toEqual([{ path: ['primary', 0], key: 'emphasis' }]);
    expect(JSON.stringify(r.data)).not.toContain(String(value).slice(0, 12));
    expect(JSON.stringify(r.ignored)).not.toContain(String(value).slice(0, 12));
  });

  it.each(vocabularies)('%s: the same document is still refused by lintBlock — a typo in a word is loud where it is authored', (_name, schema, doc) => {
    const { future, fields } = injectWordsEverywhere(schema, doc(), 'optional');
    if (fields.length === 0) return;
    const lint = lintBlock(schema, future);
    expect(lint.ok).toBe(false);
    // Not reported as an unknown KEY: the key is in the vocabulary, the word is not.
    expect(lint.unknown).toEqual([]);
    expect(lint.issues.some((i) => i.code === 'invalid_enum_value')).toBe(true);
  });

  it('the document handed in is not touched', () => {
    const { future } = injectWordsEverywhere(NavigationSchema, manifest.navigation, 'optional');
    const before = JSON.stringify(future);
    readBlock(NavigationSchema, future);
    expect(JSON.stringify(future)).toBe(before);
  });

  it('an unknown key and an unknown word in one document: both are read past, both are reported', () => {
    const r = readBlock(NavigationSchema, {
      home: 'home',
      nodes: [{ id: 'home', label: 'Home', endpoint: '/uadp/v1/page', [`${MARK}_0`]: { css: '* { color: red }' } }],
      primary: [{ node: 'home', emphasis: WORD }],
    });
    expect(r.ok, JSON.stringify(r.ok ? null : r.issues)).toBe(true);
    if (!r.ok) return;
    expect(names(r.ignored)).toEqual([`nodes[0].${MARK}_0`, `primary[0].emphasis: ${WORD}`].sort());
    expect(r.data.nodes).toHaveLength(1);
    expect(r.data.primary![0]!.emphasis).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The regression as it actually happened: a client one vocabulary behind
// ---------------------------------------------------------------------------

describe('readBlock — a client at the previous schema reads today\'s reference manifest', () => {
  // `omit` keeps the object closed; these are what the schemas were before v3.4 and v3.5.
  const nodeBefore34 = NavigationNodeSchema.omit({ short_label: true });
  const entryBefore35 = PrimaryEntrySchema.omit({ emphasis: true });
  const navigationBefore34 = closed({
    home: z.string(),
    nodes: z.array(nodeBefore34),
    primary: z.array(entryBefore35).optional(),
  });

  it('keeps the whole map and the whole menu, and loses only the word and the role', () => {
    const r = readBlock(navigationBefore34, manifest.navigation);
    expect(r.ok, JSON.stringify(r.ok ? null : r.issues)).toBe(true);
    if (!r.ok) return;
    expect(r.data.nodes).toHaveLength(manifest.navigation.nodes.length);
    expect(r.data.primary).toHaveLength(manifest.navigation.primary.length);
    const keys = new Set(r.ignored.map((k) => k.key));
    expect([...keys].sort()).toEqual(['emphasis', 'short_label']);
    // Exactly the nodes that declare a short_label, and exactly the entries that declare an emphasis, are reported.
    const declaredWords = manifest.navigation.nodes.filter((n) => 'short_label' in n).length;
    const declaredRoles = manifest.navigation.primary.filter((p) => 'emphasis' in p).length;
    expect(r.ignored.filter((k) => k.key === 'short_label')).toHaveLength(declaredWords);
    expect(r.ignored.filter((k) => k.key === 'emphasis')).toHaveLength(declaredRoles);
    expect(declaredWords).toBeGreaterThan(0);
    expect(declaredRoles).toBeGreaterThan(0);
  });

  it('is what the schema as authored refuses — the two readers disagree only about whether that is an error', () => {
    expect(navigationBefore34.safeParse(manifest.navigation).success).toBe(false);
    expect(lintBlock(navigationBefore34, manifest.navigation).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A publisher's typo: loud where it is authored, survivable where it is read
// ---------------------------------------------------------------------------

describe('a typo in a manifest', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: `Title of ${id}`, endpoint: `/uadp/v1/${id}`, ...extra });
  const typo = { home: 'home', nodes: [node('home'), node('a', { parent: 'home', short_lable: 'A' })] };

  it('fails lint, naming the key and where it is', () => {
    const lint = lintBlock(NavigationSchema, typo);
    expect(lint.ok).toBe(false);
    expect(lint.unknown.map(ignoredKeyPath)).toEqual(['nodes[1].short_lable']);
  });

  it('reads in the field as the node without the word — the documented fallback — and says so', () => {
    const r = readBlock(NavigationSchema, typo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.nodes[1]!.short_label).toBeUndefined();
    expect(r.ignored.map(ignoredKeyPath)).toEqual(['nodes[1].short_lable']);
  });

  it('$comment is vocabulary, not an unknown key, at every level', () => {
    const r = readBlock(NavigationSchema, { $comment: 'block', home: 'home', nodes: [node('home', { $comment: 'node' })] });
    expect(r.ok).toBe(true);
    expect(r.ignored).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// What is still fatal — and that tolerance for keys does not reach it
// ---------------------------------------------------------------------------

describe('readBlock — what no reader can read past', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, endpoint: `/uadp/v1/${id}`, ...extra });
  const nav = (extra: Record<string, unknown>) => ({ home: 'home', nodes: [node('home'), node('a', { parent: 'home' })], ...extra });

  it.each<[string, z.ZodTypeAny, unknown]>([
    ['a wrong type on a known key', NavigationSchema, nav({ nodes: [node('home'), node('a', { parent: 'home', short_label: 123 })] })],
    ['a value outside the vocabulary on a known key', ServiceThemeSchema, { palette: { dark: { surface: 'red', accent: '#FF7A3D' } } }],
    // A word the list does not have is NOT here: it is read past (§23.7), and
    // the describe below holds the property. What stays fatal is a value that
    // is not even a word — the client knows the key and cannot use what it got.
    ['a value of the wrong type where a word belongs', NavigationSchema, nav({ primary: [{ node: 'a', emphasis: 123 }] })],
    ['a floor exceeded', NavigationSchema, nav({ nodes: [node('home'), node('a', { parent: 'home', label: 'x'.repeat(NAVIGATION_FLOOR.label_chars_max + 1) })] })],
    ['a menu entry naming no node', NavigationSchema, nav({ primary: [{ node: 'zz' }] })],
    ['two calls to action', NavigationSchema, nav({ primary: [{ node: 'home', emphasis: 'call_to_action' }, { node: 'a', emphasis: 'call_to_action' }] })],
    ['a gradient with no ramp', ServiceThemeSchema, { palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D' } }, ink: { title: 'gradient' } }],
    ['a default the service does not serve', LanguagesSchema, { default: 'fr', content: ['en'], negotiation: 'accept_language' }],
    ['a missing required key', LinkSchema, { rel: 'up' }],
  ])('%s is fatal, with nothing ignored', (_label, schema, doc) => {
    const r = readBlock(schema, doc);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.ignored).toEqual([]);
    expect(lintBlock(schema, doc).ok).toBe(false);
  });

  it('an unknown key next to a fatal value: the key is dropped and reported, the value still fails, and the issues are only the value\'s', () => {
    const r = readBlock(NavigationSchema, nav({ primary: [{ node: 'zz', [`${MARK}_0`]: true }] }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.ignored.map(ignoredKeyPath)).toEqual([`primary[0].${MARK}_0`]);
    expect(r.issues.every((i) => i.code !== 'unrecognized_keys')).toBe(true);
    expect(JSON.stringify(r.issues)).toContain('zz is not a node');
  });

  it.each<[string, unknown]>([
    ['a string', 'dark-mode-please'],
    ['an array', [1, 2, 3]],
    ['null', null],
    ['undefined', undefined],
    ['a number', 0],
    ['a function', () => 1],
  ])('%s where a block should be is fatal, not thrown', (_label, doc) => {
    const r = readBlock(ServiceThemeSchema, doc);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.ignored).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Not a smuggling route
// ---------------------------------------------------------------------------

describe('readBlock — an ignored key is not stored and not rendered', () => {
  it('a URL, CSS or a font source added where the theme vocabulary has no slot never reaches the data', () => {
    const r = readBlock(ServiceThemeSchema, {
      palette: { dark: { surface: '#0a0a14', accent: '#FF7A3D', background_image: 'https://x/y.png', css: '* { color: red }' } },
      typography: { body: { provider: 'google', family: 'Inter', weights: [400, 700], generic: 'sans-serif', url: 'https://evil.example/x.woff2' } },
      motion: { entrance: 'fade', loop: true, duration_ms: 9000 },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.stringify(r.data)).not.toMatch(/background_image|css|url|loop|duration_ms|evil|https:/);
    expect(r.ignored.map(ignoredKeyPath).sort()).toEqual(
      ['motion.duration_ms', 'motion.loop', 'palette.dark.background_image', 'palette.dark.css', 'typography.body.url'].sort(),
    );
  });

  it('an own `__proto__` key, as JSON.parse produces it, is dropped like any other and pollutes nothing', () => {
    const doc = JSON.parse('{"rel":"up","href":"/x","__proto__":{"polluted":"yes"}}') as unknown;
    const r = readBlock(LinkSchema, doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ignored).toEqual([{ path: [], key: '__proto__' }]);
    expect(Object.getPrototypeOf(r.data)).toBe(Object.prototype);
    expect(({} as { polluted?: string }).polluted).toBeUndefined();
    expect((r.data as { polluted?: string }).polluted).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The vocabulary is closed everywhere — so lint cannot go quietly blind
// ---------------------------------------------------------------------------

describe('every object in the three vocabularies is closed', () => {
  it.each(vocabularies)('%s', (_name, schema) => {
    const objects = objectSchemas(schema, _name);
    expect(objects.length).toBeGreaterThan(0);
    for (const { path, schema: obj } of objects) {
      expect((obj._def as { unknownKeys: string }).unknownKeys, `${path} is not closed; build it with closed()`).toBe('strict');
      expect('$comment' in obj.shape, `${path} does not tolerate $comment`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// The authoring gate for this repo's own manifest
// ---------------------------------------------------------------------------

describe('the reference manifest lints clean — a typo in it fails here, not in a reader months later', () => {
  it.each(vocabularies.filter(([n]) => ['navigation', 'theme', 'languages', 'i18n'].includes(n)))('%s', (_name, schema, doc) => {
    const lint = lintBlock(schema, doc());
    expect(lint.ok, JSON.stringify(lint.issues)).toBe(true);
    expect(lint.unknown).toEqual([]);
  });
});

describe('ignoredKeyPath', () => {
  it('spells a place the way a developer would look for it', () => {
    expect(ignoredKeyPath({ path: [], key: 'x' })).toBe('x');
    expect(ignoredKeyPath({ path: ['nodes', 3], key: 'short_lable' })).toBe('nodes[3].short_lable');
    expect(ignoredKeyPath({ path: ['palette', 'dark'], key: 'css' })).toBe('palette.dark.css');
    expect(ignoredKeyPath({ path: ['es', 'navigation', 'use-cases/banking'], key: 'icon' })).toBe('es.navigation.use-cases/banking.icon');
  });
});
