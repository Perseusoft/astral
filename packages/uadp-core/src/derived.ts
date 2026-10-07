import { z } from 'zod';
import { closed } from './compat';

// ---------------------------------------------------------------------------
// Derived objects — `derived` (UADP_Flexibility.md §24)
//
// A transformation must never be able to pass as a publication. When Astral
// derives a UADP object from a page that did not publish UADP — schema.org
// JSON-LD, OpenGraph, or the document's own structure — the object carries
// this block. It is the twin of `translation` (§19.7): on the OBJECT, because
// an object travels further than the response and further than any panel
// chrome; set by the client; and `by: "client"` is stripped on ingest when a
// service sends it, so no service can borrow the client's word.
//
// The presence of the key is the mark. Every other field is detail about how
// far the derivation got, and every one of them is optional or has a meaning
// when absent, so that a client behind on the vocabulary (§23) can drop a word
// it does not know and STILL see a derived object — never a published one.
// ---------------------------------------------------------------------------

/** Longest `derived.signals` token, and how a token is shaped. */
export const DERIVED_FLOOR = {
  signals_max: 24,
  signal_chars_max: 48,
  synthesized_max: 16,
} as const;

/**
 * How the type was decided — the rung of the fidelity ladder.
 *  - `declared`: the publisher said so (JSON-LD, OpenGraph). Deterministic.
 *  - `structure`: the document is built like an article (`<article>`/`<main>`,
 *    `<h1>`, paragraphs). Deterministic; only ever `uadp:article`.
 *  - `model`: a model read the page. The only rung where a field can be wrong
 *    rather than absent.
 * Optional on the wire so the list can grow (§23.7); absent means "the
 * deriving party did not say, or said a word this client is behind on" and a
 * client treats the object as derived by an unknown method — never as published.
 */
export const DerivedMethodSchema = z.enum(['declared', 'structure', 'model']);
export type DerivedMethod = z.infer<typeof DerivedMethodSchema>;

/** `json-ld:NewsArticle`, `og:article`, `html:article`, `readability` — a token, never a value. */
export const DerivedSignalSchema = z
  .string()
  .min(1)
  .max(DERIVED_FLOOR.signal_chars_max)
  .regex(/^[A-Za-z0-9_.:-]+$/, 'a signal is a token like json-ld:NewsArticle, not free text');

const SourceUrlSchema = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'derived.from is an absolute http(s) URL');

export const DerivedSchema = closed({
  /**
   * Who derived it. `client` is the software in front of the user and may
   * not come from the wire. `service` is a UADP service that derives objects
   * from non-UADP sources and says so — honest, and kept.
   */
  by: z.enum(['client', 'service']),
  /** The page the object was derived from. The only legitimate link target. */
  from: SourceUrlSchema,
  method: DerivedMethodSchema.optional(),
  /** Plain name of what did the deriving (`prism/0.1.5`, `mozilla-readability`). Never a URL. */
  engine: z
    .string()
    .min(1)
    .max(64)
    .regex(/^(?!.*:\/\/)[A-Za-z0-9][A-Za-z0-9 ._:/-]*$/, 'engine is a plain name, not a URL')
    .optional(),
  /** Unix seconds when the page was retrieved. */
  ts: z.number().int().nonnegative(),
  /** What was read off the page, decisive signal first. */
  signals: z.array(DerivedSignalSchema).max(DERIVED_FLOOR.signals_max).optional(),
  /**
   * Base-contract fields filled without evidence from the page — `$.ts` on an
   * article that declared no date. Not facts about the page.
   */
  synthesized: z
    .array(z.string().regex(/^\$(\.[A-Za-z_][A-Za-z0-9_]*(\[[0-9]+\])?)+$/))
    .max(DERIVED_FLOOR.synthesized_max)
    .optional(),
});

export type Derived = z.infer<typeof DerivedSchema>;

/**
 * Whether an object was derived rather than published. Reads the KEY, not the
 * block's validity: an object carrying any `derived` at all is not a
 * publication, whatever else is wrong with the block (§24.4).
 */
export function isDerived(obj: unknown): boolean {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'derived' in obj &&
    (obj as { derived: unknown }).derived !== undefined &&
    (obj as { derived: unknown }).derived !== null
  );
}

/**
 * Strip `derived.by: "client"` from objects a service sent (§24.3). Mirrors
 * `stripClientTranslations` for `translation.by: "client"` (§19.7). Returns
 * how many were stripped. Mutates in place, like its twin: the objects are the
 * response body about to be read, not a document kept for anyone.
 */
export function stripClientDerivations(objects: readonly object[]): number {
  let stripped = 0;
  for (const obj of objects) {
    const bag = obj as { derived?: unknown };
    const derived = bag.derived as { by?: unknown } | undefined;
    if (derived && typeof derived === 'object' && derived.by === 'client') {
      delete bag.derived;
      stripped += 1;
    }
  }
  return stripped;
}
