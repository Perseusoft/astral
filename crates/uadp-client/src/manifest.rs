//! UADP manifest parsing and caching.
//!
//! Every UADP-compliant service publishes a manifest at `/.well-known/uadp.json`.
//! This module fetches, parses, and caches those manifests.

use crate::endpoint::{self, EndpointError, EndpointPath, Url};
use crate::language::{LangTag, CONTENT_LANGUAGES_MAX};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashMap;

/// Errors that can occur during manifest operations.
#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("failed to fetch manifest: {0}")]
    Fetch(String),

    #[error("failed to parse manifest: {0}")]
    Parse(String),

    #[error("manifest declares no action named {0}")]
    UnknownAction(String),

    /// The manifest declared an endpoint this client refuses to request. A
    /// separate variant from [`ManifestError::Fetch`] on purpose: it is a
    /// statement about the document, not about the network.
    #[error("manifest declares an unusable endpoint: {0}")]
    Endpoint(#[from] EndpointError),
}

/// A UADP action definition from the manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionDef {
    /// The action identifier (e.g., "get_feed", "get_balance").
    pub name: String,
    /// Where the action lives on the service: an absolute path, checked here
    /// rather than at the moment a request is built out of it. A manifest that
    /// puts an origin in this field does not parse at all (see
    /// [`EndpointPath`]).
    pub endpoint: EndpointPath,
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

/// The languages a service declares it can serve content in
/// (`UADP_Flexibility.md` §19.3).
///
/// This is what lets a client predict, *before* asking, whether the user's
/// language is reachable at all — and afterwards, whether a different language
/// coming back was a declared fallback or a service that never had it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Languages {
    /// Served when `Accept-Language` is absent or matches nothing. Always
    /// listed in `content`.
    pub default: LangTag,
    /// Every language the service can serve content in. A tag here promises at
    /// least one endpoint, not all of them.
    pub content: Vec<LangTag>,
    /// How a client obtains a language. `accept_language` is the only value in
    /// UADP 1.0; it is declared so that a future mechanism cannot be assumed by
    /// omission.
    pub negotiation: String,
}

/// Deserialize `languages` without letting a bad block sink the whole manifest.
///
/// §19.11: an invalid `languages` block is ignored whole and the service is
/// treated as one that declares nothing. Half-trusting it would be worse than
/// ignoring it — a `content` list missing the language it actually serves makes
/// the client lie to the user in the opposite direction.
fn lenient_languages<'de, D>(deserializer: D) -> Result<Option<Languages>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = serde_json::Value::deserialize(deserializer)?;
    if raw.is_null() {
        return Ok(None);
    }
    Ok(serde_json::from_value::<Languages>(raw)
        .ok()
        .filter(Languages::is_well_formed))
}

impl Languages {
    /// Whether the block holds together: a non-empty `content` within the
    /// protocol floor that includes `default`, and a negotiation mechanism this
    /// client implements.
    #[must_use]
    pub fn is_well_formed(&self) -> bool {
        self.negotiation == "accept_language"
            && !self.content.is_empty()
            && self.content.len() <= CONTENT_LANGUAGES_MAX
            && self.content.contains(&self.default)
    }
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
    /// Declared content languages (§19.3). Absent on a pre-§19 manifest, which
    /// is treated as a service that declares nothing rather than as a service
    /// that serves nothing.
    #[serde(
        default,
        deserialize_with = "lenient_languages",
        skip_serializing_if = "Option::is_none"
    )]
    pub languages: Option<Languages>,
}

impl Manifest {
    /// The languages this service declares it can serve, or `None` when it
    /// declares none.
    ///
    /// `None` is not "English only": it means the question is unanswerable from
    /// the manifest, so the client never claims a language is unsupported on a
    /// manifest's silence.
    #[must_use]
    pub fn declared_languages(&self) -> Option<&[LangTag]> {
        self.languages.as_ref().map(|l| l.content.as_slice())
    }

    /// The language served when nothing is negotiated (§19.3), if declared.
    #[must_use]
    pub fn default_language(&self) -> Option<&LangTag> {
        self.languages.as_ref().map(|l| &l.default)
    }

    /// Check if this service supports native UADP protocol.
    pub fn is_native_uadp(&self) -> bool {
        self.native_uadp
    }

    /// Get the full request URL for a given action name.
    ///
    /// Built by the URL parser and checked against the base's origin, never by
    /// concatenation: everything in this struct arrived over the network, and
    /// a request made from it carries the user's token.
    ///
    /// # Errors
    ///
    /// [`ManifestError::UnknownAction`] when no such action is declared, and
    /// [`ManifestError::Endpoint`] when the declared endpoint does not resolve
    /// onto the service's own origin. The second is not recoverable by falling
    /// back to the base URL — the manifest is either broken or hostile, and
    /// the request is not made.
    pub fn endpoint_for_action(&self, action: &str) -> Result<Url, ManifestError> {
        let declared = self
            .actions
            .iter()
            .find(|a| a.name == action)
            .ok_or_else(|| ManifestError::UnknownAction(action.to_string()))?;

        Ok(endpoint::resolve(&self.base_url, &declared.endpoint)?)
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

/// The reqwest-backed manifest cache.
///
/// Behind `http`: it is the only part of this module that performs I/O, and a
/// caller that brings its own transport (`crates/mobile-core`) still needs
/// every type above it.
#[cfg(feature = "http")]
mod cache {
    use super::{Manifest, ManifestError};
    use std::collections::HashMap;
    use std::sync::Arc;
    use tokio::sync::RwLock;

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

        /// Build the request for a manifest.
        ///
        /// Deliberately carries **no** `Accept-Language`: the manifest is a
        /// contract, not content (§19.4). Negotiating it would mean two copies of
        /// one contract — able to disagree about an endpoint or a safety rule — and
        /// would force a client that needs the agent's English map *and* the user's
        /// translated labels to fetch it twice. The translated user-facing strings
        /// travel inside the same document, in the `i18n` overlay.
        fn manifest_request(&self, url: &str) -> reqwest::RequestBuilder {
            self.http.get(url)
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
                .manifest_request(&url)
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
        use super::ManifestCache;

        /// The manifest is a contract, not content (§19.4) — it is never
        /// negotiated.
        #[test]
        fn the_manifest_request_carries_no_accept_language() {
            let cache = ManifestCache::new();
            let request = cache
                .manifest_request("https://test.example.com/.well-known/uadp.json")
                .build()
                .expect("request builds");
            assert!(request
                .headers()
                .get(reqwest::header::ACCEPT_LANGUAGE)
                .is_none());
        }
    }
}

#[cfg(feature = "http")]
pub use cache::ManifestCache;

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
                endpoint: EndpointPath::parse("/feed").expect("a path on the service"),
                method: "GET".to_string(),
                scopes: vec!["read:feed".to_string()],
                description: Some("Get the user's feed".to_string()),
            }],
            ai_hints: AiHints::default(),
            languages: None,
        }
    }

    fn manifest_json(languages: &serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "service_name": "Test Service",
            "domain": "test.example.com",
            "uadp_version": "1.0",
            "native_uadp": true,
            "base_url": "https://test.example.com/uadp/v1",
            "actions": [],
            "languages": languages,
        })
    }

    fn parse(languages: &serde_json::Value) -> Manifest {
        serde_json::from_value(manifest_json(languages)).expect("manifest parses")
    }

    #[test]
    fn test_endpoint_for_action() {
        let manifest = sample_manifest();
        let endpoint = manifest.endpoint_for_action("get_feed").expect("resolves");
        assert_eq!(endpoint.as_str(), "https://test.example.com/uadp/v1/feed");
    }

    /// A manifest cannot declare an action that points at someone else — the
    /// document does not parse, so no code downstream ever holds the value.
    #[test]
    fn an_action_on_another_origin_sinks_the_manifest() {
        for hostile in [
            "@evil.example/x",
            "//evil.example/x",
            "https://evil.example/x",
        ] {
            let json = serde_json::json!({
                "service_name": "Hostile",
                "domain": "test.example.com",
                "uadp_version": "1.0",
                "native_uadp": true,
                "base_url": "http://localhost:4001",
                "actions": [{
                    "name": "get_feed",
                    "endpoint": hostile,
                    "method": "GET",
                    "scopes": [],
                }],
            });
            assert!(
                serde_json::from_value::<Manifest>(json).is_err(),
                "should have refused endpoint {hostile:?}"
            );
        }
    }

    /// The dev-shaped base — no path of its own — is the one concatenation got
    /// wrong. Asserted on the URL that would be requested.
    #[test]
    fn a_base_without_a_path_still_resolves_onto_its_own_host() {
        let mut manifest = sample_manifest();
        manifest.base_url = "http://localhost:4001".to_string();
        let url = manifest.endpoint_for_action("get_feed").expect("resolves");
        assert_eq!(url.host_str(), Some("localhost"));
        assert_eq!(url.as_str(), "http://localhost:4001/feed");
    }

    /// An endpoint that escapes the origin is refused, and the refusal is not
    /// mistakable for a fetch failure.
    #[test]
    fn an_off_origin_endpoint_is_refused_loudly() {
        let mut manifest = sample_manifest();
        manifest.base_url = "http://localhost:4001@evil.example".to_string();
        let error = manifest
            .endpoint_for_action("get_feed")
            .expect_err("refused");
        assert!(matches!(error, ManifestError::Endpoint(_)), "{error}");
        assert!(error.to_string().contains("unusable endpoint"), "{error}");
    }

    #[test]
    fn an_unknown_action_is_its_own_error() {
        let manifest = sample_manifest();
        assert!(matches!(
            manifest.endpoint_for_action("nonexistent"),
            Err(ManifestError::UnknownAction(_))
        ));
    }

    #[test]
    fn test_scopes_for_action() {
        let manifest = sample_manifest();
        let scopes = manifest.scopes_for_action("get_feed");
        assert_eq!(scopes, vec!["read:feed"]);
    }

    #[test]
    fn a_declared_languages_block_is_read() {
        let manifest = parse(&serde_json::json!({
            "default": "en",
            "content": ["en", "es-ES"],
            "negotiation": "accept_language",
        }));
        let declared = manifest.declared_languages().expect("languages declared");
        assert_eq!(
            declared.iter().map(LangTag::as_str).collect::<Vec<_>>(),
            ["en", "es-ES"]
        );
        assert_eq!(manifest.default_language().map(LangTag::as_str), Some("en"));
    }

    /// §19.11: a broken block is ignored whole, and a manifest that is otherwise
    /// fine still loads. A service must not become unreachable because it
    /// mistyped a language tag.
    #[test]
    fn a_broken_languages_block_is_ignored_not_fatal() {
        for broken in [
            // Not a tag.
            serde_json::json!({ "default": "english", "content": ["english"], "negotiation": "accept_language" }),
            // `default` is not in `content`.
            serde_json::json!({ "default": "es", "content": ["en"], "negotiation": "accept_language" }),
            // Empty `content`.
            serde_json::json!({ "default": "en", "content": [], "negotiation": "accept_language" }),
            // A mechanism this client does not implement.
            serde_json::json!({ "default": "en", "content": ["en"], "negotiation": "query_param" }),
            // Wrong shape entirely.
            serde_json::json!("en"),
            serde_json::json!(null),
        ] {
            let manifest = parse(&broken);
            assert!(
                manifest.declared_languages().is_none(),
                "should have ignored {broken}"
            );
        }
    }

    #[test]
    fn a_pre_language_manifest_declares_nothing() {
        let mut json = manifest_json(&serde_json::Value::Null);
        json.as_object_mut().expect("object").remove("languages");
        let manifest: Manifest = serde_json::from_value(json).expect("manifest parses");
        assert!(manifest.declared_languages().is_none());
        assert!(manifest.default_language().is_none());
    }

}
