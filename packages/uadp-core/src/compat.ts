import { z } from 'zod';

// ---------------------------------------------------------------------------
// Forward compatibility — one vocabulary, two readers (UADP_Flexibility.md §23)
//
// Every object in a UADP vocabulary is CLOSED: the keys it may carry are the
// keys the spec names, plus `$comment`. That is the whole of what a schema
// says, and it is said once, in the schema. What differs is who is asking:
//
//   - a PUBLISHER, authoring or testing a manifest, wants a key the vocabulary
//     does not have to be loud. `short_lable` silently accepted is a manifest
//     shipped broken for months. That reader is `lintBlock`.
//   - a CLIENT, reading a manifest in the field, is looking at a document that
//     may have been written against a newer vocabulary than its own. A key it
//     has never seen means "this client does not do that yet" — never "this
//     publisher declared nothing". That reader is `readBlock`.
//
// `readBlock` does not loosen the schema. It parses with the schema as
// authored, takes every `unrecognized_keys` issue, drops exactly those keys
// from a copy of the document, and parses again. Whatever the second parse
// says is final: a key the client does not know is gone and reported; a value
// it does know and cannot accept still fails. Dropping, not passing through,
// is what keeps tolerance from becoming a smuggling route — the returned
// `data` is the output of a schema that has no slot for the key, and the
// report names the key and where it sat, never what it held.
// ---------------------------------------------------------------------------

/**
 * Build a closed object: the declared keys plus an optional `$comment`,
 * nothing else. Every object in the navigation, theme and language
 * vocabularies is built with this, and a test holds that they all are, so
 * that `lintBlock` can never go quietly blind to a typo in one of them.
 *
 * Strict at the schema, on purpose: the schema is the statement of the
 * vocabulary, and the only place that statement is made. Tolerance is a
 * property of a reader (`readBlock`), not of the vocabulary.
 */
export function closed<T extends z.ZodRawShape>(shape: T) {
  return z.object({ $comment: z.string().optional(), ...shape }).strict();
}

/**
 * A key the field reader did not understand and therefore dropped.
 *
 * Deliberately a name and a place and nothing more. The value is not here: a
 * diagnostic that carried values would be a second channel from the document
 * to whatever reads the diagnostic, and the point of dropping the key was that
 * there is no such channel.
 */
export interface IgnoredKey {
  /** The object that carried the key: `[]` for the block itself, `['nodes', 3]` for a node. */
  path: (string | number)[];
  key: string;
}

/** `nodes[3].short_lable`, or `short_lable` at the root. For a log line or an inspector row. */
export function ignoredKeyPath(k: IgnoredKey): string {
  let out = '';
  for (const seg of k.path) out += typeof seg === 'number' ? `[${seg}]` : out ? `.${seg}` : seg;
  return out ? `${out}.${k.key}` : k.key;
}

/**
 * What a client gets from `readBlock`. On `ok`, `data` is the block as the
 * client understands it and `ignored` is what it did not. On failure,
 * `issues` are the problems that remain AFTER unknown keys were dropped — the
 * ones no amount of tolerance can read past — and `ignored` is still what was
 * dropped on the way, so a log can say both.
 */
export type BlockReading<T> =
  | { ok: true; data: T; ignored: IgnoredKey[] }
  | { ok: false; issues: z.ZodIssue[]; ignored: IgnoredKey[] };

/**
 * Passes `readBlock` will make before giving up. Each pass drops at least one
 * key, so the loop terminates on its own; in practice one strip is enough,
 * because a strict object reports every unknown key it has in one parse. The
 * cap is there so that a pathological document cannot make a client loop in
 * proportion to its size.
 */
export const READ_PASSES_MAX = 8;

/** The one issue code `readBlock` reads past. Narrowed from `ZodIssue` itself, which carries the `message`. */
type UnknownKeysIssue = Extract<z.ZodIssue, { code: typeof z.ZodIssueCode.unrecognized_keys }>;

function isUnknownKeys(i: z.ZodIssue): i is UnknownKeysIssue {
  return i.code === z.ZodIssueCode.unrecognized_keys;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * A copy of the JSON-shaped parts of `v`. Anything that is not an array or a
 * plain object is shared, not copied. Keys are defined, not assigned:
 * `JSON.parse('{"__proto__": …}')` yields an OWN key named `__proto__`, and
 * `out[k] = …` with that `k` would set the copy's prototype instead of
 * creating the key — which the strip below would then not find to delete.
 */
function clonePlain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clonePlain);
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      Object.defineProperty(out, k, { value: clonePlain(val), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return v;
}

/** Delete the keys the issues name from `doc`, in place, and say which. */
function dropKeys(doc: unknown, issues: UnknownKeysIssue[]): IgnoredKey[] {
  const dropped: IgnoredKey[] = [];
  for (const issue of issues) {
    let cur: unknown = doc;
    for (const seg of issue.path) {
      if (Array.isArray(cur) && typeof seg === 'number') cur = cur[seg];
      else if (isPlainObject(cur) && typeof seg === 'string' && hasOwn(cur, seg)) cur = cur[seg];
      else {
        cur = undefined;
        break;
      }
    }
    if (!isPlainObject(cur)) continue;
    for (const key of issue.keys) {
      if (!hasOwn(cur, key)) continue;
      delete cur[key];
      dropped.push({ path: [...issue.path], key });
    }
  }
  return dropped;
}

/**
 * Read a block the way a client in the field must: accept what the vocabulary
 * has, drop what it does not, report the difference, and fail only on what
 * no reader could use.
 *
 * Fails, still, on: a value of the wrong type or outside the vocabulary on a
 * key it knows (`emphasis: "button"`, `surface: "red"`); a floor exceeded; a
 * cross-field rule broken (a `primary` entry naming no node, two calls to
 * action, a gradient with no ramp); and a block that is not an object at all.
 * None of those is "a newer vocabulary" — each is a document the vocabulary
 * both sides share says is wrong.
 *
 * Never throws, never mutates `raw`.
 */
export function readBlock<S extends z.ZodTypeAny>(schema: S, raw: unknown): BlockReading<z.output<S>> {
  const ignored: IgnoredKey[] = [];
  let doc: unknown = raw;
  let last: z.ZodIssue[] = [];
  for (let pass = 0; pass < READ_PASSES_MAX; pass++) {
    const r = schema.safeParse(doc);
    if (r.success) return { ok: true, data: r.data, ignored };
    last = r.error.issues;
    const unknown = last.filter(isUnknownKeys);
    if (unknown.length === 0) return { ok: false, issues: last, ignored };
    if (pass === 0) doc = clonePlain(raw);
    const dropped = dropKeys(doc, unknown);
    if (dropped.length === 0) return { ok: false, issues: last, ignored };
    ignored.push(...dropped);
  }
  return { ok: false, issues: last, ignored };
}

/** What a publisher gets from `lintBlock`: a verdict, every issue, and the unknown keys picked out by name. */
export interface BlockLint {
  ok: boolean;
  issues: z.ZodIssue[];
  /** Keys the vocabulary does not have, listed apart from the other issues so a tool can say "unknown key", not "invalid". */
  unknown: IgnoredKey[];
}

/**
 * Validate a block the way a publisher's build or test must: everything in it
 * has to be a thing the vocabulary names. This is the schema exactly as
 * authored — strict — with the unknown keys separated out so that the message
 * a publisher reads is "`nodes[3].short_lable` is not a field" and not a
 * generic failure.
 *
 * This repo runs it over its own manifest in CI. Third parties should run it
 * over theirs. What it refuses, `readBlock` would have read and ignored; the
 * two readers disagree only about whether that is an error, and they are
 * meant to.
 */
export function lintBlock<S extends z.ZodTypeAny>(schema: S, raw: unknown): BlockLint {
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, issues: [], unknown: [] };
  const unknown = r.error.issues
    .filter(isUnknownKeys)
    .flatMap((i) => i.keys.map((key) => ({ path: [...i.path], key })));
  return { ok: false, issues: r.error.issues, unknown };
}
