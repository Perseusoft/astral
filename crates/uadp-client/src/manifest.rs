//! UADP manifest parsing and caching.
//!
//! Every UADP-compliant service publishes a manifest at `/.well-known/uadp.json`.
//! This module fetches, parses, and caches those manifests.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

/// Errors that can occur during manifest operations.
#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("failed to fetch manifest: {0}")]
    Fetch(String),

    #[error("failed to parse manifest: {0}")]
    Parse(String),
}

/// A UADP action definition from the manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionDef {
    /// The action identifier (e.g., "get_feed", "get_balance").
    pub name: String,
    /// The endpoint URL for this action.
    pub endpoint: String,
    /// HTTP method (GET, POST, etc.).
    pub method: String,
    /// Required permission scopes.
    pub scopes: Vec<String>,
    /// Description for AI agent consumption.
    pub description: Option<String>,
}

/// AI hints from the manifest, guiding agent behavior.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiHints {
    /// Preferred language for responses.
    pub locale: Option<String>,
    /// Rate limit guidance.
    pub rate_limit: Option<String>,
    /// Additional hints as key-value pairs.
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

/// A parsed UADP service manifest from `/.well-known/uadp.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    /// Service name.
    pub service_name: String,
    /// Service domain.
    pub domain: String,
    /// UADP protocol version supported.
    pub uadp_version: String,
    /// Whether this service supports native UADP (vs scraping-only).
    pub native_uadp: bool,
    /// Base URL for UADP API endpoints.
    pub base_url: String,
    /// Available actions.
    pub actions: Vec<ActionDef>,
    /// AI-specific hints.
    #[serde(default)]
    pub ai_hints: AiHints,
}

impl Manifest {
    /// Check if this service supports native UADP protocol.
    pub fn is_native_uadp(&self) -> bool {
        self.native_uadp
    }

    /// Get the full endpoint URL for a given action name.
    pub fn endpoint_for_action(&self, action: &str) -> Option<String> {
        self.actions
            .iter()
            .find(|a| a.name == action)
            .map(|a| format!("{}{}", self.base_url, a.endpoint))
    }

    /// Get the required scopes for a given action.
    pub fn scopes_for_action(&self, action: &str) -> Vec<String> {
        self.actions
            .iter()
            .find(|a| a.name == action)
            .map(|a| a.scopes.clone())
            .unwrap_or_default()
    }
}

/// Cache for fetched manifests, keyed by service domain.
pub struct ManifestCache {
    cache: Arc<RwLock<HashMap<String, Manifest>>>,
    http: reqwest::Client,
}

impl ManifestCache {
    /// Create a new empty manifest cache.
    pub fn new() -> Self {
        Self {
            cache: Arc::new(RwLock::new(HashMap::new())),
            http: reqwest::Client::new(),
        }
    }

    /// Get a manifest from cache, or fetch it from the service's well-known URL.
    pub async fn get_or_fetch(&self, service_domain: &str) -> Result<Manifest, ManifestError> {
        // Check cache first
        {
            let cache = self.cache.read().await;
            if let Some(manifest) = cache.get(service_domain) {
                return Ok(manifest.clone());
            }
        }

        // Fetch from well-known URL
        let url = format!("https://{}/.well-known/uadp.json", service_domain);
        let manifest = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| ManifestError::Fetch(e.to_string()))?
            .json::<Manifest>()
            .await
            .map_err(|e| ManifestError::Parse(e.to_string()))?;

        // Store in cache
        {
            let mut cache = self.cache.write().await;
            cache.insert(service_domain.to_string(), manifest.clone());
        }

        Ok(manifest)
    }

    /// Insert a manifest directly into the cache (useful for testing).
    pub async fn insert(&self, domain: &str, manifest: Manifest) {
        let mut cache = self.cache.write().await;
        cache.insert(domain.to_string(), manifest);
    }
}

impl Default for ManifestCache {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_manifest() -> Manifest {
        Manifest {
            service_name: "Test Service".to_string(),
            domain: "test.example.com".to_string(),
            uadp_version: "1.0".to_string(),
            native_uadp: true,
            base_url: "https://test.example.com/uadp/v1".to_string(),
            actions: vec![ActionDef {
                name: "get_feed".to_string(),
                endpoint: "/feed".to_string(),
                method: "GET".to_string(),
                scopes: vec!["read:feed".to_string()],
                description: Some("Get the user's feed".to_string()),
            }],
            ai_hints: AiHints::default(),
        }
    }

    #[test]
    fn test_endpoint_for_action() {
        let manifest = sample_manifest();
        let endpoint = manifest.endpoint_for_action("get_feed");
        assert_eq!(
            endpoint,
            Some("https://test.example.com/uadp/v1/feed".to_string())
        );
    }

    #[test]
    fn test_scopes_for_action() {
        let manifest = sample_manifest();
        let scopes = manifest.scopes_for_action("get_feed");
        assert_eq!(scopes, vec!["read:feed"]);
    }

    #[test]
    fn test_unknown_action_returns_none() {
        let manifest = sample_manifest();
        assert!(manifest.endpoint_for_action("nonexistent").is_none());
    }
}
