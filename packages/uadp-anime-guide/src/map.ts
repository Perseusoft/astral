import {
  PLAYBACK_FLOOR,
  type Derived,
  type Playback,
  type UadpChannel,
  type UadpMediaItem,
  type UadpScheduleEntry,
  type WatchOn,
} from '@astral/uadp-core';
import type { AiringSlot, Media, StreamingEpisode } from './anilist';
import { licensedWatchOn } from './licensed';

// ---------------------------------------------------------------------------
// AniList → UADP
//
// Pure functions: the same AniList object and the same `now` give the same
// UADP object, so the tests run on recorded responses and never on the
// network. Three rules shape everything here:
//
//   1. Every object carries `derived` with `by: "service"` and `from` the
//      AniList page. This service is a UADP publisher, but the catalog is
//      not its own: it is read from a documented API, and §24 of
//      UADP_Flexibility.md has the word for a service that derives from a
//      non-UADP source and says so. A client shows "data from AniList" and
//      offers no write-through (no "add to my list") — there is none.
//   2. `playback` is always `mode: "origin"`. This service streams nothing,
//      embeds nothing, and says why (`reason: "licensing"`): the rights
//      holders stream through their own players. `watch_on` lists their
//      pages, from `licensed.ts`, and when no licensed page exists the item
//      simply has no `playback` — information, not a dead button.
//   3. Nothing is invented. A field AniList did not state is absent, never
//      defaulted (§6.2). Where the base contract demands a `ts` and AniList
//      gave no date, retrieval time stands in and `derived.synthesized`
//      says so.
// ---------------------------------------------------------------------------

export const SERVICE_ID = 'anime-guide';
export const SERVICE_SLUG = 'anime_guide';
export const ENGINE = 'anime-guide/0.1.0';
export const CHANNEL_ID = 'anime-guide';

/** `label` is one line and at most this long (UADP_Flexibility.md §17.7). */
export const LABEL_MAX_CHARS = 120;

export type Season = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';
const SEASONS: readonly Season[] = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];

export interface SeasonRef {
  season: Season;
  year: number;
}

/** AniList's calendar: Jan–Mar winter, Apr–Jun spring, Jul–Sep summer, Oct–Dec fall. */
export function currentSeason(nowS: number): SeasonRef {
  const d = new Date(nowS * 1000);
  const season = SEASONS[Math.floor(d.getUTCMonth() / 3)] as Season;
  return { season, year: d.getUTCFullYear() };
}

export function nextSeason(ref: SeasonRef): SeasonRef {
  const i = SEASONS.indexOf(ref.season);
  return i === 3 ? { season: 'WINTER', year: ref.year + 1 } : { season: SEASONS[i + 1] as Season, year: ref.year };
}

/** `2026-fall` — the slug a rail id and a query parameter share. */
export function seasonSlug(ref: SeasonRef): string {
  return `${ref.year}-${ref.season.toLowerCase()}`;
}

export function parseSeasonSlug(slug: string): SeasonRef | undefined {
  const m = /^(\d{4})-(winter|spring|summer|fall)$/.exec(slug);
  if (!m) return undefined;
  return { year: Number(m[1]), season: m[2]!.toUpperCase() as Season };
}

export function seasonLabel(ref: SeasonRef): string {
  const word = ref.season.charAt(0) + ref.season.slice(1).toLowerCase();
  return `${word} ${ref.year}`;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#039;': "'",
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

/**
 * AniList descriptions are HTML even with `asHtml: false` (`<br>`, `<i>`,
 * entities). UADP prose is plain text: tags go, `<br>` becomes a newline,
 * runs of blank lines collapse to one.
 */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#039|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function oneLine(s: string, max: number): string {
  const squashed = s.replace(/\s+/g, ' ').trim();
  if (squashed.length <= max) return squashed;
  return `${squashed.slice(0, max - 1).trimEnd()}…`;
}

/** English title when AniList has one, else romaji, else native: the order a Western guide reads in. */
export function displayTitle(media: Media): string {
  return media.title.english ?? media.title.romaji ?? media.title.native ?? `AniList #${media.id}`;
}

/** Unix seconds of the start date when AniList knows at least the year; `undefined` otherwise. */
export function startTs(media: Media): number | undefined {
  const d = media.startDate;
  if (!d || d.year === null || d.year === undefined) return undefined;
  return Math.floor(Date.UTC(d.year, (d.month ?? 1) - 1, d.day ?? 1) / 1000);
}

// ---------------------------------------------------------------------------
// Provenance and playback
// ---------------------------------------------------------------------------

function mark(media: Media, nowS: number, signals: string[], synthesized?: string[]): Derived {
  return {
    by: 'service',
    from: media.siteUrl,
    method: 'declared',
    engine: ENGINE,
    ts: nowS,
    signals,
    ...(synthesized && synthesized.length > 0 ? { synthesized } : {}),
  };
}

/**
 * The licensed pages where a title can be watched, from AniList's
 * `STREAMING` links, deduplicated by URL and capped at the floor. Order is
 * AniList's, which lists the primary distributor first in every probe.
 */
export function watchOnOf(media: Media): WatchOn[] {
  const out: WatchOn[] = [];
  const seen = new Set<string>();
  for (const link of media.externalLinks ?? []) {
    if (link.type !== 'STREAMING' || link.isDisabled) continue;
    const w = licensedWatchOn(link.url);
    if (!w || seen.has(w.url)) continue;
    seen.add(w.url);
    out.push(w);
    if (out.length >= PLAYBACK_FLOOR.watch_on_max) break;
  }
  return out;
}

/** `origin` playback over the title's licensed pages, or `undefined` when there are none. */
export function seriesPlayback(media: Media): Playback | undefined {
  const watch_on = watchOnOf(media);
  if (watch_on.length === 0) return undefined;
  return { mode: 'origin', reason: 'licensing', watch_on };
}

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

export function seriesId(media: Media): string {
  return `anilist:${media.id}`;
}

export function seriesPath(media: Media): string {
  return `/uadp/v1/series/${media.id}`;
}

function ext(media: Media): Record<string, unknown> {
  const title: Record<string, string> = {};
  if (media.title.romaji) title.romaji = media.title.romaji;
  if (media.title.english) title.english = media.title.english;
  if (media.title.native) title.native = media.title.native;
  const bag: Record<string, unknown> = { anilist_id: media.id, title };
  if (media.idMal !== null && media.idMal !== undefined) bag.mal_id = media.idMal;
  if (media.format) bag.format = media.format;
  if (media.status) bag.status = media.status;
  if (media.season) bag.season = media.season;
  if (media.seasonYear !== null && media.seasonYear !== undefined) bag.season_year = media.seasonYear;
  if (media.genres && media.genres.length > 0) bag.genres = media.genres;
  if (media.averageScore !== null && media.averageScore !== undefined) bag.average_score = media.averageScore;
  if (media.coverImage?.color) bag.color = media.coverImage.color;
  if (media.nextAiringEpisode) {
    bag.next_episode = { number: media.nextAiringEpisode.episode, airing_ts: media.nextAiringEpisode.airingAt };
  }
  return bag;
}

/** A title as a `uadp:media_item` of type `series`. */
export function seriesItem(media: Media, nowS: number): UadpMediaItem {
  const title = displayTitle(media);
  const released = startTs(media);
  const playback = seriesPlayback(media);
  const signals = ['anilist:Media'];
  if (playback) signals.push('anilist:externalLinks.STREAMING');
  const item: UadpMediaItem = {
    uadp_type: 'uadp:media_item',
    uadp_version: '1.0',
    id: seriesId(media),
    ts: released ?? nowS,
    label: oneLine(title, LABEL_MAX_CHARS),
    ext: { [SERVICE_SLUG]: ext(media) },
    lang: 'en',
    type: 'series',
    title,
    links: [
      { rel: 'canonical', href: media.siteUrl },
      { rel: 'collection', href: `${seriesPath(media)}/episodes`, label: 'Episodes', uadp_type: 'uadp:media_item' },
    ],
    derived: mark(media, nowS, signals, released === undefined ? ['$.ts'] : undefined),
  };
  if (media.description) item.description = plainText(media.description);
  if (media.duration !== null && media.duration !== undefined) item.duration_s = media.duration * 60;
  if (media.coverImage?.extraLarge ?? media.coverImage?.large) {
    item.poster_url = (media.coverImage?.extraLarge ?? media.coverImage?.large) as string;
    item.thumbnail_url = item.poster_url;
  }
  if (media.bannerImage) {
    item.backdrop_url = media.bannerImage;
    item.thumbnail_url = media.bannerImage;
  }
  if (released !== undefined) item.release_ts = released;
  if (media.averageScore !== null && media.averageScore !== undefined) item.rating = media.averageScore / 10;
  if (media.genres && media.genres.length > 0) item.tags = media.genres;
  if (media.episodes !== null && media.episodes !== undefined) item.episodes_total = media.episodes;
  if (playback) item.playback = playback;
  return item;
}

const EPISODE_NUMBER = /^\s*(?:episode|ep\.?)\s*(\d+)\s*[-–:]?\s*(.*)$/i;

/**
 * The episodes a title has licensed pages for, from `streamingEpisodes`.
 * Only episodes whose page is on a licensed host become items; a title
 * with none has no episode list, and that is the honest statement — AniList
 * states nothing per episode for it, and this service does not invent
 * "Episode 1…N" rows that lead nowhere.
 */
export function episodeItems(media: Media, nowS: number): UadpMediaItem[] {
  const series = { id: seriesId(media), title: displayTitle(media) };
  const out: UadpMediaItem[] = [];
  (media.streamingEpisodes ?? []).forEach((ep: StreamingEpisode, index: number) => {
    if (!ep.url) return;
    const w = licensedWatchOn(ep.url);
    if (!w) return;
    const m = ep.title ? EPISODE_NUMBER.exec(ep.title) : null;
    const number = m ? Number(m[1]) : index + 1;
    const epTitle = m && m[2] ? m[2].trim() : (ep.title ?? `Episode ${number}`);
    const item: UadpMediaItem = {
      uadp_type: 'uadp:media_item',
      uadp_version: '1.0',
      id: `${series.id}/ep/${number}`,
      ts: nowS,
      label: oneLine(`${series.title} — Episode ${number}${epTitle ? `: ${epTitle}` : ''}`, LABEL_MAX_CHARS),
      ext: { [SERVICE_SLUG]: { anilist_id: media.id, episode: number, site: ep.site ?? w.name } },
      lang: 'en',
      type: 'episode',
      title: epTitle || `Episode ${number}`,
      series,
      episode_number: number,
      links: [
        { rel: 'up', href: seriesPath(media), label: series.title, uadp_type: 'uadp:media_item' },
        { rel: 'canonical', href: media.siteUrl },
      ],
      playback: { mode: 'origin', reason: 'licensing', watch_on: [w] },
      // No date per episode in AniList: retrieval time stands in, and says so.
      derived: mark(media, nowS, ['anilist:streamingEpisodes'], ['$.ts']),
    };
    if (ep.thumbnail) item.thumbnail_url = ep.thumbnail;
    if (media.duration !== null && media.duration !== undefined) item.duration_s = media.duration * 60;
    out.push(item);
  });
  return out;
}

/**
 * One airing slot as a `uadp:schedule_entry`. `undefined` for adult titles:
 * `airingSchedules` cannot be filtered server-side the way `media()` can.
 */
export function scheduleEntry(slot: AiringSlot, nowS: number): UadpScheduleEntry | undefined {
  const media = slot.media;
  if (media.isAdult) return undefined;
  const title = displayTitle(media);
  const playback = seriesPlayback(media);
  const entry: UadpScheduleEntry = {
    uadp_type: 'uadp:schedule_entry',
    uadp_version: '1.0',
    id: `${seriesId(media)}/airing/${slot.episode}`,
    ts: slot.airingAt,
    label: oneLine(`${title} — Episode ${slot.episode}`, LABEL_MAX_CHARS),
    ext: { [SERVICE_SLUG]: { anilist_id: media.id, episode: slot.episode } },
    lang: 'en',
    start_ts: slot.airingAt,
    title,
    episode_number: slot.episode,
    item_id: seriesId(media),
    channel_id: CHANNEL_ID,
    links: [
      { rel: 'item', href: seriesPath(media), id: seriesId(media), label: title, uadp_type: 'uadp:media_item' },
      { rel: 'canonical', href: media.siteUrl },
    ],
    derived: mark(media, nowS, ['anilist:AiringSchedule', ...(playback ? ['anilist:externalLinks.STREAMING'] : [])]),
  };
  if (media.duration !== null && media.duration !== undefined) entry.end_ts = slot.airingAt + media.duration * 60;
  const art = media.bannerImage ?? media.coverImage?.extraLarge ?? media.coverImage?.large;
  if (art) entry.thumbnail_url = art;
  if (playback) entry.playback = playback;
  return entry;
}

/** The channel itself: a name, art, and the rails a TV draws. */
export function channelObject(nowS: number): UadpChannel {
  const current = currentSeason(nowS);
  const next = nextSeason(current);
  return {
    uadp_type: 'uadp:channel',
    uadp_version: '1.0',
    id: CHANNEL_ID,
    ts: nowS,
    label: 'Anime Guide',
    ext: { [SERVICE_SLUG]: { source: 'AniList', source_url: 'https://anilist.co' } },
    lang: 'en',
    name: 'Anime Guide',
    description:
      'What is airing, what is new this season, and where each title is licensed to stream. Browse here; watch where the rights are.',
    kind: 'vod',
    rails: [
      { id: 'airing', label: 'Airing today', href: '/uadp/v1/schedule', node: 'schedule', role: 'schedule', returns: ['uadp:schedule_entry'] },
      { id: `season/${seasonSlug(current)}`, label: seasonLabel(current), href: `/uadp/v1/season?season=${seasonSlug(current)}`, node: 'season', role: 'season', returns: ['uadp:media_item'] },
      { id: `season/${seasonSlug(next)}`, label: `Coming: ${seasonLabel(next)}`, href: `/uadp/v1/season?season=${seasonSlug(next)}`, role: 'season', returns: ['uadp:media_item'] },
      { id: 'search', label: 'Search', href: '/uadp/v1/search', role: 'search', returns: ['uadp:media_item'] },
    ],
    links: [{ rel: 'canonical', href: 'https://anilist.co/search/anime' }],
  };
}
