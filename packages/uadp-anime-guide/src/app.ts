import type { UadpResponse } from '@astral/uadp-core';
import {
  AniListClient,
  AniListError,
  MediaPageSchema,
  SCHEDULE_QUERY,
  SEARCH_QUERY,
  SEASON_QUERY,
  SERIES_QUERY,
  SchedulePageSchema,
  SeriesResultSchema,
} from './anilist';
import { MANIFEST } from './manifest';
import {
  channelObject,
  currentSeason,
  episodeItems,
  parseSeasonSlug,
  scheduleEntry,
  seriesItem,
  seriesPath,
} from './map';

// ---------------------------------------------------------------------------
// The HTTP surface, as a pure function of (method, url) → response
//
// No framework, no sockets: `server.ts` binds this to `node:http` (which Bun
// serves too), and the tests call it directly with a stubbed AniList. Every
// route is a GET that returns a UADP envelope (`items`, `node`, `lang`,
// `links`, `next_cursor`), or the manifest, or a challenge.
//
// Pagination is cursor-based as the protocol requires (Architecture §7.1).
// AniList pages by number, so the cursor is that number, opaque to the
// client: a base64url JSON `{ "p": 2 }`. Opaque is the contract; short-lived
// and single-use are not enforced here because the underlying set (a
// season's titles by popularity) moves slowly enough that a replayed cursor
// is harmless.
//
// Upstream failure is answered in kind: a 429 from AniList is a 503 here
// with the same `Retry-After`, so the client's retry policy — not ours —
// decides what to do. Nothing is retried on the user's behalf against a
// rate-limited API.
// ---------------------------------------------------------------------------

export interface AppResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface AppOptions {
  client: AniListClient;
  /** Unix seconds, injectable for tests. */
  now?: () => number;
  /** Bytes of randomness for a challenge nonce, injectable for tests. */
  random?: (bytes: number) => Uint8Array;
}

export type App = (method: string, url: string) => Promise<AppResponse>;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'content-language': 'en',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Authorization, Accept, Accept-Language, Content-Type',
  'cache-control': 'public, max-age=300',
  'x-content-type-options': 'nosniff',
};

const PAGE_SIZE = MANIFEST.pagination.default_page_size;
const PAGE_MAX = MANIFEST.pagination.max ?? 50;

export function encodeCursor(page: number): string {
  return Buffer.from(JSON.stringify({ p: page }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | null): number | undefined {
  if (cursor === null || cursor === '') return 1;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { p?: unknown };
    const p = parsed.p;
    return typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 10_000 ? p : undefined;
  } catch {
    return undefined;
  }
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): AppResponse {
  return { status, headers: { ...JSON_HEADERS, ...extra }, body: JSON.stringify(body) };
}

function error(status: number, message: string, extra: Record<string, string> = {}): AppResponse {
  return json(status, { error: message }, { ...extra, 'cache-control': 'no-store' });
}

function pageSize(params: URLSearchParams): number | undefined {
  const raw = params.get('limit');
  if (raw === null) return PAGE_SIZE;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= PAGE_MAX ? n : undefined;
}

/** `YYYY-MM-DD` → the UTC day's [start, end) in unix seconds. */
export function dayWindow(day: string | null, nowS: number): { from: number; to: number; day: string } | undefined {
  let start: number;
  if (day === null) {
    start = Math.floor(nowS / 86_400) * 86_400;
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m) return undefined;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(t)) return undefined;
    start = Math.floor(t / 1000);
  }
  const iso = new Date(start * 1000).toISOString().slice(0, 10);
  // `Date.UTC` rolls an impossible date over (month 13 is January next year)
  // rather than refusing it. A day that does not read back as itself was not a day.
  if (day !== null && iso !== day) return undefined;
  return { from: start, to: start + 86_400, day: iso };
}

function hex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function createApp(opts: AppOptions): App {
  const { client } = opts;
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const random = opts.random ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));

  const fail = (e: unknown): AppResponse => {
    if (e instanceof AniListError) {
      if (e.status === 429) {
        return error(503, 'The catalog source is rate limited; try again shortly.', {
          'retry-after': String(e.retryAfterS ?? 60),
        });
      }
      return error(502, `The catalog source did not answer: ${e.message}`);
    }
    return error(500, 'Internal error');
  };

  return async (method, rawUrl) => {
    if (method === 'OPTIONS') return { status: 204, headers: { ...JSON_HEADERS }, body: '' };

    let url: URL;
    try {
      url = new URL(rawUrl, 'http://anime-guide.invalid');
    } catch {
      return error(400, 'Malformed URL');
    }
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const params = url.searchParams;
    const nowS = now();

    if (path === '/.well-known/uadp.json') {
      if (method !== 'GET') return error(405, 'GET only');
      return json(200, MANIFEST, { 'cache-control': 'public, max-age=3600' });
    }

    if (path === '/uadp/v1/auth/challenge') {
      if (method !== 'GET' && method !== 'POST') return error(405, 'GET or POST');
      return json(
        200,
        {
          nonce: hex(random(16)),
          expires_ts: nowS + 300,
          $comment: 'No endpoint on this service requires a token. The challenge exists so a client that always signs has something to sign.',
        },
        { 'cache-control': 'no-store' },
      );
    }

    if (method !== 'GET') return error(405, 'GET only');

    if (path === '/health') {
      return json(200, { ok: true, cached: client.cached, ts: nowS }, { 'cache-control': 'no-store' });
    }

    if (path === '/uadp/v1/channel') {
      const body: UadpResponse = {
        items: [channelObject(nowS)],
        node: 'channel',
        lang: 'en',
        links: [{ rel: 'canonical', href: 'https://anilist.co/search/anime' }],
      };
      return json(200, body);
    }

    if (path === '/uadp/v1/schedule') {
      const window = dayWindow(params.get('day'), nowS);
      if (!window) return error(400, 'day must be YYYY-MM-DD');
      const page = decodeCursor(params.get('cursor'));
      const perPage = pageSize(params);
      if (page === undefined) return error(400, 'Unreadable cursor');
      if (perPage === undefined) return error(400, `limit must be 1..${PAGE_MAX}`);
      try {
        const data = await client.query(SchedulePageSchema, SCHEDULE_QUERY, { from: window.from, to: window.to, page, perPage });
        const items = data.Page.airingSchedules
          .map((slot) => scheduleEntry(slot, nowS))
          .filter((e): e is NonNullable<typeof e> => e !== undefined);
        const body: UadpResponse = {
          items,
          node: 'schedule',
          lang: 'en',
          links: [
            { rel: 'up', node: 'channel', href: '/uadp/v1/channel' },
            { rel: 'canonical', href: 'https://anilist.co/airing' },
          ],
          ...(data.Page.pageInfo.hasNextPage ? { next_cursor: encodeCursor(page + 1) } : {}),
          ...(data.Page.pageInfo.total !== null && data.Page.pageInfo.total !== undefined ? { total: data.Page.pageInfo.total } : {}),
        };
        return json(200, body);
      } catch (e) {
        return fail(e);
      }
    }

    if (path === '/uadp/v1/season') {
      const slug = params.get('season');
      const ref = slug === null ? currentSeason(nowS) : parseSeasonSlug(slug);
      if (!ref) return error(400, 'season must look like 2026-fall');
      const page = decodeCursor(params.get('cursor'));
      const perPage = pageSize(params);
      if (page === undefined) return error(400, 'Unreadable cursor');
      if (perPage === undefined) return error(400, `limit must be 1..${PAGE_MAX}`);
      try {
        const data = await client.query(MediaPageSchema, SEASON_QUERY, { season: ref.season, year: ref.year, page, perPage });
        const body: UadpResponse = {
          items: data.Page.media.map((m) => seriesItem(m, nowS)),
          node: 'season',
          lang: 'en',
          links: [
            { rel: 'up', node: 'channel', href: '/uadp/v1/channel' },
            { rel: 'canonical', href: 'https://anilist.co/search/anime/this-season' },
          ],
          ...(data.Page.pageInfo.hasNextPage ? { next_cursor: encodeCursor(page + 1) } : {}),
          ...(data.Page.pageInfo.total !== null && data.Page.pageInfo.total !== undefined ? { total: data.Page.pageInfo.total } : {}),
        };
        return json(200, body);
      } catch (e) {
        return fail(e);
      }
    }

    if (path === '/uadp/v1/search') {
      const q = (params.get('q') ?? '').trim();
      if (q.length < 2) return error(400, 'q must be at least 2 characters');
      if (q.length > 200) return error(400, 'q is too long');
      const page = decodeCursor(params.get('cursor'));
      const perPage = pageSize(params);
      if (page === undefined) return error(400, 'Unreadable cursor');
      if (perPage === undefined) return error(400, `limit must be 1..${PAGE_MAX}`);
      try {
        const data = await client.query(MediaPageSchema, SEARCH_QUERY, { q, page, perPage });
        const body: UadpResponse = {
          items: data.Page.media.map((m) => seriesItem(m, nowS)),
          lang: 'en',
          links: [{ rel: 'up', node: 'channel', href: '/uadp/v1/channel' }],
          ...(data.Page.pageInfo.hasNextPage ? { next_cursor: encodeCursor(page + 1) } : {}),
        };
        return json(200, body, { 'cache-control': 'public, max-age=120' });
      } catch (e) {
        return fail(e);
      }
    }

    const series = /^\/uadp\/v1\/series\/(\d{1,9})(\/episodes)?$/.exec(path);
    if (series) {
      const id = Number(series[1]);
      const wantEpisodes = series[2] !== undefined;
      try {
        const data = await client.query(SeriesResultSchema, SERIES_QUERY, { id });
        const media = data.Media;
        if (!media || media.isAdult) return error(404, 'No such title');
        if (wantEpisodes) {
          const body: UadpResponse = {
            items: episodeItems(media, nowS),
            lang: 'en',
            links: [
              { rel: 'up', href: seriesPath(media), label: 'Series', uadp_type: 'uadp:media_item' },
              { rel: 'canonical', href: media.siteUrl },
            ],
          };
          return json(200, body);
        }
        const body: UadpResponse = {
          items: [seriesItem(media, nowS)],
          lang: 'en',
          links: [
            { rel: 'up', node: 'channel', href: '/uadp/v1/channel' },
            { rel: 'canonical', href: media.siteUrl },
          ],
        };
        return json(200, body);
      } catch (e) {
        return fail(e);
      }
    }

    return error(404, 'Not found');
  };
}
