import { z } from 'zod';
import { DerivedSchema } from './derived';
import { LangTagSchema, TranslationSchema } from './language';
import { LinksSchema, NodeIdSchema } from './navigation';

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
