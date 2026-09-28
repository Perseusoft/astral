//! Core UADP HTTP client with routing logic.
//!
//! The client decides whether to use native UADP endpoints or fall back
//! to the scraping adapter based on the service manifest.

use crate::language::{self, LangTag, LanguageOutcome, LanguagePreference};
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

    /// The service declared an endpoint that does not resolve onto its own
    /// origin. Its own variant so that a caller — and a log — can tell a
    /// manifest that points somewhere else from a service that is merely down.
    #[error("endpoint refused: {0}")]
    Endpoint(#[from] crate::endpoint::EndpointError),

    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

/// A normalized UADP response returned by both native and scraping paths.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UadpResponse {
    /// The UADP type of the response items (e.g., "uadp:post", "uadp:transaction").
    pub uadp_type: String,
    /// The response data items.
    pub items: Vec<Value>,
    /// Pagination cursor for the next page, if any.
    pub next_cursor: Option<String>,
    /// The language of this response's content, as stated in the body
    /// (`UADP_Flexibility.md` §19.5).
    ///
    /// The in-body twin of `Content-Language`: the JSON travels further than
    /// the HTTP response it arrived in — to the model, to the chat history, to
    /// a saved layout, to TTS — and in all of those places the header is gone
    /// while the question "which language is this in?" still has to be
    /// answerable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
    /// The `Content-Language` header the service answered with, verbatim.
    ///
    /// Header-derived and therefore `skip_deserializing`: a response *body*
    /// must never be able to state its own `Content-Language`, or a service
    /// could claim a language it did not serve and defeat the whole point of
    /// negotiating.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub content_language: Option<String>,
    /// What the service did with the language we asked for.
    ///
    /// Also header-derived. Left at [`LanguageOutcome::NotNegotiated`] — and
    /// omitted from the serialized form — when no preference was set, so a
    /// caller that does not negotiate sees exactly the response it saw before.
    #[serde(
        default,
        skip_deserializing,
        skip_serializing_if = "LanguageOutcome::is_not_negotiated"
    )]
    pub language: LanguageOutcome,
}

impl UadpResponse {
    /// The language the service says this content is in, or `None` when it said
    /// nothing we understand.
    ///
    /// `Content-Language` is preferred over the body's `lang`. The header is
    /// written by whatever actually served the bytes (for a static site, the
    /// nginx rule that picked the file — §19.10); a body field is part of the
    /// payload and survives being copied from the translated file to the
    /// untranslated one. The inheritance chain of §19.5 resolves *absence*, so
    /// the body still answers when no header arrives; on outright disagreement
    /// both values stay on the response for the caller to inspect.
    #[must_use]
    pub fn served_language(&self) -> Option<&str> {
        self.content_language.as_deref().or(self.lang.as_deref())
    }
}

/// Attach the user's content-language preference to a content request.
///
/// Public because this crate is not the only Rust caller that talks to UADP
/// endpoints: `apps/desktop/src-tauri`'s agent loop hand-rolls its own reqwest
/// calls, and both paths must write this header the same way. One definition,
/// every caller.
///
/// Only for **content** requests. A manifest is a contract, not content, and is
/// never negotiated (§19.4) — see `ManifestCache::manifest_request`.
///
/// With no preference the request is returned untouched: the pre-negotiation
/// behaviour, byte for byte.
pub fn with_accept_language(
    request: reqwest::RequestBuilder,
    preference: Option<&LanguagePreference>,
    declared: Option<&[LangTag]>,
) -> reqwest::RequestBuilder {
    match preference {
        // `LangTag` is rebuilt from validated subtags, so this value cannot
        // contain a separator, a space or a control character. That is what
        // keeps a user-influenced preference from becoming a header injection.
        Some(preference) => request.header(
            reqwest::header::ACCEPT_LANGUAGE,
            preference.header_value(declared),
        ),
        None => request,
    }
}

/// Main UADP client that routes requests to native endpoints or scraping fallback.
pub struct UadpClient {
    http: reqwest::Client,
    manifest_cache: ManifestCache,
    scraping_adapter: ScrapingAdapter,
    language: Option<LanguagePreference>,
}

impl UadpClient {
    /// Create a new UadpClient.
    ///
    /// Negotiates no language until one is set with
    /// [`UadpClient::with_language`].
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::new(),
            manifest_cache: ManifestCache::new(),
            scraping_adapter: ScrapingAdapter::new(),
            language: None,
        }
    }

    /// Ask every content request for the user's language (§19.2).
    #[must_use]
    pub fn with_language(mut self, preference: LanguagePreference) -> Self {
        self.language = Some(preference);
        self
    }

    /// The content-language preference in force, if any.
    #[must_use]
    pub fn language(&self) -> Option<&LanguagePreference> {
        self.language.as_ref()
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
        let endpoint = match manifest.endpoint_for_action(action) {
            Ok(url) => url,
            Err(crate::manifest::ManifestError::UnknownAction(name)) => {
                return Err(UadpClientError::ActionNotFound(name))
            }
            Err(crate::manifest::ManifestError::Endpoint(e)) => {
                // Not a fallback to the base URL: a manifest that names another
                // origin is broken or hostile, and either way the request that
                // would carry the user's token is not made.
                return Err(UadpClientError::Endpoint(e));
            }
            Err(e) => return Err(UadpClientError::Manifest(e.to_string())),
        };

        let _scopes = manifest.scopes_for_action(action);

        // In a full implementation, we would:
        // 1. Request a challenge from the service
        // 2. Sign a UADP token via the identity broker
        // 3. Attach the token as Authorization header
        // For M1, we make a direct request.
        let declared = manifest.declared_languages();
        let http_response = with_accept_language(
            self.http.post(endpoint).json(&params),
            self.language.as_ref(),
            declared,
        )
        .send()
        .await?;

        // Read the header before the body: `json()` consumes the response.
        let content_language = http_response
            .headers()
            .get(reqwest::header::CONTENT_LANGUAGE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);

        let mut response = http_response.json::<UadpResponse>().await?;
        response.content_language = content_language;
        let served = response.served_language().map(str::to_owned);
        response.language = language::classify(self.language.as_ref(), served.as_deref(), declared);

        Ok(response)
    }

    /// Fetch data using the scraping adapter for non-UADP services.
    async fn fetch_scraping(
        &self,
        service: &str,
        action: &str,
        params: Value,
    ) -> Result<UadpResponse, UadpClientError> {
        let mut response = self
            .scraping_adapter
            .scrape(service, action, params)
            .await
            .map_err(|e| UadpClientError::Scraping(e.to_string()))?;

        // Scraped content is read from HTML, not obtained from a UADP endpoint
        // that answers `Content-Language`. Whatever the adapter produced, its
        // language is unknown — and that is recorded as unknown rather than
        // quietly assumed to be the one the user asked for.
        response.language = language::classify(self.language.as_ref(), None, None);

        Ok(response)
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

    fn tag(s: &str) -> LangTag {
        LangTag::parse(s).expect("test tag parses")
    }

    fn sample_response() -> UadpResponse {
        UadpResponse {
            uadp_type: "uadp:post".to_string(),
            items: vec![serde_json::json!({"id": "1", "label": "Hello"})],
            next_cursor: None,
            ..UadpResponse::default()
        }
    }

    #[test]
    fn test_uadp_response_serialization() {
        let json = serde_json::to_string(&sample_response()).unwrap();
        assert!(json.contains("uadp:post"));
    }

    /// A caller that sets no preference must get the request, and the response
    /// shape, it got before negotiation existed.
    #[test]
    fn without_a_preference_nothing_changes() {
        let request = with_accept_language(
            reqwest::Client::new().post("https://test.example.com/uadp/v1/feed"),
            None,
            None,
        )
        .build()
        .expect("request builds");
        assert!(request
            .headers()
            .get(reqwest::header::ACCEPT_LANGUAGE)
            .is_none());

        let json = serde_json::to_value(sample_response()).expect("serializes");
        assert_eq!(
            json,
            serde_json::json!({
                "uadp_type": "uadp:post",
                "items": [{ "id": "1", "label": "Hello" }],
                "next_cursor": null,
            })
        );
    }

    #[test]
    fn a_preference_reaches_the_request_as_a_q_value_chain() {
        let preference = LanguagePreference::new("es-MX").expect("valid tag");
        let declared = vec![tag("en"), tag("es")];
        let request = with_accept_language(
            reqwest::Client::new().post("https://test.example.com/uadp/v1/feed"),
            Some(&preference),
            Some(&declared),
        )
        .build()
        .expect("request builds");
        let header = request
            .headers()
            .get(reqwest::header::ACCEPT_LANGUAGE)
            .expect("Accept-Language is sent")
            .to_str()
            .expect("header is ASCII");
        assert_eq!(header, "es-MX, es;q=0.9");
    }

    /// The header must not be able to state the language: only the transport
    /// and the service's own body field may.
    #[test]
    fn a_body_cannot_forge_its_content_language() {
        let response: UadpResponse = serde_json::from_value(serde_json::json!({
            "uadp_type": "uadp:post",
            "items": [],
            "next_cursor": null,
            "lang": "es",
            "content_language": "es",
            "language": { "state": "as_requested", "served": "es" },
        }))
        .expect("response parses");
        assert_eq!(response.lang.as_deref(), Some("es"));
        assert!(response.content_language.is_none());
        assert!(response.language.is_not_negotiated());
    }

    // ── End-to-end over a loopback socket ──────────────────────────────
    //
    // A hand-rolled one-shot HTTP/1.1 server rather than a mock-server crate:
    // it keeps the dependency list as it is, and it exercises the real reqwest
    // path — the header we actually put on the wire and the header we actually
    // read back off it.

    use crate::manifest::{ActionDef, AiHints, Languages, Manifest};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn headers_end(request: &[u8]) -> Option<usize> {
        request
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .map(|at| at + 4)
    }

    fn declared_body_len(head: &[u8]) -> usize {
        String::from_utf8_lossy(head)
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("content-length")
                    .then(|| value.trim().parse::<usize>().ok())?
            })
            .unwrap_or(0)
    }

    /// Serve exactly one request. Yields the request head the client sent, so a
    /// test can assert on the headers that actually left the process.
    async fn one_shot_service(
        content_language: Option<&'static str>,
    ) -> (String, tokio::task::JoinHandle<String>) {
        const BODY: &str = r#"{"uadp_type":"uadp:post","items":[],"next_cursor":null}"#;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds a loopback port");
        let addr = listener.local_addr().expect("has a local address");

        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accepts one connection");
            let mut request = Vec::new();
            let mut chunk = [0u8; 1024];
            loop {
                let read = socket.read(&mut chunk).await.expect("reads the request");
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&chunk[..read]);
                if let Some(end) = headers_end(&request) {
                    if request.len() >= end + declared_body_len(&request[..end]) {
                        break;
                    }
                }
            }

            let mut response =
                String::from("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n");
            if let Some(language) = content_language {
                response.push_str("Content-Language: ");
                response.push_str(language);
                response.push_str("\r\nVary: Accept-Language\r\n");
            }
            response.push_str("Content-Length: ");
            response.push_str(&BODY.len().to_string());
            response.push_str("\r\nConnection: close\r\n\r\n");
            response.push_str(BODY);
            socket
                .write_all(response.as_bytes())
                .await
                .expect("writes the response");
            socket.flush().await.expect("flushes the response");

            String::from_utf8_lossy(&request).to_string()
        });

        (format!("http://{addr}"), handle)
    }

    fn seeded_manifest(base_url: String, declared: Option<&[&str]>) -> Manifest {
        Manifest {
            service_name: "Test Service".to_string(),
            domain: "test.example.com".to_string(),
            uadp_version: "1.0".to_string(),
            native_uadp: true,
            base_url,
            actions: vec![ActionDef {
                name: "get_feed".to_string(),
                endpoint: crate::endpoint::EndpointPath::parse("/feed")
                    .expect("a path on the service"),
                method: "POST".to_string(),
                scopes: Vec::new(),
                description: None,
            }],
            ai_hints: AiHints::default(),
            languages: declared.map(|content| Languages {
                default: tag(content[0]),
                content: content.iter().map(|t| tag(t)).collect(),
                negotiation: "accept_language".to_string(),
            }),
        }
    }

    /// Run one real request. Returns the response and the request head as the
    /// service saw it.
    async fn negotiate(
        preference: Option<&str>,
        declared: Option<&[&str]>,
        content_language: Option<&'static str>,
    ) -> (UadpResponse, String) {
        let (base_url, server) = one_shot_service(content_language).await;

        let mut client = UadpClient::new();
        if let Some(preference) = preference {
            client = client.with_language(LanguagePreference::new(preference).expect("valid tag"));
        }
        client
            .manifest_cache
            .insert("test.example.com", seeded_manifest(base_url, declared))
            .await;

        let response = client
            .execute("test.example.com", "get_feed", serde_json::json!({}))
            .await
            .expect("the service answers");
        let request = server.await.expect("the server task finishes");
        (response, request)
    }

    #[tokio::test]
    async fn the_request_carries_the_preference_and_the_answer_is_recognised() {
        let (response, request) = negotiate(Some("es"), Some(&["en", "es"]), Some("es")).await;
        assert!(
            request.to_lowercase().contains("accept-language: es"),
            "request head was: {request}"
        );
        assert_eq!(response.content_language.as_deref(), Some("es"));
        assert_eq!(
            response.language,
            LanguageOutcome::AsRequested { served: tag("es") }
        );
    }

    /// The service has Spanish but answered in English. Silence here is the
    /// failure mode the whole design exists to prevent.
    #[tokio::test]
    async fn a_service_answering_another_declared_language_reports_a_fallback() {
        let (response, _) = negotiate(Some("es"), Some(&["en", "es"]), Some("en")).await;
        assert_eq!(response.content_language.as_deref(), Some("en"));
        assert_eq!(
            response.language,
            LanguageOutcome::Fallback {
                requested: tag("es"),
                served: tag("en"),
            }
        );
        assert!(response.language.needs_language_notice());
    }

    #[tokio::test]
    async fn a_service_that_never_declared_the_language_reports_unsupported() {
        let (response, _) = negotiate(Some("es"), Some(&["en"]), Some("en")).await;
        assert_eq!(
            response.language,
            LanguageOutcome::Unsupported {
                requested: tag("es"),
                served: Some(tag("en")),
            }
        );
    }

    #[tokio::test]
    async fn a_service_that_says_nothing_about_the_language_reports_unknown() {
        let (response, _) = negotiate(Some("es"), None, None).await;
        assert!(response.content_language.is_none());
        assert_eq!(
            response.language,
            LanguageOutcome::Unknown {
                requested: tag("es")
            }
        );
    }

    #[tokio::test]
    async fn a_client_with_no_preference_sends_no_header() {
        let (response, request) = negotiate(None, Some(&["en", "es"]), Some("en")).await;
        assert!(
            !request.to_lowercase().contains("accept-language"),
            "request head was: {request}"
        );
        assert_eq!(response.language, LanguageOutcome::NotNegotiated);
        // The header is still surfaced: a caller that did not negotiate can
        // still see what arrived.
        assert_eq!(response.content_language.as_deref(), Some("en"));
    }

    /// `Content-Language` is what the thing that served the bytes said; the body
    /// field answers only when no header arrived.
    #[test]
    fn the_header_outranks_the_body_field_and_the_body_still_answers_alone() {
        let mut response = sample_response();
        response.lang = Some("es".to_string());
        response.content_language = Some("en".to_string());
        assert_eq!(response.served_language(), Some("en"));

        response.content_language = None;
        assert_eq!(response.served_language(), Some("es"));

        response.lang = None;
        assert_eq!(response.served_language(), None);
    }
}
