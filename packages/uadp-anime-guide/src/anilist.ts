import { z } from 'zod';

// ---------------------------------------------------------------------------
// AniList — the metadata source, and the only network this service talks to
//
// Why AniList and not Jikan (the unofficial MyAnimeList API), evaluated on
// 2026-10-12 from this machine:
//
//   - AniList answered every probe in under a second and set
//     `access-control-allow-origin: *`; api.jikan.moe resolved in DNS and
//     then never completed a TCP connect in four attempts over 25 s each.
//     A guide whose source is down is not a guide.
//   - One GraphQL round trip gives a season's catalog, the airing calendar
//     with exact timestamps (`airingSchedules`, `nextAiringEpisode`), and —
//     the part that makes this an honest channel — `externalLinks` of type
//     `STREAMING`, which are the moderator-curated pages of the licensed
//     distributors (Crunchyroll, Netflix, Hulu, Prime Video, …). Jikan has a
//     `/streaming` endpoint too, but a season + schedule + links walk costs
//     three or four REST calls per title.
//   - `streamingEpisodes` lists per-episode Crunchyroll pages with
//     thumbnails for titles Crunchyroll carries. Those are the deep links the
//     watch action follows. Nothing in either API is a stream URL, and this
//     file would not read one if there were (see licensed.ts).
//
// Terms, as published at docs.anilist.co/guide/terms-of-use (fetched
// 2026-10-12): free for non-commercial use and for commercial use under
// $150/month revenue; using the API "as a backup or data storage service"
// and "hoarding or mass collection" are prohibited; an app named after
// AniList must say it is unofficial. This service keeps a short-lived
// request-coalescing cache (TTL_MS below) and nothing on disk, is not a list
// or tracker service, and names AniList as the source on every object
// (`derived.by: "service"`, `derived.from: <anilist page>`).
//
// Rate limit, measured: `x-ratelimit-limit: 30` on every response, matching
// the documented degraded state ("limited to 30 requests per minute";
// nominal 90). Exceeding it earns a 429 with `Retry-After` and a one-minute
// timeout. The client below honours the header and refuses to call again
// until it passes, so one impatient user cannot get the service banned.
// ---------------------------------------------------------------------------

export const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

/** How long an identical query is answered from memory. Short on purpose: coalescing, not storage. */
export const TTL_MS = 10 * 60 * 1000;

/** Entries kept in the coalescing cache before the oldest is evicted. */
export const CACHE_ENTRIES_MAX = 256;

/**
 * Everything this service reads about a title. `isAdult` is requested so
 * that a schedule slot — which cannot be filtered server-side the way a
 * `media()` query can — is dropped in the mapper rather than shown.
 */
export const MEDIA_FIELDS = `
  id
  idMal
  title { romaji english native }
  format
  status
  episodes
  duration
  season
  seasonYear
  description(asHtml: false)
  coverImage { large extraLarge color }
  bannerImage
  genres
  averageScore
  siteUrl
  isAdult
  startDate { year month day }
  nextAiringEpisode { airingAt episode }
  externalLinks { url site type isDisabled }
`;

export const SEASON_QUERY = `query Season($season: MediaSeason!, $year: Int!, $page: Int!, $perPage: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { currentPage hasNextPage total }
    media(type: ANIME, season: $season, seasonYear: $year, isAdult: false, sort: POPULARITY_DESC) {
      ${MEDIA_FIELDS}
    }
  }
}`;

export const SCHEDULE_QUERY = `query Schedule($from: Int!, $to: Int!, $page: Int!, $perPage: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { currentPage hasNextPage total }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
      airingAt
      episode
      media { ${MEDIA_FIELDS} }
    }
  }
}`;

export const SERIES_QUERY = `query Series($id: Int!) {
  Media(id: $id, type: ANIME) {
    ${MEDIA_FIELDS}
    streamingEpisodes { title thumbnail url site }
  }
}`;

export const SEARCH_QUERY = `query Search($q: String!, $page: Int!, $perPage: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { currentPage hasNextPage total }
    media(type: ANIME, search: $q, isAdult: false, sort: SEARCH_MATCH) {
      ${MEDIA_FIELDS}
    }
  }
}`;

// ---------------------------------------------------------------------------
// Response shapes — what is read, and nothing more
// ---------------------------------------------------------------------------

const maybe = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional();

export const ExternalLinkSchema = z.object({
  url: z.string(),
  site: z.string(),
  type: maybe(z.string()),
  isDisabled: maybe(z.boolean()),
});
export type ExternalLink = z.infer<typeof ExternalLinkSchema>;

export const StreamingEpisodeSchema = z.object({
  title: maybe(z.string()),
  thumbnail: maybe(z.string()),
  url: maybe(z.string()),
  site: maybe(z.string()),
});
export type StreamingEpisode = z.infer<typeof StreamingEpisodeSchema>;

export const MediaSchema = z.object({
  id: z.number().int(),
  idMal: maybe(z.number().int()),
  title: z.object({ romaji: maybe(z.string()), english: maybe(z.string()), native: maybe(z.string()) }),
  format: maybe(z.string()),
  status: maybe(z.string()),
  episodes: maybe(z.number().int()),
  duration: maybe(z.number().int()),
  season: maybe(z.string()),
  seasonYear: maybe(z.number().int()),
  description: maybe(z.string()),
  coverImage: maybe(z.object({ large: maybe(z.string()), extraLarge: maybe(z.string()), color: maybe(z.string()) })),
  bannerImage: maybe(z.string()),
  genres: maybe(z.array(z.string())),
  averageScore: maybe(z.number()),
  siteUrl: z.string(),
  isAdult: maybe(z.boolean()),
  startDate: maybe(z.object({ year: maybe(z.number().int()), month: maybe(z.number().int()), day: maybe(z.number().int()) })),
  nextAiringEpisode: maybe(z.object({ airingAt: z.number().int(), episode: z.number().int() })),
  externalLinks: maybe(z.array(ExternalLinkSchema)),
  streamingEpisodes: maybe(z.array(StreamingEpisodeSchema)),
});
export type Media = z.infer<typeof MediaSchema>;

export const PageInfoSchema = z.object({
  currentPage: z.number().int(),
  hasNextPage: z.boolean(),
  total: maybe(z.number().int()),
});
export type PageInfo = z.infer<typeof PageInfoSchema>;

export const MediaPageSchema = z.object({
  Page: z.object({ pageInfo: PageInfoSchema, media: z.array(MediaSchema) }),
});
export type MediaPage = z.infer<typeof MediaPageSchema>;

export const AiringSlotSchema = z.object({
  airingAt: z.number().int(),
  episode: z.number().int(),
  media: MediaSchema,
});
export type AiringSlot = z.infer<typeof AiringSlotSchema>;

export const SchedulePageSchema = z.object({
  Page: z.object({ pageInfo: PageInfoSchema, airingSchedules: z.array(AiringSlotSchema) }),
});
export type SchedulePage = z.infer<typeof SchedulePageSchema>;

export const SeriesResultSchema = z.object({ Media: MediaSchema.nullable() });
export type SeriesResult = z.infer<typeof SeriesResultSchema>;

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/** What went wrong upstream, with enough for the HTTP layer to answer honestly. */
export class AniListError extends Error {
  readonly status: number;
  /** Seconds until AniList will take another request, when it said. */
  readonly retryAfterS: number | undefined;

  constructor(message: string, status: number, retryAfterS?: number) {
    super(message);
    this.name = 'AniListError';
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}

export interface AniListClientOptions {
  fetch?: typeof fetch;
  endpoint?: string;
  ttlMs?: number;
  /** Milliseconds, injectable for tests. */
  now?: () => number;
}

interface CacheEntry {
  until: number;
  data: unknown;
}

export class AniListClient {
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();
  /** Epoch ms before which no request is sent, after a 429. */
  private blockedUntil = 0;

  constructor(opts: AniListClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.endpoint = opts.endpoint ?? ANILIST_ENDPOINT;
    this.ttlMs = opts.ttlMs ?? TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  /** How many answers are being coalesced right now. For tests and a health line. */
  get cached(): number {
    return this.cache.size;
  }

  /**
   * Run one query and read its `data` through `schema`. Identical query +
   * variables within `ttlMs` is answered from memory without a request.
   * A 429 blocks every call until `Retry-After` has passed and surfaces as
   * an `AniListError` with the remaining seconds, so the HTTP layer can
   * send a 503 with the same header instead of hammering upstream.
   */
  async query<S extends z.ZodTypeAny>(
    schema: S,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<z.output<S>> {
    const key = `${query}\u0000${JSON.stringify(variables)}`;
    const now = this.now();
    const hit = this.cache.get(key);
    if (hit && hit.until > now) return hit.data as z.output<S>;

    if (this.blockedUntil > now) {
      throw new AniListError('AniList rate limit in effect', 429, Math.ceil((this.blockedUntil - now) / 1000));
    }

    let res: Response;
    try {
      res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      throw new AniListError(`AniList unreachable: ${e instanceof Error ? e.message : String(e)}`, 502);
    }

    if (res.status === 429) {
      const header = Number(res.headers.get('retry-after'));
      const retryAfterS = Number.isFinite(header) && header > 0 ? header : 60;
      this.blockedUntil = now + retryAfterS * 1000;
      throw new AniListError('AniList rate limit exceeded', 429, retryAfterS);
    }
    if (!res.ok) throw new AniListError(`AniList answered ${res.status}`, 502);

    let body: { data?: unknown; errors?: { message?: string }[] };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new AniListError('AniList answered something that is not JSON', 502);
    }
    if (body.errors && body.errors.length > 0) {
      throw new AniListError(body.errors.map((e) => e.message ?? 'error').join('; '), 502);
    }
    const parsed = schema.safeParse(body.data);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new AniListError(
        `AniList answered a shape this service does not read: ${first ? `${first.path.join('.')} ${first.message}` : 'unknown'}`,
        502,
      );
    }

    if (this.cache.size >= CACHE_ENTRIES_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { until: now + this.ttlMs, data: parsed.data });
    return parsed.data;
  }
}
