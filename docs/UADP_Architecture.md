# UADP Architecture


UADP


Universal Agentic Data Protocol


Architecture & Specification Document


| Version | Draft 0.1 |
| --- | --- |


| Status | Work in progress — not for public distribution |
| --- | --- |


| Date | March 2026 |
| --- | --- |


| Authors | Confidential |
| --- | --- |


| License | To be defined — candidate: Apache 2.0 / IETF RFC track |
| --- | --- |


## 1. Abstract


UADP (Universal Agentic Data Protocol) is an open protocol that enables AI agents to access user data across any internet service through signed, hardware-attested tokens, without rendering HTML frontends. The protocol defines a standard contract between services (data providers) and agentic browsers (data consumers), enabling a new computing model where the user's AI agent acts as the unified interface to all their digital services.


UADP is not a scraping framework. It is a data sovereignty protocol. The user's identity is anchored to their hardware via WebAuthn passkeys. The AI agent negotiates data access using structured, token-efficient formats. The service's frontend becomes optional.


This document covers: protocol architecture, authentication model, autodiscovery specification, data format standards, pagination contract, GraphQL integration strategy, browser architecture, and adoption roadmap.


## 2. Motivation & Problem Statement


### 2.1 The current web is built for human eyes, not AI agents


Every major internet service today serves HTML, CSS, and JavaScript — a rendering format designed for browsers, not for programmatic consumption. When an AI agent needs to retrieve a user's Twitter feed, bank balance, or Amazon orders, it must either:

- Control a full browser and parse rendered HTML (fragile, slow, expensive)
- Use proprietary OAuth-gated APIs where they exist (rarely complete, frequently rate-limited)
- Screen-scrape visual output (violates ToS, breaks on redesigns)

None of these approaches is sustainable as AI agents become the primary computing interface. The web needs a new contract.


### 2.2 The authentication problem


Current authentication models have a fundamental flaw: the secret lives on a server somewhere. Passwords are hashed and stored. OAuth tokens are issued and can be revoked, leaked, or stolen. Session cookies traverse the network. Every intermediary is a potential point of compromise.


With the widespread deployment of hardware security chips (TPM on Windows/Linux, Secure Enclave on Apple devices, StrongBox on Android), a better model is available: the private key never leaves the device. This is the foundation of WebAuthn passkeys, already supported natively in all major operating systems and browsers since 2022.


### 2.3 The rendering tax


An AI agent retrieving a news article to read aloud downloads on average 2–4 MB of HTML, CSS, JavaScript, images, and analytics payloads to extract 3–10 KB of actual text. This is a structural inefficiency at civilizational scale. UADP replaces the rendering tax with structured, minimal-payload data endpoints.


### 2.4 The AI token problem


When an AI agent processes web content to answer user queries, every byte of HTML, boilerplate, navigation, and advertising consumes tokens from the model's context window and inference budget. A page with 200 words of content may consume 8,000–20,000 tokens when fed as raw HTML. UADP mandates token-efficient formats that reduce this by 90%+ for structured data.


## 3. Protocol Overview


### 3.1 Core concepts


| Concept | Definition |
| --- | --- |
| Data Provider | Any service (Twitter, Amazon, a bank, YouTube) that implements UADP endpoints |
| Agentic Browser | The user-facing client — a Chromium-based browser where the AI agent is the primary interface |
| Identity Broker | The local UADP module that manages passkey credentials and issues signed tokens |
| UADP Token | A signed, hardware-attested assertion granting the agent access to specific data scopes |
| Autodiscovery | The /.well-known/uadp.json manifest that describes a provider's capabilities |
| Schema Type | A canonical UADP data type (uadp:post, uadp:transaction, uadp:media, etc.) |


### 3.2 The fundamental model shift


In the current web model, the service owns the interface. The user visits twitter.com and sees what Twitter decides to show, in Twitter's layout, with Twitter's ads, in Twitter's order.


In the UADP model, the user owns the interface. The user's AI agent requests data from Twitter using a signed token. Twitter returns structured data. The agent decides what to show, how to show it, in what order, with what context. The frontend is the user's.


### 3.3 Transition strategy


UADP is designed for gradual adoption. Services that have not yet implemented native UADP endpoints are accessed via a scraping compatibility layer built into the Agentic Browser. As services adopt native UADP, the scraping layer is automatically bypassed. The user experience is identical in both modes — only the efficiency and reliability differ.

- Phase 1 (Demo): Scraping layer simulates UADP responses for all services
- Phase 2 (Early adoption): First-mover services implement native endpoints
- Phase 3 (Standard): UADP submitted to W3C / IETF as open standard
- Phase 4 (Ubiquity): Major platforms adopt or face user pressure

## 4. Authentication Architecture


### 4.1 WebAuthn Passkeys as the trust anchor


UADP uses the W3C WebAuthn specification (Level 3) as its authentication foundation. Every user identity in UADP is anchored to a hardware-backed passkey — a public/private key pair where the private key is generated and stored inside the device's secure hardware and never exported.


Supported hardware backends:

- Apple devices: Secure Enclave (iPhone, iPad, Mac with T2 or Apple Silicon)
- Windows devices: TPM 2.0 chip (required for Windows 11, common in Windows 10)
- Android devices: StrongBox Keymaster (required for Android 9+ on certified devices)
- Cross-device: FIDO2 hardware keys (YubiKey, Google Titan, etc.)
- Cloud sync: iCloud Keychain, Google Password Manager (passkey synced, hardware-backed on each device)

### 4.2 The UADP Token


When the user initiates a data request, the Agentic Browser constructs a UADP Token and presents it to the Identity Broker for signing. The token payload:

```
{
  "uadp_version": "1.0",
  "sub": "user:sha256:<stable_user_hash>",
  "service": "twitter.com",
  "scopes": ["feed:read", "notifications:read"],
  "iat": 1742600000,
  "exp": 1742686400,
  "nonce": "<random_challenge_from_service>",
  "device_id": "passkey:sha256:<public_key_hash>"
}
```

The Identity Broker presents this payload to the WebAuthn authenticator. The user authenticates (Face ID, fingerprint, PIN). The secure hardware signs the payload with the private key. The resulting signature is attached to the token and sent to the Data Provider.


### 4.3 Service-side verification


The Data Provider verifies the UADP Token using the standard WebAuthn assertion verification algorithm:

- Verify the token signature against the user's registered public key
- Verify the nonce matches the challenge issued by the service
- Verify the token has not expired (exp field)
- Verify the service field matches the provider's own domain
- Map sub to the service's internal user record

If all checks pass, the service returns data for the authenticated user. No session is created. No cookie is issued. Each request is independently verified.


Security property: A UADP token is bound to a specific service domain via the WebAuthn origin binding mechanism. A token issued for twitter.com cannot be replayed against another service. Phishing is structurally impossible — the hardware refuses to sign a token for a domain that doesn't match the registered passkey origin.


### 4.4 Scope model


UADP defines a hierarchical scope system that governs what data the agent can access. Scopes are declared in the service's autodiscovery manifest and requested in the UADP Token:

- feed:read — read-access to the user's content feed
- profile:read — read-access to profile data
- notifications:read — read-access to notifications
- dm:read — read-access to direct messages (requires elevated user consent)
- transactions:read — read-access to financial transactions (requires elevated consent)
- content:write — ability to post, reply, or publish (requires explicit confirmation per action)

Write scopes always require an explicit per-action confirmation from the user before the agent proceeds. The Agentic Browser enforces this at the UI level.


## 5. Autodiscovery


### 5.1 The /.well-known/uadp.json manifest


Every UADP-compatible service exposes a static JSON manifest at the well-known URI path. This follows the established pattern of RFC 8615 (Well-Known URIs), the same mechanism used by OpenID Connect (.well-known/openid-configuration) and ACME (.well-known/acme-challenge).


The manifest tells the Agentic Browser everything it needs to know: what data is available, what scopes exist, how to authenticate, how to search, how to render, and how to link across services. As of v0.2, the manifest includes prescriptive rendering hints, search behavior, pagination strategy, real-time channels, cache policies, and cross-service links.

```
{
  "service_id": "twitter",
  "service_name": "Twitter",
  "uadp_version": "1.0",
  "category": "uadp:reading_social",
  "base_url": "/uadp/v1",

  "endpoints": [
    { "path": "/uadp/v1/feed", "method": "GET", "description": "Home timeline", "auth_required": true },
    { "path": "/uadp/v1/search", "method": "GET", "description": "Search posts", "auth_required": true },
    { "path": "/uadp/v1/post/create", "method": "POST", "description": "Create post", "auth_required": true,
      "body_params": { "body": "string", "media_urls": "string[]" } }
  ],

  "ai_hints": {
    "persona": "Twitter is a text-based social network for real-time conversations.",
    "language": "en",
    "rendering": {
      "layout": "timeline",
      "accent": "#1DA1F2",
      "card": {
        "title": "$.author.name",
        "subtitle": "$.author.handle",
        "body": "$.body",
        "avatar": "$.author.avatar_url",
        "meta": ["$.likes | number", "$.reposts | number", "$.replies_count | number"]
      },
      "detail": {
        "body": "$.body",
        "fields": [{ "label": "Tags", "value": "$.tags" }, { "label": "Posted", "value": "$.ts | date" }]
      },
      "actions": [
        { "label": "Like", "icon": "heart", "endpoint": "/uadp/v1/post/:id/like", "method": "POST" },
        { "label": "Repost", "icon": "repeat", "endpoint": "/uadp/v1/post/:id/repost", "method": "POST" }
      ],
      "empty_state": { "icon": "message-circle", "message": "No posts found." }
    },
    "user_goals": ["See my timeline", "Search posts about a topic", "Create a new post"],
    "safety_rules": ["Do not cache DMs longer than the session."],
    "accessibility": {
      "card_aria_label": "Post by $.author.name: $.body",
      "high_contrast_accent": "#0a7abf"
    }
  },

  "search": {
    "endpoint": "/uadp/v1/search",
    "param": "q",
    "fields_searched": ["body", "author.name", "tags"],
    "min_length": 2,
    "sort_options": ["relevance", "recent", "popular"]
  },

  "pagination": { "strategy": "cursor", "default_page_size": 20, "max_page_size": 100 },

  "realtime": [
    { "transport": "sse", "endpoint": "/uadp/v1/feed/stream", "event_types": ["new_post", "like"],
      "event_schema": "uadp:post", "trigger": "on_view_open" }
  ],

  "cache": {
    "/uadp/v1/feed": { "max_age_seconds": 30, "offline_safe": false },
    "/uadp/v1/search": { "max_age_seconds": 120, "offline_safe": true }
  },

  "security_tier": "standard",
  "versioning": { "hints_version": "2.0.0", "last_updated": 1743300000, "changelog": "v2: prescriptive rendering." }
}
```

**New in v0.2 — manifest-level features:**

| Block | Purpose |
| --- | --- |
| `ai_hints.rendering` | Prescriptive UI specification: layout, card field mapping, detail view, actions (see UADP_Flexibility.md §2.3) |
| `search` | Machine-readable search behavior: endpoint, param name, fields searched, filters, sort options |
| `pagination` | Pagination strategy (cursor/offset/page), default and max page size |
| `realtime` | SSE/WebSocket channels: endpoint, event types, when to connect |
| `cache` | Per-endpoint cache policy: max age, offline safety |
| `cross_service_links` | Declared relationships between services (Market purchase → Orbit transaction) |
| `security_tier` | `standard` or `elevated` (banking/gov — shorter token TTL, biometric confirmation) |
| `versioning` | Semantic version of ai_hints for cache invalidation |

**New in v0.3 — structure and language (see UADP_Flexibility.md §18–§19):**

| Block | Purpose |
| --- | --- |
| `navigation` | The service's map: named nodes (pages, collections), a tree via `parent`, one endpoint per fetchable node, per-node language availability, routing hints (`focus_when`, `tags`). Objects and responses point into it with `links[]` (`up`, `collection`, `next`, `related`, `alternate`, `canonical`, …). Distinct from `pagination`: a cursor moves *within* one collection, a link moves *between* them. |
| `languages` | Which languages content exists in (`content`), the `default`, and the negotiation mechanism — HTTP `Accept-Language` / `Content-Language` / `Vary`, never a query parameter — plus which fields are prose (`translatable`) and which are literal. Replaces `ai_hints.language`. |
| `i18n` | Translated **user-facing** manifest strings (navigation labels, empty state, action labels) keyed by language. The manifest stays one document; agent-facing prose is not translated. |

### 5.2 Schema registry

```

The UADP Schema Registry (schema.uadp.org) is a canonical, versioned repository of data type definitions. When the Agentic Browser reads a manifest, it downloads the schema definitions for the types the service supports. This allows the AI agent to understand the structure of any service's data without prior training on that service.


Each schema entry defines: field names, data types, optionality, semantic meaning, and token-weight hints (helping the agent decide what to fetch vs. skip).


## 6. Data Format Standard


### 6.1 Design principle: minimize tokens, maximize semantics


The primary design constraint for UADP data formats is AI token efficiency. Every field in a UADP response must earn its place. The format must be parseable by an AI agent without verbose boilerplate, nested HTML, or redundant metadata.


Comparison of payload sizes for equivalent content (a social media post with text, author, and timestamp):


| Format | Approximate payload size |
| --- | --- |
| Raw HTML page | 180,000 – 400,000 bytes (full page with navigation, ads, scripts) |
| HTML fragment (scraped) | 2,000 – 8,000 bytes |
| JSON REST API (standard) | 400 – 800 bytes |
| UADP+JSON (this spec) | 120 – 250 bytes |
| UADP+CBOR (binary option) | 60 – 130 bytes |


### 6.2 UADP+JSON format


The default UADP wire format is a compact JSON dialect with the following conventions:

- No null fields — omit fields that are absent rather than setting them to null
- Unix timestamps (integer seconds) instead of ISO 8601 strings
- Short canonical field names defined in the schema registry
- Arrays use streaming-friendly top-level structure
- Media URLs are always lazy references — never embedded base64

Example UADP+JSON response for a feed endpoint:

```
{
  "type": "uadp:feed",
  "cursor": "eyJpZCI6IjE3OTQifQ",
  "items": [
    {
      "t": "uadp:post",
      "id": "1794234567890",
      "body": "Just shipped something big. Thread incoming.",
      "author": { "id": "u:928374", "name": "Ada Lovelace", "handle": "@ada" },
      "ts": 1742598400,
      "replies": 142,
      "reposts": 891,
      "likes": 4203
    }
  ]
}

### 6.3 GraphQL interface

```

Services may optionally expose a UADP-compliant GraphQL endpoint. This is recommended for services with complex, relational data models. The GraphQL interface gives the AI agent the ability to request exactly the fields it needs for a specific task, eliminating over-fetching.


The AI agent uses GraphQL when:

- The task requires data from multiple related entities in a single round trip
- Only a subset of fields is needed (e.g., just titles and dates, not full content)
- The agent needs to traverse relationships (e.g., posts and their top comments)

The agent uses the REST-style UADP+JSON endpoints when:

- Fetching a standard feed or list view
- The service does not support GraphQL
- Real-time or streaming data is needed

The agent's decision between GraphQL and REST is made automatically based on the task context and the service's autodiscovery manifest capabilities declaration. This decision is not exposed to the user.


### 6.4 CBOR binary option


For high-frequency, low-latency use cases (financial data, real-time feeds), UADP supports CBOR (RFC 7049) as an alternative wire format. CBOR is a binary encoding of the same semantic structure as UADP+JSON, reducing payload size by 40–60% with no loss of expressiveness. The agent negotiates format via the Accept header using the MIME type application/uadp+cbor.


## 7. Pagination Contract


### 7.1 Cursor-based pagination (required)


All UADP list endpoints MUST implement cursor-based pagination. Offset-based pagination (page=2&limit=20) is explicitly prohibited in UADP because it is incompatible with real-time feeds where the underlying data changes between requests.


A cursor is an opaque, base64url-encoded string that encodes the position in the result set. The service issues a cursor with each response. The agent uses the cursor to fetch the next or previous page. Cursors are short-lived (default TTL: 10 minutes) and single-use.

Pagination is movement *within* one collection. Movement *between* a service's collections — its pages, sections, related content — is **navigation**, declared in the manifest's `navigation` block and expressed on objects with `links[]` (UADP_Flexibility.md §18). The two never share a field: a cursor is never a link, and a link is never a cursor.


### 7.2 Agent-controlled depth


A key UADP principle is that the agent controls how deep it goes, not the service. The agent declares its intent in the request:

- fetch_hint: "summary" — return minimal fields only (for listing/browsing)
- fetch_hint: "full" — return complete item data (for reading/processing)
- fetch_hint: "ids_only" — return only IDs (for existence checks or prefetching)

This allows the agent to make intelligent decisions about what to fetch based on the user's current task, dramatically reducing unnecessary data transfer and token consumption.


### 7.3 Streaming support


For real-time endpoints (live feeds, financial tickers, notification streams), UADP supports Server-Sent Events (SSE) as a streaming transport. The agent opens a persistent connection and receives incremental UADP+JSON objects as they are produced. The agent is responsible for managing the stream lifecycle and notifying the user of new items based on relevance scoring.


## 8. Agentic Browser Architecture


### 8.1 Foundation: Chromium


The UADP Agentic Browser is built as a fork of the Chromium open-source project. Chromium provides: a battle-tested HTML rendering engine (for legacy web compatibility), V8 JavaScript engine, WebAuthn implementation, and a well-understood security sandbox model.


The UADP layer is implemented as a privileged browser process that sits between the user and the network layer. When a service has a UADP manifest, the browser routes data requests through the UADP stack. When no manifest exists, the browser falls back to standard web rendering (scraping compatibility mode).


### 8.2 Process model


| Process | Responsibility |
| --- | --- |
| UADP Shell | Main UI process — the AI agent interface, chat, command input |
| Identity Broker | Manages passkeys, issues and signs UADP tokens, never exposes private keys |
| Data Orchestrator | Routes requests to native UADP or scraping layer, normalizes responses |
| Render Engine | Takes UADP+JSON and renders user-configured UI components |
| Scraping Adapter | Chromium headless + extraction rules for non-UADP services (pre-adoption phase) |
| AI Agent Runtime | LLM inference layer — interprets user intent, calls endpoints, composes responses |


### 8.3 The scraping compatibility layer


During the pre-adoption phase, the Scraping Adapter provides UADP-compatible responses for services that have not yet implemented native endpoints. The adapter:

- Maintains a registry of extraction rules per service (similar to uBlock Origin's filter lists)
- Extracts structured data from rendered HTML and normalizes it to UADP schema types
- Operates in a sandboxed Chromium headless instance with no user-facing rendering
- Automatically deactivates when the service publishes a native UADP manifest

The scraping layer is explicitly temporary and transitional. It exists to prove the UADP model works end-to-end before services adopt the native protocol. The architecture is designed so that switching from scraped to native requires zero changes to the agent or render layer.

The transformation half of this layer — HTML in, typed UADP out — is `crates/prism`. It reads what a page already publishes about itself (schema.org JSON-LD, OpenGraph) before it reads the page's shape, and never a model first; and every object it produces carries `derived` (`UADP_Flexibility.md` §24), so that a transformation can never pass as a publication. The fetch half stays where fetching already is (`fetch_url`, with its SSRF guard). Per-service extraction rules, when they exist, are the `structure` rung with a signal naming the rule set.


### 8.4 User interface model


The Agentic Browser has no fixed UI for any specific service. The interface is generated at runtime by the AI agent based on: the user's configured preferences, the data returned by the service, and the context of the current task.


The user configures their environment via natural language in the agent interface:

- "Show me a two-column layout with Twitter on the left and news on the right"
- "Read me the top 5 headlines from my news sources when I open the browser"
- "When I'm on my phone, summarize my feed instead of showing full posts"

These preferences are stored as user profile data and applied by the Render Engine when constructing views.


## 9. Adoption Roadmap


### Phase 1 — Demo (0–6 months)

- Build Agentic Browser prototype on Electron or Chromium fork
- Implement Identity Broker with WebAuthn passkey support
- Build scraping adapters for: Twitter, Amazon, YouTube, 1–2 banks
- Implement UADP+JSON normalization layer
- Ship demo video and working prototype to early adopters

### Phase 2 — Protocol definition (3–9 months)

- Publish UADP specification v1.0 as open document
- Launch schema.uadp.org with initial type registry
- Recruit 2–5 early adopter services to implement native endpoints
- Submit /.well-known/uadp.json URI to IANA well-known registry
- Open-source the reference implementation (Identity Broker + Agentic Browser)

### Phase 3 — Standardization (9–24 months)

- Submit Internet-Draft to IETF for RFC track consideration
- Present to W3C Web Platform Working Group
- Build developer SDK for major platforms (Node.js, Python, Go)
- Launch UADP certification program for compliant services

### Phase 4 — Ecosystem (24+ months)

- UADP supported by major cloud providers as first-class auth primitive
- Mobile OS integration: UADP Identity Broker as system service on iOS / Android
- Enterprise adoption: UADP replaces SSO in corporate environments
- AI agent marketplace built on UADP-verified service connectors

## 10. Security Considerations


### 10.1 Threat model


UADP is designed against the following threat classes:

- Server compromise: Mitigated — no user secrets stored server-side. Only public keys registered.
- Token theft: Mitigated — tokens are short-lived, domain-bound, and require hardware to generate.
- Phishing: Structurally impossible — WebAuthn origin binding prevents cross-domain token reuse.
- Agent prompt injection: The Data Orchestrator sanitizes all service responses before passing to the AI agent. Structured UADP+JSON has no executable surface.
- Scope creep: The Identity Broker enforces scope boundaries. A token for feed:read cannot be used to access dm:read.
- Replay attacks: Nonce in every token, single-use, short TTL.

### 10.2 Privacy architecture


UADP is designed for user data sovereignty:

- The Identity Broker runs locally on the user's device. No UADP infrastructure operator has access to user credentials.
- The agent's interaction history is stored locally by default. Cloud sync is opt-in and end-to-end encrypted.
- Services receive only the scopes they were granted. The agent does not reveal to Service A what data was fetched from Service B.

## 11. Open Questions & Future Work

- Monetization model: How do services monetize users who access data via UADP without seeing ads? Possible models: micropayments per request, UADP subscription tier, data portability as a competitive advantage.
- Write operations: The current spec focuses on read access. A full write model (posting, transactions) requires additional safety mechanisms and user confirmation flows.
- Regulatory alignment: GDPR Article 20 (data portability) and the EU Data Act create legal momentum for UADP-style access. Alignment with these frameworks should be explored.
- Decentralized identity: Integration with DID (Decentralized Identifiers, W3C spec) as an alternative to the central user hash model.
- LLM model selection: The Agentic Browser should support multiple AI backends. The agent selection API needs to be specified.

## Appendix A: Comparison with Related Work


| Protocol / System | Relation to UADP |
| --- | --- |
| OAuth 2.0 / OIDC | UADP replaces OAuth for data access. Auth model incompatible — UADP is hardware-anchored, not server-issued. |
| RSS / Atom | UADP is spiritual successor to RSS for structured content. Adds auth, schemas, GraphQL, and AI-native formatting. |
| GraphQL | UADP optionally uses GraphQL as a query layer. Not a replacement — GraphQL needs UADP's auth and discovery model. |
| ActivityPub | Federation model — different problem space. UADP addresses user data access, not service-to-service federation. |
| WebAuthn / FIDO2 | UADP builds on top of WebAuthn. WebAuthn is the auth primitive; UADP is the data access protocol. |
| MCP (Anthropic) | MCP connects AI agents to tools via typed schemas. UADP is the internet-scale equivalent for user data. |


## Appendix B: Glossary


| CBOR | Concise Binary Object Representation — RFC 7049 binary data format |
| --- | --- |


| Cursor | Opaque pagination token encoding position in a result set |
| --- | --- |


| FIDO2 | Fast IDentity Online 2 — open standard for hardware-backed authentication |
| --- | --- |


| GraphQL | Query language for APIs enabling precise, relational data fetching |
| --- | --- |


| Passkey | A WebAuthn credential backed by device hardware — the UADP identity anchor |
| --- | --- |


| Scope | A named permission defining what data an agent may access |
| --- | --- |


| Secure Enclave | Apple's dedicated security chip for cryptographic key storage |
| --- | --- |


| SSE | Server-Sent Events — HTTP streaming protocol for real-time data |
| --- | --- |


| TPM | Trusted Platform Module — hardware security chip in Windows/Linux devices |
| --- | --- |


| UADP Token | A signed, hardware-attested assertion used to authenticate data requests |
| --- | --- |


| WebAuthn | W3C Web Authentication API — the standard UADP uses for passkey operations |
| --- | --- |


| Well-known URI | Standardized path prefix (/.well-known/) for service metadata, per RFC 8615 |
| --- | --- |


— End of document —
