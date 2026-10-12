import { z } from 'zod';
import { DerivedSchema } from './derived';
import { PlaybackSchema } from './playback';
import { LangTagSchema, TranslationSchema } from './language';
import { closed } from './compat';
import { LinkHrefSchema, LinksSchema, NodeIdSchema } from './navigation';

// ---------------------------------------------------------------------------
// Base UADP Object — every UADP payload has these fields
// ---------------------------------------------------------------------------

export const UadpObjectSchema = z.object({
  uadp_type: z.string(),
  uadp_version: z.string().optional().default('1.0'),
  id: z.string(),
  ts: z.number(),
  label: z.string(),
  ext: z.record(z.unknown()).optional().default({}),
  // Language of this object's prose. Optional: inherits the response `lang`,
  // which inherits Content-Language, which defaults to languages.default.
  // Present only when it differs — so it costs nothing in the common case
  // (UADP_Flexibility.md §19.5).
  lang: LangTagSchema.optional(),
  // "There is more here": up / collection / item / next / prev / related /
  // alternate / canonical / detail. Each followable with one same-origin GET
  // (§18.4). Not pagination — that stays on the response envelope.
  links: LinksSchema.optional(),
  // Provenance when the prose was machine-translated. `by: "service"` may
  // come from the wire; `by: "client"` is set by the client and stripped
  // if a service sends it (§19.7).
  translation: TranslationSchema.optional(),
  // Provenance when the object was DERIVED from a page that did not publish
  // UADP (prism, readability). Set by the client; `by: "client"` is stripped
  // if a service sends it. An object carrying this key is not a publication,
  // and a client renders it as the client's own work (§24).
  derived: DerivedSchema.optional(),
});

export type UadpObject = z.infer<typeof UadpObjectSchema>;

// ---------------------------------------------------------------------------
// UADP Response — wrapper returned by the UADP client
// ---------------------------------------------------------------------------

export const UadpResponseSchema = z.object({
  items: z.array(UadpObjectSchema),
  // Pagination: movement WITHIN this collection. Opaque, short-lived.
  next_cursor: z.string().optional(),
  cursor: z.string().optional(),
  total: z.number().optional(),
  // Navigation: which manifest node this response IS, and where it points
  // (up, alternate per language, canonical). Stable, declared (§18.3).
  node: NodeIdSchema.optional(),
  links: LinksSchema.optional(),
  // Language the response was served in — the in-body twin of
  // Content-Language, because the JSON travels further than the headers.
  lang: LangTagSchema.optional(),
});

export type UadpResponse = z.infer<typeof UadpResponseSchema>;

// ---------------------------------------------------------------------------
// Author (reused across many types)
// ---------------------------------------------------------------------------

export const AuthorSchema = z.object({
  id: z.string(),
  handle: z.string().optional(),
  display_name: z.string(),
  avatar_url: z.string().optional(),
  verified: z.boolean().optional(),
});

export type Author = z.infer<typeof AuthorSchema>;

// ---------------------------------------------------------------------------
// Money (reused in commerce / banking)
// ---------------------------------------------------------------------------

export const MoneySchema = z.object({
  value: z.number(),
  currency: z.string(),
});

export type Money = z.infer<typeof MoneySchema>;

// ---------------------------------------------------------------------------
// Merchant (banking)
// ---------------------------------------------------------------------------

export const MerchantSchema = z.object({
  id: z.string(),
  name: z.string(),
  category_code: z.string().optional(),
  country: z.string().optional(),
  logo_url: z.string().optional(),
});

export type Merchant = z.infer<typeof MerchantSchema>;

// ---------------------------------------------------------------------------
// uadp:post — text social post (Twitter, Reddit, Mastodon, etc.)
// ---------------------------------------------------------------------------

export const UadpPostSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:post'),
  author: AuthorSchema,
  body: z.string(),
  likes: z.number().default(0),
  reposts: z.number().default(0),
  replies_count: z.number().default(0),
  quote_of: z.string().optional(),
  thread_id: z.string().optional(),
  lang: z.string().optional(),
  tags: z.array(z.string()).default([]),
});

export type UadpPost = z.infer<typeof UadpPostSchema>;

// ---------------------------------------------------------------------------
// uadp:transaction — banking transaction
// ---------------------------------------------------------------------------

export const UadpTransactionSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:transaction'),
  account_id: z.string(),
  amount: MoneySchema,
  direction: z.enum(['in', 'out']),
  merchant: MerchantSchema.optional(),
  category: z.string().optional(),
  status: z.string(),
  reference: z.string().optional(),
  balance_after: MoneySchema.optional(),
});

export type UadpTransaction = z.infer<typeof UadpTransactionSchema>;

// ---------------------------------------------------------------------------
// uadp:account — bank account
// ---------------------------------------------------------------------------

export const UadpAccountSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:account'),
  type: z.enum(['checking', 'savings', 'credit', 'loan']),
  name: z.string(),
  balance: MoneySchema,
  currency: z.string(),
  iban_masked: z.string().optional(),
  status: z.string(),
});

export type UadpAccount = z.infer<typeof UadpAccountSchema>;

// ---------------------------------------------------------------------------
// uadp:article — news / blog article
// ---------------------------------------------------------------------------

export const UadpArticleSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:article'),
  author: AuthorSchema,
  title: z.string(),
  body_md: z.string(),
  summary: z.string().optional(),
  read_time_s: z.number().optional(),
  tags: z.array(z.string()).default([]),
  claps: z.number().optional(),
  source: z
    .object({
      id: z.string(),
      name: z.string(),
      domain: z.string().optional(),
    })
    .optional(),
});

export type UadpArticle = z.infer<typeof UadpArticleSchema>;

// ---------------------------------------------------------------------------
// uadp:search_result — search engine result
// ---------------------------------------------------------------------------

export const UadpSearchResultSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:search_result'),
  query: z.string(),
  title: z.string(),
  url: z.string(),
  snippet: z.string(),
  site_name: z.string().optional(),
  relevance_score: z.number().optional(),
});

export type UadpSearchResult = z.infer<typeof UadpSearchResultSchema>;

// ---------------------------------------------------------------------------
// uadp:media_post — visual social media post (Instagram, TikTok, etc.)
// ---------------------------------------------------------------------------

export const UadpMediaPostSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:media_post'),
  author: AuthorSchema,
  media_url: z.string(),
  media_type: z.enum(['image', 'video', 'reel']),
  caption: z.string().optional(),
  likes: z.number().default(0),
  comments_count: z.number().default(0),
  tags: z.array(z.string()).default([]),
});

export type UadpMediaPost = z.infer<typeof UadpMediaPostSchema>;

// ---------------------------------------------------------------------------
// uadp:product — e-commerce product
// ---------------------------------------------------------------------------

export const UadpProductSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:product'),
  title: z.string(),
  price: MoneySchema,
  seller: z
    .object({
      id: z.string(),
      name: z.string(),
      rating: z.number().optional(),
    })
    .optional(),
  images: z.array(z.string()).default([]),
  rating: z.number().optional(),
  review_count: z.number().default(0),
  in_stock: z.boolean().default(true),
  variants: z.array(z.record(z.string(), z.unknown())).default([]),
  tags: z.array(z.string()).default([]),
});

export type UadpProduct = z.infer<typeof UadpProductSchema>;

// ---------------------------------------------------------------------------
// uadp:web_page — the floor for derived objects (§24.5)
//
// What every page is when nothing on it justifies more: a URL and a title.
// Only ever produced with `derived`; a service has no reason to publish one.
// ---------------------------------------------------------------------------

export const UadpWebPageSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:web_page'),
  url: z.string().url(),
  title: z.string().optional(),
  description: z.string().optional(),
  site_name: z.string().optional(),
  domain: z.string().optional(),
  image_url: z.string().optional(),
});

export type UadpWebPage = z.infer<typeof UadpWebPageSchema>;

// ---------------------------------------------------------------------------
// uadp:media_item — category 09, and what prism emits for a video page
//
// The registry has carried this type since v0.2; until now it had no schema
// here, and the only producer was `crates/prism` (`type: "video"`, `title`,
// `embed_url`, `thumbnail_url`, `release_ts`, `duration_s`). Everything prism
// emits still validates. What is added is the vocabulary a TV needs: the
// container kinds (`series`, `season`) so a catalog is one type and not
// three; the position of an episode in its series; a user's `progress`; and
// `playback`, the one block that says HOW the item is watched (playback.ts).
//
// `embed_url` stays, as prism's field: a published `playback` wins over it
// (`playbackOf`), and an item with only `embed_url` is lifted into an
// `embed` block by the client (`playbackFromLegacy`).
// ---------------------------------------------------------------------------

/**
 * What the item is. `video`/`movie`/`episode` are watchable leaves;
 * `series`/`season` are containers whose children are reached through
 * `links[rel=collection]`; `track`/`podcast`/`game` are the registry's other
 * media. A required word, so a new kind is breaking for the object that
 * uses it (§23.7) — which is right: a client cannot draw a kind it has no
 * card for, and the registry row is the place to add one.
 */
export const MediaKindSchema = z.enum([
  'video',
  'movie',
  'episode',
  'series',
  'season',
  'track',
  'podcast',
  'game',
]);
export type MediaKind = z.infer<typeof MediaKindSchema>;

export const UadpMediaItemSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:media_item'),
  type: MediaKindSchema,
  title: z.string(),
  description: z.string().optional(),
  creator: AuthorSchema.optional(),
  duration_s: z.number().nonnegative().optional(),
  /** Landscape frame, for rails and the player's poster frame. */
  thumbnail_url: z.string().optional(),
  /** Portrait key art, for a poster grid. Absent: the client uses `thumbnail_url`. */
  poster_url: z.string().optional(),
  /** Wide art behind a detail view. */
  backdrop_url: z.string().optional(),
  release_ts: z.number().optional(),
  rating: z.number().optional(),
  tags: z.array(z.string()).optional(),
  /** The series an `episode` or `season` belongs to. `id` is a `uadp:media_item` of type `series` on the same service. */
  series: z.object({ id: z.string(), title: z.string() }).optional(),
  season_number: z.number().int().nonnegative().optional(),
  episode_number: z.number().int().nonnegative().optional(),
  /** On a `series` or `season`: how many there are, when known. */
  episodes_total: z.number().int().nonnegative().optional(),
  seasons_total: z.number().int().nonnegative().optional(),
  /** On a leaf: what this user has watched. Only ever sent to an authenticated agent; never on a public catalog. */
  progress: z.object({ position_s: z.number().nonnegative(), ts: z.number() }).optional(),
  /** Legacy, prism's field. See `playbackOf`. */
  embed_url: z.string().optional(),
  playback: PlaybackSchema.optional(),
});

export type UadpMediaItem = z.infer<typeof UadpMediaItemSchema>;

// ---------------------------------------------------------------------------
// uadp:channel — a service that is a TV channel (UADP_Channel.md §2)
//
// What a TV shows when you switch to a channel: a name, art, and rails — the
// rows of a catalog, each one a collection reachable with one same-origin
// GET (§18.5). A rail's `role` tells a client which row is which without
// reading the label: `continue_watching` goes first and needs auth,
// `schedule` is drawn as a timeline, `season` as a poster grid. A `live`
// channel also carries its own `playback`: the stream IS the channel, and
// the rails are its guide.
// ---------------------------------------------------------------------------

export const CHANNEL_FLOOR = {
  rails_max: 32,
  rail_id_chars_max: 64,
  rail_label_chars_max: 120,
} as const;

/**
 * What a rail is for. Optional: absent is a plain row of items. A word the
 * client is behind on costs the role, not the rail (§23.7).
 */
export const ChannelRailRoleSchema = z.enum([
  'featured',
  'continue_watching',
  'schedule',
  'season',
  'catalog',
  'search',
]);
export type ChannelRailRole = z.infer<typeof ChannelRailRoleSchema>;

export const ChannelRailSchema = closed({
  id: z
    .string()
    .min(1)
    .max(CHANNEL_FLOOR.rail_id_chars_max)
    .regex(/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/, 'a rail id is a slug like season/2026-fall'),
  label: z.string().min(1).max(CHANNEL_FLOOR.rail_label_chars_max),
  /** Where the rail's items are. Same rules as `links[].href` (§18.5): a path on the service or its own origin. */
  href: LinkHrefSchema,
  /** The manifest node this rail is, when it is one. */
  node: NodeIdSchema.optional(),
  role: ChannelRailRoleSchema.optional(),
  /** Which `uadp_type`s the rail returns, so a client can pick a layout before the response. */
  returns: z.array(z.string().regex(/^uadp:[a-z_]+$/)).optional(),
});
export type ChannelRail = z.infer<typeof ChannelRailSchema>;

/**
 * `vod`: a catalog you choose from. `live`: a broadcast you join, with a
 * schedule. `hybrid`: both (a broadcaster with catch-up). Optional; absent
 * is `vod`.
 */
export const ChannelKindSchema = z.enum(['vod', 'live', 'hybrid']);
export type ChannelKind = z.infer<typeof ChannelKindSchema>;

export const UadpChannelSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:channel'),
  name: z.string().min(1),
  description: z.string().optional(),
  kind: ChannelKindSchema.optional(),
  logo_url: z.string().optional(),
  poster_url: z.string().optional(),
  backdrop_url: z.string().optional(),
  rails: z.array(ChannelRailSchema).min(1).max(CHANNEL_FLOOR.rails_max),
  /** A `live` or `hybrid` channel's own broadcast. */
  playback: PlaybackSchema.optional(),
}).superRefine((c, ctx) => {
  const ids = new Set<string>();
  c.rails.forEach((r, i) => {
    if (ids.has(r.id)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rails', i, 'id'], message: `duplicate rail id ${r.id}` });
    }
    ids.add(r.id);
  });
});

export type UadpChannel = z.infer<typeof UadpChannelSchema>;

// ---------------------------------------------------------------------------
// uadp:schedule_entry — one slot of a guide (UADP_Channel.md §4)
//
// A broadcast at a time: "episode 3 airs at 21:00 on Crunchyroll". The base
// `ts` is `start_ts` — the primary event — so a client that knows nothing of
// this type still sorts it correctly. `end_ts` is optional because an
// on-demand service that publishes an airing calendar knows when an episode
// drops and not when it "ends". `playback` says where to watch it when the
// time comes; absent, the entry is information only.
// ---------------------------------------------------------------------------

export const UadpScheduleEntrySchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:schedule_entry'),
  start_ts: z.number().int(),
  end_ts: z.number().int().optional(),
  title: z.string().min(1),
  /** The `uadp:media_item` this slot plays, on the same service, when it has one. */
  item_id: z.string().optional(),
  /** The `uadp:channel` this slot belongs to. */
  channel_id: z.string().optional(),
  episode_number: z.number().int().nonnegative().optional(),
  thumbnail_url: z.string().optional(),
  playback: PlaybackSchema.optional(),
}).superRefine((e, ctx) => {
  if (e.end_ts !== undefined && e.end_ts < e.start_ts) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['end_ts'], message: 'end_ts is before start_ts' });
  }
  if (e.ts !== e.start_ts) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ts'], message: 'ts is the primary event: it must equal start_ts' });
  }
});

export type UadpScheduleEntry = z.infer<typeof UadpScheduleEntrySchema>;
