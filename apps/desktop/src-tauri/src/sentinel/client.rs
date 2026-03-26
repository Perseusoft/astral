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
    base_url: String,
    jwt: Option<String>,
    device_id: String,
}

impl SentinelClient {
    /// Create a new client targeting `base_url` (e.g. `http://localhost:4009/v1`).
    pub fn new(base_url: &str, device_id: &str) -> Self {
        Self {
            http: reqwest::Client::new(),
            base_url: base_url.trim_end_matches('/').to_string(),
            jwt: None,
            device_id: device_id.to_string(),
        }
    }

    /// Store the JWT obtained after a successful auth verification.
    pub fn set_jwt(&mut self, jwt: String) {
        self.jwt = Some(jwt);
    }

    // -- Auth ---------------------------------------------------------------

    /// Request a new WebAuthn challenge from the server.
    pub async fn request_challenge(&self) -> Result<AuthChallenge> {
        // Challenge endpoint does not require a JWT.
        let url = format!("{}/auth/challenge", self.base_url);
        let resp = self
            .http
            .post(&url)
            .headers(self.base_headers())
            .send()
            .await?;
        Self::handle_response(resp).await
    }

    /// Verify a WebAuthn assertion and obtain a JWT.
    pub async fn verify(&self, req: AuthVerifyRequest) -> Result<AuthVerifyResponse> {
        let url = format!("{}/auth/verify", self.base_url);
        let resp = self
            .http
            .post(&url)
            .headers(self.base_headers())
            .json(&req)
            .send()
            .await?;
        Self::handle_response(resp).await
    }

    /// Register a new user with a passkey attestation.
    pub async fn register(&self, req: AuthRegisterRequest) -> Result<AuthRegisterResponse> {
        let url = format!("{}/auth/register", self.base_url);
        let resp = self
            .http
            .post(&url)
            .headers(self.base_headers())
            .json(&req)
            .send()
            .await?;
        Self::handle_response(resp).await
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
