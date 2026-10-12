import { describe, expect, it } from 'vitest';
import {
  PlaybackSchema,
  UadpChannelSchema,
  UadpMediaItemSchema,
  UadpScheduleEntrySchema,
  ignoredKeyPath,
  lintBlock,
  playbackFromLegacy,
  playbackOf,
  readBlock,
  resolvePlayback,
  type Playback,
  type PlaybackCapabilities,
} from '../src/index';

// What `crates/prism` emits for a real page (tests/snapshots/youtube_video.json),
// trimmed to the envelope. No `playback`: prism predates the block.
const youtube = {
  uadp_type: 'uadp:media_item',
  uadp_version: '1.0',
  id: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  ts: 1256453853,
  label: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
  ext: {},
  lang: 'en',
  type: 'video',
  title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
  description: 'The official video for “Never Gonna Give You Up” by Rick Astley.',
  embed_url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
  thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
  release_ts: 1256453853,
  links: [{ rel: 'canonical', href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
  derived: {
    by: 'client',
    from: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    method: 'declared',
    engine: 'prism/0.1.8',
    ts: 1791400000,
    signals: ['json-ld:VideoObject', 'og:video.other', 'og:video', 'html:lang', 'meta:description', 'link:canonical'],
  },
};

/** The Crunchyroll case: an episode a rights holder streams only through its own player. */
const originOnly: Playback = {
  mode: 'origin',
  reason: 'licensing',
  watch_on: [
    { url: 'https://www.crunchyroll.com/watch/G2XU04E88/the-journeys-end', name: 'Crunchyroll' },
    { url: 'https://www.netflix.com/title/81726714', name: 'Netflix' },
  ],
};

const clearHls: Playback = {
  mode: 'stream',
  url: 'https://cdn.example.tv/live/main.m3u8',
  format: 'hls',
  watch_on: [{ url: 'https://example.tv/live', name: 'Example TV' }],
};

const widevineDash: Playback = {
  mode: 'stream',
  url: 'https://cdn.example.tv/vod/ep1.mpd',
  format: 'dash',
  drm: { systems: ['widevine', 'playready'] },
  watch_on: [{ url: 'https://example.tv/ep1', name: 'Example TV' }],
};

const youtubeEmbed: Playback = {
  mode: 'embed',
  embed_url: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  provider: 'youtube',
  playhead: 'readable',
  watch_on: [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', name: 'YouTube' }],
};

/** A macOS desktop today: no CDM in WKWebView, YouTube framed through the loopback origin, its playhead readable. */
const macDesktop: PlaybackCapabilities = {
  drm: [],
  providers: ['youtube', 'vimeo'],
  playhead_providers: ['youtube', 'vimeo'],
  providerFor: (u) => (/youtube(-nocookie)?\.com/.test(u) ? 'youtube' : /vimeo\.com/.test(u) ? 'vimeo' : undefined),
};

/** A client with a working Widevine CDM (Chrome-based, or a future WebView2 build). */
const widevineClient: PlaybackCapabilities = { ...macDesktop, drm: ['widevine'] };

describe('uadp:media_item — the type prism already emits, now with a schema', () => {
  it('reads what prism emits for a video page, untouched', () => {
    const r = UadpMediaItemSchema.safeParse(youtube);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.type).toBe('video');
    expect(r.data.embed_url).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    // Nothing was invented: no playback block, no tags, no progress.
    expect(r.data.playback).toBeUndefined();
    expect(r.data.tags).toBeUndefined();
  });

  it('a series is one type with container fields, not a second type', () => {
    const series = {
      ...youtube,
      id: 'anilist:154587',
      type: 'series',
      title: 'Frieren: Beyond Journey’s End',
      episodes_total: 28,
      poster_url: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587.jpg',
      embed_url: undefined,
      derived: undefined,
      links: [{ rel: 'collection', href: '/uadp/v1/series/154587/episodes', label: 'Episodes' }],
      playback: originOnly,
    };
    expect(UadpMediaItemSchema.safeParse(series).success).toBe(true);
    const episode = {
      ...series,
      id: 'anilist:154587/ep/1',
      type: 'episode',
      episode_number: 1,
      series: { id: 'anilist:154587', title: 'Frieren: Beyond Journey’s End' },
      links: [{ rel: 'up', href: '/uadp/v1/series/154587' }],
    };
    expect(UadpMediaItemSchema.safeParse(episode).success).toBe(true);
  });

  it('a kind the client has no card for fails the item, by design (§23.7, required word)', () => {
    expect(UadpMediaItemSchema.safeParse({ ...youtube, type: 'hologram' }).success).toBe(false);
  });
});

describe('playback — stream / embed / origin, and the floor they share', () => {
  it('all three modes validate, and every one of them names where a human watches', () => {
    for (const p of [originOnly, clearHls, widevineDash, youtubeEmbed]) {
      expect(PlaybackSchema.safeParse(p).success).toBe(true);
    }
    expect(PlaybackSchema.safeParse({ ...clearHls, watch_on: [] }).success).toBe(false);
    expect(PlaybackSchema.safeParse({ mode: 'origin' }).success).toBe(false);
  });

  it('a mode and the URL it needs are one statement', () => {
    expect(PlaybackSchema.safeParse({ ...clearHls, url: undefined }).success).toBe(false);
    expect(PlaybackSchema.safeParse({ ...youtubeEmbed, embed_url: undefined }).success).toBe(false);
  });

  it('a URL is http(s) or nothing — never a scheme that runs', () => {
    expect(PlaybackSchema.safeParse({ ...clearHls, url: 'javascript:alert(1)' }).success).toBe(false);
    expect(PlaybackSchema.safeParse({ ...originOnly, watch_on: [{ url: 'crunchyroll://watch/1', name: 'App' }] }).success).toBe(false);
    expect(PlaybackSchema.safeParse({ ...youtubeEmbed, embed_url: 'data:text/html,<script>' }).success).toBe(false);
  });

  it('a DRM system or a provider is a token, never free text, and the list is open', () => {
    expect(PlaybackSchema.safeParse({ ...widevineDash, drm: { systems: ['com.widevine.alpha'] } }).success).toBe(false);
    expect(PlaybackSchema.safeParse({ ...widevineDash, drm: { systems: ['has space'] } }).success).toBe(false);
    // A system this client has never heard of is still a valid token: it simply will not match.
    expect(PlaybackSchema.safeParse({ ...widevineDash, drm: { systems: ['nextgen-cdm'] } }).success).toBe(true);
    expect(PlaybackSchema.safeParse({ ...widevineDash, drm: { systems: [] } }).success).toBe(false);
  });

  it('a mode word this client has never seen costs the mode, not the item — it reads as origin (§23.7)', () => {
    const newer = { ...clearHls, mode: 'multicast' };
    const read = readBlock(PlaybackSchema, newer);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.data.mode).toBeUndefined();
    expect(read.ignored.map(ignoredKeyPath)).toEqual(['mode: multicast']);
    expect(resolvePlayback(read.data, macDesktop).mode).toBe('origin');
    // …and a publisher is told, loudly.
    expect(lintBlock(PlaybackSchema, newer).ok).toBe(false);
  });

  it('an unknown key is dropped and reported; the block survives', () => {
    const read = readBlock(PlaybackSchema, { ...originOnly, license_url: 'https://x.example/lic' });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.ignored.map(ignoredKeyPath)).toEqual(['license_url']);
    expect(JSON.stringify(read.data)).not.toContain('x.example');
  });
});

describe('resolvePlayback — the service declares, the client decides', () => {
  it('a clear stream plays here and its position is always recoverable', () => {
    const r = resolvePlayback(clearHls, macDesktop);
    expect(r).toMatchObject({ mode: 'stream', url: clearHls.url, format: 'hls', live: false, resumable: true });
  });

  it('a DRM stream on a client with no CDM falls to the floor and says why — never a black rectangle', () => {
    expect(resolvePlayback(widevineDash, macDesktop)).toEqual({
      mode: 'origin',
      watch_on: widevineDash.watch_on,
      reason: 'drm',
      downgraded: true,
    });
    expect(resolvePlayback(widevineDash, widevineClient).mode).toBe('stream');
    // FairPlay-only content on a Widevine client is the same floor.
    const fairplay = { ...widevineDash, drm: { systems: ['fairplay'] } };
    expect(resolvePlayback(fairplay, widevineClient)).toMatchObject({ mode: 'origin', reason: 'drm' });
  });

  it('an embed is framed only for a provider the client knows, and PiP handoff is promised only when both sides can read the playhead', () => {
    const r = resolvePlayback(youtubeEmbed, macDesktop);
    expect(r).toMatchObject({ mode: 'embed', provider: 'youtube', resumable: true });

    // The service says readable; the client cannot speak that provider's dialect.
    const mute: PlaybackCapabilities = { ...macDesktop, playhead_providers: [] };
    expect(resolvePlayback(youtubeEmbed, mute)).toMatchObject({ mode: 'embed', resumable: false });

    // The client could read it; the service never said it was readable.
    expect(resolvePlayback({ ...youtubeEmbed, playhead: undefined }, macDesktop)).toMatchObject({ resumable: false });
    expect(resolvePlayback({ ...youtubeEmbed, playhead: 'opaque' }, macDesktop)).toMatchObject({ resumable: false });

    // A provider this client has no CSP entry for is not framed.
    const unknown = { ...youtubeEmbed, provider: 'dailymotion' };
    expect(resolvePlayback(unknown, macDesktop)).toEqual({
      mode: 'origin',
      watch_on: youtubeEmbed.watch_on,
      reason: 'no_embed',
      downgraded: true,
    });

    // Unlabelled: the client's own host table decides, and without one, nothing is framed.
    const unlabelled = { ...youtubeEmbed, provider: undefined };
    expect(resolvePlayback(unlabelled, macDesktop)).toMatchObject({ mode: 'embed', provider: 'youtube' });
    expect(resolvePlayback(unlabelled, { ...macDesktop, providerFor: undefined })).toMatchObject({ mode: 'origin', reason: 'no_embed' });
  });

  it('origin-only is a complete answer, not a downgrade', () => {
    expect(resolvePlayback(originOnly, widevineClient)).toEqual({
      mode: 'origin',
      watch_on: originOnly.watch_on,
      reason: 'licensing',
      downgraded: false,
    });
    expect(resolvePlayback({ watch_on: originOnly.watch_on }, macDesktop)).toEqual({
      mode: 'origin',
      watch_on: originOnly.watch_on,
      downgraded: false,
    });
  });
});

describe('legacy bridge — the embed_url prism already emits', () => {
  it('lifts a prism video into an embed with the canonical page as the floor', () => {
    const p = playbackFromLegacy(youtube);
    expect(p).toEqual({
      mode: 'embed',
      embed_url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      watch_on: [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', name: 'youtube.com' }],
    });
    // Resolved on the desktop: framed through the client's own host table, playhead not promised.
    expect(resolvePlayback(p!, macDesktop)).toMatchObject({ mode: 'embed', provider: 'youtube', resumable: false });
  });

  it('a published block wins over the legacy field; no embed_url means nothing to lift', () => {
    expect(playbackOf({ ...youtube, playback: originOnly })).toBe(originOnly);
    expect(playbackOf({ id: 'https://example.com/x' })).toBeUndefined();
    expect(playbackFromLegacy({ embed_url: 'https://p.example/e', id: 'not a url' })).toBeUndefined();
  });
});

describe('uadp:channel and uadp:schedule_entry — the guide', () => {
  const channel = {
    uadp_type: 'uadp:channel',
    uadp_version: '1.0',
    id: 'anime-guide',
    ts: 1791400000,
    label: 'Anime Guide',
    ext: {},
    name: 'Anime Guide',
    kind: 'vod',
    rails: [
      { id: 'airing', label: 'Airing today', href: '/uadp/v1/schedule', role: 'schedule', returns: ['uadp:schedule_entry'] },
      { id: 'season/2026-fall', label: 'Fall 2026', href: '/uadp/v1/season?year=2026&season=FALL', role: 'season' },
    ],
  };

  it('a channel is a name and rails, each reachable with one GET', () => {
    expect(UadpChannelSchema.safeParse(channel).success).toBe(true);
    expect(UadpChannelSchema.safeParse({ ...channel, rails: [] }).success).toBe(false);
    expect(UadpChannelSchema.safeParse({ ...channel, rails: [channel.rails[0], channel.rails[0]] }).success).toBe(false);
    expect(UadpChannelSchema.safeParse({ ...channel, rails: [{ ...channel.rails[0], href: 'javascript:x' }] }).success).toBe(false);
  });

  it('a live channel carries its own stream; a rail role the client is behind on costs the role', () => {
    const live = { ...channel, kind: 'live', playback: clearHls };
    expect(UadpChannelSchema.safeParse(live).success).toBe(true);
    const newer = { ...channel.rails[0], role: 'binge' };
    const read = readBlock(UadpChannelSchema.innerType().shape.rails.element, newer);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.data.role).toBeUndefined();
    expect(read.ignored.map(ignoredKeyPath)).toEqual(['role: binge']);
  });

  it('a schedule entry is a start time, a title, and where to watch when the time comes', () => {
    const entry = {
      uadp_type: 'uadp:schedule_entry',
      uadp_version: '1.0',
      id: 'anilist:195516/airing/3',
      ts: 1792159200,
      label: 'The Apothecary Diaries Season 3 — Episode 3',
      ext: {},
      start_ts: 1792159200,
      title: 'The Apothecary Diaries Season 3',
      episode_number: 3,
      item_id: 'anilist:195516',
      channel_id: 'anime-guide',
      playback: originOnly,
    };
    expect(UadpScheduleEntrySchema.safeParse(entry).success).toBe(true);
    // `ts` is the primary event and must agree with `start_ts`.
    expect(UadpScheduleEntrySchema.safeParse({ ...entry, ts: 1 }).success).toBe(false);
    expect(UadpScheduleEntrySchema.safeParse({ ...entry, end_ts: entry.start_ts - 1 }).success).toBe(false);
    expect(UadpScheduleEntrySchema.safeParse({ ...entry, end_ts: entry.start_ts + 1440 }).success).toBe(true);
  });
});
