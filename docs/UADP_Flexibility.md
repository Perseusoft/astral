# UADP Flexibility


UADP


Flexibility Model & AI Instructions Spec


Universal Agentic Data Protocol  —  v0.3 Draft  —  Chapter 3


How any service can extend the protocol  ·  How the AI agent reads instructions  ·  How rendering stays flexible


## 1.  The Flexibility Model


A rigid protocol that requires every service to expose exactly the same fields would fail. Banks differ from each other. A German bank has IBAN and BIC. A Brazilian bank has CPF. A Polish bank has BLIK. An e-commerce site in Poland has VAT invoice logic. A Japanese site has different address structure.


UADP solves this with a layered model: a guaranteed minimum base + open extension namespace + AI-readable instructions that explain the extensions.


### 1.1  Three layers of every UADP response


| Layer | What it is | Who defines it |
| --- | --- | --- |
| base | Minimum guaranteed fields every agent can always rely on | UADP spec — stable, versioned, never removed |
| extensions | Service-specific fields prefixed with the service's namespace | The service itself — any field, any type |
| ai_hints | Natural language instructions for the agent about this service | The service — written once, read by every AI agent |


The rule: the agent ALWAYS knows what to do with base fields. It uses ai_hints to decide what to do with extension fields. If there are no hints, the agent uses its own judgment — it is intelligent enough to figure out that a field named 'blik_phone' on a bank schema is a payment identifier.


### 1.2  Base fields — the minimum contract


Every UADP object, regardless of type or service, always includes these base fields. The agent can always render something useful with just these:


Every UADP object — base fields

```
{
  "uadp_type": "uadp:transaction",     // canonical type from schema registry
  "uadp_version": "1.0",               // schema version used
  "id": "txn_abc123",                  // stable unique ID within this service
  "ts": 1742600000,                    // unix timestamp of the primary event
  "label": "Coffee at Starbucks",      // human-readable one-line summary
  "ext": { ... }                       // ALL service extensions live here
}
```

### 1.3  Extension namespace — ext.*


All service-specific fields live inside the ext object, namespaced by the service's domain slug. This prevents collisions and makes it immediately obvious what is standard vs. what is custom:


PKO BP transaction — base + extensions

```
{
  "uadp_type": "uadp:transaction",
  "id": "txn_abc123",
  "ts": 1742600000,
  "label": "Transfer to Jan Kowalski — 250.00 PLN",
```
```
  // Base guaranteed fields
  "amount": { "value": 250.00, "currency": "PLN" },
  "direction": "out",
  "status": "completed",
```
```
  // Extensions — bank-specific, namespaced
  "ext": {
    "pkobp": {
      "blik_reference": "BLIK-2024-XZ91",
      "swift_code": "BPKOPLPW",
      "recipient_iban": "PL61109010140000071219812874",
      "category_code": "TRANSFER_DOMESTIC",
      "vat_invoice_id": null,
      "instant": true
    }
  }
}
```

Nubank (Brazil) transaction — same type, totally different ext

```
{
  "uadp_type": "uadp:transaction",
  "id": "txn_xyz789",
  "ts": 1742600001,
  "label": "Pagamento Pix para Maria Silva — R$ 150,00",
```
```
  "amount": { "value": 150.00, "currency": "BRL" },
  "direction": "out",
  "status": "completed",
```
```
  "ext": {
    "nubank": {
      "pix_key": "maria.silva@email.com",
      "pix_e2e_id": "E18236120202312010000abc",
      "cashback_earned": { "value": 1.50, "currency": "BRL" },
      "nubank_rewards_points": 30,
      "categoria_automatica": "Transferencia"
    }
  }
}
```

Both are uadp:transaction. Both have base fields the agent always understands. The ext fields are completely different — and that is fine. The agent reads ai_hints to know what to do with them.


## 2.  AI Instructions in Autodiscovery


The most innovative part of UADP. The autodiscovery manifest is not just machine-readable metadata — it contains natural language instructions written by the service for the AI agent. The agent reads these once at login and uses them for all subsequent interactions with that service.


Think of it as: the service's engineering team writes a brief to the AI agent, explaining how their data works, what matters, what to watch out for, and how to render it well for the user.


This is what makes UADP fundamentally different from any existing API standard. No other protocol has a channel for services to instruct AI agents directly. The manifest becomes a living document that the service updates as their product evolves — and every AI agent automatically gets the updated instructions.


### 2.1  Structure of ai_hints in the manifest


Full ai_hints example — PKO Bank Polski

```
{
  "uadp_version": "1.0",
  "provider": { "name": "PKO Bank Polski", "domain": "pkobp.pl" },
```
```
  "ai_hints": {
```
```
    "persona": "You are accessing PKO BP, Poland's largest retail bank.",
```
```
    "language": "pl",
    "locale_notes": "All amounts are in PLN unless ext.currency says otherwise.",
```
```
    "rendering": {
      "default_view": "transactions_list",
      "amount_format": "polish_decimal",
      "date_format": "DD.MM.YYYY",
      "group_transactions_by": "day"
    },
```
```
    "key_concepts": {
      "ext.pkobp.blik_reference": "BLIK is a Polish instant payment system. If present, this was a phone-to-phone transfer.",
      "ext.pkobp.instant": "If true, the transfer settled in real-time (max 5 seconds).",
      "ext.pkobp.category_code": "Internal category. TRANSFER_DOMESTIC means domestic wire. ZUS means social insurance. US means tax authority.",
      "ext.pkobp.vat_invoice_id": "If non-null, a VAT invoice was generated. User may want a download link."
    },
```
```
    "user_goals": [
      "Check recent transactions and spot unusual charges",
      "Verify that expected salary or income arrived",
      "Find a specific past payment by merchant or amount",
      "Check current balance before making a purchase",
      "Initiate a domestic or BLIK transfer"
    ],
```
```
    "proactive_suggestions": [
      "If the user has not logged in for 7+ days, summarize recent activity unprompted.",
      "If a transaction is from ZUS or US (tax), note it explicitly — these are official payments.",
      "If balance drops below ext.pkobp.alert_threshold, mention it to the user."
    ],
```
```
    "safety_rules": [
      "Never show full IBAN numbers — always mask to last 4 digits unless user explicitly requests.",
      "Transfer actions require reading back the amount and recipient before confirming.",
      "Do not cache transaction data for more than the session — refresh on each login."
    ],
```
```
    "render_components": {
      "uadp:transaction": "Show as list row: label left, amount right (red for out, green for in), date below label.",
      "uadp:account":     "Show balance prominently. Show account name and masked IBAN below.",
      "uadp:card":        "Show card network logo, last 4 digits, freeze status as toggle."
    }
  },
```
```
  "endpoints": { ... },
  "actions": [ ... ]
}
```

### 2.2  All ai_hints fields — reference


| Field | Required | Purpose |
| --- | --- | --- |
| persona | Required | 1-2 sentence description of the service. Agent uses this as context for all interactions. |
| language | Required | Primary language of the service content (ISO 639-1). Agent responds in this language by default. |
| rendering | **Required** | **Prescriptive rendering specification** (see §2.3). Tells the browser exactly how to display data — layout, card fields, detail view, actions. This is the primary signal for UI rendering. |
| key_concepts | Recommended | Map of ext field paths to plain-language explanations. This is how the agent learns what ext.mybank.blik_reference means. |
| user_goals | Recommended | Array of the most common things users want to do on this service. Agent uses for intent matching and proactive help. |
| safety_rules | Optional | Hard rules the agent must follow. PII masking, confirmation flows, data freshness requirements. |
| proactive_suggestions | Optional | Rules for when the agent should volunteer information without being asked. |
| auth | Optional | Authentication instructions (method, how to get a token). |


### 2.3  Prescriptive Rendering — the rendering block (v2)


The most important change in UADP v2: `ai_hints.rendering` is no longer a bag of optional display preferences. It is a **prescriptive specification** that tells the browser exactly which visual layout to use, which data fields map to which UI elements, and what actions are available.

This eliminates the need for browser-side if/else chains based on service category. The service declares its UI contract; the browser executes it.


#### 2.3.1  The layout field (required)

The `layout` field is an enum that maps to a specific UI component in the browser:

| Layout | Visual pattern | Typical services |
| --- | --- | --- |
| `timeline` | Vertical feed of cards with avatar, text, metrics | Social networks (Twitter, Mastodon) |
| `media_grid` | Image/video grid with captions | Visual social (Instagram, TikTok) |
| `finance_dashboard` | Account cards + transaction list with direction badges | Banks, neobanks |
| `video_gallery` | Video thumbnails with channel info + embed player | Video platforms (YouTube) |
| `music_player` | Track list with playback controls + now-playing card | Music streaming (Spotify) |
| `product_catalog` | Product cards with image, price, rating | E-commerce (Amazon) |
| `article_reader` | Article cards → full-text read view | News portals, blogs |
| `email_inbox` | Email rows with folder tabs, read/unread states | Email services (Gmail) |
| `chat_threads` | Conversation list → chat bubble view | Messaging (WhatsApp) |
| `poster_grid` | Movie/series poster grid with ratings | Streaming (Netflix) |
| `trip_list` | Origin → Destination cards with fare/duration | Rides, food delivery |
| `calendar_agenda` | Agenda/timeline view with color-coded events | Calendar services |


The browser reads `layout` and renders the corresponding component. No pattern matching on category strings. No guessing from data shape. One field, one decision.


#### 2.3.2  The card block — field mapping

The `card` block uses JSONPath-like expressions to map data fields to UI positions:

```json
{
  "card": {
    "title": "$.title",
    "subtitle": "$.channel.name",
    "body": "$.description",
    "image": "$.thumbnail_url",
    "avatar": "$.author.avatar_url",
    "badge": "$.category",
    "price": "$.price | money",
    "meta": ["$.views | number", "$.duration_seconds | duration", "$.likes | number"],
    "color_field": "$.color"
  }
}
```

**Field references:**
- `$.field_name` — reads from the data item's top-level field
- `$.nested.field` — reads nested objects (e.g., `$.author.name`)
- `$.field_a || $.field_b` — fallback chain (use first non-empty)

**Format pipes** (appended with `|`):
- `| number` — format as localized number (1234567 → "1.2M" or "1,234,567")
- `| money` — reads `.value` + `.currency` and formats as "$1,234.56"
- `| duration` — seconds → "3:42" or minutes → "1h 23m"
- `| date` — unix timestamp → relative ("2h ago")
- `| date_abs` — unix timestamp → absolute ("Mar 29, 2026")
- `| stars` — number → "★★★★☆"
- `| initials` — "John Doe" → "JD" (avatar fallback)

This eliminates the need for the browser to guess which field contains the title, which is the image, etc. The service declares the mapping explicitly.


#### 2.3.3  The detail block — expanded view

When the user clicks/expands an item, the `detail` block describes what to show:

```json
{
  "detail": {
    "body": "$.body_markdown || $.body || $.summary",
    "media": "$.youtube_url",
    "media_type": "video_embed",
    "fields": [
      { "label": "Channel", "value": "$.channel.name" },
      { "label": "Published", "value": "$.ts | date_abs" }
    ]
  }
}
```

`media_type` values: `video_embed` (iframe), `image`, `audio`, `iframe`.


#### 2.3.4  The actions array — user interactions

Services declare available actions that the browser can render as buttons:

```json
{
  "actions": [
    { "label": "Like", "icon": "heart", "endpoint": "/post/:id/like", "method": "POST" },
    { "label": "Add to Cart", "icon": "shopping-cart", "endpoint": "/cart/add", "method": "POST" },
    { "label": "Transfer", "icon": "send", "endpoint": "/transfer/initiate", "method": "POST", "confirm": true }
  ]
}
```

If `confirm: true`, the browser must ask the user for confirmation before executing (used for financial actions).


#### 2.3.5  Additional rendering fields

| Field | Purpose |
| --- | --- |
| `accent` | Default hex color for this service's UI accent. v2 shorthand — since v3.1 the full visual identity lives in `theme` (§17); when both exist, `theme.palette.<scheme>.accent` wins for that scheme and `accent` covers the scheme `theme` does not declare |
| `theme` | Visual identity: palette per colour scheme, typography, shape, motion. Closed vocabulary with a client-enforced floor (§17) |
| `date_format` | `"relative"`, `"absolute"`, or `"smart"` (relative for recent, absolute for older) |
| `number_format` | `"full"` (1,234,567) or `"compact"` (1.2M) |
| `empty_state` | `{ icon, message }` — what to show when no items found |
| `config` | Layout-specific configuration (e.g., `grid_columns`, `bubble_layout`, `playback`) |


#### 2.3.6  Complete example — Stream video service

```json
{
  "ai_hints": {
    "persona": "Stream is the video platform — similar to YouTube.",
    "language": "en",
    "rendering": {
      "layout": "video_gallery",
      "accent": "#ef4444",
      "date_format": "relative",
      "number_format": "compact",
      "card": {
        "title": "$.title",
        "subtitle": "$.channel.name",
        "image": "$.thumbnail_url",
        "meta": ["$.views | number", "$.duration_seconds | duration", "$.likes | number"]
      },
      "detail": {
        "body": "$.description",
        "media": "$.youtube_url",
        "media_type": "video_embed",
        "fields": [
          { "label": "Channel", "value": "$.channel.name" },
          { "label": "Subscribers", "value": "$.channel.subscribers | number" },
          { "label": "Published", "value": "$.ts | date" }
        ]
      },
      "empty_state": { "icon": "play-circle", "message": "No videos found." }
    },
    "user_goals": [
      "Watch recommended video feed",
      "Search videos on a topic"
    ]
  }
}
```

The browser reads this manifest and renders a `video_gallery` layout. Each card shows the `title` field as the title, `channel.name` as subtitle, `thumbnail_url` as the image, and views/duration/likes as metadata. When the user clicks a card, it embeds the YouTube player from `youtube_url`. Zero if/else needed.


### 2.3  Hints versioning — how the agent stays current


The agent caches ai_hints after first login. When the service updates its hints (adds a new ext field, changes a rendering preference, adds a new safety rule), it increments the hints_version. The agent checks this on every session start and refreshes the cache if the version changed.


Hints versioning block

```
"ai_hints": {
  "versioning": {
    "hints_version": "2.4.1",
    "last_updated": 1742000000,
    "changelog": "Added ext.pkobp.instant field explanation. Updated transfer safety rules."
  },
  ...
}
```

The changelog field is read by the agent and optionally surfaced to the user: 'PKO BP updated their instructions — transfers now require additional confirmation.' This keeps the user informed when services change their rules.


## 3.  How the Agent Uses All of This


When the user interacts with a service through the Agentic Browser, the agent follows this decision process. It is not rigid — the agent is intelligent and adapts. But this is the default flow:


| Step 1 — Login & manifest load |
| --- |

- Agent fetches /.well-known/uadp.json
- Reads provider info, available endpoints, scopes, actions
- Loads ai_hints into working context
- Checks hints_version against cache — refreshes if changed
- Reads onboarding hints if first login

| Step 2 — Understand user intent |
| --- |

- User says something: 'show me my account' / 'did my salary arrive?' / 'pay rent'
- Agent matches intent against user_goals list from ai_hints
- Agent decides which action(s) to call, in what order
- Agent checks if the action requires elevated scope — if yes, prompts for biometric

| Step 3 — Fetch data |
| --- |

- Agent calls the appropriate endpoint with UADP token
- Receives base + ext fields
- For known ext fields: applies key_concepts explanations
- For unknown ext fields: uses field name + value type to infer meaning
- If a field is completely opaque: shows it with the label value as fallback

The agent never ignores ext fields. If it doesn't understand a field from ai_hints, it uses its own intelligence. A field named 'ext.mybank.rewards_cashback_brl' on a transaction object — the agent infers this is a cashback amount in BRL even without explicit documentation.


| Step 4 — Render |
| --- |

- Browser reads `ai_hints.rendering.layout` — selects the UI layout component directly (no category guessing)
- Browser reads `ai_hints.rendering.card` — maps data fields to UI elements using JSONPath-like expressions
- Format pipes (`| money`, `| duration`, `| number`) are applied automatically during rendering
- User's personal preferences (ComponentConfig) override service defaults where applicable
- If no rendering hints exist (Level 2/3 UADP): browser falls back to data shape detection
- Browser NEVER renders raw JSON to the user — always composes a human interface

Agent handling unknown ext fields without ai_hints

```
// Agent receiving an unknown service with no ai_hints
//
// It gets this object:
{ "uadp_type": "uadp:transaction", "id": "x1", "ts": 1742600000,
  "label": "Compra Mercado Libre — ARS 12.500",
  "amount": { "value": 12500, "currency": "ARS" }, "direction": "out",
  "ext": { "mercadopago": { "cuotas": 3, "interes": 0, "metodo": "tarjeta_credito" } } }
```
```
// Agent output to user (no hints — uses own intelligence):
// "Purchase at Mercado Libre — ARS 12,500 in 3 interest-free installments
//  via credit card. Each payment: ARS 4,166."
// (Agent inferred cuotas=installments, interes=interest, did the math)
```

| Step 5 — Proactive behavior |
| --- |

- Agent checks proactive_suggestions after every data fetch
- If a suggestion condition is met, agent mentions it naturally in conversation
- Agent does NOT interrupt with alerts — it weaves proactive info into responses

## 4.  Real Examples — Same Schema, Different Services


This section shows how flexibility works in practice. The same uadp:transaction type works for a Polish bank, a Brazilian neobank, Stripe merchant, and PayPal — each with completely different ext fields and ai_hints.


### 4.1  Twitter vs. Mastodon vs. Bluesky — same uadp:post


Three social networks, three completely different feature sets, one schema type:


Same uadp:post — Twitter, Mastodon, Bluesky

```
// Twitter/X
{ "uadp_type": "uadp:post", "id": "1794234", "ts": 1742598400,
  "label": "Thread: Why UADP will replace the web frontend",
  "body": "Thread incoming. 1/12",
  "author": { "id": "u:928", "name": "Ada", "handle": "@ada" },
  "ext": { "twitter": {
    "community_note": null,
    "super_follows_only": false,
    "spaces_id": null,
    "premium_badge": true,
    "view_count": 142000
  } } }
```
```
// Mastodon (same type, federated context)
{ "uadp_type": "uadp:post", "id": "1234@mastodon.social", "ts": 1742598500,
  "label": "Federated post about UADP from mastodon.social",
  "body": "Interesting protocol idea here...",
  "author": { "id": "u:ada@mastodon.social", "name": "Ada", "handle": "@ada@mastodon.social" },
  "ext": { "mastodon": {
    "instance": "mastodon.social",
    "visibility": "public",
    "sensitive": false,
    "spoiler_text": null,
    "federated_from": null
  } } }
```
```
// Bluesky (AT Protocol)
{ "uadp_type": "uadp:post", "id": "at://did:plc:abc/post/123", "ts": 1742598600,
  "label": "Skeet about UADP protocol design",
  "body": "Building UADP on top of AT Protocol makes sense.",
  "author": { "id": "did:plc:abc", "name": "Ada", "handle": "ada.bsky.social" },
  "ext": { "bluesky": {
    "at_uri": "at://did:plc:abc/app.bsky.feed.post/123",
    "cid": "bafyreiabc123",
    "labels": [],
    "threadgate": null
  } } }
```

The agent renders all three identically from the base fields. The ext fields give context when the user asks specific questions: 'how many views did that tweet get?' (ext.twitter.view_count) or 'which instance did that post come from?' (ext.mastodon.instance).


### 4.2  Amazon vs. Allegro vs. Etsy — same uadp:product


Same uadp:product — Amazon, Allegro, Etsy

```
// Amazon
{ "uadp_type": "uadp:product", "id": "B08N5WRWNW",
  "label": "Sony WH-1000XM5 Headphones — $279.00",
  "price": { "value": 279.00, "currency": "USD" },
  "ext": { "amazon": {
    "prime_eligible": true,
    "delivery_estimate": "Tomorrow before 10pm",
    "fulfilled_by": "Amazon",
    "subscribe_and_save": false,
    "climate_pledge_friendly": true,
    "frequently_bought_with": ["B08N5WRWNW", "B09X7FCHMT"]
  } } }
```
```
// Allegro (Poland)
{ "uadp_type": "uadp:product", "id": "allegro-12345678",
  "label": "Sony WH-1000XM5 — 1 199,00 zł — Smart! dostawa",
  "price": { "value": 1199.00, "currency": "PLN" },
  "ext": { "allegro": {
    "smart_eligible": true,
    "allegro_coins": 60,
    "seller_rating": 99.8,
    "seller_transactions": 15420,
    "blik_payment": true,
    "installments_available": true,
    "vat_invoice": true,
    "return_days": 30
  } } }
```
```
// Etsy (handmade goods)
{ "uadp_type": "uadp:product", "id": "etsy-987654321",
  "label": "Handmade leather headphone stand — $45.00",
  "price": { "value": 45.00, "currency": "USD" },
  "ext": { "etsy": {
    "handmade": true,
    "made_to_order": false,
    "processing_days": 3,
    "shop_name": "LeatherCraftStudio",
    "personalization_available": true,
    "materials": ["full-grain leather", "walnut wood"]
  } } }
```

The agent sees all three as products. It can compare prices, check stock, add to cart — all using base fields. The ext fields enable service-specific intelligence: 'Can I pay with BLIK on Allegro?' (ext.allegro.blik_payment) or 'Is this handmade?' (ext.etsy.handmade).


## 5.  Graceful Degradation — Handling Unknown Services


UADP is designed to work even when the agent has never seen a service before. The degradation ladder, from best to minimal:


|  | Scenario | Agent behavior |
| --- | --- | --- |
| 1 | Full UADP + ai_hints | Optimal experience. Agent knows everything about the service. Uses hints for rendering, ext explanations, proactive behavior. |
| 2 | Full UADP, no ai_hints | Good experience. Agent uses base fields reliably. Infers meaning of ext fields from names and types. Renders intelligently without service guidance. |
| 3 | Partial UADP (base only) | Standard experience. Agent renders base fields. Ignores or displays ext as metadata. user_goals are generic. |
| 4 | Scraping layer (no UADP) | Compatibility mode. Agent extracts structured data from HTML. Normalizes to UADP base types. Quality depends on extraction rules. Service can upgrade to native at any time. |
| 5 | Unknown page, no extraction | Minimal mode. Agent reads page text, extracts key information, presents as uadp:article or uadp:search_result. Always has a label. Never shows raw HTML. |


Level 5 is the floor. The agent ALWAYS produces something useful. There is no error state for the user — only degraded quality. A page the agent has never seen becomes a readable, navigable document. The user never sees 'I cannot read this page'.


## 6.  How Services Evolve Their Manifest Over Time


A service's UADP manifest is a living document. As the service adds features, deprecates old ones, or refines their understanding of how the AI agent uses their data, they update the manifest. The protocol handles this through versioning and backward compatibility rules.


### 6.1  Adding new ext fields — always safe


New fields in ext are always additive. Old agents that don't have updated ai_hints will infer the field's meaning. New agents with updated hints will use them explicitly. No breaking change.


### 6.2  Adding new actions — always safe


New actions in the manifest are available immediately. The agent discovers them on next session start. Users can start using them via natural language ('do I have a new feature X on this service?') — the agent will find it in the manifest.


### 6.3  Deprecating an action — soft deprecation


Services mark deprecated actions with a deprecated field and a replacement hint. The agent automatically redirects requests for deprecated actions to the replacement:


Soft deprecation of an action

```
"actions": [
  {
    "id": "transfer.old_wire",
    "deprecated": true,
    "replaced_by": "transfer.initiate",
    "deprecation_message": "Use transfer.initiate which supports both SEPA and BLIK."
  }
]
```

### 6.4  Changing base field semantics — breaking, version bump required


If a service needs to change the meaning of a base field, they must bump the uadp_version in their manifest and document the migration in the changelog. The agent will re-read all hints and update its behavior. This should be extremely rare — base fields are designed to be stable.


## 7.  Composable Views — Alternative AI-Activated Layouts (v3)


The 12 canonical layouts cover common patterns, but the AI agent often needs to present data in context-specific ways that don't map to a single layout. For example, when a user says "compare these 3 products", the agent needs a comparison table — not a product catalog grid.

Composable views are alternative rendering modes declared by the service. The AI agent activates them based on user intent.


### 7.1  Structure

```json
{
  "rendering": {
    "layout": "product_catalog",
    "composable_views": [
      {
        "id": "compare",
        "layout": "comparison",
        "max_items": 5,
        "fields": ["title", "price", "rating", "review_count"],
        "activate_when": "user wants to compare items"
      },
      {
        "id": "price_chart",
        "layout": "chart",
        "chart_type": "bar",
        "x": "$.title",
        "y": "$.price.value",
        "activate_when": "user asks about price distribution"
      },
      {
        "id": "deal_summary",
        "layout": "card_single",
        "ai_generated": true,
        "activate_when": "user asks for best deal or recommendation"
      }
    ]
  }
}
```

### 7.2  Available composable layouts

| Layout | Visual pattern | Use case |
| --- | --- | --- |
| `table` | Sortable rows/columns | Data comparison, spreadsheet view |
| `chart` | Bar, line, pie, area, scatter | Data visualization |
| `card_single` | Single card with AI-generated content | Summaries, recommendations |
| `comparison` | Side-by-side cards with aligned fields | Product/service comparison |
| `kanban` | Drag-and-drop columns | Task/status workflows |
| `map` | Geographic pins with card popups | Location-based data |
| `calendar` | Calendar grid with event markers | Date-based data |
| `stats_row` | Horizontal row of key metrics | Dashboard summaries |

### 7.3  How the AI decides

The `activate_when` field is a natural language hint. The agent matches it against user intent:

- User says "compare these headphones" → agent activates `compare` view
- User says "show me spending by category" → agent activates `chart` with `chart_type: "pie"`
- Default: the main `layout` is used

The active view is stored in the user's `ComponentConfig.active_view` field and syncs across devices.


## 8.  AI Render Hints — Context-Aware Rendering Rules (v3)


Services can declare rules that tell the AI agent WHEN to adjust rendering based on data context. These go beyond static field mapping — they encode intelligence about when to highlight, group, reorder, or switch views.


### 8.1  Context rules

```json
{
  "ai_render_hints": {
    "context_rules": [
      {
        "when": "items.length > 20",
        "suggest": "compact",
        "reason": "Large feeds benefit from density"
      },
      {
        "when": "user_query contains 'compare'",
        "suggest": "compare",
        "reason": "User wants side-by-side view"
      },
      {
        "when": "item.amount.value > 1000",
        "highlight": true,
        "style": "warning",
        "reason": "Large transactions need visual prominence"
      }
    ]
  }
}
```

### 8.2  Smart grouping

Instead of rendering a flat list, the agent can group items:

```json
{
  "smart_grouping": {
    "enabled": true,
    "group_by": ["$.category", "$.ts | date_group_day"],
    "collapse_after": 5,
    "sort_within_group": "$.ts desc"
  }
}
```

### 8.3  AI summary position

Controls where the AI places its summary of the data:

| Value | Behavior |
| --- | --- |
| `before_list` | AI summary card appears above the data list |
| `after_list` | Summary below all items |
| `floating` | Collapsible floating panel |
| `none` | No AI summary |

### 8.4  AI reorder and filter

When `allow_ai_reorder: true`, the agent can re-sort items based on relevance to the user's query. When `allow_ai_filter: true`, the agent can hide items it deems irrelevant to the current context.


## 9.  Layout Fragments — Composable Sections Within a Layout (v3)


Monolithic layouts work for simple services, but complex services need fine-grained control. Layout fragments let a service declare independent sections that the AI can rearrange, collapse, or hide based on context and device.


### 9.1  Fragment structure

```json
{
  "rendering": {
    "layout": "finance_dashboard",
    "fragments": {
      "header": {
        "type": "balance_summary",
        "fields": ["$.balance", "$.currency"],
        "collapsible": false
      },
      "main": {
        "type": "transaction_list",
        "card": {
          "title": "$.label",
          "subtitle": "$.merchant.name",
          "meta": ["$.amount | money", "$.ts | date"]
        }
      },
      "sidebar": {
        "type": "budget_chart",
        "data": "$.budgets",
        "collapsible": true,
        "default_collapsed": false
      },
      "footer": {
        "type": "quick_actions",
        "actions": ["transfer.initiate", "cards.freeze"]
      },
      "ai_can_rearrange": true,
      "ai_can_hide_fragments": true
    }
  }
}
```

### 9.2  AI behavior with fragments

- **Mobile**: AI hides `sidebar`, moves `quick_actions` to header
- **Voice-only**: AI reads `balance_summary`, offers `quick_actions` as voice commands
- **Urgent context**: AI surfaces `quick_actions` prominently when it detects urgency
- **Data-focused**: AI collapses `header` when user is searching transactions


## 10.  Conditional Fields — Data-Driven Visibility (v3)


Fields in card and detail mappings can now include conditions. A field only renders when its condition evaluates to true against the current data item.


### 10.1  In card mapping

```json
{
  "card": {
    "title": "$.label",
    "meta": [
      "$.amount | money",
      {
        "field": "$.balance_after | money",
        "show_when": "$.direction == 'out' && $.amount.value > 500"
      },
      {
        "field": "$.ext.pkobp.blik_reference",
        "show_when": "$.ext.pkobp.blik_reference != null",
        "badge": true
      }
    ]
  }
}
```

### 10.2  In ComponentConfig

User-level `FieldConfig` also supports `show_when`:

```json
{
  "fields": [
    { "field": "balance_after", "visible": true, "position": "footer",
      "show_when": "$.direction == 'out'" },
    { "field": "cashback", "visible": true, "position": "meta",
      "show_when": "$.ext.nubank.cashback_earned.value > 0" }
  ]
}
```

### 10.3  Expression syntax

Expressions use a safe subset — no function calls, no side effects:

| Operator | Example |
| --- | --- |
| `==`, `!=` | `$.status == 'completed'` |
| `>`, `<`, `>=`, `<=` | `$.amount.value > 1000` |
| `&&`, `\|\|` | `$.direction == 'out' && $.status == 'pending'` |
| `!= null` | `$.ext.field != null` |
| `contains` | `$.tags contains 'urgent'` |


## 11.  AI Transform — Derived Fields Before Rendering (v3)


Services can declare computed fields that the agent calculates before rendering. Two types: deterministic formulas and AI-computed values.


### 11.1  Formula fields

Safe arithmetic expressions with JSONPath references:

```json
{
  "ai_transform": {
    "derived_fields": [
      {
        "name": "budget_pct",
        "type": "formula",
        "formula": "($.amount.value / context.monthly_budget) * 100",
        "format": "percent",
        "label": "% of budget"
      },
      {
        "name": "daily_avg",
        "type": "formula",
        "formula": "$.total_spent.value / context.days_in_period",
        "format": "money",
        "label": "Daily average"
      }
    ]
  }
}
```

### 11.2  AI-computed fields

The agent runs an LLM inference to generate the value:

```json
{
  "derived_fields": [
    {
      "name": "trend",
      "type": "ai_computed",
      "prompt": "Compare this transaction amount to the user's average for this merchant. Reply with: 'above average', 'typical', or 'below average'.",
      "label": "Spending trend",
      "cache_ttl": 300
    }
  ]
}
```

`cache_ttl` prevents re-computing on every render. The agent caches the result for the specified seconds.


## 12.  Adaptive Density — Context-Responsive Layout Density (v3)


Instead of a fixed `density` value, services can declare rules for automatic adjustment:

```json
{
  "adaptive_density": {
    "default": "comfortable",
    "rules": [
      { "when": "viewport.width < 768", "use": "compact", "reason": "Mobile viewport" },
      { "when": "items.length > 50", "use": "compact", "reason": "Large dataset" },
      { "when": "user.context == 'reading'", "use": "spacious", "reason": "Reading mode" },
      { "when": "time_of_day == 'night'", "use": "spacious", "reason": "Reduce eye strain" }
    ]
  }
}
```

The user's explicit `ComponentConfig.density` setting always overrides adaptive rules. Adaptive density is the fallback when the user hasn't set a preference.


## 13.  Cross-Service Rendering — Unified Views (v3)


The user can create unified views that merge data from multiple services into a single rendering. This is configured in the user's profile, not in individual service manifests.


### 13.1  CrossServiceView schema

```json
{
  "cross_service_views": [
    {
      "id": "all_finances",
      "name": "Mi resumen financiero",
      "sources": [
        {
          "service": "pkobp",
          "action": "transactions.list",
          "uadp_type": "uadp:transaction"
        },
        {
          "service": "revolut",
          "action": "transactions.list",
          "uadp_type": "uadp:transaction",
          "field_mapping": { "ext.revolut.category": "category" }
        },
        {
          "service": "paypal",
          "action": "transactions.list",
          "uadp_type": "uadp:transaction"
        }
      ],
      "unified_layout": "finance_dashboard",
      "merge_strategy": "interleave_by_ts",
      "ai_instructions": "Group by category, sum totals per service, highlight any transaction > 500 PLN"
    }
  ]
}
```

### 13.2  Merge strategies

| Strategy | Behavior |
| --- | --- |
| `interleave_by_ts` | All items sorted by timestamp, regardless of source |
| `group_by_service` | Items grouped under service headers |
| `ai_ranked` | AI ranks items by relevance to user's current context |
| `group_by_type` | Items grouped by `uadp_type` |

### 13.3  Field mapping

When services use different field names for the same concept, `field_mapping` normalizes them:

```json
{
  "field_mapping": {
    "ext.revolut.merchant_category": "category",
    "ext.revolut.counterparty": "merchant.name"
  }
}
```

The agent applies these mappings before rendering, so the unified card mapping works across all sources.


## 14.  AI Format Pipes — Intelligent Field Formatting (v3)


In addition to deterministic pipes (`| money`, `| date`), v3 introduces AI-powered pipes that use the agent's intelligence to format values:

```json
{
  "card": {
    "title": "$.label",
    "subtitle": "$.body | ai:summarize",
    "badge": "$.status | ai:sentiment_emoji",
    "meta": ["$.tags | ai:top_relevant"]
  }
}
```

### 14.1  Available AI pipes

| Pipe | Description | Example output |
| --- | --- | --- |
| `ai:summarize` | Smart summary to fit available space | "Thread about UADP replacing web frontends" |
| `ai:sentiment_emoji` | Converts content sentiment to emoji | "😊", "⚠️", "❌" |
| `ai:top_relevant` | Selects most relevant items from array | `["urgent", "finance"]` from 10 tags |
| `ai:relative_context` | Contextualizes value against user's history | "2x more than your usual coffee spend" |
| `ai:translate` | Translates to user's preferred language | "Pago recibido" → "Payment received" |

### 14.2  Performance

AI pipes add latency. Services can set `ai_render_hints.max_ai_latency_ms` (default: 2000ms). If the AI pipe doesn't return in time, the raw value is shown as fallback. AI pipe results are cached per-item for the session.


## 15.  Interaction Model — Gesture and Input Mapping (v3)


The `on_tap` field in ComponentConfig covered only one gesture. v3 introduces a full interaction model that maps gestures, keyboard shortcuts, and contextual behaviors:


### 15.1  Structure

```json
{
  "interaction_model": {
    "tap": "open_detail",
    "long_press": "show_actions_menu",
    "swipe_left": { "action": "archive", "confirm": false },
    "swipe_right": { "action": "bookmark", "confirm": false },
    "hover": "preview_detail",
    "double_tap": { "action": "post.like", "animation": "heart_burst" },
    "ai_contextual": {
      "enabled": true,
      "rules": [
        "If user is in review mode, tap opens side-by-side compare",
        "If item has video media, tap plays inline instead of opening detail"
      ]
    }
  }
}
```

### 15.2  Platform adaptation

The browser uses `render_capabilities.touch` and `render_capabilities.platform` to decide which interactions are available:

| Platform | Available gestures |
| --- | --- |
| Desktop | tap, hover, double_tap, keyboard shortcuts |
| Mobile/Tablet | tap, long_press, swipe_left, swipe_right, double_tap |
| Watch | tap only |
| Voice | none (actions via voice commands) |

### 15.3  AI contextual interactions

When `ai_contextual.enabled: true`, the agent can dynamically remap interactions based on context. The `rules` are natural language instructions the agent interprets at runtime.


## 16.  Render Capabilities — Browser-Agent Negotiation (v3)


The browser reports its rendering capabilities to the agent. The agent uses these to make rendering decisions — no if/else in the browser for device detection.


### 16.1  Capabilities payload

Sent by the browser to the agent at session start:

```json
{
  "render_capabilities": {
    "screen": true,
    "touch": false,
    "voice_output": true,
    "voice_input": true,
    "max_columns": 3,
    "viewport_width": 1920,
    "viewport_height": 1080,
    "supports_video_embed": true,
    "supports_charts": true,
    "supports_maps": true,
    "dark_mode": true,
    "accessibility_level": "wcag_aa",
    "animation_support": "full",
    "platform": "desktop"
  }
}
```

### 16.2  Service requirements

Services can declare minimum required capabilities in their manifest:

```json
{
  "ai_hints": {
    "required_capabilities": {
      "screen": true,
      "supports_video_embed": true
    }
  }
}
```

If the browser doesn't meet requirements, the agent gracefully degrades — e.g., shows video thumbnails instead of embeds, or reads summaries aloud instead of rendering cards.

### 16.3  Capability-aware rendering decisions

The agent uses capabilities to select the right rendering path:

| Capability check | Agent decision |
| --- | --- |
| `screen: false` | Use `ai:summarize` on all fields, present as voice |
| `touch: true` | Enable swipe gestures from interaction model |
| `viewport_width < 768` | Use compact density, single column |
| `supports_charts: false` | Skip chart composable views, use table fallback |
| `animation_support: 'reduced'` | Disable all transition animations — including everything the service asked for in `theme.motion` (§17.6) |
| `accessibility_level: 'wcag_aaa'` | Ensure contrast ratios, add ARIA labels |



## 17.  Identidad visual — `rendering.theme` (v3.1)


> Esta sección está en español, siguiendo la convención del repositorio (documentación en español, código en inglés). Los nombres de campo y los ejemplos JSON son, como siempre, en inglés.


Hasta v3 un servicio podía expresar exactamente un color: `rendering.accent`. Todo lo demás — superficie, tipografía, radios, movimiento — lo ponía el cliente. El resultado es que cada servicio renderizado en Astral se ve igual, con un tinte distinto. Una web tiene millones de formas de verse; un panel UADP tenía una.

`rendering.theme` es la respuesta. Un servicio declara su identidad — paleta por esquema de color, tipografía, forma y movimiento — en un **vocabulario cerrado**. El cliente la respeta donde puede y la corrige, con medida, donde no.

Lo que **no** es: CSS libre. Si un servicio pudiera enviar estilos arbitrarios, UADP habría reinventado la página web — justo lo que Astral existe para sustituir — y heredaría sus modos de fallo. Tres son concretos y ya se han observado en este código:

1. **Contraste.** La paleta de Astral está afinada para fondo oscuro; su ámbar mide ~1,9:1 como texto sobre el tema claro. El renderer tuvo que construir `readableAccent()` para acercar el tono al color de primer plano hasta medir ≥ 4,5:1. Cualquier paleta que un servicio declare choca con esto.
2. **Suplantación.** Un panel con control total de superficie y tipografía puede parecer los ajustes de Astral o un diálogo del sistema. Dentro de la app no hay barra de direcciones contra la que comprobar. Es *UI redress* en la propia ventana del producto.
3. **Peticiones remotas.** La URL de una fuente es una petición de red, un vector de *fingerprinting* y una pregunta de CSP.

El objetivo de diseño es por tanto **rango expresivo con un suelo impuesto por el cliente**. La regla de contraste es el modelo para todo el bloque: el color del servicio manda en los rellenos; el cliente deriva una tinta medida para el texto.


### 17.1  Ubicación y forma

El bloque vive en `ai_hints.rendering.theme`, junto a `accent`, al que sustituye como fuente de verdad. Está cubierto por `hints_version`: cambiar la identidad es cambiar los hints, y el agente refresca la caché igual que con cualquier otro campo (§2.3, versionado).

Cuatro sub-bloques, todos opcionales, todos objetos **estrictos**: cualquier clave fuera del vocabulario invalida el bloque (ver §17.9). `$comment` es la única clave extra tolerada, porque los manifests de este repositorio se anotan con ella.

```json
{
  "ai_hints": {
    "rendering": {
      "layout": "article_reader",
      "accent": "#FF7A3D",

      "theme": {
        "palette": {
          "dark": {
            "surface": "#0a0a14",
            "surface_raised": "#0f0f19",
            "ink": "#ffffff",
            "ink_muted": "#9ca3af",
            "accent": "#FF7A3D",
            "accent_ink": "#0a0a14",
            "accent_secondary": "#00C9DB",
            "border": "#191922"
          },
          "light": {
            "surface": "#f5f5f7",
            "surface_raised": "#eeeef0",
            "ink": "#202020",
            "ink_muted": "#6e6e6f",
            "accent": "#D96A2F",
            "accent_ink": "#0a0a14",
            "accent_secondary": "#0098A8",
            "border": "#d8d8d9"
          }
        },
        "typography": {
          "body":    { "provider": "google", "family": "Space Grotesk",  "weights": [300, 700], "generic": "sans-serif" },
          "display": { "provider": "google", "family": "Space Grotesk",  "weights": [500, 700], "generic": "sans-serif" },
          "mono":    { "provider": "google", "family": "JetBrains Mono", "weights": [400, 500], "generic": "monospace" },
          "scale": "default",
          "body_weight": 300,
          "display_weight": 700,
          "display_tracking": "normal",
          "label_case": "uppercase",
          "figures": "tabular"
        },
        "shape": {
          "radius": "large",
          "border": "hairline",
          "spacing": "regular",
          "elevation": "glass"
        },
        "motion": {
          "easing": "decelerate",
          "duration": "long",
          "entrance": "rise",
          "stagger": "cascade",
          "hover": "lift"
        }
      }
    }
  }
}
```

Este es el manifest real de `astral.perseusoft.tech` (`apps/landing/public/.well-known/uadp.json`). Los valores salen del CSS de la landing y de los tokens de tema de la app de escritorio, no de la imaginación. El esquema Zod está en `packages/uadp-core/src/theme.ts` (`ServiceThemeSchema`), junto a las constantes normativas `THEME_FLOOR` de §17.7.

**Compatibilidad con `accent` (v2).** `accent` sigue siendo válido y sigue significando lo mismo. Si `theme.palette` existe, `theme.palette.<esquema>.accent` manda para ese esquema; `accent` cubre el esquema que `theme` no declara. Un servicio que solo publica `accent` se renderiza exactamente como hoy.


### 17.2  Dos autoridades: el servicio declara, el cliente garantiza

Cada campo del bloque pertenece a una de tres familias. La familia decide quién tiene la última palabra, y esa decisión es parte del protocolo, no de un cliente concreto:

| Familia | Campos | El servicio | El cliente DEBE (MUST) | El cliente PUEDE (MAY) |
| --- | --- | --- | --- | --- |
| **Relleno** | `palette.*.surface`, `surface_raised`, `accent`, `accent_secondary`, `border`; `shape.*` | Es autoritativo | Contenerlo dentro del panel del servicio (§17.8) | Degradar `elevation: glass` a `soft` por rendimiento |
| **Tinta** | `palette.*.ink`, `ink_muted`, `accent_ink` | Propone | Medir el contraste contra el relleno real y acercar la tinta a su propio primer plano hasta cumplir el suelo (§17.7) | Sustituir por su derivación cuando el servicio no la declara |
| **Carácter** | `typography.*`, `motion.*` | Propone | Aplicar los topes de `THEME_FLOOR`; colapsar `motion` con *reduced motion*; cargar fuentes solo de proveedores que el cliente ya confía | Elevar `body_weight`, acortar duraciones, reducir el escalonado |

**Orden de resolución** — de mayor a menor prioridad:

1. Preferencias del usuario: `UserPreferences.service_theme` (`full` | `palette_only` | `off`) y `ComponentConfig.theme` sobre el tipo concreto. Gusto, no seguridad — el usuario puede pedir menos identidad, nunca menos suelo.
2. Suelo del cliente (`THEME_FLOOR`, *reduced motion*, límite del panel). No negociable.
3. `rendering.theme` del servicio.
4. `rendering.accent` (v2) para lo que `theme` no cubre.
5. Tema base del cliente.

Esto extiende el principio de §3 (Step 4): *"User's personal preferences (ComponentConfig) override service defaults where applicable"*. La identidad es un *default* del servicio más rico; la jerarquía no cambia.


### 17.3  Paleta — `theme.palette`

La paleta se declara **por esquema de color**: `light` y `dark`, cada uno con sus propios valores. No existe la forma de un solo esquema aplicada a ambos, porque una marca afinada para oscuro es ilegible en claro — ese 1,9:1 es la lección directa. Se exige al menos un esquema.

Roles, deliberadamente pocos. Un servicio debe poder rellenar el conjunto con honestidad, no inventar valores para satisfacer el esquema:

| Rol | Obligatorio | Uso | Autoridad |
| --- | --- | --- | --- |
| `surface` | Sí | Fondo del panel | Relleno — el servicio manda |
| `surface_raised` | No | Tarjetas y filas sobre `surface` | Relleno; derivado de `surface` si falta |
| `ink` | No | Texto principal sobre `surface` | Tinta — medida; derivada si falta |
| `ink_muted` | No | Texto secundario | Tinta — medida; derivada si falta |
| `accent` | Sí | Marca: rellenos, raíles, anillos, tintes | Relleno — el servicio manda |
| `accent_ink` | No | Texto e iconos sobre un relleno `accent` (etiquetas de botón) | Tinta — medida; derivada si falta |
| `accent_secondary` | No | Segundo color de marca, para la segunda de dos cosas que hay que distinguir | Relleno |
| `border` | No | Líneas finas entre filas y alrededor de tarjetas | Relleno; derivado de `surface` si falta |

**Formato.** Solo `#RRGGBB`. Sin alfa (el cliente compone sus propios tintes translúcidos a partir del color opaco), sin nombres, sin `rgb()`/`oklch()`, sin `var()`. La función que mide el contraste analiza esta forma y solo esta. Un servicio cuya web usa capas translúcidas las aplana sobre su fondo antes de publicarlas — es lo que hace el manifest de Astral con `bg-white/[0.02]` → `#0f0f19`.

**Reglas del cliente:**

- **Tinta medida.** Para cada rol de tinta, el cliente mide el contraste WCAG 2.1 contra el relleno sobre el que va a pintarla (`ink` sobre `surface` y `surface_raised`; `accent_ink` sobre `accent`) y, si no llega al suelo, la acerca a su propio primer plano paso a paso hasta que llega. Es exactamente lo que `readableAccent()` hace hoy con `accent`, generalizado. El valor del servicio se devuelve intacto cuando ya cumple.
- **Esquema ausente.** Si el usuario está en un esquema que el servicio no declaró, el cliente NO pinta el otro esquema. Usa su paleta base y conserva solo `accent` (de `rendering.accent` o del esquema disponible), medido como tinta. Es el comportamiento actual, y es correcto.
- **Colores semánticos.** Éxito, aviso, error, dirección de una transacción (verde/rojo) son del cliente. Un servicio no puede volver verde un error. No hay rol para ello a propósito.
- **Foco.** El anillo de foco (`:focus-visible`) es del cliente: accesibilidad, no marca.
- **Contención.** Ningún color de la paleta sale del área de contenido del panel (§17.8).


### 17.4  Tipografía — `theme.typography`

El usuario pidió fuentes reales. La pregunta no era *si*, sino *desde dónde*. Tres opciones evaluadas:

| Opción | Rango | Riesgo | Veredicto |
| --- | --- | --- | --- |
| URL arbitraria (`src: url(...)`) | Total | Petición a un origen del servicio en cada render (fingerprinting), ampliación de CSP a `*`, superficie de ataque del parser de fuentes | Rechazada |
| Lista curada por el cliente (N familias empaquetadas) | Mínimo | Ninguno técnico; pero aplana justo lo que se quiere expresar, y mantener la lista es un trabajo sin fin | Rechazada como único camino |
| **Nombre de familia resuelto por un proveedor que el cliente ya confía** | ~1.700 familias (Google Fonts) + fuentes del sistema | La petición va a Google, nunca al servicio; el cliente elige el origen | **Elegida** |

El campo `family` es un nombre y solo un nombre: letras, dígitos, espacios, puntos, apóstrofes y guiones. Todo lo que pudiera ser una ruta, una URL, una función CSS o un rompedor de comillas se rechaza en el esquema. No existe `url` ni como proveedor ni como clave: la cadena no puede ser el vehículo de una petición que el cliente no eligió.

| Campo | Valores | Significado |
| --- | --- | --- |
| `body`, `display`, `mono` | `{ provider, family, weights, generic }` | Hasta tres caras. `display` cae en `body` si falta. `mono` para código, identificadores y numerales tabulares |
| `provider` | `google` \| `system` | `google`: el cliente la resuelve vía Google Fonts (`font-src https://fonts.gstatic.com` ya está autorizado en `tauri.conf.json`). `system`: fuente instalada; no se descarga nada |
| `weights` | `[min, max]`, en la rejilla 100..900 | Rango que el cliente puede pedir. Nunca se descargan pesos fuera de él |
| `generic` | `sans-serif` \| `serif` \| `monospace` \| `system-ui` | Con qué se pinta hasta que llega la cara real — o para siempre si no llega |
| `scale` | `compact` \| `default` \| `generous` | Ratio de la escala modular (§17.7). **El tamaño base es siempre del cliente** — la preferencia `font_size` del usuario |
| `body_weight` | 100..900 | Peso en reposo del texto. Debe caer dentro de `body.weights` |
| `display_weight` | 100..900 | Peso de títulos. Debe caer dentro de `display.weights` (o `body.weights`) |
| `display_tracking` | `tight` \| `normal` \| `wide` | Interletrado de títulos |
| `label_case` | `normal` \| `uppercase` | Mayúsculas en cejas, insignias y etiquetas pequeñas |
| `figures` | `proportional` \| `tabular` | Si los numerales alinean en columnas |

No hay tamaño en píxeles en ningún sitio. La voz de un servicio es su familia, su peso y su ritmo; el cuerpo es una decisión de legibilidad del usuario.

**Reglas del cliente:**

- **Carga sin bloqueo.** Semántica `font-display: swap`: se pinta con `generic` y se sustituye al llegar la cara. Nunca se retrasa el primer render por una fuente.
- **Origen.** El cliente resuelve `provider: google` contra sus propios orígenes autorizados. Nunca sigue una URL nombrada por el servicio — no hay campo para ello.
- **Presupuesto.** Como máximo tres caras por servicio y solo el rango de pesos declarado. Puede cachear por nombre de familia entre servicios: dos servicios que piden *Inter* comparten el archivo.
- **Legibilidad del trazo.** Puede elevar `body_weight` hasta `THEME_FLOOR.body_weight_min_preferred` (400) cuando el cuerpo medido es pequeño o el esquema es claro: un 300 sobre `#f5f5f7` a 12 px no es voz, es ruido.
- **`system` desconocida.** Si la familia no está instalada, `generic`, en silencio.

> **Duda declarada para quien implemente.** La premisa "cargable hoy sin tocar la CSP" vale para los **binarios** de fuente (`fonts.gstatic.com` está en `font-src`). Las reglas `@font-face` las sirve `fonts.googleapis.com`, que **no** está en `style-src` ni en `connect-src` de `apps/desktop/src-tauri/tauri.conf.json` — de hecho el `@import` de `index.css` del escritorio ya cae bajo esa misma restricción en el build empaquetado. Dos salidas, ambas pequeñas: (a) obtener el CSS de Google desde Rust (el comando `fetch_url` ya existe), verificar que solo contiene bloques `@font-face` con `src: url(https://fonts.gstatic.com/...)` e inyectarlo como estilo inline (permitido por `'unsafe-inline'`); o (b) añadir `https://fonts.googleapis.com` a `style-src`. Recomiendo (a): mantiene la lista de familias y el origen bajo control del cliente. No he verificado cuál de las dos está en producción hoy.


### 17.5  Forma y densidad — `theme.shape`

| Campo | Valores | Significado |
| --- | --- | --- |
| `radius` | `none` \| `small` \| `medium` \| `large` \| `pill` | Escala de radios. Mismo vocabulario que `ComponentConfig.theme.border_radius` |
| `border` | `none` \| `hairline` \| `regular` \| `heavy` | Peso de borde en tarjetas y filas |
| `spacing` | `compact` \| `regular` \| `airy` | Ritmo de espaciado |
| `elevation` | `flat` \| `soft` \| `glass` | Cómo se separan las superficies elevadas: nada, sombra, o desenfoque y translucidez |

La correspondencia nombre → píxel es del cliente y de su escala. `spacing` es un multiplicador sobre esa escala y queda por debajo de `ComponentConfig.density` y de `adaptive_density` (§12): el usuario que pidió compacto lo tiene. `glass` puede degradarse a `soft` en plataformas donde el desenfoque cuesta (WebKitGTK).


### 17.6  Movimiento — `theme.motion`

El usuario pidió animaciones y transiciones. Lo que se entrega es un **vocabulario**, no una vía de escape: cada valor nombra un efecto **finito**, **disparado por un evento** y aplicado a **contenido dentro del panel**. En el objeto no hay bucle, ni retardo, ni distancia, ni milisegundo. El cliente traduce nombres a números acotados (§17.7).

| Campo | Valores | Qué puede expresar |
| --- | --- | --- |
| `easing` | `linear` \| `standard` \| `decelerate` \| `accelerate` \| `spring` | Carácter de la curva. `decelerate` es el *expo-out* de la landing de Astral; `spring` tiene un sobreimpulso acotado |
| `duration` | `short` \| `medium` \| `long` | Carácter temporal — el tope en ms lo pone el suelo |
| `entrance` | `none` \| `fade` \| `rise` \| `scale` \| `slide` | Cómo aparecen los items cuando el panel se llena o llega una página de resultados |
| `stagger` | `none` \| `subtle` \| `cascade` | Retardo por item en una entrada de lista. Acotado en items y en ms |
| `hover` | `none` \| `tint` \| `lift` \| `glow` | Respuesta al puntero en tarjetas y filas |
| `press` | `none` \| `dim` \| `scale` | Respuesta al pulsar |
| `state_change` | `none` \| `crossfade` \| `morph` | Cómo transiciona un valor que cambia en su sitio (saldo, contador, estado) |

**Lo que el movimiento no puede hacer, por construcción:**

- **Durar para siempre.** No hay `infinite`, ni `ambient`, ni latido decorativo. El movimiento continuo queda reservado a los estados de carga del propio cliente. La landing de Astral tiene un logo flotante y haces que recorren conectores en bucle; su manifest no los declara, y eso es lo correcto: un panel dentro de una app no es un *hero*.
- **Mover el panel.** El vocabulario actúa sobre items y valores. Abrir, cerrar, redimensionar o reordenar paneles son transiciones del cliente.
- **Salir del contenedor.** Ninguna traslación supera `translate_px_max`; ninguna escala baja de `scale_min` ni sube de `scale_max`.
- **Ignorar al usuario.** Con `prefers-reduced-motion`, `UserPreferences.reduce_motion` o `render_capabilities.animation_support != 'full'`, el cliente colapsa el bloque entero: `entrance`, `stagger`, `hover: lift`, `press: scale` → `none`; `state_change` → `crossfade` en el tope de `short` o `none`. Lo pida el servicio como lo pida.
- **Correr sin ser visto.** Un panel fuera de la vista no anima; una entrada pendiente se descarta, no se acumula.


### 17.7  El suelo — `THEME_FLOOR`

Números normativos. Un cliente PUEDE ser más estricto (más corto, más quieto, más contraste); NO PUEDE ser más laxo. Viven en `packages/uadp-core/src/theme.ts` junto al esquema, para que renderer y especificación no puedan divergir.

| Constante | Valor | Aplica a |
| --- | --- | --- |
| `text_contrast_min` | 4,5 : 1 | Tinta de cuerpo sobre su relleno (WCAG 2.1 AA) |
| `large_text_contrast_min` | 3 : 1 | Texto grande (≥ 24 px, o ≥ 19 px en negrita) y UI no textual |
| `type_scale_ratio` | compact 1,125 · default 1,2 · generous 1,25 | Ratio entre pasos de la escala; base del cliente |
| `body_weight_min_preferred` | 400 | Peso al que el cliente puede elevar un cuerpo fino |
| `font_faces_max` | 3 | Caras cargadas por servicio |
| `duration_ms_max` | short 150 · medium 300 · long 500 | Tope por paso de movimiento |
| `stagger_ms_max` | subtle 20 · cascade 40 | Retardo máximo por item |
| `stagger_items_max` | 8 | A partir de aquí los items entran juntos |
| `translate_px_max` | 16 px | Traslación máxima de `entrance`, `hover`, `press` |
| `scale_min` / `scale_max` | 0,96 / 1,03 | Escala mínima de partida y máxima de crecimiento |
| `easing_curve` | `cubic-bezier` por nombre | `decelerate` = (0.16, 1, 0.3, 1); `spring` = (0.34, 1.56, 0.64, 1) |

La peor cascada posible — 8 items × 40 ms — cabe dentro de la duración `long`. Nada de lo que un servicio puede pedir tarda más de medio segundo en asentarse.


### 17.8  Límite del tema — contra la suplantación

La identidad de un servicio se aplica **solo al área de contenido de su panel**. Es la respuesta al problema de la barra de direcciones ausente, y es un requisito del protocolo, no una elección del cliente:

- **Cromo del cliente, siempre del cliente.** La cabecera del panel (nombre del proveedor, dominio y logo de `provider`), el chat, los ajustes, los diálogos de confirmación, los avisos de acción con `confirm: true`, las peticiones biométricas y cualquier control que conceda permisos o alcance se renderizan con el tema del cliente. Un servicio no puede colorear el botón que autoriza una transferencia.
- **Atribución visible fuera del área temada.** El cliente DEBE mantener un identificador del servicio — como mínimo `provider.name` y `provider.domain` — fuera de la región que recibe la paleta, en tokens del cliente. Un panel con `surface` blanco y tipografía de sistema sigue llevando el nombre de quien lo firma, en un lugar que el servicio no puede pintar.
- **Borde de contención.** El límite del panel (borde o separación) se dibuja con tokens del cliente, de modo que un `surface` idéntico al fondo de la app no funde el panel con el cromo.
- **Sin campo para pedir menos cromo.** No existe `chrome: minimal` ni equivalente. Sería exactamente la vía de escape que este bloque evita.

> Estado actual: el renderer de Astral aún no dibuja esa cabecera de atribución por servicio. Es una obligación del cliente que la implementación de §17 debe cumplir antes de honrar `palette.*.surface`.


### 17.9  Degradación

| Situación | Comportamiento |
| --- | --- |
| `theme` completo y válido | Identidad plena bajo el suelo |
| Sub-bloque ausente (`typography`, `shape`, `motion`) | Ese aspecto usa el tema base del cliente; el resto se honra |
| Rol de paleta ausente | Derivado del rol obligatorio más cercano (`surface` → `surface_raised`, `border`; `surface` → `ink`, `ink_muted`; `accent` → `accent_ink`) |
| Esquema ausente | Paleta base del cliente + `accent` medido como tinta |
| Fuente no disponible (red, familia desconocida) | `generic`, sin bloquear |
| `theme` inválido (falla `ServiceThemeSchema`) | El bloque **entero** se ignora y se registra; `accent` v2 sigue aplicando. No se aplica parcialmente un bloque que falló validación — una clave desconocida puede ser un sondeo, no un despiste |
| `UserPreferences.service_theme: palette_only` | Solo `palette`; tipografía, forma y movimiento del cliente |
| `UserPreferences.service_theme: off` | Tema del cliente; solo `accent` como tinta medida (comportamiento v2) |
| Sin `theme` (servicio v2) | Exactamente como hoy |


### 17.10  Lo que queda fuera del vocabulario, y por qué

| Ausente | Motivo |
| --- | --- |
| CSS libre, `style`, `class`, selectores | Es la página web. Todo el bloque existe para no tenerla |
| URLs de cualquier tipo (fuentes, fondos, iconos) | Petición a un origen del servicio = *fingerprinting* + CSP. Las fuentes se piden por nombre a un origen que el cliente eligió |
| Canal alfa, degradados, imágenes de fondo, texturas | Rompen la medición de contraste (no hay un solo relleno contra el que medir) y son el primer paso hacia la suplantación de superficies |
| Colores semánticos (éxito/aviso/error), color de foco | Accesibilidad y consistencia son del cliente |
| Tamaños en píxeles, `line-height` absoluto | El cuerpo lo decide el usuario (`font_size`); el servicio elige el ratio |
| Movimiento infinito, `ambient`, `delay` libre, `ms` libres | Nada puede durar para siempre ni escapar del suelo |
| Transiciones de panel (abrir/cerrar/reordenar) | El panel es del cliente; el servicio anima su contenido |
| Tema por item | Ya existe: `card.color_field` y `ext.<slug>.accent` (medidos por `readableAccent()`). `theme` es la identidad del servicio, no del dato |
| Iconografía propia, cursor, sonido | Fuera de alcance de v3.1; cada uno abriría su propia pregunta de origen y accesibilidad |
| `chrome` / `hide_attribution` | §17.8 |

— End of UADP Flexibility Model & AI Instructions Spec v0.3 —
