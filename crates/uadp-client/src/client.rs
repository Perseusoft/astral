//! Core UADP HTTP client with routing logic.
//!
//! The client decides whether to use native UADP endpoints or fall back
//! to the scraping adapter based on the service manifest.

use crate::manifest::{Manifest, ManifestCache};
use crate::scraping::ScrapingAdapter;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Errors that can occur during UADP client operations.
#[derive(Debug, thiserror::Error)]
pub enum UadpClientError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("manifest error: {0}")]
    Manifest(String),

    #[error("action not found: {0}")]
    ActionNotFound(String),

    #[error("scraping error: {0}")]
    Scraping(String),

    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

/// A normalized UADP response returned by both native and scraping paths.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UadpResponse {
    /// The UADP type of the response items (e.g., "uadp:post", "uadp:transaction").
    pub uadp_type: String,
    /// The response data items.
    pub items: Vec<Value>,
    /// Pagination cursor for the next page, if any.
    pub next_cursor: Option<String>,
}

/// Main UADP client that routes requests to native endpoints or scraping fallback.
pub struct UadpClient {
    http: reqwest::Client,
    manifest_cache: ManifestCache,
    scraping_adapter: ScrapingAdapter,
}

impl UadpClient {
    /// Create a new UadpClient.
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::new(),
            manifest_cache: ManifestCache::new(),
            scraping_adapter: ScrapingAdapter::new(),
        }
    }

    /// Execute a UADP action against a service.
    ///
    /// Routes to native UADP endpoint if the service has a manifest with
    /// native support, otherwise falls back to the scraping adapter.
    pub async fn execute(
        &self,
        service: &str,
        action: &str,
        params: Value,
    ) -> Result<UadpResponse, UadpClientError> {
        // 1. Load manifest (from cache or fetch /.well-known/uadp.json)
        let manifest = self
            .manifest_cache
            .get_or_fetch(service)
            .await
            .map_err(|e| UadpClientError::Manifest(e.to_string()))?;

        // 2. Route based on whether the service supports native UADP
        if manifest.is_native_uadp() {
            self.fetch_native(service, action, params, &manifest).await
        } else {
            self.fetch_scraping(service, action, params).await
        }
    }

    /// Fetch data from a native UADP endpoint.
    async fn fetch_native(
        &self,
        _service: &str,
        action: &str,
        params: Value,
        manifest: &Manifest,
    ) -> Result<UadpResponse, UadpClientError> {
        let endpoint = manifest
            .endpoint_for_action(action)
            .ok_or_else(|| UadpClientError::ActionNotFound(action.to_string()))?;

        let _scopes = manifest.scopes_for_action(action);

        // In a full implementation, we would:
        // 1. Request a challenge from the service
        // 2. Sign a UADP token via the identity broker
        // 3. Attach the token as Authorization header
        // For M1, we make a direct request.
        let response = self
            .http
            .post(&endpoint)
            .json(&params)
            .send()
            .await?
            .json::<UadpResponse>()
            .await?;

        Ok(response)
    }

    /// Fetch data using the scraping adapter for non-UADP services.
    async fn fetch_scraping(
        &self,
        service: &str,
        action: &str,
        params: Value,
    ) -> Result<UadpResponse, UadpClientError> {
        self.scraping_adapter
            .scrape(service, action, params)
            .await
            .map_err(|e| UadpClientError::Scraping(e.to_string()))
    }
}

impl Default for UadpClient {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_uadp_response_serialization() {
        let response = UadpResponse {
            uadp_type: "uadp:post".to_string(),
            items: vec![serde_json::json!({"id": "1", "label": "Hello"})],
            next_cursor: None,
        };
        let json = serde_json::to_string(&response).unwrap();
        assert!(json.contains("uadp:post"));
    }
}
