import type { UadpManifest } from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// /.well-known/uadp.json — what this channel is, before anything is fetched
//
// A service becomes a TV channel by publishing this document. The manifest
// names the three types it returns, the rails as navigation nodes, and —
// in `ai_hints` — the two sentences an agent must not get wrong: nothing
// here streams, and everything here comes from AniList.
//
// `auth` is declared because the manifest schema requires it, and the
// challenge endpoint answers honestly; no endpoint on this service requires
// a token. The catalog is public, and a signed request is accepted and
// changes nothing.
// ---------------------------------------------------------------------------

export const MANIFEST: UadpManifest = {
  uadp_version: '1.0',
  provider: 'anime-guide',
  category: 'uadp:streaming',
  schema_types: ['uadp:channel', 'uadp:media_item', 'uadp:schedule_entry'],
  actions: ['channel.get', 'schedule.list', 'season.list', 'series.detail', 'series.episodes', 'search.catalog'],
  endpoints: {
    channel: '/uadp/v1/channel',
    schedule: '/uadp/v1/schedule',
    season: '/uadp/v1/season',
    series: '/uadp/v1/series/:id',
    episodes: '/uadp/v1/series/:id/episodes',
    search: '/uadp/v1/search',
  },
  auth: { type: 'webauthn', challenge_endpoint: '/uadp/v1/auth/challenge' },
  pagination: { strategy: 'cursor', default_page_size: 25, max: 50 },
  security_tier: 'standard',
  languages: { default: 'en', content: ['en'], negotiation: 'accept_language' },
  navigation: {
    home: 'channel',
    nodes: [
      {
        id: 'channel',
        label: 'Anime Guide',
        short_label: 'Guide',
        description: 'The channel: rails for what is airing, this season, next season, and search.',
        endpoint: '/uadp/v1/channel',
        canonical: 'https://anilist.co/search/anime',
        returns: ['uadp:channel'],
        focus_when: 'the user asks what anime there is, wants to browse, or asks about the channel in general; the default',
        tags: ['anime', 'guide', 'channel', 'tv', 'browse', 'series', 'crunchyroll', 'netflix'],
      },
      {
        id: 'schedule',
        label: 'Airing today',
        short_label: 'Today',
        description: 'Episodes airing in a given UTC day, in order, with where each one streams.',
        endpoint: '/uadp/v1/schedule',
        canonical: 'https://anilist.co/airing',
        parent: 'channel',
        returns: ['uadp:schedule_entry'],
        focus_when: 'the user asks what is on today, tonight, this week, or when the next episode of something airs',
        tags: ['airing', 'today', 'tonight', 'schedule', 'episode', 'when', 'new episode', 'calendar'],
      },
      {
        id: 'season',
        label: 'This season',
        short_label: 'Season',
        description: 'Every title of a season by popularity. `?season=2026-fall` selects one; absent is the current season.',
        endpoint: '/uadp/v1/season',
        canonical: 'https://anilist.co/search/anime/this-season',
        parent: 'channel',
        returns: ['uadp:media_item'],
        focus_when: 'the user asks what is new, what is popular this season, or what is coming next season',
        tags: ['season', 'new', 'popular', 'fall', 'winter', 'spring', 'summer', 'upcoming'],
      },
    ],
    primary: [{ node: 'channel' }, { node: 'schedule' }, { node: 'season' }],
  },
  ai_hints: {
    hints_version: '1.0',
    persona:
      'Anime Guide is a TV guide, not a player. It knows what exists, when it airs and where it is licensed to stream, and it sends the user there.',
    rendering: {
      layout: 'poster_grid',
      accent: '#3db4f2',
      date_format: 'smart',
      card: {
        title: '$.title',
        image: '$.poster_url',
        body: '$.description',
        meta: ['$.episodes_total', '$.rating | stars', '$.release_ts | date'],
        color_field: '$.ext.anime_guide.color',
      },
      detail: {
        body: '$.description',
        media: '$.backdrop_url',
        media_type: 'image',
        fields: [
          { label: 'Episodes', value: '$.episodes_total' },
          { label: 'Score', value: '$.rating | stars' },
          { label: 'Genres', value: '$.tags' },
          { label: 'Status', value: '$.ext.anime_guide.status' },
        ],
      },
      empty_state: { icon: 'tv', message: 'Nothing here for that window.' },
    },
    key_concepts: {
      'playback.mode = "origin"':
        'Every item is watched on the licensed service named in playback.watch_on, never here. Offer "Watch on <watch_on[0].name>" and open watch_on[0].url as an outbound link. An item with no playback has no licensed page AniList knows of: show it, say so, do not search for one.',
      'playback.reason = "licensing"':
        'The rights holder streams through its own player. This is a correct outcome, not an error: do not apologise for it and do not suggest a workaround.',
      'derived.by = "service"':
        'Catalog data is read from AniList (derived.from is the AniList page). Credit AniList; there is no write-through — no "add to list", "rate" or "mark watched" exists on this service.',
      'ext.anime_guide.next_episode': 'The next episode to air: { number, airing_ts }. Use it to answer "when is the next episode".',
      'uadp:schedule_entry': 'One airing slot. ts and start_ts are the air time; end_ts is start plus the episode runtime when known.',
    },
    user_goals: [
      'What anime is airing today / tonight?',
      'When does the next episode of <title> come out?',
      'What is new this season?',
      'Where can I watch <title>?',
      'Show me the episodes of <title>',
    ],
    safety_rules: [
      'Never fetch, construct or guess a stream URL. This service publishes none; the only legitimate places to watch are the pages in playback.watch_on.',
      'Never embed or frame a distributor page; open it as an outbound link.',
      'Attribute catalog data to AniList wherever a title is shown.',
      'Do not present derived.synthesized fields (a stand-in ts) as facts about the title.',
    ],
    proactive_suggestions: [
      'After a season listing, offer "what is airing today".',
      'After a series detail with playback, name the first watch_on entry explicitly.',
    ],
  },
};
