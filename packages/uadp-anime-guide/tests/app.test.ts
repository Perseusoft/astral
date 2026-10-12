import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  NavigationSchema,
  UadpChannelSchema,
  UadpManifestSchema,
  UadpMediaItemSchema,
  UadpResponseSchema,
  UadpScheduleEntrySchema,
  lintBlock,
} from '@astral/uadp-core';
import { AniListClient, AniListError, MediaPageSchema, SEASON_QUERY } from '../src/anilist';
import { createApp, dayWindow, decodeCursor, encodeCursor } from '../src/app';
import { MANIFEST } from '../src/manifest';

const raw = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url)), 'utf8')).data;

const NOW = 1791830000;

/**
 * A stand-in for graphql.anilist.co that answers from the fixtures by the
 * operation name in the query, and records what it was asked.
 */
function fakeAniList(overrides: { status?: number; headers?: Record<string, string>; body?: unknown } = {}) {
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    const req = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    calls.push(req);
    const op = /^query (\w+)/.exec(req.query)?.[1];
    const data =
      op === 'Season' ? raw('season') : op === 'Schedule' ? raw('schedule') : op === 'Series' ? raw('series-154587') : op === 'Search' ? raw('search') : null;
    const body = overrides.body ?? { data };
    return new Response(JSON.stringify(body), {
      status: overrides.status ?? 200,
      headers: { 'content-type': 'application/json', ...(overrides.headers ?? {}) },
    });
  };
  return { fetchImpl, calls };
}

function app(overrides?: Parameters<typeof fakeAniList>[0]) {
  const fake = fakeAniList(overrides);
  const client = new AniListClient({ fetch: fake.fetchImpl, now: () => NOW * 1000 });
  return { handle: createApp({ client, now: () => NOW, random: (n) => new Uint8Array(n) }), calls: fake.calls, client };
}

const parse = (r: { body: string }) => JSON.parse(r.body) as Record<string, unknown>;

/**
 * `UadpResponseSchema` reads `items` as base objects and, being a plain
 * (non-strict) object schema, strips every type-specific key on the way. The
 * envelope is validated with it; the items are read from the raw JSON.
 */
const items = (r: { body: string }) => (parse(r) as { items: Record<string, unknown>[] }).items;

describe('manifest', () => {
  it('is a valid UADP manifest whose navigation passes the publisher lint', () => {
    const r = UadpManifestSchema.safeParse(MANIFEST);
    expect(r.success, JSON.stringify(r.success ? '' : r.error.issues)).toBe(true);
    const lint = lintBlock(NavigationSchema, MANIFEST.navigation);
    expect(lint.ok, JSON.stringify(lint.issues)).toBe(true);
  });

  it('declares exactly the types it returns and a cursor pagination', () => {
    expect(MANIFEST.schema_types).toEqual(['uadp:channel', 'uadp:media_item', 'uadp:schedule_entry']);
    expect(MANIFEST.pagination.strategy).toBe('cursor');
    // The agent-facing sentences this service exists to get right.
    expect(JSON.stringify(MANIFEST.ai_hints)).toMatch(/never fetch, construct or guess a stream url/i);
    expect(JSON.stringify(MANIFEST.ai_hints)).toMatch(/anilist/i);
  });
});

describe('routes', () => {
  it('serves the manifest at the well-known path', async () => {
    const { handle } = app();
    const r = await handle('GET', '/.well-known/uadp.json');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/json/);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(UadpManifestSchema.safeParse(parse(r)).success).toBe(true);
  });

  it('/uadp/v1/channel is one uadp:channel in a node envelope, with no upstream call', async () => {
    const { handle, calls } = app();
    const r = await handle('GET', '/uadp/v1/channel');
    expect(r.status).toBe(200);
    const body = UadpResponseSchema.parse(parse(r));
    expect(body.node).toBe('channel');
    expect(body.lang).toBe('en');
    expect(body.items).toHaveLength(1);
    expect(UadpChannelSchema.safeParse(items(r)[0]).success).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('/uadp/v1/schedule asks for the UTC day and answers schedule entries', async () => {
    const { handle, calls } = app();
    const r = await handle('GET', '/uadp/v1/schedule?day=2026-10-16');
    expect(r.status).toBe(200);
    const body = UadpResponseSchema.parse(parse(r));
    expect(body.node).toBe('schedule');
    expect(body.items.length).toBeGreaterThan(0);
    for (const i of items(r)) expect(UadpScheduleEntrySchema.safeParse(i).success).toBe(true);
    expect(calls[0]!.variables).toMatchObject({ from: 1792108800, to: 1792195200, page: 1, perPage: 25 });
    expect(body.links?.some((l) => l.rel === 'up' && l.node === 'channel')).toBe(true);
  });

  it('/uadp/v1/season defaults to the current season, pages by cursor, and reads ?season=', async () => {
    const { handle, calls } = app();
    const first = await handle('GET', '/uadp/v1/season');
    expect(first.status).toBe(200);
    const body = UadpResponseSchema.parse(parse(first));
    expect(body.node).toBe('season');
    for (const i of items(first)) expect(UadpMediaItemSchema.safeParse(i).success).toBe(true);
    expect(calls[0]!.variables).toMatchObject({ season: 'FALL', year: 2026, page: 1 });
    // The fixture says hasNextPage: true, so a cursor is issued, and it is opaque.
    expect(body.next_cursor).toBeDefined();
    expect(body.next_cursor).not.toContain('2');
    expect(decodeCursor(body.next_cursor!)).toBe(2);

    const second = await handle('GET', `/uadp/v1/season?season=2027-winter&cursor=${body.next_cursor}&limit=10`);
    expect(second.status).toBe(200);
    expect(calls[1]!.variables).toMatchObject({ season: 'WINTER', year: 2027, page: 2, perPage: 10 });
  });

  it('/uadp/v1/series/:id and /episodes answer one series and its licensed episodes', async () => {
    const { handle } = app();
    const s = await handle('GET', '/uadp/v1/series/154587');
    expect(s.status).toBe(200);
    expect(UadpResponseSchema.safeParse(parse(s)).success).toBe(true);
    expect(items(s)).toHaveLength(1);
    expect(items(s)[0]).toMatchObject({ uadp_type: 'uadp:media_item', type: 'series', id: 'anilist:154587' });

    const e = await handle('GET', '/uadp/v1/series/154587/episodes');
    expect(e.status).toBe(200);
    const episodes = UadpResponseSchema.parse(parse(e));
    expect(episodes.items.length).toBeGreaterThan(0);
    expect(items(e)[0]).toMatchObject({ type: 'episode', episode_number: 1 });
    expect(episodes.links?.some((l) => l.rel === 'up' && l.href === '/uadp/v1/series/154587')).toBe(true);
  });

  it('/uadp/v1/search needs two characters and answers series', async () => {
    const { handle, calls } = app();
    expect((await handle('GET', '/uadp/v1/search?q=a')).status).toBe(400);
    expect((await handle('GET', '/uadp/v1/search')).status).toBe(400);
    const r = await handle('GET', '/uadp/v1/search?q=apothecary');
    expect(r.status).toBe(200);
    expect(calls[0]!.variables).toMatchObject({ q: 'apothecary' });
    const body = UadpResponseSchema.parse(parse(r));
    expect(body.items.length).toBeGreaterThan(0);
  });

  it('the challenge is a nonce and an honest sentence; health is a line', async () => {
    const { handle } = app();
    const c = await handle('POST', '/uadp/v1/auth/challenge');
    expect(c.status).toBe(200);
    expect(parse(c)).toMatchObject({ nonce: '0'.repeat(32), expires_ts: NOW + 300 });
    expect(c.headers['cache-control']).toBe('no-store');
    expect((await handle('GET', '/health')).status).toBe(200);
  });

  it('refuses what it does not serve', async () => {
    const { handle } = app();
    expect((await handle('GET', '/')).status).toBe(404);
    expect((await handle('GET', '/uadp/v1/series/not-a-number')).status).toBe(404);
    expect((await handle('GET', '/uadp/v1/series/1234567890123')).status).toBe(404);
    expect((await handle('POST', '/uadp/v1/season')).status).toBe(405);
    expect((await handle('GET', '/uadp/v1/season?season=soon')).status).toBe(400);
    expect((await handle('GET', '/uadp/v1/season?cursor=%%%')).status).toBe(400);
    expect((await handle('GET', '/uadp/v1/season?limit=999')).status).toBe(400);
    expect((await handle('GET', '/uadp/v1/schedule?day=tomorrow')).status).toBe(400);
    expect((await handle('OPTIONS', '/uadp/v1/season')).status).toBe(204);
  });
});

describe('upstream failure is answered in kind', () => {
  it('a 429 from AniList is a 503 here with the same Retry-After, and no second request until it passes', async () => {
    const { handle, calls, client } = app({ status: 429, headers: { 'retry-after': '42' } });
    const r = await handle('GET', '/uadp/v1/season');
    expect(r.status).toBe(503);
    expect(r.headers['retry-after']).toBe('42');
    expect(r.headers['cache-control']).toBe('no-store');
    const again = await handle('GET', '/uadp/v1/schedule');
    expect(again.status).toBe(503);
    expect(again.headers['retry-after']).toBe('42');
    expect(calls).toHaveLength(1);
    await expect(client.query(MediaPageSchema, SEASON_QUERY, {})).rejects.toBeInstanceOf(AniListError);
  });

  it('a GraphQL error or an unreadable shape is a 502, never a half answer', async () => {
    const errors = app({ body: { errors: [{ message: 'Too complex' }] } });
    expect((await errors.handle('GET', '/uadp/v1/season')).status).toBe(502);
    const shape = app({ body: { data: { Page: { media: 'nope' } } } });
    expect((await shape.handle('GET', '/uadp/v1/season')).status).toBe(502);
    const html = app({ status: 500 });
    expect((await html.handle('GET', '/uadp/v1/season')).status).toBe(502);
  });

  it('identical requests within the TTL are coalesced into one upstream call', async () => {
    const { handle, calls } = app();
    await handle('GET', '/uadp/v1/season');
    await handle('GET', '/uadp/v1/season');
    await handle('GET', '/uadp/v1/season?season=2026-fall');
    expect(calls).toHaveLength(1);
  });
});

describe('cursor and day window', () => {
  it('a cursor is opaque, round-trips, and refuses what is not a page', () => {
    expect(decodeCursor(encodeCursor(7))).toBe(7);
    expect(decodeCursor(null)).toBe(1);
    expect(decodeCursor('')).toBe(1);
    expect(decodeCursor('bm90IGpzb24')).toBeUndefined();
    expect(decodeCursor(Buffer.from('{"p":0}').toString('base64url'))).toBeUndefined();
    expect(decodeCursor(Buffer.from('{"p":"2"}').toString('base64url'))).toBeUndefined();
  });

  it('a day is a UTC window of 86 400 s, today when absent', () => {
    // 1792108800 is 2026-10-16T00:00:00Z — the window the schedule fixture was recorded for.
    expect(dayWindow('2026-10-16', NOW)).toEqual({ from: 1792108800, to: 1792195200, day: '2026-10-16' });
    expect(dayWindow(null, 1792108800 + 3600)).toEqual({ from: 1792108800, to: 1792195200, day: '2026-10-16' });
    expect(dayWindow('2026-13-40', NOW)).toBeUndefined();
    expect(dayWindow('yesterday', NOW)).toBeUndefined();
  });
});
