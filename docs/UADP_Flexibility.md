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

## 18.  Navegación — `navigation` y `links` (v3.2)


> Esta sección está en español, como §17, siguiendo la convención del repositorio (documentación en español, código en inglés). Los nombres de campo y los ejemplos JSON son en inglés. **Inconsistencia declarada:** las secciones §1–§16 de este archivo están en inglés; §17, §18 y §19 en español. No se ha traducido lo anterior en este cambio porque no es su objeto; queda señalado para que quien mantenga el documento decida en un solo sentido.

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

**Reglas del bloque** (todas en `NavigationSchema`, `packages/uadp-core/src/navigation.ts`): ids únicos; `parent` existente y distinto de sí mismo; sin ciclos; profundidad ≤ `NAVIGATION_FLOOR.depth_max`; `home` existe y tiene endpoint; un nodo sin endpoint tiene al menos un hijo (no hay hojas muertas). Objetos estrictos: una clave fuera del vocabulario invalida el bloque, con la misma lógica que §17.9 — una clave desconocida puede ser un sondeo, no un despiste.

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
| `languages` inválido (falla `LanguagesSchema`) | Bloque entero ignorado y registrado; se aplica la fila "sin `languages`" |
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

— End of UADP Flexibility Model & AI Instructions Spec v0.3 —
