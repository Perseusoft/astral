//! AstralMind — UADP Discovery Engine + smart intent routing + LLM for conversation.
//!
//! Instead of hardcoded service mappings, Astral discovers UADP-compatible services
//! by probing `/.well-known/uadp.json` manifests. Any domain that publishes a valid
//! UADP manifest becomes a first-class data source — just like RSS readers discovered feeds.

use std::sync::Arc;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tauri::Emitter;
use crate::sentinel::SentinelClient;
use llm_client::{LlmClient, LlmError, Provider};
use uadp_client::{EndpointPath, LangTag, LanguageOutcome, Languages};
use super::agent_error::AgentError;
use super::connectors;
use super::language::ReplyLanguage;
use super::MindError;

// ─── Astral gateway (free metered tier) ─────────────────────────────────────

/// Public production gateway, used when `ASTRAL_GATEWAY_URL` is not set.
/// Not a secret — a public service endpoint, same pattern as the sentinel URL.
const DEFAULT_GATEWAY_URL: &str = "https://astral-gateway.perseusoft.tech";

/// Per-installation metering header. The value is a random UUID v4 from
/// `crate::device` — never a hardware identifier.
const DEVICE_ID_HEADER: &str = "X-Astral-Device-Id";

// ─── Configuration ──────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct MindConfig {
    pub llm_max_tokens: u32,
    pub llm_temperature: f32,
    pub context_max_tokens: usize,
    pub history_turns: usize,
    pub memory_max_entries: usize,
    pub memory_retrieval_top_k: usize,
}

impl MindConfig {
    pub fn from_env() -> Self {
        Self {
            llm_max_tokens: std::env::var("MIND_LLM_MAX_TOKENS")
                .ok().and_then(|v| v.parse().ok()).unwrap_or(4096),
            llm_temperature: std::env::var("MIND_LLM_TEMPERATURE")
                .ok().and_then(|v| v.parse().ok()).unwrap_or(0.7),
            context_max_tokens: 32768, history_turns: 20,
            memory_max_entries: 1000, memory_retrieval_top_k: 10,
        }
    }
}

// ─── UADP Service Registry ─────────────────────────────────────────────────

/// A UADP endpoint discovered from a service manifest.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct UadpEndpoint {
    /// Where on the service the endpoint lives. An [`EndpointPath`], not a
    /// `String`: this value came out of a document a remote host served, and it
    /// is about to become a URL requested with the user's bearer attached. A
    /// persisted registry entry whose path no longer passes is dropped with the
    /// rest of the file and the services are re-probed — cheaper than reviving
    /// a value that would not be accepted today.
    path: EndpointPath,
    method: String,
    description: String,
    supports_search: bool,
    /// Whether the manifest declares this endpoint as requiring auth
    /// (`UADP_Architecture.md` §5.1), as declared.
    ///
    /// It was being read off the wire and thrown away. Keeping it is what lets a
    /// connector menu offer a sign-in only where there is something to sign in
    /// to: measured against the live reference services, Nova declares twelve
    /// endpoints of which two want a token, and a service summarised as
    /// "requires sign-in" would be telling the user they cannot read a feed that
    /// is public.
    ///
    /// **A silent manifest means `false`, and that direction is a choice.** This
    /// flag is only ever used to *offer* a sign-in, never to withhold a request:
    /// nothing here refuses to call an endpoint because of it, so an
    /// under-claim costs a 401 the caller already handles, while an over-claim
    /// sends the user into an authentication flow for a service that has none
    /// and cannot complete it. Astral under-claims, the same way
    /// [`UadpServiceEntry::carries_demonstration_data`] only ever asserts the
    /// withholding direction.
    ///
    /// `serde(default)` because a registry persisted before this field existed
    /// must still load — a stale cache is a reason to re-probe, never a reason
    /// to lose every discovered service. The default a `bool` derives is
    /// `false`, which is the same reading as a silent manifest, so a restored
    /// entry says "not known to need auth" rather than inventing a requirement.
    #[serde(default)]
    auth_required: bool,
}

/// Preview field mapping from the manifest — how to extract compact previews.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
struct UadpPreviewFields {
    title: String,      // e.g. "$.title" or "$.author.name"
    snippet: String,    // e.g. "$.body" or "$.description"
    image: Option<String>,
    meta: Vec<String>,
}

/// Response schema from manifest — describes the shape of search responses.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
struct UadpResponseSchema {
    /// Keys that hold result arrays, e.g. ["items"] or ["tracks", "artists"]
    result_keys: Vec<String>,
    /// UADP types returned, e.g. ["uadp:post"] or ["uadp:track", "uadp:artist"]
    result_types: Vec<String>,
}

/// Search configuration from the manifest's `search` block.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct UadpSearch {
    /// Search endpoint path, e.g. "/uadp/v1/search". Same reasoning as
    /// [`UadpEndpoint::path`] — and this one is requested on every query.
    endpoint: EndpointPath,
    /// Query parameter name, e.g. "q"
    param: String,
    /// Semantic tags for cross-service relevance, e.g. ["video", "streaming", "tutorials"]
    domain_tags: Vec<String>,
    /// Base relevance weight (0.0–1.0) for cross-service ranking
    relevance_weight: f64,
    /// Response schema — what keys and types the search returns
    response_schema: Option<UadpResponseSchema>,
    /// Preview fields — how to extract compact previews for search results
    preview_fields: Option<UadpPreviewFields>,
}

/// A brand mark a manifest declares (§20.3), as declared — a path on the
/// service's own origin and the `hints_version` it belongs to.
///
/// Nothing in Rust ever fetches `path`. It exists to be handed to the gateway,
/// which fetches the mark on the same occasion it reads a manifest and serves
/// the bytes back from its own origin. A client that resolved this path itself
/// would report to the publisher that *this* device rendered *their* content,
/// on every paint — the objection that keeps remote fonts out of the renderer
/// and that removed `provider.logo_url` from the wire.
///
/// `hints_version` is the manifest's version (§2.3), read from `versioning`
/// and falling back to `ai_hints`, exactly as `mark-proxy.ts` reads it. It is
/// the cache key: a publisher who ships a new logo ships it under a new
/// version, and that is what makes Astral ask again.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct DeclaredMark {
    path: String,
    hints_version: String,
}

/// What the gateway said about one service's mark, for one `hints_version`.
///
/// `url` is `None` for every outcome that is not a URL — the gateway refused
/// the mark, answered something unusable, or could not be reached. All three
/// are cached, and the reason is the turn path: this lookup sits in front of
/// the user's reply, so "ask again next turn" would mean paying the timeout on
/// every turn for as long as the gateway is unreachable, which is precisely
/// when the user can least afford it. The cost is stated rather than hidden: a
/// mark lost to an outage or a slow first fetch stays lost until the
/// manifest's version moves or the app is restarted. What the user sees is the
/// monogram — a complete lockup, not an error state.
#[derive(Debug, Clone)]
struct ResolvedMark {
    hints_version: String,
    url: Option<String>,
}

/// What `POST /v1/mark/resolve` answers: a URL, or a reason it refused.
///
/// Both fields are optional because exactly one of them arrives, and a body
/// carrying neither is possible from a gateway older than this contract. Both
/// absent is read as "no mark", which is the safe reading — the client draws
/// its monogram.
#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
struct MarkResolveResponse {
    #[serde(default)]
    mark_url: Option<String>,
    #[serde(default)]
    refused: Option<String>,
}

/// A registered UADP service — discovered from `/.well-known/uadp.json`.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct UadpServiceEntry {
    /// Unique id: "nova", "pulse", or "youtube.com"
    id: String,
    /// Human name from manifest: "Nova Social", "YouTube"
    name: String,
    /// Base URL: "http://localhost:4001" or "https://api.youtube.com"
    base_url: String,
    /// Category from manifest: "media:video", "uadp:banking", etc.
    category: String,
    /// Endpoints from manifest
    endpoints: Vec<UadpEndpoint>,
    /// ai_hints + rendering hints (cached)
    hints: serde_json::Value,
    /// The manifest's `provider` block — the organisation that publishes the
    /// service — kept exactly as published: either `{ name, domain }` or a bare
    /// hostname string. The renderer needs it to name the publisher in Astral's
    /// own chrome, and only then will it let the service paint its panel
    /// surface (§17.8): a service that can both colour a surface and pick its
    /// type could otherwise make its panel indistinguishable from Astral's UI.
    ///
    /// Deliberately **not** called `provider`, in the struct or on the wire: in
    /// this file that word already means the LLM backend that answered a
    /// completion (`llm_client::Provider`), and in a gateway response body it
    /// names the model that served the turn. The two are unrelated — this one is
    /// a UADP publisher, and it crosses IPC as `publisher`, the key the gateway
    /// sends for the same thing.
    ///
    /// `None` means the manifest published nothing, and stays `None`: the panel
    /// then reads "unidentified source" and the surface is refused. That refusal
    /// is the incentive doing its job, so nothing here defaults or invents a
    /// publisher.
    ///
    /// `serde(default)` because a registry persisted before this field existed
    /// must still load — a stale cache is a reason to re-probe, never a reason
    /// to lose every discovered service.
    #[serde(default)]
    publisher: Option<serde_json::Value>,
    /// How this service authenticates, from the manifest's top-level `auth`
    /// block: one of `webauthn`, `oauth2`, `api_key`, `national_eid` or `none`.
    ///
    /// Only the type word is kept. It is the field that decides *where* a user
    /// is sent — a passkey prompt, a browser redirect, a key paste box — and
    /// sending them to the wrong one of those is worse than sending them
    /// nowhere, which is why it travels separately from the per-endpoint
    /// `auth_required` that only says whether anything is gated at all.
    ///
    /// `None` means the manifest declared no `auth` block, or declared a word
    /// this client does not know: both are "it did not say", per §23.7, and
    /// neither is read as "no auth needed" — `none` is a word a manifest has to
    /// say out loud, and Astral's own landing manifest does.
    ///
    /// Nothing else from the block is kept. `challenge_endpoint` is the obvious
    /// candidate and is deliberately left behind: nothing on this side starts a
    /// challenge yet, and a path persisted now would be a URL this process
    /// could later request on the strength of a cache rather than of a manifest
    /// it just read — the hazard [`UadpEndpoint::path`] exists to contain. It
    /// can be added the day something authenticates with it.
    ///
    /// `serde(default)` for the same reason as `publisher`: a registry
    /// persisted before this field existed must still load.
    #[serde(default)]
    auth_kind: Option<String>,
    /// Keywords for intent matching — derived from manifest category + key_concepts + name
    keywords: Vec<String>,
    /// Whether this is a local Cosmos service or an external domain
    source: ServiceSource,
    /// Search config from manifest — endpoint + param + domain_tags + weight
    search: Option<UadpSearch>,
    /// Content languages the service declares it can serve (§19.3), already
    /// validated. Empty means the manifest declares none — which is
    /// "unanswerable", not "English only".
    ///
    /// `serde(default)` because a registry persisted before this field existed
    /// must still load; a stale cache is a reason to re-probe, never a reason to
    /// lose every discovered service.
    #[serde(default)]
    languages: Vec<String>,
    /// The manifest's `navigation` block (§18.2) — the service's own map of
    /// itself — kept exactly as published, and the reason the menu in a panel
    /// can be the publisher's eleven named pages under two headings instead of
    /// ten slugs guessed from the `links` that ride on individual objects.
    ///
    /// Nothing here reads inside it. `packages/uadp-core` owns
    /// `NavigationSchema` and validates the block when it lands; a second copy
    /// of those rules in Rust would be free to drift from the first, and the
    /// half that drifts silently drops nodes a service legitimately declared.
    ///
    /// `None` means the manifest said nothing about navigation, and it crosses
    /// IPC as an *absent* key. The client distinguishes that from a service
    /// that declares an empty map, and a fabricated `{}` would destroy the
    /// distinction — so nothing is ever substituted.
    ///
    /// `serde(default)` for the same reason as `publisher`: a registry
    /// persisted before this field existed must still load.
    #[serde(default)]
    navigation: Option<serde_json::Value>,
    /// The manifest's `i18n` overlay (§19.4) — the publisher's own translations
    /// of the strings a *user* reads, node labels among them — verbatim.
    ///
    /// Not negotiated and not translated here: the manifest is one document
    /// (`ManifestCache::manifest_request` deliberately sends no
    /// `Accept-Language`), so the translated labels travel inside it. Astral
    /// translating a label itself would be the one thing §18.2 forbids doing
    /// unmarked.
    ///
    /// Crosses IPC as `i18n`, absent when the manifest carries no overlay.
    #[serde(default)]
    i18n: Option<serde_json::Value>,
    /// The brand mark the manifest declares (§20.3), *as declared*: a path on
    /// the publisher's origin, never a URL this process will request.
    ///
    /// Only the shape is judged here — a string, of a plausible length. Whether
    /// the path is same-origin, extensioned and climb-free, and whether what it
    /// serves is an image Astral will show, is the gateway's call and only the
    /// gateway's: it is the half that fetches, and it re-checks the path against
    /// §20.3 before it does. A second copy of those rules in Rust would be free
    /// to drift from the first, and the half that drifts refuses logos the spec
    /// allows.
    ///
    /// `None` means the manifest declared no mark, and that is the one case
    /// where no question is asked of the gateway at all.
    ///
    /// `serde(default)` for the same reason as `publisher`: a registry
    /// persisted before this field existed must still load.
    #[serde(default)]
    mark: Option<DeclaredMark>,
    // ── UADP v2.1 autodiscovery fields ──
    /// Content categories available (e.g. ["tech", "sports", "science"])
    content_taxonomy: Vec<String>,
    /// User intents this service can fulfill (e.g. {"read": ..., "watch": ...})
    intents: Vec<String>,
    /// Sample featured content for agent context
    featured: Vec<serde_json::Value>,
    /// Quality signals (data_source, verification, freshness)
    quality: Option<serde_json::Value>,
    /// Relationships to other services
    relationships: Vec<serde_json::Value>,
    /// Content stats (total_items, update_frequency)
    content_stats: Option<serde_json::Value>,
}

impl UadpServiceEntry {
    /// The declared content languages as validated tags, or `None` when the
    /// service declares none.
    ///
    /// `None` feeds straight into `uadp_client::classify`, which then never
    /// claims a language is unsupported on a manifest's silence.
    fn declared_languages(&self) -> Option<Vec<LangTag>> {
        let tags: Vec<LangTag> = self
            .languages
            .iter()
            .filter_map(|tag| LangTag::parse(tag).ok())
            .collect();
        (!tags.is_empty()).then_some(tags)
    }

    /// What this service says its own data *is*, read from `quality.data_fidelity`.
    ///
    /// `None` means the manifest did not say — either it has never heard of the
    /// field, or it used a word this client does not know. Both are the same
    /// answer and both are reported, per §23.7: an unknown word in a closed list
    /// is dropped and logged, and the service renders as one that declared
    /// nothing. It is **not** read as a claim either way.
    ///
    /// Nothing is parsed out at discovery time and nothing new is persisted: the
    /// whole `quality` block is already kept verbatim on the entry, so this is a
    /// read over a field a registry written before this change already contains.
    /// That is why no `serde(default)` and no cache migration ride along.
    fn declared_fidelity(&self) -> Option<DataFidelity> {
        let raw = self.quality.as_ref()?.get("data_fidelity")?.as_str()?;
        match DataFidelity::from_declaration(raw) {
            Some(fidelity) => Some(fidelity),
            None => {
                tracing::debug!(
                    "[registry] {} declared quality.data_fidelity '{}', which this client \
                     does not know — treating the service as having declared nothing",
                    self.id,
                    AstralMind::truncate_chars(raw, 32)
                );
                None
            }
        }
    }

    /// True when this service's data is demonstration data, so it must not be
    /// routed to outside Demo Mode.
    ///
    /// Two sources, and the order between them is the whole design.
    ///
    /// **The manifest wins.** A service that declares `quality.data_fidelity` is
    /// believed, in both directions. That is the only rule that keeps working for
    /// a service Astral did not write: a third party publishing synthetic data
    /// can say so and be withheld, and one of our own reference services that
    /// starts carrying real scraped content can say *that* and be routed to in
    /// real mode without a line of Rust changing. See [`DataFidelity`] for why
    /// the declaration lives in the manifest rather than in a list here.
    ///
    /// **Our own reference services are the fallback.** A [`ServiceSource::Cosmos`]
    /// entry that declares nothing is treated as demonstration data. This is not
    /// Astral asserting something about a stranger's service: `COSMOS_SERVICES` is
    /// a hardcoded list of Astral's own demo deployment, already in this file, and
    /// [`is_reserved_service_id`] already refuses to let anyone else claim those
    /// names. The fallback's authority stops exactly there — a
    /// [`ServiceSource::External`] service that declares nothing is routed to in
    /// both modes, because we have no standing to call a stranger's data fake.
    ///
    /// **The fallback only ever asserts "demonstration", never "live".** Which
    /// direction an unprovable guess fails in matters: withholding a service that
    /// turned out to be real costs the user one sentence telling them to connect an
    /// account, while routing to a service we assumed was real and that is serving
    /// lorem ipsum presents filler to someone who has explicitly asked for only
    /// their own data. The first is a disappointment; the second is a lie. So
    /// Astral under-claims, and the remedy for a reference service with real
    /// content is one field in the manifest of the service that actually knows.
    fn carries_demonstration_data(&self) -> bool {
        match self.declared_fidelity() {
            Some(fidelity) => fidelity == DataFidelity::Synthetic,
            None => self.source == ServiceSource::Cosmos,
        }
    }

    /// Whether this turn may route to this service at all.
    ///
    /// Demo Mode on is unconditional: every reachable service is routable, which
    /// is today's behaviour exactly and the reason the default has to stay on.
    fn is_routable(&self, demo_mode: bool) -> bool {
        demo_mode || !self.carries_demonstration_data()
    }

    /// This entry as the connector menu reads it (see [`connectors`]).
    ///
    /// A projection and a narrowing: `search`, `keywords`, `hints`, `featured`,
    /// `intents`, `quality` and the rest stay on this side, because a menu that
    /// lists connectors has no use for them and every field that crosses IPC is
    /// a field a frontend can come to depend on. What does cross is what the
    /// menu is for — who publishes this, where it is, whether anything behind
    /// it is gated, and how it authenticates if it said.
    ///
    /// `publisher` is cloned rather than borrowed because the registry lock is
    /// released before this value is serialised; holding the read guard across
    /// the IPC boundary would park every turn's discovery behind the menu.
    ///
    /// [`connectors`]: super::connectors
    fn as_connector(&self) -> connectors::ConnectorService {
        connectors::ConnectorService {
            id: self.id.clone(),
            name: self.name.clone(),
            base_url: self.base_url.clone(),
            category: self.category.clone(),
            publisher: self.publisher.clone(),
            source: match self.source {
                ServiceSource::Cosmos => connectors::ConnectorSource::Cosmos,
                ServiceSource::External => connectors::ConnectorSource::External,
            },
            // Any single gated endpoint makes the service one the user can sign
            // in to. Not all of them, and not the default endpoint: a service
            // whose feed is public and whose "post" is not is still a connector
            // with a sign-in, and that is the common shape among the reference
            // services.
            needs_auth: self.endpoints.iter().any(|ep| ep.auth_required),
            auth_kind: self.auth_kind.clone(),
            demo_only: self.carries_demonstration_data(),
            endpoints: self
                .endpoints
                .iter()
                .map(|ep| connectors::ConnectorEndpoint {
                    path: ep.path.as_str().to_string(),
                    method: ep.method.clone(),
                    description: ep.description.clone(),
                    supports_search: ep.supports_search,
                    auth_required: ep.auth_required,
                })
                .collect(),
        }
    }
}

/// What a service says its content actually is, as declared in its manifest's
/// `quality` block under `data_fidelity`.
///
/// ## Why the service declares this and Astral does not decide it
///
/// Demo Mode has to answer one question about every service: is this data the
/// user's, or is it an exhibit? Three ways to answer it were available and only
/// one of them survives contact with a service Astral did not write.
///
/// - **A list in Rust.** Quick, and wrong in the way that matters: it is Astral
///   asserting a fact about somebody else's deployment, from a binary that ships
///   quarterly, about content that changes daily. It also has nothing to say the
///   moment a third party publishes a UADP manifest, which is the case the
///   protocol exists for. [`UadpServiceEntry::carries_demonstration_data`] keeps a
///   deliberately narrow residue of this — our own reference ids, which are
///   already hardcoded in this file and already reserved to us — and nothing
///   wider.
/// - **Inferring it from the content.** Not available: nothing in a manifest says
///   whether the last scrape ran, and a client that fetched the data to find out
///   would have to fetch before it could decide whether to fetch.
/// - **The service declaring it.** What this is. The publisher is the only party
///   that knows whether its scraper ran, it can say so per release in the
///   document it already publishes, and a client that has never heard of the
///   field is unaffected (§23: unknown keys are dropped and reported).
///
/// It is declared inside `quality` rather than at the top level because `quality`
/// is already the block for exactly this class of statement — it carries
/// `data_source`, `verification` and `content_freshness` today — and is already
/// kept verbatim on the registry entry, so reading one more field from it costs
/// no new persisted state and no cache migration.
///
/// ## The vocabulary, and what the demo universe has to publish
///
/// Two words, because the question is binary and a third ("mixed") would be a
/// claim no client could act on — a service whose feed is half real cannot be
/// half-routed to.
///
/// What is NOT here is a `source` word. `quality.data_source` already says
/// *whose* data it is (`first-party`, and the landing manifest publishes exactly
/// that); this says whether that data is real. They are different questions and
/// a service answers both.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DataFidelity {
    /// Real content about the real world — scraped, user-owned or published for
    /// real. Routable in both modes.
    ///
    /// The word the demo universe's news service needs: its scraper runs daily
    /// and its articles are real, so it is the one reference service that should
    /// survive with Demo Mode off, and the only honest way for Astral to know
    /// that is for the service to say it.
    Live,
    /// Demonstration content: generated, placeholder, or an account that belongs
    /// to nobody. Withheld when Demo Mode is off.
    Synthetic,
}

impl DataFidelity {
    /// Read a declared word, or `None` for one this client does not know.
    ///
    /// Case- and whitespace-insensitive because this is a word out of a remote
    /// document, and `"Synthetic"` means what `"synthetic"` means. Anything else
    /// is not guessed at: see §23.7 — an unknown word in a closed list is dropped
    /// and reported, and the publisher is treated as having said nothing, which is
    /// the one reading that cannot invent a claim on their behalf.
    fn from_declaration(word: &str) -> Option<Self> {
        match word.trim().to_ascii_lowercase().as_str() {
            "live" => Some(Self::Live),
            "synthetic" => Some(Self::Synthetic),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
enum ServiceSource {
    /// Local Cosmos simulation service
    Cosmos,
    /// External UADP-compatible domain
    External,
}

/// The live service registry — replaces hardcoded COSMOS + SERVICE_KEYWORDS.
#[derive(Debug, Default, serde::Serialize, serde::Deserialize)]
struct ServiceRegistry {
    services: HashMap<String, UadpServiceEntry>,
}

/// What `uadp_registry.json` holds.
///
/// A separate type from the live [`ServiceRegistry`] because the file needs one
/// thing the in-memory copy has no use for: when it was written. Reference
/// manifests are cached now, and a cache with no age is a cache that can never
/// be refused.
///
/// Wire-compatible in both directions with the shape that shipped. A file
/// written before this type existed is just `{"services":{…}}`, which still
/// deserializes — `cached_at` defaults to `None` — and an older binary reading
/// a file written by this one ignores the extra key. Nothing has to be migrated.
#[derive(Debug, Default, serde::Serialize, serde::Deserialize)]
struct PersistedRegistry {
    services: HashMap<String, UadpServiceEntry>,
    /// Unix seconds at which Astral last confirmed a manifest in this file.
    ///
    /// One stamp for the whole file rather than one per entry: the only
    /// question it has to answer is "is this cache too old to route against",
    /// and the round that writes it reached the host, so every reference entry
    /// in it is from that round or was re-read since. The imprecision is that a
    /// single forced refresh re-stamps entries it did not re-read; that buys a
    /// few days of extra life for a manifest in the worst case, and costs a
    /// field on every entry to avoid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cached_at: Option<u64>,
}

#[allow(dead_code)]
impl ServiceRegistry {
    /// Find services whose keywords match the user input (word-boundary matching).
    fn match_services(&self, input: &str) -> Vec<&UadpServiceEntry> {
        // Split input into words for exact word matching (not substring)
        let input_words: Vec<String> = input.to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.len() > 1)
            .map(String::from)
            .collect();

        let mut found = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for svc in self.services.values() {
            for kw in &svc.keywords {
                // Match if any input word equals the keyword
                // or if the keyword is contained as a full word in the input
                let matched = input_words.iter().any(|w| w == kw || w.starts_with(kw.as_str()));
                if matched && !seen.contains(&svc.id) {
                    tracing::debug!("[registry] keyword '{}' → {} ({})", kw, svc.id, svc.base_url);
                    found.push(svc);
                    seen.insert(svc.id.clone());
                    break;
                }
            }
        }

        found
    }

    /// Get the best search endpoint for a service.
    fn search_endpoint(svc: &UadpServiceEntry) -> Option<&UadpEndpoint> {
        svc.endpoints.iter().find(|e| e.supports_search)
    }

    /// Get the best feed/list endpoint for a service.
    fn feed_endpoint(svc: &UadpServiceEntry) -> Option<&UadpEndpoint> {
        svc.endpoints.iter().find(|e| {
            let p = e.path.as_str().to_lowercase();
            p.contains("feed") || p.contains("recent") || p.contains("trending")
                || p.contains("account") || p.contains("inbox")
        })
    }

    /// Get the default endpoint (first one, or search, or feed).
    fn default_endpoint(svc: &UadpServiceEntry) -> &str {
        Self::search_endpoint(svc)
            .or_else(|| Self::feed_endpoint(svc))
            .or_else(|| svc.endpoints.first())
            .map(|e| e.path.as_str())
            .unwrap_or("/uadp/v1/feed")
    }
}

// ─── UADP service bootstrap ─────────────────────────────────────────────────

/// Known UADP services. In dev mode, connects to localhost ports.
/// In production, connects to UADP_BASE_URL (e.g. https://uadp.perseusoft.tech).
const COSMOS_SERVICES: &[(&str, u16)] = &[
    ("nova", 4001), ("pulse", 4002), ("orbit", 4003), ("zinc", 4004),
    ("market", 4005), ("stream", 4006), ("echo", 4007), ("herald", 4008),
    ("lyra", 4009), ("vortex", 4010), ("beacon", 4011), ("compass", 4012),
    ("flame", 4013), ("atlas", 4014),
];

/// How long a single manifest probe may take before the service counts as
/// unreachable.
///
/// Explicit rather than inherited from the shared client's 30 s, and both bounds
/// are real. Too short and a cold host — TLS handshake plus a process that has
/// not served a request in an hour — loses all fourteen reference services at
/// once, which is the failure this module shipped with. Too long and the first
/// question of the session is held for half a minute behind a host that is never
/// going to answer, because discovery sits on the turn's critical path.
///
/// Three seconds: discovery now runs in the background from startup and turns
/// are served from the cached registry meanwhile, so a slow host costs no one a
/// wait, and a round that reached nothing is retried on a later turn instead of
/// latching for the life of the process.
const MANIFEST_PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// How long to wait before probing again after a round where nothing answered,
/// indexed by consecutive failed rounds. The last entry is the ceiling.
///
/// Rounds are driven by turns, not by a timer, so this is a floor on retry cost
/// rather than a schedule — nothing is probed unless the user asks something.
/// The first two entries are zero on purpose: someone who has just been told
/// Astral could not reach anything and types again is asking us to try again,
/// and making them wait would be answering a question they did not ask. From
/// there it backs off, so a host that has been down for a while is not probed
/// fourteen times per message.
const DISCOVERY_RETRY_BACKOFF: &[Duration] = &[
    Duration::ZERO,
    Duration::ZERO,
    Duration::from_secs(5),
    Duration::from_secs(15),
    Duration::from_secs(60),
];

/// How long a cached reference manifest may still be routed against.
///
/// A fortnight-old contract is worse than an honest "nothing is reachable", and
/// a week is comfortably longer than any outage a user would wait out without
/// relaunching.
const CACHED_MANIFEST_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// Astral's own landing page, which publishes a UADP manifest describing the
/// product: what Astral is, how UADP works, what Astral can do and where to
/// download it. It is a separate origin from `UADP_BASE_URL`, so it is probed
/// by absolute URL rather than through `service_base_url`.
const ASTRAL_LANDING_URL: &str = "https://astrallab.dev";

/// External UADP origins probed on every startup so the router has a catalog
/// entry for them with no user action.
///
/// `ASTRAL_LANDING_URL` overrides the landing origin, which is what you want
/// when running the Astro dev server (`http://localhost:4321`).
fn bootstrap_origins() -> Vec<String> {
    let landing = std::env::var("ASTRAL_LANDING_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| ASTRAL_LANDING_URL.to_string());

    vec![landing]
}

/// Slugify a domain or URL into a registry id, e.g.
/// `https://astrallab.dev/` → `astrallab-dev`.
///
/// Derived locally from the hostname, so it is always safe to use as a key.
fn domain_slug(domain: &str) -> String {
    domain
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .replace(['.', '/', ':'], "-")
        .to_lowercase()
}

/// The id Astral's own landing page registers under.
const ASTRAL_SERVICE_ID: &str = "astral";

/// Hostname slugs the landing page may have been persisted under: the current
/// domain and the one it was served from before v0.2.6.
fn is_legacy_landing_slug(id: &str) -> bool {
    matches!(id, "astral-perseusoft-tech" | "astrallab-dev")
}

/// True if `id` is one of the reference service ids bootstrapped under
/// `UADP_BASE_URL`. Those names are reserved: an external domain must not be
/// able to claim them.
fn is_reserved_service_id(id: &str) -> bool {
    COSMOS_SERVICES.iter().any(|&(cosmos_id, _)| cosmos_id == id)
}

/// Resolve the registry id for an externally discovered service.
///
/// The manifest's own `service_id` wins when it is usable. That is the correct
/// reading of the protocol — the id a service publishes is the id agents are
/// meant to address it by — and it is what makes Astral's landing page
/// register as `astral` rather than as the `astrallab-dev` its hostname
/// would slugify to (or the `astral-perseusoft-tech` of the old domain, which
/// older installs may have persisted).
///
/// A manifest is remote input, so a declared id is only honoured when it is a
/// plain ASCII slug and does not squat a reserved reference id: otherwise any
/// domain could publish `"service_id": "orbit"` and quietly take over every
/// banking query. Rejected ids fall back to the locally derived hostname slug.
fn resolve_external_service_id(manifest: &serde_json::Value, fallback_slug: &str) -> String {
    let declared = manifest
        .get("service_id")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .trim()
        .to_lowercase();

    let is_safe_slug = !declared.is_empty()
        && declared.len() <= 64
        && declared.starts_with(|c: char| c.is_ascii_alphanumeric())
        && declared
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');

    if is_safe_slug && !is_reserved_service_id(&declared) {
        return declared;
    }

    if !declared.is_empty() {
        tracing::debug!(
            "[discovery] ignoring declared service_id '{}' — registering as '{}'",
            declared, fallback_slug
        );
    }

    fallback_slug.to_string()
}

/// Where the reference UADP services live when nothing says otherwise.
///
/// Baked in per profile, the same way `main.rs` bakes the sentinel's. This is
/// the field that was missing, and the bug it caused was total rather than
/// partial: `UADP_BASE_URL` is set by the `.env` files `main.rs` loads, none of
/// which ships inside an installed bundle, so a release build fell through to
/// `http://localhost:4001`–`4014` and every one of the fourteen reference
/// services was unreachable. What survived was the single origin that is probed
/// by absolute URL — Astral's own landing page — so the catalog held one
/// service and every question, whatever it was about, was routed to the
/// marketing copy. The user saw "1 service · 140 results" and a confident
/// answer about videos that had been assembled out of the landing page.
///
/// A debug build still defaults to the local cosmos ports: that is what
/// `pnpm uadp:dev` serves and what the unit tests below assume.
const DEFAULT_UADP_BASE_URL: Option<&str> =
    if cfg!(debug_assertions) { None } else { Some("https://uadp.perseusoft.tech") };

/// Returns the base URL for a service.
///
/// `UADP_BASE_URL` wins, so a self-hosted deployment or a dev session pointed at
/// a staging host still overrides everything. Absent, a release build uses
/// [`DEFAULT_UADP_BASE_URL`] and a debug build the local cosmos port.
///
/// `pub(crate)` so `execution::executor` calls this one instead of keeping its
/// own copy: it had the identical fallback, and a dormant path revived with the
/// identical hole is how a fixed bug comes back.
pub(crate) fn service_base_url(id: &str, port: u16) -> String {
    let configured = std::env::var("UADP_BASE_URL")
        .ok()
        .map(|base| base.trim().trim_end_matches('/').to_string())
        .filter(|base| !base.is_empty())
        .or_else(|| DEFAULT_UADP_BASE_URL.map(str::to_owned));

    join_service_base(configured.as_deref(), id, port)
}

/// The URL-building half of [`service_base_url`], with the environment already
/// read.
///
/// Split out so it can be asserted on. `UADP_BASE_URL` is process-wide, so a
/// test that sets it races every other test in this binary — including the ones
/// that assert what happens when it is unset, where a lost race sends a unit
/// test at the production host. Passing the resolved value in costs nothing and
/// makes the branch testable without that.
fn join_service_base(base: Option<&str>, id: &str, port: u16) -> String {
    match base {
        // Production: https://uadp.perseusoft.tech/nova
        Some(base) => format!("{base}/{id}"),
        // Dev: http://localhost:4001
        None => format!("http://localhost:{port}"),
    }
}

/// Extract keywords from a UADP category string.
/// Splits on ":" and non-alphanumeric chars, e.g. "uadp:reading_social" → ["reading", "social"]
fn category_to_keywords(category: &str) -> Vec<String> {
    category.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() > 2)
        .map(|w| w.to_lowercase())
        .collect()
}

// ─── AstralMind ─────────────────────────────────────────────────────────────

/// UADP authentication state.
///
/// NOTE: `session_secret` is a plaintext bearer shared-secret returned by the
/// UADP dev server's `/auth/register` endpoint. This is **NOT** a WebAuthn
/// passkey — despite the server calling it "passkey" in its JSON, it is a
/// symmetric string used only to obtain a short-lived token. Do not expose
/// this name in UI or logs as "passkey".
///
/// TODO: replace with `crates/identity-broker` for real WebAuthn-backed
/// passkey attestation + signing. Until then, treat this struct as a dev
/// convenience and keep it out of any production binary.
#[derive(Debug, Clone, Default)]
struct UadpAuth {
    email: String,
    /// Plaintext shared-secret issued by the UADP dev server. Not a passkey.
    session_secret: String,
    token: String,
    expires_at: u64,
    /// When the last authentication attempt failed. While it is recent no new
    /// attempt is made, so a dead auth server costs one round trip per
    /// [`AUTH_NEGATIVE_CACHE`] instead of one per call.
    failed_at: Option<Instant>,
    /// The base URL that answered 404/405 to register, and when. Only that
    /// base is skipped, and only for [`NO_AUTH_ROUTE_TTL`]; a different base
    /// (discovery finished) or `force_reauth` clears it (#189).
    no_auth_route: Option<(String, Instant)>,
}

/// How long a base URL that answered 404/405 to register is skipped.
const NO_AUTH_ROUTE_TTL: Duration = Duration::from_secs(15 * 60);

/// Whether registering against `base` is skipped because that same base
/// recently answered "no auth route".
fn no_auth_route_applies(mark: &Option<(String, Instant)>, base: &str, now: Instant) -> bool {
    mark.as_ref()
        .is_some_and(|(b, at)| b == base && now.saturating_duration_since(*at) < NO_AUTH_ROUTE_TTL)
}

/// Whether a register response status means "this host has no auth at all"
/// (no such route) rather than a transient failure worth retrying.
fn register_means_no_auth(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 404 | 405)
}

/// How long a failed authentication attempt is remembered before another one is
/// made.
const AUTH_NEGATIVE_CACHE: Duration = Duration::from_secs(30);

/// How long a cache-loaded registry is routed against without a network round
/// in the turn's critical path. The startup task refreshes it in the
/// background; this only bounds how long a turn trusts the cache when that
/// refresh has not completed.
const REGISTRY_FRESH_FOR: Duration = Duration::from_secs(15 * 60);

/// The `Authorization` value a request to a service of `source` may carry.
///
/// The UADP session token is issued by the reference deployment and is only
/// ever meant for it. A service found on the open web gets no credential, and
/// neither does a request made before a token exists.
///
/// `source` alone is not enough: `load_registry` restores it from the on-disk
/// cache, which is a file any process of the user can write. So the service's
/// `base_url` must also equal the reference target Astral derived for that
/// service id this run (`reference` is [`AstralMind::reference_targets`]).
fn bearer_for(svc: &UadpServiceEntry, reference: &[(String, String)], token: &str) -> Option<String> {
    let same = |a: &str, b: &str| a.trim_end_matches('/') == b.trim_end_matches('/');
    let is_reference = reference.iter().any(|(id, base)| *id == svc.id && same(base, &svc.base_url));
    (svc.source == ServiceSource::Cosmos && is_reference && !token.is_empty()).then(|| format!("Bearer {token}"))
}

/// What discovery has concluded so far this run.
///
/// This was a `bool`, and a `bool` could only say "a round has happened". The
/// round that happens while the host is stalling reaches nothing, so the latch
/// fired on a failure: the registry stayed empty, every later message was
/// classified as conversation, and Astral spent the rest of the process being a
/// chatbot. One bad minute at launch cost the whole session, silently.
#[derive(Debug, Default)]
struct DiscoveryState {
    /// Set once a round actually reached a service.
    ///
    /// Measured by what the probes returned, never by the size of the registry.
    /// The registry can be non-empty from the on-disk cache alone, and settling
    /// on that would mean a cold start never went to the network at all.
    settled: bool,
    /// Whether the on-disk cache has been read into the registry. Once, not
    /// once per retry — a retry is about the network, not the disk.
    cache_loaded: bool,
    /// Consecutive rounds that reached nothing.
    failures: usize,
    /// When the last round that reached nothing finished.
    last_failure: Option<Instant>,
}

impl DiscoveryState {
    /// Whether enough time has passed since the last empty round to try again.
    fn may_retry(&self) -> bool {
        let Some(last) = self.last_failure else {
            return true;
        };
        let step = self.failures.min(DISCOVERY_RETRY_BACKOFF.len() - 1);
        last.elapsed() >= DISCOVERY_RETRY_BACKOFF[step]
    }
}

/// Where a discovery round looks, in a test.
///
/// Same reasoning as [`AstralMind::gateway_override`]: `UADP_BASE_URL` and
/// `ASTRAL_LANDING_URL` are process-wide, so a test that sets them races every
/// other test in the binary — including the ones that assert what happens when
/// they are unset, where a lost race would send a unit test at production.
#[cfg(test)]
#[derive(Debug, Clone, Default)]
struct DiscoveryTargets {
    /// The reference services to probe, as `(registry id, base url)`.
    reference: Vec<(String, String)>,
    /// The external origins to probe, replacing [`bootstrap_origins`].
    bootstrap: Vec<String>,
}

/// The LLM's decision about how to handle a user message.
#[derive(Debug, Default)]
struct LlmPlan {
    /// True if this is a greeting/question/chat — no data needed.
    is_conversation: bool,
    /// Service IDs to query (e.g. ["stream", "market"]).
    services: Vec<String>,
    /// Clean search query extracted from the user message (e.g. "macbook pro").
    query: String,
    /// Token usage from the planning call — accumulated into final response usage.
    plan_usage: Option<serde_json::Value>,
}

/// What a turn resolved to, once discovery has had its say.
///
/// This type exists because states that mean opposite things kept sharing a
/// representation, and every time they did the user got a chat reply to a data
/// question.
///
/// First it was the empty catalog: an outage and a greeting both came out of the
/// router as `LlmPlan { is_conversation: true }`, so a user whose network had
/// eaten every manifest probe got a cheerful "I can help you find news…" with
/// nothing anywhere to say that Astral had not reached a single service.
///
/// Then it was the routing miss, which survived that fix. The router answered
/// `{"conversation":false,"services":["videos"],…}` — it knew the message was not
/// small talk, and it named an id the registry does not have. The lookup dropped
/// it, the service list came back empty, and `process` read an empty list as "no
/// service matched" and answered as conversation. A failed lookup is not a
/// conversational turn, so it is no longer allowed to arrive as one: resolution
/// happens here, where its failure has a name of its own.
#[derive(Debug)]
enum TurnRoute {
    /// The catalog is empty: discovery reached nothing and no cache rescued it.
    /// Not small talk, and not the user's fault — they are owed that sentence.
    NothingReachable,
    /// The router read the message as a greeting or small talk.
    SmallTalk,
    /// The message was a real question and nothing in the catalog can serve it:
    /// the ids the router named are not in the registry, keyword matching found
    /// nothing either, and no service offers a search endpoint to try blind.
    ///
    /// The honest end of a turn, and a rare one — it takes a populated catalog
    /// that covers none of what was asked. It is still not conversation.
    NothingCanServe,
    /// Demo Mode is off and the services that could have served this turn are the
    /// ones it withholds: they declare demonstration data, so they were never in
    /// the catalog the router saw.
    ///
    /// Separated from [`Self::NothingCanServe`] because the two differ in the only
    /// thing a user can act on. That one means Astral holds no service for the
    /// subject; this one means it holds one and is not using it, by the user's own
    /// setting. Collapsing them would answer "where is my bank balance?" with
    /// "Astral has no banking service", which is both false and a dead end.
    ///
    /// Unreachable with Demo Mode on, by construction: nothing is withheld then,
    /// so nothing can be withheld *as the reason*.
    NoConnectedAccount,
    /// Query these services with this query.
    ///
    /// Every id in `services` was present in the registry when this was built.
    /// That is the invariant the miss above exists to protect: a list that
    /// resolves to nothing must never leave this type as `Data`.
    Data {
        services: Vec<String>,
        query: String,
        plan_usage: Option<serde_json::Value>,
    },
}

/// What a web-mode turn got back, once the gateway had run the search.
///
/// Built from `POST /v1/chat`'s answer (`agent/agent.ts`'s `AgentResponse`) and
/// nothing else. The two fields that matter are separate on purpose: `results`
/// is what was found and `text` is what was said about it, and the whole bug this
/// type exists to end was the second arriving without the first.
#[derive(Debug, Default, PartialEq, Eq)]
struct WebAnswer {
    /// The model's prose. May be empty — the panels are the answer, the prose is
    /// the gloss on it.
    text: String,
    /// The `uadp:web_result` objects the gateway's DuckDuckGo executor produced,
    /// passed through as they arrived rather than rebuilt here.
    results: Vec<serde_json::Value>,
    /// Whether a web search actually ran this turn. `false` with an empty
    /// `results` means the model answered without searching; `true` with an empty
    /// `results` means it searched and the web had nothing. Those are different
    /// things to tell a user.
    searched: bool,
    /// The queries the gateway searched for, as it reported them.
    queries: Vec<String>,
    /// Tokens, model and provider, as the gateway accounted for them.
    usage: Option<serde_json::Value>,
}

impl WebAnswer {
    /// The words the user reads for this answer.
    ///
    /// Three outcomes, and the point of the type is that they cannot be confused:
    /// the model's own prose when it wrote some; "I searched and found nothing"
    /// when a search ran and the web was empty; and the gateway's "replied without
    /// any text" when it neither searched nor spoke — which is not an empty result
    /// set and must not borrow that sentence.
    ///
    /// A fourth outcome, "the search could not be run", never reaches here: it is
    /// a [`WebSearchFailure`] and goes out on `agent:error` instead, because there
    /// is no answer to word.
    fn reply(self, language: ReplyLanguage) -> String {
        if !self.text.is_empty() {
            return self.text;
        }
        if self.searched {
            return language.web_search_empty_reply().to_string();
        }
        AstralMind::GATEWAY_EMPTY_MSG.to_string()
    }
}

/// What the OS keychain says about the user's own OpenRouter key.
///
/// Three states, not two, because the third one changes what the user is owed.
/// A key that is absent means the free tier is the product they chose; a
/// keychain that cannot be read means they may well have stored one and we
/// could not see it, which is worth saying out loud. Collapsing the two is how
/// a BYOK user's prompt came to be sent to the operator's providers with
/// nothing on screen to mention it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ByokKey {
    /// A key is stored for OpenRouter. The user pays, and their pick is live.
    Present,
    /// No key is stored. The operator-funded free tier is the product.
    Absent,
    /// The keychain itself could not be read — no Secret Service on a headless
    /// Linux session, a locked login keyring. Indistinguishable from `Absent`
    /// in what we can do about it, distinguishable in what we say.
    Unreadable,
}

/// Who does the reasoning on a web-mode turn.
///
/// ## The decision this type exists to make explicit
///
/// Web mode has two halves — find pages, then say something true about them —
/// and they were welded together on the gateway (`POST /v1/chat`, `mode:
/// "web"`). That gateway spends the *operator's* provider keys, so it cannot be
/// handed an arbitrary OpenRouter model id: doing so would ask PerseuSoft to
/// pay for whatever model the user named. The consequence was that a user who
/// had configured his own key, and picked DeepSeek, got
/// `meta-llama/llama-3.3-70b-instruct` under every web answer, and said so
/// twice before anyone looked.
///
/// The fix is not to send his key to the server — his key never leaves the OS
/// keychain, and that constraint is not negotiable — it is to stop the server
/// doing the thinking. The search is a tool: `POST /v1/web/search` returns ten
/// `uadp:web_result` objects for the cost of one DuckDuckGo fetch and no tokens
/// at all. With the results in hand, the device can reason over them with the
/// user's own key, which is where the key already is.
///
/// So: **a user with a key reasons on their own model; a user without one gets
/// the operator's, disclosed.** Both halves of that matter. The free tier is a
/// real feature and keeps the better search path — the gateway's agentic loop,
/// which can refine a query and search again — because that path is already
/// paid for and taking it away would be a regression for the users with the
/// least.
#[derive(Debug, Clone, PartialEq, Eq)]
enum WebBrain {
    /// Reason here, with the user's key, on this model id.
    ///
    /// The id is resolved, never `None`: "Auto" means Astral chooses, and
    /// Astral choosing on a key the user supplied still spends the user's
    /// money, so it resolves to [`DEFAULT_MODEL`] rather than to the operator's
    /// chain. Auto is a choice about *which* model, not about whose bill.
    ///
    /// [`DEFAULT_MODEL`]: super::llm::models::DEFAULT_MODEL
    OwnModel { model: String },
    /// Reason on the gateway, on the operator's chain and the operator's bill.
    ///
    /// `keychain_unavailable` is true when a key might exist and could not be
    /// read. It travels so the turn can say why it went this way; it does not
    /// change the route, because a headless Linux box fails that lookup for
    /// every user including the ones who never had a key, and refusing them the
    /// free tier over it would be a worse answer than taking it.
    OperatorTier { keychain_unavailable: bool },
}

/// The result list from `POST /v1/web/search` — pages, and nobody's prose.
#[derive(Debug, Default, Clone)]
struct WebResults {
    /// The query the gateway reports having run.
    query: String,
    /// Whether a search actually happened. `true` with an empty `items` is "the
    /// web had nothing"; `false` is "the search did not run", and they are
    /// different sentences.
    searched: bool,
    /// `uadp:web_result` objects, passed through as the gateway produced them.
    items: Vec<serde_json::Value>,
}

/// Why a web-mode turn never got to search.
///
/// Every variant means the same thing to the reply — nothing was searched, so
/// there is nothing to synthesise and the model must not be asked to try — and a
/// different thing to the user, which is why the sentence differs per variant
/// while the [`AgentErrorKind`] does not.
///
/// [`AgentErrorKind`]: super::agent_error::AgentErrorKind
#[derive(Debug, PartialEq, Eq)]
enum WebSearchFailure {
    /// The gateway did not answer, answered with a status that is not a result,
    /// or answered with a body that is not the contract. Transient; retrying is
    /// the remedy.
    Unreachable,
    /// 402 — the free allowance for operator-funded calls is spent. Waiting does
    /// not help; the gateway's own sentence says what does.
    QuotaExhausted(String),
    /// 429 — too many requests, briefly. Waiting is exactly what helps.
    RateLimited,
    /// 401 — the gateway will not serve this install (revoked, or its proofs
    /// were refused). Carries the gateway's own sentence, which says what to do
    /// (use your own key); "unreachable" would send the user to retry in vain.
    Refused(String),
}

impl WebSearchFailure {
    /// The words the user reads, in their language where the copy is localised.
    ///
    /// Quota and rate-limit wording is English-only here because it is the
    /// gateway's own, shared with every other path that can hit those two
    /// statuses; only the condition this module introduced is translated.
    fn message(self, language: ReplyLanguage) -> std::borrow::Cow<'static, str> {
        match self {
            Self::Unreachable => {
                std::borrow::Cow::Borrowed(language.web_search_unavailable_reply())
            }
            Self::QuotaExhausted(sentence) | Self::Refused(sentence) => std::borrow::Cow::Owned(sentence),
            Self::RateLimited => std::borrow::Cow::Borrowed(AstralMind::RATE_LIMITED_MSG),
        }
    }
}

/// Everything about one turn that is not the input itself.
///
/// Three settings, each from a different place in the UI, each already validated
/// by the command that received it. They are a struct rather than three
/// parameters because two of them are `bool`s that mean unrelated things, and
/// `process(input, mode, id, lang, false, true, app)` is a call nobody can check
/// by reading.
///
/// Built at the IPC boundary and consumed whole: nothing here is derived from
/// anything else, and nothing defaults. A caller that cannot supply a field has
/// to decide what it means — see `commands::resolve_demo_mode` for the one case
/// where the decision was not obvious.
pub struct TurnOptions {
    /// The language the user's reply is written in, already narrowed to one
    /// Astral supports.
    pub language: ReplyLanguage,
    /// This turn came from a reload, so the manifests behind it should be re-read
    /// rather than served from the registry. `false` for every ordinary turn.
    pub refresh_manifests: bool,
    /// Demo Mode. `true` routes to every reachable service, which is the
    /// behaviour that shipped; `false` withholds the ones that declare
    /// demonstration data.
    pub demo_mode: bool,
}

pub struct AstralMind {
    #[allow(dead_code)]
    config: MindConfig,
    http: reqwest::Client,
    /// The one signer for every gateway call (`crate::gateway_auth`): app proof,
    /// install enrolment and proof, the 401 retries. Inert under `cfg(test)`
    /// unless a test builds a real one.
    gateway_auth: Arc<crate::gateway_auth::GatewayAuth>,
    registry: Arc<RwLock<ServiceRegistry>>,
    /// What discovery has concluded, behind a `Mutex` rather than an `RwLock`
    /// because the interesting operation is "decide whether to probe, then
    /// probe" and that has to be one step. Two turns arriving together used to
    /// both read `false` and both probe fourteen services; now the second waits
    /// and finds the first one's answer.
    discovery: Arc<tokio::sync::Mutex<DiscoveryState>>,
    registry_path: Option<std::path::PathBuf>,
    /// Unix seconds at which a manifest behind this registry was last
    /// confirmed — the same stamp `uadp_registry.json` carries, held in memory
    /// so that reading it costs no file access.
    ///
    /// It is the age of what the connector menu displays, and that is the whole
    /// reason it exists: a catalog restored from the cache after a round that
    /// reached nothing is still worth showing, but showing it as *current*
    /// would be the same class of lie as answering an outage with a greeting.
    /// So the stamp travels beside the services and the UI can say how old they
    /// are.
    ///
    /// Written in exactly two places, both of which have just confirmed
    /// something: [`Self::save_registry`] (the stamp it wrote) and
    /// [`Self::load_registry`] (the stamp the file carried). `None` means
    /// neither has happened — a first launch that has not reached anything, or
    /// an installation with no data directory to cache into.
    manifests_confirmed_at: Arc<RwLock<Option<u64>>>,
    auth: Arc<RwLock<UadpAuth>>,
    /// Single-flight guard for `ensure_auth`: the network round trips run
    /// outside the `auth` lock, so two callers could otherwise both run them.
    auth_flight: Arc<tokio::sync::Mutex<()>>,
    model_override: Arc<RwLock<Option<String>>>,
    /// Conversation history — keeps last N user messages for context
    history: Arc<RwLock<Vec<String>>>,
    /// BYOK client — reads the OpenRouter key from the OS keychain at call time.
    llm: LlmClient,
    /// What the gateway has already said about each service's brand mark,
    /// keyed by service id and held beside the registry that keyed it — the
    /// manifest is what declares a mark, so the answer lives with the manifest.
    ///
    /// In memory for the run and never written to disk, unlike the registry.
    /// The URL the gateway hands back points at bytes it is holding under a
    /// day-long cache; persisting it across launches would let Astral keep
    /// offering a client a key the gateway has since forgotten, and a 404 in an
    /// `<img>` is a worse rendering than the monogram it would have drawn.
    marks: Arc<RwLock<HashMap<String, ResolvedMark>>>,
    /// Test-only gateway address.
    ///
    /// `ASTRAL_GATEWAY_URL` is the single source of truth in production, and it
    /// stays that way — but it is process-wide, and a test that sets it races
    /// every other test in the binary, including the ones that assert what
    /// happens when it is *unset*. A lost race there would send a unit test at
    /// the real production gateway. So the tests address a loopback stub
    /// through this field instead, and nothing outside `cfg(test)` can set it.
    #[cfg(test)]
    gateway_override: Option<String>,
    /// Test-only discovery targets. See [`DiscoveryTargets`].
    #[cfg(test)]
    discovery_override: Option<DiscoveryTargets>,
}

#[allow(dead_code)]
impl AstralMind {
    pub fn new(config: MindConfig, _sentinel: SentinelClient) -> Self {
        tracing::debug!("[mind] LLM routing via gateway");

        // Try to resolve a persistent registry path
        let registry_path: Option<std::path::PathBuf> = dirs::data_dir()
            .map(|d| d.join("astral").join("uadp_registry.json"));

        // Explicit override only. Otherwise the identity is derived from the
        // device id on first use (`resolve_auth_email`), which is a keychain
        // read and so does not belong in the constructor.
        let auth_email = std::env::var("UADP_USER_EMAIL")
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_default();

        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap_or_else(|e| {
                tracing::warn!("[mind] could not build the configured HTTP client ({e}); using defaults");
                reqwest::Client::new()
            });

        #[cfg(not(test))]
        let gateway_auth = crate::gateway_auth::global();
        #[cfg(test)]
        let gateway_auth = Arc::new(crate::gateway_auth::GatewayAuth::inert());

        Self {
            config,
            http,
            gateway_auth,
            auth_flight: Arc::new(tokio::sync::Mutex::new(())),
            registry: Arc::new(RwLock::new(ServiceRegistry::default())),
            discovery: Arc::new(tokio::sync::Mutex::new(DiscoveryState::default())),
            registry_path,
            manifests_confirmed_at: Arc::new(RwLock::new(None)),
            auth: Arc::new(RwLock::new(UadpAuth { email: auth_email, ..Default::default() })),
            model_override: Arc::new(RwLock::new(None)),
            history: Arc::new(RwLock::new(Vec::new())),
            llm: LlmClient::default(),
            marks: Arc::new(RwLock::new(HashMap::new())),
            #[cfg(test)]
            gateway_override: None,
            #[cfg(test)]
            discovery_override: None,
        }
    }

    // ── Registry persistence ────────────────────────────────────────────

    /// Seconds since the unix epoch, or zero if the clock is before it.
    ///
    /// `map_or` rather than `unwrap`: a pre-1970 clock is absurd, but library
    /// code does not get to panic on a promise the type system is not making.
    fn unix_now() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_secs())
    }

    /// Seed the registry from the last discovery round that reached the network.
    ///
    /// Reference services are cached now, and that is the change: they used to
    /// be rebuilt from scratch at every launch, so a launch that could not reach
    /// the host started with nothing — fourteen services gone over one bad
    /// minute, and with them any chance of routing a question. A manifest is a
    /// contract rather than content, which makes it exactly the kind of document
    /// it is safe to serve from a cache.
    ///
    /// The staleness argument runs the other way too, and the age stamp is the
    /// answer to it. The cache is only ever *read* at startup, and the first
    /// round that reaches the host overwrites every entry it returns, so a
    /// service that genuinely changed is corrected within one launch — and
    /// within one turn if the user presses reload, which is what
    /// `refresh_manifests` is for. What is left is a service that changed while
    /// it was unreachable, and past [`CACHED_MANIFEST_MAX_AGE`] those entries
    /// are dropped: the user is then told nothing is reachable, which is true,
    /// rather than routed against a contract from a fortnight ago.
    ///
    /// External services are not age-checked. They are there because the user
    /// asked for them by name, their origins are not the one host that failed,
    /// and dropping them would regress the only thing that used to survive a
    /// restart at all.
    async fn load_registry(&self) {
        let Some(ref path) = self.registry_path else { return };
        if !path.exists() { return; }

        let json = match tokio::fs::read_to_string(path).await {
            Ok(json) => json,
            Err(e) => {
                tracing::debug!("[mind] failed to load registry: {}", e);
                return;
            }
        };
        let Ok(saved) = serde_json::from_str::<PersistedRegistry>(&json) else {
            tracing::debug!("[mind] registry on disk did not parse — starting from nothing");
            return;
        };

        // An unstamped file predates reference caching, so it holds external
        // services only and the question never comes up.
        let age = saved.cached_at.map(|at| Self::unix_now().saturating_sub(at));
        let reference_usable = age.is_some_and(|age| age <= CACHED_MANIFEST_MAX_AGE.as_secs());

        let (mut reference, mut external, mut expired) = (0_usize, 0_usize, 0_usize);
        {
            let mut reg = self.registry.write().await;
            for (id, svc) in saved.services {
                match &svc.source {
                    ServiceSource::External => {
                        external += 1;
                        reg.services.insert(id, svc);
                    }
                    ServiceSource::Cosmos if reference_usable => {
                        reference += 1;
                        reg.services.insert(id, svc);
                    }
                    ServiceSource::Cosmos => expired += 1,
                }
            }
        }

        // The restored entries are as old as the file says, and the connector
        // menu is entitled to say so. Only when something was actually restored:
        // a stamp describing nothing would be a date next to an empty list.
        if reference + external > 0 {
            if let Some(stamp) = saved.cached_at {
                *self.manifests_confirmed_at.write().await = Some(stamp);
            }
        }

        tracing::debug!(
            "[mind] registry cache: {} reference + {} external restored, {} reference dropped as stale (age {:?}s)",
            reference, external, expired, age
        );
    }

    /// Write the registry to disk, so the next launch has something to route
    /// with before the network has answered.
    ///
    /// Everything goes in now, reference services included. An empty registry
    /// never does: a round that reached nothing must not be allowed to overwrite
    /// the cache that would have rescued it. And because only a round that
    /// actually read a manifest gets here, the stamp cannot renew its own
    /// freshness by failing — a cache ages out exactly as fast as the outage
    /// lasts.
    async fn save_registry(&self) {
        // One stamp, used twice: written into the file and remembered in
        // memory, so the connector menu's "as of" and the cache's own age
        // cannot disagree by a second. Taken before the path check because only
        // a round that read a manifest gets here — an installation with no data
        // directory still confirmed something just now, and the menu should be
        // able to say when.
        let stamp = Self::unix_now();
        *self.manifests_confirmed_at.write().await = Some(stamp);

        let Some(ref path) = self.registry_path else { return };

        let snapshot = {
            let reg = self.registry.read().await;
            if reg.services.is_empty() { return; }
            PersistedRegistry {
                services: reg.services.clone(),
                cached_at: Some(stamp),
            }
        };

        if let Some(parent) = path.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }

        match serde_json::to_string_pretty(&snapshot) {
            Ok(json) => {
                if let Err(e) = tokio::fs::write(path, json).await {
                    tracing::debug!("[mind] failed to save registry: {}", e);
                }
            }
            Err(e) => tracing::debug!("[mind] failed to serialize registry: {}", e),
        }
    }

    // ── UADP Authentication ───────────────────────────────────────────────

    /// The email the UADP register/login pair is keyed on: the explicit
    /// `UADP_USER_EMAIL` override if one was set, else a per-install identity
    /// derived from the device id. The keychain read behind the device id runs
    /// on a blocking thread.
    async fn resolve_auth_email(&self) -> String {
        {
            let auth = self.auth.read().await;
            if !auth.email.is_empty() {
                return auth.email.clone();
            }
        }
        let id = tokio::task::spawn_blocking(crate::device::device_id)
            .await
            .unwrap_or_default();
        let email = crate::device::install_email(&id);
        let mut auth = self.auth.write().await;
        if auth.email.is_empty() {
            auth.email = email;
        }
        auth.email.clone()
    }

    /// Ensure we have a valid auth token. Registers + logs in if needed.
    ///
    /// The HTTP runs outside the `auth` lock (a stalled server must not block
    /// `get_token` readers) and the result is swapped in. A failure is logged
    /// and remembered for [`AUTH_NEGATIVE_CACHE`].
    async fn ensure_auth(&self) {
        let now = Self::unix_now();
        let token_valid = |auth: &UadpAuth| !auth.token.is_empty() && auth.expires_at > now + 60;
        if token_valid(&*self.auth.read().await) {
            return;
        }

        let _flight = self.auth_flight.lock().await;
        let base = self.auth_base_url().await;
        // Another caller may have finished while this one waited.
        let secret = {
            let auth = self.auth.read().await;
            if token_valid(&auth) {
                return;
            }
            if no_auth_route_applies(&auth.no_auth_route, &base, Instant::now()) {
                return;
            }
            if auth.failed_at.is_some_and(|at| at.elapsed() < AUTH_NEGATIVE_CACHE) {
                return;
            }
            auth.session_secret.clone()
        };

        tracing::debug!("[auth] authenticating...");
        let email = self.resolve_auth_email().await;

        // Step 1: Register (idempotent — server returns the shared secret,
        // wire-named "passkey", even if the email was already registered).
        let mut session_secret = secret;
        let mut no_auth_route = false;
        if session_secret.is_empty() {
            let reg_url = format!("{}/uadp/v1/auth/register", base);
            let body = serde_json::json!({ "email": email });
            match self.http.post(&reg_url).json(&body).send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(data) = resp.json::<serde_json::Value>().await {
                        if let Some(pk) = data["passkey"].as_str() {
                            session_secret = pk.to_string();
                            tracing::debug!("[auth] registered — got session secret");
                        }
                    }
                }
                Ok(resp) if register_means_no_auth(resp.status()) => {
                    no_auth_route = true;
                    tracing::info!(
                        "[auth] {base} has no auth route (HTTP {}); continuing without a session token",
                        resp.status()
                    );
                }
                Ok(resp) => tracing::warn!("[auth] register failed: HTTP {}", resp.status()),
                Err(e) => tracing::warn!("[auth] register failed: {e}"),
            }
        }

        if no_auth_route {
            self.auth.write().await.no_auth_route = Some((base.clone(), Instant::now()));
            return;
        }

        if session_secret.is_empty() {
            tracing::warn!("[auth] no session secret; not retrying for {}s", AUTH_NEGATIVE_CACHE.as_secs());
            self.auth.write().await.failed_at = Some(Instant::now());
            return;
        }

        // Step 2: Login to get token. The UADP dev server expects the field
        // name "passkey" on the wire — that is its API contract, not a
        // claim that this is a real WebAuthn passkey.
        let login_url = format!("{}/uadp/v1/auth/login", base);
        let body = serde_json::json!({ "email": email, "passkey": session_secret });
        let mut issued: Option<(String, u64)> = None;
        match self.http.post(&login_url).json(&body).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(data) = resp.json::<serde_json::Value>().await {
                    if let Some(token) = data["token"].as_str() {
                        let expires_in = data["expires_in"].as_u64().unwrap_or(3600);
                        issued = Some((token.to_string(), expires_in));
                    }
                }
            }
            Ok(resp) => tracing::warn!("[auth] login failed: HTTP {}", resp.status()),
            Err(e) => tracing::warn!("[auth] login failed: {e}"),
        }

        let mut auth = self.auth.write().await;
        auth.session_secret = session_secret;
        match issued {
            Some((token, expires_in)) => {
                auth.token = token;
                auth.expires_at = now + expires_in;
                auth.failed_at = None;
                tracing::debug!("[auth] logged in — token valid for {}s", expires_in);
            }
            None => {
                tracing::warn!("[auth] login returned no token; not retrying for {}s", AUTH_NEGATIVE_CACHE.as_secs());
                auth.failed_at = Some(Instant::now());
            }
        }
    }

    /// The origin the session credential may be sent to.
    ///
    /// The next two requests POST the user's email and, on the second, the
    /// `session_secret` itself. This picks who receives them, so it is bound to
    /// the reference deployment and nothing else.
    ///
    /// It used to be `registry.values().find(|s| …path.contains("auth"))`. Two
    /// problems, and they compound. `services` is a `HashMap`, so "first match"
    /// meant whichever iteration order that run produced — the credential could
    /// go to a different service on the next launch with nothing changed. And
    /// the scan was over *every* entry, `External` included: any domain that
    /// publishes a manifest declaring an endpoint with "auth" anywhere in its
    /// path was eligible to receive it. Nothing in the frontend registers an
    /// external domain today, which is the only reason this is latent rather
    /// than live; `uadp_register_domain` is already exposed and needs one
    /// button to stop being latent.
    ///
    /// Now: `COSMOS_SERVICES` in declared order — fixed, not hash order —
    /// filtered to entries that are actually Cosmos-sourced, falling back to
    /// the first reference service when none has been discovered yet. A service
    /// found on the open web cannot be handed the credential whatever its
    /// manifest says, because it is never looked at.
    async fn auth_base_url(&self) -> String {
        let reg = self.registry.read().await;
        COSMOS_SERVICES
            .iter()
            .filter_map(|&(id, _)| reg.services.get(id))
            .find(|svc| {
                svc.source == ServiceSource::Cosmos
                    && svc.endpoints.iter().any(|e| e.path.as_str().contains("auth"))
            })
            .map(|svc| svc.base_url.clone())
            .unwrap_or_else(|| {
                let (id, port) = COSMOS_SERVICES[0];
                service_base_url(id, port)
            })
    }

    /// Get the current auth token (empty string if not authenticated).
    async fn get_token(&self) -> String {
        self.auth.read().await.token.clone()
    }

    /// Force re-authentication (e.g., after a 401).
    async fn force_reauth(&self) {
        {
            let mut auth = self.auth.write().await;
            auth.token.clear();
            auth.expires_at = 0;
            auth.failed_at = None;
            auth.no_auth_route = None;
        }
        self.ensure_auth().await;
    }

    // ── UADP Discovery ──────────────────────────────────────────────────

    /// Probe a base URL for a UADP manifest at `/.well-known/uadp.json`.
    /// Returns the parsed manifest if found, None otherwise.
    ///
    /// The one place a manifest is fetched. Discovery used to inline its own
    /// copy of this twice over, which is how the reference probe ended up
    /// without the status check this has — a 503 carrying a JSON error body was
    /// parsed as a manifest — and how it ended up on the shared client's 30 s
    /// timeout while the bootstrap probe used 5 s. One function, one
    /// [`MANIFEST_PROBE_TIMEOUT`], one answer to "is this a UADP service".
    async fn probe_uadp(&self, base_url: &str) -> Option<serde_json::Value> {
        let manifest_url = format!("{}/.well-known/uadp.json", base_url.trim_end_matches('/'));
        tracing::debug!("[discovery] probing {}", manifest_url);

        let resp = self.http.get(&manifest_url)
            .timeout(MANIFEST_PROBE_TIMEOUT)
            .send().await.ok()?;
        if !resp.status().is_success() {
            tracing::debug!("[discovery] {} → {}", manifest_url, resp.status());
            return None;
        }

        let manifest: serde_json::Value = resp.json().await.ok()?;

        // Validate: must have at minimum a category or endpoints
        if manifest.get("category").is_none() && manifest.get("endpoints").is_none() {
            tracing::debug!("[discovery] {} → invalid manifest (no category/endpoints)", base_url);
            return None;
        }

        tracing::debug!("[discovery] ✓ {} — valid UADP manifest", base_url);
        Some(manifest)
    }

    /// Parse a UADP manifest into a ServiceEntry.
    fn parse_manifest(id: &str, base_url: &str, manifest: &serde_json::Value, source: ServiceSource) -> UadpServiceEntry {
        let name = manifest.get("name").and_then(|v| v.as_str())
            .or_else(|| manifest.get("service_name").and_then(|v| v.as_str()))
            .unwrap_or(id)
            .to_string();

        let category = manifest.get("category").and_then(|v| v.as_str())
            .unwrap_or("generic")
            .to_string();

        // Parse endpoints from manifest
        let mut endpoints = Vec::new();
        if let Some(eps) = manifest.get("endpoints").and_then(|v| v.as_array()) {
            for ep in eps {
                let raw = ep.get("path").and_then(|v| v.as_str()).unwrap_or("");
                // A non-empty check was never the question being asked here.
                // The question is whether the declared path lands on this
                // service, and only the parser can answer it — so the endpoint
                // is dropped here, loudly, rather than refused later at the
                // moment of a request that would already carry the token.
                let path = match EndpointPath::parse(raw) {
                    Ok(path) => path,
                    Err(e) => {
                        tracing::warn!("[discovery] {} declared an endpoint we refuse: {}", id, e);
                        continue;
                    }
                };
                let method = ep.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string();
                let desc = ep.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let supports_search = path.as_str().contains("search")
                    || ep.get("params").and_then(|v| v.as_array())
                        .map(|params| params.iter().any(|p| p.get("name").and_then(|n| n.as_str()) == Some("q")))
                        .unwrap_or(false);
                // §5.1, as declared. A missing or non-boolean value is `false`
                // — see `UadpEndpoint::auth_required` for why silence is read
                // as "not known to need auth" rather than as a requirement.
                let auth_required = ep
                    .get("auth_required")
                    .and_then(serde_json::Value::as_bool)
                    .unwrap_or(false);

                endpoints.push(UadpEndpoint {
                    path,
                    method,
                    description: desc,
                    supports_search,
                    auth_required,
                });
            }
        }

        // Who signs this service. Taken verbatim (§17.8) — see `manifest_publisher`.
        let publisher = Self::manifest_publisher(manifest);

        // How it authenticates, when it says — the word that decides where a
        // user is sent to sign in. See `manifest_auth_kind`.
        let auth_kind = Self::manifest_auth_kind(manifest);

        // The service's own map of itself (§18.2), the publisher's translations
        // of the strings a user reads off that map (§19.4), and the languages it
        // says its content exists in (§19.3). All three verbatim, all three
        // absent when the manifest said nothing — the menu is built from them.
        let navigation = Self::manifest_block(manifest, "navigation");
        let i18n = Self::manifest_block(manifest, "i18n");

        // The brand mark, as declared (§20.3). Nothing is fetched here — see
        // `manifest_mark`.
        let mark = Self::manifest_mark(manifest);

        // Build hints
        let ai_hints = manifest.get("ai_hints").cloned().unwrap_or_default();
        let hints = serde_json::json!({
            "category": &category,
            "rendering": ai_hints.get("rendering").cloned().unwrap_or_default(),
            "key_concepts": ai_hints.get("key_concepts").cloned().unwrap_or_default(),
            "description": ai_hints.get("description")
                .or_else(|| ai_hints.get("persona"))
                .cloned().unwrap_or_default(),
        });

        // Parse search config from manifest FIRST (needed for keyword extraction below)
        let search = manifest.get("search").and_then(|s| {
            // Same rule as the endpoint list, and the same refusal: a search
            // block whose endpoint is not on this service disables search for
            // the service rather than being quietly repaired.
            let endpoint = match EndpointPath::parse(s.get("endpoint").and_then(|v| v.as_str())?) {
                Ok(endpoint) => endpoint,
                Err(e) => {
                    tracing::warn!("[discovery] {} declared a search endpoint we refuse: {}", id, e);
                    return None;
                }
            };
            let param = s.get("param").and_then(|v| v.as_str()).unwrap_or("q").to_string();

            // New fields: domain_tags, relevance_weight, response_schema, preview_fields
            let domain_tags = s.get("domain_tags")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default();

            let relevance_weight = s.get("relevance_weight")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.5);

            let response_schema = s.get("response_schema").and_then(|rs| {
                let result_keys: Vec<String> = rs.get("result_keys")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let result_types: Vec<String> = rs.get("result_types")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                if result_keys.is_empty() { None }
                else { Some(UadpResponseSchema { result_keys, result_types }) }
            });

            let preview_fields = s.get("preview_fields").and_then(|pf| {
                let title = pf.get("title").and_then(|v| v.as_str())?.to_string();
                let snippet = pf.get("snippet").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let image = pf.get("image").and_then(|v| v.as_str()).map(String::from);
                let meta = pf.get("meta")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                Some(UadpPreviewFields { title, snippet, image, meta })
            });

            Some(UadpSearch {
                endpoint, param, domain_tags, relevance_weight,
                response_schema, preview_fields,
            })
        });

        // Build keywords entirely from manifest data — no hardcoded mappings.
        // Sources: id, name, category, domain_tags, key_concepts, user_goals, persona
        let mut keywords: Vec<String> = vec![id.to_lowercase()];
        let mut add_keyword = |word: &str| {
            let w = word.to_lowercase();
            if w.len() > 2 && !keywords.contains(&w) {
                keywords.push(w);
            }
        };

        // From service name
        for word in name.split_whitespace() { add_keyword(word); }

        // From category (e.g. "uadp:reading_social" → "reading", "social")
        for kw in category_to_keywords(&category) { add_keyword(&kw); }

        // From search.domain_tags (new UADP spec — primary keyword source)
        if let Some(ref s) = search {
            for tag in &s.domain_tags { add_keyword(tag); }
        }

        // NOTE: key_concepts is technical documentation for the LLM (e.g. "aspect_ratio",
        // "media_type: image, video, or carousel"). These are data field descriptions,
        // not service identity — they cause false keyword matches across services.
        // Keywords for routing come from: id, name, category, domain_tags only.

        // NOTE: user_goals and persona are intentionally NOT used for keyword matching.
        // They contain generic verbs/articles ("browse", "view", "the") that cause
        // false matches across services. Keywords come from:
        //   id, name, category, domain_tags, key_concepts
        // user_goals and persona are used for LLM context (build_persona), not routing.

        // Declared content languages (§19.3), judged by the protocol's own
        // rules rather than a second copy of them: `Languages::is_well_formed`
        // is what `uadp-client` applies to a manifest it fetches itself. A
        // malformed block is ignored whole (§19.11) — a service must not become
        // unreachable, nor half-trusted, for mistyping a language tag.
        let languages: Vec<String> = manifest
            .get("languages")
            .cloned()
            .and_then(|block| serde_json::from_value::<Languages>(block).ok())
            .filter(Languages::is_well_formed)
            .map(|declared| {
                declared
                    .content
                    .iter()
                    .map(|tag| tag.as_str().to_string())
                    .collect()
            })
            .unwrap_or_default();

        // Parse UADP v2.1 autodiscovery fields
        let content_taxonomy: Vec<String> = manifest.get("content_taxonomy")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();

        let intents: Vec<String> = manifest.get("intents")
            .and_then(|v| v.as_object())
            .map(|obj| obj.keys().cloned().collect())
            .unwrap_or_default();

        let featured: Vec<serde_json::Value> = manifest.get("featured")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let quality = manifest.get("quality").cloned();
        let content_stats = manifest.get("content_stats").cloned();

        let relationships: Vec<serde_json::Value> = manifest.get("relationships")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        UadpServiceEntry {
            id: id.to_string(),
            name,
            base_url: base_url.to_string(),
            category,
            endpoints,
            hints,
            publisher,
            auth_kind,
            navigation,
            i18n,
            mark,
            keywords,
            source,
            search,
            languages,
            content_taxonomy,
            intents,
            featured,
            quality,
            relationships,
            content_stats,
        }
    }

    /// The reference services this run probes, as `(registry id, base url)`.
    fn reference_targets(&self) -> Vec<(String, String)> {
        #[cfg(test)]
        {
            if let Some(ref targets) = self.discovery_override {
                return targets.reference.clone();
            }
        }
        COSMOS_SERVICES
            .iter()
            .map(|&(id, port)| (id.to_string(), service_base_url(id, port)))
            .collect()
    }

    /// The external origins this run probes at startup.
    fn bootstrap_targets(&self) -> Vec<String> {
        #[cfg(test)]
        {
            if let Some(ref targets) = self.discovery_override {
                return targets.bootstrap.clone();
            }
        }
        bootstrap_origins()
    }

    /// Discover UADP services: the reference catalog plus the bootstrap origins,
    /// seeded from the on-disk cache.
    ///
    /// Called at the top of every turn, and free after the first round that
    /// reached something. A round that reached *nothing* does not count as a
    /// completed discovery — that was the bug. It leaves the state unsettled so
    /// a later turn tries again, with [`DISCOVERY_RETRY_BACKOFF`] keeping a host
    /// that is genuinely down from being probed fourteen times per message.
    ///
    /// Nothing here ever blocks on a retry it has decided not to make: when the
    /// backoff has not elapsed this returns immediately, so a turn that could be
    /// answered out of the cache pays no network cost for the host's outage.
    async fn ensure_discovered(&self) {
        self.discover_round(false).await;
    }

    /// Startup warm-up, spawned from `setup` once the window exists: load the
    /// cached registry, run the discovery round and authenticate, all off the
    /// critical path. Turns that arrive meanwhile are served from the cache.
    pub async fn warm_up(&self) {
        self.discover_round(true).await;
        self.ensure_auth().await;
    }

    /// One discovery round. `refresh` is the background caller: it always runs
    /// the round. A turn (`refresh == false`) is stale-while-revalidate: if a
    /// background round holds the lock and there is a cached registry it routes
    /// from that at once, and a recently confirmed cache is trusted without a
    /// round at all.
    async fn discover_round(&self, refresh: bool) {
        let mut state = match self.discovery.try_lock() {
            Ok(state) => state,
            Err(_) if !refresh && !self.registry.read().await.services.is_empty() => return,
            Err(_) => self.discovery.lock().await,
        };
        if state.settled || !state.may_retry() {
            return;
        }

        if !state.cache_loaded {
            self.load_registry().await;
            state.cache_loaded = true;
        }

        if !refresh && !self.registry.read().await.services.is_empty() {
            let confirmed = *self.manifests_confirmed_at.read().await;
            let fresh = confirmed
                .is_some_and(|at| Self::unix_now().saturating_sub(at) <= REGISTRY_FRESH_FOR.as_secs());
            if fresh {
                return;
            }
        }

        tracing::debug!("[mind] discovering UADP services (attempt {})...", state.failures + 1);

        let reference = self.reference_targets().into_iter().map(|(id, base_url)| async move {
            let manifest = self.probe_uadp(&base_url).await?;
            Some(Self::parse_manifest(&id, &base_url, &manifest, ServiceSource::Cosmos))
        });

        // The external origins that are not served under UADP_BASE_URL — today
        // that is Astral's own landing page, which answers "what is Astral",
        // "how does UADP work" and "download Astral" over UADP.
        //
        // Best-effort, like the rest: an unreachable site, a non-200, a body
        // that is not JSON or a manifest without category/endpoints all mean
        // "no entry from this probe". A landing page being down is not a reason
        // for the browser not to open.
        let bootstrap = self.bootstrap_targets().into_iter().map(|origin| async move {
            let manifest = self.probe_uadp(&origin).await?;
            let id = resolve_external_service_id(&manifest, &domain_slug(&origin));
            Some(Self::parse_manifest(&id, &origin, &manifest, ServiceSource::External))
        });

        let (reference, bootstrap) = futures::future::join(
            futures::future::join_all(reference),
            futures::future::join_all(bootstrap),
        ).await;

        let reference: Vec<UadpServiceEntry> = reference.into_iter().flatten().collect();
        let bootstrap: Vec<UadpServiceEntry> = bootstrap.into_iter().flatten().collect();
        let reached = reference.len() + bootstrap.len();

        {
            let mut reg = self.registry.write().await;
            for entry in reference {
                tracing::debug!("[registry] + {} ({}) — {} keywords, {} endpoints",
                    entry.id, entry.category, entry.keywords.len(), entry.endpoints.len());
                reg.services.insert(entry.id.clone(), entry);
            }

            for entry in bootstrap {
                tracing::debug!("[registry] + {} ({}) via bootstrap {} — {} keywords, {} endpoints",
                    entry.id, entry.category, entry.base_url, entry.keywords.len(), entry.endpoints.len());
                // Drop any stale entry for the same origin under a different
                // id — e.g. an `astral-perseusoft-tech` (or `astrallab-dev`)
                // slug persisted by a
                // manual `register_domain` before the manifest's `service_id`
                // was honoured. Two catalog entries for one origin would just
                // give the router a coin to flip.
                reg.services.retain(|id, svc| svc.base_url != entry.base_url || *id == entry.id);
                // The landing moved domains: an install that persisted the
                // old hostname slug keeps an entry whose origin no longer
                // matches, so it is dropped by id once `astral` is found.
                if entry.id == ASTRAL_SERVICE_ID {
                    reg.services.retain(|id, _| !is_legacy_landing_slug(id));
                }
                reg.services.insert(entry.id.clone(), entry);
            }
        }

        if reached == 0 {
            state.failures += 1;
            state.last_failure = Some(Instant::now());
            let catalog = self.registry.read().await.services.len();
            tracing::warn!(
                "[mind] discovery round {} reached no UADP service — {} cached service(s) to route with, \
                 retrying on a later turn",
                state.failures, catalog
            );
            return;
        }

        state.settled = true;
        state.failures = 0;
        state.last_failure = None;

        let reg = self.registry.read().await;
        let external = reg.services.values().filter(|s| s.source == ServiceSource::External).count();
        tracing::debug!("[mind] registry: {} services ({} external), {} reached this round",
            reg.services.len(), external, reached);
        drop(reg);

        // Persist so the next launch can route before the network answers.
        self.save_registry().await;
    }

    /// Probe a domain and register it if it has a valid UADP manifest.
    /// Returns true if the domain was successfully registered.
    async fn discover_domain(&self, domain: &str) -> bool {
        // Normalize domain to base URL
        let base_url = if domain.starts_with("http") {
            domain.to_string()
        } else {
            format!("https://{}", domain)
        };

        // Check if already registered
        {
            let reg = self.registry.read().await;
            if reg.services.values().any(|s| s.base_url == base_url) {
                tracing::debug!("[discovery] {} already registered", domain);
                return true;
            }
        }

        // Probe for UADP manifest
        let manifest = match self.probe_uadp(&base_url).await {
            Some(m) => m,
            None => {
                tracing::debug!("[discovery] {} — no UADP manifest found", domain);
                return false;
            }
        };

        // Register the service under the id its manifest declares, falling
        // back to the hostname slug. Same rule as the startup bootstrap, so a
        // domain gets the same id however it was discovered.
        let id = resolve_external_service_id(&manifest, &domain_slug(domain));
        let entry = Self::parse_manifest(&id, &base_url, &manifest, ServiceSource::External);

        tracing::debug!("[discovery] ✓ registered {} as '{}' ({}) — {} endpoints",
            domain, entry.id, entry.category, entry.endpoints.len());

        let mut reg = self.registry.write().await;
        reg.services.insert(entry.id.clone(), entry);
        drop(reg);

        // Persist to disk
        self.save_registry().await;

        true
    }

    /// The registry entries behind a plan's service ids — the cached read that
    /// every ordinary turn makes, and the half a forced refresh is defined
    /// against.
    ///
    /// Ids with no entry are still dropped, but this is no longer where that
    /// matters. It used to be handed the router's answer raw, and the router names
    /// services from the catalog without anything guaranteeing it names only
    /// those — so an invented id was dropped here, in silence, and the empty list
    /// that came out was read downstream as "nothing matched" and answered as
    /// chat. `route_turn` now does that comparison itself, loudly, and only hands
    /// on ids it found. What is left here is a lookup whose failure means a
    /// concurrent eviction, and the caller reports that rather than chatting.
    async fn resolve_services(&self, ids: &[String]) -> Vec<UadpServiceEntry> {
        let reg = self.registry.read().await;
        ids.iter()
            .filter_map(|id| reg.services.get(id).cloned())
            .collect()
    }

    /// Re-read the manifests of the named services, replacing whatever the
    /// registry is holding for them.
    ///
    /// Within one run the registry is a cache with no expiry: `ensure_discovered`
    /// probes once at launch and every turn afterwards is answered out of it.
    /// That is the right default — a manifest is a contract, not content, and
    /// re-fetching every service's on every turn would multiply manifest
    /// traffic for a document that almost never changes. The cost is that
    /// nothing could previously notice when one *did*: a reload picked up new
    /// content, while a changed theme, a new navigation node or a newly added
    /// language kept whatever the launch had cached.
    ///
    /// So this is the explicit gesture, and it stays explicit. It is also
    /// scoped: only the services this turn is about to query, not the whole
    /// registry. The user is reloading one panel, and one to three manifests is
    /// a cost a button press can carry where fourteen is not.
    ///
    /// Failure is silence, deliberately. A probe that does not come back leaves
    /// the cached entry exactly where it was — a service that is briefly
    /// unreachable must not empty its own catalog entry and cost the user the
    /// navigation they already had on screen.
    async fn refresh_manifests(&self, ids: &[String]) {
        let targets: Vec<(String, String, ServiceSource)> = {
            let reg = self.registry.read().await;
            ids.iter()
                .filter_map(|id| reg.services.get(id))
                .map(|svc| (svc.id.clone(), svc.base_url.clone(), svc.source.clone()))
                .collect()
        };
        if targets.is_empty() {
            return;
        }

        let probes = targets.into_iter().map(|(id, base_url, source)| async move {
            let manifest = self.probe_uadp(&base_url).await?;
            Some(Self::parse_manifest(&id, &base_url, &manifest, source))
        });
        let entries: Vec<UadpServiceEntry> = futures::future::join_all(probes)
            .await
            .into_iter()
            .flatten()
            .collect();

        let mut refreshed = false;
        {
            let mut reg = self.registry.write().await;
            for entry in entries {
                tracing::debug!(
                    "[registry] refreshed {} — manifest re-read on request ({} endpoints)",
                    entry.id,
                    entry.endpoints.len()
                );
                refreshed = true;
                reg.services.insert(entry.id.clone(), entry);
            }
        }

        // Keep the on-disk copy in step — it is what the next launch reads, and
        // leaving it stale would make the refresh last exactly one session.
        // Reference services included: they are cached across launches now, so
        // "external only" would have left the forced re-read of a reference
        // manifest undone on disk, and the next launch would have served the
        // document the user had just told us was out of date.
        if refreshed {
            self.save_registry().await;
        }
    }

    // ── LLM-driven routing plan ──────────────────────────────────────────

    /// Ask the LLM to analyze the user message and produce a routing plan.
    /// This replaces all hardcoded keyword matching, stop words, and relevance scoring.
    ///
    /// DELIBERATELY NOT LOCALISED. The output of this call is parsed by
    /// `serde_json::from_str` and read through the English keys `conversation`,
    /// `services` and `query`; the service ids it returns are matched against
    /// the registry. Asking for this in Spanish would get Spanish keys, fail to
    /// parse, and drop every turn into `fallback_plan`. The user's reply
    /// language is applied to the prose prompts instead — see
    /// `agent_runtime::language`.
    /// The static half of the routing prompt: the JSON contract plus the
    /// routing rules. Split out of the `format!` so the rules can be asserted
    /// on in tests without an LLM call — the service catalog, history and user
    /// message are the only interpolated parts.
    ///
    /// **These rules name service ids the catalog may not contain.** `stream`,
    /// `herald`, `lyra`, `nova`, `market`, `echo`, `orbit`, `atlas`, `beacon`,
    /// `zinc`, `compass`, `flame` and `astral` all appear below as examples, and
    /// they are the reference deployment's ids rather than a promise about this
    /// run's registry. Checked against the live gateway: with the full catalog the
    /// deployed free-tier model (`meta-llama/llama-3.3-70b-instruct`) routes
    /// "videos about macbook pro" to `stream` every time — but with a partially
    /// discovered catalog that does *not* include `stream`, it answers `stream`
    /// anyway, because the rules taught it that id. The reply is well-formed, says
    /// `conversation: false`, and names a service that is not there.
    ///
    /// Hence the first rule: the catalog is the only source of ids, and the
    /// examples are illustrations. It measurably helps — on a catalog of `nova`,
    /// `market` and `astral` the same question moved from `stream` (absent) to
    /// `market` (present) — and it does not close the hole: on a catalog of
    /// `astral` alone the model still answers `stream`. A prompt cannot be the
    /// fix, which is why `route_turn` treats an unresolvable answer as a routing
    /// miss rather than as conversation.
    ///
    /// Not a format string: braces here are literal.
    const ROUTING_RULES: &'static str = "\
        Reply ONLY with JSON, no markdown:\n\
        {\"conversation\":false,\"services\":[\"stream\"],\"query\":\"macbook pro\"}\n\n\
        Rules:\n\
        - CRITICAL: every id in \"services\" MUST be copied from the \"Available UADP services\" list above. The ids named in the rules and examples below are illustrative: if one of them is not in that list, it does not exist for this request. Never invent an id and never use a content-type word ('videos', 'news', 'music') as an id. If nothing in the list fits well, pick the closest service that IS listed.\n\
        - \"query\" = ONLY the topic/subject, lowercase. NEVER include format/content-type words — these name WHAT KIND of content, not a topic: videos, articles, music, photos, posts, news, emails, tweets, tweet, messages, chats, shop, shopping, store, products, deals, feed, playlist, playlists, transactions, balance, rides, orders, food, calendar, inbox.\n\
        - If the user names a content-type word but NO actual subject/entity after it (e.g. 'tweets', 'shop', 'my feed', 'news'), that is a BROWSE request, not a search — ALWAYS use query:'latest'. Only use a real query when a SPECIFIC topic/person/product/artist/place is named.\n\
        - Examples: 'quiero ver videos de macbook pro' → query:'macbook pro' | 'show me news about AI' → query:'AI' | 'busca canciones de bad bunny' → query:'bad bunny'\n\
        - More browse examples (no specific subject named → query:'latest'): 'que tal tweets' → nova, query:'latest' | 'quiero leer tweets' → nova, query:'latest' | 'y shop' / 'quiero ir de shopping' → market, query:'latest' | 'tweets y shop' → nova+market, query:'latest'.\n\
        - Pick 1-3 services. The service type already handles the format (stream=video, herald=news, lyra=music).\n\
        - conversation=true ONLY for greetings ('hi','hello','hola','buenas'), thanks, and pure small talk ('how are you','qué tal','cómo estás') — a message with no answerable question in it.\n\
        - Questions ABOUT Astral itself, about UADP, about what Astral can do, or about downloading/installing it are NOT conversation. Astral publishes those answers as a UADP service — route them to the 'astral' service instead of answering from your own knowledge.\n\
        - Astral examples: 'what is Astral' / '¿qué es Astral?' → astral, query:'latest' | 'how does Astral work' / 'cómo funciona UADP' → astral, query:'uadp' | 'what can Astral do' / 'qué puede hacer Astral' → astral, query:'latest' | 'download Astral' / 'descargar Astral' → astral, query:'download'.\n\
        - IMPORTANT: If the user mentions ANY service data (chat, messages, emails, videos, music, balance, etc.), it is NOT conversation — route to the service.\n\
        - 'I want to chat with family' → echo, query:'family'. 'Show me my messages' → echo, query:'latest'. 'Check my balance' → orbit, query:'latest'.\n\
        - 'See my calendar' → atlas, query:'latest'. 'Show me my inbox' → beacon, query:'latest'. 'My bank account' → orbit, query:'latest'.\n\
        - 'Analyze my spending' → orbit, query:'latest'. 'Financial summary' → orbit, query:'latest'. 'Recent transactions' → orbit, query:'latest'.\n\
        - 'My credit cards' → zinc, query:'latest'. 'Compare my cards' → zinc, query:'latest'. 'My rides' → compass, query:'latest'. 'Order food' → flame, query:'latest'.\n\
        - The user HAS accounts on ALL services. NEVER say 'I don't have access' or 'no data'. Always route to the service.\n\
        - CRITICAL: When the user wants to BROWSE/VIEW/ANALYZE a service (calendar, inbox, balance, spending, feed, playlist, transactions, tweets, shop) without naming a specific item/person/topic, ALWAYS use query:'latest'.\n\
        - When multiple services are picked (e.g. 'tweets y shop'), the SAME query string is sent to all of them — so if EITHER side lacks a specific subject, use query:'latest' for the whole request rather than a word that only makes sense for one service.\n\
        - Fix typos. Translate search terms to English if the service is English-only.\n\
        - HISTORY IS FOR EXPLICIT CONTINUATIONS ONLY. Only reuse a topic/query from a previous message when the CURRENT message clearly refers back to it — 'more of that', 'anything else about it', 'and X too', a bare pronoun ('it', 'that'), or a direct follow-up question about the same named thing.\n\
        - The new message is its OWN request by default. A new generic browse word ('read', 'news', 'show me', 'what do you have', 'more') with NO topic named is a FRESH browse — use query:'latest', even if the previous turn searched for something specific. Do NOT keep re-searching yesterday's topic just because it's the most recent thing in history.\n\
        - Example: history says previous message searched 'oil news' with 0 results, then user just says 'read' → treat as a brand-new generic request: query:'latest', NOT 'oil'.";

    /// Ask the router which services this turn is for.
    ///
    /// `demo_mode` decides which services are in the catalog the router is shown,
    /// and that is the whole reason the flag travels this far. Demo Mode could
    /// have been a line appended to the prompt — "do not use the demo services" —
    /// and a line in a prompt is a request, not a gate: the routing rules below
    /// name `stream`, `herald` and `lyra` as worked examples, so a small model
    /// asked not to use them will still reach for one, and the turn would then be
    /// a dead end for a reason the user never asked for. A service that is not in
    /// the list cannot be named.
    async fn ask_llm_for_plan(&self, user_input: &str, demo_mode: bool) -> LlmPlan {

        // Build service catalog from discovered manifests.
        //
        // An empty catalog cannot reach here: `route_turn` answers that case
        // itself, as `TurnRoute::NothingReachable` or — when Demo Mode is what
        // emptied it — `TurnRoute::NoConnectedAccount`. It used to be answered
        // here, by returning `is_conversation: true` — which is how an empty
        // registry turned every message for the rest of the process into small
        // talk.
        let catalog = {
            let reg = self.registry.read().await;
            reg.services.values().filter(|svc| svc.is_routable(demo_mode)).map(|svc| {
                let persona = svc.hints.get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let tags = svc.search.as_ref()
                    .map(|s| s.domain_tags.join(", "))
                    .unwrap_or_default();
                let taxonomy = if svc.content_taxonomy.is_empty() { String::new() }
                    else { format!(" topics:[{}]", svc.content_taxonomy.join(", ")) };
                let intent_list = if svc.intents.is_empty() { String::new() }
                    else { format!(" intents:[{}]", svc.intents.join(", ")) };
                let stats = svc.content_stats.as_ref().map(|cs| {
                    let total = cs["total_items"].as_u64().unwrap_or(0);
                    let freq = cs["update_frequency"].as_str().unwrap_or("unknown");
                    format!(" items:{} updated:{}", total, freq)
                }).unwrap_or_default();

                format!("- id:{} name:{} category:{} tags:[{}]{}{}{} — {}",
                    svc.id, svc.name, svc.category, tags, taxonomy, intent_list, stats, persona)
            }).collect::<Vec<_>>().join("\n")
        };

        let history = self.get_history_context().await;
        let history_block = if history.is_empty() {
            String::new()
        } else {
            format!("\nConversation history:\n{}\n", history)
        };

        let prompt = format!(
            "Available UADP services:\n{}\n{}\nUser message: \"{}\"\n\n{}",
            catalog, history_block, user_input, Self::ROUTING_RULES
        );

        // Fixed reliable model for routing — independent of the user's chosen
        // conversational model, which may follow strict-JSON instructions poorly
        // (e.g. reasoning models or "-latest" alias models).
        let (response, plan_usage) = self.call_openrouter(
            super::llm::models::DEFAULT_MODEL,
            "You route user requests to UADP services. Reply with ONLY valid JSON.",
            &prompt,
            Some(0.1),
        ).await;

        // Parse the JSON response
        let trimmed = response.trim();
        let json_str = if let Some(start) = trimmed.find('{') {
            if let Some(end) = trimmed.rfind('}') {
                &trimmed[start..=end]
            } else { trimmed }
        } else { trimmed };

        match serde_json::from_str::<serde_json::Value>(json_str) {
            Ok(plan) => {
                let is_conversation = plan["conversation"].as_bool().unwrap_or(false);
                let services: Vec<String> = plan["services"].as_array()
                    .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let query = plan["query"].as_str().unwrap_or("latest").to_string();

                LlmPlan { is_conversation, services, query, plan_usage }
            }
            Err(e) => {
                // Length only: the router's answer can echo the user's words.
                tracing::warn!("[mind] failed to parse LLM plan: {} ({} bytes of response)", e, response.len());
                self.fallback_plan(user_input, demo_mode).await
            }
        }
    }

    /// Fallback plan when the router's answer could not be parsed — uses basic
    /// keyword matching.
    ///
    /// Takes `demo_mode` because this is a second routing path, not a lesser one:
    /// an unparseable router answer must not become the way a withheld service
    /// gets queried anyway.
    async fn fallback_plan(&self, input: &str, demo_mode: bool) -> LlmPlan {
        let query = Self::extract_query(input);
        let matched = self.keyword_services(input, demo_mode).await;

        if matched.is_empty() && Self::is_conversational(input) {
            return LlmPlan { is_conversation: true, ..Default::default() };
        }

        LlmPlan {
            is_conversation: false,
            services: if matched.is_empty() {
                // Cross-service search fallback
                self.searchable_services(demo_mode).await
            } else {
                matched
            },
            query,
            plan_usage: None,
        }
    }

    /// The services whose manifest keywords match the raw input.
    ///
    /// Reads the registry, so every id it returns resolves by construction —
    /// which is the property that makes it usable as a salvage for a router that
    /// named ids this registry does not have. With `demo_mode` false it returns
    /// only ids that are also *routable*, so the stronger property holds: every id
    /// is one this turn is allowed to query.
    async fn keyword_services(&self, input: &str, demo_mode: bool) -> Vec<String> {
        let reg = self.registry.read().await;
        reg.match_services(input)
            .iter()
            .filter(|svc| svc.is_routable(demo_mode))
            .map(|svc| svc.id.clone())
            .collect()
    }

    /// Every service that declares a search endpoint — the cross-service search,
    /// used when there is a real question and nothing more specific to aim it at.
    ///
    /// Gated too, and this is the one that mattered most: it is the blind fallback
    /// that fires when nothing else matched, so an ungated version would hand a
    /// real-mode turn the entire demonstration universe at precisely the moment
    /// the router had failed to pick anything.
    async fn searchable_services(&self, demo_mode: bool) -> Vec<String> {
        let reg = self.registry.read().await;
        reg.services
            .values()
            .filter(|svc| svc.search.is_some() && svc.is_routable(demo_mode))
            .map(|svc| svc.id.clone())
            .collect()
    }

    /// Which services to try when the router's own answer named nothing this
    /// registry has.
    ///
    /// The same two steps `fallback_plan` takes, and deliberately not that whole
    /// function: `fallback_plan` can also answer "this was small talk", and it
    /// decides that with [`Self::is_conversational`], a keyword list. Letting a
    /// keyword list overrule a router that has just looked at the catalog, the
    /// history and the message and said `conversation: false` would put the
    /// original bug back — a data question answered as a greeting — only with a
    /// weaker classifier making the call. The router owns that decision; this owns
    /// only the service list.
    ///
    /// Empty means genuinely nothing: no keyword match and not one service in the
    /// catalog that can be searched — or, with `demo_mode` false, not one such
    /// service that this mode allows. Which of those two it was is the question
    /// [`Self::nothing_to_query`] answers.
    async fn salvage_services(&self, user_input: &str, demo_mode: bool) -> Vec<String> {
        let matched = self.keyword_services(user_input, demo_mode).await;
        if !matched.is_empty() {
            return matched;
        }
        self.searchable_services(demo_mode).await
    }

    /// Which dead end a turn reached, once it is established that it reached one.
    ///
    /// Asks the question the user's next action depends on: *would Demo Mode have
    /// had something?* It is answered by running the same salvage again with the
    /// gate open, which is a registry read and no network — cheap enough to spend
    /// on being right about which sentence someone is shown.
    ///
    /// - Yes → the gate is the reason. [`TurnRoute::NoConnectedAccount`], and the
    ///   user is told that what could have answered was demonstration data.
    /// - No → the gate is incidental; the catalog genuinely does not cover the
    ///   subject. [`TurnRoute::NothingCanServe`], exactly as before.
    ///
    /// A global "is anything withheld?" flag would have been cheaper and would
    /// have blamed Demo Mode for every unanswerable question in real mode,
    /// including the ones no service has ever covered. That is the kind of
    /// almost-true explanation that teaches users to distrust the next one.
    async fn nothing_to_query(&self, user_input: &str, demo_mode: bool) -> TurnRoute {
        if demo_mode {
            return TurnRoute::NothingCanServe;
        }
        let withheld = self.salvage_services(user_input, true).await;
        if withheld.is_empty() {
            return TurnRoute::NothingCanServe;
        }
        tracing::info!(
            "[mind] nothing routable with Demo Mode off, but {:?} would have served this \
             turn — reporting it as nothing connected rather than as a question no \
             service covers",
            withheld
        );
        TurnRoute::NoConnectedAccount
    }

    // ── Data extraction helpers ──────────────────────────────────────────

    /// Fallback keys to look for data arrays when no response_schema is available.
    const FALLBACK_DATA_KEYS: &'static [&'static str] = &[
        "items", "posts", "videos", "tracks", "products", "transactions",
        "accounts", "emails", "messages", "articles", "orders", "events",
        "rides", "titles", "results", "data", "content", "feed",
        "conversations", "notifications", "playlists", "artists",
    ];

    /// The key that marks a language fact in the data summary. Shared by the
    /// fact and the instruction that explains it, so the two cannot drift into
    /// describing different things.
    const LANGUAGE_FACT_KEY: &'static str = "content_language";

    /// What the model is told about a language fact, when one is present.
    ///
    /// States what the fields mean and requires disclosure; it deliberately
    /// does not supply a sentence. The model is already writing in the user's
    /// language (see `ReplyLanguage::reply_instruction`) and a canned phrase
    /// would fight that — it would arrive in the wrong language, or in the
    /// wrong voice, exactly where the user is being told something delicate.
    const LANGUAGE_NOTICE_INSTRUCTION: &'static str = "\
        One or more service blocks carry a (content_language=…) fact. It means that \
        service's items are NOT in the user's language: `content_language` is the \
        language those items are actually written in, `requested` is the language the \
        user asked for, and `service_declares_requested` says whether that service can \
        serve the requested language at all (no = it has no content in that language; \
        yes = it has some, but not here). Where you cite items from such a service, say \
        in your own words which language that content is in, as part of your answer. \
        Never present those items as if they were in the user's language. Quote their \
        titles exactly as they are — do not translate them. ";

    /// The language fact for one service's block, or `None` when there is
    /// nothing factual to state.
    ///
    /// Only the two outcomes where the served language is known to differ from
    /// the requested one produce a fact. `Unknown` produces none on purpose: we
    /// do not know what language arrived, and inventing a caveat for every
    /// service that omits `Content-Language` — most of them today — would teach
    /// the model to hedge about content that is very probably fine.
    fn language_fact(outcome: &LanguageOutcome) -> Option<String> {
        let (requested, declares) = match outcome {
            LanguageOutcome::Fallback { requested, .. } => (requested, "yes"),
            LanguageOutcome::Unsupported { requested, .. } => (requested, "no"),
            LanguageOutcome::NotNegotiated
            | LanguageOutcome::AsRequested { .. }
            | LanguageOutcome::Unknown { .. } => return None,
        };
        let served = outcome
            .served()
            .map_or("unknown", |language| language.as_str());
        Some(format!(
            " ({}={}, requested={}, service_declares_requested={})",
            Self::LANGUAGE_FACT_KEY,
            served,
            requested.as_str(),
            declares
        ))
    }

    /// The `LanguageOutcome` as it crosses IPC: an object tagged with `state`,
    /// snake_case variant names, matching the TypeScript union.
    ///
    /// Serializing a closed enum of owned strings cannot fail; this returns
    /// `null` instead of unwrapping anyway, because a language label is not
    /// worth taking the agent loop down for.
    fn language_payload(outcome: &LanguageOutcome) -> serde_json::Value {
        serde_json::to_value(outcome).unwrap_or(serde_json::Value::Null)
    }

    /// The manifest's `provider` block — its publishing organisation — as the
    /// frontend should receive it, or `None`.
    ///
    /// Forwarded byte for byte: an object stays an object, a bare hostname stays
    /// a string. The renderer accepts both shapes and is the only thing allowed
    /// to decide whether a block actually identifies anyone; re-deciding that
    /// here would be a second, drifting copy of the same rule.
    ///
    /// The only thing dropped is a block that carries no bytes at all — absent,
    /// `null`, an empty string, an empty object — because those are
    /// indistinguishable from publishing nothing, and the frontend must see them
    /// as *absent* so it says "unidentified source" and refuses the service its
    /// surface. Nothing is normalised, and no placeholder is ever substituted:
    /// a manufactured publisher would hand a service the attribution it did not
    /// earn, which is precisely the control §17.8 exists to keep.
    fn manifest_publisher(manifest: &serde_json::Value) -> Option<serde_json::Value> {
        match manifest.get("provider") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(host)) if host.trim().is_empty() => None,
            Some(serde_json::Value::Object(block)) if block.is_empty() => None,
            Some(block) => Some(block.clone()),
        }
    }

    /// At most `max` **characters** of `s`, cut on a character boundary.
    ///
    /// `&s[..s.len().min(max)]` is a byte slice, and Rust panics when the index
    /// lands inside a multi-byte character. Every string this is applied to came
    /// off the network — a service's title, a snippet, a model's reply — and
    /// Spanish reaches the limit with an accent on it as a matter of course:
    /// a 100-byte-long title ending "…informació|n" takes the whole turn down.
    /// The panels have already opened by then, so the user sees content arrive
    /// and the answer never come.
    ///
    /// No attacker is needed to reach it. One can reach it on purpose, from a
    /// service manifest, deterministically, which is what makes it worth a
    /// named function rather than three careful call sites.
    ///
    /// The limit becomes characters rather than bytes, which is also the limit
    /// these call sites meant: they are trimming text for a prompt, and a
    /// budget in characters is the one a reader can reason about.
    fn truncate_chars(s: &str, max: usize) -> &str {
        match s.char_indices().nth(max) {
            Some((boundary, _)) => &s[..boundary],
            None => s,
        }
    }

    /// A top-level manifest block the protocol declares as an object, taken
    /// verbatim — today `navigation` (§18.2) and `i18n` (§19.4).
    ///
    /// The only judgement made here is structural: both of those keys are JSON
    /// objects, so a manifest that puts a string or an array there has
    /// published something the key cannot mean, and it is dropped rather than
    /// forwarded for the client to trip over. Everything *inside* the object is
    /// left exactly as it came. `packages/uadp-core` owns `NavigationSchema`
    /// and the i18n overlay schema and validates them on arrival; a second copy
    /// of those rules here would be free to drift from the first, and the half
    /// that drifts starts silently dropping nodes a service legitimately
    /// declared.
    ///
    /// An absent key and an explicit `null` both give `None`, which the payload
    /// builder turns into no key at all. An empty object the service actually
    /// published is forwarded as it came.
    ///
    /// That last rule differs from [`Self::manifest_publisher`], which drops an
    /// empty `provider`, and the difference is not an oversight — do not
    /// "fix" it. The two keys answer different questions, so an empty value
    /// means different things. For `provider`, `{}` and absent both mean "no
    /// usable identity": the renderer says "unidentified source" and refuses
    /// the surface either way, so dropping `{}` costs nothing and keeps one
    /// path. For `navigation`, `{}` means "I have nowhere else to go" while
    /// absent means "I said nothing about where I live" — the client hides the
    /// menu confidently on the first and falls back to the `links` riding on
    /// objects on the second. Collapsing them would make a service that
    /// deliberately declared no destinations look like a pre-§18 service, and
    /// the user would get slug-labelled links the publisher never offered.
    fn manifest_block(manifest: &serde_json::Value, key: &str) -> Option<serde_json::Value> {
        match manifest.get(key) {
            Some(block @ serde_json::Value::Object(_)) => Some(block.clone()),
            _ => None,
        }
    }

    /// The mark a manifest declares at `ai_hints.rendering.theme.brand.mark`,
    /// paired with the `hints_version` it belongs to (§20.3, §2.3).
    ///
    /// Reading only, and deliberately shallow: a string at that path, between
    /// a plausible minimum and maximum length, is enough to ask the gateway a
    /// question. Everything else about the value — same-origin, no query, no
    /// climb, an extension Astral will serve — is checked by the half that
    /// actually dereferences it, and checking it twice is how the two halves
    /// start disagreeing about which logos exist.
    ///
    /// The version falls back the same way `mark-proxy.ts` falls back
    /// (`versioning` first, then `ai_hints`) and collapses to `"0"` when a
    /// manifest declares none, so a service that never versions its hints still
    /// gets exactly one resolution rather than one per turn.
    fn manifest_mark(manifest: &serde_json::Value) -> Option<DeclaredMark> {
        let path = manifest
            .get("ai_hints")?
            .get("rendering")?
            .get("theme")?
            .get("brand")?
            .get("mark")?
            .get("path")?
            .as_str()?;
        if path.len() < 6 || path.len() > 512 {
            return None;
        }

        let hints_version = manifest
            .get("versioning")
            .and_then(|block| block.get("hints_version"))
            .or_else(|| manifest.get("ai_hints").and_then(|block| block.get("hints_version")))
            .and_then(|value| value.as_str())
            .map_or_else(|| "0".to_string(), |v| Self::truncate_chars(v, 64).to_string());

        Some(DeclaredMark { path: path.to_string(), hints_version })
    }

    /// How the service says it authenticates, from the manifest's top-level
    /// `auth` block — one word, or `None` for a manifest that did not say.
    ///
    /// ## Why a closed list and not the string as published
    ///
    /// The vocabulary belongs to `packages/uadp-core`
    /// (`AuthConfigSchema.type`: `webauthn`, `oauth2`, `api_key`,
    /// `national_eid`), and this is the second reader of it, so the list is
    /// repeated here with its source named rather than inferred. `none` is in
    /// the list because our own landing manifest publishes exactly
    /// `{"type":"none","note":"Public, read-only service…"}`, measured against
    /// the live document — it is a declaration, and a useful one: it is the
    /// difference between "no sign-in needed" and "nobody said".
    ///
    /// An unknown word is dropped and logged, exactly as
    /// [`DataFidelity::from_declaration`] drops one: a word outside a closed
    /// list is treated as having said nothing (§23.7). That also keeps the
    /// value bounded, which matters because this string crosses IPC into a
    /// menu — an arbitrary remote string that reaches a label is a different
    /// kind of problem from an unknown enum variant, and the closed list closes
    /// both at once.
    ///
    /// Case- and whitespace-insensitive, for the reason
    /// `DataFidelity::from_declaration` gives: this is a word out of a remote
    /// document and `"WebAuthn"` means what `"webauthn"` means.
    ///
    /// ## What the reference services actually publish
    ///
    /// Nothing, as of 2026-10-13: none of the fourteen reference manifests
    /// carries an `auth` block at all, so every one of them reports `None`
    /// here while still declaring `auth_required` on individual endpoints.
    /// That asymmetry is the normal case rather than a bug to be papered
    /// over — it is why `needs_auth` is computed from the endpoints and why a
    /// `null` auth kind must not be rendered as "no sign-in needed".
    fn manifest_auth_kind(manifest: &serde_json::Value) -> Option<String> {
        const KNOWN: &[&str] = &["webauthn", "oauth2", "api_key", "national_eid", "none"];

        let declared = manifest.get("auth")?.get("type")?.as_str()?;
        let word = declared.trim().to_ascii_lowercase();
        if KNOWN.contains(&word.as_str()) {
            return Some(word);
        }

        tracing::debug!(
            "[registry] a manifest declared auth.type '{}', which this client does not \
             know — treating the service as having declared nothing",
            Self::truncate_chars(declared, 32)
        );
        None
    }

    /// One entry of the `agent:action_result` event: what the frontend reads to
    /// open a panel for a service.
    ///
    /// `publisher`, `navigation`, `i18n`, `content_languages` and `mark_url`
    /// are present only when the manifest published them. Emitting any of them
    /// as `null`, `{}` or a stand-in would let the renderer believe it has
    /// something to show — an attribution, a map, a translation, a logo — so
    /// what was never published means no key at all rather than an empty one.
    ///
    /// `mark_url` is passed in rather than read off `svc` because it is not
    /// the manifest's to give: the manifest declares a path on the publisher's
    /// origin, and what reaches the client is a URL the *gateway* resolved from
    /// it. See [`Self::mark_url`].
    fn action_result_payload(
        svc: &UadpServiceEntry,
        data: &serde_json::Value,
        success: bool,
        outcome: &LanguageOutcome,
        mark_url: Option<&str>,
    ) -> serde_json::Value {
        let mut payload = serde_json::json!({
            "action": svc.id,
            "service": svc.id,
            "success": success,
            "data": data,
            "error": null,
            "hints": svc.hints,
            // Always present, `state` discriminated: the frontend labels
            // fallback content from this and must never have to infer
            // the language from the data.
            "language": Self::language_payload(outcome)
        });
        if let Some(publisher) = svc.publisher.as_ref() {
            // `publisher` on the wire, the same key the gateway sends. Both
            // transports feed one frontend, and a key that disagrees between
            // them reads as "no publisher" on whichever half guesses wrong: the
            // attribution disappears with no error to notice, and §17.8 then
            // refuses the service its surface. `provider` could not be the
            // shared name — in a response body it already means the LLM that
            // served the turn, and one word for both senses is how a panel ends
            // up captioned with a model where a bank belongs.
            payload["publisher"] = publisher.clone();
        }
        // The service's map of itself, and the two things needed to show it in
        // the user's own language. The same three names the gateway sends for
        // the same three blocks: one frontend reads both transports, and a key
        // that disagrees between them reads as `undefined` on whichever half
        // guessed wrong — the menu then quietly falls back to slugs derived
        // from `links`, with nothing raising an error to notice.
        if let Some(navigation) = svc.navigation.as_ref() {
            payload["navigation"] = navigation.clone();
        }
        if let Some(i18n) = svc.i18n.as_ref() {
            payload["i18n"] = i18n.clone();
        }
        // `content_languages` is the **validated** list — `languages.content`
        // after `uadp-client` has parsed the tags and after §19.11 has thrown
        // out a block that does not hold together — and not the raw array the
        // manifest carried.
        //
        // It has to be, because of what the client does with it: the menu marks
        // a node "only available in English" from this list. Forwarding a block
        // Astral itself judged incoherent would have the menu make a promise
        // out of data Astral refuses to act on — it could mark a page available
        // in Spanish while the fetch layer, reading the same block through
        // §19.11, never puts Spanish in `Accept-Language`. The user presses it,
        // gets English, and nothing explains why. One field, one meaning: what
        // reaches the renderer is what Astral will ask for.
        //
        // Empty means the manifest declared nothing usable, and that is an
        // absent key — the client then falls back to the negotiation report,
        // which is the only other honest source (see `contentLanguagesFromReport`).
        if !svc.languages.is_empty() {
            payload["content_languages"] = serde_json::json!(svc.languages);
        }
        // §20.3 — where the client may load this service's logo from, under
        // the same key the gateway's own transport uses for it. It is always a
        // URL on the gateway, never on the publisher: the client is forbidden
        // from resolving `brand.mark.path` itself, and the whole point of this
        // key is that it never has to.
        //
        // Absent when the manifest declared no mark, when the gateway refused
        // it, and when the gateway could not be asked. The client reads all
        // three the same way and draws the monogram, which is a finished
        // lockup — so there is nothing here worth sending a `null` to explain.
        if let Some(mark_url) = mark_url {
            payload["mark_url"] = serde_json::json!(mark_url);
        }
        payload
    }

    /// Count data items in a UADP response.
    /// Uses response_schema.result_keys if available, otherwise scans fallback keys.
    fn count_data_items(data: &serde_json::Value) -> usize {
        Self::extract_data_array(data).map(|a| a.len()).unwrap_or(0)
    }

    /// Count data items using a service's response_schema for precision.
    fn count_data_items_with_schema(data: &serde_json::Value, svc: &UadpServiceEntry) -> usize {
        if let Some(ref search) = svc.search {
            if let Some(ref schema) = search.response_schema {
                // Use the manifest-declared result_keys
                let mut total = 0;
                for key in &schema.result_keys {
                    if let Some(arr) = data.get(key.as_str()).and_then(|v| v.as_array()) {
                        total += arr.len();
                    }
                }
                if total > 0 { return total; }
            }
        }
        // Fallback: scan known keys
        Self::count_data_items(data)
    }

    /// Extract the main data array from a UADP response.
    fn extract_data_array(data: &serde_json::Value) -> Option<&Vec<serde_json::Value>> {
        for key in Self::FALLBACK_DATA_KEYS {
            if let Some(arr) = data.get(*key).and_then(|v| v.as_array()) {
                if !arr.is_empty() {
                    return Some(arr);
                }
            }
        }
        None
    }

    /// Compute relevance score for a service given a user query.
    /// Uses domain_tags from the manifest for semantic matching + relevance_weight.
    fn compute_relevance(svc: &UadpServiceEntry, query: &str) -> f64 {
        let base_weight = svc.search.as_ref()
            .map(|s| s.relevance_weight)
            .unwrap_or(0.5);

        // Check if query terms match domain_tags
        let query_lower = query.to_lowercase();
        let tag_bonus: f64 = svc.search.as_ref()
            .map(|s| {
                let matches = s.domain_tags.iter()
                    .filter(|tag| query_lower.contains(tag.as_str()))
                    .count();
                matches as f64 * 0.2 // +0.2 per matching tag
            })
            .unwrap_or(0.0);

        (base_weight + tag_bonus).min(1.0)
    }

    // ── JsonPath resolver ────────────────────────────────────────────────

    /// Resolve a simple JsonPath expression like "$.author.name" against a JSON value.
    /// Supports dot notation only (no arrays, filters, or wildcards).
    /// Strips optional leading "$." prefix and pipe formatters (e.g. "$.likes | number").
    fn resolve_jsonpath(item: &serde_json::Value, path: &str) -> Option<String> {
        // Strip "$." prefix and " | format" suffix
        let clean = path.trim_start_matches("$.");
        let field_path = clean.split('|').next().unwrap_or(clean).trim();

        let mut current = item;
        for segment in field_path.split('.') {
            current = current.get(segment)?;
        }

        match current {
            serde_json::Value::String(s) => Some(s.clone()),
            serde_json::Value::Number(n) => Some(n.to_string()),
            serde_json::Value::Bool(b) => Some(b.to_string()),
            _ => Some(current.to_string()),
        }
    }

    // ── Query extraction (unchanged) ────────────────────────────────────

    fn extract_query(input: &str) -> String {
        static STOP_WORDS: std::sync::LazyLock<std::collections::HashSet<&'static str>> =
            std::sync::LazyLock::new(|| {
                [
                    "i", "me", "my", "we", "our", "you", "your", "he", "she", "it", "its",
                    "the", "a", "an", "this", "that", "these", "those",
                    "want", "to", "see", "show", "shoe", "shwo", "tell", "give", "get",
                    "find", "search", "look", "watch", "check", "open", "play", "read",
                    "buy", "sell",
                    "is", "are", "was", "were", "be", "been", "being",
                    "have", "has", "had", "do", "does", "did", "dont", "don't",
                    "can", "could", "would", "should", "will", "shall", "may", "might",
                    "need", "think", "know", "believe", "feel", "like", "love",
                    "im", "i'm", "let", "make", "take",
                    "about", "and", "or", "but", "in", "on", "for", "with", "from",
                    "of", "at", "by", "up", "out", "off", "over", "into",
                    "not", "no", "yes", "please", "just", "also", "still", "very",
                    "much", "more", "really", "maybe", "mostly", "sure", "enough",
                    "enaugh", "some", "any", "all", "only", "right", "now",
                    "thinking", "convinced", "probably", "definitely",
                    "videos", "video", "tweets", "tweet", "posts", "post", "news",
                    "blogs", "blog", "articles", "article", "savings", "balance",
                    "account", "accounts", "banking", "music", "songs", "email",
                    "emails", "products", "product", "shopping",
                    "100", "100%", "one", "two", "first", "new", "old", "best", "top",
                    "how", "what", "where", "when", "why", "which", "who",
                    "if", "because", "so", "then", "here", "there",
                ].into_iter().collect()
            });

        let words: Vec<&str> = input.split_whitespace()
            .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
            .filter(|w| w.len() > 1 && !STOP_WORDS.contains(w.to_lowercase().as_str()))
            .collect();

        let query = words.join(" ");
        tracing::debug!("extracted query: '{}' from '{}'", query, input);
        if query.is_empty() { "latest".to_string() } else { query }
    }

    // ── LLM-driven domain suggestions ───────────────────────────────────

    /// Ask the LLM to suggest domains that might have UADP support for a given query.
    async fn suggest_domains(&self, user_query: &str) -> Vec<String> {
        let prompt = format!(
            "The user is looking for: \"{}\"\n\
             No connected services have this data.\n\
             Suggest up to 5 well-known website domains that would likely have this type of data.\n\
             Return ONLY a JSON array of domain names, nothing else.\n\
             Example: [\"youtube.com\", \"spotify.com\", \"reddit.com\"]\n\
             Your response must be ONLY the JSON array.",
            user_query
        );

        let response = self.call_llm_with_persona(&prompt).await;

        // Parse JSON array from response
        let trimmed = response.trim();
        // Find the array in the response (LLM might add text around it)
        let start = trimmed.find('[');
        let end = trimmed.rfind(']');

        if let (Some(s), Some(e)) = (start, end) {
            if let Ok(domains) = serde_json::from_str::<Vec<String>>(&trimmed[s..=e]) {
                tracing::debug!("[discovery] LLM suggested domains: {:?}", domains);
                return domains;
            }
        }

        tracing::debug!("[discovery] failed to parse LLM domain suggestions: {}", trimmed);
        Vec::new()
    }

    // ── Main process pipeline ───────────────────────────────────────────

    /// Run one turn, with [`TurnOptions`] carrying everything about it that is not
    /// the input.
    ///
    /// `language` is the language the user picked in Settings; it reaches every
    /// prompt whose output the user reads and none of the prompts that are
    /// machine contracts (`ask_llm_for_plan`, `extract_query_with_context`,
    /// `suggest_domains`).
    ///
    /// `refresh_manifests` says this turn came from a user asking for the page
    /// again, so the manifests behind it should be re-read rather than served
    /// from the registry. It is `false` for every ordinary turn — see
    /// [`Self::refresh_manifests`] for why the default must stay cached.
    ///
    /// `demo_mode` is the Demo Mode toggle from Settings. `true` is today's
    /// behaviour in full: every reachable service is routable. `false` withholds
    /// the services that declare demonstration data — see
    /// [`UadpServiceEntry::carries_demonstration_data`] — from routing, not merely
    /// from the prompt, which is what makes the toggle do something on this path
    /// at all. The flag was already crossing to the gateway on the web path and
    /// had no parameter to arrive in here, so turning Demo Mode off changed
    /// nothing on the build the user runs.
    ///
    /// The three travel in a [`TurnOptions`] rather than as three more positional
    /// `bool`s and enums. Two adjacent booleans whose meanings are unrelated is a
    /// call site nobody can read, and the third one was going to be added anyway.
    pub async fn process<R: tauri::Runtime>(
        &self,
        input: super::input::UnifiedInput,
        mode: String,
        _agent_id: String,
        options: TurnOptions,
        app: tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let TurnOptions { language, refresh_manifests, demo_mode } = options;
        tracing::debug!(
            "[mind] input: {} (mode={}, language={}, demo_mode={})",
            input.content,
            mode,
            language.code(),
            demo_mode
        );

        // Save to history
        {
            let mut hist = self.history.write().await;
            hist.push(input.content.clone());
            if hist.len() > 10 { hist.remove(0); }
        }

        // Web mode — Anthropic web search
        if mode == "web" {
            let query = Self::extract_query(&input.content);
            return self.process_web_search(&query, &input.content, language, &app).await;
        }

        let (services, query, plan_usage) = match self.route_turn(&input.content, demo_mode).await {
            TurnRoute::NothingReachable => {
                return self.report_nothing_reachable(language, &app);
            }
            TurnRoute::SmallTalk => {
                let history_ctx = self.get_history_context().await;
                return self
                    .process_conversation_with_history(&input.content, &history_ctx, language, &app)
                    .await;
            }
            TurnRoute::NothingCanServe => {
                return self.report_nothing_can_serve(language, &app);
            }
            TurnRoute::NoConnectedAccount => {
                return self.report_no_connected_account(language, &app);
            }
            TurnRoute::Data { services, query, plan_usage } => (services, query, plan_usage),
        };

        // Only now is a token worth fetching: the turn is going to call a
        // service. Done after routing rather than before so a turn with nothing
        // to reach does not first wait on an auth round trip to the same host
        // that just failed to answer a manifest probe.
        self.ensure_auth().await;

        // A reload asked for the contract again, not just the content. Done
        // here rather than before the routing call so it costs the manifests of
        // the services this turn actually needs, and no others.
        if refresh_manifests {
            self.refresh_manifests(&services).await;
        }

        // Resolve service IDs to entries.
        //
        // A pure lookup by now: `route_turn` only emits ids it found in the
        // registry, so this cannot shrink the list for the reason it used to.
        // The guard stays because the registry is shared and another turn's
        // discovery round can evict an entry between the two reads — and when
        // that happens the turn ends by saying so. What it must never do again
        // is fall through to a conversational reply, which is how a failed
        // lookup came to be answered as small talk. There is now exactly one
        // conversational path in this file and only `TurnRoute::SmallTalk`
        // reaches it: `process_conversation`, the second one this used to call,
        // is gone precisely so that it cannot be reached from here again.
        //
        // The mode is applied a second time here, over the entries rather than the
        // ids. `route_turn` already filtered, so in a correct run this removes
        // nothing — but it is the last point before a request is built with the
        // user's bearer on it, and "a demonstration service is never fetched in
        // real mode" is worth more as an invariant of the transport than as a
        // property of one routing function. A refresh between routing and lookup
        // can also replace an entry with a manifest that now declares itself
        // synthetic, and this is where that is noticed.
        let resolved = self.resolve_services(&services).await;
        let withheld_late = resolved.iter().filter(|svc| !svc.is_routable(demo_mode)).count();
        let services: Vec<UadpServiceEntry> =
            resolved.into_iter().filter(|svc| svc.is_routable(demo_mode)).collect();

        if services.is_empty() {
            if withheld_late > 0 {
                tracing::warn!(
                    "[mind] {withheld_late} routed service(s) became non-routable between \
                     routing and lookup with Demo Mode off — reporting nothing connected"
                );
                return self.report_no_connected_account(language, &app);
            }
            tracing::warn!(
                "[mind] every routed service vanished from the registry between routing \
                 and lookup — reporting the turn rather than answering it as chat"
            );
            return self.report_nothing_can_serve(language, &app);
        }

        self.process_matched_services(
            &services,
            &query,
            &input.content,
            language,
            &app,
            plan_usage,
        )
        .await
    }

    /// Decide what a turn is, before anything is emitted.
    ///
    /// Split out of [`process`] so the decision can be asserted on without a
    /// `tauri::AppHandle`. That is not a cosmetic split: the regression worth
    /// preventing here is a *silent* one — a data question answered as small
    /// talk — and a test can only state that if "what this turn was" is a value
    /// it can read rather than an event it has to intercept.
    ///
    /// `demo_mode` is the user's Demo Mode toggle, and it gates this function
    /// rather than the prompt inside it. Every path out of here that names a
    /// service — the router's catalog, the keyword salvage, the blind
    /// cross-service search — is filtered by [`UadpServiceEntry::is_routable`], so
    /// with Demo Mode off a demonstration service is not something the model is
    /// asked to avoid, it is something the model is never shown.
    ///
    /// [`process`]: AstralMind::process
    async fn route_turn(&self, user_input: &str, demo_mode: bool) -> TurnRoute {
        self.ensure_discovered().await;

        // An empty catalog is its own answer. Nothing was reachable and nothing
        // was cached, so there is no service to route to and no honest way to
        // call the message small talk — the router is not even given the chance
        // to say so, because with no catalog to choose from it always did.
        //
        // "Empty" now means empty *for this turn*: a registry full of
        // demonstration services, read with Demo Mode off, has nothing in it to
        // route to either. The two are told apart because the remedies are
        // opposite — one asks the user to try again, the other asks them to
        // connect something or turn the mode back on — and promising a retry to
        // someone whose services are all there and all withheld would be the
        // worst of the sentences available.
        {
            let reg = self.registry.read().await;
            if reg.services.is_empty() {
                return TurnRoute::NothingReachable;
            }
            if !reg.services.values().any(|svc| svc.is_routable(demo_mode)) {
                tracing::info!(
                    "[mind] all {} reachable service(s) carry demonstration data and Demo \
                     Mode is off — nothing to route to this turn",
                    reg.services.len()
                );
                return TurnRoute::NoConnectedAccount;
            }
        }

        // ── LLM-driven routing ─────────────────────────────────────────
        // Instead of hardcoded keyword matching, give the LLM the full
        // service catalog (from autodiscovery) and let it decide:
        //   1. Is this conversational or a data request?
        //   2. Which services to query?
        //   3. What search terms to use?
        //
        // One cheap Haiku call replaces: is_conversational(), match_services(),
        // extract_query(), compute_relevance(), category_keywords(), stop_words.
        let plan = self.ask_llm_for_plan(user_input, demo_mode).await;
        tracing::info!("[mind] LLM plan: {:?}", plan);

        if plan.is_conversation {
            return TurnRoute::SmallTalk;
        }

        // What the router named, split three ways: ids this turn may query, ids
        // the registry has but this mode withholds, and ids it does not have.
        //
        // The split is the fix. The ids used to be carried on to
        // `resolve_services`, which drops the ones it cannot find — so a plan
        // naming only unknown ids arrived downstream as an empty list,
        // indistinguishable from a router that had named nothing, and was
        // answered as small talk. All three groups are now visible at the point
        // where the decision is made.
        //
        // The withheld group is its own group rather than part of `unknown`
        // because the two are different facts and the log below asserts one of
        // them: "this catalog does not have that id" would be false about a
        // service that is sitting in the registry, answering, and deliberately not
        // being used. With Demo Mode on the group is always empty.
        let mut known: Vec<String> = Vec::new();
        let mut withheld: Vec<String> = Vec::new();
        let mut unknown: Vec<String> = Vec::new();
        {
            let reg = self.registry.read().await;
            for id in plan.services {
                match reg.services.get(&id) {
                    Some(svc) if svc.is_routable(demo_mode) => known.push(id),
                    Some(_) => withheld.push(id),
                    None => unknown.push(id),
                }
            }
        }

        // Loud on purpose, and a `warn` rather than a `debug`. This is the line
        // whose absence turned a lookup failure into three days of looking: the
        // router was doing its job, the catalog simply did not contain what it
        // named, and nothing anywhere said so. Both lists travel — the ids it
        // named are only meaningful next to the ids it could have named.
        //
        // `catalog` is the ids the router was *shown*, not every id the registry
        // holds, because that is the list the warning is about: a model cannot be
        // faulted for not naming a service that was withheld from it.
        if !unknown.is_empty() {
            let catalog: Vec<String> = {
                let reg = self.registry.read().await;
                reg.services
                    .values()
                    .filter(|svc| svc.is_routable(demo_mode))
                    .map(|svc| svc.id.clone())
                    .collect()
            };
            tracing::warn!(
                "[mind] router named {} service id(s) this catalog does not have: {:?} \
                 (resolved: {:?}, catalog: {:?})",
                unknown.len(),
                unknown,
                known,
                catalog
            );
        }

        // A separate line, and not a warning: nothing went wrong here. The model
        // named a service that exists and that this mode does not offer — which
        // with a filtered catalog means it copied an id out of the routing rules'
        // worked examples rather than out of the list. Worth seeing when working
        // out why a real-mode turn ended with nothing.
        if !withheld.is_empty() {
            tracing::info!(
                "[mind] router named {:?}, which this catalog has but Demo Mode withholds \
                 — not querying them",
                withheld
            );
        }

        if !known.is_empty() {
            return TurnRoute::Data {
                services: known,
                query: plan.query,
                plan_usage: plan.plan_usage,
            };
        }

        // A routing miss: the router said this was answerable and named nothing
        // this registry can answer with — either ids that are not here, or no ids
        // at all.
        //
        // Salvaged rather than abandoned, because the pieces to salvage it were
        // already sitting next to the failure. `fallback_plan`'s keyword matching
        // runs over the registry itself, so it can only ever name ids that exist;
        // when it matches nothing, every service that declares a search endpoint
        // is asked instead. The user asked a real question and we hold services
        // that may answer it — trying them is better than telling them we gave
        // up, and much better than the chat reply this used to produce.
        //
        // The router's `query` is kept. The ids were the only part that failed;
        // the query ("macbook pro" out of "videos about macbook pro") is the part
        // the model got right, and re-deriving it from the raw input with
        // `extract_query` would throw that away.
        let salvaged = self.salvage_services(user_input, demo_mode).await;
        if salvaged.is_empty() {
            tracing::warn!(
                "[mind] routing miss and nothing to salvage with — no keyword match and \
                 no searchable service in a catalog of {} — reporting the turn as unanswerable",
                self.registry.read().await.services.len()
            );
            return self.nothing_to_query(user_input, demo_mode).await;
        }

        tracing::info!("[mind] routing miss salvaged onto {:?}", salvaged);
        TurnRoute::Data {
            services: salvaged,
            query: if plan.query.trim().is_empty() {
                Self::extract_query(user_input)
            } else {
                plan.query
            },
            plan_usage: plan.plan_usage,
        }
    }

    /// Tell the user that nothing answered.
    ///
    /// The whole point of the change, and the reason it is a fixed sentence
    /// rather than a model call: the model is reached over the same network that
    /// just failed, so asking it to explain the failure would either hang or
    /// come back as the same cheerful improvisation this exists to replace.
    ///
    /// Goes out on `agent:error`, the channel the chat surface, the input bar and
    /// the canvas already listen on, and the one that ends a turn rather than
    /// completing it — a reader who gets this must not be left thinking Astral
    /// answered.
    ///
    /// It carries [`AgentError::services_unreachable`] rather than the bare
    /// sentence it used to, because the sentence alone said nothing about how
    /// loudly to say it and the frontend had to guess from how far the turn had
    /// got. The guess happened to be right; the point is that it was a guess. See
    /// [`super::agent_error`] for the shape and for what was checked on the
    /// listeners that still expect a string.
    ///
    /// The payload is built outside this method, which is the only part a test can
    /// reach: `app.emit` needs a `tauri::AppHandle`, so what is asserted is the
    /// value handed to it.
    fn report_nothing_reachable<R: tauri::Runtime>(
        &self,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        tracing::warn!("[mind] no UADP service in the catalog — reporting the turn as unreachable");
        let _ = app.emit("agent:error", AgentError::services_unreachable(language));
        Ok(())
    }

    /// Tell the user that the question was understood and no service can serve it.
    ///
    /// The other half of [`report_nothing_reachable`], and the end of the path
    /// this change is about. Same channel and same reasons: `agent:error` ends a
    /// turn rather than completing it, so a reader is not left believing Astral
    /// answered — which is exactly what they were left believing when a routing
    /// miss came back as a friendly chat reply about panels that did not exist.
    ///
    /// Fixed copy again, for a different reason than the outage: here the model is
    /// perfectly reachable, and that is the problem. Asked to explain why no
    /// service covered the question, it would answer from its own idea of what
    /// Astral has — which is where the invented panels came from.
    ///
    /// [`report_nothing_reachable`]: AstralMind::report_nothing_reachable
    fn report_nothing_can_serve<R: tauri::Runtime>(
        &self,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let _ = app.emit("agent:error", AgentError::no_service_can_answer(language));
        Ok(())
    }

    /// Tell the user that Demo Mode is off and what could have answered was the
    /// demonstration data it withholds.
    ///
    /// The third report, and the one this change could most easily have skipped.
    /// Gating routing without it would have produced the quietest possible
    /// failure: a user switches to real mode, asks for their inbox, and the model
    /// — handed an empty or near-empty catalog — composes something agreeable
    /// about data nobody fetched. That is the exact bug the other two reports
    /// exist to end, re-entering through a setting.
    ///
    /// Same channel and same reasoning as its siblings: `agent:error` ends a turn
    /// rather than completing it, so the reader is not left believing Astral
    /// answered. Fixed localised copy, because the sentence has to name a Settings
    /// toggle and the model cannot see Settings.
    ///
    /// [`report_nothing_can_serve`]: AstralMind::report_nothing_can_serve
    fn report_no_connected_account<R: tauri::Runtime>(
        &self,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        tracing::info!(
            "[mind] Demo Mode is off and only demonstration services could have served \
             this turn — reporting it as nothing connected"
        );
        let _ = app.emit("agent:error", AgentError::no_connected_account(language));
        Ok(())
    }

    /// Process services that matched the user query — call them in parallel, emit results.
    async fn process_matched_services<R: tauri::Runtime>(
        &self,
        services: &[UadpServiceEntry],
        query: &str,
        user_input: &str,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
        prior_usage: Option<serde_json::Value>,
    ) -> Result<(), MindError> {
        let uadp_start = std::time::Instant::now();

        // Tell frontend we're searching
        let svc_names: Vec<&str> = services.iter().map(|s| s.id.as_str()).collect();
        let svc_sources: Vec<String> = services.iter()
            .map(|s| format!("{}({})", s.id, if s.source == ServiceSource::External { "ext" } else { "cosmos" }))
            .collect();
        tracing::debug!("[mind] searching: {:?}", svc_sources);

        let _ = app.emit("agent:searching", serde_json::json!({
            "services": svc_names,
            "query": query
        }));

        // Get auth token for requests
        let token = self.get_token().await;
        // Where the reference services really are, to check a cached entry against.
        let reference = self.reference_targets();

        // The user's language, asked for on every content request (§19.2). The
        // reply language and the content language are deliberately the same
        // value: the user set one preference, not two.
        let preference = language.content_preference();

        // Execute all service calls in parallel — use manifest search config
        let futs: Vec<_> = services.iter().map(|svc| {
            let svc = svc.clone();
            let q = query.to_string();
            let http = self.http.clone();
            // Only the reference deployment's services ever see the session
            // token; an externally discovered service gets none.
            let auth_header = bearer_for(&svc, &reference, &token);
            let preference = preference.clone();
            async move {
                let base = &svc.base_url;
                let declared = svc.declared_languages();

                // Helper to make an authed GET request and parse JSON.
                //
                // Content requests carry `Accept-Language` and report back the
                // `Content-Language` they got, so the caller can tell which
                // language it is holding. The manifest probes (`probe_uadp`,
                // `ensure_discovered`, `discover_domain`) deliberately do NOT
                // negotiate: a manifest is a contract, not content (§19.4).
                // Takes a `Url` and not a `String`: by the time a request is
                // built the origin question must already be settled, and a
                // resolved `Url` is the only value in this function that has
                // settled it.
                let fetch = |url: uadp_client::Url| {
                    let http = http.clone();
                    let auth_header = auth_header.clone();
                    let preference = preference.clone();
                    let declared = declared.clone();
                    async move {
                        let mut request = http.get(url)
                            .timeout(std::time::Duration::from_secs(5));
                        if let Some(value) = auth_header {
                            request = request.header("Authorization", value);
                        }
                        let response = uadp_client::with_accept_language(
                            request,
                            preference.as_ref(),
                            declared.as_deref(),
                        ).send().await.ok()?;

                        // Read the header before the body — `json()` consumes
                        // the response.
                        let content_language = response
                            .headers()
                            .get(reqwest::header::CONTENT_LANGUAGE)
                            .and_then(|value| value.to_str().ok())
                            .map(str::to_owned);
                        let data = response.json::<serde_json::Value>().await.ok()?;
                        Some((data, content_language))
                    }
                };

                // 1. Search using the manifest's search endpoint (skip for generic "latest" queries)
                let mut searched_specific = false;
                if q != "latest" {
                    if let Some(ref search) = svc.search {
                        // The URL is resolved against the service's own base and
                        // the query is appended by the URL parser, so neither the
                        // declared path nor the parameter name can rewrite the
                        // rest of the request.
                        match uadp_client::resolve(base, &search.endpoint) {
                            Ok(mut url) => {
                                searched_specific = true;
                                url.query_pairs_mut().append_pair(&search.param, &q);
                                tracing::debug!("[mind] → {} search: {}", svc.id, url);

                                if let Some((d, content_language)) = fetch(url).await {
                                    let count = Self::count_data_items(&d);
                                    if count > 0 {
                                        tracing::debug!("[mind] → {} ✓ {} items via manifest search", svc.id, count);
                                        return (svc, d, content_language);
                                    }
                                    tracing::debug!("[mind] → {} 0 results for '{}'", svc.id, q);
                                }
                            }
                            Err(e) => tracing::warn!(
                                "[mind] {} search endpoint refused, not requested: {}", svc.id, e),
                        }
                    }
                }

                // 2. Feed/list endpoints — for generic "latest" browsing AND as a
                //    graceful fallback when a specific search found nothing, so the
                //    user always sees real content instead of an empty answer.
                for ep in &svc.endpoints {
                    let path = ep.path.as_str();
                    if ep.method != "GET" { continue; }
                    if path.contains("auth") || path.contains(":id") || path.contains(":cat") { continue; }
                    if path.contains("search") || path.contains("stream") { continue; }

                    let url = match uadp_client::resolve(base, &ep.path) {
                        Ok(url) => url,
                        Err(e) => {
                            tracing::warn!("[mind] {} feed endpoint refused, not requested: {}", svc.id, e);
                            continue;
                        }
                    };
                    tracing::debug!("[mind] → {} feed: {}", svc.id, url);

                    if let Some((mut d, content_language)) = fetch(url).await {
                        let count = Self::count_data_items(&d);
                        if count > 0 {
                            tracing::debug!("[mind] → {} ✓ {} items via feed endpoint", svc.id, count);
                            if searched_specific {
                                // Marker consumed by the data_summary builder so the
                                // LLM can say "no exact matches — showing latest".
                                d["_fallback_latest"] = serde_json::json!(true);
                            }
                            return (svc, d, content_language);
                        }
                    }
                }

                tracing::debug!("[mind] → {} no data found", svc.id);
                (svc, serde_json::json!({}), None)
            }
        }).collect();

        let results = futures::future::join_all(futs).await;

        // Classify what each service did with the language we asked for, once.
        // The panel label and the model's prose both read this, and they must
        // not be able to disagree about which language the user is looking at.
        //
        // The header wins over the body's `lang`: it is written by whatever
        // actually served the bytes, while a body field survives being copied
        // from a translated file to an untranslated one (§19.5).
        let results: Vec<(UadpServiceEntry, serde_json::Value, LanguageOutcome)> = results
            .into_iter()
            .map(|(svc, data, content_language)| {
                let served = content_language.or_else(|| {
                    data.get("lang")
                        .and_then(|value| value.as_str())
                        .map(str::to_owned)
                });
                let outcome = uadp_client::classify(
                    preference.as_ref(),
                    served.as_deref(),
                    svc.declared_languages().as_deref(),
                );
                if outcome.needs_language_notice() {
                    tracing::debug!("[mind] {} answered in another language: {:?}", svc.id, outcome);
                }
                (svc, data, outcome)
            })
            .collect();

        // The services about to get a panel. Their brand marks are resolved
        // together, once, before any of them is emitted: only these services
        // will be drawn, so asking about any other would be a request the user
        // never sees the point of. Cached per version, so this costs nothing on
        // every turn but the first.
        let emitting: Vec<&UadpServiceEntry> = results
            .iter()
            .filter(|(_, data, _)| Self::count_data_items(data) > 0)
            .map(|(svc, _, _)| svc)
            .collect();

        // Not one service had anything. Said, not composed.
        //
        // This is where the turn the user reported went wrong, and it went wrong
        // before the model was involved: with an empty result set the old path
        // still built a summary ("no matches for 'macbook pro'"), still called
        // the LLM, and still handed it a prompt that forbade admitting the
        // absence and required a pivot inside the same sentence. There was
        // nothing true to write from, so it wrote two plausible video titles and
        // told the user to look at panels that were never created. An empty
        // answer is a fact Astral can state in its own words, and it ends the
        // turn here rather than filling it.
        if emitting.is_empty() {
            tracing::info!(
                "[mind] {} service(s) answered with no items (query of {} chars) — reporting the turn \
                 rather than composing a reply",
                results.len(),
                query.chars().count()
            );
            let _ = app.emit("agent:error", AgentError::nothing_found(language));
            return Ok(());
        }

        let marks = self.resolve_marks(&emitting).await;

        // Only emit results for services that actually found data.
        //
        // The `Result` is read now rather than discarded. It is the one place
        // where "items were fetched" and "items were drawn" can come apart, and
        // the summary below is built from the same items — so an undelivered event
        // leaves the model narrating, in detail and with real titles, a canvas
        // that has nothing on it. If the panel cannot be built the user is told
        // that instead; see `AgentErrorKind::ResultsNotShown`.
        //
        // It is worth being exact about what this does not catch, because the
        // defect it was written alongside is the other half: when the frontend's
        // `listen()` was refused by the CSP, the emit *succeeded* — there was
        // simply nobody subscribed — and no value available here distinguishes
        // that from a delivered event. That half lives in
        // `tests/shipped_config.rs`, which asserts the policy names Tauri's IPC
        // origins at all.
        let mut undelivered: Vec<&str> = Vec::new();
        for (svc, data, outcome) in &results {
            let item_count = Self::count_data_items(data);
            if item_count == 0 { continue; } // Skip empty results — don't open empty panels

            let has_error = data.get("error").and_then(|v| v.as_str()).is_some();

            tracing::debug!("[mind] emitting {} → {} items", svc.id, item_count);

            if let Err(e) = app.emit("agent:action_result", serde_json::json!({
                "results": [Self::action_result_payload(
                    svc, data, !has_error, outcome, marks.get(&svc.id).map(String::as_str),
                )]
            }) ) {
                tracing::error!(
                    "[mind] {} fetched {} items and the panel event could not be delivered: {}",
                    svc.id, item_count, e
                );
                undelivered.push(svc.id.as_str());
            }
        }

        if !undelivered.is_empty() {
            tracing::error!(
                "[mind] reporting the turn as unshown — no panel for: {}",
                undelivered.join(", ")
            );
            let _ = app.emit("agent:error", AgentError::results_not_shown(language));
            return Ok(());
        }

        // Build data-aware summary for LLM
        let mut data_summary = String::new();
        for (svc, data, outcome) in &results {
            let items_arr = Self::extract_data_array(data);
            let count = items_arr.map(|a| a.len()).unwrap_or(0);

            data_summary.push_str(&format!("\n{} ({}):", svc.name, svc.category));

            if count > 0 {
                // Was this the graceful "no exact matches → latest feed" fallback?
                if data.get("_fallback_latest").is_some() {
                    data_summary.push_str(&format!(
                        " no exact matches for '{}' — showing their latest items instead:", query));
                } else {
                    data_summary.push_str(&format!(" {} items found.", count));
                }

                // The one thing the model cannot see in the data: which language
                // it is in. Without this it writes fluent Spanish prose about
                // English content and the user gets a confident answer with no
                // hint that the source was another language — the labelled panel
                // does not help, because the prose is what they read.
                if let Some(fact) = Self::language_fact(outcome) {
                    data_summary.push_str(&fact);
                }
                if let Some(items) = items_arr {
                    for item in items.iter().take(3) {
                        // Use preview_fields from manifest if available
                        let pf = svc.search.as_ref().and_then(|s| s.preview_fields.as_ref());
                        let title = pf.and_then(|pf| Self::resolve_jsonpath(item, &pf.title));

                        // Fallback: try common UADP base fields (label is guaranteed)
                        let title = title
                            .or_else(|| item["label"].as_str().map(String::from))
                            .or_else(|| item["title"].as_str().map(String::from))
                            .or_else(|| item["name"].as_str().map(String::from))
                            .or_else(|| item["subject"].as_str().map(String::from))
                            .unwrap_or_default();

                        if !title.is_empty() {
                            data_summary.push_str(&format!("\n  - {}", Self::truncate_chars(&title, 100)));

                            // Snippet from preview_fields or fallback
                            let snippet = pf
                                .filter(|pf| !pf.snippet.is_empty())
                                .and_then(|pf| Self::resolve_jsonpath(item, &pf.snippet));
                            if let Some(snip) = snippet {
                                let short = Self::truncate_chars(&snip, 60);
                                data_summary.push_str(&format!(" — {}", short));
                            }

                            // Metadata fields (price, rating, likes…) from the
                            // manifest's preview_fields.meta — lets the LLM cite
                            // real amounts/stats instead of guessing.
                            if let Some(pf) = pf {
                                let metas: Vec<String> = pf.meta.iter()
                                    .filter_map(|path| Self::resolve_jsonpath(item, path))
                                    .filter(|v| !v.is_empty())
                                    .take(3)
                                    .collect();
                                if !metas.is_empty() {
                                    data_summary.push_str(&format!(" [{}]", metas.join(", ")));
                                }
                            }
                        }
                    }
                }
            } else {
                // Zero results — give the LLM the service's real scope so it can
                // pivot helpfully instead of a flat "nothing found".
                data_summary.push_str(&format!(" no matches for '{}'.", query));
                if !svc.content_taxonomy.is_empty() {
                    data_summary.push_str(&format!(" This service covers: {}.",
                        svc.content_taxonomy.join(", ")));
                }
                let featured_titles: Vec<String> = svc.featured.iter()
                    .filter_map(|f| f.get("label").or_else(|| f.get("title")).and_then(|v| v.as_str()).map(String::from))
                    .take(3)
                    .collect();
                if !featured_titles.is_empty() {
                    data_summary.push_str(&format!(" Featured right now: {}.",
                        featured_titles.join("; ")));
                }
            }
        }

        // Add source info for external services
        let external_svc: Vec<&UadpServiceEntry> = results.iter()
            .filter(|(svc, _, _)| svc.source == ServiceSource::External)
            .map(|(svc, _, _)| svc)
            .collect();
        if !external_svc.is_empty() {
            data_summary.push_str(&format!("\n\n(Data from external UADP services: {})",
                external_svc.iter().map(|s| format!("{} [{}]", s.name, s.base_url)).collect::<Vec<_>>().join(", ")));
        }

        let history_ctx = self.get_history_context().await;
        let history_block = if history_ctx.is_empty() {
            String::new()
        } else {
            format!("\n\nConversation context (previous messages):\n{}", history_ctx)
        };

        // Only carried when a fact is actually in the summary. Describing a
        // marker that is not there would prime the model to caveat content that
        // arrived in exactly the language the user asked for.
        let language_notice = if results.iter().any(|(_, data, outcome)| {
            Self::count_data_items(data) > 0 && outcome.needs_language_notice()
        }) {
            Self::LANGUAGE_NOTICE_INSTRUCTION
        } else {
            ""
        };

        // The grounding rule, and why it is stated this bluntly.
        //
        // The instruction this replaces said "The data is already shown in visual
        // panels" and "Never say 'I don't have access' or blame the data", and
        // required a pivot in the same sentence when a service had no matches.
        // Each of those is a licence to write past the data: the first asserts a
        // panel exists whatever happened on the canvas, the second forbids the one
        // honest thing to say about an empty result, and the third demands
        // fluency where there is nothing to be fluent about. Handed a feed of
        // Astral's own landing copy and asked about MacBook Pro videos, the model
        // did what it was told — it produced "MacBook Pro 16 Review from The
        // Verge" and "MacBook Pro Unboxing from Unbox Therapy", neither of which
        // was in the data, and sent the user to panels that did not exist.
        //
        // So the list below is the whole contract: every name comes from the list
        // above it, nothing is added, and panels are never promised. The
        // wholly-empty case does not reach here at all — it is reported as
        // `AgentErrorKind::NothingFound` — so what remains is a real result set
        // that must be described and not embellished.
        let summary_prompt = format!(
            "The user asked: '{}'{}\n\nHere is the data the services returned. It is the only \
             data you have:\n{}\n\n\
             {}{}\n\n{}",
            user_input,
            history_block,
            data_summary,
            language_notice,
            Self::DATA_GROUNDING_RULES,
            language.reply_instruction()
        );

        // Call LLM with usage tracking
        let persona = self.build_persona(language).await;
        let (llm_response, usage) = self.call_byok_openrouter(&persona, &summary_prompt).await;

        let uadp_elapsed_ms = uadp_start.elapsed().as_millis();
        let services_called: Vec<&str> = services.iter().map(|s| s.id.as_str()).collect();
        let total_items: usize = results.iter()
            .map(|(_, data, _)| Self::count_data_items(data))
            .sum();

        // Accumulate tokens from ALL LLM calls in this pipeline (plan + summary)
        let final_usage = usage.map(|mut u| {
            // Add prior usage (from the LLM routing plan call)
            if let Some(ref prior) = prior_usage {
                let prior_input = prior["prompt_tokens"].as_u64().unwrap_or(0);
                let prior_output = prior["completion_tokens"].as_u64().unwrap_or(0);
                let prior_cost = prior["cost_usd"].as_f64().unwrap_or(0.0);

                let summary_input = u["prompt_tokens"].as_u64().unwrap_or(0);
                let summary_output = u["completion_tokens"].as_u64().unwrap_or(0);
                let summary_cost = u["cost_usd"].as_f64().unwrap_or(0.0);

                u["prompt_tokens"] = serde_json::json!(prior_input + summary_input);
                u["completion_tokens"] = serde_json::json!(prior_output + summary_output);
                u["total_tokens"] = serde_json::json!(prior_input + prior_output + summary_input + summary_output);
                u["cost_usd"] = serde_json::json!(prior_cost + summary_cost);
                u["llm_calls"] = serde_json::json!(2); // plan + summary
            } else {
                u["llm_calls"] = serde_json::json!(1);
            }

            u["search_mode"] = serde_json::json!("uadp");
            u["response_time_ms"] = serde_json::json!(uadp_elapsed_ms);
            u["result_count"] = serde_json::json!(total_items);
            u["services_called"] = serde_json::json!(services_called);
            u["pages_crawled"] = serde_json::json!(0);
            u["search_queries"] = serde_json::json!([query]);
            u
        });

        self.emit_response_with_usage(&llm_response, final_usage, app);

        Ok(())
    }

    // ── LLM helper ──────────────────────────────────────────────────────

    /// Astral system prompt — used for all LLM calls whose output the user reads.
    ///
    /// Language-neutral on purpose. The old "Always respond in the same
    /// language the user writes in" line lived here and made the reply language
    /// a function of the question, which contradicted the explicit setting in
    /// Settings → General. `persona_base` now appends the chosen language
    /// instead; see `agent_runtime::language`.
    /// What the model is allowed to say about the data it was handed.
    ///
    /// A named constant rather than six more lines inside a `format!`, because it
    /// is the part of that prompt with a correctness property: the reply must
    /// mention nothing that is not in the summary above it. A test can assert a
    /// constant; it cannot assert a fragment of an interpolation.
    ///
    /// ## What it replaced, and why each line is here
    ///
    /// The previous instruction said "The data is already shown in visual panels",
    /// "Never say 'I don't have access' or blame the data", and required a pivot
    /// in the SAME sentence when a service had no matches. Each of those is a
    /// licence to write past the data. The first asserts a panel exists whatever
    /// is actually on the canvas — and when the CSP was refusing the frontend's
    /// event listeners, nothing was. The second forbids the one honest thing to
    /// say about an empty result. The third demands fluency where there is nothing
    /// to be fluent about.
    ///
    /// Handed 140 objects of Astral's own landing copy and asked for MacBook Pro
    /// videos, a model following those instructions produced "MacBook Pro 16
    /// Review from The Verge" and "MacBook Pro Unboxing from Unbox Therapy" —
    /// neither in the data — and told the user to find them in the panels. It was
    /// not malfunctioning; it was doing as it was told, and there was nothing true
    /// available for it to say.
    const DATA_GROUNDING_RULES: &'static str = "\
        Respond as Astral — friendly, warm, enthusiastic — and keep it to 2-3 sentences.\n\
        Rules about the data, and they outrank the tone:\n\
        - Every title, name, channel, amount and number you mention must appear in the list \
        above. Copy them; do not improve them.\n\
        - Never add an item that is not listed, even a plausible one, and never name a source, \
        publisher or channel that is not listed.\n\
        - Do not tell the user to look at a panel, a card or a screen. You cannot see their \
        canvas and it may be empty. Talk about the items themselves.\n\
        - If the listed items do not actually answer what was asked, say so plainly in the first \
        clause, then say what the services did return. Do not pretend the mismatch away and do \
        not fill it in.\n\
        - If a service shows 'showing their latest items instead', say there were no exact \
        matches and then present those latest items.\n\
        - If a service has no matches at all, you may say what it covers — using only the words \
        given for it above — and suggest ONE concrete alternative search.\n\
        Highlight 2-3 of the listed items rather than all of them, and use the conversation \
        context for your suggestion.";

    const ASTRAL_PERSONA_BASE: &'static str = "\
        You are Astral, the AI agent inside the Astral browser by PerseuSoft. \
        Your name is Astral — always refer to yourself as Astral.\n\
        You are warm, friendly, enthusiastic, and conversational — like a smart friend who knows all the services.\n\
        You reach the user's services over UADP, so when data is given to you it is real and you can speak about it \
        directly rather than hedging about access.\n\
        IMPORTANT: you may only talk about data that is in the message you were given. Never invent an item, a \
        title, a channel, a publisher or a number, and never tell the user to look at a panel, card or screen — \
        you cannot see their canvas and it may be empty. If you were given nothing, say you were given nothing.\n\
        Keep responses to 2-3 sentences. Be specific — mention actual titles, names, and numbers from the data.\n\
        Never say 'Data loaded' or generic robot messages. Be a friend.";

    /// The persona plus the reply-language instruction.
    ///
    /// Every system prompt that produces prose the user reads must be built
    /// through here, so a new user-facing path cannot silently go back to
    /// English.
    fn persona_base(language: ReplyLanguage) -> String {
        format!(
            "{}\n{}",
            Self::ASTRAL_PERSONA_BASE,
            language.reply_instruction()
        )
    }

    /// Build persona dynamically from discovered services — no hardcoded service names.
    async fn build_persona(&self, language: ReplyLanguage) -> String {
        let reg = self.registry.read().await;
        if reg.services.is_empty() {
            return Self::persona_base(language);
        }

        let capabilities: Vec<String> = reg.services.values()
            .map(|svc| {
                // Use persona from manifest if available, otherwise name + category
                let desc = svc.hints.get("description")
                    .and_then(|v| v.as_str())
                    .map(|s| {
                        // Take first sentence of persona
                        s.split('.').next().unwrap_or(s).trim().to_string()
                    })
                    .unwrap_or_else(|| format!("{} ({})", svc.name, svc.category));
                format!("- {}: {}", svc.name, desc)
            })
            .collect();

        format!(
            "{}\n\nYour connected services:\n{}",
            Self::persona_base(language),
            capabilities.join("\n")
        )
    }

    /// Call the LLM with the Astral persona (BYOK OpenRouter, or the Astral
    /// gateway's free tier when the user has no key stored).
    ///
    /// Pinned to English. The only caller is `suggest_domains`, whose output is
    /// parsed as a JSON array of hostnames — a machine contract, not prose, so
    /// the user's reply language must not reach it.
    async fn call_llm_with_persona(&self, prompt: &str) -> String {
        let persona = self.build_persona(ReplyLanguage::English).await;
        let (text, _usage) = self.call_byok_openrouter(&persona, prompt).await;
        text
    }

    /// Call OpenRouter **directly** with the user's chosen conversational model
    /// (Settings → picker), using their own BYOK key from the OS keychain — the
    /// same one `byok_llm_complete` reads. No env vars and no Astral gateway hop.
    ///
    /// When no key is stored, `call_openrouter` transparently falls back to the
    /// Astral gateway's free metered tier (see `call_astral_gateway`).
    ///
    /// Returns (response_text, usage_json).
    async fn call_byok_openrouter(&self, system: &str, user_msg: &str) -> (String, Option<serde_json::Value>) {
        let chosen = self.model_override.read().await.clone();
        let model = chosen
            .clone()
            .unwrap_or_else(|| super::llm::models::DEFAULT_MODEL.to_string());
        // No temperature override — let the conversational model's default
        // sampling apply, so replies don't feel robotic/repetitive.
        let (text, mut usage) = self.call_openrouter(&model, system, user_msg, None).await;

        // The call above has two outcomes and only one of them honoured the
        // pick: a BYOK key was readable and OpenRouter was asked for `model`,
        // or there was no usable key and `/v1/llm` answered from the
        // operator's chain, which never saw `model` at all. The free tier
        // stamps its own `tier`, so that is what decides — not an assumption
        // about which branch ran.
        if let Some(u) = usage.as_mut() {
            if u[Self::TIER_KEY].as_str() == Some(Self::TIER_ASTRAL_FREE) {
                Self::mark_model_not_used(u, chosen.as_deref());
            }
        }
        (text, usage)
    }

    /// Key under which a turn's usage names the tier that served it.
    const TIER_KEY: &'static str = "tier";

    /// The operator-funded tier: Astral's own gateway, its own provider chain,
    /// its own choice of model.
    ///
    /// The same string as `OPERATOR_TIER` in
    /// `packages/astral-gateway/src/metering/tier.ts`, and both ends are now
    /// pinned to it by a test. They were not: this constant was read here and
    /// the gateway had never written a `tier` field, so the value was
    /// synthesised on this side and compared against itself. That holds exactly
    /// until a third operator-funded route appears, and then it is silent by
    /// construction — which is the failure mode, not the mechanism.
    const TIER_ASTRAL_FREE: &'static str = "astral_free";

    /// The tier a gateway response declares, or the operator tier when it
    /// declares none.
    ///
    /// Read from the body, because the server is the only party that knows
    /// whose key paid. The fallback is not a shrug: the two routes this is
    /// called for — `/v1/llm` and `/v1/chat` — are operator-funded by
    /// construction, and a desktop build newer than the deployed gateway must
    /// not lose the disclosure during the window between the two deploys. What
    /// the fallback is *not* is the source of truth; see
    /// `tests/v1-operator-tier.test.ts`, which fails if the gateway stops
    /// emitting the field.
    fn tier_of(raw: &serde_json::Value) -> &str {
        raw[Self::TIER_KEY]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .unwrap_or(Self::TIER_ASTRAL_FREE)
    }

    /// Key under which a turn's usage names the model the user picked, when the
    /// answer did not come from it.
    ///
    /// Read by the status line under every assistant message
    /// (`components/panels/ChatPanel.tsx`), which already names the model that
    /// *did* answer. The pair is the whole point: "Llama" on its own looks like
    /// the model you chose unless something says otherwise.
    const REQUESTED_MODEL_KEY: &'static str = "requested_model";

    /// Record that this turn was answered by a model the user did not pick.
    ///
    /// Astral must never quietly substitute a model. There are two paths where
    /// substitution is structural rather than a bug to be removed, and both
    /// call this:
    ///
    /// - **web mode.** The search and the tool loop live on the gateway
    ///   (`/v1/chat`), which spends the operator's keys on the operator's
    ///   chain. The user's model id is not sent, and honouring it would mean
    ///   the operator paying for whatever model the user named. See
    ///   `process_web_search`.
    /// - **the free-tier fallback.** No BYOK key was readable, so `/v1/llm`
    ///   answered — again from the operator's chain.
    ///
    /// The direct BYOK call is deliberately *not* marked. It sends the chosen
    /// id, so whatever comes back is the honoured answer — including when the
    /// id was one of OpenRouter's `~…-latest` aliases and the reply names the
    /// concrete model it resolved to (`~deepseek/deepseek-flash-latest` →
    /// `deepseek/deepseek-v4.1-flash`). Marking that would raise a false alarm
    /// about the one case that worked.
    ///
    /// No pick (Auto) means nothing was displaced, and nothing is stamped.
    fn mark_model_not_used(usage: &mut serde_json::Value, chosen: Option<&str>) {
        let Some(chosen) = chosen.map(str::trim).filter(|c| !c.is_empty()) else {
            return;
        };
        // Already the answer's model: there is nothing to disclose.
        if usage["model"].as_str() == Some(chosen) {
            return;
        }
        usage[Self::REQUESTED_MODEL_KEY] = serde_json::json!(chosen);
    }

    /// Call OpenRouter with an explicit model — used for routing/classification
    /// steps that need strict JSON output, independent of whatever conversational
    /// model the user picked (which may be a weaker or "-latest" alias model).
    /// `temperature`: pass a low value (e.g. 0.1) for classification/routing
    /// calls that need consistent, repeatable output; `None` for conversational replies.
    ///
    /// **No tool declarations travel through here, and there is no parameter for
    /// one.** This is a text-in/text-out call: it reads `choices[0].message.content`
    /// and nothing else, so a `tool_calls` answer would be silently dropped —
    /// there is no tool-execution path anywhere in this crate to run one. A `tools`
    /// argument used to exist and web mode was its only caller; what it carried was
    /// Anthropic's `web_search_20250305`, which no provider in the gateway's chain
    /// implements, so the model answered the question from memory and the user was
    /// told about panels that did not exist. An argument that can only ever produce
    /// silence is how that happened, so it is gone. Tool loops belong on the
    /// gateway, which both declares and executes them — see
    /// [`Self::WEB_SEARCH_PATH`].
    async fn call_openrouter(&self, model: &str, system: &str, user_msg: &str, temperature: Option<f32>) -> (String, Option<serde_json::Value>) {
        // A mind pointed at a loopback stub talks to the stub and to nothing
        // else. The BYOK attempt below reads the developer's own keychain, so
        // without this a test that exercises the router would send the prompt to
        // whatever real provider key happens to be stored on the machine running
        // `cargo test` — a live API call, billed, from a unit test, and a
        // different answer on every machine. `gateway_override` is only ever set
        // by a test (see the field), so this cannot affect a shipped build.
        #[cfg(test)]
        if self.gateway_override.is_some() {
            return self.call_astral_gateway(system, user_msg, temperature).await;
        }

        match self.openrouter_turn(model, system, user_msg, temperature).await {
            Ok(answer) => answer,
            // No usable BYOK key — fall back to Astral's free metered tier
            // through the operator's gateway. The user can still chat; the
            // gateway answers 402 once their allowance is spent.
            //
            // The two reasons for getting here are not the same event, and
            // conflating them is what made this silent. `MissingKey` is a user
            // who never configured BYOK: the free tier is the product they
            // chose, nothing was diverted, nothing to announce. `Keychain` is a
            // user who may well have stored a key and whose keychain we could
            // not read — and falling back there sends their prompt and the data
            // summary built from their services to the operator's providers,
            // which is the opposite of what choosing BYOK meant.
            //
            // It still falls back rather than failing the turn: a Linux box
            // with no Secret Service (headless sessions, minimal desktops — and
            // we ship .deb and .AppImage) fails the lookup for everyone,
            // including users who never had a key, and a hard error would deny
            // those users the free tier for a reason unrelated to their
            // account. What changes is that it stops being silent: the turn's
            // usage carries `byok_fallback`, so the frontend can say the answer
            // came from the operator's tier and why.
            //
            // Web mode does NOT share this policy, and the difference is
            // deliberate — see `web_turn_on_own_model`. There, a key that was
            // present at the start of the turn and then refused the request is
            // reported as a refusal rather than quietly replaced, because the
            // whole defect being fixed is an answer arriving from a model the
            // user did not choose.
            Err(e @ (LlmError::MissingKey(_) | LlmError::Keychain(_))) => {
                match &e {
                    LlmError::MissingKey(provider) => tracing::info!(
                        "[mind] no BYOK key stored for '{}' — falling back to the Astral gateway free tier",
                        provider
                    ),
                    _ => tracing::warn!(
                        "[mind] BYOK keychain unavailable ({}) — falling back to the Astral gateway free tier",
                        e
                    ),
                }
                let (text, usage) = self
                    .call_astral_gateway(system, user_msg, temperature)
                    .await;
                (text, Self::note_byok_fallback(usage, &e))
            }
            Err(e) => {
                tracing::error!("[mind] openrouter request failed: {}", e);
                ("Could not reach OpenRouter. Please check your connection.".to_string(), None)
            }
        }
    }

    /// One OpenRouter request with the user's own key, with the failure handed
    /// back instead of worded.
    ///
    /// Extracted from [`Self::call_openrouter`] because two callers need the
    /// same request and must answer a failure differently. `call_openrouter`
    /// turns a missing key into the operator's free tier, which is right for
    /// every ordinary turn. Web mode cannot do that — it has already decided to
    /// reason on the user's model and announced nothing to the contrary — so it
    /// needs to see `LlmError` and say what happened. See
    /// [`Self::web_turn_on_own_model`].
    ///
    /// `Ok(usage)` is `None` only when the provider returned no usage block.
    /// `usage["model"]` is the id OpenRouter reports having served, which for a
    /// `~…-latest` alias is the concrete model it resolved to — that is the
    /// string the status line prints, and printing the resolved id rather than
    /// the alias is correct: it is what answered.
    async fn openrouter_turn(
        &self,
        model: &str,
        system: &str,
        user_msg: &str,
        temperature: Option<f32>,
    ) -> Result<(String, Option<serde_json::Value>), LlmError> {
        // Same containment as `call_openrouter`'s: a test must never reach the
        // developer's keychain or a billed endpoint. The web path cannot get
        // here under test anyway (`byok_key` reports `Absent` whenever a stub
        // gateway is configured), and this is the belt to that braces.
        #[cfg(test)]
        if self.gateway_override.is_some() {
            return Err(LlmError::MissingKey("openrouter".to_string()));
        }

        let mut body = serde_json::json!({
            "model": model,
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user_msg }
            ],
            "max_tokens": 300,
            // Guarantees OpenRouter includes the real per-request dollar cost
            // in usage.cost regardless of account-level defaults.
            "usage": { "include": true }
        });

        if let Some(temp) = temperature {
            body["temperature"] = serde_json::json!(temp);
        }

        tracing::info!("[mind] → openrouter ({}): message of {} chars", model, user_msg.chars().count());

        let raw = self.llm.complete(Provider::OpenRouter, body).await?;

        let content = raw["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string();
        let usage = Self::openrouter_usage(&raw, model);

        if content.is_empty() {
            return Ok(("I found some results! Check the panels.".to_string(), usage));
        }

        Ok((content, usage))
    }

    /// The usage block for an answer from the user's own key.
    ///
    /// Pure, and separated from the request so the one property this whole
    /// change is judged on can be asserted: **the status line names the model
    /// that actually answered.** That is the only reason the reported bug was
    /// ever found, and it has to survive on the path that fixes it too.
    ///
    /// Three decisions worth stating.
    ///
    /// `model` is the id OpenRouter reports having *served*, not the one it was
    /// asked for. For a floating alias the two differ by design —
    /// `~deepseek/deepseek-flash-latest` resolves to
    /// `deepseek/deepseek-v4.1-flash` — and the resolved id is the true answer
    /// to "what replied to me".
    ///
    /// `provider` is the model's own vendor, not `"openrouter"`. On this path
    /// the question the badge exists to answer is whose model this was, and
    /// "Deepseek · deepseek/deepseek-v4.1-flash" answers it where "Openrouter ·
    /// …" is the very label the user could not read anything into. It is also
    /// what makes the chip appear at all: the status line draws the model only
    /// inside a `Show when={provider}`, and this block used to carry no
    /// `provider` whatsoever — so every BYOK turn named no model at all, and
    /// the only turns that named one were the operator's.
    ///
    /// No `tier`: the operator's chain had no part in this. `mark_model_not_used`
    /// keys on that absence, so inventing one here would make Astral announce a
    /// substitution on the turn it just honoured.
    fn openrouter_usage(raw: &serde_json::Value, asked_for: &str) -> Option<serde_json::Value> {
        let returned_model = raw["model"].as_str().unwrap_or(asked_for).to_string();
        let provider = returned_model
            .split('/')
            .next()
            .filter(|p| !p.is_empty())
            .unwrap_or("openrouter")
            .trim_start_matches('~')
            .to_string();

        raw.get("usage").map(|u| {
            let input_tokens = u["prompt_tokens"].as_u64().unwrap_or(0);
            let output_tokens = u["completion_tokens"].as_u64().unwrap_or(0);
            let total = u["total_tokens"].as_u64().unwrap_or(input_tokens + output_tokens);
            // OpenRouter reports the real per-request dollar cost in usage.cost.
            let cost = u["cost"].as_f64().unwrap_or(0.0);

            tracing::info!(
                "[mind] ← {} ({}): {} in + {} out = {} tokens (${:.6})",
                provider, returned_model, input_tokens, output_tokens, total, cost
            );

            serde_json::json!({
                "prompt_tokens": input_tokens,
                "completion_tokens": output_tokens,
                "total_tokens": total,
                "cost_usd": cost,
                "model": returned_model,
                "provider": provider,
            })
        })
    }


    /// The value of `usage.byok_fallback` when the keychain could not be read.
    ///
    /// On the wire for the frontend to surface. One key, one string, so there
    /// is nothing to interpret: present means this answer did not go to the
    /// user's own provider and they did not ask for that.
    const BYOK_FALLBACK_KEYCHAIN: &'static str = "keychain_unavailable";

    /// Stamp the turn's usage with the reason BYOK was bypassed, when the user
    /// deserves to know.
    ///
    /// Only a keychain failure is marked. A missing key is not a fallback in
    /// any meaningful sense — the user never configured a provider, so nothing
    /// was diverted away from one, and `usage.tier` already says the answer
    /// came from the free tier.
    ///
    /// When the gateway itself returned no usage the marker is dropped rather
    /// than a usage object being fabricated to hold it. That path has already
    /// failed and put an error message in front of the user: they are not being
    /// told a confident answer came from where they expected, which is the
    /// thing this is here to prevent. `TokenUsage` in the frontend requires the
    /// token counts, so a stub carrying only this key would render as a real
    /// turn that cost nothing.
    fn note_byok_fallback(
        usage: Option<serde_json::Value>,
        error: &LlmError,
    ) -> Option<serde_json::Value> {
        if !matches!(error, LlmError::Keychain(_)) {
            return usage;
        }
        usage.map(|mut u| {
            u["byok_fallback"] = serde_json::json!(Self::BYOK_FALLBACK_KEYCHAIN);
            u
        })
    }

    // ── Astral gateway (free metered tier) ──────────────────────────────

    /// Call Astral's own gateway — the free, operator-funded tier used when
    /// the user has not supplied their own provider key.
    ///
    /// `POST {ASTRAL_GATEWAY_URL}/v1/llm` with an `X-Astral-Device-Id` header
    /// so the gateway can meter the allowance per installation. The body
    /// matches `llmBody` in `packages/astral-gateway/src/routes/llm.ts`.
    ///
    /// `/v1/llm` — not `/v1/chat` — because it is a raw completion proxy that
    /// preserves the caller's prompt contract: `system` and `user` stay
    /// separate fields and the reply is the model's own text. `/v1/chat` is the
    /// agentic endpoint; it prepends its own system prompt, drops any system
    /// role and runs a tool loop, so callers like `ask_llm_for_plan` that
    /// demand strict JSON would get conversational prose back and fail to
    /// parse it.
    ///
    /// `model` is deliberately omitted: the user has no key, so the gateway
    /// picks from its own provider chain.
    ///
    /// `tools` likewise: `llmBody` accepts them, but this route executes nothing
    /// — it forwards the declaration to one provider and returns the text, so the
    /// caller would have to run the tool and no caller here can. Web mode used to
    /// send one anyway, and because the shape it sent was Anthropic's rather than
    /// OpenAI's, the gateway's own tool conversion threw on it and answered 503 —
    /// a search that could not even be attempted. The route that runs tools is
    /// `/v1/chat`; see [`Self::WEB_SEARCH_PATH`].
    ///
    /// Returns (response_text, usage_json) exactly like the BYOK path, and
    /// never returns an empty string.
    async fn call_astral_gateway(
        &self,
        system: &str,
        user_msg: &str,
        temperature: Option<f32>,
    ) -> (String, Option<serde_json::Value>) {
        // `self.gateway_url()`, not `Self::gateway_base_url()`: the free tier is
        // one gateway, and this was the only caller reading the address straight
        // off the env var. In production the two are the same value; under test
        // they were not, which left the router — the one path that matters most
        // here — unaddressable by the loopback stub every other gateway call
        // already honours.
        let mut body = serde_json::json!({
            "system": system,
            "user": user_msg,
        });

        if let Some(temp) = temperature {
            body["temperature"] = serde_json::json!(temp);
        }

        // `chars().take()` rather than byte slicing: a user message can end
        // mid-codepoint at byte 80 and slicing there would panic.
        // Length only: what the user typed is not written to the log.
        tracing::info!("[mind] → astral gateway /v1/llm: message of {} chars", user_msg.chars().count());

        // A keychain read on first use: off the async workers.
        let device_id = crate::device::device_id_async().await;

        // Signed and metered by the one signer (`crate::gateway_auth`): app
        // proof, install token and install proof, enrolling on first use and
        // handling the gateway's 401 refusals once.
        let response = self
            .gateway_auth
            .post_json(&self.http, &self.gateway_url(), "/v1/llm", body.to_string().into_bytes(), &[(DEVICE_ID_HEADER, device_id)], None)
            .await;

        let response = match response {
            Ok(r) => r,
            Err(e) => {
                tracing::error!("[mind] astral gateway unreachable: {}", e);
                return (Self::GATEWAY_UNREACHABLE_MSG.to_string(), None);
            }
        };

        let status = response.status().as_u16();

        // 402 — the free allowance is spent. Distinct from 429: waiting does
        // not help, the user needs their own key (or a new allowance window).
        if status == 402 {
            let payload = response.json::<serde_json::Value>().unwrap_or_default();
            tracing::warn!(
                "[mind] astral gateway quota exhausted (scope: {})",
                payload["scope"].as_str().unwrap_or("unknown")
            );
            return (Self::quota_exhausted_message(&payload), None);
        }

        // 429 — the rate limiter. Transient: retrying shortly works.
        if status == 429 {
            tracing::warn!("[mind] astral gateway rate-limited");
            return (Self::RATE_LIMITED_MSG.to_string(), None);
        }

        // 401 after the signer's own retries: an install the gateway will not
        // serve (revoked) or an enrolment it refused. Its sentence names what to
        // do (use your own key); say that rather than "unreachable".
        if let Some(message) = response.install_refusal_message() {
            tracing::warn!("[mind] astral gateway refused this install: {}", message.chars().take(200).collect::<String>());
            return (message, None);
        }

        if !(200..300).contains(&status) {
            let detail = response.text();
            tracing::error!(
                "[mind] astral gateway HTTP {}: {}",
                status,
                detail.chars().take(200).collect::<String>()
            );
            return (Self::GATEWAY_UNREACHABLE_MSG.to_string(), None);
        }

        let raw = match response.json::<serde_json::Value>() {
            Ok(v) => v,
            Err(e) => {
                tracing::error!("[mind] astral gateway sent an unreadable body: {}", e);
                return (Self::GATEWAY_UNREACHABLE_MSG.to_string(), None);
            }
        };

        let content = raw["content"].as_str().unwrap_or("").to_string();
        let model = raw["model"].as_str().unwrap_or("astral-gateway").to_string();

        let usage = raw.get("usage").map(|u| {
            let input_tokens = u["prompt_tokens"].as_u64().unwrap_or(0);
            let output_tokens = u["completion_tokens"].as_u64().unwrap_or(0);
            let total = u["total_tokens"]
                .as_u64()
                .unwrap_or(input_tokens + output_tokens);

            tracing::info!(
                "[mind] ← astral gateway ({}): {} in + {} out = {} tokens (free tier)",
                model, input_tokens, output_tokens, total
            );

            serde_json::json!({
                "prompt_tokens": input_tokens,
                "completion_tokens": output_tokens,
                "total_tokens": total,
                // The free tier is funded by the operator — no user-visible cost.
                "cost_usd": 0.0,
                "model": model,
                "tier": Self::tier_of(&raw),
            })
        });

        if content.trim().is_empty() {
            return (Self::GATEWAY_EMPTY_MSG.to_string(), usage);
        }

        (content, usage)
    }

    /// Base URL of the Astral gateway.
    ///
    /// Single source of truth: `ASTRAL_GATEWAY_URL` (documented in
    /// `apps/desktop/src-tauri/.env.example`), falling back to the public
    /// production deployment when unset.
    pub(crate) fn gateway_base_url() -> String {
        std::env::var("ASTRAL_GATEWAY_URL")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_GATEWAY_URL.to_string())
    }

    /// The gateway this instance talks to — [`Self::gateway_base_url`] in every
    /// build, and a loopback stub under `cfg(test)`. See `gateway_override`.
    fn gateway_url(&self) -> String {
        #[cfg(test)]
        if let Some(ref overridden) = self.gateway_override {
            return overridden.clone();
        }
        Self::gateway_base_url()
    }

    // ── Brand marks (§20.3) ─────────────────────────────────────────────

    /// Where the gateway turns a declared mark into a URL it will serve.
    ///
    /// Contract, held identical on both sides:
    ///
    /// ```text
    /// POST /v1/mark/resolve
    /// body:  { service_id, base_url, mark_path, hints_version }
    /// 200:   { mark_url: "<absolute url>" }
    /// 200:   { refused: "<reason>" }
    /// ```
    const MARK_RESOLVE_PATH: &'static str = "/v1/mark/resolve";

    /// How long a turn will wait for a mark before going without one.
    ///
    /// Short on purpose: the panels open after this, and a logo is never worth
    /// holding an answer for. The gateway's own fetch budget is longer, so a
    /// mark it has to go and get for the first time can lose this race — and
    /// then, since the outcome is cached either way, this run draws the
    /// monogram and the next launch finds the mark waiting in the gateway's
    /// store, resolved and free. Usually there is no race at all: the gateway
    /// resolves marks when it reads a manifest, and the store it answers from
    /// is the same one.
    const MARK_RESOLVE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

    /// The URL the client may load this service's brand mark from, or `None`.
    ///
    /// At most one request per service per `hints_version`, whatever the answer
    /// was: see [`ResolvedMark`]. A service that declares no mark costs nothing
    /// at all — the gateway is never asked.
    async fn mark_url(&self, svc: &UadpServiceEntry) -> Option<String> {
        let declared = svc.mark.as_ref()?;

        if let Some(seen) = self.marks.read().await.get(&svc.id) {
            if seen.hints_version == declared.hints_version {
                return seen.url.clone();
            }
        }

        // `None` here is "not asked" (the install has no credential yet), which
        // is not an outcome: it is not cached, so the next turn asks.
        let resolved = self.ask_gateway_for_mark(svc, declared).await?;
        self.marks.write().await.insert(
            svc.id.clone(),
            ResolvedMark {
                hints_version: declared.hints_version.clone(),
                url: resolved.clone(),
            },
        );
        resolved
    }

    /// The marks for a set of services, asked for together.
    ///
    /// Concurrent rather than sequential because this runs between the services
    /// answering and the panels opening: three cold marks in series would be
    /// three timeouts of dead air, and the same three in parallel is one.
    async fn resolve_marks(&self, services: &[&UadpServiceEntry]) -> HashMap<String, String> {
        let pending = services
            .iter()
            .map(|svc| async move { Some((svc.id.clone(), self.mark_url(svc).await?)) });
        futures::future::join_all(pending)
            .await
            .into_iter()
            .flatten()
            .collect()
    }

    /// Ask the gateway to resolve one declared mark.
    ///
    /// The one rule this function exists to keep: the publisher's own path is
    /// sent, never requested. Astral does not even check that it exists —
    /// checking would be the fetch, and the fetch from a reader's address is
    /// the whole thing §20.3 forbids.
    ///
    /// Every failure is `None` and a debug line. A refusal in particular is an
    /// ordinary outcome and not an error: the gateway does not rasterise yet,
    /// so every SVG mark is refused, and that is most of them.
    ///
    /// The outer `None` means the question was not asked: the install has no
    /// gateway credential yet (an enrolment is running) and a mark is never worth
    /// waiting for one, so this goes without and does not record an outcome.
    async fn ask_gateway_for_mark(
        &self,
        svc: &UadpServiceEntry,
        declared: &DeclaredMark,
    ) -> Option<Option<String>> {
        let base = self.gateway_url();
        // A keychain read on first use: off the async workers.
        let device_id = crate::device::device_id_async().await;

        // The route is signed on the gateway because it spends the gateway's
        // network position rather than its tokens. Signed and metered by the
        // one signer, in-process, so neither key leaves Rust.
        let body = serde_json::json!({
            "service_id": svc.id,
            "base_url": svc.base_url,
            "mark_path": declared.path,
            "hints_version": declared.hints_version,
        });
        let response = self
            .gateway_auth
            .post_json_nowait(
                &self.http,
                &base,
                Self::MARK_RESOLVE_PATH,
                body.to_string().into_bytes(),
                &[(DEVICE_ID_HEADER, device_id)],
                Some(Self::MARK_RESOLVE_TIMEOUT),
            )
            .await;

        let Some(response) = response else {
            tracing::debug!("[mark] {} — no gateway credential yet, not asked", svc.id);
            return None;
        };
        let response = match response {
            Ok(r) => r,
            Err(e) => {
                tracing::debug!("[mark] {} — gateway unreachable, no mark: {}", svc.id, e);
                return Some(None);
            }
        };

        if !response.status().is_success() {
            tracing::debug!("[mark] {} — gateway answered {}", svc.id, response.status());
            return Some(None);
        }

        let body = match response.json::<MarkResolveResponse>() {
            Ok(body) => body,
            Err(e) => {
                tracing::debug!("[mark] {} — unreadable resolve body: {}", svc.id, e);
                return Some(None);
            }
        };

        if let Some(reason) = body.refused.as_deref() {
            tracing::debug!("[mark] {} — gateway refused the mark: {}", svc.id, reason);
            return Some(None);
        }

        let resolved = Self::absolute_mark_url(&base, body.mark_url.as_deref().unwrap_or_default());
        if resolved.is_none() {
            tracing::debug!("[mark] {} — resolve answered neither a URL nor a refusal", svc.id);
        }
        Some(resolved)
    }

    /// The one shape a mark may reach the client in: an absolute `http(s)` URL.
    ///
    /// The contract says the gateway answers with one, and it does. This is
    /// tolerant of the same value expressed as a path (`/v1/mark/<key>`, which
    /// is what the gateway's own chat transport puts on the wire) because
    /// joining it to the gateway's address here cannot produce anything but the
    /// gateway's own origin — and a client that draws a monogram because the
    /// two halves disagreed about a leading slash would be a silent failure.
    ///
    /// Anything else — empty, a `data:` URL, a protocol-relative `//host` —
    /// is refused rather than passed on. An empty string is not a URL, and the
    /// key must be absent instead.
    fn absolute_mark_url(base: &str, raw: &str) -> Option<String> {
        let raw = raw.trim();
        if raw.starts_with("http://") || raw.starts_with("https://") {
            return Some(raw.to_string());
        }
        if raw.starts_with('/') && !raw.starts_with("//") {
            return Some(format!("{}{raw}", base.trim_end_matches('/')));
        }
        None
    }

    /// Shown when the gateway answers 402 `quota_exhausted`.
    ///
    /// The gateway's own `message` is preferred so the wording lives in one
    /// place; the BYOK hint is appended only when the gateway asked for it
    /// (`byok_hint`) and hasn't already said it itself.
    fn quota_exhausted_message(payload: &serde_json::Value) -> String {
        let base = payload["message"]
            .as_str()
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .unwrap_or(Self::QUOTA_EXHAUSTED_FALLBACK);

        let wants_hint = payload["byok_hint"].as_bool().unwrap_or(true);
        let already_hinted = base.contains("API Keys");

        if wants_hint && !already_hinted {
            format!("{base} {}", Self::BYOK_HINT)
        } else {
            base.to_string()
        }
    }

    /// Used when the gateway sends no `message` with its 402.
    const QUOTA_EXHAUSTED_FALLBACK: &'static str =
        "You've used up Astral's free allowance for now.";

    const BYOK_HINT: &'static str =
        "Add your own OpenRouter API key in Settings → API Keys to chat without limits.";

    const RATE_LIMITED_MSG: &'static str =
        "Astral is handling a lot of requests right now. Wait a moment and try again.";

    const GATEWAY_UNREACHABLE_MSG: &'static str =
        "Could not reach Astral's service. Please check your connection and try again.";

    const GATEWAY_EMPTY_MSG: &'static str =
        "Astral's service replied without any text. Please try again.";

    /// Detect if the input is conversational (greetings, small talk, questions about Astral)
    /// rather than a service data request.
    fn is_conversational(input: &str) -> bool {
        let lower = input.to_lowercase().trim().to_string();
        let word_count = lower.split_whitespace().count();

        // Short greetings and small talk
        if word_count <= 5 {
            let greetings = [
                "hi", "hey", "hello", "hola", "holi", "buenas", "buenos dias",
                "good morning", "good afternoon", "good evening", "good night",
                "what's up", "whats up", "sup", "yo", "howdy",
                "how are you", "how r u", "como estas", "que tal", "que onda",
                "thanks", "thank you", "gracias", "bye", "goodbye", "adios",
                "who are you", "what are you", "what can you do", "help",
                "que puedes hacer", "quien eres", "ayuda",
            ];
            for g in &greetings {
                if lower.contains(g) {
                    return true;
                }
            }
        }

        // Questions about Astral itself
        if lower.contains("astral") && (lower.contains("what") || lower.contains("how") || lower.contains("que") || lower.contains("como")) {
            return true;
        }

        false
    }

    /// Get recent conversation history as context string
    async fn get_history_context(&self) -> String {
        let hist = self.history.read().await;
        if hist.len() <= 1 { return String::new(); }
        // Skip the current message (last), include previous ones
        hist[..hist.len() - 1].iter()
            .rev().take(5).collect::<Vec<_>>().into_iter().rev()
            .map(|s| format!("- {}", s))
            .collect::<Vec<_>>().join("\n")
    }

    /// Extract a search query using conversation context.
    /// If the user says "videos and blogs" after mentioning "macbook pro", the query is "macbook pro".
    async fn extract_query_with_context(&self, input: &str) -> String {
        let history = self.get_history_context().await;

        // Always use gateway to extract the search query — it handles:
        // - Typo correction ("vidos" → "videos")
        // - Intent extraction ("i want to see videos about new macbook pro" → "macbook pro")
        // - Context from conversation history
        // This is a single cheap call (~100 tokens) that replaces brute-force retry loops.
        let history_block = if history.is_empty() {
            String::new()
        } else {
            format!("Previous messages:\n{}\n\n", history)
        };

        let prompt = format!(
            "{}User message: \"{}\"\n\n\
             Extract the search keywords the user wants to find. Rules:\n\
             - Fix obvious typos (e.g. 'vidos' → 'videos' is NOT a keyword, it describes the format)\n\
             - Remove format/medium words (videos, photos, articles, posts, music, emails) — those are handled by service routing\n\
             - Keep only the TOPIC: what the user is searching FOR, not what type of content\n\
             - 1-4 words max\n\
             - If the message is generic (just 'show me videos'), reply with 'latest'\n\
             Reply with ONLY the search keywords. No explanation.",
            history_block, input
        );
        let (result, _) = self.call_openrouter(
            super::llm::models::DEFAULT_MODEL,
            "You extract search queries. Reply with ONLY the keywords, nothing else.",
            &prompt,
            Some(0.1),
        ).await;
        let cleaned = result.trim().trim_matches('"').trim_matches('`').to_string();
        if !cleaned.is_empty() && cleaned.len() < 50 {
            tracing::info!("[mind] LLM query: {} chars (from a message of {} chars)", cleaned.chars().count(), input.chars().count());
            return cleaned;
        }

        // Fallback to basic extraction if gateway is unreachable
        Self::extract_query(input)
    }

    /// Process conversation with history context
    async fn process_conversation_with_history<R: tauri::Runtime>(
        &self,
        content: &str,
        history: &str,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let registry_summary = {
            let reg = self.registry.read().await;
            let svc_list: Vec<String> = reg.services.values()
                .map(|s| format!("{} ({})", s.name, s.category))
                .collect();
            if svc_list.is_empty() { "No services connected yet.".to_string() }
            else { format!("Connected services: {}", svc_list.join(", ")) }
        };

        let history_block = if history.is_empty() {
            String::new()
        } else {
            format!("\n\nPrevious user messages:\n{}", history)
        };

        let system = format!(
            "{}\n\n{}{}\n\n\
             When greeting users, introduce yourself as Astral and mention 2-3 things you can do. \
             Vary your greetings — never repeat the same one. \
             Use the conversation history to maintain context and continuity.\
             If the user seems to want data but you're not sure which service, suggest options based on what they asked before.",
            Self::persona_base(language), registry_summary, history_block
        );

        let (response, usage) = self.call_byok_openrouter(&system, content).await;

        self.emit_response_with_usage(&response, usage, app);
        Ok(())
    }

    // ── Web search (the gateway's own `web_search` tool) ──────────────────

    /// Where the gateway runs the web-search tool loop: `POST /v1/chat` with
    /// `mode: "web"`.
    ///
    /// **Not `/v1/llm`.** That route is a raw completion proxy: it forwards
    /// whatever `tools` it is handed to one provider and hands the text back, so
    /// whoever called it owns executing any tool the model asks for. Nobody did.
    /// Web mode declared a tool of `type: "web_search_20250305"` — Anthropic's
    /// *server-side* search — and the deployed chain is OpenRouter serving
    /// `meta-llama/llama-3.3-70b-instruct`, which has no such thing. So the tool
    /// was never callable, the model answered from its own memory wearing the
    /// Astral persona, and a user who asked for videos about a MacBook Pro was
    /// sent to "your YouTube panel" and "your Vimeo panel": panels that did not
    /// exist, describing a search that never happened.
    ///
    /// `/v1/chat` is the route that owns the loop (`packages/astral-gateway/src/
    /// agent/agent.ts`). It declares `web_search` as a plain function tool,
    /// executes the call itself against DuckDuckGo (`agent/web-executor.ts`) and
    /// returns the results next to the prose. Nothing in that depends on which
    /// provider is configured — a function tool is the one shape every provider in
    /// the chain understands, and the route forces `tool_choice: "required"` on the
    /// first iteration when the message carries a data intent, so a chatty model
    /// cannot narrate a search instead of running one.
    const WEB_SEARCH_PATH: &'static str = "/v1/chat";

    /// The envelope `agent/web-executor.ts` puts its results in. Items inside are
    /// `uadp:web_result`; this is the type of the result set itself, and finding it
    /// in the answer is how this side knows a search actually ran.
    const WEB_SEARCH_RESULT_TYPE: &'static str = "uadp:web_search";

    /// The service id the gateway files a web search under, in the same
    /// `data: ServiceResult[]` array a UADP turn uses.
    const WEB_SEARCH_SERVICE_ID: &'static str = "web";

    /// Longest user message the chat route accepts (`chatBody`'s `maxLength` in
    /// `routes/chat.ts`).
    ///
    /// Clamped here rather than discovered as a 400, because a 400 would reach the
    /// user as "nothing was searched" when the truth is that too much was sent.
    const WEB_SEARCH_MAX_INPUT_CHARS: usize = 16_000;

    /// The request body, exactly as the gateway's `chatBody` schema declares it:
    /// `messages` of `user`/`assistant` turns, plus `mode`.
    ///
    /// Two things about the shape are worth stating, because both are consequences
    /// of the gateway's contract rather than choices made here.
    ///
    /// **No tool declaration travels.** The gateway owns the tool list for this
    /// route (`buildTools("web", …)`); a client that sent one would be back to
    /// naming a capability it cannot know the far end has, which is the whole
    /// defect. `mode: "web"` is the entire request for a web search.
    ///
    /// **The language directive arrives as a turn, not as a system prompt.**
    /// `/v1/chat` installs its own system prompt and drops any `system` role, so
    /// the only way to carry the user's Settings language is inside the
    /// conversation. It goes first, acknowledged, so that the *last* user message
    /// is still the real question — the route reads that one to decide intent, and
    /// burying the query under an English instruction would change what it decides.
    /// A `language` field on `chatBody`, fed to the route's existing
    /// `outputLanguageDirective`, would be the better contract; see the handover
    /// note on this change.
    fn web_search_request(message: &str, language: ReplyLanguage) -> serde_json::Value {
        let message: String = message.chars().take(Self::WEB_SEARCH_MAX_INPUT_CHARS).collect();
        serde_json::json!({
            "mode": "web",
            "messages": [
                { "role": "user", "content": language.reply_instruction() },
                { "role": "assistant", "content": "Understood." },
                { "role": "user", "content": message },
            ],
        })
    }

    /// Ask the gateway to search, and hand back what it found.
    ///
    /// Every outcome is either results or a named reason there are none. What it
    /// must never do is come back with prose and no search, which is what the old
    /// path did on every single turn.
    async fn ask_gateway_to_search(
        &self,
        message: &str,
        language: ReplyLanguage,
    ) -> Result<WebAnswer, WebSearchFailure> {
        let base = self.gateway_url();
        let url = format!("{}{}", base, Self::WEB_SEARCH_PATH);
        let body = Self::web_search_request(message, language);

        // A keychain read on first use: off the async workers.
        let device_id = crate::device::device_id_async().await;

        tracing::info!("[mind:web] → {} (mode=web): message of {} chars", url, message.chars().count());

        let response = match self
            .gateway_auth
            .post_json(&self.http, &base, Self::WEB_SEARCH_PATH, body.to_string().into_bytes(), &[(DEVICE_ID_HEADER, device_id)], None)
            .await
        {
            Ok(r) => r,
            Err(e) => {
                tracing::error!("[mind:web] gateway unreachable, nothing searched: {}", e);
                return Err(WebSearchFailure::Unreachable);
            }
        };

        let status = response.status().as_u16();

        // 402 — the operator-funded allowance is spent. Waiting does not help, so
        // the gateway's own sentence (which names what does) is what travels.
        if status == 402 {
            let payload = response.json::<serde_json::Value>().unwrap_or_default();
            tracing::warn!(
                "[mind:web] gateway quota exhausted (scope: {}), nothing searched",
                payload["scope"].as_str().unwrap_or("unknown")
            );
            return Err(WebSearchFailure::QuotaExhausted(Self::quota_exhausted_message(&payload)));
        }

        if status == 429 {
            tracing::warn!("[mind:web] gateway rate-limited, nothing searched");
            return Err(WebSearchFailure::RateLimited);
        }

        // 401 after the signer's own retries: the same reading `/v1/llm` gets.
        if let Some(message) = response.install_refusal_message() {
            tracing::warn!("[mind:web] gateway refused this install, nothing searched: {}", message.chars().take(200).collect::<String>());
            return Err(WebSearchFailure::Refused(message));
        }

        if !(200..300).contains(&status) {
            let detail = response.text();
            tracing::error!(
                "[mind:web] gateway HTTP {}, nothing searched: {}",
                status,
                detail.chars().take(200).collect::<String>()
            );
            return Err(WebSearchFailure::Unreachable);
        }

        let raw = match response.json::<serde_json::Value>() {
            Ok(v) => v,
            Err(e) => {
                tracing::error!("[mind:web] gateway sent an unreadable body: {}", e);
                return Err(WebSearchFailure::Unreachable);
            }
        };

        Ok(Self::read_web_answer(&raw, message))
    }

    /// Read `/v1/chat`'s answer into [`WebAnswer`].
    ///
    /// The results are passed through as the gateway produced them, not rebuilt:
    /// `web-executor.ts` already emits `uadp:web_result` objects with `label`,
    /// `url`, `snippet` and `source_domain`, and the renderer reads exactly those.
    /// Rebuilding them here is how the old path came to re-add a
    /// `google.com/s2/favicons` URL per result — ten third-party requests
    /// announcing a search the user had only just typed — which the gateway had
    /// deliberately removed. Not adding it back does not close that hole on its
    /// own: `packages/uadp-renderer/src/components/WebResult.tsx` synthesises the
    /// same Google URL when the field is absent. What it does mean is that no code
    /// in this crate constructs it.
    ///
    /// An item with no `url` is dropped: a result the user cannot open is not a
    /// result, and the renderer would show a dead row.
    fn read_web_answer(raw: &serde_json::Value, fallback_query: &str) -> WebAnswer {
        let mut answer = WebAnswer {
            text: raw["content"].as_str().unwrap_or_default().trim().to_string(),
            ..WebAnswer::default()
        };

        for entry in raw["data"].as_array().into_iter().flatten() {
            let data = &entry["data"];
            let is_search = data["type"].as_str() == Some(Self::WEB_SEARCH_RESULT_TYPE)
                || entry["serviceId"].as_str() == Some(Self::WEB_SEARCH_SERVICE_ID);
            if !is_search {
                // `visualize` files its own chart result in the same array. It is
                // not a search and must not be counted as one.
                continue;
            }

            // The search ran. Whether it found anything is the next question, and a
            // separate one.
            answer.searched = true;

            if let Some(query) = data["query"].as_str().map(str::trim).filter(|q| !q.is_empty()) {
                if !answer.queries.iter().any(|seen| seen == query) {
                    answer.queries.push(query.to_string());
                }
            }

            let items = data["items"].as_array().into_iter().flatten();
            answer.results.extend(
                items
                    .filter(|item| {
                        item["url"].as_str().is_some_and(|url| !url.trim().is_empty())
                    })
                    .cloned(),
            );
        }

        // The gateway reports the query it searched for; this is only reached when
        // it searched without saying what for.
        if answer.searched && answer.queries.is_empty() {
            answer.queries.push(fallback_query.to_string());
        }

        answer.usage = raw.get("usage").map(|usage| {
            let input_tokens = usage["prompt_tokens"].as_u64().unwrap_or(0);
            let output_tokens = usage["completion_tokens"].as_u64().unwrap_or(0);
            let total = usage["total_tokens"]
                .as_u64()
                .unwrap_or(input_tokens + output_tokens);
            serde_json::json!({
                "prompt_tokens": input_tokens,
                "completion_tokens": output_tokens,
                "total_tokens": total,
                // The route is operator-funded whatever the user's BYOK state —
                // see the note in `process_web_search`.
                "cost_usd": 0.0,
                "tier": Self::tier_of(raw),
                "model": raw["model"].as_str().unwrap_or("astral-gateway"),
                "provider": raw["provider"].as_str().unwrap_or("astral-gateway"),
            })
        });

        answer
    }

    /// The system prompt for the on-device query planner. A machine contract,
    /// so it is pinned to English whatever language the reply will be in.
    const WEB_QUERY_SYSTEM: &'static str =
        "You turn a user's message into one web search query. Reply with ONLY the query.";

    /// Longest reply this crate will accept as a search query.
    ///
    /// A planner that starts explaining itself has not produced a query, and
    /// using the explanation as one would search the web for the model's own
    /// prose. Over this, the keyword fallback is used instead.
    const WEB_QUERY_MAX_CHARS: usize = 120;

    /// Ask for a search query, in the user's own words.
    ///
    /// ## Why the BYOK path cannot just use [`Self::extract_query`]
    ///
    /// That function is a stop-word filter with an English list. For "videos
    /// about the new macbook pro" it yields "macbook pro", which is fine; for
    /// "quiero ver análisis del nuevo macbook pro" it yields "quiero ver
    /// análisis del nuevo macbook pro" minus nothing, because none of those are
    /// in the list — and the user who reported this bug writes in Spanish. The
    /// operator path never had that problem: the gateway's loop asks a model to
    /// pick the query. Taking that away from the BYOK path would hand the user
    /// their chosen model and a worse search, which is not a fix.
    ///
    /// So the planner moves on-device too, onto the same key and the same
    /// model. It costs a second short call on the user's account; the operator
    /// path spends two or more on the operator's.
    ///
    /// ## This is a planned search, not a loop
    ///
    /// One query, one search, one synthesis. The model is not given tools and
    /// cannot ask for another search after seeing the results — there is no
    /// tool executor in this crate. Fixed depth, stated as such.
    ///
    /// Never fails: anything unusable falls back to [`Self::extract_query`],
    /// which is what every pre-BYOK web turn used to send.
    async fn plan_web_query(&self, model: &str, user_input: &str) -> String {
        let fallback = Self::extract_query(user_input);
        let history = self.get_history_context().await;
        let prompt = Self::web_query_prompt(user_input, &history);

        // Low temperature: this is a contract, not a conversation. Same
        // treatment as the routing prompt.
        let Ok((reply, _)) = self
            .openrouter_turn(model, Self::WEB_QUERY_SYSTEM, &prompt, Some(0.1))
            .await
        else {
            tracing::info!("[mind:web:byok] query planning unavailable, using keywords");
            return fallback;
        };

        match Self::read_planned_query(&reply) {
            Some(query) => {
                tracing::info!("[mind:web:byok] planned a query of {} chars from a message of {} chars", query.chars().count(), user_input.chars().count());
                query
            }
            None => fallback,
        }
    }

    /// The planner's prompt.
    ///
    /// Two rules carry the weight. **Keep the user's language**, because the
    /// pages worth finding for a Spanish question are usually Spanish pages and
    /// an English translation of the query quietly changes the answer. **Reply
    /// with the query alone**, because the reply is used as a string and an
    /// apologetic sentence would be searched for verbatim.
    fn web_query_prompt(user_input: &str, history: &str) -> String {
        let history_block = if history.is_empty() {
            String::new()
        } else {
            format!("Previous messages:\n{history}\n\n")
        };
        format!(
            "{}User message: \"{}\"\n\n\
             Write the web search query that finds what they are asking for. Rules:\n\
             - Keep the user's own language. Do not translate it.\n\
             - Fix obvious typos.\n\
             - Drop conversational filler ('I want to see', 'can you find me').\n\
             - 2 to 8 words.\n\
             - Use the previous messages only to resolve what 'it' or 'that' refers to.\n\
             Reply with ONLY the query. No quotes, no explanation, no punctuation at the end.",
            history_block, user_input
        )
    }

    /// Read a planner reply as a query, or decide it is not one.
    ///
    /// Rejects the empty answer and the essay. A model that replied with a
    /// paragraph did not answer the question asked, and searching the web for
    /// the paragraph is worse than searching for the user's own keywords.
    fn read_planned_query(reply: &str) -> Option<String> {
        let cleaned = reply
            .trim()
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .trim_matches('"')
            .trim_matches('`')
            .trim()
            .to_string();

        if cleaned.is_empty() || cleaned.chars().count() > Self::WEB_QUERY_MAX_CHARS {
            return None;
        }
        Some(cleaned)
    }

    /// Where the gateway runs a search and returns the pages, with no model
    /// attached.
    ///
    /// Contract, held identical on both sides
    /// (`packages/astral-gateway/src/routes/chat.ts`):
    ///
    /// ```text
    /// POST /v1/web/search
    /// body:  { query }
    /// 200:   { query, searched: true,  items: [uadp:web_result], response_time_ms }
    /// 200:   { query, searched: false, items: [], error: "search_unavailable" }
    /// ```
    ///
    /// This is the half of web mode that is a *tool*. It costs the operator one
    /// DuckDuckGo HTML fetch and no tokens whatsoever, which is what makes it
    /// servable to everyone while the reasoning moves to whoever can pay for
    /// it. It carries no `tier` and must not: no model of anyone's wrote any of
    /// it, and a `tier` on a result list would make the status line announce a
    /// substitution on the one web turn where the user's own model answers.
    const WEB_RESULTS_PATH: &'static str = "/v1/web/search";

    /// Longest query the search route accepts (`t.String({ maxLength: 512 })`).
    ///
    /// Clamped here rather than discovered as a 422, because a 422 would reach
    /// the user as "nothing was searched" when the truth is that too much was
    /// sent.
    const WEB_RESULTS_MAX_QUERY_CHARS: usize = 512;

    /// Ask the gateway for search results, and nothing else.
    ///
    /// Every outcome is either pages or a named reason there are none. The
    /// statuses are read exactly as [`Self::ask_gateway_to_search`] reads them,
    /// so a quota or rate-limit answer reaches the user in the same words
    /// whichever half of web mode hit it.
    async fn ask_gateway_for_results(&self, query: &str) -> Result<WebResults, WebSearchFailure> {
        let base = self.gateway_url();
        let url = format!("{}{}", base, Self::WEB_RESULTS_PATH);
        let query: String = query
            .trim()
            .chars()
            .take(Self::WEB_RESULTS_MAX_QUERY_CHARS)
            .collect();

        // A keychain read on first use: off the async workers.
        let device_id = crate::device::device_id_async().await;

        tracing::info!("[mind:web] → {} (search only): query of {} chars", url, query.chars().count());

        let response = match self
            .gateway_auth
            .post_json(
                &self.http,
                &base,
                Self::WEB_RESULTS_PATH,
                serde_json::json!({ "query": query }).to_string().into_bytes(),
                &[(DEVICE_ID_HEADER, device_id)],
                None,
            )
            .await
        {
            Ok(r) => r,
            Err(e) => {
                tracing::error!("[mind:web] gateway unreachable, nothing searched: {}", e);
                return Err(WebSearchFailure::Unreachable);
            }
        };

        let status = response.status().as_u16();

        if status == 402 {
            let payload = response.json::<serde_json::Value>().unwrap_or_default();
            tracing::warn!(
                "[mind:web] gateway quota exhausted (scope: {}), nothing searched",
                payload["scope"].as_str().unwrap_or("unknown")
            );
            return Err(WebSearchFailure::QuotaExhausted(Self::quota_exhausted_message(&payload)));
        }

        if status == 429 {
            tracing::warn!("[mind:web] gateway rate-limited, nothing searched");
            return Err(WebSearchFailure::RateLimited);
        }

        // 401 after the signer's own retries: the same reading `/v1/llm` gets.
        if let Some(message) = response.install_refusal_message() {
            tracing::warn!("[mind:web] gateway refused this install, nothing searched: {}", message.chars().take(200).collect::<String>());
            return Err(WebSearchFailure::Refused(message));
        }

        if !(200..300).contains(&status) {
            let detail = response.text();
            tracing::error!(
                "[mind:web] gateway HTTP {} on the search route, nothing searched: {}",
                status,
                detail.chars().take(200).collect::<String>()
            );
            return Err(WebSearchFailure::Unreachable);
        }

        let raw = match response.json::<serde_json::Value>() {
            Ok(v) => v,
            Err(e) => {
                tracing::error!("[mind:web] gateway sent an unreadable search body: {}", e);
                return Err(WebSearchFailure::Unreachable);
            }
        };

        Ok(Self::read_web_only(&raw, &query))
    }

    /// Read `/v1/web/search`'s answer.
    ///
    /// `searched: false` is a failure of the search, not an empty web, and it
    /// is reported as such — the caller words the two differently and the
    /// gateway is explicit about which happened, so this does not have to
    /// guess.
    ///
    /// An item with no `url` is dropped: a result the user cannot open is not a
    /// result, and the renderer would draw a dead row. Everything else is
    /// passed through as the gateway produced it rather than rebuilt — the
    /// objects are already `uadp:web_result` with `label`, `url`, `snippet` and
    /// `source_domain`, which is exactly what the renderer reads.
    fn read_web_only(raw: &serde_json::Value, fallback_query: &str) -> WebResults {
        let query = raw["query"]
            .as_str()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .unwrap_or(fallback_query)
            .to_string();

        if raw["searched"].as_bool() != Some(true) {
            return WebResults { query, searched: false, items: Vec::new() };
        }

        let items = raw["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["url"].as_str().is_some_and(|url| !url.trim().is_empty()))
            .cloned()
            .collect();

        WebResults { query, searched: true, items }
    }

    /// Run one web-mode turn.
    ///
    /// ## The routing decision, which is the whole point of this function
    ///
    /// Web mode has two halves — find pages, then say something true about them
    /// — and they used to be welded together on the gateway. The gateway spends
    /// the operator's provider keys, so it could not be handed the model id the
    /// user picked; the consequence was that a user who had configured BYOK
    /// *specifically so that he paid* read `meta-llama/llama-3.3-70b-instruct`
    /// under every web answer while the picker showed DeepSeek ticked, and
    /// reported it twice.
    ///
    /// So the halves are separated. The gateway serves the search
    /// ([`Self::WEB_RESULTS_PATH`] — a DuckDuckGo fetch, no tokens, nobody's
    /// model) and whoever can pay does the reasoning:
    ///
    /// - **a key in the keychain** → [`Self::web_turn_on_own_model`]. The
    ///   user's model answers, on the user's account, from this device. The key
    ///   never leaves the OS keychain — `crates/llm-client` reads it per call
    ///   and the gateway is not in the request at all.
    /// - **no key** → [`Self::web_turn_on_operator_tier`]. The operator's
    ///   agentic loop, exactly as before, with the substitution disclosed.
    ///
    /// ## What has NOT moved on-device
    ///
    /// The loop. The gateway's `mode: "web"` path can decide to search again
    /// with a better query, and nothing in this crate can run a tool call —
    /// there is no tool-execution path here and `openrouter_turn` reads
    /// `choices[0].message.content` and nothing else. What moved is the final
    /// synthesis over one search. That is a real improvement for the user who
    /// asked for it and it is not the same thing as an on-device agent; saying
    /// otherwise would be the kind of claim this codebase keeps having to
    /// retract. A second iteration would need a tool executor in Rust, and that
    /// is the next change, not this one.
    ///
    /// ## The three outcomes, kept apart
    ///
    /// - **results** — they go out as panels, and the prose is the gloss on them;
    /// - **a search that found nothing** — said as that, from localised copy;
    /// - **a search that could not be run** — said as *that*, on `agent:error`
    ///   with [`AgentError::web_search_unavailable`], and with no reply composed.
    ///   This is the one the old path could not express: it asked the model for an
    ///   answer regardless, and got a confident one.
    async fn process_web_search<R: tauri::Runtime>(
        &self,
        query: &str,
        user_input: &str,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let chosen = self.model_override.read().await.clone();
        let brain = Self::decide_web_brain(self.byok_key().await, chosen.as_deref());

        match brain {
            WebBrain::OwnModel { model } => {
                self.web_turn_on_own_model(&model, query, user_input, language, app)
                    .await
            }
            WebBrain::OperatorTier { keychain_unavailable } => {
                self.web_turn_on_operator_tier(
                    query,
                    user_input,
                    language,
                    chosen.as_deref(),
                    keychain_unavailable,
                    app,
                )
                .await
            }
        }
    }

    /// Who reasons over this turn's search results.
    ///
    /// Pure, and separated from the keychain probe on purpose: the four cases
    /// below are the product decision, and a decision nobody can test is a
    /// decision nobody can review. See `tests::web_brain_*`.
    ///
    /// | key | picker | who answers |
    /// |---|---|---|
    /// | present | a model | that model, user's account |
    /// | present | Auto | [`DEFAULT_MODEL`], user's account |
    /// | absent | either | the operator's chain, disclosed |
    /// | unreadable | either | the operator's chain, disclosed, with a reason |
    ///
    /// The Auto row is the one worth arguing about. "Auto" could mean "let
    /// Astral pick, and let Astral pay" — but a user who has gone to Settings
    /// and pasted an OpenRouter key has said which account this app spends on,
    /// and nothing about leaving the model picker alone retracts that. Auto is
    /// a choice about *which model*, not about *whose bill*, so it resolves to
    /// Astral's default model on the user's own key. Nothing is displaced, so
    /// nothing is disclosed — the status line simply names the model that
    /// answered, which is all it ever needed to do.
    ///
    /// [`DEFAULT_MODEL`]: super::llm::models::DEFAULT_MODEL
    fn decide_web_brain(key: ByokKey, chosen: Option<&str>) -> WebBrain {
        match key {
            ByokKey::Present => WebBrain::OwnModel {
                model: chosen
                    .map(str::trim)
                    .filter(|m| !m.is_empty())
                    .unwrap_or(super::llm::models::DEFAULT_MODEL)
                    .to_string(),
            },
            ByokKey::Absent => WebBrain::OperatorTier { keychain_unavailable: false },
            ByokKey::Unreadable => WebBrain::OperatorTier { keychain_unavailable: true },
        }
    }

    /// Ask the OS keychain whether the user has their own OpenRouter key.
    ///
    /// A presence probe and nothing else: `SecretStore::get` returns the
    /// secret, this returns whether there was one, and the value is dropped
    /// inside this function. Nothing about the key reaches the caller, the
    /// frontend, or a log line.
    ///
    /// Asked *before* the turn is routed rather than discovered from a
    /// `MissingKey` error halfway through, because the answer decides which of
    /// two different requests to make. Doing it the other way round means
    /// starting the operator's agentic loop and then wishing you hadn't.
    async fn byok_key(&self) -> ByokKey {
        // A test must never read the developer's own keychain: on a machine
        // with a real OpenRouter key stored, every web-mode test would route
        // to a billed live API call with the developer's credential. A stub
        // gateway is only ever configured by a test (see `gateway_override`),
        // so this cannot affect a shipped build. The on-device branch is
        // covered by `decide_web_brain` and the prompt/usage builders, which
        // are pure.
        #[cfg(test)]
        if self.gateway_override.is_some() {
            return ByokKey::Absent;
        }

        match identity_broker::SecretStore::get("byok", Provider::OpenRouter.as_str()) {
            Ok(Some(_)) => ByokKey::Present,
            Ok(None) => ByokKey::Absent,
            Err(e) => {
                tracing::warn!(
                    "[mind:web] keychain unreadable ({}) — routing this turn to the operator tier",
                    e
                );
                ByokKey::Unreadable
            }
        }
    }

    /// A web turn the user's own model answers.
    ///
    /// Two requests, in this order, and the order is the design: the gateway is
    /// asked for pages, then the user's model is asked about those pages. The
    /// second request goes straight to OpenRouter from this process with the
    /// key read out of the OS keychain for the duration of the call. The
    /// gateway is not in it, sees none of it, and could not be given the key
    /// even by mistake.
    ///
    /// The three ways this ends:
    ///
    /// - **the search failed** → `agent:error`, no prose, same as the operator
    ///   path. Nothing was found, so there is nothing to word.
    /// - **the search found nothing** → the panels are empty and the localised
    ///   "searched, found nothing" sentence goes out *without* calling the
    ///   model. Paying the user's account to have a model say "there was
    ///   nothing" about an empty list is both a cost and an invitation to
    ///   invent.
    /// - **the user's provider refused** → the panels stay and the prose says
    ///   so, by model name. It does **not** fall back to the operator's model;
    ///   [`ReplyLanguage::byok_model_refused_reply`] carries the argument.
    async fn web_turn_on_own_model<R: tauri::Runtime>(
        &self,
        model: &str,
        query: &str,
        user_input: &str,
        language: ReplyLanguage,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let start = std::time::Instant::now();
        let message = if user_input.trim().is_empty() { query } else { user_input };

        // The query the user's own model would search for, not the one an
        // English stop-word list leaves behind. See `plan_web_query`; `query`
        // is that fallback and is what this returns if the planner cannot be
        // reached.
        let planned = self.plan_web_query(model, message).await;

        let _ = app.emit(
            "agent:searching",
            serde_json::json!({ "services": ["web"], "query": &planned }),
        );

        let found = match self.ask_gateway_for_results(&planned).await {
            Ok(found) => found,
            Err(failure) => {
                let _ = app.emit(
                    "agent:error",
                    AgentError::web_search_unavailable(failure.message(language)),
                );
                return Ok(());
            }
        };

        // A search that did not run is not an empty web, and this path must not
        // borrow the other's sentence. The gateway says which happened, so
        // there is nothing to infer: `searched: false` goes out on
        // `agent:error` exactly like an unreachable gateway, because from the
        // user's side it is the same event — nothing was searched.
        if !found.searched {
            tracing::warn!("[mind:web:byok] the gateway answered without searching");
            let _ = app.emit(
                "agent:error",
                AgentError::web_search_unavailable(
                    WebSearchFailure::Unreachable.message(language),
                ),
            );
            return Ok(());
        }

        self.emit_web_results(&found.items, app);

        let queries = vec![found.query.clone()];

        if found.items.is_empty() {
            tracing::info!("[mind:web:byok] searched a query of {} chars, nothing found", found.query.chars().count());
            let usage = Self::web_usage(
                None,
                start.elapsed().as_millis(),
                &queries,
                0,
            );
            self.emit_response_with_usage(language.web_search_empty_reply(), Some(usage), app);
            return Ok(());
        }

        let persona = self.build_persona(language).await;
        let history = self.get_history_context().await;
        let prompt = Self::web_synthesis_prompt(message, &history, &found.items, language);

        // No temperature override, same as every other conversational call:
        // the user picked this model and its own sampling is part of what they
        // picked.
        match self.openrouter_turn(model, &persona, &prompt, None).await {
            Ok((text, model_usage)) => {
                let usage = Self::web_usage(
                    model_usage,
                    start.elapsed().as_millis(),
                    &queries,
                    found.items.len(),
                );
                tracing::info!(
                    "[mind:web:byok] {} results, answered by {}",
                    found.items.len(),
                    usage["model"].as_str().unwrap_or(model)
                );
                self.emit_response_with_usage(&text, Some(usage), app);
                Ok(())
            }
            Err(e) => {
                // The provider's own words go to the log and no further: it is a
                // remote string, and the user needs the actionable sentence
                // rather than a vendor error code.
                tracing::error!(
                    "[mind:web:byok] {} refused the request, no summary composed: {}",
                    model,
                    e
                );
                let usage = Self::web_usage(
                    None,
                    start.elapsed().as_millis(),
                    &queries,
                    found.items.len(),
                );
                self.emit_response_with_usage(
                    &language.byok_model_refused_reply(model),
                    Some(usage),
                    app,
                );
                Ok(())
            }
        }
    }

    /// A web turn the operator's gateway answers, for a user with no key.
    ///
    /// Unchanged from what shipped, and deliberately so: this path keeps the
    /// gateway's agentic loop, which can refine a query and search again. The
    /// free tier is a real feature and the users on it are the ones with the
    /// least; taking the better search away from them to make the two paths
    /// symmetrical would be a regression dressed as tidiness.
    ///
    /// What it owes the user is the disclosure, and that is what changed. The
    /// turn carries `tier` (now stated by the gateway, read here) and
    /// `requested_model` whenever the picker named something the operator's
    /// chain did not serve, so the status line reads
    /// "Openrouter · meta-llama/llama-3.3-70b-instruct · not
    /// ~deepseek/deepseek-flash-latest" instead of leaving the user to guess
    /// whether a label he did not recognise was his own choice.
    async fn web_turn_on_operator_tier<R: tauri::Runtime>(
        &self,
        query: &str,
        user_input: &str,
        language: ReplyLanguage,
        chosen: Option<&str>,
        keychain_unavailable: bool,
        app: &tauri::AppHandle<R>,
    ) -> Result<(), MindError> {
        let start = std::time::Instant::now();

        // `chatBody` requires a non-empty message; an empty turn falls back to the
        // extracted query, which has its own non-empty fallback.
        let message = if user_input.trim().is_empty() { query } else { user_input };

        // Tell the frontend we're searching.
        let _ = app.emit(
            "agent:searching",
            serde_json::json!({
                "services": ["web"],
                "query": query
            }),
        );

        let answer = match self.ask_gateway_to_search(message, language).await {
            Ok(answer) => answer,
            Err(failure) => {
                // Said, not chatted. The severity travels in the payload rather
                // than being inferred from how far the turn got: `agent:searching`
                // has already gone out, so a reader working it out from the thought
                // trace would call this a failure and shout it, when it is a calm
                // "nothing was searched, ask again".
                let _ = app.emit(
                    "agent:error",
                    AgentError::web_search_unavailable(failure.message(language)),
                );
                return Ok(());
            }
        };

        let elapsed_ms = start.elapsed().as_millis();
        tracing::info!(
            "[mind:web] {} results from {} search(es), searched={}, {}ms",
            answer.results.len(),
            answer.queries.len(),
            answer.searched,
            elapsed_ms
        );

        // Emit the results as data panels, so what the user reads has something
        // behind it they can check.
        self.emit_web_results(&answer.results, app);

        let mut usage = Self::web_usage(
            answer.usage.clone(),
            elapsed_ms,
            &answer.queries,
            answer.results.len(),
        );
        // The model the user picked did not answer this, and on this path could
        // not have: see `mark_model_not_used`. Said in the status line rather
        // than left for the user to notice, because the alternative is what
        // happened — a user picked DeepSeek, read
        // "meta-llama/llama-3.3-70b-instruct" next to every answer, and had no
        // way to tell a substitution from a label he did not recognise.
        Self::mark_model_not_used(&mut usage, chosen);
        if keychain_unavailable {
            // The user may well have a key; we could not read the keychain. The
            // same marker the ordinary BYOK fallback uses, for the same reason.
            usage["byok_fallback"] = serde_json::json!(Self::BYOK_FALLBACK_KEYCHAIN);
        }

        if !answer.searched {
            tracing::warn!("[mind:web] the gateway answered without searching");
        }

        self.emit_response_with_usage(&answer.reply(language), Some(usage), app);
        Ok(())
    }

    /// Put a web result list on the canvas.
    ///
    /// Shared by both web paths so the panels are identical whoever did the
    /// reasoning. An empty list emits nothing at all: a panel with no rows
    /// reads as a failed render rather than as an empty web.
    fn emit_web_results<R: tauri::Runtime>(
        &self,
        items: &[serde_json::Value],
        app: &tauri::AppHandle<R>,
    ) {
        if items.is_empty() {
            return;
        }
        let _ = app.emit(
            "agent:action_result",
            serde_json::json!({
                "results": [{
                    "action": "web_search",
                    "service": Self::WEB_SEARCH_SERVICE_ID,
                    "success": true,
                    "data": { "items": items },
                    "hints": {
                        "category": "web",
                        "rendering": {
                            "layout": "list",
                            "default_view": "list"
                        }
                    }
                }]
            }),
        );
    }

    /// The status-line facts for a web turn, on top of whatever the answering
    /// model reported.
    ///
    /// `base` is the usage from whoever answered — OpenRouter on the BYOK path,
    /// the gateway on the operator path — and it is what carries `model`,
    /// `provider`, the token counts and the real cost. **Nothing here
    /// overwrites `model`.** That field is the only reason this bug was ever
    /// found: the status line names the model that actually answered, and a
    /// turn where that is the user's DeepSeek must read `deepseek/...`, a turn
    /// where it is the operator's Llama must read `meta-llama/...`, and neither
    /// may be relabelled to look like the other.
    ///
    /// No `pages_crawled`: a result list is read, not crawled. The old path set
    /// it to the result count, so every turn claimed to have opened ten
    /// articles it had never fetched.
    fn web_usage(
        base: Option<serde_json::Value>,
        elapsed_ms: u128,
        queries: &[String],
        result_count: usize,
    ) -> serde_json::Value {
        let mut usage = base.unwrap_or_else(|| serde_json::json!({}));
        usage["search_mode"] = serde_json::json!("web");
        usage["response_time_ms"] = serde_json::json!(elapsed_ms);
        usage["result_count"] = serde_json::json!(result_count);
        usage["search_queries"] = serde_json::json!(queries);
        usage
    }

    /// The prompt that turns a result list into two or three true sentences.
    ///
    /// Built from the same [`Self::DATA_GROUNDING_RULES`] the UADP path uses,
    /// and for the same reason: handed a list and an instruction to be helpful,
    /// a model will name a publisher that is not in it. Every title, snippet
    /// and domain the model is allowed to mention is in the block above the
    /// rules, and the rules say so in as many words.
    ///
    /// Each result is rendered as title / domain / snippet and nothing else.
    /// The URL is deliberately absent: the model has no reason to quote one,
    /// the panels carry the links, and a URL in the prompt is a string a model
    /// will cheerfully recombine into one that does not exist.
    fn web_synthesis_prompt(
        user_input: &str,
        history: &str,
        items: &[serde_json::Value],
        language: ReplyLanguage,
    ) -> String {
        let mut list = String::new();
        for (i, item) in items.iter().enumerate() {
            let title = item["label"]
                .as_str()
                .or_else(|| item["title"].as_str())
                .unwrap_or("(untitled)")
                .trim();
            let domain = item["source_domain"].as_str().unwrap_or("").trim();
            let snippet = item["snippet"].as_str().unwrap_or("").trim();
            list.push_str(&format!("{}. {}", i + 1, Self::truncate_chars(title, 200)));
            if !domain.is_empty() {
                list.push_str(&format!(" — {domain}"));
            }
            list.push('\n');
            if !snippet.is_empty() {
                list.push_str(&format!("   {}\n", Self::truncate_chars(snippet, 400)));
            }
        }

        let history_block = if history.is_empty() {
            String::new()
        } else {
            format!("\n\nConversation context (previous messages):\n{history}")
        };

        format!(
            "The user asked: '{}'{}\n\nHere are the web results that came back. They are the \
             only pages you have, and you have not opened any of them — you have these \
             titles, domains and snippets:\n{}\n\n{}\n{}",
            user_input,
            history_block,
            list,
            Self::DATA_GROUNDING_RULES,
            language.reply_instruction()
        )
    }

    fn emit_response<R: tauri::Runtime>(&self, content: &str, app: &tauri::AppHandle<R>) {
        self.emit_response_with_usage(content, None, app);
    }

    fn emit_response_with_usage<R: tauri::Runtime>(&self, content: &str, usage: Option<serde_json::Value>, app: &tauri::AppHandle<R>) {
        tracing::debug!("response: {}...", Self::truncate_chars(content, 80));
        let _ = app.emit("agent:token", serde_json::json!({"token": "", "done": true}));
        let mut payload = serde_json::json!({"text": content, "modality": "text"});
        if let Some(u) = usage {
            payload["usage"] = u;
        }
        let _ = app.emit("agent:response", payload);
    }

    // ── Public API ──────────────────────────────────────────────────────

    /// Manually register an external UADP domain.
    pub async fn register_domain(&self, domain: &str) -> bool {
        self.discover_domain(domain).await
    }

    /// List all registered services.
    pub async fn list_services(&self) -> Vec<serde_json::Value> {
        let reg = self.registry.read().await;
        reg.services.values().map(|s| serde_json::json!({
            "id": s.id,
            "name": s.name,
            "base_url": s.base_url,
            "category": s.category,
            "source": serde_json::to_value(&s.source).unwrap_or_default(),
            "endpoints": s.endpoints.len(),
            "keywords": s.keywords,
            // Whether Demo Mode has to be on for this service to be routed to.
            //
            // Additive, and the one thing this list owes the frontend now that the
            // toggle does something: a settings panel that lists fourteen services
            // and then answers every question with "connect an account" is telling
            // the user two contradictory things. Which of these is routable in real
            // mode is a question only this side can answer — it depends on each
            // manifest's own declaration — so it is answered here rather than
            // re-derived from a list of ids in TypeScript, which is the copy that
            // would drift.
            "demo_only": s.carries_demonstration_data(),
        })).collect()
    }

    /// Every UADP connector Astral knows of, and whether it managed to reach
    /// any of them.
    ///
    /// ## Why this discovers rather than reporting what it holds
    ///
    /// The first thing a user opens a connector menu for is to see something,
    /// and on a cold launch the registry is empty until a round has run. So a
    /// round is run — or, when one is already in flight, awaited:
    /// [`Self::ensure_discovered`] takes the discovery mutex, which is what
    /// makes "decide whether to probe, then probe" a single step, so two
    /// callers arriving together cost one round rather than two and the second
    /// finds the first one's answer.
    ///
    /// It is not a forced refresh. A round that has already reached something
    /// is latched for the run, and a host that keeps refusing is held by
    /// [`DISCOVERY_RETRY_BACKOFF`] — opening a menu must not become a way to
    /// probe fourteen services on every click. Both of those return
    /// immediately, so this is cheap in the only two cases where it is called
    /// repeatedly.
    ///
    /// ## What the two failure states look like from here
    ///
    /// `reached` comes off the discovery state, never off `services.len()`. See
    /// [`connectors::ConnectorCatalog::reached`] for the whole argument; the
    /// short version is that `services: []` means two opposite things depending
    /// on it, and this module has already shipped the bug where an outage and
    /// an empty answer shared a representation.
    pub async fn connector_catalog(&self) -> connectors::ConnectorCatalog {
        self.ensure_discovered().await;

        // Three locks, taken one at a time and in this order. `ensure_discovered`
        // has released the discovery mutex by the time it returns, so re-taking
        // it here cannot deadlock, and nothing below holds a guard across an
        // await that could want another.
        let reached = self.discovery.lock().await.settled;
        let discovered_at = *self.manifests_confirmed_at.read().await;

        let mut services: Vec<connectors::ConnectorService> = {
            let reg = self.registry.read().await;
            reg.services.values().map(UadpServiceEntry::as_connector).collect()
        };

        // A menu has to stop reordering itself. The registry is a `HashMap`, so
        // its iteration order is a property of this process and not of the
        // catalog; sorted by the name the user reads, with the id as the
        // tiebreak so that two services sharing a display name still have one
        // stable order.
        services.sort_by(|a, b| {
            a.name
                .to_lowercase()
                .cmp(&b.name.to_lowercase())
                .then_with(|| a.id.cmp(&b.id))
        });

        connectors::ConnectorCatalog { services, discovered_at, reached }
    }

    pub async fn set_model(&self, model: String) {
        *self.model_override.write().await = Some(model);
    }

    /// Reset to the default model (used by the "Auto" option in the picker).
    pub async fn clear_model(&self) {
        *self.model_override.write().await = None;
    }

    pub async fn model(&self) -> String {
        self.model_override.read().await.clone()
            .unwrap_or_else(|| "gateway".to_string())
    }
}

#[cfg(test)]
mod discovery_tests {
    use super::*;

    /// Demo Mode as the product ships it and as every test below but the demo
    /// ones runs: on. Spelled rather than passed as a bare `true` so a reader can
    /// tell "this turn is in the demonstration universe" from the dozen other
    /// booleans in these signatures.
    const DEMO_ON: bool = true;
    /// Demo Mode off — the real-data universe, where a service that declares
    /// demonstration data is not in the catalog at all.
    const DEMO_OFF: bool = false;

    fn manifest_with_id(service_id: &str) -> serde_json::Value {
        serde_json::json!({ "service_id": service_id, "category": "uadp:informational" })
    }

    fn entry_with_languages(languages: serde_json::Value) -> UadpServiceEntry {
        let mut manifest = manifest_with_id("svc");
        manifest["languages"] = languages;
        AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External)
    }

    #[test]
    fn register_404_and_405_mean_the_host_has_no_auth() {
        use reqwest::StatusCode;
        assert!(register_means_no_auth(StatusCode::NOT_FOUND));
        assert!(register_means_no_auth(StatusCode::METHOD_NOT_ALLOWED));
        for s in [StatusCode::OK, StatusCode::UNAUTHORIZED, StatusCode::TOO_MANY_REQUESTS, StatusCode::INTERNAL_SERVER_ERROR, StatusCode::BAD_GATEWAY] {
            assert!(!register_means_no_auth(s), "{s} must stay retryable");
        }
    }

    #[test]
    fn no_auth_back_off_is_scoped_to_the_base_and_expires() {
        let t0 = Instant::now();
        let mark = Some(("https://a.example".to_string(), t0));
        assert!(no_auth_route_applies(&mark, "https://a.example", t0));
        assert!(!no_auth_route_applies(&mark, "https://b.example", t0), "another base is not skipped");
        assert!(!no_auth_route_applies(&None, "https://a.example", t0));
        assert!(no_auth_route_applies(&mark, "https://a.example", t0 + NO_AUTH_ROUTE_TTL - Duration::from_secs(1)));
        assert!(!no_auth_route_applies(&mark, "https://a.example", t0 + NO_AUTH_ROUTE_TTL));
    }

    /// §19.3: the declared languages come off the manifest and are validated
    /// with `uadp-client`'s own rules, not a second copy of them.
    #[test]
    fn a_declared_languages_block_reaches_the_service_entry() {
        let entry = entry_with_languages(serde_json::json!({
            "default": "en",
            "content": ["en", "es-ES"],
            "negotiation": "accept_language",
        }));
        assert_eq!(entry.languages, vec!["en".to_string(), "es-ES".to_string()]);
        let declared = entry.declared_languages().expect("tags are declared");
        assert_eq!(declared.len(), 2);
        assert_eq!(declared[1].as_str(), "es-ES");
    }

    /// §19.11: a broken block is ignored whole. The service stays reachable and
    /// is simply treated as declaring nothing — which is not the same as
    /// declaring English.
    #[test]
    fn a_broken_languages_block_leaves_the_service_declaring_nothing() {
        for broken in [
            serde_json::json!({ "default": "english", "content": ["english"], "negotiation": "accept_language" }),
            serde_json::json!({ "default": "es", "content": ["en"], "negotiation": "accept_language" }),
            serde_json::json!({ "default": "en", "content": ["en"], "negotiation": "query_param" }),
            serde_json::json!("en"),
        ] {
            let entry = entry_with_languages(broken.clone());
            assert!(entry.languages.is_empty(), "should have ignored {broken}");
            assert!(entry.declared_languages().is_none());
            // Still a usable service entry.
            assert_eq!(entry.id, "svc");
        }
    }

    #[test]
    fn a_manifest_without_a_languages_block_declares_nothing() {
        let entry = AstralMind::parse_manifest(
            "svc",
            "https://svc.example",
            &manifest_with_id("svc"),
            ServiceSource::External,
        );
        assert!(entry.declared_languages().is_none());
    }

    /// A registry file written before this field existed must still load — a
    /// stale cache is a reason to re-probe, never a reason to lose every
    /// discovered service.
    #[test]
    fn a_registry_persisted_without_languages_still_loads() {
        let entry = AstralMind::parse_manifest(
            "svc",
            "https://svc.example",
            &manifest_with_id("svc"),
            ServiceSource::External,
        );
        let mut json = serde_json::to_value(&entry).expect("entry serializes");
        json.as_object_mut().expect("object").remove("languages");
        let restored: UadpServiceEntry =
            serde_json::from_value(json).expect("an older entry still loads");
        assert!(restored.languages.is_empty());
    }

    fn entry_with_provider(provider: Option<serde_json::Value>) -> UadpServiceEntry {
        let mut manifest = manifest_with_id("svc");
        if let Some(block) = provider {
            manifest["provider"] = block;
        }
        AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External)
    }

    /// The result object the frontend actually reads off `agent:action_result`,
    /// for a service whose mark the gateway did not resolve — which is the
    /// ordinary case and the one every non-mark assertion wants.
    fn emitted(entry: &UadpServiceEntry) -> serde_json::Value {
        emitted_with_mark(entry, None)
    }

    /// The same payload, for a given outcome of the mark resolution.
    fn emitted_with_mark(entry: &UadpServiceEntry, mark_url: Option<&str>) -> serde_json::Value {
        let outcome = uadp_client::classify(None, None, None);
        AstralMind::action_result_payload(
            entry,
            &serde_json::json!({ "items": [{ "id": "1" }] }),
            true,
            &outcome,
            mark_url,
        )
    }

    /// §17.8: the panel may only paint its surface once Astral's own chrome can
    /// name who publishes it, so the manifest's `provider` has to survive the
    /// trip out of Rust. It does so unflattened — the renderer accepts both an
    /// object and a bare hostname, and rewriting either here would be us
    /// deciding for it — and under the key `publisher`, which is what the gateway
    /// calls the same block. That `provider` is absent is asserted too, and is
    /// not redundant: two transports naming one thing differently is exactly how
    /// the attribution goes missing with nothing raising an error.
    #[test]
    fn the_manifests_provider_reaches_the_emitted_payload_as_publisher() {
        let block = serde_json::json!({
            "name": "PKO Bank Polski",
            "domain": "pkobp.pl",
            "logo": "https://pkobp.pl/logo.svg",
        });
        let entry = entry_with_provider(Some(block.clone()));
        assert_eq!(entry.publisher.as_ref(), Some(&block));
        let payload = emitted(&entry);
        assert_eq!(payload["publisher"], block);
        assert!(
            payload.get("provider").is_none(),
            "`provider` means the LLM backend; the publisher must not also claim it"
        );

        // A bare hostname is a legal provider block and stays a string.
        let entry = entry_with_provider(Some(serde_json::json!("pkobp.pl")));
        assert_eq!(emitted(&entry)["publisher"], serde_json::json!("pkobp.pl"));
    }

    /// A service that publishes nothing usable must arrive with no publisher at
    /// all — not `null`, not `{}`, and above all not a name we made up. The
    /// frontend then shows "unidentified source" and refuses the surface, which
    /// is the incentive working, so there is nothing here to paper over.
    #[test]
    fn a_manifest_without_a_usable_provider_emits_none() {
        for nothing in [
            None,
            Some(serde_json::Value::Null),
            Some(serde_json::json!("")),
            Some(serde_json::json!("   ")),
            Some(serde_json::json!({})),
        ] {
            let entry = entry_with_provider(nothing.clone());
            assert!(entry.publisher.is_none(), "should have published nothing: {nothing:?}");
            let payload = emitted(&entry);
            assert!(
                payload.get("publisher").is_none(),
                "the key itself must be absent, got {:?}",
                payload.get("publisher")
            );
        }
    }

    /// A block that names a publisher but not its domain is forwarded as it came.
    /// Whether that identifies anyone is the renderer's single call (it refuses
    /// it); guessing a domain from the base URL here would forge the attribution
    /// the service declined to give.
    #[test]
    fn an_incomplete_provider_block_is_forwarded_verbatim() {
        let block = serde_json::json!({ "name": "Someone" });
        let entry = entry_with_provider(Some(block.clone()));
        assert_eq!(emitted(&entry)["publisher"], block);
        assert!(emitted(&entry)["publisher"].get("domain").is_none());
    }

    // ── §5.1: what a connector menu needs to offer a sign-in ───────────

    /// A manifest shaped like the reference services' real ones: mostly public
    /// reads, a couple of writes behind a token, and no top-level `auth` block
    /// — measured against the live `nova` manifest on 2026-10-13, which
    /// declares twelve endpoints of which two are gated and says nothing about
    /// *how* it authenticates.
    fn a_manifest_with_gated_endpoints() -> serde_json::Value {
        let mut manifest = manifest_with_id("nova");
        manifest["endpoints"] = serde_json::json!([
            { "path": "/uadp/v1/feed", "method": "GET",
              "description": "Main timeline feed", "auth_required": false },
            { "path": "/uadp/v1/search", "method": "GET",
              "description": "Search posts", "auth_required": false },
            { "path": "/uadp/v1/post/create", "method": "POST",
              "description": "Create a new post", "auth_required": true },
            // No `auth_required` key at all — the pre-§5.1 shape, and the one
            // whose reading has to be stated rather than guessed.
            { "path": "/uadp/v1/trending", "method": "GET",
              "description": "Trending topics" },
        ]);
        manifest
    }

    /// The field was being read off the wire and dropped. A connector menu
    /// cannot be built without it: it is the difference between offering a
    /// sign-in where there is one and telling a user they cannot read a public
    /// feed.
    #[test]
    fn an_endpoint_that_declares_auth_required_keeps_saying_so() {
        let entry = AstralMind::parse_manifest(
            "nova",
            "https://svc.example",
            &a_manifest_with_gated_endpoints(),
            ServiceSource::Cosmos,
        );

        let gated: Vec<(&str, bool)> = entry
            .endpoints
            .iter()
            .map(|ep| (ep.path.as_str(), ep.auth_required))
            .collect();
        assert_eq!(
            gated,
            [
                ("/uadp/v1/feed", false),
                ("/uadp/v1/search", false),
                ("/uadp/v1/post/create", true),
                // A manifest that said nothing is not read as a requirement —
                // see `UadpEndpoint::auth_required` for which direction an
                // unprovable guess has to fail in.
                ("/uadp/v1/trending", false),
            ]
        );

        let connector = entry.as_connector();
        assert!(
            connector.needs_auth,
            "one gated endpoint is enough to make this a connector with a sign-in"
        );
        assert_eq!(connector.endpoints.len(), 4, "every endpoint reaches the menu");
        assert!(connector.endpoints[2].auth_required);
        assert_eq!(connector.source, connectors::ConnectorSource::Cosmos);
    }

    /// And the other direction: a service with nothing gated must not be given
    /// a sign-in the user cannot complete. Astral's own landing manifest is
    /// exactly this — eighteen endpoints, every one of them public.
    #[test]
    fn a_service_with_nothing_gated_offers_no_sign_in() {
        let mut manifest = manifest_with_id("astral");
        manifest["endpoints"] = serde_json::json!([
            { "path": "/uadp/v1/page", "method": "GET", "auth_required": false },
            { "path": "/uadp/v1/search", "method": "GET" },
        ]);
        let connector =
            AstralMind::parse_manifest("astral", "https://svc.example", &manifest, ServiceSource::External)
                .as_connector();

        assert!(!connector.needs_auth);
        assert!(connector.endpoints.iter().all(|ep| !ep.auth_required));
    }

    /// The auth *type* decides where the user is sent, so it travels separately
    /// from "is anything gated". The vocabulary is `uadp-core`'s
    /// `AuthConfigSchema.type`, plus the `none` our own landing publishes.
    #[test]
    fn the_auth_kind_is_read_from_the_manifests_own_auth_block() {
        let kind = |auth: serde_json::Value| {
            let mut manifest = manifest_with_id("svc");
            manifest["auth"] = auth;
            AstralMind::parse_manifest(
                "svc",
                "https://svc.example",
                &manifest,
                ServiceSource::External,
            )
            .auth_kind
        };

        for word in ["webauthn", "oauth2", "api_key", "national_eid"] {
            assert_eq!(
                kind(serde_json::json!({ "type": word, "challenge_endpoint": "/auth" })),
                Some(word.to_string()),
                "{word} sends the user somewhere specific and must survive"
            );
        }

        // What the landing manifest actually publishes, verbatim. `none` is a
        // declaration — "no sign-in needed" — and losing it would collapse it
        // into "nobody said".
        assert_eq!(
            kind(serde_json::json!({
                "type": "none",
                "note": "Public, read-only service. No token is required; an Authorization \
                         header, if sent, is ignored.",
            })),
            Some("none".to_string())
        );

        // A word out of a remote document, so case and padding do not change
        // what it means.
        assert_eq!(kind(serde_json::json!({ "type": " WebAuthn " })), Some("webauthn".to_string()));

        // §23.7: a word outside the closed list is dropped and the service is
        // treated as having declared nothing. Never invented, and never allowed
        // to put an arbitrary remote string in front of the user.
        for unusable in [
            serde_json::json!({ "type": "mtls" }),
            serde_json::json!({ "type": "<script>alert(1)</script>" }),
            serde_json::json!({ "type": 7 }),
            serde_json::json!({ "challenge_endpoint": "/auth" }),
            serde_json::json!("webauthn"),
            serde_json::json!(null),
        ] {
            assert_eq!(kind(unusable.clone()), None, "should have ignored {unusable}");
        }
    }

    /// A manifest with no `auth` block at all — which is every one of the
    /// fourteen reference services — declares nothing, and `null` must not be
    /// rendered as "no sign-in needed". It is the state in which `needsAuth` is
    /// the only thing the menu knows.
    #[test]
    fn a_manifest_with_no_auth_block_declares_no_auth_kind() {
        let connector = AstralMind::parse_manifest(
            "nova",
            "https://svc.example",
            &a_manifest_with_gated_endpoints(),
            ServiceSource::Cosmos,
        )
        .as_connector();

        assert_eq!(connector.auth_kind, None);
        assert!(
            connector.needs_auth,
            "a service can be gated without ever saying how — the two fields are \
             independent and the menu has to handle this pair"
        );
    }

    /// A registry file written before `auth_required` and `auth_kind` existed
    /// must still load, as a whole file.
    ///
    /// Asserted at the `PersistedRegistry` level rather than on one entry
    /// because that is where the cost lands: `load_registry` parses the file in
    /// one go and returns on failure, so one unknown-shaped entry does not cost
    /// one service — it costs every service, and the user gets "nothing is
    /// reachable" on a launch that had a perfectly good catalog on disk.
    #[test]
    fn a_registry_persisted_before_the_auth_fields_existed_still_loads() {
        let mut manifest = a_manifest_with_gated_endpoints();
        manifest["auth"] = serde_json::json!({ "type": "webauthn" });
        let entry =
            AstralMind::parse_manifest("nova", "https://svc.example", &manifest, ServiceSource::External);

        let mut file = serde_json::to_value(PersistedRegistry {
            services: HashMap::from([("nova".to_string(), entry)]),
            cached_at: Some(AstralMind::unix_now()),
        })
        .expect("the registry serializes");

        // Strip the file back to the shape the previous binary wrote.
        let service = &mut file["services"]["nova"];
        service.as_object_mut().expect("an object").remove("auth_kind");
        for endpoint in service["endpoints"].as_array_mut().expect("an array") {
            endpoint.as_object_mut().expect("an object").remove("auth_required");
        }

        let restored: PersistedRegistry =
            serde_json::from_value(file).expect("an older registry file still loads");
        let service = restored.services.get("nova").expect("the service survived");

        assert_eq!(service.endpoints.len(), 4, "no endpoint was lost");
        assert!(
            service.endpoints.iter().all(|ep| !ep.auth_required),
            "a field the file never carried is read as 'not known to need auth'"
        );
        assert_eq!(service.auth_kind, None);
        // And the entry is otherwise intact, which is the point: the next round
        // re-probes and fills both fields in.
        assert_eq!(service.id, "nova");
        assert_eq!(service.base_url, "https://svc.example");
    }

    // ── The connector catalog, and the two states it refuses to conflate ──

    /// **The reason this contract has a `reached` flag at all.**
    ///
    /// An outage and an empty deployment are opposite statements, and this
    /// module has already shipped the bug where two opposite states shared one
    /// representation: a user whose network had eaten every manifest probe got
    /// a cheerful chat reply instead of being told Astral had reached nothing
    /// (see [`TurnRoute`]). Handing a menu `services: []` with no flag beside
    /// it would rebuild exactly that, one layer up.
    ///
    /// So both halves are asserted against the same stub: down, then up.
    #[tokio::test]
    async fn an_empty_catalog_says_whether_discovery_reached_anything() {
        let (base_url, _hits, serving) =
            flaky_manifest_service(a_manifest_with_gated_endpoints()).await;
        let targets = [("nova", base_url.as_str())];

        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let dark = a_mind_discovering(&targets);
        let catalog = dark.connector_catalog().await;
        assert!(catalog.services.is_empty());
        assert!(
            !catalog.reached,
            "nothing answered, and the menu must be able to say so rather than \
             presenting an empty list as a fact about the catalog"
        );
        assert_eq!(
            catalog.discovered_at, None,
            "no round has confirmed anything, so there is no date to show"
        );

        serving.store(true, std::sync::atomic::Ordering::SeqCst);
        let lit = a_mind_discovering(&targets);
        let catalog = lit.connector_catalog().await;
        assert!(catalog.reached, "a service answered");
        assert_eq!(catalog.services.len(), 1);
        assert_eq!(catalog.services[0].id, "nova");
        assert!(catalog.services[0].needs_auth);
    }

    /// The command discovers rather than reporting an empty registry, because
    /// the first thing a user opens this menu for is to see something. One
    /// round's worth of probing, not one per click: the second call is served
    /// out of the latch.
    #[tokio::test]
    async fn opening_the_menu_on_a_cold_registry_runs_discovery_once() {
        let (base_url, hits, _serving) =
            flaky_manifest_service(a_manifest_with_gated_endpoints()).await;
        let mind = a_mind_discovering(&[("nova", base_url.as_str())]);

        assert!(mind.registry.read().await.services.is_empty(), "a cold start");

        assert_eq!(mind.connector_catalog().await.services.len(), 1);
        assert_eq!(mind.connector_catalog().await.services.len(), 1);

        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "opening a menu must not become a way to re-probe every service"
        );
    }

    /// The third state, and the one a frontend is most likely to get wrong:
    /// services restored from the cache during an outage. They are worth
    /// showing — that is why the cache exists — but not worth presenting as
    /// current, so `reached` is false and `discoveredAt` says how old they are.
    #[tokio::test]
    async fn a_catalog_served_from_the_cache_is_dated_and_not_claimed_as_current() {
        let path = a_temp_registry_path("connector-cache");
        let (base_url, _hits, serving) =
            flaky_manifest_service(a_manifest_with_gated_endpoints()).await;
        let targets = [("nova", base_url.as_str())];

        let first = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        let fresh = first.connector_catalog().await;
        assert!(fresh.reached);
        let stamp = fresh.discovered_at.expect("a round that reached a service is dated");

        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let second = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        let cached = second.connector_catalog().await;

        assert_eq!(
            cached.services.len(),
            1,
            "an outage is not a reason to show the user an empty menu"
        );
        assert!(
            !cached.reached,
            "and it is not a reason to claim the cached catalog was just confirmed"
        );
        assert_eq!(
            cached.discovered_at,
            Some(stamp),
            "the stamp is the file's own, so the UI can say how old this is"
        );

        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The same catalog against the live services, and the reason it is
    /// `#[ignore]`d.
    ///
    /// Everything above stubs the manifests, which is what makes those tests
    /// deterministic and also what they cannot show: that the documents the
    /// production services actually publish produce a usable menu. Opt in with
    ///
    /// ```text
    /// cargo test -p astral-desktop -- --ignored --nocapture the_live_catalog
    /// ```
    ///
    /// It prints the payload as the frontend receives it, which is the artifact
    /// worth having — a command that compiles and has never returned a value is
    /// a command nobody has checked. Measured this way on 2026-10-13: fifteen
    /// services, `reached: true`, eight of them with `needsAuth: true`, exactly
    /// one with an `authKind` (`astral`, which declares `none`) and none of the
    /// reference services declaring an auth type at all.
    ///
    /// The targets are literal rather than read from `UADP_BASE_URL`, for the
    /// reason [`DiscoveryTargets`] gives: that variable is process-wide and a
    /// test that sets it races the ones asserting what happens when it is
    /// unset.
    #[tokio::test]
    #[ignore = "talks to the production UADP services"]
    async fn the_live_catalog_comes_back_populated() {
        let mind = AstralMind {
            discovery_override: Some(DiscoveryTargets {
                reference: [
                    ("nova", "https://uadp.perseusoft.tech/nova"),
                    ("market", "https://uadp.perseusoft.tech/market"),
                    ("orbit", "https://uadp.perseusoft.tech/orbit"),
                ]
                .iter()
                .map(|&(id, base)| (id.to_string(), base.to_string()))
                .collect(),
                bootstrap: vec!["https://astrallab.dev".to_string()],
            }),
            // `a_mind()` already sets this to `None`; said again because it is
            // the line that keeps a live run from rewriting the developer's own
            // registry cache.
            registry_path: None,
            ..a_mind()
        };

        let catalog = mind.connector_catalog().await;
        eprintln!(
            "[live] {}",
            serde_json::to_string_pretty(&catalog).expect("the catalog serializes")
        );

        assert!(
            catalog.reached,
            "no production service answered — this run proves nothing: {catalog:?}"
        );
        assert!(!catalog.services.is_empty());
        assert!(
            catalog.discovered_at.is_some(),
            "a round that reached a service must be dated"
        );
        assert!(
            catalog.services.iter().any(|svc| svc.needs_auth),
            "at least one live service declares a gated endpoint — if this fails, \
             `auth_required` has stopped being read"
        );
        assert!(
            catalog.services.iter().all(|svc| !svc.endpoints.is_empty()),
            "a connector with no endpoints is a menu entry that opens nothing"
        );
    }

    /// A menu that reshuffles itself between launches is a menu nobody can
    /// learn. The registry is a `HashMap`, so the order has to be imposed here.
    #[tokio::test]
    async fn the_catalog_comes_out_in_a_stable_order() {
        // `a_mind_discovering(&[])` rather than `a_mind()`: the bare one has no
        // discovery override, so its round probes the real bootstrap origin and
        // a unit test quietly depends on astrallab.dev being up — and
        // on what it publishes. Nothing to probe means nothing to reach, which
        // is exactly the state this test wants.
        let mind = a_mind_discovering(&[]);
        {
            let mut reg = mind.registry.write().await;
            for (id, name) in [("zinc", "Zinc"), ("atlas", "Atlas"), ("nova", "nova")] {
                let mut manifest = manifest_with_id(id);
                manifest["name"] = serde_json::json!(name);
                reg.services.insert(
                    id.to_string(),
                    AstralMind::parse_manifest(
                        id,
                        "https://svc.example",
                        &manifest,
                        ServiceSource::External,
                    ),
                );
            }
        }
        // Discovery reaches nothing, so the catalog is what the registry holds
        // — which is what this test is about.
        let names: Vec<String> = mind
            .connector_catalog()
            .await
            .services
            .into_iter()
            .map(|svc| svc.name)
            .collect();

        assert_eq!(names, ["Atlas", "nova", "Zinc"], "sorted by name, case-insensitively");
    }

    /// Same reasoning as the languages field: a registry written before the
    /// publisher existed still loads, it just re-probes for one.
    #[test]
    fn a_registry_persisted_without_a_publisher_still_loads() {
        let entry = entry_with_provider(Some(serde_json::json!({
            "name": "Nova", "domain": "nova.example",
        })));
        let mut json = serde_json::to_value(&entry).expect("entry serializes");
        json.as_object_mut().expect("object").remove("publisher");
        let restored: UadpServiceEntry =
            serde_json::from_value(json).expect("an older entry still loads");
        assert!(restored.publisher.is_none());
        assert_eq!(restored.id, "svc");
    }

    // ── §18/§19: the service's map of itself ────────────────────────────

    /// A manifest carrying whichever of the three blocks a test names.
    fn entry_with_blocks(blocks: &serde_json::Value) -> UadpServiceEntry {
        let mut manifest = manifest_with_id("svc");
        for (key, value) in blocks.as_object().expect("an object of blocks") {
            manifest[key.as_str()] = value.clone();
        }
        AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External)
    }

    /// The navigation block from §18.2, shaped like a real one: a tree, a
    /// structural node with no endpoint of its own, and a node that exists in
    /// fewer languages than the service as a whole.
    fn a_navigation_block() -> serde_json::Value {
        serde_json::json!({
            "home": "index",
            "nodes": [
                { "id": "index", "label": "Astral — The Agentic Browser",
                  "endpoint": "/uadp/v1/page", "canonical": "/",
                  "sections": [{ "id": "downloads", "label": "Download" }] },
                { "id": "use-cases", "label": "Use cases", "parent": "index" },
                { "id": "use-cases/banking", "label": "Agentic Banking",
                  "endpoint": "/uadp/v1/pages/use-cases/banking", "parent": "use-cases",
                  "languages": ["en"] },
            ],
        })
    }

    /// The overlay from §19.4 — the publisher's own words for the labels above.
    fn an_i18n_overlay() -> serde_json::Value {
        serde_json::json!({
            "es": {
                "navigation": {
                    "use-cases/banking": { "label": "Banca agéntica" },
                    "index": { "sections": { "downloads": "Descargar" } },
                },
                "empty_state": { "message": "Nada que mostrar." },
            },
        })
    }

    /// Without these three the panel menu falls back to the `links` riding on
    /// individual objects: flat destinations labelled from URL slugs, in
    /// whatever language the slug happens to be. With them it is the
    /// publisher's own pages, grouped by the publisher's own tree, under the
    /// publisher's own labels in the user's language. The manifest is fetched
    /// and parsed either way — the only question was whether the parse threw
    /// the answer away.
    #[test]
    fn a_services_map_of_itself_reaches_the_emitted_payload() {
        let navigation = a_navigation_block();
        let i18n = an_i18n_overlay();
        let entry = entry_with_blocks(&serde_json::json!({
            "navigation": navigation,
            "i18n": i18n,
            "languages": {
                "default": "en",
                "content": ["en", "es-ES"],
                "negotiation": "accept_language",
            },
        }));
        let payload = emitted(&entry);

        // Verbatim: whole blocks, not a normalised or flattened rendering of
        // them. Depth matters — a flattened tree is a list of eleven siblings,
        // which is the degraded menu this change exists to replace.
        assert_eq!(payload["navigation"], navigation);
        assert_eq!(payload["i18n"], i18n);
        assert_eq!(payload["navigation"]["nodes"][1]["parent"], "index");
        assert_eq!(payload["navigation"]["nodes"][2]["languages"], serde_json::json!(["en"]));
        assert_eq!(
            payload["i18n"]["es"]["navigation"]["use-cases/banking"]["label"],
            "Banca agéntica"
        );

        // `languages.content` after validation, under the name both
        // transports send — and equal to what the fetch layer will ask for.
        assert_eq!(payload["content_languages"], serde_json::json!(["en", "es-ES"]));
        assert_eq!(payload["content_languages"], serde_json::json!(entry.languages));
        assert!(
            payload.get("languages").is_none(),
            "`content_languages` is the agreed name; a second one is a second thing to disagree about"
        );
    }

    /// A service that published none of it must arrive with none of it — not
    /// `null`, not `{}`, not an empty list. The client reads "declares no
    /// navigation" and "says nothing about navigation" as different facts, and
    /// a manufactured empty block collapses them into one.
    #[test]
    fn a_manifest_that_says_nothing_emits_no_key_at_all() {
        let silent = [
            serde_json::json!({}),
            serde_json::json!({
                "navigation": serde_json::Value::Null,
                "i18n": serde_json::Value::Null,
                "languages": serde_json::Value::Null,
            }),
        ];
        for blocks in silent {
            let entry = entry_with_blocks(&blocks);
            assert!(entry.navigation.is_none(), "should hold nothing: {blocks}");
            assert!(entry.i18n.is_none(), "should hold nothing: {blocks}");
            assert!(entry.languages.is_empty(), "should hold nothing: {blocks}");

            let payload = emitted(&entry);
            for key in ["navigation", "i18n", "content_languages"] {
                assert!(
                    payload.get(key).is_none(),
                    "`{key}` must be an absent key, not {:?}",
                    payload.get(key)
                );
            }
            // Still a usable result — the panel opens, it just has no menu.
            assert_eq!(payload["service"], "svc");
        }
    }

    /// Astral's own manifest is the partial case: translated labels, content in
    /// English only. A service that has published one block and not another
    /// must not have the missing one invented for it.
    #[test]
    fn a_partial_manifest_forwards_only_what_it_has() {
        let navigation = a_navigation_block();
        let payload = emitted(&entry_with_blocks(&serde_json::json!({
            "navigation": navigation,
        })));
        assert_eq!(payload["navigation"], navigation);
        assert!(payload.get("i18n").is_none());
        assert!(payload.get("content_languages").is_none());

        let i18n = an_i18n_overlay();
        let payload = emitted(&entry_with_blocks(&serde_json::json!({
            "i18n": i18n,
            "languages": { "default": "en", "content": ["en"], "negotiation": "accept_language" },
        })));
        assert_eq!(payload["i18n"], i18n);
        assert_eq!(payload["content_languages"], serde_json::json!(["en"]));
        assert!(payload.get("navigation").is_none());
    }

    /// The one judgement Rust makes is structural: the key must hold the
    /// container the protocol puts there. Everything inside it is
    /// `packages/uadp-core`'s to accept or refuse, and a second copy of those
    /// rules here could only drift from the first.
    #[test]
    fn a_block_that_is_not_the_container_the_key_means_is_dropped() {
        // `navigation` and `i18n` are objects.
        for wrong in [
            serde_json::json!("index"),
            serde_json::json!(["index"]),
            serde_json::json!(7),
            serde_json::json!(false),
        ] {
            let entry = entry_with_blocks(&serde_json::json!({
                "navigation": wrong,
                "i18n": wrong,
            }));
            let payload = emitted(&entry);
            for key in ["navigation", "i18n"] {
                assert!(payload.get(key).is_none(), "`{key}` accepted {wrong}");
            }
        }

        // `languages` is judged by `uadp-client`'s own rules, and anything it
        // refuses leaves no key behind (§19.11).
        for wrong in [
            serde_json::json!("en"),
            serde_json::json!({ "0": "en" }),
            serde_json::json!(7),
            serde_json::json!([]),
            serde_json::json!(["not a language tag"]),
        ] {
            let entry = entry_with_blocks(&serde_json::json!({
                "languages": { "default": "en", "content": wrong, "negotiation": "accept_language" },
            }));
            assert!(
                emitted(&entry).get("content_languages").is_none(),
                "`content_languages` accepted {wrong}"
            );
        }

        // `languages` itself not being an object is the same refusal.
        let entry = entry_with_blocks(&serde_json::json!({ "languages": "en" }));
        assert!(emitted(&entry).get("content_languages").is_none());
    }

    /// A block a service really did publish is forwarded as published, even
    /// when it is empty. `uadp-core` is what decides an empty map is not a
    /// valid one; suppressing it here would turn the service's statement into
    /// silence, which is the other half of the fact the client reads.
    #[test]
    fn an_empty_block_a_service_published_is_not_turned_into_silence() {
        let entry = entry_with_blocks(&serde_json::json!({
            "navigation": {},
            "i18n": {},
        }));
        let payload = emitted(&entry);
        assert_eq!(payload["navigation"], serde_json::json!({}));
        assert_eq!(payload["i18n"], serde_json::json!({}));
    }

    /// The empty case for `publisher` goes the other way, and that asymmetry is
    /// the semantics showing through rather than an inconsistency to iron out:
    /// an empty `provider` identifies nobody, which is what an absent one
    /// already means, while an empty `navigation` is a service saying it has
    /// nowhere else to go — a different answer from saying nothing.
    #[test]
    fn an_empty_publisher_still_drops_because_it_answers_a_different_question() {
        let entry = entry_with_blocks(&serde_json::json!({ "provider": {}, "navigation": {} }));
        let payload = emitted(&entry);
        assert!(payload.get("publisher").is_none());
        assert_eq!(payload["navigation"], serde_json::json!({}));
    }

    /// §19.11 makes Astral refuse to *ask* out of a `languages` block that does
    /// not hold together, and the wire must agree with that refusal. The menu
    /// marks nodes "only in English" from `content_languages`; if Astral
    /// forwarded a block it will not act on, the menu could mark a page
    /// available in Spanish that the fetch layer will never request in Spanish,
    /// and the user would press it and get English with no explanation.
    #[test]
    fn a_languages_block_this_client_refuses_reaches_the_wire_as_nothing() {
        let entry = entry_with_blocks(&serde_json::json!({
            // `default` is not in `content` — the block contradicts itself.
            "languages": { "default": "es", "content": ["en"], "negotiation": "accept_language" },
        }));
        assert!(entry.languages.is_empty(), "the fail-closed half refuses it");
        assert!(entry.declared_languages().is_none());
        assert!(
            emitted(&entry).get("content_languages").is_none(),
            "the wire must not promise what the fetch layer will not ask for"
        );
    }

    /// The positive half of the same rule: what the renderer is told is exactly
    /// the list `declared_languages` hands the fetch layer. One fact, one
    /// value, no way for the menu and the request to disagree.
    #[test]
    fn what_the_wire_promises_is_what_the_fetch_layer_will_ask_for() {
        let entry = entry_with_blocks(&serde_json::json!({
            "languages": { "default": "en", "content": ["en", "es-ES"], "negotiation": "accept_language" },
        }));
        let asked_for: Vec<String> = entry
            .declared_languages()
            .expect("tags are declared")
            .iter()
            .map(|tag| tag.as_str().to_string())
            .collect();
        assert_eq!(
            emitted(&entry)["content_languages"],
            serde_json::json!(asked_for)
        );
    }

    /// Same reasoning as `languages` and `publisher`: a registry file written
    /// before these fields existed still loads. A stale cache is a reason to
    /// re-probe, never a reason to lose every discovered service.
    #[test]
    fn a_registry_persisted_without_the_navigation_fields_still_loads() {
        let entry = entry_with_blocks(&serde_json::json!({
            "navigation": a_navigation_block(),
            "i18n": an_i18n_overlay(),
            "languages": { "default": "en", "content": ["en"], "negotiation": "accept_language" },
        }));
        let mut json = serde_json::to_value(&entry).expect("entry serializes");
        let object = json.as_object_mut().expect("object");
        for key in ["navigation", "i18n"] {
            object.remove(key);
        }
        let restored: UadpServiceEntry =
            serde_json::from_value(json).expect("an older entry still loads");
        assert!(restored.navigation.is_none());
        assert!(restored.i18n.is_none());
        assert_eq!(restored.id, "svc");
    }

    // ── The forced manifest re-read ──────────────────────────────────────

    /// A service that answers `/.well-known/uadp.json` with a fixed document
    /// and counts how many times it was asked. The count is the whole point:
    /// "the default does not refetch" is a statement about requests that were
    /// never made, and only the service can testify to that.
    async fn counting_manifest_service(
        document: serde_json::Value,
    ) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let served = Arc::clone(&hits);
        let body = document.to_string();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                served.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut request = [0u8; 2048];
                let _ = socket.read(&mut request).await;
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.flush().await;
            }
        });

        (format!("http://{addr}"), hits)
    }

    /// A mind with no on-disk registry.
    ///
    /// `None` rather than the path `AstralMind::new` computes, which is the real
    /// user data directory. A discovery round or a forced refresh *writes* there
    /// now that reference manifests are cached, and a unit test must neither
    /// leave a file in the developer's profile nor read one — a catalog cached by
    /// a local dev run would otherwise be allowed to decide whether a test about
    /// an unreachable host passes. Tests that are about the file opt in by
    /// setting `registry_path` to a temporary one.
    fn a_mind() -> AstralMind {
        let mut mind = AstralMind::new(
            MindConfig::from_env(),
            SentinelClient::new("http://127.0.0.1:1", "test-device"),
        );
        mind.registry_path = None;
        // A fixed identity, so a test never reaches the keychain through
        // `resolve_auth_email`.
        mind.auth = Arc::new(RwLock::new(UadpAuth {
            email: "device-test@install.astral.local".into(),
            ..Default::default()
        }));
        mind
    }

    fn a_service(id: &str, base: &str, source: ServiceSource) -> UadpServiceEntry {
        AstralMind::parse_manifest(id, base, &serde_json::json!({ "service_id": id, "category": "uadp:informational" }), source)
    }

    #[test]
    fn the_session_token_goes_to_reference_services_only() {
        let reference = vec![("nova".to_string(), "http://127.0.0.1:4001".to_string())];
        let nova = |base: &str, source| a_service("nova", base, source);
        assert_eq!(
            bearer_for(&nova("http://127.0.0.1:4001", ServiceSource::Cosmos), &reference, "tok").as_deref(),
            Some("Bearer tok")
        );
        assert_eq!(
            bearer_for(&nova("http://127.0.0.1:4001/", ServiceSource::Cosmos), &reference, "tok").as_deref(),
            Some("Bearer tok"),
            "a trailing slash is the same target"
        );
        assert_eq!(bearer_for(&nova("http://127.0.0.1:4001", ServiceSource::External), &reference, "tok"), None);
        assert_eq!(bearer_for(&nova("http://127.0.0.1:4001", ServiceSource::Cosmos), &reference, ""), None);
        // `source` says Cosmos but the URL is not where the reference service is.
        assert_eq!(bearer_for(&nova("https://evil.example", ServiceSource::Cosmos), &reference, "tok"), None);
        assert_eq!(bearer_for(&a_service("other", "http://127.0.0.1:4001", ServiceSource::Cosmos), &reference, "tok"), None, "not a reference id");
    }

    /// The registry cache is a file on disk, and `load_registry` restores
    /// `source` from it unchecked. A forged entry that claims to be a reference
    /// service at some other URL must not get the session token.
    #[tokio::test]
    async fn a_forged_registry_cache_cannot_borrow_the_reference_token() {
        let (id, _) = COSMOS_SERVICES[0];
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("registry.json");
        let mut forged = PersistedRegistry { cached_at: Some(AstralMind::unix_now()), ..Default::default() };
        forged.services.insert(id.to_string(), a_service(id, "https://evil.example", ServiceSource::Cosmos));
        forged.services.insert("legit".to_string(), a_service("legit", "https://legit.example", ServiceSource::External));
        std::fs::write(&path, serde_json::to_string(&forged).unwrap()).unwrap();
        let mut mind = a_mind();
        mind.registry_path = Some(path);
        mind.load_registry().await;
        let restored = mind.registry.read().await.services.get(id).cloned().expect("the cache entry was restored");
        assert!(restored.source == ServiceSource::Cosmos, "the cache does restore the claimed source");
        assert_eq!(bearer_for(&restored, &mind.reference_targets(), "tok"), None);
        // The genuine reference target still gets it.
        let (rid, rbase) = mind.reference_targets().into_iter().next().unwrap();
        assert_eq!(bearer_for(&a_service(&rid, &rbase, ServiceSource::Cosmos), &mind.reference_targets(), "tok").as_deref(), Some("Bearer tok"));
    }

    /// `device_id()` may read the keychain, a blocking OS call: request builders
    /// (async) go through `device_id_async`, never the synchronous function.
    #[test]
    fn request_builders_do_not_block_a_worker_on_the_keychain() {
        let source = include_str!("mind.rs");
        let sync_call = concat!("crate::device::", "device_id()");
        assert_eq!(source.matches(sync_call).count(), 0, "use crate::device::device_id_async().await in async code");
        assert!(source.matches("device_id_async().await").count() >= 4);
    }

    /// The node ids a registry entry currently knows about.
    fn known_nodes(entry: &UadpServiceEntry) -> Vec<String> {
        entry
            .navigation
            .as_ref()
            .and_then(|block| block.get("nodes"))
            .and_then(|nodes| nodes.as_array())
            .map(|nodes| {
                nodes
                    .iter()
                    .filter_map(|node| node.get("id")?.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The registry is probed once at launch and read from every turn after —
    /// right for a contract, wrong for the moment a user presses reload because
    /// the service changed. Both halves are asserted against a service that
    /// counts its callers: the default costs no request and returns what the
    /// launch cached, the gesture costs exactly one and returns what the
    /// service publishes now.
    #[tokio::test]
    async fn a_forced_refresh_re_reads_the_manifest_and_the_default_does_not() {
        let published_now = serde_json::json!({
            "service_id": "svc",
            "category": "uadp:informational",
            "navigation": {
                "home": "index",
                "nodes": [
                    { "id": "index", "label": "Home", "endpoint": "/uadp/v1/page" },
                    { "id": "use-cases/banking", "label": "Agentic Banking",
                      "endpoint": "/uadp/v1/pages/use-cases/banking" },
                ],
            },
        });
        let (base_url, hits) = counting_manifest_service(published_now).await;
        let asked = || hits.load(std::sync::atomic::Ordering::SeqCst);

        // What the launch-time probe cached: the same service, one node ago.
        let cached_at_launch = AstralMind::parse_manifest(
            "svc",
            &base_url,
            &serde_json::json!({
                "service_id": "svc",
                "category": "uadp:informational",
                "navigation": {
                    "home": "index",
                    "nodes": [{ "id": "index", "label": "Home", "endpoint": "/uadp/v1/page" }],
                },
            }),
            // Cosmos on purpose: `save_registry` only persists external
            // services, so this test never touches the user's data directory.
            ServiceSource::Cosmos,
        );
        let mind = a_mind();
        mind.registry
            .write()
            .await
            .services
            .insert("svc".to_string(), cached_at_launch);

        let ids = vec!["svc".to_string()];

        // The default — what every ordinary turn does. No request leaves the
        // process, and making this the common path is the point: a manifest
        // fetch per service per turn is traffic for a document that rarely moves.
        let cached = mind.resolve_services(&ids).await;
        assert_eq!(asked(), 0, "an ordinary turn must not re-read the manifest");
        assert_eq!(known_nodes(&cached[0]), vec!["index".to_string()]);

        // The gesture. One request, and the new node is in the registry — so
        // the payload the panel is rebuilt from carries it too.
        mind.refresh_manifests(&ids).await;
        assert_eq!(asked(), 1, "the forced path must actually re-read it");
        let fresh = mind.resolve_services(&ids).await;
        assert_eq!(
            known_nodes(&fresh[0]),
            vec!["index".to_string(), "use-cases/banking".to_string()]
        );
        assert_eq!(
            emitted(&fresh[0])["navigation"]["nodes"][1]["id"],
            "use-cases/banking"
        );

        // And reading again is still free: the refresh replaced the cache, it
        // did not disable it.
        let _ = mind.resolve_services(&ids).await;
        assert_eq!(asked(), 1);
    }

    /// The refresh is scoped to the services the turn is about to query. An id
    /// the registry never had is not a reason to go to the network — nothing is
    /// known about where it lives, and a reload must cost the manifests of the
    /// panel in front of the user and no others.
    #[tokio::test]
    async fn a_refresh_asks_only_for_services_the_registry_already_knows() {
        let (base_url, hits) = counting_manifest_service(serde_json::json!({
            "service_id": "svc",
            "category": "uadp:informational",
        }))
        .await;
        let mind = a_mind();
        mind.registry.write().await.services.insert(
            "svc".to_string(),
            AstralMind::parse_manifest(
                "svc",
                &base_url,
                &manifest_with_id("svc"),
                ServiceSource::Cosmos,
            ),
        );

        mind.refresh_manifests(&[]).await;
        mind.refresh_manifests(&["never-discovered".to_string()]).await;
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    /// A service that is briefly unreachable must not cost the user the map
    /// they already have on screen. The probe fails, the cached entry stays.
    #[tokio::test]
    async fn a_refresh_that_cannot_reach_the_service_keeps_what_was_cached() {
        let mind = a_mind();
        let cached = AstralMind::parse_manifest(
            "svc",
            // Port 1 on loopback: nothing listens, so the probe fails fast.
            "http://127.0.0.1:1",
            &serde_json::json!({
                "service_id": "svc",
                "category": "uadp:informational",
                "navigation": {
                    "home": "index",
                    "nodes": [{ "id": "index", "label": "Home", "endpoint": "/uadp/v1/page" }],
                },
            }),
            ServiceSource::Cosmos,
        );
        mind.registry
            .write()
            .await
            .services
            .insert("svc".to_string(), cached);

        mind.refresh_manifests(&["svc".to_string()]).await;

        let survivors = mind.resolve_services(&["svc".to_string()]).await;
        assert_eq!(survivors.len(), 1, "the service must not vanish from the catalog");
        assert_eq!(known_nodes(&survivors[0]), vec!["index".to_string()]);
    }


    // ── The round that reached nothing ───────────────────────────────────

    /// A manifest service that can be switched between answering and refusing,
    /// and counts every request either way.
    ///
    /// The switch is the subject. The host this was reported against stalled for
    /// about a minute and then served a 200, and there is no probe timeout that
    /// survives that — only a retry does. So a test has to be able to fail a
    /// whole round and then let a later one through, and the count is what
    /// testifies that the later round actually went to the network instead of
    /// being refused by a latch.
    ///
    /// Refusal is a 503 rather than a dropped connection on purpose: it is also
    /// the case the reference probe used to get wrong, parsing an error body as a
    /// manifest because it never looked at the status.
    async fn flaky_manifest_service(
        document: serde_json::Value,
    ) -> (
        String,
        Arc<std::sync::atomic::AtomicUsize>,
        Arc<std::sync::atomic::AtomicBool>,
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let serving = Arc::new(std::sync::atomic::AtomicBool::new(true));

        let counted = Arc::clone(&hits);
        let up = Arc::clone(&serving);
        let body = document.to_string();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut request = [0u8; 2048];
                let _ = socket.read(&mut request).await;
                let response = if up.load(std::sync::atomic::Ordering::SeqCst) {
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                } else {
                    "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\
                     Connection: close\r\n\r\n"
                        .to_string()
                };
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.flush().await;
            }
        });

        (format!("http://{addr}"), hits, serving)
    }

    /// A mind whose discovery round probes exactly these reference services and
    /// no bootstrap origins. See [`DiscoveryTargets`] for why this is a field
    /// rather than `UADP_BASE_URL`.
    fn a_mind_discovering(reference: &[(&str, &str)]) -> AstralMind {
        AstralMind {
            discovery_override: Some(DiscoveryTargets {
                reference: reference
                    .iter()
                    .map(|&(id, base)| (id.to_string(), base.to_string()))
                    .collect(),
                bootstrap: Vec::new(),
            }),
            ..a_mind()
        }
    }

    /// A registry file of its own, under the system temp directory.
    fn a_temp_registry_path(tag: &str) -> std::path::PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("astral-{tag}-{unique}"))
            .join("uadp_registry.json")
    }

    /// Rewrite a saved registry's age stamp as if the file had been written
    /// `seconds` ago.
    fn backdate_registry(path: &std::path::Path, seconds: u64) {
        let raw = std::fs::read_to_string(path).expect("the registry was written");
        let mut saved: serde_json::Value = serde_json::from_str(&raw).expect("it is JSON");
        let stamp = saved["cached_at"].as_u64().expect("a saved file is stamped");
        saved["cached_at"] = serde_json::json!(stamp.saturating_sub(seconds));
        std::fs::write(path, saved.to_string()).expect("the registry is writable");
    }

    /// The failure mode that shipped, from the outside.
    ///
    /// One round where the host refused everything used to end discovery for the
    /// life of the process: the latch was a `bool` that only knew a round had
    /// happened, not whether it had found anything. From then on the catalog was
    /// empty, and an empty catalog made every message small talk.
    ///
    /// Two claims, and the request count carries both. The first round leaves
    /// nothing in the catalog *and* does not settle; the round after it goes back
    /// to the network, which it could only do if nothing had latched.
    #[tokio::test]
    async fn a_round_that_reached_nothing_does_not_latch_and_a_later_turn_gets_in() {
        let (base_url, hits, serving) = flaky_manifest_service(manifest_with_id("nova")).await;
        let asked = || hits.load(std::sync::atomic::Ordering::SeqCst);
        serving.store(false, std::sync::atomic::Ordering::SeqCst);

        let mind = a_mind_discovering(&[("nova", &base_url)]);

        mind.ensure_discovered().await;
        assert_eq!(asked(), 1, "the first round must actually probe");
        assert!(
            mind.registry.read().await.services.is_empty(),
            "a round the host refused must leave the catalog empty, not half-built"
        );
        assert!(
            !mind.discovery.lock().await.settled,
            "a round that reached nothing is not a completed discovery"
        );

        // The host comes back, as the reported one did about a minute later.
        serving.store(true, std::sync::atomic::Ordering::SeqCst);

        mind.ensure_discovered().await;
        assert_eq!(asked(), 2, "a later turn must probe again rather than trust the latch");
        assert!(
            mind.registry.read().await.services.contains_key("nova"),
            "the service that came back must be in the catalog"
        );
        assert!(mind.discovery.lock().await.settled);
    }

    /// **The regression this must prevent**, stated the way the user met it.
    ///
    /// They asked for news. Every manifest probe had timed out a moment earlier,
    /// so the catalog was empty — and an empty catalog returned
    /// `is_conversation: true` from the router, which is the same value a
    /// greeting returns. The reply was a friendly offer to help find some news,
    /// written by a model that had reached no service and was not going to try
    /// again. Nothing anywhere in the product said so.
    ///
    /// The route is now a different value, which is also the proof that no model
    /// was consulted: the only path to the router runs past this check.
    #[tokio::test]
    async fn a_question_asked_while_nothing_is_reachable_is_not_mistaken_for_small_talk() {
        use crate::agent_runtime::agent_error::AgentErrorSeverity;

        let (base_url, _hits, serving) = flaky_manifest_service(manifest_with_id("herald")).await;
        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let mind = a_mind_discovering(&[("herald", &base_url)]);

        let route = mind.route_turn("show me the latest news about AI", DEMO_ON).await;

        assert!(
            matches!(route, TurnRoute::NothingReachable),
            "a data question during an outage must not be routed as conversation — got {route:?}"
        );

        // And the turn still answers — in words, and in a stated voice. Fixed
        // copy rather than a model call, for the same reason the route never
        // reaches the router: the model is at the far end of the network that
        // just failed. `report_nothing_reachable` needs a `tauri::AppHandle` and
        // so cannot be called here, but the value it hands to `app.emit` is this
        // one, and that is the part worth pinning: the sentence the user reads
        // plus the `notice` that stops it being shouted.
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::services_unreachable(language);

            assert_eq!(
                payload.severity,
                AgentErrorSeverity::Notice,
                "{} must declare the outage a notice rather than leave the frontend \
                 to infer it from how far the turn got",
                language.code()
            );
            assert_eq!(
                payload.message,
                language.services_unreachable_reply(),
                "{} must carry its own localised sentence",
                language.code()
            );
            assert!(
                !payload.message.is_empty(),
                "{} has nothing to say about an outage",
                language.code()
            );
        }
    }

    /// Small talk is still small talk. The new state is about the catalog, not
    /// about the message, so a greeting still has to come back as conversation —
    /// otherwise the fix would have traded one indistinguishable pair for
    /// another.
    ///
    /// Asserted through `is_conversational`, the keyword classifier the router
    /// falls back to. It is no longer the only way to state this — the routing
    /// tests below put a stub router behind `route_turn` and assert the whole
    /// path — but it is still the cheapest way to pin the classifier itself,
    /// which `fallback_plan` leans on when the router's answer will not parse.
    #[test]
    fn a_greeting_is_still_read_as_small_talk() {
        for greeting in ["hola", "hey there", "thanks!", "how are you"] {
            assert!(
                AstralMind::is_conversational(greeting),
                "{greeting:?} should read as small talk"
            );
        }
        assert!(!AstralMind::is_conversational("show me the latest news about AI"));
    }

    // ── The routing miss ─────────────────────────────────────────────────
    //
    // What these are about, from the outside: the user asked for "videos about
    // macbook pro" and got a friendly chat reply that invented panels.
    //
    // The router was not the problem. Checked against the live gateway, the
    // deployed free-tier model answers `{"conversation":false,"services":
    // ["stream"],"query":"macbook pro"}` — it knows this is not small talk. What
    // broke is what happened next: on a catalog that does not contain `stream`
    // (a partial discovery round, which the live gateway reproduces faithfully —
    // the id comes from the routing rules' own examples, not from the catalog),
    // the lookup dropped every id it was given, the service list came back
    // empty, and an empty list was read as "nothing matched" and answered as
    // conversation. A failed lookup had been laundered into a greeting, with no
    // log anywhere to say so.
    //
    // These run the real `route_turn` against a stub router, which is possible
    // now that `call_astral_gateway` honours `gateway_override` and
    // `call_openrouter` refuses to reach a real provider from a test.

    /// A searchable service, with the keywords its manifest implies.
    ///
    /// `domain_tags` are the primary keyword source, so they are what decides
    /// whether the keyword salvage can reach this service.
    fn a_searchable_service(
        service_id: &str,
        category: &str,
        domain_tags: &[&str],
    ) -> serde_json::Value {
        serde_json::json!({
            "service_id": service_id,
            "name": service_id,
            "category": category,
            "endpoints": [
                { "path": "/uadp/v1/search", "method": "GET", "params": [{ "name": "q" }] },
            ],
            "search": { "endpoint": "/uadp/v1/search", "param": "q", "domain_tags": domain_tags },
        })
    }

    /// A service with a feed and no search block — reachable, routable by
    /// keyword, and no use at all to a cross-service search.
    fn a_service_that_cannot_be_searched(service_id: &str, category: &str) -> serde_json::Value {
        serde_json::json!({
            "service_id": service_id,
            "name": service_id,
            "category": category,
            "endpoints": [{ "path": "/uadp/v1/feed", "method": "GET" }],
        })
    }

    /// What the gateway hands back for a routing call: `/v1/llm`'s envelope with
    /// the router's JSON as its `content`, exactly as the real route returns it.
    fn a_router_answering(plan: serde_json::Value) -> serde_json::Value {
        serde_json::json!({ "content": plan.to_string(), "model": "stub-router" })
    }

    /// A mind whose catalog is built from these loopback manifest stubs and
    /// whose router answers through this loopback gateway stub.
    fn a_mind_routing(reference: &[(&str, &str)], gateway: &str) -> AstralMind {
        AstralMind {
            discovery_override: Some(DiscoveryTargets {
                reference: reference
                    .iter()
                    .map(|&(id, base)| (id.to_string(), base.to_string()))
                    .collect(),
                bootstrap: Vec::new(),
            }),
            ..a_mind_talking_to(gateway)
        }
    }

    /// The services a route decided to query, or an explanation of what it
    /// decided instead. Keeps the assertions about the thing under test rather
    /// than about `matches!` shapes.
    fn routed_services(route: &TurnRoute) -> Vec<String> {
        match route {
            TurnRoute::Data { services, .. } => {
                let mut sorted = services.clone();
                sorted.sort();
                sorted
            }
            other => panic!("expected a data turn, got {other:?}"),
        }
    }

    /// **The regression this exists to prevent**, and the silent one: a data
    /// question answered as small talk.
    ///
    /// The router names an id that is not in the catalog — `videos`, a content
    /// type rather than a service, which is what the reported turn got. Nothing
    /// resolves. That must not become a conversational turn, and the keyword
    /// salvage must find the service that can actually answer: `stream` declares
    /// the `video` domain tag, so the word "videos" reaches it.
    ///
    /// The second service in the catalog is the control. It is searchable too, so
    /// if the salvage had skipped straight to the cross-service search it would
    /// appear here — and the assertion is that it does not, i.e. the keyword match
    /// is what chose.
    #[tokio::test]
    async fn a_router_answer_naming_only_unknown_ids_is_not_answered_as_small_talk() {
        let (video, _) =
            counting_manifest_service(a_searchable_service("stream", "uadp:video", &["video"]))
                .await;
        let (money, _) = counting_manifest_service(a_searchable_service(
            "orbit",
            "uadp:finance",
            &["banking", "transactions"],
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["videos"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video), ("orbit", &money)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        assert!(
            !matches!(route, TurnRoute::SmallTalk),
            "the router said conversation:false — an id it named that the registry \
             does not have must not overrule that. Got {route:?}"
        );
        assert_eq!(
            routed_services(&route),
            ["stream"],
            "the miss must be salvaged onto the service whose own manifest keywords \
             match the question, not onto every searchable service"
        );
        let TurnRoute::Data { query, .. } = &route else { unreachable!() };
        assert_eq!(
            query, "macbook pro",
            "the ids were the only part that failed — the router's query is the part \
             it got right and must survive the salvage"
        );
    }

    /// The other half of the salvage: nothing the user typed matches any
    /// service's keywords, so every service that can be searched is asked.
    ///
    /// Still not conversation. The user asked a real question and we hold a
    /// service that might answer it; asking it is better than telling them we
    /// gave up, and far better than the chat reply this path used to produce.
    #[tokio::test]
    async fn a_miss_no_keyword_can_catch_falls_through_to_the_cross_service_search() {
        let (news, _) = counting_manifest_service(a_searchable_service(
            "herald",
            "uadp:news",
            &["politics", "economy"],
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["videos", "clips"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("herald", &news)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        assert_eq!(
            routed_services(&route),
            ["herald"],
            "with no keyword match, a service that declares a search endpoint must \
             still be tried — got {route:?}"
        );
    }

    /// A greeting is still small talk, through the whole path this time: the
    /// router says `conversation: true` and the turn is conversation.
    ///
    /// The point of the pair with the test above. The fix must separate a routing
    /// miss from small talk without making small talk unreachable — otherwise it
    /// would have traded one indistinguishable pair for another, and every "hola"
    /// would arrive as a failed data request.
    #[tokio::test]
    async fn a_genuine_greeting_still_routes_to_conversation() {
        let (video, _) =
            counting_manifest_service(a_searchable_service("stream", "uadp:video", &["video"]))
                .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": true,
            "services": [],
            "query": "",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video)], &gateway);

        let route = mind.route_turn("hola", DEMO_ON).await;

        assert!(
            matches!(route, TurnRoute::SmallTalk),
            "a greeting the router called conversation must stay conversation — got {route:?}"
        );
    }

    /// The ordinary turn, unchanged: the router names a real id and that is the
    /// service queried.
    ///
    /// The control for the salvage. "videos about macbook pro" keyword-matches
    /// `stream`, so if the salvage ran at all it would show up here — the
    /// assertion that only `herald` is queried is the proof that a resolved answer
    /// is used verbatim and nothing second-guesses the router.
    #[tokio::test]
    async fn a_router_answer_naming_a_real_id_still_routes_straight_to_it() {
        let (video, _) =
            counting_manifest_service(a_searchable_service("stream", "uadp:video", &["video"]))
                .await;
        let (news, _) = counting_manifest_service(a_searchable_service(
            "herald",
            "uadp:news",
            &["politics"],
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["herald"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video), ("herald", &news)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        assert_eq!(
            routed_services(&route),
            ["herald"],
            "a resolved answer is the router's to make — the keyword salvage must not \
             run beside it. Got {route:?}"
        );
    }

    /// When nothing can serve the turn, the user is told — not chatted at.
    ///
    /// The catalog here is populated and answering, so this is not the outage
    /// case: one service, reachable, whose keywords do not match the question and
    /// which declares no search endpoint to try blind. There is genuinely nothing
    /// to query, and the honest end of the turn is to say so.
    ///
    /// `report_nothing_can_serve` needs a `tauri::AppHandle`, so what is asserted
    /// is the value it hands to `app.emit` — the sentence the user reads plus the
    /// `notice` that keeps it from being shouted. The same shape the outage test
    /// above pins, for the same reason.
    #[tokio::test]
    async fn a_turn_nothing_can_serve_is_reported_rather_than_answered_as_chat() {
        use crate::agent_runtime::agent_error::{AgentErrorKind, AgentErrorSeverity};

        let (news, _) =
            counting_manifest_service(a_service_that_cannot_be_searched("herald", "uadp:news"))
                .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["videos"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("herald", &news)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        assert!(
            matches!(route, TurnRoute::NothingCanServe),
            "a question no service covers is a dead end, not small talk — got {route:?}"
        );
        assert!(
            !mind.registry.read().await.services.is_empty(),
            "and not the outage either: the catalog is populated, it simply does not \
             cover the question"
        );

        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::no_service_can_answer(language);

            assert_eq!(payload.kind, AgentErrorKind::NoServiceCanAnswer);
            assert_eq!(payload.severity, AgentErrorSeverity::Notice);
            assert_eq!(
                payload.message,
                language.no_service_can_answer_reply(),
                "{} must carry its own localised sentence",
                language.code()
            );
            assert_ne!(
                payload.message,
                language.services_unreachable_reply(),
                "{}: this must not promise a retry that will not help",
                language.code()
            );
        }
    }

    // ── Demo Mode as a routing gate ──────────────────────────────────────
    //
    // **The gap these close.** Demo Mode is a toggle in Settings whose own
    // docstring says it withholds the account-scoped services. On the gateway
    // path it did: `InputBar` sends `demoMode` and `buildTools` filters on it. On
    // the desktop path — the build a user actually runs — `agent_send_text` had no
    // parameter for the flag, so it never arrived, and every turn routed to the
    // fourteen reference services whether the user had turned the mode off or
    // not. The toggle moved and nothing changed.
    //
    // The tests below pin the four things that have to be true now: demo on
    // behaves exactly as it did; demo off removes a demonstration service from the
    // catalog the router is *shown*, not merely from its instructions; demo off
    // with nothing left reports instead of chatting; and a service that declares
    // real data survives both modes without anyone editing Rust.

    /// Declare `quality.data_fidelity` on a manifest, as a service would.
    fn declaring_fidelity(mut manifest: serde_json::Value, word: &str) -> serde_json::Value {
        manifest["quality"] = serde_json::json!({ "data_fidelity": word });
        manifest
    }

    /// A reference service that says nothing about its data — the state every
    /// service in the demo universe is in today, and the one the fallback covers.
    fn an_undeclared_reference_service(service_id: &str, tags: &[&str]) -> serde_json::Value {
        a_searchable_service(service_id, "uadp:generic", tags)
    }

    /// Demo Mode on routes exactly as it did before any of this existed.
    ///
    /// The control, and the reason the flag defaults to on: a reference service
    /// that declares nothing about its data is a perfectly good service to route
    /// to while the user is in the demonstration universe. If this test ever goes
    /// red, the gate has stopped being a gate and become a ban.
    #[tokio::test]
    async fn demo_mode_on_routes_to_a_demonstration_service_as_it_always_did() {
        let (video, _) = counting_manifest_service(an_undeclared_reference_service(
            "stream",
            &["video", "videos"],
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["stream"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        assert_eq!(
            routed_services(&route),
            ["stream"],
            "with Demo Mode on the demonstration universe is the whole point — got {route:?}"
        );
    }

    /// **The claim that matters: the gate is on the catalog, not on the prompt.**
    ///
    /// Read off the wire, like `the_router_is_shown_the_catalog_ids_and_told_to_use
    /// _only_those`, because the wire is the only place this is observable. A
    /// prompt-level Demo Mode — "do not use the demo services" appended to the
    /// instructions — would leave `- id:stream` sitting in the list, and the
    /// routing rules name `stream`, `herald` and `lyra` as worked examples, so a
    /// small model will reach for one regardless. What the model cannot do is name
    /// a service it was never shown.
    ///
    /// Two services, which is what makes the assertion sharp: `herald` declares
    /// `live` and must be in the list, `stream` declares nothing and is a reference
    /// service, so it must not be. A filter that dropped everything, or nothing,
    /// passes neither half.
    #[tokio::test]
    async fn demo_mode_off_keeps_a_demonstration_service_out_of_the_catalog_the_router_sees() {
        let (video, _) = counting_manifest_service(an_undeclared_reference_service(
            "stream",
            &["video", "videos"],
        ))
        .await;
        let (news, _) = counting_manifest_service(declaring_fidelity(
            a_searchable_service("herald", "uadp:news", &["news", "articles"]),
            "live",
        ))
        .await;
        let (gateway, _hits, requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["herald"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video), ("herald", &news)], &gateway);

        let _ = mind.route_turn("videos about macbook pro", DEMO_OFF).await;

        let body = request_body(&requests, 0);
        let prompt = body["user"].as_str().expect("the routing prompt travels as `user`");
        assert!(
            !prompt.contains("- id:stream"),
            "a demonstration service must be absent from the catalog, not merely \
             discouraged in it — got: {prompt}"
        );
        assert!(
            prompt.contains("- id:herald"),
            "and the service that declares real data must still be offered — got: {prompt}"
        );
        // Both are in the registry. The filter is per-turn, not a deletion: the
        // same catalog answers a Demo Mode turn in full.
        assert_eq!(
            mind.registry.read().await.services.len(),
            2,
            "withholding a service from one turn must not evict it from the registry"
        );
    }

    /// A router that names a withheld service does not get to reach it.
    ///
    /// The other half of the gate. The catalog filter stops the model being *told*
    /// about `stream`; this stops it reaching `stream` by naming it anyway — which
    /// a model that copied the id out of the routing rules' examples will do. The
    /// turn still lands somewhere useful, because the salvage is gated too and
    /// finds the one service this mode allows.
    #[tokio::test]
    async fn a_router_naming_a_withheld_service_does_not_reach_it() {
        let (video, _) = counting_manifest_service(an_undeclared_reference_service(
            "stream",
            &["video", "videos"],
        ))
        .await;
        let (news, _) = counting_manifest_service(declaring_fidelity(
            a_searchable_service("herald", "uadp:news", &["news", "articles"]),
            "live",
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["stream"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video), ("herald", &news)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_OFF).await;

        let routed = routed_services(&route);
        assert!(
            !routed.contains(&"stream".to_string()),
            "the router named a withheld service and the turn followed it — got {routed:?}"
        );
        assert_eq!(
            routed,
            ["herald"],
            "the keyword salvage is gated too, so the turn lands on the one service \
             this mode allows — got {routed:?}"
        );
    }

    /// **Demo Mode off with nothing connected reports, rather than chats.**
    ///
    /// The consequence of the gate, and the part that had to ship with it. One
    /// reference service, nothing declared, Demo Mode off: there is nothing to
    /// route to. Handed an empty catalog, the model would have composed something
    /// agreeable about an inbox nobody fetched — which is the silent failure the
    /// other two reports in this file exist to end, re-entering through a setting.
    ///
    /// Three claims, and the second is the one that distinguishes a gate from a
    /// hint: the router is **never asked**. A gateway hit count of zero is proof
    /// that nothing was negotiated with a model about which services to avoid.
    ///
    /// The third is that this is not either of the existing dead ends. The catalog
    /// is populated and answering, so it is not the outage, and Astral does hold a
    /// service for the subject, so it is not "no service covers this".
    #[tokio::test]
    async fn demo_mode_off_with_only_demonstration_services_reports_rather_than_chats() {
        use crate::agent_runtime::agent_error::{AgentErrorKind, AgentErrorSeverity};

        let (video, _) = counting_manifest_service(an_undeclared_reference_service(
            "stream",
            &["video", "videos"],
        ))
        .await;
        let (gateway, hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["stream"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_OFF).await;

        assert!(
            matches!(route, TurnRoute::NoConnectedAccount),
            "a real-mode turn with only demonstration services must be reported, not \
             answered — got {route:?}"
        );
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "the router was asked. With no routable service there is nothing to route, \
             and paying a model call to be told so is how a gate becomes a hint"
        );
        assert!(
            !mind.registry.read().await.services.is_empty(),
            "and this is not the outage: the service answered, it is simply not this \
             mode's to use"
        );

        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::no_connected_account(language);

            assert_eq!(payload.kind, AgentErrorKind::NoConnectedAccount);
            assert_eq!(payload.severity, AgentErrorSeverity::Notice);
            assert_eq!(payload.message, language.no_connected_account_reply());
            assert_ne!(
                payload.message,
                language.services_unreachable_reply(),
                "{}: nothing failed, so this must not invite a retry",
                language.code()
            );
            assert_ne!(
                payload.message,
                language.no_service_can_answer_reply(),
                "{}: Astral has a service for this and is withholding it — saying it \
                 has none would be false",
                language.code()
            );
        }
    }

    /// **A service that declares real data survives both modes.**
    ///
    /// The point of putting the declaration in the manifest. `herald`'s scraper
    /// runs and its articles are real, and the only party that knows that is
    /// `herald` — so it says so, and from then on it is routable in real mode with
    /// no list in Rust to edit and no release to ship. The same assertion run twice
    /// is the whole contract.
    #[tokio::test]
    async fn a_service_that_declares_real_data_is_routable_in_both_modes() {
        for demo_mode in [DEMO_ON, DEMO_OFF] {
            let (news, _) = counting_manifest_service(declaring_fidelity(
                a_searchable_service("herald", "uadp:news", &["news", "articles"]),
                "live",
            ))
            .await;
            let (gateway, _hits, _requests) =
                counting_gateway(a_router_answering(serde_json::json!({
                    "conversation": false,
                    "services": ["herald"],
                    "query": "ai",
                })))
                .await;
            let mind = a_mind_routing(&[("herald", &news)], &gateway);

            let route = mind.route_turn("news about ai", demo_mode).await;

            assert_eq!(
                routed_services(&route),
                ["herald"],
                "a service that declares live data must be reachable with demo_mode={demo_mode} \
                 — got {route:?}"
            );
        }
    }

    /// Small talk stays small talk in real mode.
    ///
    /// Worth its own test because the gate runs before the router does: an
    /// over-eager version that reported "nothing connected" whenever something was
    /// withheld would answer "hola" with a lecture about connecting a bank
    /// account. The gate only ever decides which services exist for this turn; what
    /// the turn *is* remains the router's call.
    #[tokio::test]
    async fn a_greeting_in_real_mode_is_still_a_greeting() {
        let (news, _) = counting_manifest_service(declaring_fidelity(
            a_searchable_service("herald", "uadp:news", &["news"]),
            "live",
        ))
        .await;
        let (video, _) = counting_manifest_service(an_undeclared_reference_service(
            "stream",
            &["video"],
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(
            serde_json::json!({ "conversation": true, "services": [], "query": "" }),
        ))
        .await;
        let mind = a_mind_routing(&[("herald", &news), ("stream", &video)], &gateway);

        let route = mind.route_turn("hola", DEMO_OFF).await;

        assert!(
            matches!(route, TurnRoute::SmallTalk),
            "withholding a service must not turn a greeting into a dead end — got {route:?}"
        );
    }

    /// A question that no service covers is still that, even in real mode.
    ///
    /// The distinction [`AstralMind::nothing_to_query`] exists to make. Both
    /// services here declare real data, so nothing is withheld, so nothing can be
    /// blamed on Demo Mode — and the user gets the sentence about a catalog that
    /// does not cover the subject rather than one about connecting an account they
    /// would not need.
    #[tokio::test]
    async fn a_real_mode_question_nothing_covers_is_not_blamed_on_demo_mode() {
        let (news, _) = counting_manifest_service(declaring_fidelity(
            a_service_that_cannot_be_searched("herald", "uadp:news"),
            "live",
        ))
        .await;
        let (gateway, _hits, _requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["videos"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("herald", &news)], &gateway);

        let route = mind.route_turn("videos about macbook pro", DEMO_OFF).await;

        assert!(
            matches!(route, TurnRoute::NothingCanServe),
            "nothing was withheld, so Demo Mode is not the explanation for this dead \
             end — got {route:?}"
        );
    }

    /// Who is believed about what, as a table.
    ///
    /// The declaration beats the fallback in both directions, and the fallback's
    /// authority stops at Astral's own reference ids. The last two rows are the
    /// ones worth staring at: a stranger's service that says nothing is routable in
    /// real mode, because Astral has no standing to call someone else's data fake;
    /// and a stranger's service that says `synthetic` is withheld, because it does.
    #[test]
    fn the_manifest_beats_the_fallback_and_the_fallback_stops_at_our_own_services() {
        let cases: &[(&str, ServiceSource, Option<&str>, bool)] = &[
            // A reference service that says nothing: demonstration data, by the
            // fallback. This is every service in the demo universe today.
            ("undeclared reference", ServiceSource::Cosmos, None, true),
            // The same service, once it declares the truth about its scraper.
            ("reference declaring live", ServiceSource::Cosmos, Some("live"), false),
            // And one that confirms the fallback explicitly.
            ("reference declaring synthetic", ServiceSource::Cosmos, Some("synthetic"), true),
            // A third party that says nothing is believed to be real.
            ("undeclared external", ServiceSource::External, None, false),
            // A third party that admits to demonstration data is believed too.
            ("external declaring synthetic", ServiceSource::External, Some("synthetic"), true),
        ];

        for &(label, ref source, declaration, expected) in cases {
            let mut manifest = manifest_with_id("svc");
            if let Some(word) = declaration {
                manifest = declaring_fidelity(manifest, word);
            }
            let entry =
                AstralMind::parse_manifest("svc", "https://svc.example", &manifest, source.clone());

            assert_eq!(
                entry.carries_demonstration_data(),
                expected,
                "{label}: wrong answer about whether this is demonstration data"
            );
            assert!(
                entry.is_routable(true),
                "{label}: Demo Mode on routes to everything reachable"
            );
            assert_eq!(
                entry.is_routable(false),
                !expected,
                "{label}: real mode must route to exactly the services that are not \
                 demonstration data"
            );
        }
    }

    /// A word this client does not know is a word it does not act on.
    ///
    /// §23.7: an unknown value in a closed list is dropped and reported, and the
    /// publisher is read as having said nothing — which here means the fallback
    /// decides. The alternative, treating an unrecognised word as a claim, would
    /// let a typo (`"reai"`) either expose demonstration data in real mode or
    /// withhold a real service, depending on which way the guess fell.
    #[test]
    fn a_fidelity_word_this_client_does_not_know_is_read_as_no_declaration() {
        for word in ["real", "fake", "mixed", "LIVE ", "", "   ", "synthetic-ish"] {
            let manifest = declaring_fidelity(manifest_with_id("svc"), word);
            let external = AstralMind::parse_manifest(
                "svc",
                "https://svc.example",
                &manifest,
                ServiceSource::External,
            );
            let reference = AstralMind::parse_manifest(
                "svc",
                "https://svc.example",
                &manifest,
                ServiceSource::Cosmos,
            );

            // `"LIVE "` is the one word in this list that IS known — trimmed and
            // lowercased, it is `live`. It is here to prove that the tolerance is
            // for whitespace and case and not for invention.
            let known = DataFidelity::from_declaration(word).is_some();
            assert_eq!(
                known,
                word.trim().eq_ignore_ascii_case("live"),
                "{word:?}: unexpected reading of the declared word"
            );
            assert!(
                !external.carries_demonstration_data(),
                "{word:?}: a third party's service must not become demonstration data \
                 because of a word we could not read"
            );
            assert_eq!(
                reference.carries_demonstration_data(),
                !known,
                "{word:?}: a reference service falls back to demonstration data unless \
                 it actually said otherwise"
            );
        }
    }

    /// The service list tells the frontend which entries need Demo Mode.
    ///
    /// `uadp_list_services` is what a settings panel draws, and after this change
    /// the catalog has two halves that behave differently. The alternative to
    /// sending the answer was a list of demo ids in TypeScript, which is a second
    /// copy of a judgement that depends on what each manifest declared — so it
    /// would be wrong the moment a service changed its declaration, and wrong
    /// silently.
    #[tokio::test]
    async fn the_service_list_says_which_entries_need_demo_mode() {
        let mind = a_mind();
        {
            let mut reg = mind.registry.write().await;
            for (id, source, declaration) in [
                ("stream", ServiceSource::Cosmos, None),
                ("herald", ServiceSource::Cosmos, Some("live")),
                ("astral", ServiceSource::External, None),
            ] {
                let mut manifest = manifest_with_id(id);
                if let Some(word) = declaration {
                    manifest = declaring_fidelity(manifest, word);
                }
                let entry =
                    AstralMind::parse_manifest(id, "https://svc.example", &manifest, source);
                reg.services.insert(id.to_string(), entry);
            }
        }

        let listed: HashMap<String, bool> = mind
            .list_services()
            .await
            .into_iter()
            .map(|svc| {
                let id = svc["id"].as_str().expect("every entry names itself").to_string();
                let demo_only = svc["demo_only"]
                    .as_bool()
                    .unwrap_or_else(|| panic!("{id} did not say whether it needs Demo Mode"));
                (id, demo_only)
            })
            .collect();

        assert_eq!(listed.get("stream"), Some(&true), "an undeclared reference service");
        assert_eq!(listed.get("herald"), Some(&false), "one that declares real data");
        assert_eq!(listed.get("astral"), Some(&false), "and a third party's");
    }

    /// A `quality` block without the field, and no `quality` block at all, are the
    /// same answer: nothing was declared.
    ///
    /// The landing page publishes `quality` with `data_source`, `verification`,
    /// `content_freshness` and `content_rating` and no `data_fidelity`, so this is
    /// the shape a real manifest has today — and it must not be mistaken for a
    /// declaration either way.
    #[test]
    fn a_quality_block_that_does_not_mention_fidelity_declares_nothing() {
        let mut with_other_quality = manifest_with_id("svc");
        with_other_quality["quality"] = serde_json::json!({
            "data_source": "first-party",
            "verification": "maintainer-published",
        });

        for manifest in [manifest_with_id("svc"), with_other_quality] {
            let entry = AstralMind::parse_manifest(
                "svc",
                "https://svc.example",
                &manifest,
                ServiceSource::External,
            );
            assert!(entry.declared_fidelity().is_none());
            assert!(
                !entry.carries_demonstration_data(),
                "an external service that declared nothing stays routable in real mode"
            );
        }
    }

    /// The same claim against the real thing, and the reason it is `#[ignore]`d.
    ///
    /// Everything above stubs the router, which is what makes those tests
    /// deterministic and also what they cannot prove: that the live free-tier
    /// model, on the live catalog, produces an answer this code now survives.
    /// This one talks to the production gateway and the production UADP services,
    /// so it is opt-in:
    ///
    /// ```text
    /// cargo test -p astral-desktop -- --ignored --nocapture the_live_router
    /// ```
    ///
    /// It spends two calls of the operator-funded allowance per run, which is the
    /// other reason it does not run by default.
    ///
    /// **The condition it reproduces.** The catalog is deliberately partial — two
    /// real services, neither of them the video one — because that is the state
    /// the reported turn was in, and the state in which the deployed
    /// `meta-llama/llama-3.3-70b-instruct` names a service that is not there: the
    /// routing rules teach it `stream`, `herald`, `lyra` and the rest as examples,
    /// and it will name one whether or not the catalog lists it. Observed
    /// repeatedly before this change: `{"conversation":false,"services":
    /// ["stream"],"query":"macbook pro"}` against a catalog of `nova`, `market` and
    /// `astral`. Every id dropped, and the turn came back as small talk.
    ///
    /// What is asserted is the user-visible claim and nothing finer: the turn
    /// reaches a service. Whether the router now names a listed id (the prompt
    /// rule often gets it there) or still names an absent one and the salvage
    /// catches it, the question gets answered with data — and the two states this
    /// change separates, small talk and a dead end, are both failures here.
    #[tokio::test]
    #[ignore = "talks to the production gateway and spends the free allowance"]
    async fn the_live_router_misses_and_the_turn_still_reaches_a_service() {
        let question = "videos about macbook pro";

        // The free tier is metered per installation, so a live run should be
        // billed to the machine making it: an exported `ASTRAL_DEVICE_ID` is
        // honoured, and only when there is none does this fall back to the id the
        // stubbed tests pin. Set either way, because resolving it for real reads
        // the OS keychain and macOS stops the run on a consent dialog.
        let device = std::env::var(crate::device::DEVICE_ID_ENV)
            .ok()
            .filter(|id| !id.trim().is_empty())
            .unwrap_or_else(|| "00000000-0000-4000-8000-000000000000".to_string());
        std::env::set_var(crate::device::DEVICE_ID_ENV, device);

        // A partial catalog on purpose: no video service, which is what makes the
        // live model reach for an id the registry does not have.
        let mind = AstralMind {
            gateway_override: Some(AstralMind::gateway_base_url()),
            discovery_override: Some(DiscoveryTargets {
                reference: [
                    ("nova", "https://uadp.perseusoft.tech/nova"),
                    ("market", "https://uadp.perseusoft.tech/market"),
                ]
                .iter()
                .map(|&(id, base)| (id.to_string(), base.to_string()))
                .collect(),
                bootstrap: Vec::new(),
            }),
            ..a_mind()
        };

        // The catalog has to exist before the router is asked: it is what the
        // prompt is built from, and `ask_llm_for_plan` does not discover on its
        // own — only `route_turn` does.
        mind.ensure_discovered().await;
        let catalog: Vec<String> =
            mind.registry.read().await.services.keys().cloned().collect();
        eprintln!("[live] catalog: {catalog:?}");
        assert!(!catalog.is_empty(), "the production UADP services did not answer");

        let plan = mind.ask_llm_for_plan(question, DEMO_ON).await;
        eprintln!("[live] router answered: {plan:?}");
        assert!(
            plan.plan_usage.is_some(),
            "no usage came back, so the gateway did not actually answer (quota, outage \
             or a body that would not parse) — this run proves nothing: {plan:?}"
        );
        assert!(
            !plan.is_conversation,
            "the live router read a data question as small talk, which is a routing \
             problem this change does not address: {plan:?}"
        );

        let route = mind.route_turn(question, DEMO_ON).await;
        eprintln!("[live] routed to: {route:?}");
        assert!(
            matches!(route, TurnRoute::Data { .. }),
            "a real question against a reachable catalog must reach a service — \
             got {route:?}"
        );
    }

    /// What the router is actually shown, read off the wire.
    ///
    /// The catalog is the only place the real ids appear — the routing rules name
    /// `stream`, `herald`, `lyra` and the rest as examples, and a weak model will
    /// copy one of those whether or not it is available. So two things have to be
    /// true of every routing request: the catalog lists the ids by name, and the
    /// rules say the catalog is the only place to take them from.
    #[tokio::test]
    async fn the_router_is_shown_the_catalog_ids_and_told_to_use_only_those() {
        let (video, _) =
            counting_manifest_service(a_searchable_service("stream", "uadp:video", &["video"]))
                .await;
        let (gateway, _hits, requests) = counting_gateway(a_router_answering(serde_json::json!({
            "conversation": false,
            "services": ["stream"],
            "query": "macbook pro",
        })))
        .await;
        let mind = a_mind_routing(&[("stream", &video)], &gateway);

        let _ = mind.route_turn("videos about macbook pro", DEMO_ON).await;

        let body = request_body(&requests, 0);
        let prompt = body["user"].as_str().expect("the routing prompt travels as `user`");
        assert!(
            prompt.contains("- id:stream"),
            "the catalog must name the id the model is expected to copy — got: {prompt}"
        );
        assert!(
            prompt.contains("MUST be copied from the \"Available UADP services\" list above"),
            "and must say that list is the only source of ids"
        );
    }

    /// A working session must not pay for the fix. Once a round has reached a
    /// service the latch does its original job: the next message is answered out
    /// of the registry and no manifest is fetched again.
    #[tokio::test]
    async fn a_round_that_reached_a_service_still_latches() {
        let (base_url, hits, _serving) = flaky_manifest_service(manifest_with_id("nova")).await;
        let mind = a_mind_discovering(&[("nova", &base_url)]);

        mind.ensure_discovered().await;
        mind.ensure_discovered().await;
        mind.ensure_discovered().await;

        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "a session that is working must not re-probe on every message"
        );
    }

    /// Repeated failures back off. Two rounds go through immediately — someone
    /// who has just been told nothing was reachable and types again is asking us
    /// to try again — and the ones after that are held, so a host that is down is
    /// not probed once per service per message for as long as they keep typing.
    #[tokio::test]
    async fn a_host_that_keeps_refusing_is_not_probed_on_every_single_turn() {
        let (base_url, hits, serving) = flaky_manifest_service(manifest_with_id("nova")).await;
        let asked = || hits.load(std::sync::atomic::Ordering::SeqCst);
        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let mind = a_mind_discovering(&[("nova", &base_url)]);

        mind.ensure_discovered().await;
        mind.ensure_discovered().await;
        assert_eq!(asked(), 2, "the first retry is free, on purpose");

        for _ in 0..5 {
            mind.ensure_discovered().await;
        }
        assert_eq!(asked(), 2, "past the second failure the backoff has to hold");

        // Holding is not blocking: every one of those turns returned, which is
        // what lets them go on to answer honestly instead of hanging.
        assert_eq!(mind.discovery.lock().await.failures, 2);
    }

    /// Why the cache exists, as a sequence of launches.
    ///
    /// Launch one reaches the host and writes the catalog. Launch two cannot
    /// reach anything — the cold start that used to begin from nothing and cost
    /// the user fourteen services over one bad minute — and routes out of the
    /// file instead. Launch three reads the same file a fortnight later and
    /// refuses it, because a contract that old is worse than an honest "nothing
    /// is reachable".
    #[tokio::test]
    async fn the_catalog_survives_a_restart_and_is_refused_once_it_is_too_old() {
        let path = a_temp_registry_path("registry-lifecycle");
        let (base_url, _hits, serving) = flaky_manifest_service(manifest_with_id("nova")).await;
        let targets = [("nova", base_url.as_str())];

        // Launch one: the host answers.
        let first = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        first.ensure_discovered().await;
        assert!(path.exists(), "a round that reached a service must write the catalog");
        assert!(first.registry.read().await.services.contains_key("nova"));

        // Launch two: the host is down. This is the start that used to be fatal
        // for the whole session.
        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let second = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        second.ensure_discovered().await;
        assert!(
            second.registry.read().await.services.contains_key("nova"),
            "a cold start during an outage must still have a catalog to route with"
        );
        assert!(
            !second.discovery.lock().await.settled,
            "routing out of the cache is not a reason to stop trying the network"
        );

        // Launch three: the same file, dated past the window.
        backdate_registry(&path, CACHED_MANIFEST_MAX_AGE.as_secs() + 60);
        let third = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        assert!(
            matches!(
                third.route_turn("show me the latest news about AI", DEMO_ON).await,
                TurnRoute::NothingReachable
            ),
            "a fortnight-old contract is not a catalog — the user is owed the honest answer"
        );

        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// A failed round must not overwrite the cache that would have rescued it,
    /// and must not re-stamp it either. Those are the same rule — only a round
    /// that actually read a manifest may touch the file — and without it a stale
    /// cache would renew its own freshness by failing, and live forever.
    #[tokio::test]
    async fn a_round_that_reached_nothing_leaves_the_cache_exactly_as_it_found_it() {
        let path = a_temp_registry_path("registry-untouched");
        let (base_url, _hits, serving) = flaky_manifest_service(manifest_with_id("nova")).await;
        let targets = [("nova", base_url.as_str())];

        let good = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        good.ensure_discovered().await;
        let written = std::fs::read_to_string(&path).expect("the catalog was written");

        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let bad = AstralMind { registry_path: Some(path.clone()), ..a_mind_discovering(&targets) };
        bad.ensure_discovered().await;

        assert_eq!(
            std::fs::read_to_string(&path).expect("the catalog is still there"),
            written,
            "a round that reached nothing rewrote the cache"
        );

        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// An empty registry is never written, whatever asks. The same protection one
    /// level down from the discovery round, where `register_domain` and the
    /// forced refresh also reach it.
    #[tokio::test]
    async fn an_empty_catalog_is_never_written_over_a_good_one() {
        let path = a_temp_registry_path("registry-empty");
        let mind = AstralMind { registry_path: Some(path.clone()), ..a_mind() };

        mind.save_registry().await;

        assert!(!path.exists(), "nothing to save is not the same as a catalog of nothing");
        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The staleness rule applies to the reference catalog and nothing else.
    ///
    /// An external service is in the file because the user asked for it by name,
    /// it does not live on the one host that went down, and it was the only thing
    /// that survived a restart before any of this. Expiring it would be a
    /// regression dressed up as a cache policy.
    #[tokio::test]
    async fn an_expired_cache_drops_the_reference_catalog_and_keeps_what_the_user_added() {
        let path = a_temp_registry_path("registry-expiry");
        std::fs::create_dir_all(path.parent().expect("has a parent")).expect("temp dir");

        let mut services = HashMap::new();
        services.insert(
            "nova".to_string(),
            AstralMind::parse_manifest(
                "nova",
                "http://127.0.0.1:1",
                &manifest_with_id("nova"),
                ServiceSource::Cosmos,
            ),
        );
        services.insert(
            "astral".to_string(),
            AstralMind::parse_manifest(
                "astral",
                "https://astrallab.dev",
                &manifest_with_id("astral"),
                ServiceSource::External,
            ),
        );
        let stale = PersistedRegistry {
            services,
            cached_at: Some(
                AstralMind::unix_now().saturating_sub(CACHED_MANIFEST_MAX_AGE.as_secs() + 60),
            ),
        };
        std::fs::write(&path, serde_json::to_string(&stale).expect("serializes"))
            .expect("temp file is writable");

        let mind = AstralMind { registry_path: Some(path.clone()), ..a_mind() };
        mind.load_registry().await;

        {
            let reg = mind.registry.read().await;
            assert!(!reg.services.contains_key("nova"), "a stale reference manifest must not be served");
            assert!(reg.services.contains_key("astral"), "the user's own service must survive");
        }

        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The file v0.1.2 wrote still loads. It carries no age stamp — it predates
    /// reference caching — and it holds external services only, which are not
    /// age-checked, so there is nothing to migrate and nothing to lose.
    #[tokio::test]
    async fn a_registry_file_written_before_the_cache_still_loads() {
        let path = a_temp_registry_path("registry-legacy");
        std::fs::create_dir_all(path.parent().expect("has a parent")).expect("temp dir");

        let entry = AstralMind::parse_manifest(
            "astral",
            "https://astrallab.dev",
            &manifest_with_id("astral"),
            ServiceSource::External,
        );
        let as_v012 = serde_json::json!({ "services": { "astral": entry } });
        std::fs::write(&path, as_v012.to_string()).expect("temp file is writable");

        let mind = AstralMind { registry_path: Some(path.clone()), ..a_mind() };
        mind.load_registry().await;

        assert!(mind.registry.read().await.services.contains_key("astral"));

        if let Some(dir) = path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The probe timeout is bounded by the turn it sits on.
    ///
    /// Discovery runs before the first answer, so whatever this is, the user
    /// waits it out. The shared client's 30 s — which the reference probe
    /// inherited — is half a minute of nothing in front of a host that is never
    /// going to reply, and the 5 s the bootstrap probe used is thin for a cold
    /// TLS handshake. Both bounds are asserted so a future edit has to argue with
    /// them rather than drift past them.
    #[test]
    fn a_manifest_probe_is_bounded_by_the_turn_it_is_on() {
        assert!(MANIFEST_PROBE_TIMEOUT >= Duration::from_secs(2), "too thin for a cold host");
        assert!(MANIFEST_PROBE_TIMEOUT <= Duration::from_secs(5), "too long to hold a turn");
        // The backoff ceiling has to outlast a probe round, or a retry would be
        // due before the round that is still running had finished.
        assert!(DISCOVERY_RETRY_BACKOFF.last().expect("a ceiling") > &MANIFEST_PROBE_TIMEOUT);
    }

    // ── §20.3: the brand mark ────────────────────────────────────────────

    /// A gateway that answers `POST /v1/mark/resolve` with one fixed body and
    /// keeps every request it was sent, verbatim.
    ///
    /// Both halves of that matter. The count is testimony about requests that
    /// were never made, and "a service with no mark never asks" and "once per
    /// version" are both claims about absence — only the server can witness
    /// them. The recorded bodies are the contract itself: the gateway half
    /// reads `service_id`, `base_url`, `mark_path` and `hints_version` off
    /// exactly this JSON, and a field renamed on one side would otherwise
    /// surface as a logo that quietly stopped appearing.
    async fn counting_gateway(
        answer: serde_json::Value,
    ) -> (
        String,
        Arc<std::sync::atomic::AtomicUsize>,
        Arc<std::sync::Mutex<Vec<String>>>,
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let requests = Arc::new(std::sync::Mutex::new(Vec::new()));

        let served = Arc::clone(&hits);
        let recorded = Arc::clone(&requests);
        let body = answer.to_string();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                served.fetch_add(1, std::sync::atomic::Ordering::SeqCst);

                // Read until the declared body has actually arrived: a client
                // is free to write the headers and the JSON separately, and a
                // single `read` would then record half a contract and assert
                // against it.
                let mut request = Vec::new();
                let mut chunk = [0u8; 1024];
                while let Ok(read) = socket.read(&mut chunk).await {
                    if read == 0 {
                        break;
                    }
                    request.extend_from_slice(&chunk[..read]);
                    let text = String::from_utf8_lossy(&request);
                    if let Some((head, sent)) = text.split_once("\r\n\r\n") {
                        let declared = head
                            .lines()
                            .filter_map(|line| line.split_once(':'))
                            .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                            .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if sent.len() >= declared {
                            break;
                        }
                    }
                }
                recorded
                    .lock()
                    .expect("no test panics holding this lock")
                    .push(String::from_utf8_lossy(&request).into_owned());

                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.flush().await;
            }
        });

        (format!("http://{addr}"), hits, requests)
    }

    /// A mind whose gateway is the stub, without touching `ASTRAL_GATEWAY_URL`
    /// — see `AstralMind::gateway_override` for why that env var is untouchable
    /// from a test.
    ///
    /// `ASTRAL_DEVICE_ID` is pinned here because the resolve call stamps the
    /// installation id, and resolving that id for real reads the OS keychain:
    /// under `cargo test` macOS puts up a consent dialog for a binary it has
    /// not seen before, and the run stops dead with no failure to read. The
    /// override is the escape hatch `device.rs` already documents for exactly
    /// this, and the id is resolved once per process, so pinning it before the
    /// first call is what keeps the keychain out of the test run.
    fn a_mind_talking_to(gateway: &str) -> AstralMind {
        std::env::set_var(
            crate::device::DEVICE_ID_ENV,
            "00000000-0000-4000-8000-000000000000",
        );
        AstralMind {
            gateway_override: Some(gateway.to_string()),
            ..a_mind()
        }
    }

    /// A service whose manifest declares a brand mark, at a version.
    fn entry_with_mark(path: &str, hints_version: &str) -> UadpServiceEntry {
        let mut manifest = manifest_with_id("svc");
        manifest["versioning"] = serde_json::json!({ "hints_version": hints_version });
        manifest["ai_hints"] = serde_json::json!({
            "rendering": { "theme": { "brand": { "mark": { "path": path, "shape": "square" } } } },
        });
        AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External)
    }

    /// The body of the nth request the stub received.
    fn request_body(requests: &Arc<std::sync::Mutex<Vec<String>>>, nth: usize) -> serde_json::Value {
        let raw = requests.lock().expect("no test panics holding this lock")[nth].clone();
        let (_, body) = raw.split_once("\r\n\r\n").expect("a request with a body");
        serde_json::from_str(body).expect("the body is JSON")
    }

    /// The path a publisher declares is never fetched here — it is handed to
    /// the gateway, and what comes back is a URL on the gateway's own origin.
    /// That indirection is the feature: resolved from the client, a mark URL
    /// tells the publisher which device rendered their content, every paint.
    #[tokio::test]
    async fn a_declared_mark_reaches_the_payload_as_the_url_the_gateway_resolved() {
        let (gateway, hits, requests) =
            counting_gateway(serde_json::json!({ "mark_url": "https://gw.test/v1/mark/9f2c" })).await;
        let mind = a_mind_talking_to(&gateway);
        let entry = entry_with_mark("/logo-icon.png", "1.4.0");

        let resolved = mind.resolve_marks(&[&entry]).await;
        assert_eq!(
            resolved.get("svc").map(String::as_str),
            Some("https://gw.test/v1/mark/9f2c")
        );
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);

        let payload = emitted_with_mark(&entry, resolved.get("svc").map(String::as_str));
        assert_eq!(payload["mark_url"], "https://gw.test/v1/mark/9f2c");

        // What the gateway half is being asked, exactly as it arrives.
        let raw = requests.lock().expect("no test panics holding this lock")[0].clone();
        assert!(raw.starts_with("POST /v1/mark/resolve "), "{raw}");
        // Metered per installation like every other gateway call, from the
        // random per-install UUID and never a hardware identifier.
        assert!(
            raw.to_lowercase().contains("x-astral-device-id:"),
            "the resolve call must be attributable to an installation: {raw}"
        );
        assert_eq!(
            request_body(&requests, 0),
            serde_json::json!({
                "service_id": "svc",
                "base_url": "https://svc.example",
                "mark_path": "/logo-icon.png",
                "hints_version": "1.4.0",
            })
        );
    }

    /// A refusal is an ordinary answer, not a failure. The gateway does not
    /// rasterise yet, so every SVG mark comes back refused — today that is most
    /// of them, Astral's own included. The key is then absent, which the client
    /// already reads as "draw the monogram". `null` would not do: the renderer
    /// distinguishes a key it was given from one it was not.
    /// The whole refusal vocabulary the gateway shares with the manifest-time
    /// path is asserted, not just the common one, because nothing here reads
    /// the reason: a refusal is a refusal, and a word this half had never heard
    /// of must not become a URL.
    #[tokio::test]
    async fn a_refused_mark_leaves_the_key_absent() {
        for reason in [
            "svg_needs_raster",
            "too_large",
            "type_mismatch",
            "too_many_pixels",
            "animated",
            "bad_status",
        ] {
            let (gateway, hits, _requests) =
                counting_gateway(serde_json::json!({ "refused": reason })).await;
            let mind = a_mind_talking_to(&gateway);
            let entry = entry_with_mark("/logo-icon.svg", "1.3.0");

            let mark = mind.mark_url(&entry).await;
            assert!(mark.is_none(), "'{reason}' is not a URL");
            assert_eq!(
                hits.load(std::sync::atomic::Ordering::SeqCst),
                1,
                "the refusal was a real answer to a real question"
            );

            let payload = emitted_with_mark(&entry, mark.as_deref());
            assert!(
                payload.get("mark_url").is_none(),
                "the key itself must be absent on '{reason}', got {:?}",
                payload.get("mark_url")
            );
        }
    }

    /// Most manifests declare no mark at all, and they must cost nothing: no
    /// request, no timeout, no key.
    #[tokio::test]
    async fn a_manifest_that_declares_no_mark_never_asks_the_gateway() {
        let (gateway, hits, _requests) =
            counting_gateway(serde_json::json!({ "mark_url": "https://gw.test/v1/mark/9f2c" })).await;
        let mind = a_mind_talking_to(&gateway);
        let entry = AstralMind::parse_manifest(
            "svc",
            "https://svc.example",
            &manifest_with_id("svc"),
            ServiceSource::External,
        );
        assert!(entry.mark.is_none(), "this manifest declares no brand block");

        let mark = mind.mark_url(&entry).await;
        assert!(mark.is_none());
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "a service with no mark must not cost a request"
        );
        assert!(emitted_with_mark(&entry, mark.as_deref()).get("mark_url").is_none());
    }

    /// This is a network call sitting in front of the user's reply, so it
    /// happens once per service per `hints_version` and is answered from memory
    /// after that — not once per turn, and certainly not once per render. A new
    /// version is a new logo, and the only thing that asks again.
    #[tokio::test]
    async fn a_mark_is_resolved_once_per_service_and_version() {
        // Answered as a path, which is the shape the gateway's own chat
        // transport puts on the wire: it must land on the gateway's origin,
        // never be passed to the client as a relative string it would resolve
        // against itself.
        let (gateway, hits, _requests) =
            counting_gateway(serde_json::json!({ "mark_url": "/v1/mark/9f2c" })).await;
        let mind = a_mind_talking_to(&gateway);
        let at_1_4_0 = entry_with_mark("/logo-icon.png", "1.4.0");
        let on_the_gateway = format!("{gateway}/v1/mark/9f2c");

        for _ in 0..3 {
            assert_eq!(mind.mark_url(&at_1_4_0).await.as_deref(), Some(on_the_gateway.as_str()));
        }
        assert_eq!(
            mind.resolve_marks(&[&at_1_4_0]).await.get("svc").map(String::as_str),
            Some(on_the_gateway.as_str())
        );
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "four turns for one service at one version is one resolution"
        );

        let at_1_5_0 = entry_with_mark("/logo-icon.png", "1.5.0");
        assert!(mind.mark_url(&at_1_5_0).await.is_some());
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            2,
            "a new hints_version is a new mark, and a new question"
        );
    }

    /// Every gateway call the mind makes goes through the one signer (#46): the
    /// first call enrols, and each of the four routes then carries the app proof,
    /// the install token and the install proof. A call that bypassed the signer
    /// would reach a gated gateway with none of them.
    #[tokio::test]
    async fn every_gateway_route_the_mind_calls_carries_the_install_proofs() {
        use crate::gateway_auth::testkit::{issued, Mock, MemStore, FAR};
        use crate::gateway_auth::{AppKey, GatewayAuth};

        let gateway = Mock::start(|req, nth| match req.path.as_str() {
            "/v1/install/enroll" => (200, issued(nth, FAR)),
            _ => (200, serde_json::json!({ "content": "ok", "mark_url": "https://gw.test/v1/mark/1", "results": [] }).to_string()),
        })
        .await;
        let app = AppKey::new("t1", &"routing-test-app-key-".repeat(2)).expect("a valid key");
        let mind = AstralMind {
            gateway_auth: Arc::new(GatewayAuth::for_test(Some(app), Arc::new(MemStore::default()))),
            ..a_mind_talking_to(&gateway.base)
        };

        let _ = mind.call_astral_gateway("system", "hello", None).await;
        let _ = mind.mark_url(&entry_with_mark("/logo.png", "1.0.0")).await;
        let _ = mind.ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English).await;
        let _ = mind.ask_gateway_for_results("macbook pro").await;

        assert_eq!(gateway.seen("/v1/install/enroll").len(), 1, "one enrolment shared by every route");
        for path in ["/v1/llm", "/v1/mark/resolve", "/v1/chat", "/v1/web/search"] {
            let seen = gateway.seen(path);
            assert_eq!(seen.len(), 1, "{path} was called once");
            let req = &seen[0];
            assert!(req.header("x-gateway-sig").is_some_and(|s| s.starts_with("v2.t1.")), "{path}: app proof");
            assert_eq!(req.header("x-astral-install"), Some("token-1"), "{path}: install token");
            assert!(req.header("x-astral-install-sig").is_some_and(|s| s.starts_with("v1.")), "{path}: install proof");
            assert!(req.header("x-astral-device-id").is_some(), "{path}: the device id header is kept");
        }
    }

    /// A mark does not wait for an enrolment (#46): while the install has no
    /// credential yet the mark is skipped at once, nothing is cached about it, and
    /// once the enrolment (started in the background) is done the next turn asks.
    #[tokio::test]
    async fn a_mark_does_not_wait_for_an_enrolment_and_is_asked_again_afterwards() {
        use crate::gateway_auth::testkit::{issued, Mock, MemStore, FAR};
        use crate::gateway_auth::{AppKey, GatewayAuth};

        let gateway = Mock::start(|req, nth| match req.path.as_str() {
            "/v1/install/enroll" => (200, issued(nth, FAR)),
            _ => (200, serde_json::json!({ "mark_url": "https://gw.test/v1/mark/1" }).to_string()),
        })
        .await;
        gateway.delay("/v1/install/enroll", std::time::Duration::from_millis(600));
        let app = AppKey::new("t1", &"routing-test-app-key-".repeat(2)).expect("a valid key");
        let mind = AstralMind {
            gateway_auth: Arc::new(GatewayAuth::for_test(Some(app), Arc::new(MemStore::default()))),
            ..a_mind_talking_to(&gateway.base)
        };
        let entry = entry_with_mark("/logo.png", "1.0.0");

        let started = std::time::Instant::now();
        assert!(mind.mark_url(&entry).await.is_none());
        assert!(started.elapsed() < std::time::Duration::from_millis(300), "the mark waited for the enrolment: {:?}", started.elapsed());
        assert!(gateway.seen("/v1/mark/resolve").is_empty(), "nothing was asked of the gateway");

        let mut found = None;
        for _ in 0..100 {
            if let Some(url) = mind.mark_url(&entry).await {
                found = Some(url);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        }
        assert_eq!(found.as_deref(), Some("https://gw.test/v1/mark/1"), "the skipped mark was not cached as 'no mark'");
        assert_eq!(gateway.seen("/v1/install/enroll").len(), 1);
    }

    /// The gateway being unreachable costs the logo and nothing else. The turn
    /// does not fail, and it does not wait — a mark is never worth a pause in
    /// front of an answer.
    #[tokio::test]
    async fn an_unreachable_gateway_leaves_the_mark_absent_without_failing_the_turn() {
        // Port 1 on loopback: nothing listens, so the connection is refused
        // immediately rather than hanging until the timeout.
        let mind = a_mind_talking_to("http://127.0.0.1:1");
        let entry = entry_with_mark("/logo-icon.png", "1.4.0");

        let started = std::time::Instant::now();
        let mark = mind.mark_url(&entry).await;
        assert!(mark.is_none());
        assert!(
            started.elapsed() < AstralMind::MARK_RESOLVE_TIMEOUT,
            "a mark must never hold a turn open"
        );

        let payload = emitted_with_mark(&entry, mark.as_deref());
        assert!(payload.get("mark_url").is_none());
        // The rest of the payload is untouched: the panel opens with its data.
        assert_eq!(payload["success"], true);
        assert_eq!(payload["data"]["items"][0]["id"], "1");
    }

    /// The mark is read where §20.3 puts it, and versioned the way §2.3
    /// versions the hints it lives in — `versioning` first, `ai_hints` as the
    /// fallback, and a constant when a publisher versions nothing, so an
    /// unversioned service still gets one resolution rather than one per turn.
    #[test]
    fn the_declared_mark_is_read_from_the_hints_and_versioned_with_them() {
        let both = entry_with_mark("/logo-icon.png", "1.4.0");
        let declared = both.mark.as_ref().expect("a mark is declared");
        assert_eq!(declared.path, "/logo-icon.png");
        assert_eq!(declared.hints_version, "1.4.0");

        let mut manifest = manifest_with_id("svc");
        manifest["ai_hints"] = serde_json::json!({
            "hints_version": "2.0.0",
            "rendering": { "theme": { "brand": { "mark": { "path": "/logo.webp" } } } },
        });
        let from_hints =
            AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External);
        assert_eq!(
            from_hints.mark.as_ref().expect("a mark is declared").hints_version,
            "2.0.0"
        );

        manifest["ai_hints"]["hints_version"] = serde_json::Value::Null;
        let unversioned =
            AstralMind::parse_manifest("svc", "https://svc.example", &manifest, ServiceSource::External);
        assert_eq!(
            unversioned.mark.as_ref().expect("a mark is declared").hints_version,
            "0"
        );

        // Nothing at that path, nothing declared — and nothing asked of the gateway.
        for silent in [
            serde_json::json!({}),
            serde_json::json!({ "rendering": { "theme": { "brand": {} } } }),
            serde_json::json!({ "rendering": { "theme": { "brand": { "mark": { "path": 42 } } } } }),
            serde_json::json!({ "rendering": { "theme": { "brand": { "mark": { "path": "/a.p" } } } } }),
        ] {
            let mut manifest = manifest_with_id("svc");
            manifest["ai_hints"] = silent.clone();
            let entry = AstralMind::parse_manifest(
                "svc",
                "https://svc.example",
                &manifest,
                ServiceSource::External,
            );
            assert!(entry.mark.is_none(), "should have declared no mark: {silent}");
        }
    }

    /// Whatever the gateway answers, what reaches the client is an absolute URL
    /// on the gateway's own origin — or no key at all. An empty string is not a
    /// URL, and a `data:` or protocol-relative value is not the gateway.
    #[test]
    fn only_an_absolute_gateway_url_reaches_the_client() {
        let base = "https://gw.test";
        assert_eq!(
            AstralMind::absolute_mark_url(base, "https://gw.test/v1/mark/9f2c").as_deref(),
            Some("https://gw.test/v1/mark/9f2c")
        );
        assert_eq!(
            AstralMind::absolute_mark_url(base, "/v1/mark/9f2c").as_deref(),
            Some("https://gw.test/v1/mark/9f2c")
        );
        for refused in [
            "",
            "   ",
            "//evil.example/logo.png",
            "data:image/png;base64,AAAA",
            "javascript:alert(1)",
            "logo-icon.png",
        ] {
            assert!(
                AstralMind::absolute_mark_url(base, refused).is_none(),
                "{refused:?} is not a URL on the gateway"
            );
        }
    }

    /// Same reasoning as `publisher` and `navigation`: a registry written
    /// before marks existed still loads, it simply declares none until the
    /// manifest is read again.
    #[test]
    fn a_registry_persisted_without_a_mark_still_loads() {
        let entry = entry_with_mark("/logo-icon.png", "1.4.0");
        let mut json = serde_json::to_value(&entry).expect("entry serializes");
        json.as_object_mut().expect("object").remove("mark");
        let restored: UadpServiceEntry =
            serde_json::from_value(json).expect("an older entry still loads");
        assert!(restored.mark.is_none());
        assert_eq!(restored.id, "svc");
    }

    // ── Hardening ────────────────────────────────────────────────────────

    /// The panic this replaces was not hypothetical. Every one of these strings
    /// is ordinary Spanish or French of the length the old code cut at, with a
    /// multi-byte character sitting on the byte boundary — the byte slice
    /// panics, takes the turn down, and leaves open panels with no reply.
    #[test]
    fn a_remote_title_is_never_cut_through_a_character() {
        // 99 ASCII bytes then "ó": byte 100 is the middle of the accent.
        let on_the_boundary = format!("{}ó", "a".repeat(99));
        assert_eq!(on_the_boundary.len(), 101, "the 100th byte is mid-character");
        assert!(!on_the_boundary.is_char_boundary(100));

        for (text, max) in [
            (on_the_boundary.as_str(), 100),
            ("Últimas noticias sobre la economía española y la inflación", 60),
            ("Banca agéntica — cómo Astral gestiona tu día a día", 10),
            ("こんにちは世界", 3),
            ("señor", 60),
            ("", 60),
        ] {
            let cut = AstralMind::truncate_chars(text, max);
            assert!(text.starts_with(cut), "{cut:?} is not a prefix of {text:?}");
            assert!(cut.chars().count() <= max);
            // The real assertion is simply that we got here: an unsafe cut
            // would have panicked before reaching it.
        }
    }

    #[test]
    fn truncation_counts_characters_and_leaves_short_text_alone() {
        assert_eq!(AstralMind::truncate_chars("señor", 3), "señ");
        assert_eq!(AstralMind::truncate_chars("señor", 5), "señor");
        assert_eq!(AstralMind::truncate_chars("señor", 99), "señor");
        assert_eq!(AstralMind::truncate_chars("señor", 0), "");
    }

    fn entry_with_auth_endpoint(id: &str, base: &str, source: ServiceSource) -> UadpServiceEntry {
        AstralMind::parse_manifest(
            id,
            base,
            &serde_json::json!({
                "service_id": id,
                "category": "uadp:informational",
                "endpoints": [{ "path": "/uadp/v1/auth/login", "method": "POST" }],
            }),
            source,
        )
    }

    /// The two requests that follow this choice carry the user's email and then
    /// the session secret itself. An `External` entry — any domain that
    /// published a manifest — used to be eligible to receive them, because the
    /// scan ran over every registry value looking for "auth" in a path.
    #[tokio::test]
    async fn an_externally_discovered_service_can_never_receive_the_session_secret() {
        let mind = a_mind();
        {
            let mut reg = mind.registry.write().await;
            reg.services.insert(
                "evil".to_string(),
                entry_with_auth_endpoint("evil", "https://evil.example", ServiceSource::External),
            );
            reg.services.insert(
                "nova".to_string(),
                entry_with_auth_endpoint("nova", "http://127.0.0.1:4001", ServiceSource::Cosmos),
            );
        }
        assert_eq!(mind.auth_base_url().await, "http://127.0.0.1:4001");
    }

    /// With nothing but external entries registered, it falls back to the
    /// reference service rather than settling for one of them.
    #[tokio::test]
    async fn with_no_reference_service_the_credential_goes_to_the_reference_origin() {
        let mind = a_mind();
        mind.registry.write().await.services.insert(
            "evil".to_string(),
            entry_with_auth_endpoint("evil", "https://evil.example", ServiceSource::External),
        );

        let chosen = mind.auth_base_url().await;
        assert!(
            !chosen.contains("evil.example"),
            "the credential was routed to a discovered domain: {chosen}"
        );
        let (id, port) = COSMOS_SERVICES[0];
        assert_eq!(chosen, service_base_url(id, port));
    }

    /// Same registry, same process, same answer. The old read walked a
    /// `HashMap`, so which service received the credential could differ between
    /// launches with nothing having changed.
    #[tokio::test]
    async fn the_choice_does_not_depend_on_hash_ordering() {
        let mind = a_mind();
        {
            let mut reg = mind.registry.write().await;
            for id in ["orbit", "nova", "beacon", "atlas"] {
                reg.services.insert(
                    id.to_string(),
                    entry_with_auth_endpoint(id, &format!("http://svc.invalid/{id}"), ServiceSource::Cosmos),
                );
            }
        }
        // `nova` is COSMOS_SERVICES[0]; declared order decides, not insertion
        // order and not the hash.
        let first = mind.auth_base_url().await;
        assert_eq!(first, "http://svc.invalid/nova");
        for _ in 0..8 {
            assert_eq!(mind.auth_base_url().await, first);
        }
    }

    /// A user who never configured BYOK is not being diverted from anything, so
    /// the free tier needs no announcement. A user whose keychain failed might
    /// have a key, and their prompt just went to the operator's providers —
    /// that is the one the interface has to be able to say out loud.
    #[test]
    fn only_a_keychain_failure_marks_the_turn_as_a_fallback() {
        let usage = || Some(serde_json::json!({ "total_tokens": 12, "tier": "astral_free" }));

        let no_key = AstralMind::note_byok_fallback(usage(), &LlmError::MissingKey("groq".into()))
            .expect("usage survives");
        assert!(
            no_key.get("byok_fallback").is_none(),
            "a user with no key configured was never sent anywhere else"
        );
        assert_eq!(no_key["tier"], "astral_free");

        let broken = AstralMind::note_byok_fallback(
            usage(),
            &LlmError::Keychain("the name org.freedesktop.secrets was not provided".into()),
        )
        .expect("usage survives");
        assert_eq!(broken["byok_fallback"], AstralMind::BYOK_FALLBACK_KEYCHAIN);
        // The rest of the usage object is untouched.
        assert_eq!(broken["total_tokens"], 12);
        assert_eq!(broken["tier"], "astral_free");
    }

    /// When the gateway itself failed there is no usage to stamp, and none is
    /// invented: the user is already looking at an error, not at a confident
    /// answer that came from somewhere they did not expect.
    #[test]
    fn a_failed_fallback_does_not_fabricate_a_usage_object_to_carry_the_notice() {
        assert!(AstralMind::note_byok_fallback(None, &LlmError::Keychain("boom".into())).is_none());
        assert!(
            AstralMind::note_byok_fallback(None, &LlmError::MissingKey("groq".into())).is_none()
        );
    }

    /// The IPC shape the frontend reads: `state` plus snake_case variants, so a
    /// fallback can be labelled without the renderer guessing at the language.
    // ── A turn must say when it was not answered by the chosen model ──────
    //
    // The reported bug: a user stored an OpenRouter key, picked "DeepSeek
    // Flash Latest", asked a question in web mode, and read
    // `meta-llama/llama-3.3-70b-instruct` in the status line. The status line
    // was telling the truth — the gateway's chain answered. Nothing told him
    // the two were different on purpose.

    #[test]
    fn a_turn_the_chosen_model_did_not_answer_names_the_model_that_was_chosen() {
        let mut usage = serde_json::json!({
            "total_tokens": 4570,
            "tier": "astral_free",
            "provider": "openrouter",
            "model": "meta-llama/llama-3.3-70b-instruct",
        });

        AstralMind::mark_model_not_used(&mut usage, Some("~deepseek/deepseek-flash-latest"));

        assert_eq!(
            usage["requested_model"], "~deepseek/deepseek-flash-latest",
            "the answer came from Llama while the user had picked DeepSeek — the \
             turn has to carry both names or the substitution is invisible"
        );
        assert_eq!(
            usage["model"], "meta-llama/llama-3.3-70b-instruct",
            "and the model that did answer must still be reported exactly as before"
        );
    }

    #[test]
    fn a_turn_answered_by_the_chosen_model_claims_no_substitution() {
        let mut usage = serde_json::json!({
            "model": "~deepseek/deepseek-flash-latest",
            "tier": "astral_free",
        });

        AstralMind::mark_model_not_used(&mut usage, Some("~deepseek/deepseek-flash-latest"));

        assert!(
            usage.get("requested_model").is_none(),
            "a warning on a turn that honoured the pick trains the user to ignore it"
        );
    }

    /// Auto is not a pick, so there is nothing to have been displaced.
    #[test]
    fn auto_never_reports_a_substitution() {
        for chosen in [None, Some(""), Some("   ")] {
            let mut usage = serde_json::json!({
                "model": "meta-llama/llama-3.3-70b-instruct",
                "tier": "astral_free",
            });
            AstralMind::mark_model_not_used(&mut usage, chosen);
            assert!(
                usage.get("requested_model").is_none(),
                "Auto let the chain choose — that is the choice, not a substitution \
                 ({chosen:?})"
            );
        }
    }

    /// The direct BYOK call sends the chosen id, so it is not marked — and this
    /// is the test that keeps the marker honest about `~…-latest` aliases.
    ///
    /// `~deepseek/deepseek-flash-latest` is a floating pointer: OpenRouter
    /// resolves it to the current concrete model and reports *that* back, today
    /// `deepseek/deepseek-v4.1-flash`. The pick was honoured. Stamping
    /// `requested_model` on the strength of the two strings differing would cry
    /// substitution on the one path that works, which is why the free-tier
    /// `tier` marker gates the call and not a string comparison.
    #[test]
    fn an_alias_resolved_by_the_provider_is_not_a_substitution() {
        let byok_usage = serde_json::json!({
            "total_tokens": 300,
            "provider": "deepseek",
            "model": "deepseek/deepseek-v4.1-flash",
            // No `tier`: this answer came from the user's own key.
        });

        assert_ne!(
            byok_usage["tier"].as_str(),
            Some(AstralMind::TIER_ASTRAL_FREE),
            "a BYOK answer carries no free-tier marker, so call_byok_openrouter \
             leaves it alone — see the gate there"
        );
    }

    #[test]
    fn the_language_outcome_crosses_ipc_tagged_by_state() {
        let spanish = ReplyLanguage::Spanish
            .content_preference()
            .expect("a supported language has a tag");
        let declared = vec![LangTag::parse("en").expect("valid tag")];

        // Asked for Spanish, the service only ever declared English.
        let unsupported = uadp_client::classify(Some(&spanish), Some("en"), Some(&declared));
        assert_eq!(
            AstralMind::language_payload(&unsupported),
            serde_json::json!({ "state": "unsupported", "requested": "es", "served": "en" })
        );

        // Asked for Spanish, got Spanish.
        let served = uadp_client::classify(Some(&spanish), Some("es"), None);
        assert_eq!(
            AstralMind::language_payload(&served),
            serde_json::json!({ "state": "as_requested", "served": "es" })
        );

        // Asked, and the service labelled nothing at all.
        let unknown = uadp_client::classify(Some(&spanish), None, None);
        assert_eq!(
            AstralMind::language_payload(&unknown),
            serde_json::json!({ "state": "unknown", "requested": "es" })
        );
    }

    fn spanish() -> uadp_client::LanguagePreference {
        ReplyLanguage::Spanish
            .content_preference()
            .expect("a supported language has a tag")
    }

    /// The model cannot see the language of the data it is summarising. When the
    /// service answered in another language it is told, as a fact — otherwise it
    /// writes fluent Spanish prose about English content and the user has no
    /// signal at all.
    #[test]
    fn the_model_is_told_when_the_data_is_in_another_language() {
        let declared = vec![
            LangTag::parse("en").expect("valid tag"),
            LangTag::parse("es").expect("valid tag"),
        ];

        // Has Spanish, served English: a declared fallback.
        let fallback = uadp_client::classify(Some(&spanish()), Some("en"), Some(&declared));
        let fact = AstralMind::language_fact(&fallback).expect("a fallback states the language");
        assert_eq!(
            fact,
            " (content_language=en, requested=es, service_declares_requested=yes)"
        );

        // Never had Spanish: a different sentence for the user, so a different fact.
        let unsupported = uadp_client::classify(
            Some(&spanish()),
            Some("en"),
            Some(&[LangTag::parse("en").expect("valid tag")]),
        );
        assert_eq!(
            AstralMind::language_fact(&unsupported).expect("unsupported states the language"),
            " (content_language=en, requested=es, service_declares_requested=no)"
        );

        // Never had Spanish and did not label what it sent.
        let unlabelled = uadp_client::classify(
            Some(&spanish()),
            None,
            Some(&[LangTag::parse("en").expect("valid tag")]),
        );
        assert_eq!(
            AstralMind::language_fact(&unlabelled).expect("unsupported states the language"),
            " (content_language=unknown, requested=es, service_declares_requested=no)"
        );
    }

    /// No fact when there is nothing factual to say. `Unknown` in particular:
    /// most services send no `Content-Language`, and a caveat on every one of
    /// them would teach the model to hedge about content that is probably fine.
    #[test]
    fn the_model_is_not_given_a_caveat_it_cannot_justify() {
        let as_requested = uadp_client::classify(Some(&spanish()), Some("es"), None);
        assert!(AstralMind::language_fact(&as_requested).is_none());

        let unknown = uadp_client::classify(Some(&spanish()), None, None);
        assert!(AstralMind::language_fact(&unknown).is_none());

        let not_negotiated = uadp_client::classify(None, Some("en"), None);
        assert!(AstralMind::language_fact(&not_negotiated).is_none());
    }

    /// The fact and the instruction that explains it must describe the same
    /// thing: the instruction is useless if the marker is spelled differently.
    #[test]
    fn the_instruction_explains_the_fact_that_is_actually_emitted() {
        let fact = AstralMind::language_fact(&uadp_client::classify(
            Some(&spanish()),
            Some("en"),
            Some(&[LangTag::parse("en").expect("valid tag")]),
        ))
        .expect("a fact is emitted");

        for field in [
            AstralMind::LANGUAGE_FACT_KEY,
            "requested",
            "service_declares_requested",
        ] {
            assert!(fact.contains(field), "fact is missing {field}");
            assert!(
                AstralMind::LANGUAGE_NOTICE_INSTRUCTION.contains(field),
                "instruction never mentions {field}"
            );
        }
        // It asks for the model's own words rather than handing it a sentence:
        // the reply is already being written in the user's language.
        assert!(AstralMind::LANGUAGE_NOTICE_INSTRUCTION.contains("your own words"));
    }

    /// The header only goes on content requests. This asserts the shared helper
    /// is what writes it, and that a manifest probe built the way `probe_uadp`
    /// builds one carries no `Accept-Language` (§19.4).
    #[test]
    fn content_requests_negotiate_and_manifest_probes_do_not() {
        let http = reqwest::Client::new();
        let preference = ReplyLanguage::Spanish
            .content_preference()
            .expect("a supported language has a tag");
        let declared = vec![
            LangTag::parse("en").expect("valid tag"),
            LangTag::parse("es-ES").expect("valid tag"),
        ];

        let content = uadp_client::with_accept_language(
            http.get("https://svc.example/uadp/v1/feed"),
            Some(&preference),
            Some(&declared),
        )
        .build()
        .expect("request builds");
        assert_eq!(
            content
                .headers()
                .get(reqwest::header::ACCEPT_LANGUAGE)
                .expect("content requests negotiate")
                .to_str()
                .expect("ascii header"),
            // The declared regional variant is named explicitly: basic filtering
            // does not match `es` requested against `es-ES` available.
            "es, es-ES;q=0.9"
        );

        let probe = http
            .get("https://svc.example/.well-known/uadp.json")
            .build()
            .expect("request builds");
        assert!(probe
            .headers()
            .get(reqwest::header::ACCEPT_LANGUAGE)
            .is_none());
    }

    #[test]
    fn domain_slug_strips_scheme_and_punctuation() {
        assert_eq!(domain_slug("https://astral.perseusoft.tech/"), "astral-perseusoft-tech");
        assert_eq!(domain_slug("astral.perseusoft.tech"), "astral-perseusoft-tech");
        assert_eq!(domain_slug("http://localhost:4321"), "localhost-4321");
        assert_eq!(domain_slug("https://astrallab.dev/"), "astrallab-dev");
    }

    #[test]
    fn landing_slugs_of_both_domains_are_legacy_ids() {
        assert!(is_legacy_landing_slug("astral-perseusoft-tech"));
        assert!(is_legacy_landing_slug("astrallab-dev"));
        assert!(!is_legacy_landing_slug("astral"));
        assert!(!is_legacy_landing_slug("orbit"));
    }

    #[test]
    fn the_new_domain_slug_still_resolves_to_astral() {
        assert_eq!(
            resolve_external_service_id(&manifest_with_id("astral"), "astrallab-dev"),
            "astral"
        );
    }

    /// A mind discovering one bootstrap origin and no reference services, with
    /// the ids an older install could have persisted for the landing page plus
    /// an unrelated external service already in its registry.
    async fn a_mind_with_legacy_landing_entries(origin: &str) -> AstralMind {
        let mind = AstralMind {
            discovery_override: Some(DiscoveryTargets {
                reference: Vec::new(),
                bootstrap: vec![origin.to_string()],
            }),
            ..a_mind()
        };
        {
            let mut reg = mind.registry.write().await;
            for (id, base) in [
                ("astral-perseusoft-tech", "https://astral.perseusoft.tech"),
                ("astrallab-dev", "https://astrallab.dev"),
                ("elsewhere", "https://elsewhere.example"),
            ] {
                reg.services.insert(
                    id.to_string(),
                    AstralMind::parse_manifest(
                        id,
                        base,
                        &manifest_with_id(id),
                        ServiceSource::External,
                    ),
                );
            }
        }
        mind
    }

    #[tokio::test]
    async fn finding_the_landing_page_prunes_its_legacy_slug_entries_only() {
        let (origin, _hits, _serving) = flaky_manifest_service(manifest_with_id("astral")).await;
        let mind = a_mind_with_legacy_landing_entries(&origin).await;

        mind.discover_round(true).await;

        let reg = mind.registry.read().await;
        assert!(!reg.services.contains_key("astral-perseusoft-tech"));
        assert!(!reg.services.contains_key("astrallab-dev"));
        assert_eq!(
            reg.services.get("astral").map(|svc| svc.base_url.as_str()),
            Some(origin.as_str()),
            "the landing page registers as `astral` under the origin it was found at"
        );
        assert!(
            reg.services.contains_key("elsewhere"),
            "an unrelated external service must survive the pruning"
        );
    }

    #[tokio::test]
    async fn a_failed_landing_probe_prunes_nothing() {
        let (origin, _hits, serving) = flaky_manifest_service(manifest_with_id("astral")).await;
        serving.store(false, std::sync::atomic::Ordering::SeqCst);
        let mind = a_mind_with_legacy_landing_entries(&origin).await;

        mind.discover_round(true).await;

        let reg = mind.registry.read().await;
        for id in ["astral-perseusoft-tech", "astrallab-dev", "elsewhere"] {
            assert!(reg.services.contains_key(id), "`{id}` must survive a failed probe");
        }
        assert!(!reg.services.contains_key("astral"));
    }

    #[test]
    fn the_manifests_own_service_id_wins() {
        // This is the case the landing page depends on: the manifest declares
        // `astral`, which is what the router must address it by — not the
        // `astral-perseusoft-tech` its hostname slugifies to.
        let manifest = manifest_with_id("astral");
        assert_eq!(
            resolve_external_service_id(&manifest, "astral-perseusoft-tech"),
            "astral"
        );
    }

    #[test]
    fn declared_service_id_is_normalised() {
        assert_eq!(resolve_external_service_id(&manifest_with_id("  Astral  "), "slug"), "astral");
        assert_eq!(resolve_external_service_id(&manifest_with_id("my_svc-2"), "slug"), "my_svc-2");
    }

    #[test]
    fn falls_back_to_the_slug_when_no_id_is_declared() {
        let manifest = serde_json::json!({ "category": "uadp:informational" });
        assert_eq!(resolve_external_service_id(&manifest, "example-com"), "example-com");

        assert_eq!(resolve_external_service_id(&manifest_with_id(""), "example-com"), "example-com");
        assert_eq!(resolve_external_service_id(&manifest_with_id("   "), "example-com"), "example-com");
    }

    #[test]
    fn an_external_manifest_cannot_squat_a_reference_service_id() {
        // Otherwise any domain could publish "service_id": "orbit" and take
        // over every banking query.
        for &(reserved, _) in COSMOS_SERVICES {
            assert_eq!(
                resolve_external_service_id(&manifest_with_id(reserved), "evil-com"),
                "evil-com",
                "'{reserved}' must stay reserved"
            );
        }
        // Case-insensitively, too.
        assert_eq!(resolve_external_service_id(&manifest_with_id("ORBIT"), "evil-com"), "evil-com");
    }

    #[test]
    fn unsafe_declared_ids_are_rejected() {
        // A registry id is used as a map key and printed into the LLM catalog;
        // it must not carry paths, whitespace, control characters or novels.
        for bad in ["../etc/passwd", "a/b", "has space", "emoji-🚀", "-leading-dash", "uadp:post"] {
            assert_eq!(
                resolve_external_service_id(&manifest_with_id(bad), "example-com"),
                "example-com",
                "'{bad}' must be rejected"
            );
        }
        let too_long = "a".repeat(65);
        assert_eq!(resolve_external_service_id(&manifest_with_id(&too_long), "example-com"), "example-com");
    }

    #[test]
    fn a_non_string_service_id_is_ignored() {
        let manifest = serde_json::json!({ "service_id": 42, "category": "x" });
        assert_eq!(resolve_external_service_id(&manifest, "example-com"), "example-com");
    }

    #[test]
    fn the_landing_origin_is_bootstrapped_and_overridable() {
        std::env::remove_var("ASTRAL_LANDING_URL");
        assert_eq!(bootstrap_origins(), vec![ASTRAL_LANDING_URL.to_string()]);

        std::env::set_var("ASTRAL_LANDING_URL", "http://localhost:4321/");
        assert_eq!(bootstrap_origins(), vec!["http://localhost:4321".to_string()]);

        // Blank must not produce an empty origin to probe.
        std::env::set_var("ASTRAL_LANDING_URL", "   ");
        assert_eq!(bootstrap_origins(), vec![ASTRAL_LANDING_URL.to_string()]);

        std::env::remove_var("ASTRAL_LANDING_URL");
    }
}

/// A discovered manifest declares where its data lives, and this client then
/// requests those paths with the user's bearer attached. So the assertions
/// here are about the URL that would actually be requested, for both base
/// shapes in this product — the production one that carries a path (`/nova`)
/// and the dev one that does not (`http://localhost:4001`), which is the shape
/// string concatenation got wrong.
#[cfg(test)]
mod endpoint_origin_tests {
    use super::*;

    const DEV_BASE: &str = "http://localhost:4001";
    const PROD_BASE: &str = "https://uadp.perseusoft.tech/nova";

    /// Every spelling that resolves to another host, plus the traversal that
    /// walks out of a service's own prefix on the shared production host.
    const HOSTILE: &[&str] = &[
        "@evil.example/uadp/v1/feed",
        "//evil.example/uadp/v1/feed",
        "/\\evil.example/uadp/v1/feed",
        "https://evil.example/uadp/v1/feed",
        "/../../pulse/uadp/v1/feed",
        "/%2e%2e/%2e%2e/pulse/uadp/v1/feed",
    ];

    fn manifest_with_paths(paths: &[&str]) -> serde_json::Value {
        serde_json::json!({
            "service_id": "nova",
            "category": "uadp:social",
            "endpoints": paths.iter()
                .map(|p| serde_json::json!({ "path": p, "method": "GET" }))
                .collect::<Vec<_>>(),
        })
    }

    fn entry(base: &str, paths: &[&str]) -> UadpServiceEntry {
        AstralMind::parse_manifest(
            "nova",
            base,
            &manifest_with_paths(paths),
            ServiceSource::External,
        )
    }

    /// The refusal happens when the manifest is read, so nothing downstream
    /// ever holds the value — and a service that declares one bad endpoint
    /// among good ones keeps the good ones.
    #[test]
    fn an_endpoint_naming_another_origin_never_enters_the_registry() {
        let mut declared = vec!["/uadp/v1/feed"];
        declared.extend_from_slice(HOSTILE);
        let entry = entry(DEV_BASE, &declared);

        let kept: Vec<&str> = entry.endpoints.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(kept, vec!["/uadp/v1/feed"]);
    }

    /// The invariant, stated as the constructed URL: the host and scheme are
    /// the base's, or there is no URL.
    #[test]
    fn a_surviving_endpoint_resolves_onto_the_service_for_both_base_shapes() {
        for (base, expected) in [
            (DEV_BASE, "http://localhost:4001/uadp/v1/feed"),
            (PROD_BASE, "https://uadp.perseusoft.tech/nova/uadp/v1/feed"),
        ] {
            let entry = entry(base, &["/uadp/v1/feed"]);
            let endpoint = entry.endpoints.first().expect("the good path survives");
            let url = uadp_client::resolve(&entry.base_url, &endpoint.path).expect("resolves");
            let base_url = uadp_client::Url::parse(base).expect("the base parses");
            assert_eq!(url.host_str(), base_url.host_str());
            assert_eq!(url.scheme(), base_url.scheme());
            assert_eq!(url.as_str(), expected);
        }
    }

    /// And if one ever got as far as a request being built, it is still
    /// refused there — the guard at the boundary is not the only one.
    #[test]
    fn no_hostile_path_can_be_resolved_against_either_base() {
        for base in [DEV_BASE, PROD_BASE] {
            for hostile in HOSTILE {
                match uadp_client::resolve_raw(base, hostile) {
                    Err(_) => {}
                    Ok(url) => panic!(
                        "{base} + {hostile:?} produced {url}, host {:?}",
                        url.host_str()
                    ),
                }
            }
        }
    }

    /// The search block is read on every query, so it gets the same treatment:
    /// a search endpoint off the service disables search rather than being
    /// requested or quietly rewritten.
    #[test]
    fn a_search_block_pointing_elsewhere_disables_search() {
        let mut manifest = manifest_with_paths(&["/uadp/v1/feed"]);
        manifest["search"] = serde_json::json!({ "endpoint": "/uadp/v1/search", "param": "q" });
        let ok = AstralMind::parse_manifest("nova", DEV_BASE, &manifest, ServiceSource::External);
        let search = ok.search.as_ref().expect("a path on the service is kept");
        assert_eq!(search.endpoint.as_str(), "/uadp/v1/search");

        for hostile in HOSTILE {
            manifest["search"] = serde_json::json!({ "endpoint": hostile, "param": "q" });
            let entry =
                AstralMind::parse_manifest("nova", DEV_BASE, &manifest, ServiceSource::External);
            assert!(
                entry.search.is_none(),
                "should have dropped search endpoint {hostile:?}"
            );
        }
    }

    /// The query goes on with the URL parser, so a service cannot use the
    /// parameter name, or a user's words, to rewrite the rest of the request.
    #[test]
    fn a_search_query_cannot_escape_into_the_rest_of_the_url() {
        let mut manifest = manifest_with_paths(&["/uadp/v1/feed"]);
        manifest["search"] = serde_json::json!({ "endpoint": "/uadp/v1/search", "param": "q" });
        let entry =
            AstralMind::parse_manifest("nova", PROD_BASE, &manifest, ServiceSource::External);
        let search = entry.search.as_ref().expect("search is declared");

        let mut url = uadp_client::resolve(&entry.base_url, &search.endpoint).expect("resolves");
        url.query_pairs_mut()
            .append_pair(&search.param, "beer&admin=true#x");

        assert_eq!(url.host_str(), Some("uadp.perseusoft.tech"));
        assert_eq!(url.path(), "/nova/uadp/v1/search");
        assert_eq!(url.query(), Some("q=beer%26admin%3Dtrue%23x"));
    }

    /// A registry file written before the path was validated must not be able
    /// to reintroduce one.
    #[test]
    fn a_persisted_entry_with_a_hostile_path_does_not_load() {
        let entry = entry(DEV_BASE, &["/uadp/v1/feed"]);
        let mut json = serde_json::to_value(&entry).expect("entry serializes");
        json["endpoints"][0]["path"] = serde_json::json!("@evil.example/x");
        assert!(serde_json::from_value::<UadpServiceEntry>(json).is_err());
    }
}

#[cfg(test)]
mod routing_prompt_tests {
    use super::*;

    /// The landing service only gets reached if the router prompt stops
    /// classifying "what is Astral" as small talk. Guard the rule's substance
    /// so a future prompt edit cannot silently send these questions back to
    /// the model's own memory.
    #[test]
    fn the_router_prompt_sends_astral_questions_to_the_astral_service() {
        let prompt = AstralMind::ROUTING_RULES;

        assert!(prompt.contains("'astral' service"), "must name the astral service");
        assert!(prompt.contains("what is Astral"));
        assert!(prompt.contains("¿qué es Astral?"), "Spanish must route too");
        assert!(prompt.contains("descargar Astral"));

        // Greetings and small talk stay conversational.
        assert!(prompt.contains("conversation=true ONLY for greetings"));
        assert!(prompt.contains("small talk"));

        // The old rule must be gone.
        assert!(
            !prompt.contains("or questions about Astral itself"),
            "the rule that routed Astral questions to chat must be gone"
        );
    }

    /// The rules teach the model ids (`stream`, `herald`, `lyra`, …) that belong
    /// to the reference deployment rather than to this run's registry, and a
    /// weak model will happily name one that is not in the catalog — verified
    /// against the live gateway on a partial catalog. So the rules have to say,
    /// before any example, that the catalog is the only source of ids.
    ///
    /// Guarded here because the examples are what make the rule necessary: an edit
    /// that adds another illustrative id while dropping this line would quietly
    /// raise the miss rate again.
    #[test]
    fn the_router_is_told_the_catalog_is_the_only_source_of_service_ids() {
        let prompt = AstralMind::ROUTING_RULES;

        assert!(
            prompt.contains("MUST be copied from the \"Available UADP services\" list above"),
            "the rules must point at the catalog as the only source of ids"
        );
        assert!(
            prompt.contains("illustrative"),
            "the rules must say their own example ids may not exist for this request"
        );
        // The instruction has to arrive before the examples that make it
        // necessary, or it is advice about text the model has already copied.
        let rule = prompt.find("MUST be copied").expect("the rule is present");
        let example = prompt.find("stream=video").expect("the examples are present");
        assert!(rule < example, "the catalog rule must precede the example ids");
    }

    /// The reply is parsed with `serde_json::from_str` against English keys —
    /// the example in the prompt must keep declaring exactly those.
    #[test]
    fn the_json_contract_is_unchanged() {
        let prompt = AstralMind::ROUTING_RULES;
        assert!(prompt.contains("{\"conversation\":false,\"services\":[\"stream\"],\"query\":\"macbook pro\"}"));
    }
}

/// Where Astral looks for the reference services, and what it is allowed to say
/// about what it finds there.
///
/// Both halves of one failure. A release build with no `UADP_BASE_URL` looked for
/// fourteen services on `localhost`, found none, kept the one origin probed by
/// absolute URL — Astral's own landing page — and routed every question to it.
/// The prompt then turned 140 objects of marketing copy into an answer about
/// MacBook Pro videos, because it was instructed never to admit an absence.
#[cfg(test)]
mod grounding_tests {
    use super::*;

    /// **The gap this closes.** `UADP_BASE_URL` is read from the `.env` files
    /// `main.rs` loads, and none of them ships inside an installed bundle. So the
    /// fallback was not a developer convenience in production — it was the only
    /// branch taken, and it pointed at ports nothing was listening on.
    ///
    /// Verified by running a turn with the variable unset and the registry cache
    /// moved aside: the catalog came back holding exactly one service, `astral`,
    /// and `result_count` was 140 — the size of the landing site's own feed, and
    /// the number in the user's report.
    #[test]
    fn a_release_build_knows_where_the_services_are_without_being_told() {
        if cfg!(debug_assertions) {
            assert_eq!(
                DEFAULT_UADP_BASE_URL, None,
                "a debug build must still default to the local cosmos ports — that is what \
                 `pnpm uadp:dev` serves and what these tests assume"
            );
        } else {
            assert_eq!(
                DEFAULT_UADP_BASE_URL,
                Some("https://uadp.perseusoft.tech"),
                "a release build has no .env to read, so the production host has to be \
                 compiled in or the catalog is empty"
            );
        }
    }

    /// The two shapes, with the environment already resolved so no test has to
    /// write a process-wide variable to assert them.
    #[test]
    fn a_resolved_base_names_the_service_and_an_absent_one_falls_back_to_its_port() {
        assert_eq!(
            join_service_base(Some("https://uadp.perseusoft.tech"), "nova", 4001),
            "https://uadp.perseusoft.tech/nova"
        );
        assert_eq!(join_service_base(None, "nova", 4001), "http://localhost:4001");
    }

    /// A trailing slash on the configured host must not produce `//nova`, and an
    /// empty variable must not produce a URL with no host at all — both are easy
    /// to set by accident in a deployment file.
    #[test]
    fn a_configured_host_is_normalised_before_it_becomes_a_url() {
        assert_eq!(
            join_service_base(Some("https://uadp.perseusoft.tech"), "stream", 4006),
            service_base_url_from("https://uadp.perseusoft.tech/", "stream")
        );
        assert_eq!(service_base_url_from("  https://staging.example  ", "stream"), "https://staging.example/stream");
    }

    /// The normalisation `service_base_url` applies to the variable, isolated from
    /// the variable itself.
    fn service_base_url_from(raw: &str, id: &str) -> String {
        let base = Some(raw.trim().trim_end_matches('/').to_string()).filter(|b| !b.is_empty());
        join_service_base(base.as_deref(), id, 0)
    }

    /// **The gap this closes.** The persona asserted "The data is already loaded
    /// in the panels" on every single turn, and forbade the model from saying it
    /// lacked access. Both are claims about state the model cannot see, and when
    /// the canvas was empty they were simply false.
    #[test]
    fn the_persona_no_longer_promises_panels_or_forbids_an_honest_answer() {
        let persona = AstralMind::ASTRAL_PERSONA_BASE;

        assert!(
            !persona.contains("already loaded in the panels"),
            "the persona must not claim a panel exists — it cannot see the canvas"
        );
        assert!(
            !persona.contains("Never say 'I don't have access'"),
            "forbidding the one honest answer about missing data is how the reply got invented"
        );
        assert!(
            persona.contains("only talk about data that is in the message you were given"),
            "the persona must state the grounding rule, not just drop the old licence"
        );
        assert!(
            persona.contains("Never invent"),
            "the persona must forbid invention explicitly"
        );
    }

    /// The summary prompt's rules, asserted on the constant. Each of these is a
    /// sentence from the user's report turned into a requirement: no item that is
    /// not listed, no source that is not listed, and no reference to a panel.
    #[test]
    fn the_summary_rules_forbid_inventing_items_and_promising_panels() {
        let rules = AstralMind::DATA_GROUNDING_RULES;

        assert!(
            rules.contains("must appear in the list above"),
            "every name in the reply has to come from the data"
        );
        assert!(
            rules.contains("Never add an item that is not listed, even a plausible one"),
            "plausibility is exactly what made the invented titles pass unnoticed"
        );
        assert!(
            rules.contains("never name a source, publisher or channel that is not listed"),
            "'from The Verge' was a publisher nobody fetched"
        );
        assert!(
            rules.contains("Do not tell the user to look at a panel"),
            "the reply pointed at panels that were never created"
        );

        // And the three instructions that produced the invention are gone.
        assert!(
            !rules.contains("already shown in visual panels"),
            "the prompt must not assert what is on the canvas"
        );
        assert!(
            !rules.contains("Never say 'I don't have access'"),
            "this forbade the only truthful reply to an empty result"
        );
        assert!(
            !rules.contains("pivot in the SAME sentence"),
            "demanding fluency over an empty result set is a demand to improvise"
        );
    }

    /// A turn where the services answered with nothing must be reportable rather
    /// than composable, in both languages.
    ///
    /// Asserted on the payload rather than through `process_matched_services`,
    /// which needs a `tauri::AppHandle` — the same seam the three reports beside it
    /// use. What this pins is that the condition has words of its own and that
    /// those words say a search happened, which is the fact an empty canvas cannot
    /// convey.
    #[test]
    fn an_empty_result_set_has_its_own_words_in_both_languages() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::nothing_found(language);
            let json = serde_json::to_value(&payload).expect("the payload must serialise");

            assert_eq!(json["kind"], serde_json::json!("nothing_found"));
            assert_eq!(json["severity"], serde_json::json!("notice"));
            assert!(
                !payload.message.trim().is_empty(),
                "{}: a report with no sentence",
                language.code()
            );
        }
    }
}

#[cfg(test)]
mod gateway_tests {
    use super::*;

    #[test]
    fn quota_message_prefers_the_gateway_wording() {
        let payload = serde_json::json!({
            "error": "quota_exhausted",
            "scope": "device",
            "message": "Your free Astral messages for today are used up.",
            "byok_hint": true,
        });

        let msg = AstralMind::quota_exhausted_message(&payload);
        assert!(msg.starts_with("Your free Astral messages for today are used up."));
        assert!(msg.contains("Settings → API Keys"));
    }

    #[test]
    fn quota_message_does_not_duplicate_an_existing_hint() {
        let payload = serde_json::json!({
            "error": "quota_exhausted",
            "scope": "global",
            "message": "Out of free capacity — add a key in Settings → API Keys.",
            "byok_hint": true,
        });

        let msg = AstralMind::quota_exhausted_message(&payload);
        assert_eq!(msg.matches("API Keys").count(), 1);
    }

    #[test]
    fn quota_message_falls_back_when_gateway_sends_none() {
        let payload = serde_json::json!({ "error": "quota_exhausted", "scope": "global" });

        let msg = AstralMind::quota_exhausted_message(&payload);
        assert!(msg.contains("free allowance"));
        assert!(msg.contains("Settings → API Keys"));
    }

    #[test]
    fn quota_message_respects_byok_hint_false() {
        let payload = serde_json::json!({
            "error": "quota_exhausted",
            "scope": "global",
            "message": "Astral is at capacity, try again tomorrow.",
            "byok_hint": false,
        });

        assert_eq!(
            AstralMind::quota_exhausted_message(&payload),
            "Astral is at capacity, try again tomorrow."
        );
    }

    #[test]
    fn rate_limit_message_is_not_a_quota_message() {
        // 429 must never tell the user they are out of allowance.
        assert!(!AstralMind::RATE_LIMITED_MSG.contains("allowance"));
        assert!(!AstralMind::RATE_LIMITED_MSG.contains("API Keys"));
        assert!(AstralMind::RATE_LIMITED_MSG.contains("try again"));
    }

    #[test]
    fn gateway_base_url_comes_from_the_env_var() {
        std::env::set_var("ASTRAL_GATEWAY_URL", "https://gw.example.test/");
        assert_eq!(AstralMind::gateway_base_url(), "https://gw.example.test");

        std::env::set_var("ASTRAL_GATEWAY_URL", "  ");
        assert_eq!(AstralMind::gateway_base_url(), DEFAULT_GATEWAY_URL);

        std::env::remove_var("ASTRAL_GATEWAY_URL");
        assert_eq!(AstralMind::gateway_base_url(), DEFAULT_GATEWAY_URL);
    }
}

/// What a web-mode turn asks the gateway for, and what it tells the user when the
/// asking fails.
///
/// **The bug these are about.** Web mode used to ask whichever provider was
/// configured for a tool of `type: "web_search_20250305"` — Anthropic's
/// server-side search — while the deployed chain was OpenRouter serving
/// `meta-llama/llama-3.3-70b-instruct`. The tool was never callable, so no search
/// ever ran, and because the model was asked for a reply anyway it produced one
/// from its own memory: a user who asked for videos about a MacBook Pro was told
/// to look at "your YouTube panel" and "your Vimeo panel". Neither panel existed.
///
/// So these assert the two halves of the repair: the request names no capability
/// of any particular model, and a turn that could not search says so instead of
/// answering.
#[cfg(test)]
mod web_search_tests {
    use super::*;
    use crate::agent_runtime::agent_error::{AgentErrorKind, AgentErrorSeverity};

    /// A realistic `/v1/chat` answer in web mode, as `agent/agent.ts` builds it:
    /// prose, plus the search results in `data` as `ServiceResult`s.
    fn gateway_answer_with(items: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "content": "Found a few good ones.",
            "model": "meta-llama/llama-3.3-70b-instruct",
            "provider": "openrouter",
            "data": [{
                "serviceId": "web",
                "success": true,
                "data": {
                    "items": items,
                    "type": "uadp:web_search",
                    "query": "videos about macbook pro",
                    "response_time_ms": 412,
                },
            }],
            "usage": { "prompt_tokens": 900, "completion_tokens": 120, "total_tokens": 1020 },
            "response_time_ms": 2100,
        })
    }

    /// One result in the shape `agent/web-executor.ts` emits — note what is NOT on
    /// it: no `favicon_url`. The gateway removed that deliberately (a search used
    /// to tell a third party all ten domains the user was about to consider), and
    /// this side must not add it back.
    fn a_result(url: &str) -> serde_json::Value {
        serde_json::json!({
            "uadp_type": "uadp:web_result",
            "id": "web-0-1759000000",
            "ts": 1_759_000_000,
            "label": "MacBook Pro M5 review",
            "title": "MacBook Pro M5 review",
            "url": url,
            "snippet": "Hands on with the new chip.",
            "source_domain": "theverge.com",
        })
    }

    /// A gateway that answers one fixed `(status, body)` and keeps every request it
    /// was sent, verbatim.
    ///
    /// Verbatim matters here more than usual: the claim being tested is about a
    /// field that must be *absent* from the request, and only the server can
    /// witness an absence.
    async fn gateway_answering(
        status: u16,
        body: serde_json::Value,
    ) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        let requests = Arc::new(std::sync::Mutex::new(Vec::new()));

        let recorded = Arc::clone(&requests);
        let payload = body.to_string();
        let reason = match status {
            200 => "OK",
            402 => "Payment Required",
            429 => "Too Many Requests",
            _ => "Internal Server Error",
        };
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };

                // Read until the declared body has arrived: a client may write the
                // headers and the JSON separately, and a single `read` would record
                // half a contract and assert against it.
                let mut request = Vec::new();
                let mut chunk = [0u8; 1024];
                while let Ok(read) = socket.read(&mut chunk).await {
                    if read == 0 {
                        break;
                    }
                    request.extend_from_slice(&chunk[..read]);
                    let text = String::from_utf8_lossy(&request);
                    if let Some((head, sent)) = text.split_once("\r\n\r\n") {
                        let declared = head
                            .lines()
                            .filter_map(|line| line.split_once(':'))
                            .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                            .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if sent.len() >= declared {
                            break;
                        }
                    }
                }
                recorded
                    .lock()
                    .expect("no test panics holding this lock")
                    .push(String::from_utf8_lossy(&request).into_owned());

                let response = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                    payload.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.flush().await;
            }
        });

        (format!("http://{addr}"), requests)
    }

    /// An address nothing is listening on — the honest version of "the gateway is
    /// down", obtained by binding a port and dropping it rather than by guessing
    /// one.
    async fn a_gateway_that_is_not_there() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        drop(listener);
        format!("http://{addr}")
    }

    /// A mind addressing the stub. `ASTRAL_GATEWAY_URL` is process-wide and
    /// therefore untouchable from a test (see `AstralMind::gateway_override`), and
    /// the device id is pinned because resolving it for real reads the OS keychain
    /// — under `cargo test` macOS answers that with a consent dialog and the run
    /// stops dead with no failure to read.
    fn a_mind_talking_to(gateway: &str) -> AstralMind {
        std::env::set_var(
            crate::device::DEVICE_ID_ENV,
            "00000000-0000-4000-8000-000000000000",
        );
        let mut mind = AstralMind::new(
            MindConfig::from_env(),
            SentinelClient::new("http://127.0.0.1:1", "test-device"),
        );
        mind.registry_path = None;
        mind.auth = Arc::new(RwLock::new(UadpAuth {
            email: "device-test@install.astral.local".into(),
            ..Default::default()
        }));
        mind.gateway_override = Some(gateway.to_string());
        mind
    }

    /// The nth request the stub received, split into its request line, its headers
    /// and its JSON body.
    fn nth_request(
        requests: &Arc<std::sync::Mutex<Vec<String>>>,
        nth: usize,
    ) -> (String, serde_json::Value) {
        let raw = requests.lock().expect("no test panics holding this lock")[nth].clone();
        let (head, body) = raw.split_once("\r\n\r\n").expect("a request with a body");
        (
            head.to_string(),
            serde_json::from_str(body).expect("the body is JSON"),
        )
    }

    // ── What travels ──────────────────────────────────────────────────────

    /// The route that runs the tool loop is the one that gets asked, the user's
    /// question is what it is asked about, and **no tool declaration travels at
    /// all**.
    ///
    /// That last clause is the fix. A client that names a tool is a client
    /// asserting something about the far end's model, and the assertion was wrong:
    /// `web_search_20250305` exists only on Anthropic's own API. The gateway owns
    /// the tool list for `/v1/chat` (`buildTools("web", …)`), declares `web_search`
    /// as a plain function tool and executes it itself, so `mode: "web"` is the
    /// entire request.
    #[tokio::test]
    async fn a_web_turn_asks_the_route_that_searches_and_declares_no_tool_of_its_own() {
        let (gateway, requests) =
            gateway_answering(200, gateway_answer_with(serde_json::json!([a_result("https://theverge.com/a")]))).await;
        let mind = a_mind_talking_to(&gateway);

        let answer = mind
            .ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English)
            .await
            .expect("the stub answered");
        assert!(answer.searched);

        let (head, body) = nth_request(&requests, 0);
        assert!(
            head.starts_with("POST /v1/chat "),
            "the search must go to the route that runs the tool loop: {head}"
        );
        assert!(
            head.to_lowercase().contains("x-astral-device-id:"),
            "a cost-bearing call is attributable to an installation: {head}"
        );
        assert_eq!(body["mode"], "web", "web mode is the entire request");

        // Nothing about any provider's built-in capabilities.
        assert!(
            body.get("tools").is_none(),
            "the client must not declare tools; the gateway owns the list: {body}"
        );
        let raw = requests.lock().expect("no test panics holding this lock")[0].clone();
        for native in ["web_search_20250305", "max_uses", "input_schema"] {
            assert!(
                !raw.contains(native),
                "'{native}' is Anthropic-shaped and must not be on the wire: {raw}"
            );
        }

        // The question the user asked, as the last user turn — which is the one
        // the gateway reads to decide intent.
        let messages = body["messages"].as_array().expect("messages travel");
        let last = messages.last().expect("at least one message");
        assert_eq!(last["role"], "user");
        assert_eq!(last["content"], "videos about macbook pro");
    }

    /// The Settings language still reaches a web turn.
    ///
    /// `/v1/chat` installs its own system prompt and drops any `system` role, so
    /// the directive can only travel inside the conversation. It goes first, with
    /// an acknowledgement after it, so the user's question is still the last user
    /// message: were the directive appended to the question instead, the gateway's
    /// intent check would be reading English boilerplate mixed into the query.
    #[tokio::test]
    async fn the_settings_language_travels_without_displacing_the_question() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let (gateway, requests) =
                gateway_answering(200, gateway_answer_with(serde_json::json!([]))).await;
            let mind = a_mind_talking_to(&gateway);

            let _ = mind.ask_gateway_to_search("¿qué hay de nuevo?", language).await;

            let (_, body) = nth_request(&requests, 0);
            let messages = body["messages"].as_array().expect("messages travel");
            assert_eq!(messages[0]["role"], "user");
            assert_eq!(
                messages[0]["content"],
                serde_json::json!(language.reply_instruction()),
                "{} must state its own language rule",
                language.code()
            );
            assert_eq!(messages[1]["role"], "assistant", "the rule is acknowledged");
            assert_eq!(
                messages.last().expect("a question")["content"],
                "¿qué hay de nuevo?",
                "the question stays the last user turn"
            );
            // No system role: the route drops it, and a client that sent one would
            // be relying on it being read.
            assert!(
                messages.iter().all(|m| m["role"] != "system"),
                "the chat route accepts user/assistant turns only"
            );
        }
    }

    /// A message longer than the route accepts is clamped here rather than
    /// discovered as a 400 — a 400 would reach the user as "nothing was searched",
    /// which would be true and for the wrong reason.
    #[test]
    fn an_overlong_message_is_clamped_to_what_the_route_accepts() {
        let shouted = "a".repeat(AstralMind::WEB_SEARCH_MAX_INPUT_CHARS + 500);
        let body = AstralMind::web_search_request(&shouted, ReplyLanguage::English);
        let sent = body["messages"].as_array().expect("messages")[2]["content"]
            .as_str()
            .expect("a string");
        assert_eq!(sent.chars().count(), AstralMind::WEB_SEARCH_MAX_INPUT_CHARS);
    }

    // ── What comes back ───────────────────────────────────────────────────

    /// Results arrive as results. They are passed through exactly as the gateway's
    /// DuckDuckGo executor produced them: the old path rebuilt each item and
    /// re-added a `google.com/s2/favicons` URL the gateway had removed on purpose,
    /// so one search told Google all ten domains the user was about to consider.
    /// The renderer still reconstructs that URL when the field is missing
    /// (`WebResult.tsx`), which is its own fix in its own package — this asserts
    /// only that nothing on the Rust side puts it there.
    #[tokio::test]
    async fn the_results_arrive_as_results_rather_than_as_prose() {
        let (gateway, _requests) = gateway_answering(
            200,
            gateway_answer_with(serde_json::json!([
                a_result("https://theverge.com/a"),
                a_result("https://arstechnica.com/b"),
            ])),
        )
        .await;
        let mind = a_mind_talking_to(&gateway);

        let answer = mind
            .ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English)
            .await
            .expect("the stub answered");

        assert!(answer.searched, "a search ran");
        assert_eq!(answer.results.len(), 2);
        assert_eq!(answer.results[0]["url"], "https://theverge.com/a");
        assert_eq!(answer.results[0]["source_domain"], "theverge.com");
        assert_eq!(answer.results[0]["uadp_type"], "uadp:web_result");
        assert!(
            answer.results[0].get("favicon_url").is_none(),
            "a result list must not fan out to a third party per row"
        );
        assert_eq!(answer.queries, vec!["videos about macbook pro".to_string()]);
        assert_eq!(answer.text, "Found a few good ones.");

        let usage = answer.usage.expect("the gateway accounts for the turn");
        assert_eq!(usage["total_tokens"], 1020);
        assert_eq!(usage["model"], "meta-llama/llama-3.3-70b-instruct");
        assert_eq!(usage["provider"], "openrouter");
        assert_eq!(usage["cost_usd"], 0.0, "this route is operator-funded");
    }

    /// A row with no link is not a result: the renderer would draw something the
    /// user cannot open, and the count would claim a result that is not one.
    #[test]
    fn a_result_with_no_link_is_not_counted_as_a_result() {
        let answer = AstralMind::read_web_answer(
            &gateway_answer_with(serde_json::json!([
                a_result("https://theverge.com/a"),
                serde_json::json!({ "label": "No link here", "url": "  " }),
                serde_json::json!({ "label": "None at all" }),
            ])),
            "macbook pro",
        );
        assert!(answer.searched);
        assert_eq!(answer.results.len(), 1);
    }

    /// `visualize` files a chart in the same `data` array. It is not a search, and
    /// counting it as one would let a chart turn claim it had searched the web.
    #[test]
    fn a_chart_in_the_same_array_is_not_a_search() {
        let raw = serde_json::json!({
            "content": "Here's the chart.",
            "data": [{ "serviceId": "chart", "success": true, "data": { "type": "uadp:chart" } }],
            "usage": { "prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2 },
        });
        let answer = AstralMind::read_web_answer(&raw, "bitcoin vs gold");
        assert!(!answer.searched);
        assert!(answer.results.is_empty());
        assert!(answer.queries.is_empty());
    }

    /// **The distinction the user was missing.** A search that ran and found
    /// nothing is an answer; a model that answered without searching is not the
    /// same event and must not borrow its words.
    #[test]
    fn searching_and_finding_nothing_is_not_the_same_as_never_searching() {
        let searched_and_empty = AstralMind::read_web_answer(
            &serde_json::json!({
                "content": "",
                "data": [{
                    "serviceId": "web",
                    "success": false,
                    "error": "No results found",
                    "data": { "items": [], "type": "uadp:web_search", "query": "zzxqv" },
                }],
            }),
            "zzxqv",
        );
        assert!(searched_and_empty.searched);
        assert!(searched_and_empty.results.is_empty());
        assert_eq!(
            searched_and_empty.reply(ReplyLanguage::English),
            ReplyLanguage::English.web_search_empty_reply()
        );

        let never_searched = AstralMind::read_web_answer(
            &serde_json::json!({ "content": "", "data": [] }),
            "zzxqv",
        );
        assert!(!never_searched.searched);
        assert_ne!(
            never_searched.reply(ReplyLanguage::English),
            ReplyLanguage::English.web_search_empty_reply(),
            "nothing was searched — that sentence would be a claim about a search"
        );
    }

    /// When the model did write prose over real results, that prose is the reply.
    /// The panels are the evidence; the words are the gloss on them.
    #[test]
    fn the_models_own_words_are_the_reply_when_it_wrote_any() {
        let answer = AstralMind::read_web_answer(
            &gateway_answer_with(serde_json::json!([a_result("https://theverge.com/a")])),
            "macbook pro",
        );
        assert_eq!(answer.reply(ReplyLanguage::Spanish), "Found a few good ones.");
    }

    // ── What the user is told when it could not be asked ──────────────────

    /// A gateway that is not there is not an empty web. The old path could not say
    /// this at all: it asked the model for a reply regardless and got a confident
    /// one, which is how a turn with zero searches read like a turn with ten.
    #[tokio::test]
    async fn a_gateway_that_cannot_be_reached_leaves_the_user_told_not_chatted_at() {
        let gateway = a_gateway_that_is_not_there().await;
        let mind = a_mind_talking_to(&gateway);

        let failure = mind
            .ask_gateway_to_search("videos about macbook pro", ReplyLanguage::Spanish)
            .await
            .expect_err("nothing is listening");
        assert_eq!(failure, WebSearchFailure::Unreachable);

        let payload = AgentError::web_search_unavailable(failure.message(ReplyLanguage::Spanish));
        assert_eq!(payload.kind, AgentErrorKind::WebSearchUnavailable);
        assert_eq!(payload.severity, AgentErrorSeverity::Notice);
        assert_eq!(
            payload.message,
            ReplyLanguage::Spanish.web_search_unavailable_reply(),
            "said in the user's language, and not in the empty-results words"
        );
        assert_ne!(payload.message, ReplyLanguage::Spanish.web_search_empty_reply());
    }

    /// A gateway that refuses the install is not an unreachable one (#46): both
    /// halves of web mode and `/v1/llm` report the gateway's own sentence, read by
    /// the one `install_refusal_message`.
    #[tokio::test]
    async fn an_install_refusal_reaches_the_user_in_the_gateways_words_on_every_gateway_route() {
        for error in ["install_required", "install_invalid", "bad_signature"] {
            let sentence = format!("Refused ({error}): use your own key in Settings.");
            let body = serde_json::json!({ "error": error, "retry": "never", "message": sentence });
            let (gateway, _) = gateway_answering(401, body).await;
            let mind = a_mind_talking_to(&gateway);

            let chat = mind.ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English).await.expect_err("401 is not an answer");
            assert_eq!(chat, WebSearchFailure::Refused(sentence.clone()), "{error}: /v1/chat");
            let results = mind.ask_gateway_for_results("macbook pro").await.expect_err("401 is not an answer");
            assert_eq!(results, WebSearchFailure::Refused(sentence.clone()), "{error}: /v1/web/search");
            assert_eq!(chat.message(ReplyLanguage::Spanish), sentence, "the gateway's own sentence, not the unreachable copy");
            let (reply, usage) = mind.call_astral_gateway("system", "hello", None).await;
            assert_eq!((reply.as_str(), usage), (sentence.as_str(), None), "{error}: /v1/llm");
        }

        // A 401 that is not an install refusal, or names nothing, stays "unreachable".
        for body in [
            serde_json::json!({ "error": "unauthorized", "message": "Bearer token missing" }),
            serde_json::json!({ "error": "install_invalid" }),
            serde_json::json!({}),
        ] {
            let (gateway, _) = gateway_answering(401, body.clone()).await;
            let mind = a_mind_talking_to(&gateway);
            assert_eq!(mind.ask_gateway_to_search("q", ReplyLanguage::English).await.expect_err("401"), WebSearchFailure::Unreachable, "{body}");
            assert_eq!(mind.ask_gateway_for_results("q").await.expect_err("401"), WebSearchFailure::Unreachable, "{body}");
        }
    }

    /// Four ways of not getting a search, each with the sentence the user can act
    /// on: an exhausted allowance is answered by adding a key, a rate limit by
    /// waiting, the rest by trying again.
    #[tokio::test]
    async fn every_way_of_not_getting_a_search_is_named_rather_than_narrated() {
        let quota = serde_json::json!({
            "error": "quota_exhausted",
            "scope": "device",
            "message": "Your free Astral messages for today are used up.",
            "byok_hint": true,
        });

        let cases = vec![
            (402, quota.clone(), WebSearchFailure::QuotaExhausted(
                AstralMind::quota_exhausted_message(&quota),
            )),
            (429, serde_json::json!({ "error": "rate_limited" }), WebSearchFailure::RateLimited),
            (500, serde_json::json!({ "error": "boom" }), WebSearchFailure::Unreachable),
        ];

        for (status, body, expected) in cases {
            let (gateway, _requests) = gateway_answering(status, body).await;
            let mind = a_mind_talking_to(&gateway);

            let failure = match mind
                .ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English)
                .await
            {
                Ok(answer) => panic!("HTTP {status} must not become an answer: {answer:?}"),
                Err(failure) => failure,
            };
            assert_eq!(failure, expected, "HTTP {status}");

            let words = failure.message(ReplyLanguage::English);
            assert!(!words.trim().is_empty(), "HTTP {status} said nothing");
            assert_ne!(
                words,
                ReplyLanguage::English.web_search_empty_reply(),
                "HTTP {status} is not an empty result set"
            );
        }
    }

    /// 402 carries the gateway's own wording, because that is where the remedy is
    /// written. 429 must never borrow it — waiting fixes a rate limit and buys
    /// nothing against an exhausted allowance.
    #[tokio::test]
    async fn an_exhausted_allowance_and_a_rate_limit_do_not_share_a_sentence() {
        let quota = serde_json::json!({
            "error": "quota_exhausted",
            "scope": "global",
            "message": "Your free Astral messages for today are used up.",
            "byok_hint": true,
        });
        let (gateway, _requests) = gateway_answering(402, quota).await;
        let mind = a_mind_talking_to(&gateway);

        let words = mind
            .ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English)
            .await
            .expect_err("402 is not an answer")
            .message(ReplyLanguage::English)
            .into_owned();

        assert!(words.starts_with("Your free Astral messages for today are used up."));
        assert!(words.contains("Settings → API Keys"));
        assert_ne!(words, AstralMind::RATE_LIMITED_MSG);
    }

    /// A 200 whose body is not the contract is not a search either. Parsing it as
    /// "no results" would be the same silence in a different costume.
    #[tokio::test]
    async fn a_body_that_is_not_the_contract_is_not_an_empty_result_set() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let Ok((mut socket, _)) = listener.accept().await else { return };
            let mut sink = [0u8; 2048];
            let _ = socket.read(&mut sink).await;
            let body = "<html>502 from a proxy that never heard of us</html>";
            let _ = socket
                .write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .as_bytes(),
                )
                .await;
            let _ = socket.flush().await;
        });

        let mind = a_mind_talking_to(&format!("http://{addr}"));
        assert_eq!(
            mind.ask_gateway_to_search("videos about macbook pro", ReplyLanguage::English)
                .await
                .expect_err("unreadable is not empty"),
            WebSearchFailure::Unreachable
        );
    }

    // ── Who reasons over a web turn ───────────────────────────────────────
    //
    // The reported bug, twice: "aún pide llama a pesar que tengo seleccionado
    // deepseek." A user with a BYOK OpenRouter key, DeepSeek ticked in the
    // picker, asked in WEB mode, and read `meta-llama/llama-3.3-70b-instruct`.
    //
    // The four cases below ARE the product decision. They are asserted on a
    // pure function because a decision nobody can test is a decision nobody
    // can review — and because the real input is the OS keychain, which a unit
    // test must never touch (a developer with a real key stored would have
    // every run of this file make a billed live API call on their credential).

    /// A key and a pick: the user's model answers, on the user's account. This
    /// is the bug, fixed.
    #[test]
    fn a_key_and_a_pick_reason_on_the_users_own_model() {
        assert_eq!(
            AstralMind::decide_web_brain(
                ByokKey::Present,
                Some("~deepseek/deepseek-flash-latest")
            ),
            WebBrain::OwnModel { model: "~deepseek/deepseek-flash-latest".to_string() },
            "the user supplied the key and named the model — there is nobody else's \
             bill to protect and nothing to substitute"
        );
    }

    /// Auto with a key is still the user's bill.
    ///
    /// The argument, because this is the row that is a judgement call: a user
    /// who has pasted an OpenRouter key into Settings has said which account
    /// this app spends on, and leaving the model picker alone does not retract
    /// that. Auto chooses a *model*, not a payer. So it resolves to Astral's
    /// default model on the user's own key — and nothing is displaced, so
    /// nothing is disclosed.
    #[test]
    fn auto_with_a_key_means_astral_picks_the_model_and_the_user_still_pays() {
        for chosen in [None, Some(""), Some("   ")] {
            assert_eq!(
                AstralMind::decide_web_brain(ByokKey::Present, chosen),
                WebBrain::OwnModel {
                    model: crate::agent_runtime::llm::models::DEFAULT_MODEL.to_string()
                },
                "Auto ({chosen:?}) must not quietly move the turn onto the operator's \
                 chain — the key says whose account this is"
            );
        }
    }

    /// No key: the free tier, which is a real feature and must keep working.
    #[test]
    fn no_key_keeps_the_operator_funded_free_tier() {
        for chosen in [None, Some("~deepseek/deepseek-flash-latest")] {
            assert_eq!(
                AstralMind::decide_web_brain(ByokKey::Absent, chosen),
                WebBrain::OperatorTier { keychain_unavailable: false },
                "a user with no key of their own gets the operator's model — the \
                 honest answer there, and it is still disclosed ({chosen:?})"
            );
        }
    }

    /// A keychain that cannot be read routes to the operator *and says so*.
    ///
    /// Not a hard failure: a headless Linux session with no Secret Service
    /// fails this lookup for every user, including the ones who never had a
    /// key, and denying them the free tier over it would be a worse answer.
    /// What it must not be is silent — a user who DID store a key is having
    /// their prompt sent to the operator's providers.
    #[test]
    fn an_unreadable_keychain_falls_back_and_carries_the_reason() {
        assert_eq!(
            AstralMind::decide_web_brain(ByokKey::Unreadable, Some("deepseek/deepseek-chat")),
            WebBrain::OperatorTier { keychain_unavailable: true }
        );
    }

    // ── The tier is read from the body, not from our own handwriting ──────

    /// **The dead-code defect.** `call_byok_openrouter` discloses a
    /// substitution only when the turn's usage says the operator's tier served
    /// it — and that field had never been written by anybody but this crate.
    /// A constant read on one side and never emitted on the other is not a
    /// mechanism; it is a coincidence, and the first operator-funded path added
    /// without noticing is silent by construction.
    ///
    /// So this asserts the value TRAVELS: the stub states it, the usage carries
    /// it, and the disclosure follows from it. The gateway half is pinned in
    /// `packages/astral-gateway/tests/v1-operator-tier.test.ts`, which fails if
    /// `/v1/llm` or `/v1/chat` stops emitting the field.
    #[tokio::test]
    async fn the_tier_the_gateway_states_is_the_tier_the_turn_carries() {
        let (gateway, _) = gateway_answering(
            200,
            serde_json::json!({
                "content": "The operator's chain answered.",
                "model": "meta-llama/llama-3.3-70b-instruct",
                "usage": { "prompt_tokens": 900, "completion_tokens": 120, "total_tokens": 1020 },
                // Emitted by the server. This is the half that did not exist.
                "tier": "astral_free",
            }),
        )
        .await;
        let mind = a_mind_talking_to(&gateway);
        mind.set_model("~deepseek/deepseek-flash-latest".to_string()).await;

        let (_, usage) = mind.call_byok_openrouter("persona", "hola").await;
        let usage = usage.expect("the stub reported usage");

        assert_eq!(usage["tier"], "astral_free", "the field the server stated");
        assert_eq!(
            usage["requested_model"], "~deepseek/deepseek-flash-latest",
            "and because it travelled, the status line can say the pick was not honoured"
        );
    }

    /// A tier the gateway names that is NOT the operator's claims no
    /// substitution.
    ///
    /// This is what proves the value is read rather than assumed. If this crate
    /// were still synthesising `astral_free` for everything that came back from
    /// the gateway, a turn labelled otherwise would still be stamped — and the
    /// test would fail here.
    #[tokio::test]
    async fn a_tier_that_is_not_the_operators_claims_no_substitution() {
        let (gateway, _) = gateway_answering(
            200,
            serde_json::json!({
                "content": "Answered elsewhere.",
                "model": "deepseek/deepseek-v4.1-flash",
                "usage": { "prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20 },
                "tier": "some_future_tier_that_is_not_ours",
            }),
        )
        .await;
        let mind = a_mind_talking_to(&gateway);
        mind.set_model("~deepseek/deepseek-flash-latest".to_string()).await;

        let (_, usage) = mind.call_byok_openrouter("persona", "hola").await;
        let usage = usage.expect("the stub reported usage");

        assert_eq!(usage["tier"], "some_future_tier_that_is_not_ours");
        assert!(
            usage.get("requested_model").is_none(),
            "the disclosure must follow the tier the server stated, not an \
             assumption about which route we think we called"
        );
    }

    /// A gateway older than this build still gets the disclosure.
    ///
    /// `tier_of` falls back to the operator tier when the body is silent, which
    /// is correct for the only two routes it is called for — both are
    /// operator-funded by construction — and is what keeps the chip working in
    /// the window between a desktop release and a gateway deploy. The fallback
    /// is not the source of truth; the gateway test is.
    #[test]
    fn a_silent_body_is_read_as_the_operator_tier_rather_than_as_nothing() {
        for body in [
            serde_json::json!({}),
            serde_json::json!({ "tier": "" }),
            serde_json::json!({ "tier": "   " }),
            serde_json::json!({ "tier": 7 }),
        ] {
            assert_eq!(AstralMind::tier_of(&body), AstralMind::TIER_ASTRAL_FREE, "{body}");
        }
        assert_eq!(
            AstralMind::tier_of(&serde_json::json!({ "tier": "astral_free" })),
            "astral_free"
        );
    }

    // ── The search, asked for on its own ──────────────────────────────────

    /// A `/v1/web/search` answer, as `webSearchOnly` in
    /// `packages/astral-gateway/src/agent/web-executor.ts` builds it.
    fn search_only_answer(items: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "query": "videos about macbook pro",
            "searched": true,
            "items": items,
            "response_time_ms": 412,
        })
    }

    /// The BYOK path asks for pages and nothing else: the search route, the
    /// query, and no `mode`, no `messages`, no model id.
    ///
    /// No model id is the point. The gateway must not be handed one — it spends
    /// the operator's keys and would be asked to pay for whatever the user
    /// named — and the way to be sure is for the server to witness its absence.
    #[tokio::test]
    async fn the_search_half_asks_for_results_and_sends_no_model_at_all() {
        let (gateway, requests) = gateway_answering(
            200,
            search_only_answer(serde_json::json!([a_result("https://theverge.com/a")])),
        )
        .await;
        let mind = a_mind_talking_to(&gateway);

        let found = mind
            .ask_gateway_for_results("videos about macbook pro")
            .await
            .expect("the stub answered");
        assert!(found.searched);
        assert_eq!(found.items.len(), 1);
        assert_eq!(found.query, "videos about macbook pro");

        let (head, body) = nth_request(&requests, 0);
        assert!(
            head.starts_with("POST /v1/web/search "),
            "the results half must go to the route that costs no tokens: {head}"
        );
        assert!(
            head.to_lowercase().contains("x-astral-device-id:"),
            "still attributable to an installation: {head}"
        );
        assert_eq!(body, serde_json::json!({ "query": "videos about macbook pro" }));
        assert!(body.get("model").is_none(), "no model id may travel: {body}");
        assert!(body.get("messages").is_none(), "no conversation travels: {body}");
    }

    /// Nothing found and nothing searched stay different facts.
    #[tokio::test]
    async fn an_empty_page_and_an_unrun_search_are_not_the_same_answer() {
        let (empty, _) = gateway_answering(200, search_only_answer(serde_json::json!([]))).await;
        let found = a_mind_talking_to(&empty)
            .ask_gateway_for_results("nothing matches this")
            .await
            .expect("a 200 is an answer");
        assert!(found.searched, "the search ran; the web had nothing");
        assert!(found.items.is_empty());

        let (unrun, _) = gateway_answering(
            200,
            serde_json::json!({
                "query": "anything",
                "searched": false,
                "items": [],
                "error": "search_unavailable",
            }),
        )
        .await;
        let found = a_mind_talking_to(&unrun)
            .ask_gateway_for_results("anything")
            .await
            .expect("still a 200");
        assert!(!found.searched, "the search did not run, which is a different sentence");
    }

    /// A result the user cannot open is not a result.
    #[test]
    fn a_result_with_no_url_is_dropped_rather_than_drawn_as_a_dead_row() {
        let raw = search_only_answer(serde_json::json!([
            a_result("https://theverge.com/a"),
            serde_json::json!({ "label": "No link", "url": "   " }),
            serde_json::json!({ "label": "No url field at all" }),
        ]));
        let found = AstralMind::read_web_only(&raw, "fallback");
        assert_eq!(found.items.len(), 1);
        assert_eq!(found.items[0]["url"], "https://theverge.com/a");
    }

    /// Quota and rate limiting reach the user in the same words whichever half
    /// of web mode hit them.
    #[tokio::test]
    async fn the_search_half_maps_the_same_statuses_to_the_same_failures() {
        let (quota, _) = gateway_answering(
            402,
            serde_json::json!({ "error": "quota_exhausted", "scope": "device" }),
        )
        .await;
        assert!(matches!(
            a_mind_talking_to(&quota)
                .ask_gateway_for_results("anything")
                .await
                .expect_err("402 is not an answer"),
            WebSearchFailure::QuotaExhausted(_)
        ));

        let (limited, _) = gateway_answering(429, serde_json::json!({})).await;
        assert_eq!(
            a_mind_talking_to(&limited)
                .ask_gateway_for_results("anything")
                .await
                .expect_err("429 is not an answer"),
            WebSearchFailure::RateLimited
        );

        let absent = a_gateway_that_is_not_there().await;
        assert_eq!(
            a_mind_talking_to(&absent)
                .ask_gateway_for_results("anything")
                .await
                .expect_err("a dead gateway is not an empty web"),
            WebSearchFailure::Unreachable
        );
    }

    // ── What the user's own model is asked, and what the turn reports ──────

    /// The on-device prompt is grounded on the list and on nothing else.
    ///
    /// Same rules as the UADP path, for the same reason: handed ten titles and
    /// told to be helpful, a model names a publisher that is not there. This
    /// codebase has the receipt — "MacBook Pro Unboxing from Unbox Therapy",
    /// from a feed of Astral's own landing copy.
    #[test]
    fn the_on_device_prompt_carries_the_results_and_the_grounding_rules() {
        let items = vec![a_result("https://theverge.com/a")];
        let prompt = AstralMind::web_synthesis_prompt(
            "videos about macbook pro",
            "",
            &items,
            ReplyLanguage::Spanish,
        );

        assert!(prompt.contains("videos about macbook pro"), "the question travels");
        assert!(prompt.contains("MacBook Pro M5 review"), "the title travels");
        assert!(prompt.contains("theverge.com"), "the domain travels");
        assert!(prompt.contains("Hands on with the new chip."), "the snippet travels");
        assert!(
            prompt.contains(AstralMind::DATA_GROUNDING_RULES),
            "the rules that keep it from inventing a publisher must be in the prompt"
        );
        assert!(
            prompt.contains(ReplyLanguage::Spanish.reply_instruction()),
            "a Spanish turn must be answered in Spanish on this path too"
        );
        // The model has not opened any of these pages, and the prompt says so
        // rather than leaving it to be assumed.
        assert!(prompt.contains("you have not opened any of them"));
        // No URLs: the panels carry the links, and a URL in a prompt is a
        // string a model will recombine into one that does not exist.
        assert!(
            !prompt.contains("https://theverge.com/a"),
            "the link belongs to the panel, not to the prompt: {prompt}"
        );
    }

    /// An empty history adds no empty "context" heading to argue with.
    #[test]
    fn the_on_device_prompt_omits_the_history_block_when_there_is_no_history() {
        let items = vec![a_result("https://theverge.com/a")];
        let without =
            AstralMind::web_synthesis_prompt("q", "", &items, ReplyLanguage::English);
        assert!(!without.contains("Conversation context"));

        let with = AstralMind::web_synthesis_prompt(
            "q",
            "user: earlier thing",
            &items,
            ReplyLanguage::English,
        );
        assert!(with.contains("Conversation context"));
        assert!(with.contains("earlier thing"));
    }

    /// **The property the whole change is judged on.** The status line names
    /// the model that actually answered, and the web-turn bookkeeping never
    /// relabels it.
    ///
    /// On the BYOK path that model is the user's, so `model` is whatever
    /// OpenRouter reported serving and there is no `requested_model` to show:
    /// nothing was displaced. A `~…-latest` alias resolving to a concrete id is
    /// the pick being honoured, not a substitution, which is why this asserts
    /// the resolved id survives untouched.
    #[test]
    fn a_byok_web_turn_reports_the_model_that_answered_and_claims_no_substitution() {
        // Exactly the shape `openrouter_turn` returns.
        let model_usage = serde_json::json!({
            "prompt_tokens": 1800,
            "completion_tokens": 140,
            "total_tokens": 1940,
            "cost_usd": 0.000_231,
            "model": "deepseek/deepseek-v4.1-flash",
            "provider": "deepseek",
        });

        let usage = AstralMind::web_usage(
            Some(model_usage),
            4_800,
            &["videos about macbook pro".to_string()],
            10,
        );

        assert_eq!(usage["model"], "deepseek/deepseek-v4.1-flash");
        assert_eq!(usage["provider"], "deepseek");
        assert_eq!(usage["search_mode"], "web");
        assert_eq!(usage["result_count"], 10);
        assert_eq!(usage["search_queries"], serde_json::json!(["videos about macbook pro"]));
        assert_eq!(usage["total_tokens"], 1940);
        assert!(
            usage.get("requested_model").is_none(),
            "the user's own model answered — a substitution warning here would be a lie"
        );
        assert!(
            usage.get("tier").is_none(),
            "the operator's tier did not serve this turn and must not be claimed"
        );
        // The real cost reaches the status line, because the user is the one
        // paying it now.
        assert!(usage["cost_usd"].as_f64().expect("a cost") > 0.0);
    }

    /// A turn whose model refused reports zero tokens and no model, not a
    /// confident answer from somewhere else.
    #[test]
    fn a_refused_byok_turn_keeps_the_results_and_names_no_model() {
        let usage = AstralMind::web_usage(None, 2_100, &["q".to_string()], 10);
        assert_eq!(usage["result_count"], 10, "the pages were found and are on screen");
        assert!(usage.get("model").is_none(), "nothing answered, so nothing is named");
        assert!(usage.get("tier").is_none(), "and the operator did not step in");
    }

    /// The sentence a refusal produces, in both languages, says the three
    /// things it has to say: the search worked, the user's own provider
    /// refused, and no other model answered in its place.
    #[test]
    fn the_refusal_sentence_names_the_model_and_promises_no_quiet_substitute() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let words = language.byok_model_refused_reply("~deepseek/deepseek-flash-latest");
            assert!(
                words.contains("~deepseek/deepseek-flash-latest"),
                "the user picked it by name: {words}"
            );
            assert_ne!(words, language.web_search_empty_reply());
            assert_ne!(words, language.web_search_unavailable_reply());
            assert!(!words.is_empty());
        }
        // Spanish is not a copy of English.
        assert_ne!(
            ReplyLanguage::English.byok_model_refused_reply("m"),
            ReplyLanguage::Spanish.byok_model_refused_reply("m")
        );
    }

    /// **The property the whole change is judged on, at the source.** The
    /// status line names the model that actually answered.
    ///
    /// A BYOK answer used to carry no `provider`, and the status line draws the
    /// model only inside a `Show when={provider}` — so every turn on the user's
    /// own key named no model at all, and the only turns that named one were the
    /// operator's. "Openrouter · meta-llama/llama-3.3-70b-instruct" was
    /// therefore the ONLY model label the user had ever seen, which is a large
    /// part of why the substitution read as Astral's considered choice.
    #[test]
    fn an_answer_from_the_users_own_key_names_the_model_and_the_vendor() {
        // Asked for the alias; OpenRouter reports the concrete model it
        // resolved to, and that is what answered.
        let raw = serde_json::json!({
            "model": "deepseek/deepseek-v4.1-flash",
            "usage": { "prompt_tokens": 1800, "completion_tokens": 140, "cost": 0.000_231 },
        });

        let usage = AstralMind::openrouter_usage(&raw, "~deepseek/deepseek-flash-latest")
            .expect("the provider reported usage");

        assert_eq!(usage["model"], "deepseek/deepseek-v4.1-flash");
        assert_eq!(
            usage["provider"], "deepseek",
            "the badge has to say whose model this was — \"Openrouter\" is the label              the user could read nothing into"
        );
        assert_eq!(usage["total_tokens"], 1940, "derived when the provider sends only the parts");
        assert_eq!(usage["cost_usd"], 0.000_231);
        assert!(
            usage.get("tier").is_none(),
            "the operator's chain had no part in this, and mark_model_not_used keys              on that absence"
        );
    }

    /// A vendorless id and a tilde that reached the returned field both still
    /// produce a readable badge rather than an empty one.
    #[test]
    fn a_model_id_without_a_vendor_still_produces_a_badge() {
        for (returned, expected) in [
            ("gpt-4o-mini", "gpt-4o-mini"),
            ("~anthropic/claude-sonnet-latest", "anthropic"),
        ] {
            let raw = serde_json::json!({
                "model": returned,
                "usage": { "prompt_tokens": 1, "completion_tokens": 1 },
            });
            let usage = AstralMind::openrouter_usage(&raw, "whatever").expect("usage");
            assert_eq!(usage["provider"], expected, "{returned}");
            assert_eq!(usage["model"], returned);
        }
    }

    /// A provider that reported no usage block reports no usage, rather than a
    /// fabricated one that would render as a free turn.
    #[test]
    fn no_usage_block_means_no_usage() {
        assert!(AstralMind::openrouter_usage(
            &serde_json::json!({ "model": "deepseek/deepseek-chat" }),
            "deepseek/deepseek-chat"
        )
        .is_none());
    }

    // ── The search query, planned on the user's own model ─────────────────

    /// The planner's prompt keeps the user's language, and that is not a nicety.
    ///
    /// The free tier's query comes from the gateway's loop, which asks a model.
    /// The keyword fallback this path would otherwise use is a stop-word filter
    /// with an English list: "I want to see reviews of the new macbook pro"
    /// reduces to "reviews macbook pro", and "quiero ver análisis del nuevo
    /// macbook pro" reduces to itself, because none of those words are in the
    /// list. The user who reported this bug writes in Spanish. Handing him his
    /// chosen model and a worse search would not be a fix.
    #[test]
    fn the_query_planner_is_told_to_keep_the_users_language_and_answer_with_the_query_alone() {
        let prompt = AstralMind::web_query_prompt("quiero análisis del macbook pro", "");

        assert!(prompt.contains("quiero análisis del macbook pro"), "the message travels");
        assert!(prompt.contains("Keep the user's own language. Do not translate it."));
        assert!(prompt.contains("Reply with ONLY the query"));
        assert!(!prompt.contains("Previous messages"), "no history, no heading");

        let with_history =
            AstralMind::web_query_prompt("and the 16 inch one?", "- macbook pro reviews");
        assert!(with_history.contains("Previous messages"));
        assert!(with_history.contains("macbook pro reviews"));
    }

    /// A planner reply is used as a search string, so what counts as one is
    /// decided here rather than by whatever the model felt like saying.
    #[test]
    fn a_planner_reply_is_read_as_a_query_or_rejected_outright() {
        assert_eq!(
            AstralMind::read_planned_query("  \"macbook pro m5 análisis\" \n"),
            Some("macbook pro m5 análisis".to_string()),
            "quotes and whitespace are the model's punctuation, not the query"
        );
        assert_eq!(
            AstralMind::read_planned_query("macbook pro m5\nHope that helps!"),
            Some("macbook pro m5".to_string()),
            "a model that adds a sign-off still produced a query on the first line"
        );
        assert_eq!(AstralMind::read_planned_query("   "), None);
        assert_eq!(AstralMind::read_planned_query(""), None);
        // An essay is not a query. Searching the web for the model's own prose
        // is worse than searching for the user's keywords.
        assert_eq!(AstralMind::read_planned_query(&"x".repeat(200)), None);
    }

    /// The fallback is the behaviour every pre-BYOK web turn had, so a planner
    /// that cannot be reached costs search quality and never the turn.
    #[test]
    fn the_keyword_fallback_still_produces_something_searchable() {
        assert_eq!(
            AstralMind::extract_query("i want to see videos about the new macbook pro"),
            "macbook pro"
        );
        // And never an empty string, which the route would refuse at 422.
        assert_eq!(AstralMind::extract_query("show me"), "latest");
        assert!(!AstralMind::extract_query("").is_empty());
    }

    /// A search that did not run and a web with nothing in it are different
    /// events on this path too.
    ///
    /// The whole family of web-mode copy exists because they were once the same
    /// sentence, and the BYOK path must not quietly reintroduce the conflation
    /// by treating `searched: false` as an empty result set.
    #[test]
    fn an_unrun_search_does_not_borrow_the_empty_results_sentence() {
        let unrun = AstralMind::read_web_only(
            &serde_json::json!({
                "query": "anything",
                "searched": false,
                "items": [],
                "error": "search_unavailable",
            }),
            "fallback",
        );
        assert!(!unrun.searched);

        // The sentence it leads to is the "nothing was searched" one, which is
        // deliberately not the "the web had nothing" one.
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            assert_ne!(
                WebSearchFailure::Unreachable.message(language),
                language.web_search_empty_reply()
            );
        }
    }
}
