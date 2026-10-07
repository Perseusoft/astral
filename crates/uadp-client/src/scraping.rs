//! Scraping adapter for non-UADP services.
//!
//! For services that do not yet support the UADP protocol, this adapter is
//! meant to know *where* a service's pages are (which URL answers which
//! action) and fetch them. It does not transform them: HTML → UADP lives in
//! `crates/prism`, which reads what a page declares (JSON-LD, OpenGraph) before
//! it reads the page's shape, and marks every object it produces with
//! `derived` (`UADP_Flexibility.md` §24) so a transformation can never pass as
//! a publication.
//!
//! Still a placeholder (M4): there are no `adapters/*.yaml` yet, and
//! `infer_uadp_type` below — a type guessed from the service's *name* — is the
//! exact move prism forbids. It stays only because nothing calls `scrape` for
//! real; when per-service rules arrive they are prism's `structure` rung with
//! a signal naming the rule set, not a second transformer.

use crate::client::UadpResponse;
use serde_json::Value;

/// Errors that can occur during scraping operations.
#[derive(Debug, thiserror::Error)]
pub enum ScrapingError {
    #[error("no adapter found for service: {0}")]
    NoAdapter(String),

    #[error("HTTP request failed: {0}")]
    Http(String),

    #[error("failed to parse HTML: {0}")]
    Parse(String),

    #[error("extraction failed: {0}")]
    Extraction(String),
}

/// Adapter that scrapes non-UADP websites and normalizes data into UADP format.
///
/// In production, this loads YAML rules from `adapters/<service>.yaml` and uses
/// them to navigate and extract structured data. For M1, this returns placeholder data.
pub struct ScrapingAdapter {
    #[allow(dead_code)]
    http: reqwest::Client,
}

impl ScrapingAdapter {
    /// Create a new scraping adapter.
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::new(),
        }
    }

    /// Scrape a service and return normalized UADP data.
    ///
    /// Loads the adapter YAML for the given service, fetches the appropriate
    /// pages, extracts data using CSS selectors, and normalizes it into
    /// UADP schema types.
    pub async fn scrape(
        &self,
        service: &str,
        action: &str,
        _params: Value,
    ) -> Result<UadpResponse, ScrapingError> {
        // M1 placeholder: return empty response with appropriate type
        // In production, we would:
        // 1. Load adapters/<service>.yaml
        // 2. Find the URL pattern for this action
        // 3. Fetch the page via HTTP
        // 4. Parse HTML with scraper crate
        // 5. Extract data using CSS selectors from the adapter YAML
        // 6. Map extracted fields to UADP schema types

        let uadp_type = self.infer_uadp_type(service, action);

        Ok(UadpResponse {
            uadp_type,
            items: Vec::new(),
            next_cursor: None,
            // A scraped page states no language of its own: the adapter reads
            // HTML rather than a UADP endpoint. `UadpClient` records that as
            // unknown when a preference was in force.
            ..UadpResponse::default()
        })
    }

    /// Infer the UADP type based on service and action names.
    fn infer_uadp_type(&self, service: &str, action: &str) -> String {
        match (service, action) {
            (s, _) if s.contains("twitter") || s.contains("x.com") => "uadp:post".to_string(),
            (s, _) if s.contains("amazon") || s.contains("allegro") => "uadp:product".to_string(),
            (_, a) if a.contains("transaction") || a.contains("balance") => {
                "uadp:transaction".to_string()
            }
            (_, a) if a.contains("feed") || a.contains("post") => "uadp:post".to_string(),
            _ => "uadp:unknown".to_string(),
        }
    }
}

impl Default for ScrapingAdapter {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_infer_uadp_type_twitter() {
        let adapter = ScrapingAdapter::new();
        assert_eq!(
            adapter.infer_uadp_type("twitter.com", "get_feed"),
            "uadp:post"
        );
    }

    #[test]
    fn test_infer_uadp_type_bank() {
        let adapter = ScrapingAdapter::new();
        assert_eq!(
            adapter.infer_uadp_type("mybank.com", "get_transactions"),
            "uadp:transaction"
        );
    }

    #[tokio::test]
    async fn test_scrape_returns_empty_placeholder() {
        let adapter = ScrapingAdapter::new();
        let result = adapter
            .scrape("twitter.com", "get_feed", serde_json::json!({}))
            .await;
        assert!(result.is_ok());
        let response = result.unwrap();
        assert_eq!(response.uadp_type, "uadp:post");
        assert!(response.items.is_empty());
    }
}
