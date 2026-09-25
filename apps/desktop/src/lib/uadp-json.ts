/**
 * Capped, safe JSON serialisation for the UADP inspector.
 *
 * The inspector shows real service payloads, and a real payload can be a
 * 200-item feed with base64 thumbnails inside it. Turning that into DOM nodes
 * would stall a floating panel, so nothing is ever rendered uncapped: arrays
 * are cut short while stringifying, the resulting text is cut by characters,
 * and the line list is cut again before it reaches the DOM. Whenever a cap
 * bites, the UI says so rather than silently lying about the data.
 *
 * Kept out of the component so it can be unit-tested on its own.
 */

/** Longest array rendered in full; the rest collapses into a `… +N` marker. */
export const MAX_ARRAY_ITEMS = 50;
/** Hard cap on the serialised string. */
export const MAX_CHARS = 20_000;
/** Hard cap on rendered lines (one DOM row each). */
export const MAX_LINES = 400;

/** The four fields UADP guarantees on every object, whatever the service. */
export const BASE_FIELDS = ['uadp_type', 'id', 'ts', 'label'] as const;

export interface CappedJson {
  /** Pretty-printed JSON, already capped. */
  text: string;
  /** True when array truncation or the character cap changed the output. */
  truncated: boolean;
}

/**
 * `JSON.stringify` with three safety nets: cycle detection (panel data lives in
 * a Solid proxy tree and services are not trusted), long-array truncation, and
 * a hard character cap.
 */
export function stringifyCapped(value: unknown): CappedJson {
  const seen = new WeakSet<object>();
  let truncated = false;
  let text: string;

  try {
    text =
      JSON.stringify(
        value,
        (_key, val: unknown) => {
          if (typeof val === 'object' && val !== null) {
            if (seen.has(val as object)) return '[circular]';
            seen.add(val as object);
          }
          if (Array.isArray(val) && val.length > MAX_ARRAY_ITEMS) {
            truncated = true;
            // The replacer is not re-applied to the array it just returned, so
            // this cannot recurse — only the new array's *elements* are visited.
            return [...val.slice(0, MAX_ARRAY_ITEMS), `… +${val.length - MAX_ARRAY_ITEMS}`];
          }
          return val;
        },
        2,
      ) ?? 'null';
  } catch {
    // BigInt, or anything else stringify refuses outright.
    text = String(value);
  }

  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    truncated = true;
  }
  return { text, truncated };
}

export interface CappedLines {
  lines: string[];
  /** True when either the text or the line list was cut. */
  truncated: boolean;
}

/** Serialise and split into at most `MAX_LINES` renderable lines. */
export function toCappedLines(value: unknown): CappedLines {
  const { text, truncated } = stringifyCapped(value);
  const all = text.split('\n');
  return {
    lines: all.slice(0, MAX_LINES),
    truncated: truncated || all.length > MAX_LINES,
  };
}

export interface JsonLineParts {
  indent: string;
  /** The unquoted object key, when this line declares one. */
  key?: string;
  /** The `": "` separator as written, so re-rendering is lossless. */
  separator: string;
  /** Everything after the key — the value, a brace, or the whole line. */
  rest: string;
  /** True for a key at the top level of the object (one indent step in). */
  topLevel: boolean;
}

const LINE_RE = /^(\s*)(?:"((?:[^"\\]|\\.)*)"(\s*:\s*))?(.*)$/;

/**
 * Split one pretty-printed JSON line into its parts so the renderer can colour
 * keys and values separately, and mark UADP base fields differently from a
 * service's own extension fields.
 */
export function parseJsonLine(line: string): JsonLineParts {
  const m = LINE_RE.exec(line);
  const indent = m?.[1] ?? '';
  const key = m?.[2];
  return {
    indent,
    key,
    separator: m?.[3] ?? '',
    rest: m?.[4] ?? line,
    // JSON.stringify(…, 2) puts top-level keys at exactly one indent step.
    topLevel: key !== undefined && indent.length === 2,
  };
}
