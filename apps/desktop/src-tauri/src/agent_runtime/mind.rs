//! AstralMind — UADP Discovery Engine + smart intent routing + LLM for conversation.
//!
//! Instead of hardcoded service mappings, Astral discovers UADP-compatible services
//! by probing `/.well-known/uadp.json` manifests. Any domain that publishes a valid
//! UADP manifest becomes a first-class data source — just like RSS readers discovered feeds.

use std::sync::Arc;
use std::collections::HashMap;
use tokio::sync::RwLock;
use tauri::Emitter;
use crate::sentinel::SentinelClient;
use super::MindError;

// ─── Configuration ──────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct MindConfig {
    pub llm_endpoint: String,
    pub llm_model: String,
    pub llm_api_key: Option<String>,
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
            llm_endpoint: std::env::var("MIND_LLM_ENDPOINT")
                .unwrap_or_else(|_| "https://integrate.api.nvidia.com/v1".into()),
            llm_model: std::env::var("MIND_LLM_MODEL")
                .unwrap_or_else(|_| "meta/llama-3.3-70b-instruct".into()),
            llm_api_key: std::env::var("MIND_LLM_API_KEY").ok(),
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
    path: String,
    method: String,
    description: String,
    supports_search: bool,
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
    /// Keywords for intent matching — derived from manifest category + key_concepts + name
    keywords: Vec<String>,
    /// Whether this is a local Cosmos service or an external domain
    source: ServiceSource,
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

impl ServiceRegistry {
    /// Find services whose keywords match the user input.
    fn match_services(&self, input: &str) -> Vec<&UadpServiceEntry> {
        let lower = input.to_lowercase();
        let mut found = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for svc in self.services.values() {
            for kw in &svc.keywords {
                if lower.contains(kw.as_str()) && !seen.contains(&svc.id) {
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
            let p = e.path.to_lowercase();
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

/// Returns the base URL for a service. Uses UADP_BASE_URL env if set,
/// otherwise falls back to localhost:port for local dev.
fn service_base_url(id: &str, port: u16) -> String {
    if let Ok(base) = std::env::var("UADP_BASE_URL") {
        // Production: https://uadp.perseusoft.tech/nova
        format!("{}/{}", base.trim_end_matches('/'), id)
    } else {
        // Dev: http://localhost:4001
        format!("http://localhost:{}", port)
    }
}

/// Fallback keywords per category (used when manifest doesn't have key_concepts).
fn category_keywords(category: &str) -> Vec<String> {
    match category {
        c if c.contains("video") => vec!["video", "videos", "watch", "stream", "youtube", "clip", "tutorial"],
        c if c.contains("social") && c.contains("reading") => vec!["tweet", "tweets", "post", "posts", "social", "timeline", "tuit"],
        c if c.contains("social") && c.contains("visual") => vec!["instagram", "insta", "reels", "reel", "tiktok", "photos", "stories", "selfie", "social media", "fotos"],
        c if c.contains("social") => vec!["post", "posts", "social", "feed", "social media"],
        c if c.contains("banking") || c.contains("finance") => vec!["saving", "savings", "account", "balance", "bank", "banking", "transaction", "transfer", "money"],
        c if c.contains("commerce") || c.contains("shopping") => vec!["product", "products", "shop", "shopping", "price", "store", "order", "comprar"],
        c if c.contains("music") || c.contains("audio") => vec!["music", "song", "songs", "playlist", "track", "listen", "album", "spotify", "hear"],
        c if c.contains("email") || c.contains("messaging") => vec!["email", "emails", "mail", "inbox", "correo"],
        c if c.contains("news") || c.contains("publishing") => vec!["news", "article", "articles", "blog", "headline", "press", "noticia", "read"],
        c if c.contains("payment") => vec!["payment", "payments", "pay", "invoice", "billing", "pago"],
        c if c.contains("map") || c.contains("navigation") => vec!["map", "maps", "location", "directions", "navigate", "mapa"],
        c if c.contains("travel") => vec!["travel", "flight", "hotel", "booking", "trip", "viaje"],
        c if c.contains("food") || c.contains("delivery") => vec!["food", "restaurant", "delivery", "eat", "comida"],
        c if c.contains("storage") || c.contains("cloud") => vec!["file", "files", "cloud", "storage", "drive", "document", "archivo"],
        _ => vec![],
    }.into_iter().map(String::from).collect()
}

// ─── AstralMind ─────────────────────────────────────────────────────────────

/// UADP authentication state.
/// TODO: Replace with identity-broker crate. Passkey should never be stored as plaintext String.
/// See crates/identity-broker for the proper WebAuthn flow.
#[derive(Debug, Clone, Default)]
struct UadpAuth {
    email: String,
    passkey: String,
    token: String,
    expires_at: u64,
}

pub struct AstralMind {
    config: MindConfig,
    http: reqwest::Client,
    registry: Arc<RwLock<ServiceRegistry>>,
    discovered: Arc<RwLock<bool>>,
    registry_path: Option<std::path::PathBuf>,
    auth: Arc<RwLock<UadpAuth>>,
    model_override: Arc<RwLock<Option<String>>>,
    /// Conversation history — keeps last N user messages for context
    history: Arc<RwLock<Vec<String>>>,
}

impl AstralMind {
    pub fn new(config: MindConfig, _sentinel: SentinelClient) -> Self {
        tracing::debug!("[mind] model={}", config.llm_model);

        // Try to resolve a persistent registry path
        let registry_path: Option<std::path::PathBuf> = dirs::data_dir()
            .map(|d| d.join("astral").join("uadp_registry.json"));

        let auth_email = std::env::var("UADP_USER_EMAIL")
            .unwrap_or_else(|_| {
                tracing::info!("UADP_USER_EMAIL not set, using Cosmos demo account");
                "alejandro@cosmos-demo.local".into()
            });

        Self {
            config,
            http: reqwest::Client::builder().timeout(std::time::Duration::from_secs(30)).build().unwrap(),
            registry: Arc::new(RwLock::new(ServiceRegistry::default())),
            discovered: Arc::new(RwLock::new(false)),
            registry_path,
            auth: Arc::new(RwLock::new(UadpAuth { email: auth_email, ..Default::default() })),
            model_override: Arc::new(RwLock::new(None)),
            history: Arc::new(RwLock::new(Vec::new())),
        }
    }

    // ── Registry persistence ────────────────────────────────────────────

    /// Load previously discovered external services from disk.
    async fn load_registry(&self) {
        let Some(ref path) = self.registry_path else { return };
        if !path.exists() { return; }

        match tokio::fs::read_to_string(path).await {
            Ok(json) => {
                if let Ok(saved) = serde_json::from_str::<ServiceRegistry>(&json) {
                    let external_count = saved.services.values()
                        .filter(|s| s.source == ServiceSource::External)
                        .count();
                    if external_count > 0 {
                        let mut reg = self.registry.write().await;
                        for (id, svc) in saved.services {
                            if svc.source == ServiceSource::External {
                                reg.services.insert(id, svc);
                            }
                        }
                        tracing::debug!("[mind] loaded {} external services from registry", external_count);
                    }
                }
            }
            Err(e) => tracing::debug!("[mind] failed to load registry: {}", e),
        }
    }

    /// Save registry to disk (only external services — Cosmos is always re-discovered).
    async fn save_registry(&self) {
        let Some(ref path) = self.registry_path else { return };

        let reg = self.registry.read().await;
        let external_only = ServiceRegistry {
            services: reg.services.iter()
                .filter(|(_, v)| v.source == ServiceSource::External)
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        };

        if external_only.services.is_empty() { return; }

        if let Some(parent) = path.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }

        match serde_json::to_string_pretty(&external_only) {
            Ok(json) => {
                if let Err(e) = tokio::fs::write(path, json).await {
                    tracing::debug!("[mind] failed to save registry: {}", e);
                }
            }
            Err(e) => tracing::debug!("[mind] failed to serialize registry: {}", e),
        }
    }

    // ── UADP Authentication ───────────────────────────────────────────────

    /// Ensure we have a valid auth token. Registers + logs in if needed.
    async fn ensure_auth(&self) {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        {
            let auth = self.auth.read().await;
            if !auth.token.is_empty() && auth.expires_at > now + 60 {
                return; // Token still valid
            }
        }

        tracing::debug!("[auth] authenticating...");
        let mut auth = self.auth.write().await;

        // Pick any Cosmos service to auth against (they share the same user DB)
        let base = "http://localhost:4001";

        // Step 1: Register (idempotent — returns passkey even if already registered)
        if auth.passkey.is_empty() {
            let reg_url = format!("{}/uadp/v1/auth/register", base);
            let body = serde_json::json!({ "email": auth.email });
            if let Ok(resp) = self.http.post(&reg_url).json(&body).send().await {
                if let Ok(data) = resp.json::<serde_json::Value>().await {
                    if let Some(pk) = data["passkey"].as_str() {
                        auth.passkey = pk.to_string();
                        tracing::debug!("[auth] registered — got passkey");
                    }
                }
            }
        }

        if auth.passkey.is_empty() {
            tracing::debug!("[auth] failed to get passkey");
            return;
        }

        // Step 2: Login to get token
        let login_url = format!("{}/uadp/v1/auth/login", base);
        let body = serde_json::json!({ "email": auth.email, "passkey": auth.passkey });
        if let Ok(resp) = self.http.post(&login_url).json(&body).send().await {
            if let Ok(data) = resp.json::<serde_json::Value>().await {
                if let Some(token) = data["token"].as_str() {
                    auth.token = token.to_string();
                    let expires_in = data["expires_in"].as_u64().unwrap_or(3600);
                    auth.expires_at = now + expires_in;
                    tracing::debug!("[auth] logged in — token valid for {}s", expires_in);
                }
            }
        }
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
        }
        self.ensure_auth().await;
    }

    // ── UADP Discovery ──────────────────────────────────────────────────

    /// Probe a base URL for a UADP manifest at `/.well-known/uadp.json`.
    /// Returns the parsed manifest if found, None otherwise.
    async fn probe_uadp(&self, base_url: &str) -> Option<serde_json::Value> {
        let manifest_url = format!("{}/.well-known/uadp.json", base_url.trim_end_matches('/'));
        tracing::debug!("[discovery] probing {}", manifest_url);

        let resp = self.http.get(&manifest_url).send().await.ok()?;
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
                let path = ep.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let method = ep.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string();
                let desc = ep.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let supports_search = path.contains("search")
                    || ep.get("params").and_then(|v| v.as_array())
                        .map(|params| params.iter().any(|p| p.get("name").and_then(|n| n.as_str()) == Some("q")))
                        .unwrap_or(false);

                if !path.is_empty() {
                    endpoints.push(UadpEndpoint { path, method, description: desc, supports_search });
                }
            }
        }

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

        // Build keywords from: name, category, key_concepts
        let mut keywords: Vec<String> = vec![id.to_lowercase()];
        // Add name words
        for word in name.to_lowercase().split_whitespace() {
            if word.len() > 2 && !keywords.contains(&word.to_string()) {
                keywords.push(word.to_string());
            }
        }
        // Add key_concepts from manifest
        if let Some(concepts) = ai_hints.get("key_concepts").and_then(|v| v.as_array()) {
            for c in concepts {
                if let Some(s) = c.as_str() {
                    for word in s.to_lowercase().split_whitespace() {
                        if word.len() > 2 && !keywords.contains(&word.to_string()) {
                            keywords.push(word.to_string());
                        }
                    }
                }
            }
        }
        // Add category-based keywords as fallback
        for kw in category_keywords(&category) {
            if !keywords.contains(&kw) {
                keywords.push(kw);
            }
        }

        UadpServiceEntry {
            id: id.to_string(),
            name,
            base_url: base_url.to_string(),
            category,
            endpoints,
            hints,
            keywords,
            source,
        }
    }

    /// Discover Cosmos services and load external registry on startup.
    async fn ensure_discovered(&self) {
        let done = *self.discovered.read().await;
        if done { return; }

        tracing::debug!("[mind] discovering UADP services...");

        // Load previously discovered external services
        self.load_registry().await;

        // Probe all Cosmos services in parallel
        let futs: Vec<_> = COSMOS_SERVICES.iter().map(|&(id, port)| {
            let c = self.http.clone();
            async move {
                let base_url = service_base_url(id, port);
                let url = format!("{}/.well-known/uadp.json", base_url);
                let resp = c.get(&url).send().await.ok()?;
                let manifest: serde_json::Value = resp.json().await.ok()?;
                let entry = Self::parse_manifest(id, &base_url, &manifest, ServiceSource::Cosmos);
                Some(entry)
            }
        }).collect();

        let results = futures::future::join_all(futs).await;
        let mut reg = self.registry.write().await;
        let mut count = 0;
        for entry in results.into_iter().flatten() {
            tracing::debug!("[registry] + {} ({}) — {} keywords, {} endpoints",
                entry.id, entry.category, entry.keywords.len(), entry.endpoints.len());
            reg.services.insert(entry.id.clone(), entry);
            count += 1;
        }

        *self.discovered.write().await = true;
        let external_count = reg.services.values().filter(|s| s.source == ServiceSource::External).count();
        tracing::debug!("[mind] registry: {} cosmos + {} external services", count, external_count);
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

        // Register the service
        let id = domain.replace("https://", "").replace("http://", "")
            .trim_end_matches('/').replace('.', "-").replace('/', "-");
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

    pub async fn process(
        &self,
        input: super::input::UnifiedInput,
        mode: String,
        _agent_id: String,
        app: tauri::AppHandle,
    ) -> Result<(), MindError> {
        tracing::debug!("[mind] input: {} (mode={})", input.content, mode);

        // Save to history
        {
            let mut hist = self.history.write().await;
            hist.push(input.content.clone());
            if hist.len() > 10 { hist.remove(0); } // keep last 10
        }

        // Web mode — search DuckDuckGo instead of UADP services
        if mode == "web" {
            let query = Self::extract_query(&input.content);
            return self.process_web_search(&query, &input.content, &app).await;
        }

        // 0. Detect conversational inputs — skip service matching and discovery
        if Self::is_conversational(&input.content) {
            tracing::debug!("[mind] conversational input detected, going straight to LLM");
            let history_ctx = self.get_history_context().await;
            return self.process_conversation_with_history(&input.content, &history_ctx, &app).await;
        }

        self.ensure_discovered().await;
        self.ensure_auth().await;

        // Extract query with context from conversation history
        let query = self.extract_query_with_context(&input.content).await;

        // 1. Match against registered services (Cosmos + external)
        let matched: Vec<UadpServiceEntry>;
        {
            let reg = self.registry.read().await;
            matched = reg.match_services(&input.content).into_iter().cloned().collect();
        }

        tracing::debug!("[mind] matched {} services for query '{}': {:?}",
            matched.len(), query, matched.iter().map(|s| &s.id).collect::<Vec<_>>());

        if !matched.is_empty() {
            return self.process_matched_services(&matched, &query, &input.content, &app).await;
        }

        // 2. No keyword match — go straight to conversational LLM
        //    The LLM can suggest which services to use, or just chat naturally.
        //    Discovery is too slow for interactive use.
        tracing::debug!("[mind] no services matched, going to conversational LLM");
        return self.process_conversation(&input.content, &app).await;

        // NOTE: UADP discovery code below is kept but bypassed for now.
        //       It can be triggered manually via uadp_register_domain.

        // 3. Old path — try UADP discovery (disabled for speed)
        #[allow(unreachable_code)]
        tracing::debug!("[mind] no services matched, attempting UADP discovery...");

        // Emit discovery status
        let _ = app.emit("agent:discovering", serde_json::json!({
            "query": &input.content,
            "status": "searching"
        }));

        // Ask LLM for domain suggestions
        let domains = self.suggest_domains(&input.content).await;

        if !domains.is_empty() {
            let _ = app.emit("agent:discovering", serde_json::json!({
                "query": &input.content,
                "status": "probing",
                "domains": &domains
            }));

            // Probe domains in parallel
            let futs: Vec<_> = domains.iter().map(|domain| {
                self.discover_domain(domain)
            }).collect();

            let results = futures::future::join_all(futs).await;
            let discovered_count = results.iter().filter(|&&r| r).count();

            if discovered_count > 0 {
                tracing::debug!("[discovery] discovered {} new UADP services!", discovered_count);

                let _ = app.emit("agent:discovering", serde_json::json!({
                    "query": &input.content,
                    "status": "found",
                    "count": discovered_count,
                    "domains": &domains
                }));

                // Re-match with newly discovered services
                let new_matched: Vec<UadpServiceEntry>;
                {
                    let reg = self.registry.read().await;
                    new_matched = reg.match_services(&input.content).into_iter().cloned().collect();
                }

                if !new_matched.is_empty() {
                    return self.process_matched_services(&new_matched, &query, &input.content, &app).await;
                }

                // Even if keywords don't match, try calling the newly discovered services
                let newly_added: Vec<UadpServiceEntry>;
                {
                    let reg = self.registry.read().await;
                    newly_added = domains.iter()
                        .filter_map(|d| {
                            let id = d.replace('.', "-").replace('/', "-");
                            reg.services.get(&id).cloned()
                        })
                        .collect();
                }

                if !newly_added.is_empty() {
                    return self.process_matched_services(&newly_added, &query, &input.content, &app).await;
                }
            }
        }

        let _ = app.emit("agent:discovering", serde_json::json!({
            "query": &input.content,
            "status": "none_found"
        }));

        // 3. No services at all — pure conversation
        tracing::debug!("[mind] no UADP services found, using LLM for conversation");

        // Build a registry summary for the LLM
        let registry_summary = {
            let reg = self.registry.read().await;
            let svc_list: Vec<String> = reg.services.values()
                .map(|s| format!("{} ({})", s.name, s.category))
                .collect();
            if svc_list.is_empty() {
                "No services connected.".to_string()
            } else {
                format!("Connected services: {}", svc_list.join(", "))
            }
        };

        let system = format!(
            "{}\n\n{}\n\n\
             If the user asks for data, suggest which services could help (videos on Stream, banking on Orbit, etc.).\n\
             If the user is just chatting, be friendly and warm.",
            Self::ASTRAL_PERSONA, registry_summary
        );

        let body = serde_json::json!({
            "model": self.config.llm_model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": input.content}
            ],
            "max_tokens": self.config.llm_max_tokens,
            "temperature": self.config.llm_temperature,
        });

        let url = format!("{}/chat/completions", self.config.llm_endpoint.trim_end_matches('/'));
        let mut req = self.http.post(&url).json(&body);
        if let Some(ref key) = self.config.llm_api_key { req = req.bearer_auth(key); }

        match req.send().await {
            Ok(resp) => {
                let text = resp.text().await.unwrap_or_default();
                let raw: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
                let content = raw["choices"][0]["message"]["content"].as_str()
                    .or_else(|| raw["choices"][0]["message"]["reasoning_content"].as_str())
                    .unwrap_or("Hey! I'm Astral. Tell me what you're looking for — videos, music, shopping, banking, news, or anything else!");
                self.emit_response(content, &app);
            }
            Err(e) => {
                self.emit_response(&format!("Error: {}", e), &app);
            }
        }

        Ok(())
    }

    /// Process services that matched the user query — call them in parallel, emit results.
    async fn process_matched_services(
        &self,
        services: &[UadpServiceEntry],
        query: &str,
        user_input: &str,
        app: &tauri::AppHandle,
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

        // Execute all service calls in parallel
        let futs: Vec<_> = services.iter().map(|svc| {
            let svc = svc.clone();
            let q = query.to_string();
            let http = self.http.clone();
            let auth_token = token.clone();
            async move {
                // Call the service
                let base = &svc.base_url;
                let search_ep = ServiceRegistry::search_endpoint(&svc);
                let default_ep = ServiceRegistry::default_endpoint(&svc);

                // Non-search endpoints
                if search_ep.is_none() || q == "latest" {
                    let url = format!("{}{}", base, default_ep);
                    tracing::debug!("[mind] → {} {}", svc.id, url);
                    let data = match http.get(&url)
                        .header("Authorization", format!("Bearer {}", auth_token))
                        .timeout(std::time::Duration::from_secs(5))
                        .send().await
                    {
                        Ok(r) => r.json().await.unwrap_or_default(),
                        Err(e) => serde_json::json!({"error": e.to_string()}),
                    };
                    return (svc, data);
                }

                let search_path = &search_ep.unwrap().path;

                // Build list of URLs to try — search with query first, then feeds without query
                let mut urls_to_try: Vec<String> = Vec::new();

                // 1. Search endpoint with query variations
                let words: Vec<&str> = q.split_whitespace().collect();
                let mut queries = vec![q.replace(' ', "+")];
                for i in (1..words.len()).rev() {
                    queries.push(words[..i].join("+"));
                }

                for attempt in &queries {
                    let url = if search_path.contains('?') {
                        format!("{}{}&q={}", base, search_path, attempt)
                    } else {
                        format!("{}{}?q={}", base, search_path, attempt)
                    };
                    urls_to_try.push(url);
                }

                // 2. Feed endpoints without query (from manifest — skip auth and parameterized)
                for ep in &svc.endpoints {
                    if ep.method != "GET" { continue; }
                    if ep.path.contains("auth") || ep.path.contains(":id") || ep.path.contains(":cat") { continue; }
                    if ep.path.contains("search") { continue; } // already tried
                    let url = format!("{}{}", base, ep.path);
                    if !urls_to_try.contains(&url) {
                        urls_to_try.push(url);
                    }
                }

                // 3. Common feed paths as last resort
                for fb in &["/uadp/v1/feed", "/uadp/v1/feed/latest", "/uadp/v1/recently-played",
                    "/uadp/v1/trending", "/uadp/v1/liked", "/uadp/v1/products/search?q=popular"] {
                    let url = format!("{}{}", base, fb);
                    if !urls_to_try.contains(&url) {
                        urls_to_try.push(url);
                    }
                }

                // Try each URL until we find data
                for url in &urls_to_try {
                    tracing::debug!("[mind] → {} trying: {}", svc.id, url);
                    if let Ok(resp) = http.get(url)
                        .header("Authorization", format!("Bearer {}", auth_token))
                        .timeout(std::time::Duration::from_secs(4))
                        .send().await
                    {
                        if let Ok(d) = resp.json::<serde_json::Value>().await {
                            let count = d.get("items").and_then(|v| v.as_array()).map(|a| a.len())
                                .or_else(|| d.get("accounts").and_then(|v| v.as_array()).map(|a| a.len()))
                                .or_else(|| d.get("tracks").and_then(|v| v.as_array()).map(|a| a.len()))
                                .unwrap_or(0);
                            if count > 0 {
                                tracing::debug!("[mind] → {} ✓ {} items from {}", svc.id, count, url);
                                return (svc, d);
                            }
                        }
                    }
                }

                (svc, serde_json::json!({}))
            }
        }).collect();

        let results = futures::future::join_all(futs).await;

        // Emit results with hints
        for (svc, data) in &results {
            let item_count = data.get("items").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
            let has_error = data.get("error").and_then(|v| v.as_str()).is_some();
            tracing::debug!("[mind] emitting {} → {} items, error={}", svc.id, item_count, has_error);

            let _ = app.emit("agent:action_result", serde_json::json!({
                "results": [{
                    "action": svc.id,
                    "service": svc.id,
                    "success": !has_error,
                    "data": data,
                    "error": null,
                    "hints": svc.hints
                }]
            }));
        }

        // Build data-aware summary for LLM
        let mut data_summary = String::new();
        for (svc, data) in &results {
            let items = data.get("items").and_then(|v| v.as_array());
            let count = items.map(|a| a.len()).unwrap_or(0);

            data_summary.push_str(&format!("\n{} ({}):", svc.name, svc.category));

            if svc.category.contains("banking") {
                if let Some(items) = items {
                    for acc in items.iter().take(3) {
                        let label = acc["label"].as_str().or(acc["type"].as_str()).unwrap_or("Account");
                        let bal = acc["balance"].get("value").and_then(|v| v.as_f64())
                            .or(acc["balance"].as_f64()).unwrap_or(0.0);
                        data_summary.push_str(&format!("\n  - {} ${:.2} MXN", label, bal));
                    }
                }
            } else if count > 0 {
                data_summary.push_str(&format!(" {} items found.", count));
                if let Some(items) = items {
                    for item in items.iter().take(3) {
                        let title = item["title"].as_str().or(item["label"].as_str()).unwrap_or("");
                        if !title.is_empty() {
                            data_summary.push_str(&format!("\n  - {}", title));
                            if let Some(ch) = item["channel"].as_object() {
                                if let Some(name) = ch.get("name").and_then(|v| v.as_str()) {
                                    data_summary.push_str(&format!(" — {}", name));
                                }
                            }
                            if let Some(views) = item["views"].as_f64() {
                                data_summary.push_str(&format!(" ({:.0} views)", views));
                            }
                        }
                    }
                }
            } else {
                data_summary.push_str(" no results.");
            }
        }

        // Add source info for external services
        let external_svc: Vec<&UadpServiceEntry> = results.iter()
            .filter(|(svc, _)| svc.source == ServiceSource::External)
            .map(|(svc, _)| svc)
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

        let summary_prompt = format!(
            "The user asked: '{}'{}\n\nHere's what I found from their connected services:\n{}\n\n\
             Respond as Astral — friendly, warm, enthusiastic. Talk about the specific items found \
             (mention titles, channel names, amounts, etc.). The data is already shown in visual panels, \
             so don't list everything — highlight 2-3 interesting finds and suggest what else you could search. \
             Use conversation context to make relevant suggestions (e.g. if they mentioned buying, suggest prices). \
             Keep it to 2-3 sentences. Respond in the same language the user used.",
            user_input, history_block, data_summary
        );

        // Call LLM with usage tracking
        let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();
        let claude_model = std::env::var("CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-4-5".into());

        let (llm_response, usage) = if let Some(ref key) = anthropic_key {
            if !key.is_empty() && key.starts_with("sk-ant-") {
                self.call_anthropic(key, &claude_model, Self::ASTRAL_PERSONA, &summary_prompt).await
            } else {
                (self.call_llm_with_persona(&summary_prompt).await, None)
            }
        } else {
            (self.call_llm_with_persona(&summary_prompt).await, None)
        };

        let uadp_elapsed_ms = uadp_start.elapsed().as_millis();
        let services_called: Vec<&str> = services.iter().map(|s| s.id.as_str()).collect();
        let total_items: usize = results.iter()
            .filter_map(|(_, data)| data.get("items").and_then(|v| v.as_array()).map(|a| a.len()))
            .sum();

        // Attach UADP-specific metrics for benchmark comparison
        let final_usage = usage.map(|mut u| {
            u["search_mode"] = serde_json::json!("uadp");
            u["response_time_ms"] = serde_json::json!(uadp_elapsed_ms);
            u["result_count"] = serde_json::json!(total_items);
            u["services_called"] = serde_json::json!(services_called);
            u["pages_crawled"] = serde_json::json!(0); // UADP doesn't crawl pages
            u["search_queries"] = serde_json::json!([query]);
            u
        });

        self.emit_response_with_usage(&llm_response, final_usage, app);

        Ok(())
    }

    // ── LLM helper ──────────────────────────────────────────────────────

    /// Astral system prompt — used for all LLM calls
    const ASTRAL_PERSONA: &'static str = "\
        You are Astral, the AI agent inside the Astral browser by PerseuSoft. \
        Your name is Astral — always refer to yourself as Astral.\n\
        You are warm, friendly, enthusiastic, and conversational — like a smart friend who knows all the services.\n\
        You can help users find videos (Stream), check banking (Orbit), shop for products (Market), \
        read news (Herald), play music (Lyra), manage email (Echo), check calendar (Atlas), \
        get directions (Compass), order food (Flame), and more.\n\
        Keep responses to 2-3 sentences. Be specific — mention actual titles, names, and numbers from the data.\n\
        Always respond in the same language the user writes in.\n\
        Never say 'Data loaded' or generic robot messages. Be a friend.";

    /// Call LLM with Astral persona. Supports Anthropic (Claude) and OpenAI-compatible APIs.
    async fn call_llm_with_persona(&self, prompt: &str) -> String {
        // Check for Anthropic API key first (preferred)
        let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();
        let claude_model = std::env::var("CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-4-5".into());

        if let Some(ref api_key) = anthropic_key {
            if !api_key.is_empty() && api_key.starts_with("sk-ant-") {
                tracing::info!("[mind] Using Claude ({}) via Anthropic API", claude_model);
                let (text, _usage) = self.call_anthropic(api_key, &claude_model, Self::ASTRAL_PERSONA, prompt).await;
                return text;
            }
        }

        tracing::info!("[mind] Using OpenAI-compat ({}) — no ANTHROPIC_API_KEY found", self.config.llm_model);

        // Fallback to OpenAI-compatible endpoint (NVIDIA, etc.)
        if self.config.llm_api_key.as_ref().map_or(true, |k| k.is_empty()) {
            return "I found some results for you! Check the panels on the left.".to_string();
        }

        let model = {
            let ov = self.model_override.read().await;
            ov.clone().unwrap_or_else(|| self.config.llm_model.clone())
        };
        self.call_openai_compat(&model, Self::ASTRAL_PERSONA, prompt).await
    }

    /// Call Anthropic Messages API (Claude). Returns (text, usage_json).
    async fn call_anthropic(&self, api_key: &str, model: &str, system: &str, user_msg: &str) -> (String, Option<serde_json::Value>) {
        let body = serde_json::json!({
            "model": model,
            "max_tokens": 300,
            "system": system,
            "messages": [
                {"role": "user", "content": user_msg}
            ]
        });

        tracing::info!("[mind] → Claude ({}) prompt: {}...", model, &user_msg[..user_msg.len().min(80)]);

        match self.http.post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .json(&body)
            .timeout(std::time::Duration::from_secs(15))
            .send().await
        {
            Ok(resp) => {
                let text = resp.text().await.unwrap_or_default();
                let raw: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();

                // Build usage info
                let usage_json = raw.get("usage").map(|usage| {
                    let input_tokens = usage["input_tokens"].as_u64().unwrap_or(0);
                    let output_tokens = usage["output_tokens"].as_u64().unwrap_or(0);
                    let total = input_tokens + output_tokens;

                    // Pricing per MTok
                    let (input_rate, output_rate) = if model.contains("haiku") {
                        (0.80, 4.00)
                    } else if model.contains("sonnet") {
                        (3.00, 15.00)
                    } else {
                        (15.00, 75.00)
                    };
                    let cost = (input_tokens as f64 * input_rate / 1_000_000.0)
                             + (output_tokens as f64 * output_rate / 1_000_000.0);

                    tracing::info!(
                        "[mind] ← Claude: {} in + {} out = {} tokens (${:.6}) [{}]",
                        input_tokens, output_tokens, total, cost, model
                    );

                    serde_json::json!({
                        "prompt_tokens": input_tokens,
                        "completion_tokens": output_tokens,
                        "total_tokens": total,
                        "cost_usd": cost,
                        "model": model
                    })
                });

                // Anthropic response: { "content": [{"type": "text", "text": "..."}] }
                if let Some(content) = raw["content"].as_array() {
                    if let Some(first) = content.first() {
                        if let Some(response_text) = first["text"].as_str() {
                            tracing::info!("[mind] ← Claude: {}", &response_text[..response_text.len().min(120)]);
                            return (response_text.to_string(), usage_json);
                        }
                    }
                }

                if let Some(err) = raw["error"]["message"].as_str() {
                    tracing::error!("[mind] Claude error: {}", err);
                }

                ("I found some results! Take a look at the panels.".to_string(), None)
            }
            Err(e) => {
                tracing::error!("[mind] Claude request failed: {}", e);
                ("I found some results! Check the panels on the left.".to_string(), None)
            }
        }
    }

    /// Call OpenAI-compatible API (NVIDIA, Mistral, etc.)
    async fn call_openai_compat(&self, model: &str, system: &str, user_msg: &str) -> String {
        let url = format!("{}/chat/completions", self.config.llm_endpoint.trim_end_matches('/'));
        let body = serde_json::json!({
            "model": model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user_msg}
            ],
            "max_tokens": 250,
            "temperature": 0.8,
        });

        let mut req = self.http.post(&url).json(&body)
            .timeout(std::time::Duration::from_secs(15));
        if let Some(ref key) = self.config.llm_api_key { req = req.bearer_auth(key); }

        match req.send().await {
            Ok(resp) => {
                let text = resp.text().await.unwrap_or_default();
                let raw: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
                raw["choices"][0]["message"]["content"].as_str()
                    .or_else(|| raw["choices"][0]["message"]["reasoning_content"].as_str())
                    .unwrap_or("I found some results! Take a look at the panels.")
                    .to_string()
            }
            Err(e) => {
                tracing::warn!("[mind] OpenAI-compat call failed: {}", e);
                "I found some results! Check the panels on the left.".to_string()
            }
        }
    }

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

    /// Process a conversational input — go straight to LLM without service matching.
    async fn process_conversation(
        &self,
        content: &str,
        app: &tauri::AppHandle,
    ) -> Result<(), MindError> {
        let registry_summary = {
            let reg = self.registry.read().await;
            let svc_list: Vec<String> = reg.services.values()
                .map(|s| format!("{} ({})", s.name, s.category))
                .collect();
            if svc_list.is_empty() {
                "No services connected yet.".to_string()
            } else {
                format!("Connected services: {}", svc_list.join(", "))
            }
        };

        let system = format!(
            "{}\n\n{}\n\n\
             When greeting users, introduce yourself as Astral and mention 2-3 things you can do. \
             Vary your greetings — never repeat the same one. \
             When users ask what you can do, list your capabilities with enthusiasm.\n\
             If the user seems to want data but you're not sure which service, suggest options.",
            Self::ASTRAL_PERSONA, registry_summary
        );

        let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();
        let claude_model = std::env::var("CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-4-5".into());

        let (response, usage) = if let Some(ref key) = anthropic_key {
            if !key.is_empty() && key.starts_with("sk-ant-") {
                self.call_anthropic(key, &claude_model, &system, content).await
            } else {
                (self.call_openai_compat(&self.config.llm_model, &system, content).await, None)
            }
        } else {
            (self.call_openai_compat(&self.config.llm_model, &system, content).await, None)
        };

        self.emit_response_with_usage(&response, usage, app);
        Ok(())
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
        let basic = Self::extract_query(input);
        if basic != "latest" && !basic.is_empty() {
            return basic;
        }

        // Basic extraction failed — use history context
        let history = self.get_history_context().await;
        if history.is_empty() {
            return basic;
        }

        // Ask Claude to extract the topic from context
        let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();
        if let Some(ref key) = anthropic_key {
            if !key.is_empty() && key.starts_with("sk-ant-") {
                let claude_model = std::env::var("CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-4-5".into());
                let prompt = format!(
                    "Previous messages:\n{}\n\nCurrent message: \"{}\"\n\n\
                     Extract the main topic/subject the user wants to search for. \
                     Reply with ONLY the search keywords (2-4 words max). No explanation.",
                    history, input
                );
                let (result, _) = self.call_anthropic(key, &claude_model,
                    "You extract search queries from conversations. Reply with ONLY the keywords.",
                    &prompt).await;
                let cleaned = result.trim().trim_matches('"').to_string();
                if !cleaned.is_empty() && cleaned.len() < 50 {
                    tracing::info!("[mind] context-aware query: '{}' (from: '{}')", cleaned, input);
                    return cleaned;
                }
            }
        }

        basic
    }

    /// Process conversation with history context
    async fn process_conversation_with_history(
        &self,
        content: &str,
        history: &str,
        app: &tauri::AppHandle,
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
            Self::ASTRAL_PERSONA, registry_summary, history_block
        );

        let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();
        let claude_model = std::env::var("CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-4-5".into());

        let (response, usage) = if let Some(ref key) = anthropic_key {
            if !key.is_empty() && key.starts_with("sk-ant-") {
                self.call_anthropic(key, &claude_model, &system, content).await
            } else {
                (self.call_openai_compat(&self.config.llm_model, &system, content).await, None)
            }
        } else {
            (self.call_openai_compat(&self.config.llm_model, &system, content).await, None)
        };

        self.emit_response_with_usage(&response, usage, app);
        Ok(())
    }

    // ── Web search (Anthropic web_search tool) ────────────────────────────

    /// Process a web search query using Anthropic's native web_search tool.
    /// This is the realistic benchmark: Claude searches the web, reads pages,
    /// and synthesizes — exactly how current AI assistants work.
    /// We track every token to compare against UADP's structured JSON approach.
    async fn process_web_search(
        &self,
        query: &str,
        user_input: &str,
        app: &tauri::AppHandle,
    ) -> Result<(), MindError> {
        let start = std::time::Instant::now();

        let anthropic_key = match std::env::var("ANTHROPIC_API_KEY").ok() {
            Some(k) if !k.is_empty() && k.starts_with("sk-ant-") => k,
            _ => {
                self.emit_response("Web search requires an Anthropic API key. Set ANTHROPIC_API_KEY in .env", app);
                return Ok(());
            }
        };

        // Use a capable model for web search (tool use requires at least haiku)
        let claude_model = std::env::var("CLAUDE_MODEL")
            .unwrap_or_else(|_| "claude-haiku-4-5".into());

        // Tell frontend we're searching
        let _ = app.emit(
            "agent:searching",
            serde_json::json!({
                "services": ["web"],
                "query": query
            }),
        );

        // Build the request with Anthropic's native web_search tool
        let body = serde_json::json!({
            "model": claude_model,
            "max_tokens": 1024,
            "system": format!(
                "{}\n\n\
                 You are in WEB SEARCH mode. Use the web_search tool to find real information.\n\
                 Search thoroughly, then synthesize what you found.\n\
                 Always cite sources with their domain names.\n\
                 Respond in the same language the user writes in.",
                Self::ASTRAL_PERSONA
            ),
            "tools": [
                {
                    "type": "web_search_20250305",
                    "name": "web_search",
                    "max_uses": 5
                }
            ],
            "messages": [
                {"role": "user", "content": user_input}
            ]
        });

        tracing::info!("[mind:web] → Claude web_search ({}) query: {}", claude_model, user_input);

        let resp = match self.http.post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", &anthropic_key)
            .header("anthropic-version", "2025-01-01")
            .header("content-type", "application/json")
            .json(&body)
            .timeout(std::time::Duration::from_secs(30))
            .send().await
        {
            Ok(r) => r,
            Err(e) => {
                tracing::error!("[mind:web] Anthropic request failed: {}", e);
                self.emit_response(&format!("Web search failed: {}", e), app);
                return Ok(());
            }
        };

        let elapsed_ms = start.elapsed().as_millis();
        let text = resp.text().await.unwrap_or_default();
        let raw: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();

        // Check for API errors
        if let Some(err) = raw["error"]["message"].as_str() {
            tracing::error!("[mind:web] Claude error: {}", err);
            self.emit_response(&format!("Web search error: {}", err), app);
            return Ok(());
        }

        // Extract usage metrics
        let usage = raw.get("usage").map(|u| {
            let input_tokens = u["input_tokens"].as_u64().unwrap_or(0);
            let output_tokens = u["output_tokens"].as_u64().unwrap_or(0);
            let total = input_tokens + output_tokens;

            // Pricing per MTok
            let (input_rate, output_rate) = if claude_model.contains("haiku") {
                (0.80, 4.00)
            } else if claude_model.contains("sonnet") {
                (3.00, 15.00)
            } else {
                (15.00, 75.00)
            };
            let cost = (input_tokens as f64 * input_rate / 1_000_000.0)
                     + (output_tokens as f64 * output_rate / 1_000_000.0);

            tracing::info!(
                "[mind:web] ← Claude web_search: {} in + {} out = {} tokens (${:.6}) [{}] in {}ms",
                input_tokens, output_tokens, total, cost, claude_model, elapsed_ms
            );

            cost
        });

        // Parse content blocks — extract web results and text response
        let content = raw["content"].as_array();
        let mut response_text = String::new();
        let mut web_results: Vec<serde_json::Value> = Vec::new();
        let mut search_queries_used: Vec<String> = Vec::new();
        let mut pages_crawled = 0u64;

        if let Some(blocks) = content {
            for block in blocks {
                let block_type = block["type"].as_str().unwrap_or("");

                match block_type {
                    "text" => {
                        if let Some(t) = block["text"].as_str() {
                            response_text.push_str(t);
                        }
                    }
                    "web_search_tool_result" => {
                        // Extract search results from the tool result
                        if let Some(search_content) = block["content"].as_array() {
                            for item in search_content {
                                let item_type = item["type"].as_str().unwrap_or("");
                                match item_type {
                                    "web_search_result" => {
                                        let title = item["title"].as_str().unwrap_or("").to_string();
                                        let url = item["url"].as_str().unwrap_or("").to_string();
                                        let snippet = item["encrypted_content"].as_str()
                                            .or_else(|| item["page_snippet"].as_str())
                                            .unwrap_or("").to_string();

                                        let domain = url::Url::parse(&url)
                                            .map(|u| u.host_str().unwrap_or("").replace("www.", ""))
                                            .unwrap_or_default();

                                        let ts = std::time::SystemTime::now()
                                            .duration_since(std::time::UNIX_EPOCH)
                                            .unwrap_or_default().as_secs();

                                        if !title.is_empty() {
                                            pages_crawled += 1;
                                            web_results.push(serde_json::json!({
                                                "uadp_type": "uadp:web_result",
                                                "id": format!("web-{}-{}", web_results.len(), ts),
                                                "ts": ts,
                                                "label": title,
                                                "title": title,
                                                "url": url,
                                                "snippet": snippet,
                                                "source_domain": domain,
                                                "favicon_url": format!(
                                                    "https://www.google.com/s2/favicons?domain={}&sz=32",
                                                    domain
                                                ),
                                            }));
                                        }
                                    }
                                    "web_search_query" => {
                                        if let Some(q) = item["query"].as_str() {
                                            search_queries_used.push(q.to_string());
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                    "server_tool_use" => {
                        // The search tool invocation itself — log the query
                        if block["name"].as_str() == Some("web_search") {
                            if let Some(q) = block["input"]["query"].as_str() {
                                search_queries_used.push(q.to_string());
                                tracing::info!("[mind:web] search query: '{}'", q);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }

        tracing::info!(
            "[mind:web] {} results, {} searches ({:?}), {}ms",
            web_results.len(), search_queries_used.len(), search_queries_used, elapsed_ms
        );

        // Emit web results as data panels (so the user can see them)
        if !web_results.is_empty() {
            let _ = app.emit(
                "agent:action_result",
                serde_json::json!({
                    "results": [{
                        "action": "web_search",
                        "service": "web",
                        "success": true,
                        "data": { "items": &web_results },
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

        // Build usage JSON with full web search metrics
        let input_tokens = raw.pointer("/usage/input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
        let output_tokens = raw.pointer("/usage/output_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
        let total_tokens = input_tokens + output_tokens;

        let (input_rate, output_rate) = if claude_model.contains("haiku") {
            (0.80, 4.00)
        } else if claude_model.contains("sonnet") {
            (3.00, 15.00)
        } else {
            (15.00, 75.00)
        };
        let cost = (input_tokens as f64 * input_rate / 1_000_000.0)
                 + (output_tokens as f64 * output_rate / 1_000_000.0);

        let final_usage = serde_json::json!({
            "search_mode": "web",
            "prompt_tokens": input_tokens,
            "completion_tokens": output_tokens,
            "total_tokens": total_tokens,
            "cost_usd": cost,
            "model": claude_model,
            "response_time_ms": elapsed_ms,
            "result_count": web_results.len(),
            "search_queries": search_queries_used,
            "pages_crawled": pages_crawled,
        });

        if response_text.is_empty() {
            response_text = "I searched the web but couldn't synthesize a response. Check the results panel!".to_string();
        }

        self.emit_response_with_usage(&response_text, Some(final_usage), app);
        Ok(())
    }

    fn emit_response(&self, content: &str, app: &tauri::AppHandle) {
        self.emit_response_with_usage(content, None, app);
    }

    fn emit_response_with_usage(&self, content: &str, usage: Option<serde_json::Value>, app: &tauri::AppHandle) {
        tracing::debug!("response: {}...", &content[..content.len().min(80)]);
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
        })).collect()
    }

    pub async fn set_model(&self, model: String) {
        *self.model_override.write().await = Some(model);
    }

    pub async fn model(&self) -> String {
        self.model_override.read().await.clone()
            .unwrap_or_else(|| self.config.llm_model.clone())
    }
}
