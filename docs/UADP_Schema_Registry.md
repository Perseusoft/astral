# UADP Schema Registry


UADP


Schema Registry & Autodiscovery Reference


Universal Agentic Data Protocol  —  v0.2 Draft


10 Page Categories  ·  54 Schema Types  ·  12 Layout Types  ·  8 Composable Views  ·  Common Actions per Service


## Introduction


This document defines the canonical UADP page categories, schema types, and common actions. Every service that implements UADP must declare its categories, supported schema types, and available actions in its /.well-known/uadp.json autodiscovery manifest.

As of v0.3, each service must also declare a `rendering.layout` in `ai_hints` that maps to one of the 12 canonical layout types (see UADP_Flexibility.md §2.3). The layout type tells the agentic browser which visual component to use — eliminating the need for category-based heuristics.

Additionally, services can declare `composable_views` — alternative layouts the AI activates based on user intent (see UADP_Flexibility.md §7).

| Category | Recommended Layout | Recommended Composable Views |
| --- | --- | --- |
| Text Social (`uadp:reading_social`) | `timeline` | `stats_row`, `chart` (engagement) |
| Visual Social (`uadp:visual_social`) | `media_grid` | `stats_row` (analytics) |
| Banking / Finance | `finance_dashboard` | `chart` (spending), `table` (export), `stats_row` |
| Video | `video_gallery` | `table` (watch history), `chart` (view stats) |
| Music / Audio | `music_player` | `stats_row` (listening stats) |
| Commerce | `product_catalog` | `comparison`, `chart` (price history), `table` |
| News / Publishing | `article_reader` | `table` (headlines), `stats_row` |
| Email | `email_inbox` | `table` (sort/filter), `stats_row` (unread) |
| Messaging | `chat_threads` | — |
| VOD / Streaming | `poster_grid` | `table` (watchlist), `stats_row` |
| Transport / Delivery | `trip_list` | `map`, `calendar`, `table` |
| Calendar / Productivity | `calendar_agenda` | `kanban`, `table`, `stats_row` |


The AI agent reads this manifest at login time. It uses the schema types to understand the structure of any response, and the actions list to know what operations are available without prior knowledge of the service.


Categories, types and actions are versioned. A service declares the versions it supports. The agent negotiates the highest common version.


| 01  Search & Information Retrieval |
| --- |


Services where the primary interaction is querying for information and receiving ranked results. The defining characteristic is a query → results → detail flow.


Examples: Google, Bing, DuckDuckGo, Perplexity, Wolfram Alpha, Brave Search, You.com


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:search_result | id, query, title, url, snippet, site_name, ts, relevance_score |
| uadp:search_query | q, filters{}, language, region, safe_search, page_size |
| uadp:knowledge_panel | entity, type, description, facts[], image_url, source_url |
| uadp:featured_snippet | content, source_url, source_name, type(paragraph|table|list) |
| uadp:search_suggest | prefix, suggestions[] |
| uadp:web_page | url, title, description, site_name, domain, image_url — the floor for a page a client derived and could not honestly type further. Only ever carries `derived` (Flexibility §24.5); a service has no reason to publish one |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| search.query | search:read | Execute a search query, return ranked results | Google, Bing, DDG |
| search.suggest | search:read | Get autocomplete suggestions for a partial query | Google, Bing |
| search.news | search:read | Query filtered to news sources only | Google, Bing, DDG |
| search.image | search:read | Query filtered to image results | Google, Bing |
| search.knowledge | search:read | Get knowledge panel for a named entity | Google, Wolfram |
| search.history | history:read | Retrieve user's past search queries | Google, Bing |
| search.history.delete | history:write | Delete specific items from search history | Google |
| search.safe_filter | search:write | Set safe-search preference for the session | Google, Bing, DDG |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:search",
  "schema_types": ["uadp:search_result","uadp:knowledge_panel","uadp:search_suggest"],
  "actions": ["search.query","search.suggest","search.news","search.image"],
  "endpoints": { "search": "/uadp/v1/search", "suggest": "/uadp/v1/suggest" },
  "pagination": { "strategy": "offset", "default_page_size": 10, "max": 100 } }
```

| 02  Visual Social Networks |
| --- |


Platforms where the primary content unit is an image or short video, with social interaction (likes, comments, follows) layered on top.


Examples: Instagram, TikTok, Pinterest, Snapchat, YouTube Shorts, BeReal, Threads (visual mode)


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:media_post | id, author{}, media_url, media_type(image|video|reel), caption, ts, likes, comments_count, tags[] |
| uadp:media_item | url, type, width, height, duration_s, thumbnail_url, alt_text |
| uadp:story | id, author{}, items[], expires_ts, viewers_count |
| uadp:reel | id, author{}, video_url, audio{}, duration_s, views, likes, shares |
| uadp:comment | id, author{}, body, ts, likes, replies_count, parent_id? |
| uadp:user_profile | id, handle, display_name, bio, avatar_url, followers, following, post_count, verified |
| uadp:hashtag | name, post_count, trending_rank? |
| uadp:explore_feed | items[], cursor, category_filter? |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| feed.home | feed:read | Get personalized home feed of posts/reels | Instagram, TikTok |
| feed.explore | feed:read | Get explore/discovery feed | Instagram, TikTok, Pinterest |
| feed.user | profile:read | Get posts from a specific user profile | Instagram, TikTok |
| post.like | content:write | Like or unlike a post | Instagram, TikTok, Pinterest |
| post.comment | content:write | Post a comment on a media item | Instagram, TikTok |
| post.save | content:write | Save post to user's collection | Instagram, Pinterest |
| post.share | content:write | Share/repost a media item | Instagram, TikTok |
| post.create | content:write | Upload and publish a new image or video | Instagram, TikTok |
| story.view | feed:read | Get stories from followed accounts | Instagram, Snapchat |
| story.create | content:write | Publish a new story | Instagram, Snapchat |
| profile.follow | social:write | Follow or unfollow a user | Instagram, TikTok |
| profile.block | social:write | Block a user | Instagram, TikTok |
| notifications.read | notif:read | Get activity notifications (likes, comments, follows) | Instagram, TikTok |
| dm.inbox | dm:read | Read direct message inbox | Instagram, TikTok |
| dm.send | dm:write | Send a direct message | Instagram, TikTok |
| search.hashtag | search:read | Search by hashtag | Instagram, TikTok, Pinterest |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:visual_social",
  "schema_types": ["uadp:media_post","uadp:reel","uadp:story","uadp:user_profile","uadp:comment"],
  "actions": ["feed.home","post.like","post.comment","post.save","profile.follow","dm.inbox"],
  "media_delivery": { "lazy": true, "thumbnail_first": true, "formats": ["webp","mp4","hls"] },
  "pagination": { "strategy": "cursor", "default_page_size": 20 } }
```

| 03  Reading / Text Social Networks |
| --- |


Platforms where the primary content unit is text — posts, threads, articles, or links — with social interaction and discussion.


Examples: Twitter/X, Reddit, LinkedIn, Mastodon, Threads (text mode), Bluesky, Hacker News, Quora, Medium


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:post | id, author{}, body, ts, likes, reposts, replies_count, quote_of?, thread_id?, lang, tags[] |
| uadp:thread | root_post{}, replies[], depth, participants[] |
| uadp:article | id, author{}, title, body_md, summary, ts, read_time_s, tags[], claps? |
| uadp:link_post | id, author{}, url, title, preview{}, score, comments_count, subreddit? |
| uadp:subreddit | name, title, description, subscribers, rules[], flairs[] |
| uadp:timeline | items[], cursor, filter(following|foryou|list) |
| uadp:list | id, name, owner{}, members[], post_count |
| uadp:trending | topics[], region, ts, category? |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| timeline.home | feed:read | Get user's personalized home timeline | Twitter, Mastodon, Bluesky |
| timeline.list | feed:read | Get timeline filtered to a user-created list | Twitter |
| post.create | content:write | Publish a new post or tweet | Twitter, Mastodon, Bluesky |
| post.reply | content:write | Reply to an existing post | Twitter, Reddit, HN |
| post.repost | content:write | Repost/retweet (with or without comment) | Twitter, Mastodon |
| post.like | content:write | Like/upvote a post | Twitter, Reddit, HN |
| post.delete | content:write | Delete one of the user's own posts | Twitter, Reddit |
| post.bookmark | content:write | Bookmark a post for later reading | Twitter, Reddit |
| thread.read | feed:read | Fetch full thread/conversation tree | Twitter, Reddit |
| subreddit.feed | feed:read | Get posts from a specific subreddit | Reddit |
| subreddit.subscribe | social:write | Subscribe to / join a community | Reddit, Mastodon |
| profile.follow | social:write | Follow a user | Twitter, Mastodon, Bluesky |
| profile.mute | social:write | Mute a user (hide posts without blocking) | Twitter, Mastodon |
| notifications.read | notif:read | Get mentions, replies, likes notifications | Twitter, Reddit |
| trending.global | search:read | Get global trending topics | Twitter |
| search.posts | search:read | Full-text search across posts | Twitter, Reddit, Mastodon |
| dm.inbox | dm:read | Read direct message conversations | Twitter, Reddit |
| dm.send | dm:write | Send a direct message | Twitter, Reddit |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:reading_social",
  "schema_types": ["uadp:post","uadp:thread","uadp:timeline","uadp:trending"],
  "actions": ["timeline.home","post.create","post.reply","post.repost","post.like",
               "profile.follow","notifications.read","dm.inbox","dm.send"],
  "formats": ["uadp+json"],
  "pagination": { "strategy": "cursor", "default_page_size": 20, "max": 200 } }
```

| 04  E-Commerce & Marketplaces |
| --- |


Platforms for discovering, purchasing, and tracking physical or digital goods. The defining flow is: browse → product detail → cart → checkout → order tracking.


Examples: Amazon, eBay, Allegro, Etsy, AliExpress, Shopify stores, Mercado Libre, Zalando, ASOS, Steam (digital goods)


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:product | id, title, price{amount,currency}, seller{}, images[], rating, review_count, in_stock, variants[], tags[] |
| uadp:cart | id, items[], subtotal{}, tax{}, shipping{}, total{}, expires_ts |
| uadp:cart_item | product_id, variant_id?, qty, unit_price{}, line_total{} |
| uadp:order | id, items[], status, placed_ts, total{}, shipping_address{}, tracking[] |
| uadp:tracking_event | ts, status, location, carrier, estimated_delivery_ts |
| uadp:review | id, author{}, rating, title, body, ts, verified_purchase, helpful_votes |
| uadp:wishlist | id, name, items[], visibility(private|public|shared) |
| uadp:search_result | products[], total_count, filters_applied{}, sort_by, cursor |
| uadp:price_history | product_id, points[{ts, price{}}] |
| uadp:seller | id, name, rating, review_count, response_rate, ships_from |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| product.search | catalog:read | Search product catalog with filters | Amazon, Allegro, eBay |
| product.detail | catalog:read | Get full product details including variants | Amazon, Allegro, eBay |
| product.reviews | catalog:read | Paginated reviews for a product | Amazon, eBay, Etsy |
| product.price_history | catalog:read | Historical price data for a product | Amazon, Allegro |
| cart.get | cart:read | Get current cart contents | Amazon, Allegro |
| cart.add | cart:write | Add item to cart | Amazon, Allegro, eBay |
| cart.update | cart:write | Update quantity or remove item from cart | Amazon, Allegro |
| cart.checkout | purchase:write | Initiate checkout (requires explicit confirmation) | Amazon, Allegro |
| orders.list | orders:read | List past and active orders | Amazon, Allegro, eBay |
| orders.detail | orders:read | Full detail of a specific order | Amazon, Allegro |
| orders.track | orders:read | Get real-time tracking events for an order | Amazon, Allegro |
| orders.cancel | orders:write | Request order cancellation (pre-shipment) | Amazon, eBay |
| orders.return | orders:write | Initiate a return request | Amazon, Allegro |
| wishlist.get | wishlist:read | Get user's saved wishlist items | Amazon, Allegro, Etsy |
| wishlist.add | wishlist:write | Add product to wishlist | Amazon, Allegro |
| account.addresses | account:read | Get saved shipping addresses | Amazon, Allegro |
| account.payment_methods | account:read | List saved payment methods (masked) | Amazon |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:commerce",
  "schema_types": ["uadp:product","uadp:cart","uadp:order","uadp:tracking_event","uadp:review"],
  "actions": ["product.search","product.detail","cart.get","cart.add","orders.list","orders.track"],
  "purchase_confirmation": "required",
  "currency": "PLN",
  "pagination": { "strategy": "cursor", "default_page_size": 24 } }
```

| 05  Informational & News Sites |
| --- |


Sites whose primary purpose is publishing content for reading: news outlets, encyclopedias, blogs, documentation, reference sites. The user consumes but rarely produces content.


Examples: Wikipedia, BBC, CNN, NYT, Reuters, TechCrunch, Medium, Substack, Stack Overflow, GitHub Docs, any newspaper


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:article | id, title, body_md, summary, author{}, published_ts, updated_ts, section, tags[], read_time_s, source{} |
| uadp:news_feed | items[], cursor, category, region, source_filter[] |
| uadp:wiki_article | title, summary, sections[], last_edited_ts, language, infobox{}, references[] |
| uadp:content_section | id, heading, body_md, level |
| uadp:author | id, name, bio, avatar_url, article_count, affiliation |
| uadp:source | id, name, domain, country, language, bias_rating? |
| uadp:breaking_news | headline, summary, ts, urgency, related_articles[] |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| article.get | content:read | Fetch full article content as clean text/markdown | NYT, BBC, Wikipedia |
| article.summary | content:read | Get AI-ready summary (declared by service) | Reuters, AP |
| feed.latest | content:read | Get latest articles from home/front page | BBC, CNN, TechCrunch |
| feed.category | content:read | Get articles filtered by section/category | NYT, BBC, Reuters |
| feed.search | content:read | Full-text search within the publication | Wikipedia, NYT |
| article.related | content:read | Get related articles for a given article id | BBC, Wikipedia |
| bookmark.add | bookmark:write | Save article to user's reading list | NYT, Medium, Substack |
| bookmark.list | bookmark:read | Retrieve user's saved articles | NYT, Substack |
| subscription.status | account:read | Check if user has active subscription | NYT, Substack |
| comment.list | content:read | Get comments on an article | TechCrunch, HN |
| comment.post | content:write | Submit a comment | TechCrunch, Reddit-style |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:informational",
  "schema_types": ["uadp:article","uadp:news_feed","uadp:author","uadp:source"],
  "actions": ["article.get","article.summary","feed.latest","feed.category","feed.search"],
  "fetch_hints": ["summary","full","ids_only"],
  "paywall": { "metered": true, "free_articles_per_month": 5 } }
```

| 06  Banking, Payments & Fintech |
| --- |


Financial services: retail banks, neobanks, payment processors, and card networks. Highest security tier — all write actions require biometric confirmation. All read scopes are elevated by default.


Examples: Any retail bank, Revolut, N26, Monzo, PayPal, Stripe (merchant side), Visa/Mastercard (card services), BLIK


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:account | id, type(checking|savings|credit|loan), name, balance{}, currency, iban_masked, status |
| uadp:transaction | id, account_id, ts, amount{}, direction(in|out), merchant{}, category, status, reference, balance_after{} |
| uadp:merchant | id, name, category_code, country, logo_url |
| uadp:card | id, type(debit|credit|virtual), last4, network(visa|mc|amex), expires, status, limits{} |
| uadp:transfer | id, from_account, to{iban,name}, amount{}, scheduled_ts?, status, reference |
| uadp:statement | account_id, period{from,to}, opening_balance{}, closing_balance{}, transactions[] |
| uadp:budget | id, category, limit{}, spent{}, period, remaining{} |
| uadp:payment_link | id, amount{}, description, expires_ts, status, payer? |
| uadp:fx_rate | from_currency, to_currency, rate, ts, provider |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| accounts.list | accounts:read | List all accounts with current balances | All banks, Revolut |
| accounts.detail | accounts:read | Full detail of a specific account | All banks |
| transactions.list | transactions:read | Paginated transaction history with filters | All banks, Revolut, N26 |
| transactions.search | transactions:read | Search transactions by amount, merchant, date | Revolut, Monzo |
| transactions.export | transactions:read | Export transactions as CSV/PDF statement | All banks |
| cards.list | cards:read | List active and inactive cards | All banks, Revolut |
| cards.freeze | cards:write | Freeze or unfreeze a card (confirm required) | Revolut, N26, Monzo |
| cards.limits | cards:read | Get current spending limits per card | Revolut, N26 |
| transfer.initiate | transfer:write | Create a transfer (biometric confirm required) | All banks |
| transfer.status | transfer:read | Check status of a pending transfer | All banks |
| statement.get | transactions:read | Get monthly/custom period statement | All banks |
| budget.list | analytics:read | Get configured spending budgets | Revolut, Monzo, N26 |
| spending.analytics | analytics:read | Spending breakdown by category and period | Revolut, Monzo |
| fx.rate | fx:read | Get real-time FX rates | Revolut, PayPal |
| fx.convert | transfer:write | Convert between currencies (confirm required) | Revolut |
| paypal.balance | accounts:read | PayPal balance across currencies | PayPal |
| paypal.send | transfer:write | Send payment via PayPal (confirm required) | PayPal |
| stripe.balance | accounts:read | Merchant Stripe balance | Stripe (merchant) |
| stripe.payouts | accounts:read | List payouts to bank account | Stripe (merchant) |
| stripe.customers | crm:read | List customers and their payment info | Stripe (merchant) |
| stripe.invoices | billing:read | List and detail invoices | Stripe (merchant) |


Security note: All banking UADP tokens have max TTL of 15 minutes. All write actions require a fresh biometric assertion (separate WebAuthn challenge per action). Balances and transactions are marked elevated scope — user must explicitly grant at login.


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:banking",
  "security_tier": "elevated",
  "token_ttl_seconds": 900,
  "write_confirmation": "biometric_per_action",
  "schema_types": ["uadp:account","uadp:transaction","uadp:card","uadp:transfer","uadp:statement"],
  "scopes_elevated": ["accounts:read","transactions:read","cards:read","transfer:write"],
  "actions": ["accounts.list","transactions.list","cards.list","cards.freeze","transfer.initiate"] }
```

| 07  Government & Public Services |
| --- |


Official government and public administration portals: tax authorities, identity documents, vehicle registration, social services, permits, public records.


Examples: IRS/e-Urząd Skarbowy, DMV/CEPiK, Social Security/ZUS, passport offices, municipal portals, public procurement


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:citizen_profile | id_masked, name, address{}, tax_id_masked, documents[] |
| uadp:document | id, type(passport|id|driving_license|...), issued_ts, expires_ts, status, issuer |
| uadp:tax_filing | year, status, income{}, tax_due{}, refund{}, submitted_ts |
| uadp:benefit | id, type, status, amount{}, payment_schedule[], eligibility |
| uadp:permit | id, type, status, issued_ts, expires_ts, conditions[] |
| uadp:appointment | id, service, location{}, ts, status, reference |
| uadp:public_record | id, type, entity, date, summary, document_url? |
| uadp:payment_obligation | id, type, amount{}, due_ts, status, reference |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| documents.list | documents:read | List user's valid and expired documents | All govt portals |
| documents.detail | documents:read | Get detail of a specific document | All govt portals |
| tax.status | tax:read | Get current tax filing status | Tax authority |
| tax.history | tax:read | List past tax filings | Tax authority |
| tax.obligations | tax:read | Get outstanding tax obligations | Tax authority |
| benefits.list | benefits:read | List active and past benefits | Social services |
| permits.list | permits:read | List active permits and licences | Municipal, DMV |
| vehicle.list | vehicle:read | List registered vehicles | DMV/CEPiK |
| vehicle.fines | vehicle:read | List outstanding traffic fines | DMV/CEPiK |
| appointment.book | appt:write | Book appointment at government office | Passport office, DMV |
| appointment.cancel | appt:write | Cancel booked appointment | All govt portals |
| payment.list | payments:read | List outstanding payment obligations | Tax, fines portals |
| payment.initiate | payments:write | Pay a government obligation (confirm required) | Tax, fines portals |
| public.search | public:read | Search public registers (company, land, etc.) | Companies House, etc. |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:government",
  "security_tier": "elevated",
  "auth_methods": ["webauthn","national_eid"],
  "schema_types": ["uadp:document","uadp:tax_filing","uadp:benefit","uadp:permit","uadp:appointment"],
  "locale": "pl-PL",
  "actions": ["documents.list","tax.status","benefits.list","appointment.book","payment.list"] }
```

| 08  Chat & Messaging Platforms |
| --- |


Real-time or asynchronous messaging services: direct messages, group chats, channels, and community spaces.


Examples: WhatsApp, Telegram, Signal, iMessage, Discord, Slack, Teams, Messenger, WeChat


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:conversation | id, type(dm|group|channel), name?, members[], last_message{}, unread_count, muted |
| uadp:message | id, conversation_id, author{}, body, ts, type(text|media|system), media[]?, reactions[], edited_ts?, reply_to_id? |
| uadp:reaction | emoji, count, reacted_by_me |
| uadp:inbox_summary | conversations[], total_unread, cursor |
| uadp:presence | user_id, status(online|away|offline|dnd), last_seen_ts? |
| uadp:chat_channel | id, name, workspace_id, topic, member_count, pinned_messages[] — hasta v3.9 se llamaba `uadp:channel`; renombrado porque ese nombre pasa a la categoría 09 (un canal de TV, UADP_Channel.md §2). Ningún código lo emitía con el nombre antiguo |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| inbox.list | inbox:read | List conversations with unread counts | WhatsApp, Telegram, Slack |
| conversation.get | inbox:read | Get paginated messages in a conversation | All messaging apps |
| message.send | inbox:write | Send a message to a conversation (confirm required) | All messaging apps |
| message.edit | inbox:write | Edit a sent message | Telegram, Slack, Discord |
| message.delete | inbox:write | Delete a message | All messaging apps |
| message.react | inbox:write | Add or remove a reaction to a message | Slack, Discord, Telegram |
| message.search | inbox:read | Full-text search across message history | Slack, Discord, Telegram |
| presence.get | presence:read | Get online status of a contact/member | WhatsApp, Slack, Discord |
| channel.list | inbox:read | List channels in a workspace | Slack, Discord, Teams |
| channel.join | social:write | Join a public channel | Slack, Discord |
| notification.list | notif:read | Get notifications and mentions | Slack, Discord, Teams |


Privacy note: Message content is always dm:read scope, which is elevated by default. The agent may summarize message history with user permission but never exfiltrates raw messages to external services.


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:messaging",
  "security_tier": "elevated",
  "realtime": { "transport": "sse", "endpoint": "/uadp/v1/stream" },
  "schema_types": ["uadp:conversation","uadp:message","uadp:inbox_summary","uadp:presence"],
  "scopes_elevated": ["inbox:read","dm:read"],
  "actions": ["inbox.list","conversation.get","message.send","message.search"] }
```

| 09  Streaming & Entertainment |
| --- |


Video, music, podcast, and gaming platforms where the user consumes long-form or on-demand media. The agent doesn't stream the media itself — it manages metadata, recommendations, and playback state.


Examples: YouTube, Netflix, Spotify, Apple Music, Twitch, Prime Video, Disney+, Audible, SoundCloud, Steam


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:channel | id, name, description, kind(vod|live|hybrid), logo_url, poster_url, backdrop_url, rails[{id, label, href, node?, role?, returns?}], playback? — un servicio que es un canal de TV: nombre, arte y las filas de su catálogo, cada una obtenible con un GET (UADP_Channel.md §2) |
| uadp:media_item | id, type(video|movie|episode|series|season|track|podcast|game), title, description, creator{}, duration_s, thumbnail_url, poster_url, backdrop_url, release_ts, rating, tags[], series{id,title}?, season_number?, episode_number?, episodes_total?, seasons_total?, progress{position_s,ts}?, embed_url? (legacy, prism), playback? — `playback` dice CÓMO se ve: `stream` (HLS/DASH/archivo, con `drm` opcional), `embed` (iframe de proveedor, con `playhead`), u `origin` (solo en el servicio de origen; `watch_on[]` obligatorio en todo modo). UADP_Channel.md §3 |
| uadp:schedule_entry | id, start_ts, end_ts?, title, item_id?, channel_id?, episode_number?, thumbnail_url, playback? — un hueco de la guía (EPG): `ts` = `start_ts`. UADP_Channel.md §4 |
| uadp:playlist | id, name, owner{}, items[], total_duration_s, visibility |
| uadp:playback_state | item_id, position_s, playing, device, ts |
| uadp:subscription | plan, status, billing_ts, features[] |
| uadp:watch_history | items[{item{}, watched_ts, progress_s}], cursor |
| uadp:recommendation | reason, items[], category |
| uadp:library | type, items[], cursor |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| library.list | library:read | Get user's saved/liked content library | Spotify, YouTube, Netflix |
| history.list | history:read | Get watch/listen history | YouTube, Netflix, Spotify |
| recommendations | feed:read | Get personalized recommendations | Netflix, Spotify, YouTube |
| playlist.list | library:read | List user's playlists | Spotify, YouTube, Apple Music |
| playlist.create | library:write | Create a new playlist | Spotify, YouTube |
| playlist.add | library:write | Add item to a playlist | Spotify, YouTube |
| playback.state | playback:read | Get current playback position and device | Spotify |
| playback.control | playback:write | Play, pause, skip, seek | Spotify, YouTube |
| search.catalog | search:read | Search platform catalog | Spotify, YouTube, Netflix |
| subscription.status | account:read | Get subscription tier and expiry | Netflix, Spotify, Disney+ |
| queue.add | playback:write | Add item to playback queue | Spotify, YouTube Music |
| channel.get | catalog:read | Get the channel object: name, art and rails | Any UADP channel |
| channel.rail | catalog:read | Fetch one rail of a channel (a collection, paginated by cursor) | Any UADP channel |
| schedule.list | catalog:read | Airing / broadcast schedule for a day or window, as uadp:schedule_entry | Live channels, anime guide |
| series.detail | catalog:read | One uadp:media_item of type series | VOD channels |
| series.episodes | catalog:read | Episodes of a series or season, as uadp:media_item of type episode | VOD channels |


Sample /.well-known/uadp.json snippet

```
{ "category": "uadp:streaming",
  "schema_types": ["uadp:channel","uadp:media_item","uadp:schedule_entry"],
  "actions": ["channel.get","schedule.list","series.detail","series.episodes","search.catalog"],
  "endpoints": { "channel": "/uadp/v1/channel", "schedule": "/uadp/v1/schedule", "series": "/uadp/v1/series/:id" },
  "pagination": { "strategy": "cursor", "default_page_size": 25 } }
```

Playback note: the agent never streams the media itself, and `playback` is how a service says what the client may do instead — play a clear `stream` in its own `<video>`, frame a known provider's `embed`, or send the user to the `origin` service. The third is a complete answer, not a failure: an item whose rights holder streams only through its own player (Crunchyroll, Netflix) is published as `origin` with `watch_on`, and a client that lacks the CDM a `stream` declares in `drm` degrades to the same floor instead of a black frame. Reference implementation: `packages/uadp-anime-guide` (origin-only, deep-links to licensed distributors). Spec: UADP_Channel.md; constraints: Astral_Streaming_DRM.md.


| 10  Productivity, Professional & Tools |
| --- |


Work tools: email, calendars, cloud storage, project management, professional networks, development platforms.


Examples: Gmail, Google Calendar, Google Drive, Notion, Asana, GitHub, LinkedIn, Dropbox, Figma, Jira, Salesforce


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:email | id, from{}, to[], cc[], subject, body_text, ts, labels[], attachments[], thread_id |
| uadp:calendar_event | id, title, description, start_ts, end_ts, location?, attendees[], organizer{}, status, recurrence? |
| uadp:file | id, name, mime_type, size_bytes, modified_ts, owner{}, path, shared_with[] |
| uadp:task | id, title, description, due_ts?, assignee{}, status, priority, labels[], project_id? |
| uadp:project | id, name, status, members[], tasks[], due_ts? |
| uadp:contact | id, name, email, phone?, company?, title?, tags[] |
| uadp:job_listing | id, title, company{}, location, type, salary{}, posted_ts, description, apply_url |
| uadp:pull_request | id, title, author{}, repo, status, ts, diff_url, reviewers[] |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| email.inbox | email:read | Get paginated inbox with sender & subject | Gmail, Outlook |
| email.send | email:write | Send an email (confirm required) | Gmail, Outlook |
| email.search | email:read | Full-text search in mailbox | Gmail, Outlook |
| calendar.events | calendar:read | Get events in a date range | Google Cal, Outlook |
| calendar.create | calendar:write | Create a new event (confirm required) | Google Cal, Outlook |
| drive.list | files:read | List files and folders | Google Drive, Dropbox |
| drive.get | files:read | Download/read file content | Google Drive, Dropbox |
| drive.upload | files:write | Upload a file (confirm required) | Google Drive, Dropbox |
| tasks.list | tasks:read | Get tasks with filters (status, assignee) | Asana, Notion, Jira |
| tasks.create | tasks:write | Create a new task | Asana, Notion, Jira |
| tasks.update | tasks:write | Update task status or fields | Asana, Notion, Jira |
| contacts.list | contacts:read | Get contact list | Gmail, LinkedIn |
| linkedin.feed | feed:read | Get LinkedIn home feed | LinkedIn |
| linkedin.connections | social:read | Get connections list | LinkedIn |
| github.repos | code:read | List user's repositories | GitHub |
| github.prs | code:read | List open pull requests | GitHub |
| github.issues | code:read | List issues with filters | GitHub |


| 11  Maps, Local & Travel |
| --- |


Location-based services: maps, navigation, reviews, travel booking, transportation.


Examples: Google Maps, Airbnb, Booking.com, Uber, Lyft, Tripadvisor, Ryanair, PKP Intercity, Waze


#### Schema types


| Schema type | Fields & description |
| --- | --- |
| uadp:place | id, name, category, address{}, coords{lat,lng}, rating, review_count, hours{}, phone? |
| uadp:route | origin{}, destination{}, steps[], duration_s, distance_m, transport_mode |
| uadp:booking | id, type(hotel|flight|rental|experience), status, ts, total{}, details{} |
| uadp:review | id, author{}, place_id, rating, body, ts, photos[] |
| uadp:transport | id, type(bus|train|flight), from{}, to{}, departs_ts, arrives_ts, price{}, seats? |


#### Common actions


| Action | Scope required | Description | Services |
| --- | --- | --- | --- |
| places.search | maps:read | Search places near location or by name | Google Maps, TripAdvisor |
| places.detail | maps:read | Get full place detail with hours and reviews | Google Maps |
| route.calculate | maps:read | Get directions between two points | Google Maps, Waze |
| bookings.list | bookings:read | List upcoming and past bookings | Airbnb, Booking.com |
| transport.search | travel:read | Search for transport options between destinations | Ryanair, PKP, Uber |
| transport.book | travel:write | Book a transport ticket (confirm required) | Ryanair, PKP |
| review.post | content:write | Post a place review | Google Maps, TripAdvisor |
| savedplaces.list | library:read | Get user's saved/starred places | Google Maps |


## Summary: All categories at a glance


| # | Category | Key schema types | Security tier | Realtime? |
| --- | --- | --- | --- | --- |
| 01 | Search | search_result, knowledge_panel | Standard | No |
| 02 | Visual Social | media_post, reel, story | Standard | Stories: yes |
| 03 | Reading Social | post, thread, timeline | Standard | Feed: yes |
| 04 | E-Commerce | product, cart, order, tracking | Standard + purchase confirm | Tracking: yes |
| 05 | Informational | article, news_feed | Standard | Breaking news: yes |
| 06 | Banking & Payments | account, transaction, card, transfer | Elevated + biometric/action | Balances: yes |
| 07 | Government | document, tax_filing, benefit, permit | Elevated + national ID option | Obligations: yes |
| 08 | Chat & Messaging | conversation, message, presence | Elevated dm:read | Messages: yes |
| 09 | Streaming | channel, media_item, schedule_entry, playlist, playback_state | Standard | Playback: yes; live channels: schedule |
| 10 | Productivity | email, calendar_event, file, task | Standard + email confirm | Calendar: yes |
| 11 | Maps & Travel | place, route, booking, transport | Standard + booking confirm | Traffic: yes |


## Composable View Types — Reference


As of v0.3, these composable view layouts are available for services to declare as alternative rendering modes:

| Composable Layout | Visual Pattern | Best For |
| --- | --- | --- |
| `table` | Sortable rows and columns | Data export, filtering, comparison lists |
| `chart` | Bar, line, pie, area, scatter charts | Spending trends, engagement metrics, price history |
| `card_single` | Single card with AI-generated summary | Recommendations, deal summaries, account overviews |
| `comparison` | Side-by-side cards with aligned fields | Product comparison, plan comparison |
| `kanban` | Drag-and-drop columns by status | Task management, order tracking stages |
| `map` | Geographic pins with card popups | Store locator, delivery tracking, place discovery |
| `calendar` | Calendar grid with event markers | Booking dates, payment schedules, event planning |
| `stats_row` | Horizontal row of key metrics | Dashboard summaries, quick account overview |


The AI agent activates composable views based on user intent. Each service declares which views are available and under what conditions the AI should consider activating them (via `activate_when` hints).


## Derived objects — when a client, not a service, gave an object its type


Any type in this registry may arrive **derived**: read by Astral off a page that did not publish UADP, from the publisher's own structured data (schema.org JSON-LD, OpenGraph) or from the document's HTML5 shape — on the user's device (`derived.by: "client"`) or on Astral's gateway, once for every reader, from a shared cache (`derived.by: "gateway"`, `UADP_Flexibility.md` §24.8). Such an object is the same JSON as a published one plus one key, `derived`, which a client can never lose and a service can never forge (`UADP_Flexibility.md` §24). What the open web actually declares, and therefore what is derived deterministically today:

| Registry type | Derived from | Declared by |
| --- | --- | --- |
| `uadp:article` | schema.org `Article` and subtypes (`NewsArticle`, `ReportageNewsArticle`, `BlogPosting`…); `og:type=article`; or `<article>`/`<main>` + `<h1>` + paragraphs | news sites, Wikipedia, blogs |
| `uadp:product` | schema.org `Product` / `ProductGroup` with `offers`; `og:type=product` with `product:price:*` | every Shopify store, most e-commerce (Google Shopping requires it) |
| `uadp:media_item` (`type: video`) | schema.org `VideoObject`; `og:type=video.*` | YouTube, Vimeo |
| `uadp:post` | schema.org `SocialMediaPosting` / `DiscussionForumPosting` | Mastodon and the fediverse, some forums |
| `uadp:web_page` | `<title>`, `<meta>` | every page — the floor |

Not derived, and not guessed at: `uadp:thread` (Discourse declares `QAPage`, which needs a table), recipes, events, job postings, anything a page declares that the table above does not have. Those come back as `uadp:web_page` with the declared type in `derived.signals`.


— End of UADP Schema Registry v0.3 (v3.9: + uadp:channel, uadp:schedule_entry, playback) —
