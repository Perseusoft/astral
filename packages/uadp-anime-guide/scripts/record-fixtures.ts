import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AniListClient,
  MediaPageSchema,
  SCHEDULE_QUERY,
  SEARCH_QUERY,
  SEASON_QUERY,
  SERIES_QUERY,
  SchedulePageSchema,
  SeriesResultSchema,
} from '../src/anilist';

// ---------------------------------------------------------------------------
// Record the real AniList answers the tests run on. `bun scripts/record-fixtures.ts`.
//
// The tests never touch the network; they read these files. Re-run this when
// the queries change, and commit the result: a fixture is a measurement with
// a date on it, and the date is in the file.
// ---------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'tests', 'fixtures');
mkdirSync(out, { recursive: true });

const client = new AniListClient();
const recorded_at = new Date().toISOString();

async function record(name: string, schema: Parameters<AniListClient['query']>[0], query: string, variables: Record<string, unknown>) {
  const data = await client.query(schema, query, variables);
  const file = join(out, `${name}.json`);
  writeFileSync(file, `${JSON.stringify({ recorded_at, query: name, variables, data }, null, 2)}\n`);
  console.log(`wrote ${file}`);
}

// Four requests, well inside the 30/min limit. A fixed window and a fixed
// season so the recording is reproducible as a document, not "now".
await record('season', MediaPageSchema, SEASON_QUERY, { season: 'FALL', year: 2026, page: 1, perPage: 10 });
await record('schedule', SchedulePageSchema, SCHEDULE_QUERY, { from: 1792108800, to: 1792195200, page: 1, perPage: 25 });
await record('series-154587', SeriesResultSchema, SERIES_QUERY, { id: 154587 });
await record('search', MediaPageSchema, SEARCH_QUERY, { q: 'apothecary', page: 1, perPage: 5 });
