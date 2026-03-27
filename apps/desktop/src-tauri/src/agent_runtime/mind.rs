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
                    eprintln!("[registry] keyword '{}' → {} ({})", kw, svc.id, svc.base_url);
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
        c if c.contains("social") && c.contains("visual") => vec!["instagram", "insta", "reels", "reel", "tiktok", "photos", "stories", "selfie"],
        c if c.contains("social") => vec!["post", "posts", "social", "feed"],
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

/// UADP authentication state — shared across all Cosmos services.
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
}

impl AstralMind {
    pub fn new(config: MindConfig, _sentinel: SentinelClient) -> Self {
        eprintln!("[mind] model={}", config.llm_model);

        // Try to resolve a persistent registry path
        let registry_path: Option<std::path::PathBuf> = dirs::data_dir()
            .map(|d| d.join("astral").join("uadp_registry.json"));

        let auth_email = std::env::var("UADP_USER_EMAIL")
            .unwrap_or_else(|_| "jose.espana@perseusoft.tech".into());

        Self {
            config,
            http: reqwest::Client::builder().timeout(std::time::Duration::from_secs(30)).build().unwrap(),
            registry: Arc::new(RwLock::new(ServiceRegistry::default())),
            discovered: Arc::new(RwLock::new(false)),
            registry_path,
            auth: Arc::new(RwLock::new(UadpAuth { email: auth_email, ..Default::default() })),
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
                        eprintln!("[mind] loaded {} external services from registry", external_count);
                    }
                }
            }
            Err(e) => eprintln!("[mind] failed to load registry: {}", e),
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
                    eprintln!("[mind] failed to save registry: {}", e);
                }
            }
            Err(e) => eprintln!("[mind] failed to serialize registry: {}", e),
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

        eprintln!("[auth] authenticating...");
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
                        eprintln!("[auth] registered — got passkey");
                    }
                }
            }
        }

        if auth.passkey.is_empty() {
            eprintln!("[auth] failed to get passkey");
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
                    eprintln!("[auth] logged in — token valid for {}s", expires_in);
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
        eprintln!("[discovery] probing {}", manifest_url);

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build().ok()?;

        let resp = client.get(&manifest_url).send().await.ok()?;
        if !resp.status().is_success() {
            eprintln!("[discovery] {} → {}", manifest_url, resp.status());
            return None;
        }

        let manifest: serde_json::Value = resp.json().await.ok()?;

        // Validate: must have at minimum a category or endpoints
        if manifest.get("category").is_none() && manifest.get("endpoints").is_none() {
            eprintln!("[discovery] {} → invalid manifest (no category/endpoints)", base_url);
            return None;
        }

        eprintln!("[discovery] ✓ {} — valid UADP manifest", base_url);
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

        eprintln!("[mind] discovering UADP services...");

        // Load previously discovered external services
        self.load_registry().await;

        // Probe all Cosmos services in parallel
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_millis(800)).build().unwrap();

        let futs: Vec<_> = COSMOS_SERVICES.iter().map(|&(id, port)| {
            let c = client.clone();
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
            eprintln!("[registry] + {} ({}) — {} keywords, {} endpoints",
                entry.id, entry.category, entry.keywords.len(), entry.endpoints.len());
            reg.services.insert(entry.id.clone(), entry);
            count += 1;
        }

        *self.discovered.write().await = true;
        let external_count = reg.services.values().filter(|s| s.source == ServiceSource::External).count();
        eprintln!("[mind] registry: {} cosmos + {} external services", count, external_count);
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
                eprintln!("[discovery] {} already registered", domain);
                return true;
            }
        }

        // Probe for UADP manifest
        let manifest = match self.probe_uadp(&base_url).await {
            Some(m) => m,
            None => {
                eprintln!("[discovery] {} — no UADP manifest found", domain);
                return false;
            }
        };

        // Register the service
        let id = domain.replace("https://", "").replace("http://", "")
            .trim_end_matches('/').replace('.', "-").replace('/', "-");
        let entry = Self::parse_manifest(&id, &base_url, &manifest, ServiceSource::External);

        eprintln!("[discovery] ✓ registered {} as '{}' ({}) — {} endpoints",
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
        let stop: std::collections::HashSet<&str> = [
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
        ].into_iter().collect();

        let words: Vec<&str> = input.split_whitespace()
            .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
            .filter(|w| w.len() > 1 && !stop.contains(w.to_lowercase().as_str()))
            .collect();

        let query = words.join(" ");
        eprintln!("[mind] extracted query: '{}' from '{}'", query, input);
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

        let response = self.call_llm_simple(&prompt).await;

        // Parse JSON array from response
        let trimmed = response.trim();
        // Find the array in the response (LLM might add text around it)
        let start = trimmed.find('[');
        let end = trimmed.rfind(']');

        if let (Some(s), Some(e)) = (start, end) {
            if let Ok(domains) = serde_json::from_str::<Vec<String>>(&trimmed[s..=e]) {
                eprintln!("[discovery] LLM suggested domains: {:?}", domains);
                return domains;
            }
        }

        eprintln!("[discovery] failed to parse LLM domain suggestions: {}", trimmed);
        Vec::new()
    }

    // ── Main process pipeline ───────────────────────────────────────────

    pub async fn process(
        &self,
        input: super::input::UnifiedInput,
        _agent_id: String,
        app: tauri::AppHandle,
    ) -> Result<(), MindError> {
        eprintln!("[mind] input: {}", input.content);

        self.ensure_discovered().await;
        self.ensure_auth().await;

        let query = Self::extract_query(&input.content);

        // 1. Match against registered services (Cosmos + external)
        let matched: Vec<UadpServiceEntry>;
        {
            let reg = self.registry.read().await;
            matched = reg.match_services(&input.content).into_iter().cloned().collect();
        }

        eprintln!("[mind] matched {} services for query '{}': {:?}",
            matched.len(), query, matched.iter().map(|s| &s.id).collect::<Vec<_>>());

        if !matched.is_empty() {
            return self.process_matched_services(&matched, &query, &input.content, &app).await;
        }

        // 2. No match — try UADP discovery
        eprintln!("[mind] no services matched, attempting UADP discovery...");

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
                eprintln!("[discovery] discovered {} new UADP services!", discovered_count);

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
        eprintln!("[mind] no UADP services found, using LLM for conversation");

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
            "You are Astral, an AI-agent-driven browser that accesses data through the UADP protocol. \
             {}\n\
             If the user asks for data that none of the connected services can provide, suggest they \
             try asking for specific service types (videos, music, banking, news, etc.).\n\
             Respond in the same language the user writes in. Be concise.",
            registry_summary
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
                    .unwrap_or("I'm here to help. Try asking about your services — videos, tweets, banking, music, and more.");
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
        // Tell frontend we're searching
        let svc_names: Vec<&str> = services.iter().map(|s| s.id.as_str()).collect();
        let svc_sources: Vec<String> = services.iter()
            .map(|s| format!("{}({})", s.id, if s.source == ServiceSource::External { "ext" } else { "cosmos" }))
            .collect();
        eprintln!("[mind] searching: {:?}", svc_sources);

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
                    eprintln!("[mind] → {} {}", svc.id, url);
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

                // Smart search
                let words: Vec<&str> = q.split_whitespace().collect();
                let mut queries_to_try = vec![q.replace(' ', "+")];
                for i in (1..words.len()).rev() {
                    queries_to_try.push(words[..i].join("+"));
                }
                for w in &words {
                    if w.len() > 2 && !queries_to_try.contains(&w.to_string()) {
                        queries_to_try.push(w.to_string());
                    }
                }

                for attempt in &queries_to_try {
                    let url = if search_path.contains('?') {
                        format!("{}{}&q={}", base, search_path, attempt)
                    } else {
                        format!("{}{}?q={}", base, search_path, attempt)
                    };
                    eprintln!("[mind] → {} search q={}", svc.id, attempt);
                    if let Ok(resp) = http.get(&url)
                        .header("Authorization", format!("Bearer {}", auth_token))
                        .timeout(std::time::Duration::from_secs(4))
                        .send().await
                    {
                        if let Ok(d) = resp.json::<serde_json::Value>().await {
                            let count = d.get("items").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
                            if count > 0 {
                                eprintln!("[mind] → {} found {} items with q={}", svc.id, count, attempt);
                                return (svc, d);
                            }
                        }
                    }
                }

                // Fallbacks
                eprintln!("[mind] → {} search empty, trying fallbacks", svc.id);
                for ep in &svc.endpoints {
                    let url = format!("{}{}", base, ep.path);
                    if let Ok(resp) = http.get(&url)
                        .header("Authorization", format!("Bearer {}", auth_token))
                        .timeout(std::time::Duration::from_secs(3))
                        .send().await
                    {
                        if let Ok(d) = resp.json::<serde_json::Value>().await {
                            let count = d.get("items").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
                            if count > 0 {
                                eprintln!("[mind] → {} fallback {} found {} items", svc.id, ep.path, count);
                                return (svc, d);
                            }
                        }
                    }
                }

                // Cosmos-specific last resort
                if svc.source == ServiceSource::Cosmos {
                    let fallbacks = ["/uadp/v1/feed", "/uadp/v1/feed/latest", "/uadp/v1/recently-played",
                        "/uadp/v1/trending", "/uadp/v1/playlists", "/uadp/v1/products/search?q=popular"];
                    for fb in &fallbacks {
                        let url = format!("{}{}", base, fb);
                        if let Ok(resp) = http.get(&url)
                            .header("Authorization", format!("Bearer {}", auth_token))
                            .timeout(std::time::Duration::from_secs(3))
                            .send().await
                        {
                            if let Ok(d) = resp.json::<serde_json::Value>().await {
                                let count = d.get("items").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
                                if count > 0 { return (svc, d); }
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
            eprintln!("[mind] emitting {} → {} items, error={}", svc.id, item_count, has_error);

            let _ = app.emit("agent:action_result", serde_json::json!({
                "results": [{
                    "success": !has_error,
                    "data": data,
                    "action": { "service_id": svc.id },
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

        let summary_prompt = format!(
            "The user asked: '{}'\n\nHere's what I found from their connected services:\n{}\n\n\
             Give a helpful 2-3 sentence summary. Reference the actual data (titles, amounts). \
             The data is already displayed visually in panels, so don't list everything — highlight what's most relevant. \
             Respond in the same language the user used.",
            user_input, data_summary
        );

        let llm_response = self.call_llm_simple(&summary_prompt).await;
        self.emit_response(&llm_response, app);

        Ok(())
    }

    // ── LLM helper ──────────────────────────────────────────────────────

    async fn call_llm_simple(&self, prompt: &str) -> String {
        let url = format!("{}/chat/completions", self.config.llm_endpoint.trim_end_matches('/'));
        let body = serde_json::json!({
            "model": self.config.llm_model,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": 200,
            "temperature": 0.5,
        });

        let mut req = self.http.post(&url).json(&body);
        if let Some(ref key) = self.config.llm_api_key { req = req.bearer_auth(key); }

        match req.send().await {
            Ok(resp) => {
                let text = resp.text().await.unwrap_or_default();
                let raw: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
                raw["choices"][0]["message"]["content"].as_str()
                    .or_else(|| raw["choices"][0]["message"]["reasoning_content"].as_str())
                    .unwrap_or("Done.")
                    .to_string()
            }
            Err(_) => "Data loaded.".to_string(),
        }
    }

    fn emit_response(&self, content: &str, app: &tauri::AppHandle) {
        eprintln!("[mind] response: {}...", &content[..content.len().min(80)]);
        for chunk in content.chars().collect::<Vec<_>>().chunks(4) {
            let token: String = chunk.iter().collect();
            let _ = app.emit("agent:token", serde_json::json!({"token": token, "done": false}));
        }
        let _ = app.emit("agent:token", serde_json::json!({"token": "", "done": true}));
        let _ = app.emit("agent:response", serde_json::json!({"text": content, "modality": "text"}));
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
            "source": format!("{:?}", s.source),
            "endpoints": s.endpoints.len(),
            "keywords": s.keywords,
        })).collect()
    }

    pub async fn set_model(&self, _model: String) {}
    pub async fn model(&self) -> String { self.config.llm_model.clone() }
}
