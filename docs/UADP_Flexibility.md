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
| language | Deprecated (v3.2) | Was: primary language of the service content, and the language the agent replied in. Replaced by the manifest-level `languages` block (§19): the reply language is the user's, never the service's. Still accepted; when both are present it MUST equal `languages.default`. |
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
            "accent": "#B05220",
            "accent_ink": "#ffffff",
            "accent_secondary": "#007884",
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

- **Durar para siempre.** No hay `infinite`, ni latido decorativo, en **este** bloque: `motion` nombra respuestas a eventos y nada más. El movimiento continuo existe desde v3.3 como bloque aparte, `theme.ambient` (§20.4), con cuatro roles cerrados, su propio suelo y su propio interruptor; la landing de Astral lo usa para su logo flotante y sus haces en los conectores. Separarlo es deliberado: un cliente puede apagar lo ambiental sin tocar las transiciones, y "movimiento" sigue significando "una respuesta".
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
| `theme` inválido (falla `ServiceThemeSchema` en un valor, un suelo o una regla cruzada) | El bloque **entero** se ignora y se registra; `accent` v2 sigue aplicando. No se aplica parcialmente un bloque que falló validación |
| Palabra que una lista cerrada opcional no tiene (`entrance: "blur"`, `radius: "squircle"`) | **No invalida el bloque.** El cliente descarta ese campo — el aspecto queda como si el servicio no lo hubiera declarado — lo registra con la palabra, y aplica el resto (`readBlock`, §23.7). Para el editor sigue siendo un error de *lint* |
| Clave que el vocabulario no nombra, en cualquier objeto del bloque | **No invalida el bloque.** El cliente la descarta, la registra y aplica el resto (`readBlock`, §23); para el editor es un error de *lint* (`lintBlock`). Hasta v3.5 esta fila decía "una clave desconocida puede ser un sondeo, no un despiste" e invalidaba el bloque entero; §23 explica por qué eso rompía a todos los clientes desplegados con cada campo nuevo, y por qué la clave sigue sin llegar al renderer |
| `UserPreferences.service_theme: palette_only` | Solo `palette`; tipografía, forma y movimiento del cliente |
| `UserPreferences.service_theme: off` | Tema del cliente; solo `accent` como tinta medida (comportamiento v2) |
| Sin `theme` (servicio v2) | Exactamente como hoy |


### 17.10  Lo que queda fuera del vocabulario, y por qué

| Ausente | Motivo |
| --- | --- |
| CSS libre, `style`, `class`, selectores | Es la página web. Todo el bloque existe para no tenerla |
| URLs de cualquier tipo (fuentes, fondos, iconos) | Petición a un origen del servicio = *fingerprinting* + CSP. Las fuentes se piden por nombre a un origen que el cliente eligió. **v3.3:** el logo de marca se declara como ruta en el mismo origen y lo resuelve un *proxy*, nunca el cliente (§20.3) |
| Canal alfa, degradados **de superficie**, imágenes de fondo, texturas | Rompen la medición de contraste (no hay un solo relleno contra el que medir) y son el primer paso hacia la suplantación de superficies. **v3.3:** un degradado existe solo como *tinta* de titulares (`palette.*.ramp` + `theme.ink`), medido en toda su longitud (§20.2); nunca como relleno |
| Colores semánticos (éxito/aviso/error), color de foco | Accesibilidad y consistencia son del cliente |
| Tamaños en píxeles, `line-height` absoluto | El cuerpo lo decide el usuario (`font_size`); el servicio elige el ratio |
| `delay` libre, `ms` libres, `keyframes` | Nada escapa del suelo. **v3.3:** el movimiento continuo tiene bloque propio, `theme.ambient`, con roles cerrados y un tope de tiempo de ejecución (§20.4) |
| Transiciones de panel (abrir/cerrar/reordenar) | El panel es del cliente; el servicio anima su contenido |
| Tema por item | Ya existe: `card.color_field` y `ext.<slug>.accent` (medidos por `readableAccent()`). `theme` es la identidad del servicio, no del dato |
| Iconografía propia, cursor, sonido | Fuera de alcance de v3.1; cada uno abriría su propia pregunta de origen y accesibilidad |
| `chrome` / `hide_attribution` | §17.8 |

## 18.  Navegación — `navigation` y `links` (v3.2)


> Esta sección está en español, como §17, siguiendo la convención del repositorio (documentación en español, código en inglés). Los nombres de campo y los ejemplos JSON son en inglés. **Inconsistencia declarada:** las secciones §1–§16 y §20 de este archivo están en inglés; §17, §18 y §19 en español. No se ha traducido nada en estos cambios porque no es su objeto; queda señalado para que quien mantenga el documento decida en un solo sentido.

Hasta v3.1 un servicio UADP era, en la práctica, **una** colección: un `feed`, un `search`, quizá unos endpoints por tipo. El manifest de Astral describía una sola página — el índice — como 20 objetos agrupados por `ext.astral.section`. Pero el sitio tiene once páginas, y un banco tiene cuentas, tarjetas, préstamos y extractos; una tienda tiene categorías; un medio tiene secciones. Un servicio con más de una parte necesita que el agente sepa **qué existe**, **cómo pedir la parte correcta** y **cómo saber que hay más** cuando tiene un objeto delante.

§18 y §19 son **un solo diseño**. Páginas × idiomas es una matriz: un nodo de navegación declara en qué idiomas existe, una respuesta declara en cuál se sirvió, y un enlace `alternate` lleva de una celda de la matriz a otra. Pegar el idioma a un modelo de navegación pensado en monolingüe habría dado un parche; por eso los dos bloques comparten el vocabulario (`LangTagSchema`, `hreflang`, `languages` por nodo) y se validan juntos en `UadpManifestSchema`.


### 18.1  Dos piezas: el mapa y el puntero

| Pieza | Dónde vive | Qué es | Quién la define |
| --- | --- | --- | --- |
| **Mapa** — `navigation` | Manifest, nivel superior | Nodos con nombre, un árbol vía `parent`, un endpoint por nodo obtenible, idiomas por nodo, pistas de enrutado | El servicio, una vez |
| **Puntero** — `links[]` | Cada objeto y cada envoltorio de respuesta (campo **base**, opcional) | "Hay más aquí": una relación cerrada y un `href` que se sigue con un `GET` | El servicio, en cada respuesta |

¿Por qué `links` es **base** y no una convención `ext.*`? Porque "hay más aquí" es lo único que todo servicio necesita decir y que el agente debe entender **sin hints**. Un `ext.acme.more_url` funciona para Acme y para nadie más; un `links[rel=collection]` lo entiende cualquier cliente el primer día. Es la misma razón por la que `label` es base: el mínimo que permite hacer algo útil sin conocer el servicio. El coste es un campo opcional más en el contrato; los objetos existentes no cambian.

¿Por qué `content_taxonomy` e `intents` **no** bastan? `content_taxonomy` es una lista plana de temas para el catálogo del *Mind* (`mind.rs` la vuelca como `topics:[…]`); `intents` es pregunta → endpoints. Ninguno expresa jerarquía, ni identidad por página (etiqueta, canónica, idiomas, qué tipos devuelve), ni permite que un **objeto** apunte a una colección. Se conservan los dos — el *Mind* de hoy los lee — y `intents` gana `nodes[]` para nombrar los mismos sitios sobre el mapa. `navigation` es lo nuevo: la estructura.


### 18.2  El mapa — `navigation`

```json
"navigation": {
  "home": "index",
  "nodes": [
    { "id": "index", "label": "Astral — The Agentic Browser", "endpoint": "/uadp/v1/page", "canonical": "/",
      "sections": [ { "id": "overview", "label": "Overview" }, { "id": "downloads", "label": "Download" } ],
      "focus_when": "the user asks what Astral is or wants to download it; the default when no other node fits",
      "tags": ["astral", "overview", "download", "descargar"] },
    { "id": "use-cases", "label": "Use cases", "parent": "index" },
    { "id": "use-cases/banking", "label": "Agentic Banking — …", "endpoint": "/uadp/v1/pages/use-cases/banking",
      "canonical": "/use-cases/banking", "parent": "use-cases", "returns": ["uadp:content_section", "uadp:feature"],
      "focus_when": "the user asks about banks, balances, transfers, bills …", "tags": ["banking", "banca", "saldo"] },
    { "id": "vs/chrome", "label": "Astral vs Chrome: …", "endpoint": "/uadp/v1/pages/vs/chrome", "parent": "vs",
      "languages": ["en"] }
  ]
}
```

| Campo | Obligatorio | Significado | El cliente DEBE (MUST) | El cliente PUEDE (MAY) |
| --- | --- | --- | --- | --- |
| `home` | Sí | Nodo que se obtiene cuando el usuario pregunta por el servicio en general. Debe tener `endpoint` | Usarlo como destino por defecto | — |
| `nodes[].id` | Sí | Slug con `/` entre niveles (`use-cases/banking`). Único. **Estable entre idiomas** | Tratarlo como identidad del nodo | — |
| `label` | Sí | Título humano, en `languages.default`. Traducible vía `i18n` (§19.4) | Mostrarlo, o su traducción de `i18n`, nunca traducirlo por su cuenta sin marcarlo | — |
| `description` | No | Una línea para listar y enrutar | — | Usarla en el catálogo del agente |
| `endpoint` | No | Dónde se obtienen los objetos del nodo. Sin él, el nodo es **estructural** y debe tener hijos | Obtener solo nodos con endpoint | — |
| `canonical` | No | Página humana equivalente (`/manifesto`) | — | Ofrecer "abrir en la web" |
| `parent` | No | Id del padre. Ausente = nivel superior. El orden entre hermanos es el del array | Construir migas y menús a partir de él | — |
| `languages` | No | Idiomas en los que **este nodo** existe. Ausente = hereda `languages.content` | Consultarlo **antes** de pedir (§19.5) | — |
| `returns` | No | Tipos que devuelve el endpoint | — | Elegir layout antes de la respuesta |
| `sections` | No | Grupos con nombre dentro de la colección, en orden (`{ id, label }`). Es el vocabulario de `ext.<slug>.section` | — | Renderizar un índice de la página |
| `focus_when` | No | **Cara al agente**: cuándo este nodo responde a la pregunta. Mismo idioma que `rendering.config.sections[].focus_when` | — | Ponerlo en el prompt de enrutado |
| `tags` | No | Palabras clave, en cualquier idioma. Mismo papel que `search.domain_tags`, por nodo | — | Usarlas para *matching* léxico |

**v3.4 (§21).** Un nodo puede llevar además `short_label` — la palabra del menú, distinta del título — y `navigation` puede llevar `primary`, la selección del editor para la barra, en su orden. Los dos se especifican en §21, en inglés.

**v3.5 (§22).** Una entrada de `primary` puede llevar `emphasis`: `plain` (por defecto) o `call_to_action`, la única entrada que el editor más quiere que se pulse. Como máximo una por menú, y nunca sobre un nodo estructural. Se especifica en §22, en inglés.

**Reglas del bloque** (todas en `NavigationSchema`, `packages/uadp-core/src/navigation.ts`): ids únicos; `parent` existente y distinto de sí mismo; sin ciclos; profundidad ≤ `NAVIGATION_FLOOR.depth_max`; `home` existe y tiene endpoint; un nodo sin endpoint tiene al menos un hijo (no hay hojas muertas). Objetos **cerrados**: el vocabulario es exactamente las claves que nombra este documento, más `$comment`. Una clave fuera de él es un error para quien **publica** (`lintBlock`) y una clave descartada y registrada para quien **lee** (`readBlock`): el bloque sigue siendo válido sin ella. Es la regla de compatibilidad de todo el protocolo, §23. Hasta v3.5 esta frase decía lo contrario — "una clave desconocida puede ser un sondeo, no un despiste; invalida el bloque" — y cada campo añadido después (`short_label`, `emphasis`) dejó sin navegación a todo cliente que leía con el esquema anterior.

**Lo que un nodo no puede hacer:** declarar un `endpoint` con query o con origen (`EndpointPathSchema`: ruta absoluta en el servicio, sin `?` ni `#`); declarar un idioma que `languages.content` no declara (`checkNavigationLanguages`, refinamiento a nivel de manifest); llevar un icono por URL o cualquier cosa que sea una petición (§17.10 aplica).


### 18.3  El envoltorio de respuesta

Una respuesta que **es** un nodo lo dice:

```json
{
  "type": "uadp:feed",
  "node": "use-cases/email",
  "lang": "en",
  "total": 18,
  "links": [
    { "rel": "canonical", "href": "https://astral.perseusoft.tech/use-cases/email" },
    { "rel": "up", "node": "index", "href": "/uadp/v1/page" }
  ],
  "items": [ … ]
}
```

`node` ata la respuesta al mapa; `lang` es el gemelo de `Content-Language` dentro del cuerpo (§19.5); `links` a este nivel llevan `up`, `canonical` y — cuando hay más de un idioma — un `alternate` por idioma. La paginación (`cursor`, `next_cursor`) sigue exactamente donde estaba: en el envoltorio, nunca como enlace (§18.6).


### 18.4  El puntero — `links[]`

Vocabulario **cerrado** de relaciones, tomado de RFC 8288 donde la relación web encaja:

| `rel` | Significado | `id` | `hreflang` |
| --- | --- | --- | --- |
| `up` | La colección a la que pertenece este objeto | — | — |
| `collection` | Otra colección que merece obtenerse: "hay más aquí" | — | — |
| `item` | Un objeto concreto | Nombra el objeto dentro de la respuesta de `href` | — |
| `next` / `prev` | El hermano en una secuencia ordenada (un paso de flujo, un capítulo) | Nombra el hermano | — |
| `related` | Contenido editorialmente relacionado, mismo servicio | — | — |
| `alternate` | Lo mismo en otro idioma | — | **Obligatorio** |
| `canonical` | La página humana de este objeto o colección | — | — |
| `detail` | La forma completa de un objeto resumido | Opcional | — |

Forma: `{ rel, href, node?, id?, label?, hreflang?, uadp_type? }`. **`href` es siempre obligatorio**: todo enlace se sigue con un `GET`, sin lógica de resolución. `node` añade la posición en el mapa cuando el destino es un nodo; `id` apunta a un objeto dentro de esa respuesta.

Ejemplo real (`/uadp/v1/pages/use-cases/email`, primer objeto):

```json
"links": [
  { "rel": "up", "node": "use-cases/email", "href": "/uadp/v1/pages/use-cases/email" },
  { "rel": "canonical", "href": "https://astral.perseusoft.tech/use-cases/email" },
  { "rel": "related", "node": "uadp", "href": "/uadp/v1/pages/uadp", "label": "UADP Protocol" },
  { "rel": "related", "node": "use-cases/banking", "href": "/uadp/v1/pages/use-cases/banking", "label": "Banking use case" }
]
```

Los `related` son, literalmente, los chips de "Explore Astral" que la página tiene al pie. No se ha inventado ningún enlace que la web no tenga.

**Compatibilidad.** `uadp:flow_step.next_id` sigue siendo válido y significa lo mismo; los objetos de Astral llevan ahora ambos (`next_id` y `links[rel=next]`). `source_url` / `url` en los tipos siguen siendo el enlace humano del tipo; `canonical` es su generalización para cualquier objeto.


### 18.5  Reglas del cliente — seguir enlaces

| El cliente DEBE (MUST) | Por qué |
| --- | --- |
| Seguir automáticamente solo enlaces cuyo `href` sea una ruta relativa o cuyo origen sea el de `base_url` (`linkIsSameOrigin`) | Un enlace es una petición que el agente hace en nombre del usuario. Un servicio no puede usarlo para que el agente llame a otro origen (SSRF, exfiltración por *referer*, *fingerprinting*). Los enlaces entre servicios ya tienen su sitio: `relationships` y `cross_service_links` del manifest |
| Mostrar un `href` de otro origen como URL saliente, nunca obtenerlo por iniciativa propia | Mismo motivo |
| Limitar los saltos por iniciativa propia a `auto_follow_hops_max` (2) por petición del usuario | Un servicio no puede convertir una pregunta en un rastreo |
| Aplicar `links_per_object_max` (16) | Acotar el tamaño de la respuesta y del prompt |
| Rechazar el bloque `links` entero si falla `LinksSchema` (§17.9, misma política) | Una clave desconocida no se aplica parcialmente |
| Tratar `alternate` sin `hreflang` como inválido | Sin idioma no es un alternate |

| El cliente PUEDE (MAY) |
| --- |
| Precargar `links[rel=collection]` del nodo `home` para construir un menú |
| Ofrecer `related` como sugerencias tras responder |
| Ignorar `label` y mostrar el `label` del nodo destino (o su traducción `i18n`) |

**Enrutado — qué hace que el agente elija `use-cases/banking` y no `vs/chrome`.** Es la superficie de `ai_hints` y se compone de tres capas, todas ya en el manifest de referencia:

1. `intents` (pregunta → `endpoints` + `nodes`): índice invertido para el *Mind* de hoy.
2. `navigation.nodes[].focus_when` + `tags`: el mismo índice visto desde cada página, en lenguaje natural más palabras clave. Un cliente PUEDE construir uno a partir del otro.
3. `ai_hints.persona` y `proactive_suggestions`: la instrucción general ("fetch the node whose focus_when matches the question rather than the index").

El agente no necesita descargar once páginas para elegir una: lee el mapa (≈ 4 KB) y pide un nodo. Ese es el objetivo del bloque.


### 18.6  Navegación no es paginación

| | Paginación (`pagination`, `cursor`) | Navegación (`navigation`, `links`) |
| --- | --- | --- |
| Movimiento | **Dentro** de una colección: "los siguientes 20 de lo mismo" | **Entre** colecciones: "otra cosa con nombre" |
| Identidad | Opaca, efímera, de un solo uso (Architecture §7.1) | Estable, declarada, direccionable |
| Quién la conoce | Solo la respuesta que la emitió | El manifest, antes de pedir nada |
| Se traduce | No: un cursor es el mismo en cualquier idioma | Sí: `alternate` por idioma, `label` vía `i18n` |
| Campo | `cursor` / `next_cursor` en el envoltorio | `links[]` en objeto y envoltorio, `node` en el envoltorio |

Un cursor nunca se expresa como `links[rel=next]`; `next`/`prev` en un objeto son **hermanos** en una secuencia (paso 2 → paso 3), no páginas de resultados. La landing de Astral lo ilustra: ningún endpoint tiene cursor (todo cabe en una página) y sin embargo hay once nodos y ~500 enlaces. Son conceptos ortogonales, y el manifest de Astral lo dice en el `$comment` de `pagination`.


### 18.7  Cómo lo sirve un sitio estático

El servicio de referencia sigue siendo archivos en disco tras nginx, y el diseño lo respeta:

- Un nodo = un archivo: `public/uadp/v1/pages/<id>.json` (`use-cases/banking` → `pages/use-cases/banking.json`). El `location ^~ /uadp/v1/` de nginx resuelve `$uri.json` en cualquier profundidad.
- El nodo `index` sigue siendo `/uadp/v1/page` (ensamblado en build por `page.json.ts`), y el nuevo `/uadp/v1/site` (`site.json.ts`) concatena las once páginas; `/uadp/v1/search` apunta ahí.
- `content_stats.total_items` y el censo por tipo se comprueban contra los archivos en `tests/navigation.test.ts`; un objeto de más o de menos rompe el test, no el manifest.


### 18.8  El suelo — `NAVIGATION_FLOOR`

| Constante | Valor | Aplica a |
| --- | --- | --- |
| `nodes_max` | 256 | Nodos por manifest |
| `depth_max` | 4 | Profundidad del árbol (raíz = 1) |
| `links_per_object_max` | 16 | Enlaces por objeto o respuesta |
| `auto_follow_hops_max` | 2 | Saltos que el cliente da por iniciativa propia por petición |
| `id_chars_max` / `label_chars_max` / `description_chars_max` | 64 / 120 / 300 | Longitudes |
| `sections_max` / `tags_max` | 32 / 24 | Por nodo |
| `href_chars_max` | 2048 | Por enlace |

Un cliente PUEDE ser más estricto; NO PUEDE ser más laxo. Viven en `packages/uadp-core/src/navigation.ts`.


### 18.9  Lo que queda fuera, y por qué

| Ausente | Motivo |
| --- | --- |
| Nodos anidados como objetos (`children: [{…}]`) | La lista plana con `parent` mantiene cada id direccionable desde `links[].node` y valida en una pasada |
| `hidden`, `weight`, `icon` por nodo | Sin caso de uso hoy; `icon` sería una URL (§17.10) |
| Enlaces con `method` o `body` | Un enlace es un `GET`. Las acciones ya tienen `rendering.actions` con confirmación y alcance |
| Enlaces a otros orígenes seguibles | §18.5 |
| Un `rel` abierto (`x-*`) | El cliente no puede razonar sobre una relación que no conoce; `related` cubre lo editorial |
| Membresía en colección como campo tipado (`page_id`) | `links[rel=up]` es la forma base; `ext.astral.page` la repite como ruta simple para `group_by`, y es una convención de este servicio, no del protocolo |


## 19.  Idioma del contenido — `languages`, `lang`, `translation` (v3.2)


> En español, como §17 y §18. Nombres de campo y JSON en inglés.

El cliente ya sabe en qué idioma está el usuario (`apps/desktop/src/store/language.ts`: `'en' | 'es'`) y el agente ya responde en él. Lo que faltaba es que el **servicio** diga en qué idiomas existe su contenido, que el cliente pida uno, y que lo que vuelve no pueda hacerse pasar por lo que no es. Hoy `ai_hints.language` es un valor único que mezcla dos cosas — "en qué idioma está el contenido" y "en qué idioma responde el agente" — y la segunda ya no es del servicio.

Principio: **una respuesta en inglés dentro de una interfaz en español no es un error; una respuesta en inglés que la interfaz presenta como si fuera español, sí.** Todo el diseño está orientado a que la segunda situación sea imposible por construcción.


### 19.1  Negociar con HTTP, no con un parámetro

El cliente pide el idioma con **`Accept-Language`**; el servicio responde con **`Content-Language`** y **`Vary: Accept-Language`**. Es el mecanismo del propio transporte: las cachés ya lo usan como clave, los proxies ya lo entienden, y un sitio estático lo implementa con un `map` de nginx y un archivo por idioma. Se evaluó un parámetro (`?lang=es`) y se descartó: crea una segunda URL para el mismo recurso, obliga a cada caché intermedia a aprender una regla, y no aporta nada que el header no dé. No hay razón real para disentir del prior; se sigue.

Lo que HTTP **no** resuelve, y este bloque sí: qué idiomas existen antes de pedir; que la información sobreviva cuando el JSON ya no viaja con sus headers (el *gateway* pasa `data` al modelo, el escritorio lo recibe por IPC); quién tradujo qué; y qué campos puede tocar un traductor.


### 19.2  Lo que envía el cliente

| El cliente DEBE (MUST) | Detalle |
| --- | --- |
| Enviar `Accept-Language` en toda petición a un endpoint de contenido | El idioma del usuario **primero**, con `q=1` |
| Poner el idioma del usuario en la primera posición | Es lo que un sitio estático puede leer (§19.10): nginx no pondera `q` |
| No enviar `*` | Un comodín no expresa una preferencia; `languages.default` ya cubre "lo que haya" |
| Limitar el header a `accept_language_entries_max` (4) etiquetas | `buildAcceptLanguage` lo garantiza |

| El cliente PUEDE (MAY) |
| --- |
| Añadir, después del primero, otros idiomas que el usuario haya declarado entender. No inventarlos: enviar `en;q=0.5` a un hispanohablante que no lo pidió sesga el resultado |

`buildAcceptLanguage(['es-ES', 'es', 'en'])` → `es-ES, es;q=0.9, en;q=0.8`.


### 19.3  Lo que declara el servicio — `languages`

```json
"languages": {
  "default": "en",
  "content": ["en"],
  "negotiation": "accept_language",
  "translatable": {
    "uadp:knowledge_panel": ["$.facts[*].label", "$.facts[*].value", "$.ext.astral.tagline"],
    "uadp:content_section": ["$.ext.astral.eyebrow"]
  }
}
```

| Campo | Obligatorio | Significado |
| --- | --- | --- |
| `default` | Sí | Lo que se sirve sin `Accept-Language` o sin coincidencia. Debe estar en `content` |
| `content` | Sí | Todos los idiomas en los que el servicio **puede** servir contenido. Una etiqueta aquí promete al menos un endpoint, no todos; el detalle por nodo va en `navigation.nodes[].languages` |
| `negotiation` | Sí | `accept_language`, único valor en 1.0. Se declara para que un mecanismo futuro no pueda asumirse por omisión |
| `translatable` | No | Rutas, por tipo (o `*`), que son prosa **además** de `PROSE_FIELDS` (§19.6). *Opt-in*, típicamente dentro de `ext` |
| `literal` | No | Rutas que parecen prosa y no lo son (un `body` que es un comando). *Opt-out*; gana sobre todo lo demás |

Etiquetas: subconjunto de BCP 47 — `language[-Script][-REGION]` (`es`, `es-419`, `pt-BR`, `zh-Hant-TW`), sin extensiones ni uso privado (`LangTagSchema`). Coincidencia: **RFC 4647, filtrado básico** — `es-MX` pedido y `es` disponible coinciden; `es` pedido y solo `es-ES` disponible, no (`negotiateLanguage`). La misma función sirve al cliente para **predecir** antes de pedir.

**Qué sustituye a `ai_hints.language`.** Este bloque. `ai_hints.language` queda deprecado: se acepta, y si coexisten debe ser igual a `languages.default` (refinamiento en `UadpManifestSchema`). El idioma de **respuesta** del agente no lo decide ningún manifest: es el del usuario. `locale_notes` sigue siendo útil para lo que siempre fue (moneda, formatos), no para el idioma.

**Ids estables entre idiomas.** El mismo objeto tiene el mismo `id` en `en` y en `es`. Es lo que permite `alternate`, la caché de traducciones y que una acción sobre un objeto no dependa del idioma en que se leyó. Un servicio que da ids distintos por idioma no cumple.


### 19.4  Manifest traducido vs. contenido traducido — `i18n`

Son dos preguntas distintas con dos mecanismos distintos, y es deliberado:

| | Contenido | Manifest |
| --- | --- | --- |
| Naturaleza | **Datos**: muchos documentos, cambian a menudo | **Contrato**: un artefacto, una versión (`hints_version`), un hash |
| Quién lo lee | El usuario (y el agente) | El agente, casi todo; el usuario, unas pocas cadenas |
| Mecanismo | `Accept-Language` → un archivo por idioma | **Una** copia con un *overlay* `i18n` dentro |

Negociar el manifest por header habría obligado al cliente a pedirlo dos veces (la copia del agente y la del usuario) y abriría la puerta a que dos manifests del mismo servicio discreparan en algo que no es prosa (un endpoint, una regla de seguridad). Con el *overlay*, el manifest es un solo documento sin `Vary`; el cliente lee el mapa en inglés para enrutar y las etiquetas en español para mostrar, de los mismos bytes.

```json
"i18n": {
  "es": {
    "navigation": {
      "use-cases/banking": { "label": "Banca agéntica" },
      "index": { "label": "Astral — El navegador agéntico", "sections": { "downloads": "Descargar" } }
    },
    "empty_state": { "message": "Nada que mostrar: el feed de la landing está vacío." },
    "actions": { "downloads.show": { "label": "Descargar Astral" } },
    "detail_fields": { "Section": "Sección", "Link": "Enlace", "Updated": "Actualizado" }
  }
}
```

**Solo cadenas que lee el usuario** (`I18nOverlayLangSchema`, estricto): `service_name`, etiquetas y descripciones de nodos, etiquetas de secciones, `empty_state`, etiquetas de `actions`, etiquetas de `detail.fields`. **Nunca** `persona`, `key_concepts`, `safety_rules`, `user_goals`, `focus_when`: los lee un modelo, que lee inglés, y dos copias de una regla de seguridad son dos oportunidades de que discrepen. Un *overlay* que nombre un nodo inexistente invalida el manifest.

Así queda el caso que la pregunta planteaba: **manifest traducido, contenido no.** El menú dice "Banca agéntica"; dentro, el contenido llega en inglés, marcado como tal (§19.5, §19.8). Es coherente y es honesto. El manifest de Astral hace exactamente eso hoy: `i18n.es` tiene etiquetas; `languages.content` es `["en"]`.


### 19.5  Lo que vuelve — `lang` en la respuesta y en el objeto

`lang` pasa a ser **campo base, opcional**, con herencia:

```
objeto.lang  →  respuesta.lang  →  Content-Language  →  languages.default
```

Solo se escribe cuando difiere del nivel superior. En el caso común (toda la respuesta en un idioma) cuesta **cero bytes por objeto** — la economía de tokens de Architecture §6.1 se respeta — y el envoltorio lleva un `"lang": "en"`. El `lang` que ya existía en `uadp:post` es compatible: mismo nombre, mismo significado, ahora con esquema (`LangTagSchema`) en el base.

¿Por qué en el cuerpo si ya está en el header? Porque el JSON viaja más lejos que la respuesta HTTP: al modelo, al historial del chat, a un layout guardado, a TTS. En cada uno de esos sitios el header ya no existe y la pregunta "¿esto en qué idioma está?" sigue teniendo que responderse.

**La unidad de traducción es el objeto.** Cuando un servicio sirve el idioma L, cada objeto va **entero** en L (base + campos del tipo + `ext`) o **entero** en el de respaldo, con su `lang`. Un objeto no mezcla. La pregunta "existe en inglés y español pero su `ext` no": si los campos de `ext` son literales (el defecto, §19.6) no hay nada que traducir y el objeto es coherente; si el servicio los declaró `translatable` y no los tradujo, es un fallo del servicio, no un caso que el cliente deba detectar. **El cliente no detecta idioma por campo**: renderiza lo que recibe y confía en `lang`. Etiquetar idioma campo a campo se evaluó y se descartó — convertiría cada string en un objeto y rompería todos los renderers por el caso raro.


### 19.6  Qué puede tocar un traductor — la regla estructural

Este servicio ya tiene el caso que lo demuestra: `ext.astral.install_hint` es `sudo xattr -cr /Applications/Astral.app` y `ext.astral.code` contiene `/.well-known/uadp.json`. Traducirlos los rompe. Nombres propios, identificadores, URLs, código, importes y unidades son la misma familia.

Dos capas, **protocolo primero**:

1. **Por rol de campo (protocolo).** Solo las claves de nivel superior en `PROSE_FIELDS` son prosa: `label`, `title`, `subtitle`, `heading`, `body`, `body_md`, `description`, `summary`, `snippet`, `caption`. Todo lo demás — `name` (un producto o una descarga es un nombre propio), `id`, `ts`, números, URLs, objetos anidados y **todo `ext`** — es literal salvo declaración.
2. **Por servicio (`languages.translatable` / `literal`).** El servicio abre campos concretos (`$.ext.astral.tagline`, `$.facts[*].label`) o cierra los que parecen prosa y no lo son. Una regla no puede abrir un namespace entero (`$.ext.astral` se rechaza) ni un campo base que nunca es prosa (`$.id`).

¿Por qué las dos y no una? Solo por protocolo, `ext.astral.tagline` no se traduciría nunca; solo por servicio, un servicio sin hints (nivel 2–3 de §5) no tendría nada traducible o lo tendría todo corrupto. **El modo de fallo por defecto es no traducir**: un servicio desconocido nunca ve su `ext` tocado y sí su `label`.

La regla en prosa que ya existe en el *gateway* (`outputLanguageDirective`: *"Do NOT translate proper nouns, quoted excerpts, code, identifiers or URLs; do NOT convert data values"*) y en `agent_runtime/language.rs` sigue vigente **dentro** de cada campo prosa: el campo `body_md` de `uadp_defines_autodiscovery` se traduce, y el bloque ```` ```json ```` que contiene no. Las dos reglas son la misma idea en dos niveles: la estructural elige **qué campos** van al modelo; la de prompt dice **qué conservar** dentro de ellos. `translatableFields(obj, languages)` es la forma ejecutable de la primera y está cubierta por tests con los objetos reales de este servicio (`install_hint` nunca sale seleccionado).

El *pipe* `| ai:translate` de §14 sigue existiendo: aplicado a un campo en `card`, equivale a declararlo `translatable`. Es la forma puntual; §19.8 es la general.


### 19.7  Provenance — `translation`

Toda traducción automática **se marca**. El marcador va **en el objeto**, no en la respuesta ni solo en el cromo:

- por respuesta se pierde cuando los objetos se mezclan (vistas entre servicios, §13) o se separan de su feed;
- solo en el cromo se pierde en cuanto el objeto sale del panel: citado en el chat, leído por TTS, guardado en un layout.

```json
{
  "uadp_type": "uadp:feature", "id": "feat_passkey_security", "ts": 1790380800,
  "label": "Seguridad con passkeys",
  "body": "Tus claves privadas nunca salen de tu dispositivo. …",
  "lang": "es",
  "translation": {
    "from": "en", "by": "client", "engine": "groq:llama-3.3-70b", "ts": 1790553600,
    "fields": ["$.label", "$.body"],
    "original": { "$.label": "Passkey Security", "$.body": "Your private keys never leave your device. …" }
  }
}
```

| Campo | Significado | Regla |
| --- | --- | --- |
| `from` | Idioma de origen | — |
| `by` | `service` \| `client` | Un servicio PUEDE emitir `service` (traduce contenido ajeno). Un servicio **NO PUEDE** emitir `client`: el cliente lo elimina al ingerir. Un cliente NO PUEDE re-traducir un objeto que ya trae `translation` (no se traduce una traducción) |
| `engine` | Nombre llano del motor, para la etiqueta | Nunca una URL |
| `fields` | Rutas traducidas | El resto del objeto es texto del servicio |
| `original` | Ruta concreta → texto fuente | **Obligatorio** cuando `by: client`: "ver original" siempre es posible, y una acción, una cita o una cifra siempre pueden volver al texto del servicio |

Consecuencia para el contrato base: un campo opcional más (`translation`), gemelo de `lang`: `lang` dice en qué idioma está la prosa; `translation`, quién la puso ahí. Nunca lo emite un servicio en el caso `client`, así que su coste en el cable es cero.

**Etiqueta visible.** El cliente DEBE mostrar, junto a cada objeto traducido, una marca que el usuario reconozca ("Traducido del inglés", con acceso al original) **en cromo del cliente** (§17.8: fuera del área que el servicio pinta), y DEBE leerla en TTS al menos una vez por respuesta.


### 19.8  Cuando el servicio no tiene el idioma — la rama de respaldo

El cliente lo sabe **antes** de pedir: `nodeLanguages(node, languages.content)` no contiene el idioma del usuario. La secuencia:

1. **Pedir igualmente**, con `Accept-Language` correcto. Lo que vuelve es `languages.default` con su `Content-Language` y su `lang`. Un servicio NO PUEDE responder `406`: el usuario quiere contenido, nunca un error (§5, nivel 5: "siempre algo útil").
2. **Marcar**: la respuesta se renderiza **ya**, en su idioma, con una marca de idioma en el cromo del panel ("Contenido en inglés"). Nunca se retrasa el primer render por una traducción — la misma semántica que `font-display: swap` en §17.4.
3. **Avisar una vez** por servicio y sesión: "Este servicio no ofrece contenido en español". El usuario se entera; no lo descubre por incoherencia.
4. **Rama de traducción**, según `UserPreferences.translate_content`:
   - `never` — se queda como está, marcado.
   - `ask` (defecto) — se ofrece, una vez por servicio y sesión.
   - `always` — se traduce automáticamente, dentro del presupuesto.

   Al traducir, el cliente sustituye en sitio solo los campos de `translatableFields`, escribe `lang` y `translation` (§19.7) y re-renderiza. Si la traducción falla o se agota el presupuesto, el objeto queda en su idioma, marcado: la rama nunca produce un estado peor que el paso 2.

**Privacidad, antes que coste.** Traducir es enviar el contenido a un modelo. El cliente NO PUEDE enviar objetos de un servicio `security_tier: elevated` (banca, gobierno) a un traductor remoto salvo que el usuario lo haya autorizado explícitamente para ese servicio; un modelo local (Ollama, BYOK a un endpoint del propio usuario) queda exento de esta regla, no de la etiqueta.

**Coste y caché.** Traducir es gasto contra `GATEWAY_MONTHLY_BUDGET_USD` (40 USD hoy), medido por petición. Reglas:

| El cliente DEBE (MUST) | |
| --- | --- |
| Cachear cada traducción, con clave `translationCacheKey` | (`service_id`, `id`, `from`, `to`, versión del prompt, **hash del texto de entrada**). Es la única clave correcta por construcción: mismo texto, misma clave; texto cambiado, clave nueva. **No** `ts` (es la hora del evento, no la versión del contenido: un tuit editado conserva su `ts`) y **no** `hints_version` (es la del manifest, no la del contenido) |
| Enviar por llamada como máximo `translation_batch_objects_max` (20) objetos y `translation_batch_chars_max` (16 000) caracteres, **solo campos prosa** | Nunca el objeto entero; nunca `ext` literal |
| No traducir campos que superen `translation_field_chars_max` (8 000) | Se muestran en origen, marcados |
| Contar cada llamada contra la misma cuota que el resto y degradar a "marcado, sin traducir" cuando se agote | Nunca bloquear el render |
| Invalidar por tamaño (`translation_cache_entries_max`, LRU), por cambio de `translate_content` y por cambio de versión del prompt | Una traducción del mismo texto no caduca por tiempo |

| El cliente PUEDE (MAY) |
| --- |
| Traducir primero lo visible y el resto al hacer *scroll* |
| Compartir caché entre servicios cuando el texto de entrada es idéntico (la clave lo permite; el `service_id` en la clave es una elección conservadora que se puede relajar) |

**Quién traduce.** El *gateway* tiene `ACTION_PROMPTS.translate`, pero es prosa libre con salida Markdown y el idioma destino lo nombra el usuario en su propio mensaje — correcto para "traduce esto al alemán", incorrecto para una llamada mecánica de N campos → N campos con destino fijado por el cliente y sin resumir. La rama de respaldo necesita **su propio contrato estructurado** (JSON de entrada con rutas y textos, JSON de salida con las mismas rutas, destino fijado, regla de literales de §19.6 incrustada). Que ese contrato viva en una acción nueva del *gateway*, en BYOK o en Ollama es **detalle de implementación del cliente y no parte del protocolo**: el protocolo fija lo observable — qué se puede traducir, cómo se marca, qué ve el usuario, qué se cachea — y nada más. Recomendación para quien implemente: acción nueva (`translate_fields`), no reutilizar `translate`.


### 19.9  El suelo — `LANGUAGE_FLOOR`

| Constante | Valor | Aplica a |
| --- | --- | --- |
| `content_languages_max` | 32 | Idiomas en `languages.content` y por nodo |
| `accept_language_entries_max` | 4 | Etiquetas en un `Accept-Language` |
| `translatable_paths_max` | 64 | Rutas por entrada de `translatable` / `literal` / `translation.fields` |
| `translation_batch_objects_max` | 20 | Objetos por llamada al traductor |
| `translation_batch_chars_max` | 16 000 | Caracteres de entrada por llamada |
| `translation_field_chars_max` | 8 000 | Por campo; más largo no se traduce |
| `translation_cache_entries_max` | 2 000 | Entradas de caché por perfil |

Un cliente PUEDE ser más estricto; NO PUEDE ser más laxo. Viven en `packages/uadp-core/src/language.ts` junto a `PROSE_FIELDS`.


### 19.10  Cómo lo sirve un sitio estático

`apps/landing/nginx.conf`:

- Un `map $http_accept_language $uadp_lang_suffix` con una línea por idioma que el sitio **realmente** sirve. Lee la **primera** etiqueta del header (nginx no pondera `q`; por eso §19.2 obliga al cliente a poner el idioma del usuario primero). Etiquetas no listadas → `""` → archivo por defecto.
- `try_files $uri$uadp_lang_suffix.json @uadp_default_language`: si existe `page.es.json` se sirve con `Content-Language: es`; si no, la *named location* sirve `page.json` con `Content-Language: en`. El header dice siempre lo que se sirvió de verdad.
- `Vary: Accept-Language` en todas las respuestas de contenido. El manifest **no** lleva `Vary`: es un documento (§19.4).
- Añadir español a una página será, literalmente, dejar `pages/manifesto.es.json` junto a `pages/manifesto.json` y poner `"languages": ["en", "es"]` en su nodo. Nada más cambia. Hoy no hay ningún `.es.json` porque no hay copia en español; el manifest dice `["en"]` y nginx lo sirve así.


### 19.11  Degradación

| Situación | Comportamiento |
| --- | --- |
| Servicio con el idioma del usuario | Contenido en su idioma; sin marca |
| Servicio sin ese idioma (`languages.content` lo dice) | Contenido en `default`, **marcado**; aviso una vez; rama de traducción según preferencia (§19.8) |
| Servicio v3.1 sin `languages` | Se asume `default = ai_hints.language ?? "en"`, `content = [default]`; mismo comportamiento que la fila anterior |
| Respuesta sin `lang` ni `Content-Language` | Se asume `languages.default`; se marca si difiere del usuario |
| Objeto con `lang` distinto de la respuesta | Se respeta el del objeto (herencia, §19.5) |
| Servicio que emite `translation.by: client` | Se elimina el campo; el objeto se trata como texto del servicio en `lang` |
| `languages` inválido (falla `LanguagesSchema` en un valor, un suelo o una regla cruzada: `default` fuera de `content`, un tag repetido) | Bloque entero ignorado y registrado; se aplica la fila "sin `languages`" |
| Clave que el vocabulario no nombra en `languages`, en `i18n` o en `translation` | Descartada y registrada; el bloque se aplica sin ella (§23). No es un bloque inválido: es un campo que este cliente todavía no hace |
| `i18n` inválido o que nombra un nodo inexistente | Manifest inválido (refinamiento); el cliente registra y usa las etiquetas en `default` |
| Traductor no disponible / presupuesto agotado / servicio `elevated` sin autorización | Marcado, sin traducir. Nunca un error para el usuario |


### 19.12  Lo que queda fuera, y por qué

| Ausente | Motivo |
| --- | --- |
| Parámetro `?lang=` | §19.1: HTTP ya tiene el mecanismo |
| Idioma por campo (`{ "en": …, "es": … }` en cada string) | Coste en tokens y en cada renderer, por el caso raro. El objeto es la unidad (§19.5) |
| Manifest negociado por `Accept-Language` | Dos copias de un contrato; el agente y el usuario necesitan idiomas distintos del mismo documento (§19.4) |
| Traducir `persona`, `safety_rules`, `key_concepts` | Los lee un modelo; dos copias de una regla discrepan |
| `translation.confidence` | Un número sin definición operativa; la marca es binaria a propósito |
| Detección automática de idioma del texto | El servicio lo declara; el cliente no adivina |
| `ai_hints.language` como idioma de respuesta | La respuesta va en el idioma del usuario, siempre; no es negociable por el servicio |

## 20.  Essence, not HTML — `theme.ink`, `theme.brand`, `theme.ambient` and `palette.*.ramp` (v3.3)


> This section is in English, matching §1–§16 and the other protocol specs in `docs/`. §17–§19 are in Spanish. The split predates this section and is left for the document's owner to settle in one direction.

A reader looked at Astral rendering its own landing page through UADP and said the render was missing the page's essence, naming the animations and the menus, the hero's gradient wordmark, its logo and glow rings, and the flow strip whose cards are joined by animated beams. The manifest agreed with half of that already: `theme.motion.$comment` said the landing's loops "have no counterpart here on purpose: the vocabulary has no loop". Nine keyframe animations on the page, zero in the protocol.

§17 gave a service a palette, a typographic voice, a shape and a set of *responses* — how things enter, lift, press. It could not say three things the landing is made of:

1. **that something moves while nothing happens** — a mark that floats, a glow that pulses, a beam that travels a connector;
2. **that the service has marks** — a wordmark and a logo, and how each is bounded and treated;
3. **that a headline is painted with a gradient** rather than a colour.

This section adds three blocks and one palette role for exactly those three things, and spends most of its length on where the additions stop. The constraints it works inside are settled and are not reopened here: nothing a service declares causes a fetch attributable to a user; `prefers-reduced-motion` wins and an app setting can only add reduction; contrast floors hold; a service cannot make its panel look like Astral's own UI.


### 20.1  Where the line is

If UADP can express arbitrary animation and arbitrary decoration, it has rebuilt the web page, and with it the thing Astral exists to replace: content whose presentation is fixed by its author, which an agent can only reproduce, never *re-present* in the reader's context — beside a bank statement, in a 320-pixel sidebar, read aloud, on a device that asked for stillness. `entrance: rise` is the pattern that avoids that. The service says what kind of thing happens; the client decides how far, how fast, and whether at all.

The additions in this section are admitted by four tests, and a value that fails any one of them is not in the vocabulary:

| Test | What it asks | What it excludes |
| --- | --- | --- |
| **Nameable from the reader's chair** | Can it be said without seeing the CSS? "The mark breathes." "The steps are joined by a flowing line." | `translateY(-8px)`, `2.4s linear infinite`, `cubic-bezier(...)`, a keyframe list |
| **Attached to a role the client already draws** | Does it modify a thing that exists in the rendered output because of the *schema* — the mark, the headline, the connector between `uadp:flow_step` items? | Animating "the third card", a background layer, an arbitrary node; anything addressed by position or selector |
| **Executable with the client's numbers** | Can the client render it with every number drawn from `THEME_FLOOR` and its own scale? | Any field whose value is a number the client would apply, a URL it would follow, or a string that reaches a stylesheet |
| **Losable without loss** | If the client renders none of it, is any information gone? | Anything that carries meaning — status, direction, emphasis of *content* — which belongs to the schema, not the theme |

The fourth test is what makes ambient motion admissible at all: it is *decoration by definition*, and a client that collapses it to a rest frame has lost nothing the reader needed. It is also why `theme.ink` covers headlines and not body text: a gradient on a headline is a treatment; a gradient across reading-size glyphs is a legibility cost with a brand attached.

**Why closed, and why this small.** Each role in `ambient` has exactly two values: `still` and the one continuous gesture that role naturally makes. That is not a failure of imagination. A mark that *spins* is a loading indicator, which is the client's; a connector that *blinks* is an alert, which is the schema's; a halo that *rotates* is a texture. Every second gesture we considered was either meaning in disguise or an execution detail. A vocabulary that lists what a role *is for* stays a vocabulary; one that lists what a role *could do* is a stylesheet with a schema wrapped around it.

**What a service outside the vocabulary does.** In this order:

1. **Name the nearest intent.** Most bespoke animation is one of four things once the numbers are removed. A logo that bobs, drifts, or hovers is `breathe`. A glow that throbs, fades in and out, or swells is `pulse`.
2. **Say the rest in `$comment`**, as the landing does for its dot grid, its pointer-following card glow and its second, purple-led ramp. A manifest that states what it cannot express is a better document than one that approximates it, and it is the record from which the next name is drawn.
3. **Propose the name**, through the versioning path (§6), with the role it attaches to and the floor it needs. That is how the vocabulary grows: one intent at a time, each with its own bound, never by opening a field.
4. **Never through `ext.*`.** Extensions carry *data*. A client MUST NOT read presentation from `ext.*`; a value there that looks like a style is data the agent may describe and nothing more.

The rest of this section is the three blocks, each with its floor, then the impersonation calculus they change, then degradation.


### 20.2  Ink treatments — `theme.ink` and `palette.<scheme>.ramp`

**The ramp.** A colour scheme may carry one gradient, `ramp`: two or three opaque `#RRGGBB` stops, evenly spaced, and nothing else — no positions, no angle, no colour space. It is declared *per scheme* like every other palette role, because a ramp tuned for a dark page is invisible on a light one. It is **ink**, never fill: the only thing the client ever paints with it is text. A service with several gradients declares the one that is its brand; the landing's section headings use a two-stop subset of its wordmark ramp, and the manifest declares the wordmark's three stops and says so.

The client interpolates the ramp channel-wise in gamma-encoded sRGB — what a CSS `linear-gradient` paints by default and therefore what the reader sees — and lays it along the reading direction of the text it paints, which is what makes it correct in RTL without a field. `rampSamples()` in `packages/uadp-core/src/theme.ts` is that interpolation, written once so the spec, the renderer and the tests measure the same colours.

**The treatments.** `theme.ink` names, for two headline-tier roles, how the text is coloured:

| Field | Role | Values |
| --- | --- | --- |
| `title` | The panel's or page's headline: the hero title, a `kind: intro` heading | `solid` \| `accent` \| `gradient` |
| `section` | Section headings inside the panel | `solid` \| `accent` \| `gradient` |

`solid` is the scheme's `ink`, measured as ink always is. `accent` is the scheme's `accent` measured as text — what `readableAccent()` does today. `gradient` is the scheme's `ramp`, measured as below; in a scheme with no ramp it falls to `accent`. A gradient treatment declared with no ramp in *any* declared scheme fails `ServiceThemeSchema`, in the same class as a weight outside its face range: it is not an omission the client can fill, because it has no colours to fill it with.

There is no `body`, `label`, `link` or `eyebrow` role, and no field to add one. A treatment is applied **only where the rendered size qualifies as large text** (≥ 24 px, or ≥ 19 px bold — the WCAG threshold behind `THEME_FLOOR.large_text_contrast_min`). Where a `title` or `section` renders smaller than that — a compact density, a narrow panel, a small `font_size` preference — the client paints `accent` instead. The role is the service's; the size is the reader's; the treatment follows the size.

**Measuring a ramp.** A gradient has a *range* of luminance, so a floor met at one sampled point is not met. Worse, it is not met at the stops either: relative luminance is a convex function of the gamma-encoded channels, so along a straight segment between two stops it can dip *below both ends*. Astral's own dark ramp does this — its stops measure 11.45, 7.60 and 9.73 : 1 on `#0a0a14`, and the ramp bottoms at 6.77 : 1 between the last two. A ramp whose stops both clear 3 : 1 can fall under 2 : 1 in the middle (`#004bf0` → `#c30000` on the same surface does: 3.06 and 3.11 at the ends, 1.94 at its lowest). The rule is therefore:

- The client MUST measure the ramp at `THEME_FLOOR.ramp_samples_per_segment` (16) evenly spaced points per segment, including both stops, against **every fill the treated text may sit on** — `surface` and `surface_raised` — and take the minimum.
- The floor is `large_text_contrast_min` (3 : 1), because a treatment is only ever applied to large text (above).
- A client MAY sample more densely or solve the minimum exactly; it MUST NOT sample less densely than the floor says.

**When part of the ramp fails.** The remedy is the ink rule generalised: mix *every stop* the same amount toward the client's foreground pole for that scheme, in `THEME_FLOOR.ramp_step` (5 %) increments, re-sample, repeat until every sample clears. Moving all stops together keeps the ramp's hue ordering, so the result is still recognisably the brand's ramp, lightened or darkened; at 100 % the ramp is the pole, which is solid ink and clears by construction, so the loop always terminates. `stepRamp()` in `theme.ts` is that operation. The client MUST report the correction (`ramp` in the same `contrastOverrides` list where `ink` and `accent_ink` are reported) so a service can see it happened. It MUST NOT drop the treatment over a failed sample: a corrected gradient teaches the service where its floor is; a silently solid headline teaches it nothing.

**Shimmer.** `ambient.wordmark: shimmer` (§20.4) slides the ramp along the glyphs. Every phase of that motion is a sub-range of the same measured ramp, so a shimmer over a ramp that clears the floor clears it in every frame, with no extra measurement.


### 20.3  Brand marks — `theme.brand`

Three optional fields: a wordmark, a mark, and what sits behind them.

**`wordmark`** — `{ text, ink? }`. A wordmark is rendered **text**, in the display face at the client's headline size, with an ink treatment (`solid` by default, same values as §20.2). It is not the provider name — that is chrome and stays chrome — and it is not an image. `text` is a word: letters, digits, spaces and the few marks brands actually use (`.&'+-`), at most `THEME_FLOOR.wordmark_chars_max` (24) characters. Markup, URLs, control characters and CSS are refused at the schema.

**`mark`** — `{ path, shape }`. The logo, and the hard case.

*Why a path and not a URL.* A per-service image URL fetched by the client at render time is a beacon: the request itself reports that this user viewed this content, on every render, and the response timing and caching fingerprint the device. `provider.logo_url` is dropped by the gateway for exactly this reason and stays dropped. The design must give the reader their logo back without reintroducing that request, and the only route that does is to have the mark fetched **by whichever party fetched the manifest, at the moment it fetched the manifest**, so the mark discloses nothing the manifest fetch had not already disclosed. In Astral that party is the gateway; a client that resolves manifests itself would apply the same rule to itself.

`path` is therefore an absolute path on the service's own origin — no scheme, no host (and no `//host`, which starts with a slash and is nonetheless another origin), no query (a query is a tracking channel), no fragment, no `..` segment, and one of `.svg`, `.png`, `.webp`. The schema cannot make a path same-origin; it refuses every form that names a different one.

*What the proxy MUST do.* The party that resolves the mark:

1. resolves `path` against the manifest's `base_url` only, over https, and refuses redirects to any other origin;
2. fetches it **with the manifest fetch** — same cache key, same moment — and never in response to a render, a panel opening or a user action;
3. sends no cookies, no credentials, no user-derived header, and a fixed user agent;
4. refuses a response larger than `THEME_FLOOR.mark_bytes_max` (64 KiB), with a `Content-Type` outside `THEME_FLOOR.mark_content_types`, or with a raster edge larger than `THEME_FLOOR.mark_source_px_max` (1024 px). Refuses, not downscales: a service that ships a 4 MB logo has been told the floor;
5. **decodes and re-encodes** every accepted image as a static raster at the sizes the client renders, and serves only what it encoded. SVG is rasterised. Animated PNG and animated WebP are flattened to their first frame. Service bytes never reach a client verbatim;
6. caches the result for at least `THEME_FLOOR.mark_cache_s_min` (one day) keyed by service and `hints_version`, so a service sees at most one fetch per version per day from one origin that is not the reader's;
7. on any refusal or error, serves nothing and records why.

*SVG.* Delivered as SVG, a logo is a script vector (`<script>`, event attributes, `<foreignObject>`), a fetch vector (`<image href>`, `<use href>`, `url()` in a `<style>`) and an **animation vector** — SMIL `<animate>` and CSS keyframes inside an `<img>`-loaded SVG both run, which would hand a service the unbounded loop this whole section refuses to add. Sanitising to a static subset is possible but is an allowlist that has to be right forever. Rasterising is right once. The verdict: **SVG is safe only as a raster**. A proxy that cannot rasterise MUST refuse SVG, and the client falls back as below. The landing's mark is an SVG with gradients and blur filters; rasterised at 2× the render size it is a 224-pixel PNG and looks like the page.

*What the client MUST do.*

- Never fetch `path`. The client obtains the mark from its proxy or not at all. A client with no proxy renders the fallback.
- Treat what it receives as an opaque bitmap: an `<img>` or equivalent, never inline SVG, never an `<object>` or a frame.
- Render it no larger than `THEME_FLOOR.mark_render_px_max` (112 CSS px, the landing's `h-28`), inside the themed content area, as part of the brand lockup (mark beside or above wordmark, halo behind). Never in the attribution chrome, which is text and stays text (§17.8).
- Frame it by `shape`: `square` artwork carries its own background and MAY be clipped to the client's radius scale; `round` is clipped to a circle; `free` is a transparent glyph placed as-is and never clipped.
- Reserve the mark's box before the bytes arrive, so a late mark never shifts layout.

*Fallback: the monogram.* When the mark is absent, refused, unavailable or not yet loaded, the client draws a **monogram** — the first letter of `brand.wordmark.text`, or of `provider.name`, in the display face, `accent` on `surface_raised`, in the same box and clipped by the same `shape`. It is client-drawn from text the manifest already committed to, it costs no fetch, and it is what the ambient `mark` role animates when there is no bitmap to animate. A lockup that is monogram-plus-wordmark is a legitimate, complete rendering, not an error state.

**`halo`** — `none` | `glow` | `rings` | `glow_rings`. Decoration behind the lockup (behind the mark, or behind the wordmark when there is no mark), composed by the client from `accent` and `accent_secondary` at the client's own opacity, extending no further than `THEME_FLOOR.halo_extent_max` (3×) the mark's rendered edge. `glow` is a soft radial tint; `rings` are concentric hairlines. There is no colour, radius, blur or image field: the landing's 900-pixel rings and 180-pixel blurs are the page's numbers, and a client sizes the halo to the mark it drew.


### 20.4  Ambient motion — `theme.ambient`

Continuous, non-interactive motion, in a block of its own so that `motion` keeps meaning "a response to an event" (§17.6) and a client can switch ambience off without touching transitions. Four roles, one gesture each, `still` by default:

| Field | Role (a thing the client draws) | Gesture | What the client renders, within the floor |
| --- | --- | --- | --- |
| `mark` | The brand mark or its monogram | `breathe` | Vertical translation up and back, ≤ `ambient_translate_px_max` (8 px), eased, period ≥ 4 s |
| `halo` | The halo behind the lockup | `pulse` | Opacity between rest and `ambient_opacity_min` (60 %) of rest and back, period ≥ 3 s. Never to zero: a halo that goes out is a blink |
| `wordmark` | A `gradient`-inked wordmark | `shimmer` | The ramp's phase travels along the glyphs and returns, period ≥ 3 s. No-op on `solid` or `accent` ink |
| `connector` | The line between `uadp:flow_step` items, drawn toward `next_id` | `flow` | A highlight in `accent` travels from a step to the next, period ≥ 2 s, in whichever direction the stepper is laid |

A role that is not rendered — no lockup in this layout, no stepper on this page — makes its ambient value a **no-op, not an error**. Ambient is decoration; the absence of the thing it decorates is not a fault.

**Rules the client MUST keep.** Ambient motion never stops on its own, which makes it the most hostile case for a reader who asked for stillness, and the rules are correspondingly stricter than `motion`'s:

- **Reduced motion is a veto.** With `prefers-reduced-motion: reduce`, `UserPreferences.reduce_motion`, or `render_capabilities.animation_support` other than `full`, every ambient role renders its **rest frame** — frame 0 of its cycle, not a slower cycle, not a smaller one. The OS signal and the app setting are ORed: the app can add reduction and can never remove it.
- **Only in view, only when visible.** A role animates only while its panel intersects the viewport and the document is visible. Off-screen or hidden, it rests; nothing accumulates to be replayed.
- **A loop with an end.** After `THEME_FLOOR.ambient_run_ms_max` (60 s) in view without any user interaction with the panel, each loop completes its current cycle and rests at frame 0. Interaction with the panel, or the panel leaving and re-entering view, restarts it. WCAG 2.2.2 requires a way to pause, stop or hide moving content that runs longer than five seconds; the reduce-motion setting is that mechanism, and the run cap is the defence in depth for a reader who has not found it.
- **One panel at a time.** At most `THEME_FLOOR.ambient_panels_max` (1) panel animates ambiently in a viewport — the one most recently interacted with, else the one nearest the viewport's centre. A chat with three branded services in it is not a chat with three breathing logos.
- **After entrance, never during.** Ambient starts when the panel's `entrance` and `stagger` have settled, so the reader sees one thing arrive and then rest, not two motions at once.
- **Transform and opacity only.** No ambient gesture changes layout, size, colour or text. A client implements every gesture as a transform or an opacity change, so ambience never reflows content and never costs a paint of anything but the animated element.
- **Not on interactive elements.** Ambient roles are the mark, the halo, the wordmark and the connector. None of them is a control, and a client MUST NOT let a service's ambience reach one.
- **Under the flash threshold.** Every period floor is ≥ 2 s (0.5 Hz), six times under WCAG 2.3.1's three flashes per second; `ambient_opacity_min` keeps `pulse` from reading as a flash at any period.

There is no `period`, `distance`, `delay`, `easing` or `phase` in the block, and no `iteration_count` because there is exactly one and it is the floor's.


### 20.5  The identity class — what changes about impersonation

§17.8 gates the painting of a service's `surface` on the attribution header being on screen: a panel that owns its background and its type can pass for Astral's own UI, and the header is the one thing the service cannot paint. The three blocks in this section make that calculus stronger, not different. A painted surface *plus* a logo *plus* a wordmark *plus* a gradient headline *plus* a mark that breathes is not "a themed reply"; it is an app inside the app, and the reader's only anchor is the line of client chrome that names who it is.

So the rule extends without exception. **`brand`, `ambient` and `ink` are identity-class, gated exactly as `surface` is**: without an attribution proof the client renders none of them — no mark, no monogram, no wordmark, no halo, no ambient gesture, headline text in measured `accent`. `ATTRIBUTION_GATED_BLOCKS` in `theme.ts` names the three so the gate is machine-visible. Turning the header off costs a service its brand as well as its background, which is the incentive we want: a service that will not publish a name and a checkable domain gets a reply, not a panel.

Three further rules, specific to marks:

- **The mark never enters chrome.** The attribution header shows `provider.name` and `provider.domain` as text, in client tokens, exactly as today. A logo beside the domain would be the service painting the one region it must not.
- **A wordmark that names the client is text.** If `brand.wordmark.text` case-insensitively equals the client's own product name and the manifest's domain is not one of the client's own publisher domains, the client renders it as plain text in `solid` ink, with no treatment, no halo and no ambient. The landing's `ASTRAL` from `astral.perseusoft.tech` is the legitimate case this rule is shaped around; the same word from anywhere else is the attack.
- **The containment border holds.** The lockup, like every painted pixel, sits inside the panel's client-drawn boundary (§17.8). A halo does not bleed past it; a breathing mark does not translate across it.


### 20.6  The floor — additions to `THEME_FLOOR`

Normative. A client MAY be stricter (smaller, slower, stiller, higher contrast); it MUST NOT be looser. They live in `packages/uadp-core/src/theme.ts` next to the schema.

| Constant | Value | Applies to |
| --- | --- | --- |
| `ramp_stops_max` | 3 | Stops in `palette.<scheme>.ramp` |
| `ramp_samples_per_segment` | 16 | Points measured per ramp segment, both ends included |
| `ramp_step` | 0.05 | Mix increment toward the pole when any sample fails |
| `wordmark_chars_max` | 24 | `brand.wordmark.text` |
| `mark_bytes_max` | 65 536 | Bytes the proxy accepts for a mark |
| `mark_source_px_max` | 1024 | Largest raster edge the proxy accepts (refused, not downscaled) |
| `mark_render_px_max` | 112 | Largest edge, in CSS px, at which a client renders a mark |
| `mark_content_types` | `image/svg+xml`, `image/png`, `image/webp` | Proxy **input**. Output is always a static raster the proxy encoded. No GIF |
| `mark_cache_s_min` | 86 400 | Least time the proxy caches a mark |
| `halo_extent_max` | 3 | Halo extent as a multiple of the mark's rendered edge |
| `ambient_period_ms_min` | breathe 4000 · pulse 3000 · shimmer 3000 · flow 2000 | Shortest full cycle per gesture |
| `ambient_translate_px_max` | 8 | `breathe` travel |
| `ambient_opacity_min` | 0.6 | Lowest `pulse` opacity, as a fraction of rest |
| `ambient_run_ms_max` | 60 000 | Longest a loop runs in view without interaction before resting |
| `ambient_panels_max` | 1 | Panels animating ambiently per viewport |
| `ATTRIBUTION_GATED_BLOCKS` | `brand`, `ambient`, `ink` | Withheld without an attribution proof, as `surface` is |

The landing's own loops — 6 s float, 4 s pulse, 4 s shimmer, 2.4 s beam — sit inside the period floor; the reference manifest's tests check that they do.


### 20.7  Resolution and preferences

The resolution order of §17.2 is unchanged; the new blocks slot in as *character* (the service proposes, the client bounds) with `brand` and `ink` additionally identity-class (§20.5).

| `UserPreferences.service_theme` | Palette + ramp | `ink` treatments | `brand` | `ambient` |
| --- | --- | --- | --- | --- |
| `full` (default) | Yes | Yes | Yes | Yes, under `reduce_motion` |
| `palette_only` | Yes | Yes — a treatment is colour | No | No |
| `off` | Accent only, as today | No | No | No |

`reduce_motion` and `render_capabilities.animation_support` act on `ambient` as §20.4 says, at every `service_theme` level.


### 20.8  Degradation

| Situation | Behaviour |
| --- | --- |
| `ink`, `brand` or `ambient` absent | That aspect uses the client's defaults; the rest of the theme is honoured |
| `gradient` treatment in a scheme with no `ramp` | `accent` for that scheme; the other scheme keeps its ramp |
| `gradient` treatment with no `ramp` in any scheme | `ServiceThemeSchema` fails; the whole `theme` is ignored and logged; v2 `accent` applies (§17.9) |
| Treated text renders below the large-text size | `accent`, measured |
| A ramp sample fails its floor | All stops stepped toward the pole until every sample clears; `ramp` reported in `contrastOverrides` |
| Mark refused by the proxy (size, type, origin, cannot rasterise) | Monogram, and the refusal is logged with its reason |
| Mark not yet loaded | Monogram in the reserved box; no layout shift when the bitmap lands |
| No proxy available to the client | Monogram; the client never fetches `path` itself |
| Ambient role not rendered in this layout | No-op |
| `shimmer` on a non-gradient wordmark | No-op |
| Reduced motion (OS or app) or `animation_support != full` | Every ambient role at its rest frame |
| No attribution proof | No `brand`, no `ambient`, no `ink` treatment — as no `surface` |
| Wordmark equals the client's product name from a foreign domain | Plain text, `solid` ink, no treatment, no halo, no ambient |
| Any unknown key in `ink`, `brand`, `ambient`, `mark`, `wordmark` | Dropped and reported; the rest of the `theme` applies (§23). A publisher's lint refuses the key; a client's reader ignores it; the renderer never sees it either way. (As first written, this row made it a schema failure that discarded the whole `theme` — the policy §23 reverses) |
| A word an optional closed list does not have (`halo: "aurora"`, `mark: "orbit"`) | The field is dropped and reported with the word; that role renders at the client's default, which is the same rendering as a publisher who said nothing (§23.7). `shape` on a `mark` is required, so an unknown word there costs the mark — and the monogram, which §20.3 calls a complete rendering, is what is drawn |


### 20.9  Outside the vocabulary, and why

| Absent | Why |
| --- | --- |
| Periods, distances, delays, easings, phases for ambient | The gesture is the service's; every number is the floor's and the client's |
| More than one gesture per role (`spin`, `drift`, `rotate`, `bounce`) | Each was meaning in disguise (loading, alert) or an execution detail. One role, one intent |
| Ambient on cards, backgrounds, lists, controls | Not a role the schema draws; would animate content the reader is trying to read |
| Ramp angle, stop positions, colour space, more than three stops | Direction follows reading direction; positions are even; four stops is a rainbow, not a brand |
| Gradient as a **fill** (surface, card, button) | Breaks the single-fill contrast model of §17.3 and is the first step to surface impersonation. A ramp is ink |
| Treatments on body, label, link, eyebrow | A ramp across reading-size glyphs is a legibility cost, not a treatment |
| `logo_url`, any URL, `data:` URIs, inline SVG | A URL is a beacon; an inline image is a script and animation vector and would bloat the manifest every agent reads |
| Halo colour, radius, blur, image | The halo is composed from the palette at the client's opacity and sized to the mark |
| Mark in the attribution chrome | The one region the service must not paint (§17.8, §20.5) |
| Second mark (the landing's flat nav variant), favicon | One mark per service; the client draws it at the sizes it needs |
| Textures: dot grids, particle fields, noise | §17.10, unchanged; the landing's are named in its `$comment` and left out |
| Pointer-following effects (`--mouse-x` glows) | Interaction, not ambience; `motion.hover` is the response vocabulary |
| Status-indicator pulses (a "live" dot) | Meaning; the client's semantic vocabulary, not the theme's |


### 20.10  The reference manifest

`apps/landing/public/.well-known/uadp.json` at `hints_version` 1.3.0 declares what the page has always had: the three-stop ramp per scheme; `title` and `section` in `gradient`; the `ASTRAL` wordmark in `gradient`; `/logo-icon.svg` as a `square` mark (from 1.4.0, `/logo-icon.png`, a 224-pixel raster of the same artwork — §21.9); a `glow_rings` halo; and `breathe`, `pulse`, `shimmer` and `flow` for the four loops in `global.css` and `HowItWorks.astro`. Its `$comment`s name, in the same breath, what the page does that the vocabulary cannot say: the dot grid and particle textures, the pointer-following card glow, the blinking terminal cursor, the badge's status dot, the second purple-led ramp in `UadpDetail.astro`, the flat nav variant of the logo. Nothing on the page changed. The manifest caught up with it, and where it could not, it said so.

## 21.  Menus — `navigation.primary` and `short_label` (v3.4)


> This section is in English, matching §20 and the other protocol specs in `docs/`. §17–§19 are in Spanish; the split is noted there and is not the business of this section.

Astral renders a service's declared navigation as a themed bar — the page's own menu, drawn in the publisher's palette (§17, §20). Rendered against the real landing it looked wrong, and the fault was not in the renderer. The site's top menu reads **Features · Why Astral · UADP · Download · Playground**: five words. What `navigation.nodes[].label` declared was each page's *title*: "Astral — The Agentic Browser", "What is an Agentic Browser?", "Agentic Banking — Your Finances, One Conversation Away". So the bar drew titles where a menu wants words, and drew thirteen of them where the site draws five: eleven entries needing some 1 850 pixels.

§18 gave a service a *map*: what exists, how it nests, where each part is fetched. It could not say two things that every website says about its own menu:

1. **A menu word is not a page title.** "Features" is what you press; "Astral — The Agentic Browser" is what the page calls itself. One node needs both, and which one a client shows depends on where it is drawing.
2. **A menu is a selection, not a sitemap.** The site's bar has five entries; its map has thirteen nodes. A publisher chooses what goes in the bar and what merely exists. With no way to say so, a client shows everything or guesses.

This section adds one field to a node and one list to `navigation`, and holds both to the admission tests of §20.1. They pass because they are *intent*: the publisher says what is primary and what it is called; the client decides how much fits, in what type, at what width, and whether the bar is a row, a drawer or a sentence read aloud.


### 21.1  Where the line is — the same four tests

| Test | `short_label` | `primary` |
| --- | --- | --- |
| **Nameable from the reader's chair** | "The menu says *Features*." | "The menu has five things in it, in this order." |
| **Attached to a role the client already draws** | The node — a thing §18 already names | The menu — a thing §18.5 already lets a client build |
| **Executable with the client's numbers** | A word; the client sets the type, the width and what happens when it does not fit | A list; the client sets how many fit and where the rest go |
| **Losable without loss** | Falls back to `label`: nothing is gone, it is longer | Falls back to the tree: nothing is gone, it is all of it |

What fails the tests and is therefore not here: `weight`, `order`, `width`, `breakpoint`, `icon`, `hidden`, `collapsed`, `dropdown`, `align`. Each is a number or a layout decision the client would be applying to its own surface (§21.8).


### 21.2  What a node is called — `short_label`

```json
{ "id": "agentic-browser", "label": "What is an Agentic Browser?", "short_label": "Why Astral", "endpoint": "/uadp/v1/pages/agentic-browser", … }
```

| Field | Required | Meaning | The client MUST | The client MAY |
| --- | --- | --- | --- | --- |
| `short_label` | No | What the node is called where a title will not fit: a menu, a tab, a breadcrumb, a chip, a "go to …" question. The publisher's own word, in `languages.default`, at most `NAVIGATION_FLOOR.short_label_chars_max` (32) characters. Translatable through `i18n` (§21.5) | Show it, or its `i18n` translation, wherever it shows a menu word | Show `label` beside or beneath it — a tooltip, a second line |

**The fallback is fixed here, not left to each client.** A node with no `short_label` is called by its `label`, in full. A client MUST NOT truncate, abbreviate or summarise a `label` to manufacture a menu word: a title cut at 24 characters is how "Agentic Banking — Your Finances…" came to be on screen, and a title cut mid-word is the publisher's copy misquoted. If a title is too long for a bar, the bar is too narrow for that title, and the remedies are the client's own — wrap, scroll, overflow into a "more" control, show fewer entries (§21.4). Whole and long beats short and wrong. A publisher who wants a short word declares one; that is what the field is for.

**Resolution with a translation, in one order.** `nodeShortLabel()` in `packages/uadp-core/src/navigation.ts` is normative:

```
i18n[lang].navigation[id].short_label  →  short_label  →  i18n[lang].navigation[id].label  →  label
```

Field first, then language. A `short_label` the publisher declared and did not translate still wins over a translated *title*, because the words menus are made of — product names, "FAQ", "API", "Blog", "UADP" — are the same in most languages and the overlay is allowed to leave them alone (the landing's `UADP`, `Playground` and `vs Chrome` do exactly that). Preferring the translated title would make the *shape* of the menu depend on the reader's language: one entry a sentence, the rest words. One word left in the source language is the smaller harm, and the translated title is still there for the tooltip. This is a judgement, and it is written down so that it is one judgement rather than one per client.


### 21.3  What is primary — `navigation.primary`

```json
"navigation": {
  "home": "index",
  "primary": [
    { "node": "index", "section": "features" },
    { "node": "agentic-browser" },
    { "node": "uadp" },
    { "node": "index", "section": "downloads" },
    { "node": "playground" }
  ],
  "nodes": [ … thirteen nodes … ]
}
```

| Field | Required | Meaning | The client MUST | The client MAY |
| --- | --- | --- | --- | --- |
| `primary` | No | The publisher's selection for a menu, in menu order. 1 to `NAVIGATION_FLOOR.primary_max` (8) entries | Treat these, and only these, as primary; keep every other node in the tree and reachable — the client's own "all of this service" list, the agent's routing | Show fewer than all of them when they do not fit: from the end, never re-ordered |
| `primary[].node` | Yes | A node id. Must exist in `nodes` | Resolve it | — |
| `primary[].section` | No | One of that node's `sections[].id`. The entry then means "this node, focused here" — the web's `/#features` | Fetch the node; lead with, scroll to or open the section when it can | Treat the entry as its node when it cannot focus a section |

**A flag or a list — and why a list.** The alternative was `primary: true` on a node. It keeps one source of truth and cannot dangle, and it was the first draft. It was rejected because it cannot describe a real menu, and the reference site is the proof: two of its five entries are not pages but *sections* of the home page, and they sit first and fourth, interleaved with pages. A flag on nodes cannot name a section; a flag on sections cannot put one before a sibling page; and the tree's declaration order — the only order §18 has — would have to be bent to serve the menu, at which point the sitemap is lying so that the bar can tell the truth. A list says the menu directly, and the tree stays the tree.

**What makes the list unable to disagree with the tree.** Three things, all in `NavigationSchema`:

- **An entry is a reference.** It has `node` and, optionally, `section` — and nothing that names the place: no label, no href, no icon. What an entry is called comes from the node (`short_label`, else `label`) or from the section (`label`), through the one resolution in §21.2. The menu cannot name a place differently from the map, because it has no field to do it with. (Since v3.5 an entry may also carry `emphasis`, §22. That is a fact about the entry's role *in the menu*, not about the place, which is why it is the one thing an entry may say for itself.)
- **Every reference must resolve.** The node must exist; the section must be one of that node's `sections`. A `primary` that names a node the tree does not have fails the schema, and a failed `navigation` block is rejected whole: a dangling reference is a menu to nowhere, and no reader can make it lead somewhere. The renderer already treats a failed map as "no map" and falls back to `links` (§18.5); a broken menu costs the publisher the map, which is the incentive we want. (This is a cross-field rule, which §23 keeps fatal. It is not the unknown-key rule this bullet used to cite — "an unknown key may be a probe" — which §23 reverses: a key the client has never seen is dropped and reported, and the map survives.)
- **The same place cannot appear twice** — the same node, or the same node-and-section. Two sections of one node are two places and are allowed: the landing's Features and Download are both `index`.

A structural node (no endpoint) is a legitimate entry: it is how a real menu says "Use cases ▾". The client MAY show its children beneath it, and still fetches only nodes that have endpoints (§18.2).


### 21.4  What a client draws

- **With `primary`:** the entries, in order, each by its resolved word (§21.2). How many fit is the client's: a wide panel shows five, a narrow one shows three and a "more", a voice surface reads them out. When entries are dropped for width they are dropped **from the end**. The order is the publisher's one ordering, and re-sorting it by width would put the entry the publisher placed first anywhere at all.
- **Without `primary`:** the client derives a menu, and derives it **one way only**, so that two clients reading one manifest draw one bar: the direct children of `home`, in declaration order, each as a node entry. `primaryMenu()` in `navigation.ts` returns exactly this with `declared: false`. A client MAY draw a derived menu more quietly than a declared one; it MUST NOT draw a different one.
- **Everything else stays where §18 put it:** in the tree, in the client's "all of this service" list, in the agent's routing (`focus_when`, `tags`, `intents`). `primary` changes what the bar shows and nothing about what exists, what is fetched, or what the agent may choose. A node that is not primary is not hidden; it is not in the bar.
- **The current node** — the one the panel is showing — is marked as current and not offered, whether or not it is primary. That rule is unchanged.
- **Sections.** A section entry is fetched as its node. A client that groups by `ext.<slug>.section` leads with that section, scrolls to it or opens it; one that cannot, shows the node. Two section entries on one node are two entries, both labelled by their section, both landing on the same collection — as `/#features` and `/#download` both land on `/`.


### 21.5  Translation — the overlay carries the word

`i18n[lang].navigation[id]` gains `short_label`, beside `label`, `description` and `sections` (§19.4). Section labels were already in the overlay, so a section entry translates through the same table with no new field. From the reference manifest:

```json
"es": { "navigation": {
  "index":             { "label": "Astral — El navegador agéntico", "sections": { "features": "Características", "downloads": "Descargar", … } },
  "agentic-browser":   { "label": "¿Qué es un navegador agéntico?", "short_label": "Por qué Astral" },
  "use-cases/banking": { "label": "Banca agéntica", "short_label": "Banca" }
} }
```

`uadp` and `playground` carry no Spanish `short_label`: the word is the same, and by §21.2 the declared word stands. The Spanish menu therefore reads **Características · Por qué Astral · UADP · Descargar · Playground** — what a Spanish reader of the site would expect, and what a translator would have written.

A `short_label` is chrome and is translated as chrome: by the overlay, never by the client on its own (§18.2's rule for `label`, unchanged).


### 21.6  The floor — additions to `NAVIGATION_FLOOR`

| Constant | Value | Applies to |
| --- | --- | --- |
| `short_label_chars_max` | 32 | `short_label` on a node and in `i18n` |
| `primary_max` | 8 | Entries in `navigation.primary` |

Thirty-two characters is a word or three in any script menus are written in; a menu word that needs more is a title, and a title has `label`. Eight entries is past every menu the reference site or the browsers it compares itself with draw; a bar with more than eight is the sitemap, which the tree already is. A client MAY be stricter; it MUST NOT be looser. The overlay's limit is a literal in `language.ts` (which `navigation.ts` imports, so it cannot import back); a test holds the two equal.


### 21.7  Degradation

| Situation | Behaviour |
| --- | --- |
| No `short_label` | `label`, whole. Never truncated by the client |
| `short_label` present, no translation for the reader's language | The declared `short_label` (§21.2) |
| No `primary` | The direct children of `home`, in order — derived the same way by every client |
| `primary` names a node or section that does not exist, names a place twice, or has more than 8 entries | `NavigationSchema` fails; the whole `navigation` block is rejected and logged; the client falls back to `links` (§18.5). These are cross-field rules and a floor, which §23 keeps fatal |
| An entry, a node or the block carries a key this vocabulary does not name | Dropped and reported; the rest of the block applies (§23). For the publisher it is a lint error. (As first written, this row rejected the whole block — which is what a v3.3 client did to a manifest carrying `short_label`) |
| An entry carries an `emphasis` this client's list does not have | That entry's `emphasis` is dropped and reported with the word; the entry is drawn plain, which is the first row of §22.6 (§23.7). The rest of the menu is untouched |
| More primary entries than fit | Dropped from the end; the rest reachable through the client's own "more" |
| Section entry on a client that cannot focus sections | The entry's node, with the section's label |
| A primary node the reader cannot read (§19, per-node `languages`) | Shown, and marked as the rest of the bar marks it; being primary does not change availability |


### 21.8  Outside the vocabulary, and why

| Absent | Why |
| --- | --- |
| `weight`, `order`, `rank` on a node or an entry | Order is the list's. A second ordering needs a rule for when the two disagree |
| `width`, `min_width`, `breakpoint`, `collapse_at` | The client's surface. A publisher cannot know a 320-pixel sidebar from a 1 400-pixel window, and must not try to |
| `icon` per entry | A URL (§17.10, §20.3); and a menu of icons is a menu the agent cannot read aloud |
| `hidden` on a node | A node that is not primary is already not in the bar. Hidden-but-present is a node the agent can reach and the reader cannot see, which is the wrong asymmetry |
| A label on the entry | A second name for a place is a second source of truth |
| A second list (`secondary`, `footer`) | The tree is the second list. One selection is what a bar needs; a footer is a surface the client does not draw |
| `primary: true` as a flag | Cannot express a section entry, or an order that interleaves sections with pages (§21.3) |
| Client-side truncation of `label` | Misquotes the publisher's copy. A publisher who wants a short word declares one |


### 21.9  The reference manifest

`apps/landing/public/.well-known/uadp.json` at `hints_version` 1.4.0 declares the menu `Navigation.astro` draws, entry for entry and in its order — two of them sections of the home page — and gives every node but one the word the site itself uses for it, in its menu or its footer (`Footer.astro`): `Manifesto`, `vs Chrome`, `Banking`, `Compare`. The home node takes the word of the site's home link, the `ASTRAL` wordmark. `use-cases` declares no short word because its title already is the footer's. `i18n.es` translates the words that change and leaves the ones that do not. A test in `packages/uadp-core/tests/navigation.test.ts` reads the site's own `Navigation.astro` and holds the manifest to it, so the manifest cannot drift from the menu without the test saying so. Nothing on the page changed. The manifest caught up with it.

The same version publishes the brand mark as a raster, `/logo-icon.png` — 224 × 224, opaque, under 32 KB against the 64 KiB floor — for the reason §20.3 gives: SVG is safe only as a raster, and the proxy that serves marks does not rasterise, so it refuses the SVG and the reader gets a monogram. The website keeps its SVG; the two are the same artwork. That is a change to what the manifest declares, not to what the page has.


## 22.  The call to action — `primary[].emphasis` (v3.5)


> In English, as §20 and §21 are.

§21 made the menu right in *content*: five entries, the site's words, the site's order. Rendered against the real page it was still wrong in *shape*. The site's bar reads **Features · Why Astral · UADP · Download** as four plain text links and then, set apart on the right, **Playground** as an outlined button. Astral drew five identical bordered chips of equal weight. The manifest had said what was in the menu and could not say the one further thing every real menu says about itself: that four of these are places to go and one is the thing the publisher actually wants you to press.

That hierarchy is universal — a site's bar is a handful of destinations plus one call to action: *Sign up*, *Get the app*, *Try it*, *Donate* — and it is not decoration. A reader who has been told "press this one" by the publisher and is shown five equals has lost something the publisher said. This section adds one field to a `primary` entry and holds it to the four admission tests of §20.1, as §21 did.


### 22.1  Where the line is — the same four tests

| Test | `emphasis` |
| --- | --- |
| **Nameable from the reader's chair** | "The menu has one thing it wants you to press, and it is *Playground*." |
| **Attached to a role the client already draws** | The menu entry — a thing §21 already lets a client draw |
| **Executable with the client's numbers** | A role; the client sets whether that is a button, a detached chip, a heavier face, a different stress when read aloud, and every colour, border and pixel of it |
| **Losable without loss** | Falls back to a plain entry, in place: the menu is still complete, still correct, still in the publisher's order. What is lost is the publisher's *preference* among its own entries, not any destination |

What fails the tests and is therefore not here: `weight`, `rank`, `priority`, `variant`, `style`, `button`, `outlined`, `filled`, `align`, `current`. Each is either a number the client would apply, a treatment it would copy, or — `current` — a thing it can observe for itself (§22.5, §22.7).


### 22.2  The vocabulary — `plain` and `call_to_action`

```json
"primary": [
  { "node": "index", "section": "features" },
  { "node": "agentic-browser" },
  { "node": "uadp" },
  { "node": "index", "section": "downloads" },
  { "node": "playground", "emphasis": "call_to_action" }
]
```

| Field | Required | Meaning | The client MUST | The client MAY |
| --- | --- | --- | --- | --- |
| `primary[].emphasis` | No | The entry's role in the menu. `plain` — a destination, which is what an entry is when it says nothing. `call_to_action` — the one entry the publisher most wants pressed | Treat an absent value as `plain`; keep the call to action in the publisher's position; keep it when plain entries are dropped for width (§22.4) | Set the call to action apart from the run of plain entries in whatever way its surface sets one thing apart |

**Why two values and not a scale.** The first draft was `weight: 1..3`, and it fails the third test on sight: a number the client would apply. Less obviously, it fails the first. "This entry has weight 2" is not something a reader can say from their chair; "this is the one they want you to press" is. A menu has, in practice, two roles — the places, and the ask — and a vocabulary that lists the roles a menu *has* stays a vocabulary, while one that lists degrees a menu *could have* is a layout control with a semantic name on it (§20.1, the same argument that gave `ambient` two values per role). Two publishers' 3 and 7 mean nothing to a third client that it could not get from one word.

**Why `plain` is spelt rather than only implied.** Absent means `plain`, and the reference manifest relies on that for four of its five entries. The word exists so that the default has a name the spec can use, so that a publisher can be explicit where it wants to be, and so that the resolved menu (`MenuEntry.emphasis` in `navigation.ts`) is never undefined and no consumer has to remember what absence meant.

**Why on the entry and not on the node.** "Call to action" is a fact about the publisher's *menu*: the same node may be a plain footer link on one site and the button on another; the landing's `playground` is a page like any other in the tree and a button only in the bar. A flag on the node would attach a property of the menu to the map (§21.3's argument against `primary: true`, in the other direction). It is the one thing an entry says for itself, and it says it about its role, not about the place.

**A site with two calls to action** — *Log in* and *Sign up*, say — declares the one it would keep if it had room for one, which is the honest test of which is *the* ask, and leaves the other plain. If that choice is wrong for its design, the remedy is §20.1's path: say the rest in `$comment`, and propose the name through versioning. The remedy is not a second value, and it is not two.


### 22.3  At most one — and the schema says so

A menu with two calls to action has not chosen, and a client cannot choose for it: whichever of the two it set apart it would be guessing the publisher's mind, and two clients would guess differently. A menu with four emphasised entries has no emphasis at all. So the rule is not advice; it is in `NavigationSchema`, where §21.3 put every other way a menu could disagree with itself:

- **At most one entry** carries `emphasis: call_to_action`. The second fails the block: `a menu has at most one call to action; <key> already is`. Two sections of one node are two entries (§21.3) and are still, together, allowed one.
- **It must lead somewhere.** The entry's node must have an `endpoint`; a section entry's node too. A structural node — "Use cases ▾", a heading over several places — is a legitimate plain entry and is not a call to action, because a call to action is one press to one place and a heading is not a place. The schema says `a call to action must lead somewhere`.
- **It is one of two words.** `button`, `strong`, `cta`, `true`, `1` all fail. A treatment is not a role, and a boolean cannot grow by one name the way a closed enum can (§6).

A failed `navigation` block is rejected whole and the client falls back to `links` (§18.5, §21.7). That is the same price §21 set for a dangling reference, for the same reason: a menu that contradicts itself is not the publisher's menu, and a client should not render a repaired one.


### 22.4  What a client draws

- **The call to action is set apart, not moved.** The publisher's order is still the one ordering (§21.4), and the call to action keeps its position in it. A client sets it apart by *treatment* — a bordered box, a filled chip, a heavier face, trailing space before it, a different stress read aloud — every number its own. The reference site puts its call to action last, which is where nearly every bar puts one; a publisher that puts it elsewhere means it, and the client draws it there.
- **It survives narrowness.** §21.4 drops entries from the end when they do not fit. With a call to action declared, *plain* entries are dropped from the end and the call to action is dropped last, after every plain one. That is the one behavioural consequence of the role, and it is why a role and not a style was needed: the publisher has said which entry matters most, and a narrow bar that kept four plain links and dropped the ask would have kept the wrong four. Relative order among whatever survives is unchanged.
- **Treatment is the client's, including none.** A voice surface may read the call to action with a different stress, or last with "and you can also…", or exactly like the others. A client with no second treatment draws a flat bar and is correct.
- **A derived menu has no call to action.** Without `primary` the tree does not say which child of `home` the publisher most wants pressed, and a client that picked one would be inventing the publisher's intent. `primaryMenu()` returns every derived entry as `plain`.
- **Section entries may be the call to action.** `/#download` as a site's button is ordinary. The entry is fetched as its node, as §21.4 says, and set apart as any call to action is.


### 22.5  The current entry is not here

The reference site also tints the entry for the page the reader is on, and when that page is the call to action it tints the button rather than the link: the two are different axes, composed. The current entry is **not** part of this vocabulary, for two reasons that each suffice:

1. **The client can observe it.** The response says which node the panel is showing (`node` on the envelope, §18.4), and §21.4 already has the rule: the current node is stated as current and not offered. A publisher declaring `current` would be a second source of truth for a thing the client knows better.
2. **A manifest cannot say it without lying.** `/.well-known/uadp.json` is one document per service, fetched once. It describes every page; it is not fetched per page and cannot know which one the reader is on. A `current` flag in it would be true for one reader and false for every other.

So the client composes the two: the call to action, when it is the current node, is stated as current the way §21.4 states any entry, and MAY keep its apartness while it is — which is precisely what the reference site does. `MenuEntry.emphasis` is therefore carried on the current entry as on any other, so a client has it when it draws "you are here".


### 22.6  Degradation

| Situation | Behaviour |
| --- | --- |
| No `emphasis` on an entry | `plain`. The reference manifest's four links say nothing and are plain by this rule |
| No entry declares `call_to_action` | A menu of plain entries — exactly the §21 menu, nothing set apart |
| A client with no second treatment for a menu entry | Draws the call to action as a plain entry, in place. Nothing is missing; the publisher's preference is not shown |
| Two entries declare `call_to_action`, or one does on a structural node | `NavigationSchema` fails; the whole `navigation` block is rejected and logged; the client falls back to `links` (§18.5, §21.7). Both are cross-field rules: the publisher has said two things that cannot both be true, and §23.2 keeps them fatal |
| The value is a word neither this document nor the client has | The client drops `emphasis` on that entry and draws it plain — the first row of this table — and reports the word as ignored (§23.7). A publisher's lint still refuses it, which is where a typo belongs |
| More entries than fit | Plain entries dropped from the end; the call to action dropped last (§22.4) |
| The call to action is the current node | Stated as current (§21.4), and MAY keep its apartness |
| No `primary` | A derived menu (§21.4), every entry `plain` |
| A client at a schema that predates this field | Reads the block without `emphasis` — every entry `plain`, exactly the row above — and reports the key as ignored (§23). **As first written, this row said the opposite:** the block was rejected whole as carrying an unknown key, "the price §18 and §21 already set for every new key". That price was the entire navigation of every deployed client, paid on every addition, and it is what §23 exists to stop. A test in `packages/uadp-core/tests/compat.test.ts` now reads today's reference manifest with the pre-v3.4 and pre-v3.5 schemas and holds that the map and the menu survive |


### 22.7  Outside the vocabulary, and why

| Absent | Why |
| --- | --- |
| `weight`, `rank`, `priority` | A number the client would apply; a second ordering competing with the list's; and "weight 2" is not sayable from the reader's chair (§22.2) |
| A third value — `secondary`, `subtle`, `strong` | A degree, not a role. A menu has places and an ask; a scale between them is a stylesheet |
| Several calls to action | A menu that has not chosen, which a client must not choose for (§22.3) |
| `current`, `active`, `selected` | Observable by the client, and not expressible by a per-service document (§22.5) |
| `button`, `outlined`, `filled`, `variant`, `style`, `align` | Treatments. The client's surface decides how one thing is set apart, and whether it is a button at all |
| A colour or an ink for the call to action | §17.10, §20: the palette is the publisher's; which role gets which colour is the client's |
| `emphasis` on a node | A property of the menu attached to the map (§22.2). The same node can be a plain footer link and the bar's button |
| A boolean `cta: true` | Cannot name its own default, and cannot grow by one name through versioning the way a closed word list can. That promise is now kept by §23.7: a deployed client reads past a word it has never seen exactly as it reads past a key, so the list can grow |


### 22.8  The reference manifest

`apps/landing/public/.well-known/uadp.json` at `hints_version` 1.5.0 marks `playground` as the call to action and leaves the other four entries as they were. The test in `packages/uadp-core/tests/navigation.test.ts` that holds `primary` to `Navigation.astro`'s five anchors now also reads the site's desktop bar, finds the one anchor the site draws as a button — `rounded-lg border …`, its own way of saying "this one" — and holds the manifest's `emphasis` to it, entry for entry: four plain, one call to action, Playground. Nothing on the page changed. The manifest now says the one further thing the page always did.


## 23.  Forward compatibility — what a client does with a key it has never seen (v3.6)

> This section is normative for every vocabulary in this document — `navigation` and `links` (§18, §21, §22), `rendering.theme` (§17, §20), `languages`, `i18n` and `translation` (§19) — and for any vocabulary added after it. It is written so that an implementer can follow it without reading `packages/uadp-core`. Where §17.9, §18.2, §19.11, §20.8, §21.3, §21.7 and §22.6 recorded the earlier policy, they now point here.

Twice in a row an addition to a closed object broke every deployed client, and a third time was waiting in the closed lists. `short_label` (v3.4) was a new key on a navigation node; `emphasis` (v3.5) was a new key on a menu entry. Each was optional, each had a documented fallback, and each was lost exactly as designed by any client that already had the field. But a client at the *previous* schema did not lose the field. It lost the block: its validator refused the object for carrying a key it did not know, the refused object failed the block, and the client fell back as if the publisher had declared no navigation at all. A v3.4 client reading a v3.5 manifest did not get a menu without a call to action; it got no menu.

That was the stated policy — "an unknown key may be a probe, not a slip; the whole block fails" — and it was defending against a smaller harm than it caused. UADP exists so that a third party can publish once and any agent can read it. A protocol in which every addition to the vocabulary breaks every client that has not shipped in lockstep cannot be adopted by anyone who is not us, which is everyone. This section replaces that policy.


### 23.1  The rule

> **A key a client does not know — or a word it does not know — is a thing that client does not do yet. It is never a reason to discard what the client does know.**

Stated as what each party does:

| Who | Reading a document with a key the vocabulary does not name, or a word a closed list does not have | Why |
| --- | --- | --- |
| **A client in the field** (a renderer, an agent runtime, a gateway) | **MUST drop it — the key, or the field that carried the word — MUST NOT fail the object or the block because of it, and SHOULD report it** — to a log and, where the client has one, to the surface that shows what a service declared. The block is read as if that field were absent, and absence is defined for every optional key in this document | The document may be newer than the client. The fallback for an absent field is already specified; the fallback for a missing block is "the publisher said nothing", which is false |
| **A publisher** authoring, building or testing a manifest | **MUST treat it as an error.** The vocabulary is closed, and so is every list in it; a key or a word outside them is a typo or something this document does not have | `short_lable` silently read as "no short label" is a manifest its author believes works, for months. `secondery` read as "no emphasis" is the same manifest. Strictness belongs where the author can see it |

Both parties use the **same schema**. The schema states the vocabulary once, as a set of closed objects with closed lists in them. What differs is the reader: a publisher's reader treats an unrecognised name as a failure; a client's reader treats it as something to remove, report, and read past. In JSON-Schema terms a publisher validates with `additionalProperties: false` and a client with `additionalProperties: true` *plus* removal of what was not understood — not plain pass-through, for the reason in §23.4 — and removes, likewise, any field whose value its `enum` does not contain before deciding whether the object still stands.


### 23.2  What is still fatal, and why

Tolerance is for the one case where the client is the thing that is out of date. Everything else is the document being wrong in a vocabulary both sides share, and no reader can read past it. A client MUST still reject the object — and, where the rules below say so, the block — on:

| Failure | Example | Scope of the rejection | Why tolerance does not apply |
| --- | --- | --- | --- |
| **A known key with a value of the wrong type** | `short_label: 123`, `nodes: "x"`, `weights: 400` | The object, and therefore the block it is in | The client understands the key and cannot apply the value. There is no "as if absent" for a key that is present and malformed; inventing one would mean guessing what the publisher meant |
| **A known key whose value is not even a word** | `emphasis: 123`, `rel: ["up"]`, `entrance: null` | The object, and therefore the block | The client understands the key and what it got is not a member of any list, present or future. There is nothing to be tolerant about: this is the row above, in a slot that happens to hold words |
| **A value failing its own rule** | `surface: "red"` (not `#RRGGBB`), `href: "javascript:…"`, `endpoint` with `?`, a family name with `/` | The object, and the block | These rules exist against a class of harm (§17.10, §20.9); loosening them is not compatibility, it is removing the guard |
| **A floor exceeded** | 257 nodes, a 121-character `label`, 9 `primary` entries, 4 ramp stops | The block | A floor is a promise every client keeps; a client MAY be stricter and MUST NOT be looser (§17.7, §18.8, §19.9) |
| **A cross-field rule broken** | `primary` naming no node; two `call_to_action`; `home` with no endpoint; a cycle; `gradient` with no `ramp`; `default` not in `content`; a client translation with no `original` | The block | The publisher has said two things that cannot both be true. A block read without one of them is a block the client made up |
| **A required key missing** | a `link` with no `href`; `languages` with no `default`; a `mark` with no `shape` | The object, and the block where the object is required | Nothing to read |
| **Not an object where an object is required** | `theme: "dark-mode-please"`, `navigation: [ … ]` | The block | There is no document |

The distinction that produced the regression, stated once: **a name the client has never heard of** — a key, or a word in a closed list — is the first row of §23.1 and survives; **a key the client knows, holding something no list could ever contain** is this table and does not. The earlier policy conflated them, first for keys and then for words.

Reading order matters and is fixed: a client first removes the keys and the words it does not know, then validates what is left. A document with an unknown key *and* a wrong value is rejected for the wrong value, with the unknown key reported alongside, so that a log says both things and a publisher reading it is not sent chasing the wrong one. The same order is what makes an unknown word on a *required* field fail honestly: the field is removed, and the second parse says it is missing — which is true, and is the sentence a reader needs.


### 23.3  Scope — which objects are closed, and what is not an "unknown key"

- **Every object in a vocabulary is closed.** Its keys are the ones this document names for it, plus `$comment`, which is tolerated at every level so that a manifest can annotate itself. There are no open objects in `navigation`, `links`, `theme`, `languages`, `i18n` or `translation`.
- **A record's keys are data, not vocabulary.** `i18n` is keyed by language tag; `i18n[lang].navigation` by node id; `languages.translatable` by `uadp:type`. A key added to one of those is a new *entry*, judged by the record's key rule (a tag that is not a tag is a wrong value, §23.2), not a new *field*.
- **`ext.*` is the only place service-specific data legitimately lives** (§1.3), and that is unchanged. A service that wants to say something the vocabulary cannot say puts it in `ext.<slug>` on its objects, where every client already knows to preserve it and no client renders it without `ai_hints`. An unknown key on a vocabulary object is *not* a second extension point: it is dropped, and §23.4 says why that is the only safe thing to do with it.
- The manifest's top level, and `ai_hints.rendering` outside `theme`, are not closed today and are outside this section. A key unknown there is already dropped silently by every reader this repo ships; what this section adds for the three vocabularies — the report — is not yet available for those blocks.


### 23.4  Not a smuggling route

An ignored key is **removed from the document before the document is read**, and the block the client works with is the output of a schema that has no slot for it. Three things follow, and together they are the guarantee:

1. **It is not stored.** The parsed block has no field for the key, so no store, cache or sync carries it. A client that keeps raw manifests for an inspector keeps them as raw text, which it never reads *as* a block.
2. **It is not rendered.** Nothing downstream of the schema can see a key the schema removed: a renderer, a theme resolver, a menu builder all consume the parsed block. `url`, `css`, `background_image`, `loop`, `duration_ms` — the escape hatches §17.10 and §20.9 refuse by name — are refused by the same mechanism as before: they are keys the vocabulary does not have, and they do not reach the renderer. What changed is only that the theme next to them is no longer discarded with them.
3. **The report carries names and places, not values.** What a client says about an ignored key is *which key, on which object* — `nodes[3].short_lable`, `palette.dark.css`. Never what the key held. A diagnostic that carried values would be a second channel out of the document into whatever reads the diagnostic, and the point of removing the key was that there is no such channel.

This is why the rule is "drop and report" and not "pass through": a pass-through key is stored, is one `JSON.stringify` away from being rendered, and is exactly the escape hatch the strictness was there to prevent.


### 23.5  Reporting — what a client does with what it ignored

A client SHOULD surface what it ignored where a developer, not an end user, will see it: a console line, and the inspector that already shows what a service declared. The line reads as a fact about *the client* — "this client does not read `nodes[3].short_lable`", "this client does not read `primary[0].emphasis: secondary`" — not as an error about the service, because from the reader's chair it cannot tell a typo from a field it is too old for, and only the publisher's lint can. A publisher who used a newer field correctly must never be shown as having done something wrong.

**What the report carries.** A place always; the VALUE of an unknown key never; the WORD of an unknown enum value, when it is shaped like a word. The asymmetry is deliberate and is the whole of it:

- an unknown **key** can hold anything a publisher can type — a URL, a stylesheet, a document. Quoting it would reopen the channel that dropping the key closed (§23.4), and the place alone is enough: the key is right there in the manifest the developer is looking at.
- an unknown **word** is drawn from a slot whose every legal value is a short token, and it is the one thing a developer cannot read off the place: "we do not read `emphasis`" sends them to a field they can see is populated, where "we do not read `emphasis: secondary`" tells them which word this client is behind on. A client MUST bound what it quotes — Astral quotes a received value only when it matches `^[a-z0-9_-]{1,24}$`, and reports the field alone otherwise — so that a service writing a sentence or a URL where a word belongs gets the key-only treatment.

A client MUST NOT show an ignored key or word to the end user as a problem with the service, and MUST NOT change what it renders because something was ignored (no "this service uses features your client does not support" banner): the block is being rendered as its fallback rules specify, and that is not a degraded state the user needs to know about.

Astral's reference client: `readBlock` returns the parsed block and an `ignored` list; `ServiceMenu.ignored` and `ServiceThemeReport.ignored` carry it to whoever renders; the gateway logs it beside the languages it read; the inspector's "what the service declared" pane shows it under "read past by this version of Astral", beside the raw `ai_hints`.


### 23.6  Versions decide nothing here

`hints_version` exists (§2.3) and keeps its job: cache invalidation and a changelog line. It does not decide how a block is read, and a client MUST NOT refuse, warn about, or read differently a block whose manifest declares a version the client does not recognise.

The argument: a version number says what a publisher *thinks* they sent. The document says what they sent. A client that gates on the number has two choices, both wrong — refuse newer versions, which is the fatality back under another name; or accept them and then read the document anyway, in which case the number decided nothing. Behaviour therefore depends only on what the document contains: a key or a word the client knows is read, one it does not is dropped and reported, regardless of any version anywhere.

Where a version *would* matter is a change of meaning — a key that keeps its name and changes what it means — and the protocol's answer to that is §6.4: it is breaking, it bumps `uadp_version`, and no amount of key tolerance makes it safe. A vocabulary that respects §23.7 never needs it.


### 23.7  How a vocabulary may grow — rules for this document

Given §23.1, these are the additions a vocabulary may make, and what each costs a deployed client:

| Change | Safe for deployed clients? | What they see |
| --- | --- | --- |
| **A new optional key on a closed object** (`short_label`, `emphasis`) | **Yes.** This is the case §23 exists for | The block without the key, by the key's own fallback; the key reported as ignored |
| A new closed object under a new optional key (`brand`, `ambient`) | **Yes** | As above: the whole sub-block is one ignored key |
| A new entry in a record (a new language, a new node) | **Yes** | Read as data |
| **A new word in an existing closed list on an OPTIONAL key** (`emphasis`, `entrance`, `radius`, `halo`) | **Yes.** Decided in v3.6; this row used to say "not yet" | The field as if absent, by the key's own fallback; the word reported as ignored |
| **A new word in an existing closed list on a REQUIRED key** (`rel`, `provider`, `negotiation`, `shape`, `by`) | **No**, for the object that uses it — and only for that object | The field becomes missing and the object fails saying so. Other objects in the block are unaffected where the block's own rules allow it (a `links[]` entry is dropped alone; a `typography.body` takes the theme with it) |
| A new required key, a removed key, a key whose meaning changes | **No.** §6.4 applies | Breaking; `uadp_version` bump |

**The decision, and why it went this way.** As first written this section left the word case open and recorded that adding a word was breaking. It is not, any more. The argument that settled it is that a word is the same regression one step in: `emphasis: "secondary"` costs a deployed client exactly what `emphasis` itself cost it — the object, and with it the block — and a protocol that cannot grow a closed list without a flag day has the same adoption problem §23 was written to fix, in a slightly smaller box. §22.7 had already promised that a closed word list "can grow by one name through versioning"; a vocabulary where that promise costs every deployed client its menu was not keeping it.

The objection — that this widens the rule from "a name I have never heard of" to "a value I do not accept" — is answered by *how* a word is read past rather than by a second rule. A client removes the FIELD that carried the word and parses again, and the schema decides what that means:

- on an **optional** key the field is now absent, and absence is specified for every optional key in this document. A client that has never heard of `secondary` draws a plain entry — which is precisely what it would draw for a publisher who said nothing, and precisely what §22.4 already tells it to draw for a treatment it does not have.
- on a **required** key the field is now missing, and the object fails for the reason it should: there is no reading of a `rel` or a `negotiation` the client does not understand, and a client that guessed one would be inventing a destination. The failure says "missing", which is true after the removal and is the honest sentence.

So the rule is one rule — remove what you do not recognise, then let the schema speak — and it differs by key only in the way the schema already differs by key. Nothing here is a reason to prefer required keys to optional ones when growing a list: **a vocabulary that wants to grow a closed list SHOULD grow it on an optional key**, and this document's own lists are built that way wherever the absence of the field has a meaning.

What has not changed: a word outside the list is still an ERROR for a publisher (§23.1, second row), reported by `lintBlock` with the field, the word it got and the words it has. `secondery` is a typo, it is caught where it is authored, and nothing about field tolerance makes it less loud there.


### 23.8  The reference implementation

`packages/uadp-core/src/compat.ts` is normative for Astral and a worked example for anyone else:

- `closed(shape)` builds every object in the three vocabularies: the declared keys plus `$comment`, strict. It is the statement of the vocabulary and is made once. A test holds that every object reachable from `NavigationSchema`, `ServiceThemeSchema`, `LanguagesSchema`, `I18nOverlaySchema`, `TranslationSchema` and `LinkSchema` is built with it, so the publisher's lint cannot go quietly blind to one object.
- `lintBlock(schema, document)` is the publisher's reader: the schema as authored. It returns the verdict, every issue, and the unknown keys picked out by name and place, so that a tool can say "`nodes[3].short_lable` is not a field" rather than "invalid". This repo runs it over its own manifest in CI.
- `readBlock(schema, document)` is the client's reader. It parses with the same schema; takes every "unrecognised key" issue and every "invalid enum value" issue; removes exactly those keys, and the fields that carried those words, from a copy of the document; parses again; and returns the result of the second parse together with the list of what it removed. Whatever the second parse says is final: that is how §23.2 stays fatal, and how an unknown word on a required key fails as a missing key, without any rule being written twice. It never throws and never mutates the document it was handed. A word is quoted in the report only when it matches `^[a-z0-9_-]{1,24}$` (§23.5); a value that is not word-shaped — a URL, a stylesheet, a sentence — is reported as a field and never quoted.
- `packages/uadp-core/tests/compat.test.ts` holds the property generically, for keys and for words. It takes the reference manifest and injects a key no vocabulary will ever name — with values including a URL, CSS and a script-shaped string — into *every* closed object the document has; and, in a second walk driven by the schemas rather than by a list of field names, a word no list will ever have into *every* closed list the document can carry. It checks that the block reads equal to the clean block, that an unknown word reads equal to the same document with that FIELD deleted, that the injected names and only those are reported, that no unknown key's value appears in the data or in the report, that an unknown word on a required key fails as a missing key, and that the same documents fail lint. It does not mention `short_label`, `emphasis`, `entrance` or `rel` anywhere in those walks; a separate test reads today's manifest with the pre-v3.4 and pre-v3.5 schemas and holds that the map and the menu survive, as the narrative. A test enumerating today's fields would pass forever while the property broke for the next one — which is exactly how this bug class survived two additions.

**Consumers.** Every reader in this repo that reads one of these vocabularies now reads it with `readBlock`:

| Where | What it reads | What it does with `ignored` |
| --- | --- | --- |
| `packages/uadp-renderer/src/lib/navigation-model.ts` | `navigation`, `i18n`, and each `links[]` entry | `ServiceMenu.ignored`, paths prefixed with the block |
| `packages/uadp-renderer/src/lib/service-theme.ts` | `ai_hints.rendering.theme` | `ServiceThemeReport.ignored`, as paths |
| `packages/astral-gateway/src/agent/service-languages.ts` | `languages` | One `console.info` per read: "this client does not read: …" |
| `packages/astral-gateway/src/agent/service-manifest.ts` | `languages`, for the content languages it forwards | Nothing — the line above is said over the same bytes, once |
| `apps/desktop/src/lib/declared-ignored.ts` | the blocks a panel is holding | The inspector's "read past by this version of Astral", under what the service declared |

A reader that keeps calling a schema's `safeParse` directly keeps the fatality: the schema did not change, and it is still exactly what a publisher's lint needs.

## 24.  Derived objects — `derived` (v3.7)

> Normative for any client that turns a page into a UADP object, and for any service that publishes objects it derived from something that was not UADP. Reference implementation: `crates/prism` (Rust) and `DerivedSchema` in `packages/uadp-core/src/derived.ts`.

Until a service publishes UADP, a client that wants a typed object has to read what the service did publish — HTML — and derive one. §5 calls this the scraping layer and promises the user always gets something useful. What §5 did not say is how a client tells the two apart afterwards. An object that a service published and an object that Astral derived from that service's HTML are the same JSON once they are in a panel, in the chat history, in a saved layout, or in a model's context — and they are not the same thing. One is what the service said. The other is what Astral read.

**A transformation must never be able to pass as a publication.** That is the whole of this section, and it is stated as a type rather than a convention: an object this client derives cannot be constructed without the mark below, and the mark cannot be lost by any client that reads this document.


### 24.1  The fidelity ladder

Most of the web already publishes structured data. schema.org JSON-LD, OpenGraph, microdata, feeds. For a large share of real pages a faithful UADP object can be derived *deterministically* — no model, no guess, no cost, and the same bytes give the same object. The rungs, from the most trustworthy signal to the least, with where each stops being honest:

| Rung | `derived.method` | What is read | Yields | Where honesty ends |
| --- | --- | --- | --- | --- |
| 1 | `declared` | The publisher's own statement: a schema.org entity in JSON-LD (`NewsArticle`, `ProductGroup`, `VideoObject`, `SocialMediaPosting`), or failing that OpenGraph (`og:type` `article` / `video.*` / `product`) | `uadp:article`, `uadp:product`, `uadp:media_item`, `uadp:post` | At the publisher. The mapping is a fixed table from declaration to UADP; it does not check the declaration. A declaration the table does not have (`Recipe`, `QAPage`, `Event`) is **not** rounded to the nearest type — the object is the floor, with the declared type in `signals` |
| 2 | `structure` | The document's HTML5 shape: `<article>` or `<main>`, an `<h1>`, enough `<p>` | `uadp:article` only | At the shape. HTML5 gives an author exactly those elements to say "this is writing", so reading them is still reading a statement. Scoring `<div>`s by text density, class names or link ratio — what a Readability-style extractor does — is where reading ends and inference begins, and a client that does it marks the result `structure` with a signal naming the extractor, so a reader can weigh it |
| 3 | `model` | A model reads the page | Anything | At the model. The only rung where a field can be *wrong* rather than *absent*. The last resort, never the first |

Below the ladder is the **floor**, `uadp:web_page` (§24.5): a URL, a title, a description. Every page is at least that; no page is made more than that without evidence from a rung.

Rungs are consulted in order and the first that speaks decides. A page carrying both `json-ld:Recipe` and `og:type=article` is a recipe the client has no table for, not an article: the finer declaration ends the search, because OpenGraph's coarser word for the same page would be a downgrade dressed as a type.

Measured on seventeen real pages fetched on 2026-10-07 (a news story from the BBC, The Guardian and El País; Wikipedia; two Shopify stores; YouTube and Vimeo; a Mastodon post; a Discourse thread; a recipe; a blog with no structured data; the Rust blog; a Hacker News thread; a Reddit bot wall; the first web page; example.com): **9 reached rung 1 typed, 1 reached rung 2 typed, 2 declared a type the table does not have, 5 declared nothing and were not article-shaped.** Ten of twelve typed objects needed no inference of any kind. That ratio is the argument for the design.


### 24.2  The block

On the **object**, for the reasons §19.7 gives for `translation`: per response it is lost when objects are mixed (§13) or separated from their feed; in chrome alone it is lost the moment the object leaves the panel — quoted in the chat, read by TTS, saved in a layout.

```json
{
  "uadp_type": "uadp:article", "id": "https://www.bbc.com/news/articles/c0k3700zljjo",
  "ts": 1748219907, "label": "The people who think AI might become conscious",
  "ext": {}, "lang": "en-GB",
  "title": "The people who think AI might become conscious",
  "author": { "id": "name:pallab-ghosh", "display_name": "Pallab Ghosh" },
  "published_ts": 1748219907, "read_time_s": 574,
  "source": { "id": "bbc.com", "name": "BBC News", "domain": "bbc.com" },
  "links": [{ "rel": "canonical", "href": "https://www.bbc.com/news/articles/c0k3700zljjo" }],
  "derived": {
    "by": "client",
    "from": "https://www.bbc.com/news/articles/c0k3700zljjo",
    "method": "declared",
    "engine": "prism/0.1.5",
    "ts": 1791400000,
    "signals": ["json-ld:ReportageNewsArticle", "og:article", "html:article", "html:h1", "html:time", "link:canonical"]
  }
}
```

| Field | Meaning | Rule |
| --- | --- | --- |
| `by` | `client` \| `gateway` \| `service` | **Required.** Who ran the derivation, and so what a reader may assume about it. `client` is the software in front of the user, on the user's device. `gateway` is a server the client's own vendor operates, deriving on the client's behalf and possibly for many clients at once (§24.8). A service MAY emit `service` (it derives objects from non-UADP sources and says so — honest, and kept). A service **MAY NOT** emit `client` or `gateway`: both name Astral's side of the protocol, and the client strips either on ingest, exactly as for `translation.by` |
| `from` | The page the object was derived from | **Required.** Absolute `http(s)`. The only link a derived object legitimately points at; `links[rel=canonical]` carries the same URL for the §18 machinery |
| `method` | `declared` \| `structure` \| `model` | Optional **on the wire**, always written by this client. Absent means "the deriving party did not say, or said a word this client is behind on" — and the client treats the object as derived by an unknown method, never as published (§24.4) |
| `engine` | Plain name of what did the deriving (`prism/0.1.5`, `mozilla-readability`, a model id) | Never a URL. The same rule and shape as `translation.engine` |
| `ts` | Unix seconds the page was retrieved | **Required.** Distinct from the object's `ts`, which keeps its type's meaning (published / observed). For a `client` derivation this is always a moment ago; for a `gateway` one it is when the page was fetched, *whoever it was fetched for*, and the difference from now is the age a reader is shown (§24.8) |
| `signals` | What was read off the page, decisive signal first: `json-ld:NewsArticle`, `og:article`, `html:article`, `readability` | Tokens matching `^[A-Za-z0-9_.:-]{1,48}$`, at most 24. Never a value from the page — a signal that quoted the page would be a second channel out of it (§23.4). The first signal is why the object has the type it has; the rest say what else was there, so a developer can see why a page became the floor ("it declared `json-ld:Recipe`") without the page |
| `synthesized` | Base-contract fields filled without evidence — `["$.ts"]` on an article that declared no date | Optional, omitted when empty. A client MUST NOT present a synthesized field as a fact about the page. The object's `ts` on an article, post or media item means "published"; when the page stated none, retrieval time stands in and this says so. On a product or a page `ts` means "as observed" and retrieval time is the fact, not a stand-in |

Consequence for the base contract: one more optional key, `derived`, sibling of `translation`. A service never emits it in the `client` case, so its cost on the wire is zero — the same economy §19.7 claims.


### 24.3  What a client does with a derived object

The mark is not decoration. Each rule below is a thing a client would otherwise get wrong:

1. **Never attribute it to a publisher.** No `publisher` header, no brand lockup, no service theme (§17, §20): the service did not publish this and gets neither the credit nor the blame. The panel chrome says what happened — "Derived from bbc.com by Astral" — **outside the area a service paints** (§17.8), with `derived.from` as the link, and TTS says it at least once per response. This is the same visible-label duty §19.7 places on a translation.
2. **No write-through.** Like, reply, buy, add to cart, follow: a derived object has no UADP endpoint behind it. The actions of its type are not offered; the one action is "open the source". A client that offered `post.like` on a derived `uadp:post` would be promising a thing it cannot do.
3. **Do not re-derive.** An object that carries `derived` is not refracted again; a client that wants a better reading goes back to `derived.from`, not to the object.
4. **Weigh by rung.** A `declared` field is as good as the page. A `structure` field is as good as the page's HTML5 hygiene. A `model` field is as good as a model: a client MUST NOT quote a figure — a price, a count, a date — from a `model` object as a fact, and SHOULD say that the object was read by a model wherever it is shown.
5. **Honour `synthesized`.** A field listed there is a filler the base contract demanded, not a reading from the page. Relative-time formatting of a synthesized `$.ts` says "just now" of a ten-year-old video; the client formats it as retrieval time, or not at all.
6. **Strip what a service may not say.** `by: "client"` and `by: "gateway"` from a service's response are removed on ingest (`stripClientDerivations`, twin of `stripClientTranslations`; the set is `ASTRAL_DERIVERS` in `uadp-core`). `by: "service"` is kept and shown — a service that derives and says so is doing the honest thing. The one channel on which `gateway` is legitimate is the client talking to its own gateway (§24.8), and that answer is not a service's response and never passes through ingest.
8. **Say which side, and how old.** A `client` derivation and a `gateway` derivation are the same JSON and are not the same thing: one was read on the user's machine a moment ago, the other on a server, from a datacentre address, possibly for another reader and possibly a while back. The badge that says "derived" says *where*, and for `gateway` says the age from `derived.ts` — "read on Astral's gateway, 12 min ago". A reader who wants the page as it is now has the local path: the client re-derives on the device on request, and the result is `by: "client"` again.
7. **It is `live`, not a manifest statement.** `quality.data_fidelity` (`live` \| `synthetic`) is a *service's* statement about *its* data in *its* manifest; a derived object has no manifest and is not that service's data. The two axes do not meet: a derived object's content is real-world content (what §7's `live` means), and its *shape* is the client's. Nothing here adds a word to `data_fidelity`, on purpose — the question "is this real" and the question "who gave this its shape" are different questions and a reader must be able to answer both.


### 24.4  Degradation — the key is the mark

§23 applies to `derived` as to every closed object: an unknown key is dropped and reported, an unknown word on an optional key costs the word. One rule is added, and it is the reason `method` is optional on the wire while this client always writes it:

> **An object carrying `derived` at all is not a publication, whatever else is wrong with the block.**

A client at the previous schema reading a `method` word it has never seen removes the field and reads a derived object with no method — which §24.2 defines, and which renders as derived by an unknown method. A client whose reading of the block *fails* (a `from` that is not a URL, a `ts` that is not a number) MUST drop the **object**, not the block: the one outcome §24 exists to prevent is an object that loses its mark and keeps its fields. Dropping it loses a card; keeping it unmarked tells a lie. `isDerived()` in `packages/uadp-core` reads the key alone for this reason.

What `uadp:web_page` degrades to is nothing: it is already the floor. A client that does not know the type renders it as it renders any unknown type (§5), and the mark still travels.


### 24.5  The floor — `uadp:web_page`

What every page is when nothing on it justifies more. `url`, and optionally `title`, `description`, `site_name`, `domain`, `image_url` — all of them read from `<title>` and `<meta>`, so a floor object's `method` is `declared`: nothing in it was inferred. Only ever produced with `derived`; a service has no reason to publish one. Registered in `UADP_Schema_Registry.md` under category 01.

The floor is a *type*, not an error, because §5 is right that the user always gets something useful. What §5 does not promise, and this section forbids, is a guess: a Hacker News thread with no structured data and no `<article>` is a page, not a `uadp:post`; a Reddit page that served "Prove your humanity" is a page, not a post; a Discourse topic that declared `QAPage` is a page with `json-ld:QAPage` and `json-ld:Question` in its signals, which tells the next version of the table exactly what to add.


### 24.6  What is deliberately outside the vocabulary

- **A confidence number.** `0.93` of what? A number nobody can act on is a claim dressed as precision; the rung, the signals and `synthesized` say what a number would pretend to.
- **Per-field provenance.** Would be honest and is too expensive for §6.1: `synthesized` names the fields that need it, and the rung covers the rest.
- **The page's text in the mark.** §23.4: the mark carries names and places, never values.
- **A word in `quality.data_fidelity`.** §24.3, point 7.


### 24.7  The reference implementation

`crates/prism` is normative for Astral. `Prism::refract(&Capture) -> Derived` never fails and never returns an unmarked object: `Derived` has no public constructor, every field is private, and its only serialization writes `derived` — a `compile_fail` doctest holds the first property and a serialization test the second. `Prism::refract_all(&[Capture])` is the same over many pages with `rayon`, which is where a thread pool pays (a feed, a result set, a crawl: 4.5× on 170 pages across 10 threads) and where it does not (one page: parsing is 90% of the time and single-threaded; a perfect intra-document split would save 1%). `tests/fixtures/` are seventeen real pages, unedited; `tests/snapshots/` is what prism makes of each.

The gateway's `/v1/agent/readability` route — Mozilla Readability over HTML the desktop fetched — is the `structure` rung read more aggressively, and marks its result `structure` with the signal `readability` and `by: "gateway"`: the shape was decided on a server, even when the client supplied the bytes. The desktop asks prism first and Readability only when prism's honest answer was the floor.


### 24.8  Derivation by a gateway, and the shared cache (v3.8)

> Normative for any client that lets a server derive on its behalf, and for the server. Reference implementation: `crates/prism-service` (Rust, Valkey) behind the gateway's `POST /v1/prism/refract`; `apps/desktop/src/lib/prism-remote.ts` on the client.

A device can derive; it cannot share. Two users opening the same link each fetch it and each derive it, and a client that offered its reading to the others would have to be trusted not to have changed it — which no client can be, because a client is exactly the party §24 refuses to take at its word. So the thing that shares is a server the client's own vendor runs: it fetches once, derives once with the same prism, and keeps the object where the next client can read it. **One trusted deriver, so no client can poison what another renders.** The price is stated as plainly: the gateway learns which URLs its users read, and the publisher sees a datacentre address instead of a residential one. The client keeps its local path for everything the gateway cannot or will not do.

**The word.** Such an object says `by: "gateway"`. Not `client` — that word is stripped on ingest, and it would also be false: nothing on the user's machine read this page. Not `service` — a gateway derivation is not a publication, and `service` is the one word that would make it pass for one, which is what §24 exists to prevent. A reader therefore has three statements it can tell apart: *the publisher said this* (`service`), *Astral read this on my machine, just now, for me* (`client`), and *Astral read this on a server, from its address, possibly earlier and possibly for someone else* (`gateway`). Only the third carries a staleness risk, and only the third can be a copy.

**The age is in the mark already.** `derived.ts` is the retrieval time of the page the object was made from. For a cached copy that is the original fetch, not the moment it was served, so a client reads the age as `now − derived.ts` and shows it (§24.3, point 8). No `cached` flag is added to the object: whether this particular answer came from the cache is a fact about the transport, reported beside the object (`cached`, `age_s` on the route), and the object itself must say the same thing whether it was served once or a thousand times.

**What counts as the same request.** A URL is not a key. The key is the URL *normalised* — fragment dropped, tracking parameters (`utm_*`, `fbclid`, `gclid`, …) removed, scheme and host lowercased, default port dropped; trailing slash and parameter order kept, because a wrong miss costs a fetch and a wrong hit costs a user the wrong page — **plus the `Accept-Language` the page was fetched with**, because the same URL in two languages is two derivations, **plus the engine version**, so a prism with a new table never reads an old prism's object. The URL is hashed into the key; an operator can see what language a cache holds and not what anyone read. `prism::cache::cache_key`.

**What must never become a shared object.** A URL that is itself a secret: credentials in the authority; a query parameter whose name says so (`token`, `access_token`, `signature`, `X-Amz-Signature`, `session`, `code`, `otp`, `email`, …); a query value shaped like one (a JWT, forty-plus characters of token). Such a URL is refused *before* any fetch — a one-time link fetched by a server is a one-time link spent — and the client applies the same rule before the URL leaves the device at all, so it is not even refused remotely. `prism::cache::shareable_url` is the one implementation, linked by both. The publisher's `Cache-Control: no-store` is also honoured as a refusal to keep; `private` is not, because the page was fetched with no cookies and no credentials and is the page any anonymous reader gets, which is exactly what a shared derivation claims to be.

**How long.** By what was derived, shortened and never extended by the publisher's `max-age`/`s-maxage`:

| `uadp_type` | TTL | Why |
| --- | --- | --- |
| `uadp:article`, `uadp:media_item` | 1 h | prose and metadata; corrections are rare and the reader can see the age |
| `uadp:post` | 10 min | likes, reposts, replies move |
| `uadp:product` | 5 min | price and stock are the fields a reader acts on |
| `uadp:web_page` (the floor) | 5 min | from a datacentre address the floor is often a bot wall; the device may read the real page, and the client treats a gateway floor as a miss |

**A miss is never worse than the device.** The client asks the gateway first and reads *every* outcome but a typed `gateway` object — the route missing (an older gateway), the service not deployed, the cache down, the site refusing datacentre addresses, a personal URL, the floor — as one instruction: derive locally, now. Each of those answers arrives in bounded time (the service's fetch budget is 8 s against the device's 15 s; a cache that does not answer in 300 ms is a miss and steps aside for 5 s rather than being asked again). Measured: a hit answers in ~1 ms, a miss in 230–370 ms (fetch and derive, real pages), and with Valkey stopped the service keeps deriving at ~20 ms over the fetch.

**Where it runs.** Prism stays Rust, and the server is a Rust service of its own rather than a call from the TypeScript gateway: the SSRF guard it fetches through is `uadp_client::browse`, the one the desktop and the phones share, extended here with a resolver that holds every address a name resolves to against the same policy and pins the connection to those addresses — which closes the DNS-rebinding window the gateway's own TypeScript guard documents as open — and the parsing runs on prism's `rayon` pool, where many readers' pages are derived at once. The gateway contributes what a public surface needs and the service does not have: the signature, the rate limit, CORS, and the promise above that nothing behind the route can make a user wait on something that is not there.

## 25.  Canales y reproducción — `uadp:channel`, `playback`, `uadp:schedule_entry` (v3.9)

> En español, como §17–§19. Se especifica en un documento propio, `UADP_Channel.md`, con la misma estructura que las secciones de este archivo (dónde está la línea, el vocabulario, el suelo, la degradación, lo que queda fuera y por qué, la implementación de referencia). Aquí solo el resumen y el enlace.

La tesis de Astral aplicada al vídeo: **un servicio puede ser un canal de TV publicando un manifest**, sin iframe y sin scraping. Tres piezas, todas construidas con `closed()` y leídas con `readBlock` (§23):

| Pieza | Qué es | Dónde vive |
| --- | --- | --- |
| `uadp:channel` | El canal: nombre, arte y *rails* (filas del catálogo, cada una un `href` del mismo origen, con un `role` opcional: `featured`, `continue_watching`, `schedule`, `season`, `catalog`, `search`) | `packages/uadp-core/src/types.ts` |
| `playback` (bloque en `uadp:media_item`, `uadp:channel` y `uadp:schedule_entry`) | **Cómo** se ve un ítem: `stream` (HLS/DASH/archivo que el cliente reproduce; `drm.systems` si va cifrado), `embed` (iframe de un `provider` conocido; `playhead: readable` si su posición se puede leer y restaurar para PiP), u `origin` (solo en el servicio de origen; `reason`). `watch_on[]` es obligatorio en todo modo: la página humana donde se ve, y el suelo al que degrada todo lo demás | `packages/uadp-core/src/playback.ts` |
| `uadp:schedule_entry` | Un hueco de la guía: `start_ts` (= `ts`), `end_ts?`, `title`, `item_id?`, `playback?` | `packages/uadp-core/src/types.ts` |

Dos decisiones que este archivo ya había tomado y que §25 aplica: `mode` es **opcional** y ausente significa `origin`, para que un cuarto modo algún día cueste a un cliente desplegado el camino rico y no el ítem (§23.7); y `drm.systems` y `provider` son *tokens* abiertos, no listas cerradas, porque la autoridad es el sondeo de capacidad del cliente (`resolvePlayback()`), no la palabra del servicio — el servicio declara, el cliente garantiza (§17.2). Por qué el tercer modo es un resultado correcto y no un error: `Astral_Streaming_DRM.md`. Implementación de referencia: `packages/uadp-anime-guide`.


— End of UADP Flexibility Model & AI Instructions Spec v0.3 —
