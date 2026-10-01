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
//
// A WORD the vocabulary does not have is the same case one step in, and is
// read the same way (§23.7). `emphasis: "secondary"` on a client that knows
// only `plain` and `call_to_action` is not a malformed document; it is a
// document written against a list that grew. Adding a word to a closed list
// used to break every deployed client exactly as adding a key did, so
// `readBlock` takes every `invalid_enum_value` issue too and removes the FIELD
// that carried the word. What happens next is decided by the schema, not here,
// and both outcomes are right:
//
//   - the field is optional — it is now absent, and absence is specified for
//     every optional key in the spec. A client that has never heard of
//     "secondary" draws a plain menu entry.
//   - the field is required — it is now missing, and the second parse fails
//     saying so. There is no reading of a `rel` we do not understand.
//
// A word is not a type. `emphasis: 123` is an `invalid_type` issue, is not
// touched here, and stays fatal: the client understands the key, the value is
// not even the right shape, and there is nothing to be tolerant about.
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
 * Something the field reader did not understand and therefore dropped: a key
 * the vocabulary does not name, or a field whose word the vocabulary's closed
 * list does not have.
 *
 * A name and a place, and — for a word only — the word. The VALUE of an
 * unknown key is never here: a key the vocabulary does not name can hold
 * anything a publisher can type, so a diagnostic carrying it would be a second
 * channel from the document to whatever reads the diagnostic, and removing the
 * key was supposed to mean there is no such channel.
 *
 * A word is the one value worth saying out loud, and the one it is safe to.
 * "this client does not read `primary[0].emphasis`" sends a developer to look
 * at a field they can see is populated; "this client does not read
 * `primary[0].emphasis: secondary`" tells them in one line which word their
 * client is behind on, which is the whole of what they need. It is safe
 * because it is not free-form: `word` is set only when the received value is
 * shaped like a word in these vocabularies (`WORD_SHAPE` below), and withheld
 * otherwise. A service that puts a URL, a stylesheet or a sentence where a
 * word belongs gets the key-only treatment — reported as a field, never
 * quoted.
 */
export interface IgnoredKey {
  /** The object that carried it: `[]` for the block itself, `['nodes', 3]` for a node. */
  path: (string | number)[];
  key: string;
  /** The word the closed list does not have, when it was shaped like a word. Absent for an unknown key. */
  word?: string;
}

/**
 * What a word in these vocabularies looks like: lowercase letters, digits, `_`
 * and `-`, short. `call_to_action`, `sans-serif`, `glow_rings`, `system-ui`,
 * `accept_language` — every word in every closed list in the spec, and nothing
 * with a scheme, a slash, a brace, a space or a payload in it.
 *
 * The bound is the point. A report quotes a word because a word is a token a
 * developer needs; it must not become a way to quote whatever a service felt
 * like putting in a string field.
 */
const WORD_SHAPE = /^[a-z0-9_-]{1,24}$/i;

/**
 * `nodes[3].short_lable`, or `palette.dark.css`, or `primary[0].emphasis:
 * secondary` for a word. For a log line or an inspector row.
 */
export function ignoredKeyPath(k: IgnoredKey): string {
  let out = '';
  for (const seg of k.path) out += typeof seg === 'number' ? `[${seg}]` : out ? `.${seg}` : seg;
  const where = out ? `${out}.${k.key}` : k.key;
  return k.word === undefined ? where : `${where}: ${k.word}`;
}

/**
 * What a client gets from `readBlock`. On `ok`, `data` is the block as the
 * client understands it and `ignored` is what it did not. On failure,
 * `issues` are the problems that remain AFTER unknown keys and unknown words
 * were dropped — the ones no amount of tolerance can read past — and `ignored`
 * is still what was dropped on the way, so a log can say both.
 */
export type BlockReading<T> =
  | { ok: true; data: T; ignored: IgnoredKey[] }
  | { ok: false; issues: z.ZodIssue[]; ignored: IgnoredKey[] };

/**
 * Passes `readBlock` will make before giving up. Each pass drops at least one
 * key or one field, so the loop terminates on its own; in practice one strip
 * is enough, because one parse reports every unknown key and every unknown
 * word the document has. The cap is there so that a pathological document
 * cannot make a client loop in proportion to its size.
 */
export const READ_PASSES_MAX = 8;

/** The two issue codes `readBlock` reads past. Narrowed from `ZodIssue` itself, which carries the `message`. */
type UnknownKeysIssue = Extract<z.ZodIssue, { code: typeof z.ZodIssueCode.unrecognized_keys }>;
type UnknownWordIssue = Extract<z.ZodIssue, { code: typeof z.ZodIssueCode.invalid_enum_value }>;

function isUnknownKeys(i: z.ZodIssue): i is UnknownKeysIssue {
  return i.code === z.ZodIssueCode.unrecognized_keys;
}

function isUnknownWord(i: z.ZodIssue): i is UnknownWordIssue {
  return i.code === z.ZodIssueCode.invalid_enum_value;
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

/** Walk `path` into `doc`, or `undefined` if the document does not go that way. */
function at(doc: unknown, path: readonly (string | number)[]): unknown {
  let cur: unknown = doc;
  for (const seg of path) {
    if (Array.isArray(cur) && typeof seg === 'number') cur = cur[seg];
    else if (isPlainObject(cur) && typeof seg === 'string' && hasOwn(cur, seg)) cur = cur[seg];
    else return undefined;
  }
  return cur;
}

/** Delete the keys the issues name from `doc`, in place, and say which. */
function dropKeys(doc: unknown, issues: UnknownKeysIssue[]): IgnoredKey[] {
  const dropped: IgnoredKey[] = [];
  for (const issue of issues) {
    const cur = at(doc, issue.path);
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
 * Delete the FIELDS whose word the closed list does not have, in place, and
 * say which — with the word when it is shaped like one.
 *
 * An enum issue points at the field itself, so the object to edit is its
 * parent and the key is the last segment. Two shapes are left alone: a word at
 * an array index, because removing an element would renumber everything after
 * it and nothing in these vocabularies is a list of words; and a word at the
 * root, because there is no field to remove — the block IS the word. Left
 * alone means the second parse still sees it and fails, which is the honest
 * outcome for a case this reader does not know how to read past.
 */
function dropWords(doc: unknown, issues: UnknownWordIssue[]): IgnoredKey[] {
  const dropped: IgnoredKey[] = [];
  for (const issue of issues) {
    const key = issue.path[issue.path.length - 1];
    if (typeof key !== 'string') continue;
    const parentPath = issue.path.slice(0, -1);
    const parent = at(doc, parentPath);
    if (!isPlainObject(parent) || !hasOwn(parent, key)) continue;
    delete parent[key];
    const received = issue.received;
    const word = typeof received === 'string' && WORD_SHAPE.test(received) ? received : undefined;
    dropped.push({ path: parentPath, key, ...(word === undefined ? {} : { word }) });
  }
  return dropped;
}

/**
 * Read a block the way a client in the field must: accept what the vocabulary
 * has, drop what it does not, report the difference, and fail only on what
 * no reader could use.
 *
 * Fails, still, on: a value of the wrong type on a key it knows
 * (`short_label: 123`, `emphasis: 123`); a value that breaks its own rule
 * (`surface: "red"`, a `javascript:` href); a floor exceeded; a cross-field
 * rule broken (a `primary` entry naming no node, two calls to action, a
 * gradient with no ramp); a REQUIRED field whose word the list does not have,
 * which becomes a missing field and fails as one; and a block that is not an
 * object at all. None of those is "a newer vocabulary" — each is a document
 * the vocabulary both sides share says is wrong.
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
    const keys = last.filter(isUnknownKeys);
    const words = last.filter(isUnknownWord);
    if (keys.length === 0 && words.length === 0) return { ok: false, issues: last, ignored };
    if (pass === 0) doc = clonePlain(raw);
    // Keys first: a key the schema has no slot for can be hiding an object
    // whose words were never reached, and dropping it may remove the word
    // issue with it. The other order would delete a field inside a subtree
    // that is about to be deleted anyway, and report both.
    const dropped = [...dropKeys(doc, keys), ...dropWords(doc, words)];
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

// A word outside a closed list is NOT picked out here, and is an error like
// any other. For a publisher there is nothing to separate: Zod's own message
// already names the field, the word it got and the words it has, which is a
// better sentence than "unknown word" — and a publisher who typed `secondery`
// needs to be told, not read past.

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
