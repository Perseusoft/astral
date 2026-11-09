import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseListing } from '../src/cli/ndjson';
import type { Listing } from '../src/cli/types';
import type { MessageSpec, RunSink, SourceLocation } from '../src/model/mapping';

const here = dirname(fileURLToPath(import.meta.url));
/** The repo root: fixtures store paths as `<repo>/…`. */
export const REPO = resolve(here, '../../..');

export function fixture(name: string): string {
  return readFileSync(resolve(here, 'fixtures', name), 'utf8').replaceAll('<repo>', REPO);
}

export function devlabListing(): Listing {
  return parseListing(fixture('devlab-list.json'));
}

export type Call =
  | { op: 'started' | 'skipped'; item: string }
  | { op: 'passed'; item: string; ms: number }
  | { op: 'failed' | 'errored'; item: string; msgs: MessageSpec[]; ms?: number }
  | { op: 'output'; text: string; item?: string; loc?: SourceLocation };

/** A RunSink that records calls; items are plain strings. */
export function recordingSink(): { sink: RunSink<string>; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sink: {
      started: (item) => calls.push({ op: 'started', item }),
      skipped: (item) => calls.push({ op: 'skipped', item }),
      passed: (item, ms) => calls.push({ op: 'passed', item, ms }),
      failed: (item, msgs, ms) => calls.push({ op: 'failed', item, msgs, ms }),
      errored: (item, msgs, ms) => calls.push({ op: 'errored', item, msgs, ms }),
      output: (text, item, loc) => calls.push({ op: 'output', text, item, loc }),
    },
  };
}
