//! HTTP client for the astral-sentinel server.
//!
//! Wraps [`reqwest::Client`] with automatic JWT injection, device
//! identification headers, and typed endpoint methods that mirror
//! the UADP REST API exposed by sentinel.

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use serde::{de::DeserializeOwned, Serialize};

use crate::sentinel::types::{
    AgentInstance, AstralProfile, AuthChallenge, AuthRegisterRequest, AuthRegisterResponse,
    AuthVerifyRequest, AuthVerifyResponse, ConnectorEntry, HistoryEntry, HistoryPage, NewAgent,
    NewHistoryEntry, ShortcutEntry,
};

/// Client version sent with every request.
const CLIENT_VERSION: &str = "0.1.0";

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

/// Errors that can occur when communicating with the sentinel server.
#[derive(Debug, thiserror::Error)]
pub enum SentinelError {
    /// An HTTP transport error from reqwest.
    #[error("HTTP error: {0}")]
    HttpError(#[from] reqwest::Error),

    /// The server returned 401 Unauthorized.
    #[error("Unauthorized — JWT missing or expired")]
    Unauthorized,

    /// The requested resource was not found (404).
    #[error("Not found")]
    NotFound,

    /// The server returned a non-success status with a message.
    #[error("Server error: {0}")]
    ServerError(String),

    /// An error originating from the local cache layer.
    #[error("Cache error: {0}")]
    CacheError(String),
}

/// Convenience alias used throughout the sentinel module.
pub type Result<T> = std::result::Result<T, SentinelError>;

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/// HTTP client for the astral-sentinel REST API.
///
/// Handles authentication headers, request serialization, and response
/// deserialization for every sentinel endpoint.
pub struct SentinelClient {
    http: reqwest::Client,
    /// Signs the three `/auth/*` calls with the app key (`X-Gateway-Sig`, empty
    /// install id): the same signer the gateway calls use.
    signer: std::sync::Arc<crate::gateway_auth::GatewayAuth>,
    base_url: String,
    jwt: Option<String>,
    device_id: String,
}

impl SentinelClient {
    /// Create a new client targeting `base_url` (e.g. `http://localhost:4009/v1`).
    pub fn new(base_url: &str, device_id: &str) -> Self {
        Self {
            http: reqwest::Client::new(),
            signer: crate::gateway_auth::global(),
            base_url: base_url.trim_end_matches('/').to_string(),
            jwt: None,
            device_id: device_id.to_string(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_signer(mut self, signer: std::sync::Arc<crate::gateway_auth::GatewayAuth>) -> Self {
        self.signer = signer;
        self
    }

    /// Store the JWT obtained after a successful auth verification.
    pub fn set_jwt(&mut self, jwt: String) {
        self.jwt = Some(jwt);
    }

    // -- Auth ---------------------------------------------------------------

    /// Request a new WebAuthn challenge from the server.
    pub async fn request_challenge(&self) -> Result<AuthChallenge> {
        // Challenge endpoint does not require a JWT.
        // `{}`, not an empty body: Sentinel's route declares a JSON object body
        // (`user_id` optional) and answers an empty one with 422. Found by
        // `scripts/ci/gateway-gate-interop.sh`.
        self.signed_post("/auth/challenge", b"{}".to_vec()).await
    }

    /// Verify a WebAuthn assertion and obtain a JWT.
    pub async fn verify(&self, req: AuthVerifyRequest) -> Result<AuthVerifyResponse> {
        self.signed_post("/auth/verify", Self::json_bytes(&req)?).await
    }

    /// Register a new user with a passkey attestation.
    pub async fn register(&self, req: AuthRegisterRequest) -> Result<AuthRegisterResponse> {
        self.signed_post("/auth/register", Self::json_bytes(&req)?).await
    }

    // -- Profile ------------------------------------------------------------

    /// Fetch the full user profile.
    pub async fn get_profile(&self) -> Result<AstralProfile> {
        self.get("/profile").await
    }

    /// Apply a partial update to the user profile.
    pub async fn patch_profile(&self, updates: serde_json::Value) -> Result<AstralProfile> {
        self.patch("/profile", &updates).await
    }

    // -- Connectors ---------------------------------------------------------

    /// List all connectors for the authenticated user.
    pub async fn get_connectors(&self) -> Result<Vec<ConnectorEntry>> {
        self.get("/connectors").await
    }

    /// Create or replace a connector entry.
    pub async fn put_connector(
        &self,
        service_id: &str,
        entry: ConnectorEntry,
    ) -> Result<ConnectorEntry> {
        self.put(&format!("/connectors/{service_id}"), &entry).await
    }

    /// Delete a connector entry.
    pub async fn delete_connector(&self, service_id: &str) -> Result<()> {
        self.delete_req(&format!("/connectors/{service_id}")).await
    }

    // -- Components ---------------------------------------------------------

    /// Fetch all component configurations (returned as raw JSON).
    pub async fn get_components(&self) -> Result<Vec<serde_json::Value>> {
        self.get("/config/components").await
    }

    /// Replace the full set of component configurations.
    pub async fn put_components(
        &self,
        configs: Vec<serde_json::Value>,
    ) -> Result<Vec<serde_json::Value>> {
        self.put("/config/components", &configs).await
    }

    // -- Agents -------------------------------------------------------------

    /// List all agent instances for the authenticated user.
    pub async fn get_agents(&self) -> Result<Vec<AgentInstance>> {
        self.get("/agents").await
    }

    /// Create a new agent instance.
    pub async fn create_agent(&self, agent: NewAgent) -> Result<AgentInstance> {
        self.post("/agents", &agent).await
    }

    // -- Shortcuts ----------------------------------------------------------

    /// List all user shortcuts.
    pub async fn get_shortcuts(&self) -> Result<Vec<ShortcutEntry>> {
        self.get("/shortcuts").await
    }

    // -- History ------------------------------------------------------------

    /// Fetch paginated history.
    pub async fn get_history(&self, limit: u32, cursor: Option<&str>) -> Result<HistoryPage> {
        let mut path = format!("/history?limit={limit}");
        if let Some(c) = cursor {
            path.push_str(&format!("&cursor={c}"));
        }
        self.get(&path).await
    }

    /// Append a new history entry.
    pub async fn post_history(&self, entry: NewHistoryEntry) -> Result<HistoryEntry> {
        self.post("/history", &entry).await
    }

    // -----------------------------------------------------------------------
    // Private helpers
    // -----------------------------------------------------------------------

    /// Build the set of headers that do NOT require a body content-type.
    fn base_headers(&self) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            "X-Astral-Device-ID",
            HeaderValue::from_str(&self.device_id).unwrap_or_else(|_| HeaderValue::from_static("unknown")),
        );
        headers.insert(
            "X-Astral-Client-Version",
            HeaderValue::from_static(CLIENT_VERSION),
        );
        headers
    }

    /// Build headers including Authorization and Content-Type.
    fn auth_headers(&self) -> HeaderMap {
        let mut headers = self.base_headers();
        if let Some(ref jwt) = self.jwt {
            if let Ok(val) = HeaderValue::from_str(&format!("Bearer {jwt}")) {
                headers.insert(AUTHORIZATION, val);
            }
        }
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers
    }

    /// Perform an authenticated GET request and deserialize the response.
    async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self.http.get(&url).headers(self.auth_headers()).send().await?;
        Self::handle_response(resp).await
    }

    /// Perform an authenticated POST request with a JSON body.
    async fn post<T: DeserializeOwned, B: Serialize>(&self, path: &str, body: &B) -> Result<T> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .post(&url)
            .headers(self.auth_headers())
            .json(body)
            .send()
            .await?;
        Self::handle_response(resp).await
    }

    /// Perform an authenticated PUT request with a JSON body.
    async fn put<T: DeserializeOwned, B: Serialize>(&self, path: &str, body: &B) -> Result<T> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .put(&url)
            .headers(self.auth_headers())
            .json(body)
            .send()
            .await?;
        Self::handle_response(resp).await
    }

    /// Perform an authenticated PATCH request with a JSON body.
    async fn patch<T: DeserializeOwned, B: Serialize>(&self, path: &str, body: &B) -> Result<T> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .patch(&url)
            .headers(self.auth_headers())
            .json(body)
            .send()
            .await?;
        Self::handle_response(resp).await
    }

    /// Perform an authenticated DELETE request (no response body expected).
    async fn delete_req(&self, path: &str) -> Result<()> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .delete(&url)
            .headers(self.auth_headers())
            .send()
            .await?;
        let status = resp.status();
        if status.is_success() {
            Ok(())
        } else if status.as_u16() == 401 {
            Err(SentinelError::Unauthorized)
        } else if status.as_u16() == 404 {
            Err(SentinelError::NotFound)
        } else {
            let body = resp.text().await.unwrap_or_default();
            Err(SentinelError::ServerError(format!("{status}: {body}")))
        }
    }

    fn json_bytes<B: Serialize>(body: &B) -> Result<Vec<u8>> {
        serde_json::to_vec(body).map_err(|e| SentinelError::ServerError(format!("cannot encode the request: {e}")))
    }

    /// POST to one of Sentinel's three app-gated `/auth/*` routes.
    ///
    /// The body is serialised once and those exact bytes are both signed and
    /// sent. The signed path is the path as sent (`base_url` carries its own
    /// `/v1`). A `clock_skew` refusal is retried once, signing with the
    /// server's clock; every other 401 is `Unauthorized`.
    async fn signed_post<T: DeserializeOwned>(&self, path: &str, body: Vec<u8>) -> Result<T> {
        let url = format!("{}{}", self.base_url, path);
        let signed_path = url::Url::parse(&url)
            .map(|u| match u.query() {
                Some(q) => format!("{}?{q}", u.path()),
                None => u.path().to_owned(),
            })
            .unwrap_or_else(|_| format!("/v1{path}"));
        for attempt in 0..2 {
            let mut request = self.http.post(&url).headers(self.base_headers());
            if let Some(sig) = self.signer.app_signature_for(crate::gateway_auth::Service::Sentinel, "POST", &signed_path, &body) {
                request = request.header("X-Gateway-Sig", sig);
            }
            if !body.is_empty() {
                request = request.header(CONTENT_TYPE, "application/json").body(body.clone());
            }
            let resp = request.send().await?;
            let status = resp.status();
            let bytes = resp.bytes().await?;
            if status.as_u16() == 401 && attempt == 0 {
                let refusal: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or_default();
                if refusal["error"] == "bad_signature" && refusal["reason"] == "clock_skew" {
                    if let Some(server_time) = refusal["server_time"].as_f64() {
                        if self.signer.set_clock_for(crate::gateway_auth::Service::Sentinel, server_time).is_ok() {
                            continue;
                        }
                    }
                }
            }
            return if status.is_success() {
                serde_json::from_slice(&bytes).map_err(|e| SentinelError::ServerError(format!("unreadable response: {e}")))
            } else if status.as_u16() == 401 {
                Err(SentinelError::Unauthorized)
            } else if status.as_u16() == 404 {
                Err(SentinelError::NotFound)
            } else {
                Err(SentinelError::ServerError(format!("{status}: {}", String::from_utf8_lossy(&bytes))))
            };
        }
        Err(SentinelError::Unauthorized)
    }

    /// Map an HTTP response to either a deserialized value or a typed error.
    async fn handle_response<T: DeserializeOwned>(resp: reqwest::Response) -> Result<T> {
        let status = resp.status();
        if status.is_success() {
            let value = resp.json::<T>().await?;
            Ok(value)
        } else if status.as_u16() == 401 {
            Err(SentinelError::Unauthorized)
        } else if status.as_u16() == 404 {
            Err(SentinelError::NotFound)
        } else {
            let body = resp.text().await.unwrap_or_default();
            Err(SentinelError::ServerError(format!("{status}: {body}")))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gateway_auth::testkit::{Mock, MemStore};
    use crate::gateway_auth::{AppKey, GatewayAuth};
    use std::sync::Arc;

    fn signed_client(base: &str, key: Option<AppKey>) -> SentinelClient {
        SentinelClient::new(&format!("{base}/v1"), "dev").with_signer(Arc::new(GatewayAuth::for_test(key, Arc::new(MemStore::default()))))
    }

    /// The three `/auth/*` calls carry `X-Gateway-Sig`, signed over the path as
    /// sent (`/v1/auth/...`, the base URL's own `/v1` included), the exact body
    /// bytes and an empty install id, and never an install header.
    #[tokio::test]
    async fn the_auth_routes_are_signed_with_the_app_key_and_nothing_else() {
        let key = "sentinel-test-app-key-".repeat(2);
        let sentinel = Mock::start(|_, _| (200, "{}".into())).await;
        let client = signed_client(&sentinel.base, AppKey::new("t1", &key));

        let _ = client.request_challenge().await;
        let _ = client.register(serde_json::from_value(serde_json::json!({ "session_id": "s", "display_name": "Ada", "credential_id": "c", "public_key": "k" })).expect("a register request")).await;

        for path in ["/v1/auth/challenge", "/v1/auth/register"] {
            let seen = sentinel.seen(path);
            assert_eq!(seen.len(), 1, "{path}");
            let sig = seen[0].header("x-gateway-sig").unwrap_or_else(|| panic!("{path}: no X-Gateway-Sig"));
            let ts: u64 = sig.split('.').nth(2).and_then(|t| t.parse().ok()).expect("a timestamp");
            let verify = AppKey::new("t1", &key).expect("valid");
            let canonical = crate::gateway_auth::canonical(crate::gateway_auth::Service::Sentinel, "POST", path, ts, seen[0].body.as_bytes(), "");
            assert_eq!(sig, crate::gateway_auth::app_signature(&verify, &canonical, ts), "{path}: signature over the path as sent and the body as sent");
            assert!(seen[0].header("x-astral-install").is_none() && seen[0].header("x-astral-install-sig").is_none(), "{path}: no install proof to Sentinel");
        }
    }

    /// The bodies of `/auth/register` and `/auth/verify` are the flat objects
    /// Sentinel's schemas (`packages/astral-sentinel/src/routes/auth.ts`) declare:
    /// every required field present at the top level, no nested `credential`.
    #[test]
    fn the_register_and_verify_bodies_match_sentinels_schemas() {
        let register = serde_json::to_value(AuthRegisterRequest {
            session_id: "s".into(),
            display_name: "Ada".into(),
            credential_id: "c".into(),
            public_key: "k".into(),
            locale: None,
            client_data_json: None,
            attestation_object: None,
        })
        .expect("json");
        let verify = serde_json::to_value(AuthVerifyRequest {
            session_id: "s".into(),
            credential_id: "c".into(),
            authenticator_data: "a".into(),
            client_data_json: "d".into(),
            signature: "g".into(),
            device_id: None,
        })
        .expect("json");
        let keys = |v: &serde_json::Value| {
            let mut k: Vec<_> = v.as_object().expect("an object").keys().cloned().collect();
            k.sort();
            k
        };
        assert_eq!(keys(&register), ["credential_id", "display_name", "public_key", "session_id"], "the required fields, and no optional one as null");
        assert_eq!(keys(&verify), ["authenticator_data", "client_data_json", "credential_id", "session_id", "signature"]);
    }

    /// Sentinel's `/auth/challenge` declares an object body, so an empty one is a
    /// 422 from the real server; the client sends `{}` (signed as sent).
    #[tokio::test]
    async fn the_challenge_request_carries_a_json_object_body() {
        let sentinel = Mock::start(|_, _| (200, "{}".into())).await;
        let _ = signed_client(&sentinel.base, AppKey::new("t1", &"sentinel-test-app-key-".repeat(2))).request_challenge().await;
        let seen = sentinel.seen("/v1/auth/challenge");
        assert_eq!(seen[0].body, "{}");
        assert_eq!(seen[0].header("content-type"), Some("application/json"));
    }

    #[tokio::test]
    async fn a_build_without_the_app_key_sends_sentinel_no_signature() {
        let sentinel = Mock::start(|_, _| (200, "{}".into())).await;
        let _ = signed_client(&sentinel.base, None).request_challenge().await;
        assert!(sentinel.seen("/v1/auth/challenge")[0].header("x-gateway-sig").is_none());
    }

    /// A `clock_skew` refusal is retried once with the server's clock.
    #[tokio::test]
    async fn a_clock_skew_refusal_is_retried_once() {
        // An hour ahead: inside the 24 h the signer accepts.
        let ahead = (crate::gateway_auth::testkit::now_secs() + 3600) * 1000;
        let skew: &'static str = Box::leak(format!(r#"{{"error":"bad_signature","reason":"clock_skew","server_time":{ahead}}}"#).into_boxed_str());
        let sentinel = Mock::start(move |_, nth| if nth == 1 { (401, skew.into()) } else { (200, "{}".into()) }).await;
        let client = signed_client(&sentinel.base, AppKey::new("t1", &"sentinel-test-app-key-".repeat(2)));
        let _ = client.request_challenge().await;
        assert_eq!(sentinel.seen("/v1/auth/challenge").len(), 2);

        let always = Mock::start(move |_, _| (401, skew.into())).await;
        let out = signed_client(&always.base, AppKey::new("t1", &"sentinel-test-app-key-".repeat(2))).request_challenge().await;
        assert!(matches!(out, Err(SentinelError::Unauthorized)));
        assert_eq!(always.seen("/v1/auth/challenge").len(), 2, "once, never twice");
    }
}
