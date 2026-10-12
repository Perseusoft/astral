import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  PlaybackSchema,
  UadpChannelSchema,
  UadpMediaItemSchema,
  UadpScheduleEntrySchema,
  resolvePlayback,
  type PlaybackCapabilities,
} from '@astral/uadp-core';
import {
  MediaPageSchema,
  SchedulePageSchema,
  SeriesResultSchema,
  type Media,
} from '../src/anilist';
import { LICENSED_DISTRIBUTORS, distributorOf, licensedWatchOn } from '../src/licensed';
import {
  channelObject,
  currentSeason,
  episodeItems,
  nextSeason,
  parseSeasonSlug,
  plainText,
  scheduleEntry,
  seasonSlug,
  seriesItem,
  watchOnOf,
} from '../src/map';

// ---------------------------------------------------------------------------
// Recorded AniList answers (scripts/record-fixtures.ts). The date is inside
// each file. Nothing here touches the network.
// ---------------------------------------------------------------------------

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url)), 'utf8')).data as T;

const season = MediaPageSchema.parse(fixture('season'));
const schedule = SchedulePageSchema.parse(fixture('schedule'));
const frieren = SeriesResultSchema.parse(fixture('series-154587')).Media!;
const NOW = 1791830000;

/** A macOS desktop: no CDM, YouTube and Vimeo framed, both playheads readable. */
const macDesktop: PlaybackCapabilities = {
  drm: [],
  providers: ['youtube', 'vimeo'],
  playhead_providers: ['youtube', 'vimeo'],
};

/** Every string value anywhere in an object, for the "no stream anywhere" sweep. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

describe('licensed.ts — the only place a watch link is made', () => {
  it('matches by registrable host, upgrades to https, and names the distributor', () => {
    expect(licensedWatchOn('http://www.crunchyroll.com/watch/G2XU04E88/the-journeys-end')).toEqual({
      url: 'https://www.crunchyroll.com/watch/G2XU04E88/the-journeys-end',
      name: 'Crunchyroll',
    });
    expect(distributorOf('https://www.netflix.com/title/81726714')?.name).toBe('Netflix');
    expect(distributorOf('https://tv.apple.com/show/x')?.name).toBe('Apple TV');
  });

  it('refuses every host not on the list — including the aggregators the clones use', () => {
    for (const url of [
      'https://gogoanime.example/watch/frieren-episode-1',
      'https://zoro.example/watch/frieren',
      'https://aniwatch.example/x',
      'https://9anime.example/x',
      'https://cdn.example/frieren/ep1.m3u8',
      'https://notcrunchyroll.com/x',
      'https://crunchyroll.com.evil.example/x',
      'ftp://crunchyroll.com/x',
      'javascript:alert(1)',
      'not a url',
    ]) {
      expect(licensedWatchOn(url), url).toBeUndefined();
    }
  });

  it('the list names rights holders and their licensed distributors, and nothing that merely hosts files', () => {
    for (const d of LICENSED_DISTRIBUTORS) {
      expect(d.host).toMatch(/^[a-z0-9.-]+\.[a-z]+$/);
      expect(d.host).not.toMatch(/gogo|zoro|aniwatch|9anime|animepahe|kissanime|hianime|consumet/);
    }
  });
});

describe('seriesItem — a title as uadp:media_item of type series', () => {
  it('validates against uadp-core for every title of a recorded season', () => {
    for (const m of season.Page.media) {
      const item = seriesItem(m, NOW);
      const r = UadpMediaItemSchema.safeParse(item);
      expect(r.success, `${m.id}: ${JSON.stringify(r.success ? '' : r.error.issues[0])}`).toBe(true);
      expect(item.type).toBe('series');
      expect(item.derived).toMatchObject({ by: 'service', from: m.siteUrl, method: 'declared' });
      expect(item.links?.some((l) => l.rel === 'canonical' && l.href === m.siteUrl)).toBe(true);
      expect(item.links?.some((l) => l.rel === 'collection' && l.href === `/uadp/v1/series/${m.id}/episodes`)).toBe(true);
      expect(item.label.length).toBeLessThanOrEqual(120);
    }
  });

  it('playback is origin-only, licensed, and resolves to "watch on" on every client — never a player', () => {
    const withLinks = season.Page.media.filter((m) => watchOnOf(m).length > 0);
    expect(withLinks.length).toBeGreaterThan(0);
    for (const m of withLinks) {
      const item = seriesItem(m, NOW);
      expect(item.playback).toBeDefined();
      expect(PlaybackSchema.safeParse(item.playback).success).toBe(true);
      expect(item.playback).toMatchObject({ mode: 'origin', reason: 'licensing' });
      expect(item.playback!.url).toBeUndefined();
      expect(item.playback!.embed_url).toBeUndefined();
      for (const w of item.playback!.watch_on) {
        expect(w.url.startsWith('https://')).toBe(true);
        expect(distributorOf(w.url)).toBeDefined();
      }
      const resolved = resolvePlayback(item.playback!, macDesktop);
      expect(resolved.mode).toBe('origin');
      expect(resolved).toMatchObject({ downgraded: false, reason: 'licensing' });
    }
  });

  it('a title with no licensed page has no playback at all — information, not a dead button', () => {
    const bare: Media = { ...frieren, externalLinks: [{ url: 'https://frieren-anime.jp/', site: 'Official Site', type: 'INFO' }] };
    const item = seriesItem(bare, NOW);
    expect(item.playback).toBeUndefined();
    expect(UadpMediaItemSchema.safeParse(item).success).toBe(true);
  });

  it('an unlicensed STREAMING link that reached the source data reaches no one through here', () => {
    const poisoned: Media = {
      ...frieren,
      externalLinks: [
        { url: 'https://gogoanime.example/category/frieren', site: 'Gogoanime', type: 'STREAMING' },
        { url: 'https://www.crunchyroll.com/series/GG5H5XQX4/frieren-beyond-journeys-end', site: 'Crunchyroll', type: 'STREAMING' },
      ],
    };
    const item = seriesItem(poisoned, NOW);
    expect(item.playback!.watch_on).toEqual([
      { url: 'https://www.crunchyroll.com/series/GG5H5XQX4/frieren-beyond-journeys-end', name: 'Crunchyroll' },
    ]);
    expect(JSON.stringify(item)).not.toContain('gogoanime');
  });

  it('nothing is invented: absent fields stay absent, a missing date is a declared stand-in', () => {
    const undated: Media = { ...frieren, startDate: null, averageScore: null, genres: [], description: null, episodes: null };
    const item = seriesItem(undated, NOW);
    expect(item.ts).toBe(NOW);
    expect(item.derived?.synthesized).toEqual(['$.ts']);
    expect(item.release_ts).toBeUndefined();
    expect(item.rating).toBeUndefined();
    expect(item.tags).toBeUndefined();
    expect(item.description).toBeUndefined();
    expect(item.episodes_total).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain('null');

    const dated = seriesItem(frieren, NOW);
    expect(dated.derived?.synthesized).toBeUndefined();
    expect(dated.ts).toBe(dated.release_ts);
  });

  it('description is plain text: tags gone, <br> a newline, entities decoded', () => {
    expect(plainText('A &amp; B<br><br>C <i>d</i>&#039;s')).toBe("A & B\n\nC d's");
    const item = seriesItem(season.Page.media[0]!, NOW);
    expect(item.description).not.toMatch(/<[a-z]/i);
  });
});

describe('episodeItems — per-episode licensed pages, or nothing', () => {
  it('Frieren has Crunchyroll episode pages: each becomes an episode that deep-links there', () => {
    const eps = episodeItems(frieren, NOW);
    expect(eps.length).toBeGreaterThan(0);
    const numbers = eps.map((e) => e.episode_number);
    expect(numbers.slice(0, 3)).toEqual([1, 2, 3]);
    for (const e of eps) {
      expect(UadpMediaItemSchema.safeParse(e).success).toBe(true);
      expect(e.type).toBe('episode');
      expect(e.series).toEqual({ id: 'anilist:154587', title: 'Frieren: Beyond Journey’s End' });
      expect(e.playback).toMatchObject({ mode: 'origin', reason: 'licensing' });
      expect(e.playback!.watch_on).toHaveLength(1);
      expect(e.playback!.watch_on[0]!.url).toMatch(/^https:\/\/www\.crunchyroll\.com\/watch\//);
      expect(e.derived?.synthesized).toEqual(['$.ts']);
      expect(e.links?.some((l) => l.rel === 'up' && l.href === '/uadp/v1/series/154587')).toBe(true);
    }
    expect(eps[0]!.title).toBe("The Journey's End");
  });

  it('a title with no streaming episodes has an empty list, not an invented one', () => {
    expect(episodeItems({ ...frieren, streamingEpisodes: [] }, NOW)).toEqual([]);
    expect(episodeItems({ ...frieren, streamingEpisodes: null }, NOW)).toEqual([]);
    const elsewhere: Media = {
      ...frieren,
      streamingEpisodes: [{ title: 'Episode 1', url: 'https://aniwatch.example/watch/1', thumbnail: null, site: 'Aniwatch' }],
    };
    expect(episodeItems(elsewhere, NOW)).toEqual([]);
  });
});

describe('scheduleEntry — the airing calendar as uadp:schedule_entry', () => {
  it('every recorded slot validates, is ordered by air time, and ts equals start_ts', () => {
    const entries = schedule.Page.airingSchedules
      .map((s) => scheduleEntry(s, NOW))
      .filter((e): e is NonNullable<typeof e> => e !== undefined);
    expect(entries.length).toBeGreaterThan(0);
    let last = 0;
    for (const e of entries) {
      const r = UadpScheduleEntrySchema.safeParse(e);
      expect(r.success, JSON.stringify(r.success ? '' : r.error.issues[0])).toBe(true);
      expect(e.ts).toBe(e.start_ts);
      expect(e.start_ts).toBeGreaterThanOrEqual(last);
      last = e.start_ts;
      expect(e.channel_id).toBe('anime-guide');
      expect(e.links?.some((l) => l.rel === 'item' && l.id === e.item_id)).toBe(true);
      if (e.end_ts !== undefined) expect(e.end_ts).toBeGreaterThan(e.start_ts);
      if (e.playback) expect(e.playback.mode).toBe('origin');
    }
  });

  it('an adult title is dropped from the schedule, since the query cannot filter it', () => {
    const slot = schedule.Page.airingSchedules[0]!;
    expect(scheduleEntry({ ...slot, media: { ...slot.media, isAdult: true } }, NOW)).toBeUndefined();
  });
});

describe('channelObject and seasons', () => {
  it('the channel validates, and its rails are the guide: today, this season, next season, search', () => {
    const c = channelObject(NOW);
    const r = UadpChannelSchema.safeParse(c);
    expect(r.success, JSON.stringify(r.success ? '' : r.error.issues[0])).toBe(true);
    expect(c.rails.map((x) => x.role)).toEqual(['schedule', 'season', 'season', 'search']);
    expect(c.rails[1]!.id).toBe('season/2026-fall');
    expect(c.rails[2]!.id).toBe('season/2027-winter');
    expect(c.playback).toBeUndefined();
  });

  it("AniList's calendar: quarters, and winter rolls the year", () => {
    expect(currentSeason(Date.UTC(2026, 9, 12) / 1000)).toEqual({ season: 'FALL', year: 2026 });
    expect(currentSeason(Date.UTC(2026, 0, 1) / 1000)).toEqual({ season: 'WINTER', year: 2026 });
    expect(nextSeason({ season: 'FALL', year: 2026 })).toEqual({ season: 'WINTER', year: 2027 });
    expect(seasonSlug({ season: 'SPRING', year: 2027 })).toBe('2027-spring');
    expect(parseSeasonSlug('2027-spring')).toEqual({ season: 'SPRING', year: 2027 });
    expect(parseSeasonSlug('spring-2027')).toBeUndefined();
    expect(parseSeasonSlug('2027-monsoon')).toBeUndefined();
  });
});

describe('the absolute constraint: no stream URL anywhere in anything this service emits', () => {
  it('sweeps every string of every object produced from every fixture', () => {
    const objects: unknown[] = [
      channelObject(NOW),
      ...season.Page.media.map((m) => seriesItem(m, NOW)),
      seriesItem(frieren, NOW),
      ...episodeItems(frieren, NOW),
      ...schedule.Page.airingSchedules.map((s) => scheduleEntry(s, NOW)),
    ];
    const all = strings(objects);
    expect(all.length).toBeGreaterThan(50);
    for (const s of all) {
      expect(s, s).not.toMatch(/gogo|zoro|aniwatch|9anime|hianime|animepahe|kissanime/i);
      if (/^https?:\/\//i.test(s)) {
        // A media container at the end of a URL path is a stream; `$.ts` in `synthesized` is not.
        expect(new URL(s).pathname, s).not.toMatch(/\.(m3u8|mpd|ts|mp4|webm|mkv)$/i);
        const host = new URL(s).hostname;
        const known =
          distributorOf(s) !== undefined ||
          /(^|\.)anilist\.co$/.test(host) ||
          /(^|\.)crunchyroll\.com$/.test(host) ||
          host === 's4.anilist.co' ||
          /(^|\.)ak\.crunchyroll\.com$/.test(host) ||
          host === 'anime-guide.invalid';
        expect(known, `unexpected host in output: ${host}`).toBe(true);
      }
    }
    for (const o of objects) {
      const p = (o as { playback?: { mode?: string; url?: string; embed_url?: string } }).playback;
      if (p) {
        expect(p.mode).toBe('origin');
        expect(p.url).toBeUndefined();
        expect(p.embed_url).toBeUndefined();
      }
    }
  });
});
