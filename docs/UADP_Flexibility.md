# UADP Flexibility


UADP


Flexibility Model & AI Instructions Spec


Universal Agentic Data Protocol  —  v0.1 Draft  —  Chapter 3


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
| persona | Optional | 1-2 sentence description of the service. Agent uses this as context for all interactions. |
| language | Optional | Primary language of the service content (ISO 639-1). Agent responds in this language by default. |
| locale_notes | Optional | Free text: currency, timezone, address format, any locale-specific information the agent needs. |
| rendering | Optional | Default display preferences: date format, number format, default view, grouping strategy. |
| key_concepts | Recommended | Map of ext field paths to plain-language explanations. This is how the agent learns what ext.mybank.blik_reference means. |
| user_goals | Recommended | Array of the most common things users want to do on this service. Agent uses for intent matching and proactive help. |
| proactive_suggestions | Optional | Rules for when the agent should volunteer information without being asked. |
| safety_rules | Optional | Hard rules the agent must follow. PII masking, confirmation flows, data freshness requirements. |
| render_components | Optional | Per schema type: how to visually present the data. The agent treats this as a default that the user can override. |
| action_hints | Optional | Per action: natural language description of what it does, when to use it, what to say to the user. |
| error_messages | Optional | Map of error codes to user-friendly explanations specific to this service. |
| onboarding | Optional | First-time setup instructions for the agent: what to fetch first, what to show the user on login. |
| versioning | Required | Semantic version of the ai_hints block. Agent caches hints and refreshes when version changes. |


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

- Agent checks render_components in ai_hints for this schema type
- Applies the service's default rendering preference
- User's personal preferences override service defaults
- If no render hint exists: agent chooses based on data structure and user context
- Agent NEVER renders raw JSON to the user — always composes a human interface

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


— End of UADP Flexibility Model & AI Instructions Spec v0.1 —
