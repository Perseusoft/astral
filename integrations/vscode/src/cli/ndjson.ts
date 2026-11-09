// Parsing of `astral-test` output at the process boundary. Everything that
// comes out of the CLI is checked here before the rest of the extension sees
// it: a line that is not a known event is reported, never trusted.

import type { Listing, RunEvent } from './types';
import { SUPPORTED_SCHEMA_VERSION } from './types';

const EVENT_TYPES = new Set(['run_start', 'test_start', 'step_start', 'step_end', 'test_end', 'run_end']);

export type ParsedLine =
  | { ok: true; event: RunEvent }
  | { ok: false; line: string; reason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const str = (o: Record<string, unknown>, k: string): boolean => typeof o[k] === 'string';
const num = (o: Record<string, unknown>, k: string): boolean => typeof o[k] === 'number';

/** The fields each event needs for the mapping to work. */
function hasRequiredFields(o: Record<string, unknown>): boolean {
  switch (o.type) {
    case 'run_start':
      return Array.isArray(o.tests);
    case 'test_start':
      return str(o, 'testId') && str(o, 'name');
    case 'step_start':
      return str(o, 'testId') && num(o, 'step') && str(o, 'name');
    case 'step_end':
      return str(o, 'testId') && num(o, 'step') && str(o, 'name') && str(o, 'status') && num(o, 'durationMs');
    case 'test_end':
      return str(o, 'testId') && str(o, 'status') && num(o, 'durationMs') && Array.isArray(o.steps);
    case 'run_end':
      return str(o, 'status') && num(o, 'exitCode') && isRecord(o.totals);
    default:
      return false;
  }
}

/** One NDJSON line → an event, or why it is not one. */
export function parseEventLine(line: string): ParsedLine {
  const text = line.trim();
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, line: text, reason: 'not JSON' };
  }
  if (!isRecord(v)) return { ok: false, line: text, reason: 'not an object' };
  if (typeof v.type !== 'string' || !EVENT_TYPES.has(v.type)) return { ok: false, line: text, reason: `unknown event type ${String(v.type)}` };
  if (typeof v.schemaVersion !== 'number' || v.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
    return { ok: false, line: text, reason: `unsupported schemaVersion ${String(v.schemaVersion)} (this extension reads ${SUPPORTED_SCHEMA_VERSION})` };
  }
  if (!hasRequiredFields(v)) return { ok: false, line: text, reason: `${v.type} is missing required fields` };
  return { ok: true, event: v as unknown as RunEvent };
}

/**
 * Splits a byte stream into lines. Chunks can end mid-line (and mid UTF-8
 * character: callers pass strings decoded with a streaming decoder).
 */
export class LineSplitter {
  private buf = '';

  /** Complete lines in `chunk` (plus what was buffered); empty lines dropped. */
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split(/\r?\n/);
    this.buf = parts.pop() ?? '';
    return parts.filter((l) => l.trim() !== '');
  }

  /** What is left at the end of the stream. */
  flush(): string[] {
    const rest = this.buf;
    this.buf = '';
    return rest.trim() === '' ? [] : [rest];
  }
}

/** `astral-test list --json` → a listing, or throws with why not. */
export function parseListing(text: string): Listing {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('astral-test list --json did not print JSON');
  }
  if (!isRecord(v)) throw new Error('astral-test list --json printed something other than an object');
  if (typeof v.schemaVersion !== 'number' || v.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
    throw new Error(`astral-test list uses schemaVersion ${String(v.schemaVersion)}; this extension reads ${SUPPORTED_SCHEMA_VERSION}. Update the extension.`);
  }
  const project = v.project;
  if (!isRecord(project) || typeof project.root !== 'string' || typeof project.name !== 'string') throw new Error('listing without project');
  if (!Array.isArray(v.tests) || !Array.isArray(v.envs) || !Array.isArray(v.collections)) throw new Error('listing without tests, envs or collections');
  for (const t of v.tests) {
    if (!isRecord(t) || typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.file !== 'string') throw new Error('listing with a malformed test');
  }
  for (const e of v.envs) {
    if (!isRecord(e) || typeof e.name !== 'string' || typeof e.baseUrl !== 'string') throw new Error('listing with a malformed env');
  }
  for (const c of v.collections) {
    if (!isRecord(c) || typeof c.id !== 'string' || !Array.isArray(c.tests)) throw new Error('listing with a malformed collection');
  }
  const listing = v as unknown as Listing;
  // Normalise what older CLIs may omit.
  for (const t of listing.tests) t.readOnly = t.readOnly === true;
  for (const e of listing.envs) e.protected = e.protected === true;
  return listing;
}
