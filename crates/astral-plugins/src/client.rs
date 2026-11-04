//! The loopback HTTP client (SDK §2, §5–§7).
//!
//! Every URL is `http://127.0.0.1:<port>` + a path checked by
//! `uadp_client::resolve_raw` (absolute, no origin, no dot segments, and the
//! result asserted to still be on `127.0.0.1:<port>`). The `reqwest` client
//! ignores system proxies — a proxy would take loopback traffic, and the
//! token with it, off the machine — and never follows a redirect. It sends
//! no `Origin` (the plugin refuses any) and its `Host` is `127.0.0.1:<port>`.
//!
//! Bodies are read with a cap; a plugin cannot make Astral buffer without
//! bound.

use crate::manifest::{PluginManifest, MANIFEST_PATH, PAIR_ENDPOINT};
use crate::types::Method;
use crate::PluginError;
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;

/// Largest manifest read.
pub const MANIFEST_MAX: usize = 256 * 1024;
/// Largest action/state response read.
pub const RESPONSE_MAX: usize = 4 * 1024 * 1024;
/// Image types a cover may have.
pub const IMAGE_TYPES: &[&str] = &["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml"];
/// Largest error or pairing response read.
const SMALL_MAX: usize = 16 * 1024;
/// Per-request timeout (not applied to the event stream).
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
/// The longest plugin `message` carried into an error.
const MESSAGE_MAX: usize = 300;

/// A pairing token.
///
/// Deliberately not `Serialize`, and its `Debug` is redacted: the only way
/// to see the value is [`Token::expose`], which is called where a request
/// header or the keychain needs it and nowhere else.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    /// Accept a token a plugin issued: 16–512 characters of
    /// `[A-Za-z0-9._~+/=-]` (the SDK issues 64 hex). Anything that could
    /// break out of an `Authorization` header is refused.
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        let ok = (16..=512).contains(&raw.len())
            && raw.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '~' | '+' | '/' | '=' | '-'));
        ok.then(|| Self(raw.to_owned()))
    }

    /// The secret. Only for building a request header or writing the
    /// keychain.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Token {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Token(<redacted>)")
    }
}

/// `POST /uadp/v1/pair` → 200.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct PairBegin {
    /// Opaque id, `[A-Za-z0-9_-]{1,128}`.
    pub pairing_id: String,
    /// Seconds.
    pub expires_in: u64,
}

/// `POST /uadp/v1/pair/{id}` → 200, token separated out.
#[derive(Debug)]
pub struct PairGranted {
    /// The token.
    pub token: Token,
    /// Granted scopes.
    pub scopes: Vec<String>,
    /// Per-installation id.
    pub plugin_instance_id: Option<String>,
}

#[derive(Deserialize)]
struct PairGrantedWire {
    token: String,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    plugin_instance_id: Option<String>,
}

#[derive(Deserialize, Default)]
struct ErrorWire {
    #[serde(default)]
    error: String,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    needed: Option<String>,
    #[serde(default)]
    attempts_left: Option<u32>,
    #[serde(default)]
    retry_after_ms: Option<u64>,
}

/// Whether a pairing id is safe to put in a path.
#[must_use]
pub fn valid_pairing_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Whether a pairing code is six ASCII digits.
#[must_use]
pub fn valid_code(code: &str) -> bool {
    code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit())
}

/// The shared `reqwest` client for plugin traffic.
///
/// # Errors
///
/// [`PluginError::Storage`] if the TLS-less client cannot be built (it can
/// only fail on a broken system configuration).
pub fn http_client() -> Result<reqwest::Client, PluginError> {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .user_agent(concat!("Astral/", env!("CARGO_PKG_VERSION"), " astral-plugin/1"))
        .build()
        .map_err(|e| PluginError::Storage(format!("http client: {e}")))
}

/// Clean a plugin-written message for display: no control characters,
/// bounded length.
fn clean_message(raw: &str) -> String {
    let s: String = raw.chars().filter(|c| !c.is_control()).take(MESSAGE_MAX).collect();
    s.trim().to_owned()
}

/// A client for one plugin.
#[derive(Debug, Clone)]
pub struct PluginClient {
    http: reqwest::Client,
    plugin: String,
    port: u16,
}

impl PluginClient {
    /// A client for `plugin` on `127.0.0.1:<port>`.
    #[must_use]
    pub fn new(http: reqwest::Client, plugin: &str, port: u16) -> Self {
        Self { http, plugin: plugin.to_owned(), port }
    }

    /// The port.
    #[must_use]
    pub fn port(&self) -> u16 {
        self.port
    }

    fn url(&self, path: &str) -> Result<url::Url, PluginError> {
        let base = format!("http://127.0.0.1:{}", self.port);
        let url = uadp_client::resolve_raw(&base, path).map_err(|e| PluginError::Contract(e.to_string()))?;
        // Belt and braces: `resolve_raw` already asserts the origin.
        if url.host_str() != Some("127.0.0.1") || url.port() != Some(self.port) {
            return Err(PluginError::Contract(format!("{path} does not stay on loopback")));
        }
        Ok(url)
    }

    fn unreachable(&self, e: &reqwest::Error) -> PluginError {
        let reason = if e.is_timeout() {
            "timed out"
        } else if e.is_connect() {
            "connection refused"
        } else {
            "request failed"
        };
        PluginError::Unreachable { plugin: self.plugin.clone(), reason: reason.into() }
    }

    async fn read_capped(&self, mut resp: reqwest::Response, max: usize) -> Result<Vec<u8>, PluginError> {
        if resp.content_length().is_some_and(|l| l > max as u64) {
            return Err(PluginError::Contract(format!("{}: response larger than {max} bytes", self.plugin)));
        }
        let mut out = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| self.unreachable(&e))? {
            if out.len() + chunk.len() > max {
                return Err(PluginError::Contract(format!("{}: response larger than {max} bytes", self.plugin)));
            }
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    }

    /// Turn a non-2xx response into an error.
    async fn error(&self, resp: reqwest::Response) -> PluginError {
        let status = resp.status().as_u16();
        let body = self.read_capped(resp, SMALL_MAX).await.unwrap_or_default();
        let wire: ErrorWire = serde_json::from_slice(&body).unwrap_or_default();
        if status == 401 && (wire.error.is_empty() || wire.error == "token_invalid") {
            return PluginError::Unauthorized(self.plugin.clone());
        }
        let code = if wire.error.is_empty() { format!("http_{status}") } else { clean_message(&wire.error) };
        let message = wire.message.as_deref().map(clean_message).filter(|m| !m.is_empty()).unwrap_or_else(|| code.clone());
        PluginError::Remote {
            status,
            code,
            message,
            attempts_left: wire.attempts_left,
            needed: wire.needed,
            retry_after_ms: wire.retry_after_ms,
        }
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> Result<reqwest::Response, PluginError> {
        let resp = req.timeout(REQUEST_TIMEOUT).send().await.map_err(|e| self.unreachable(&e))?;
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(self.error(resp).await)
        }
    }

    /// `GET /.well-known/uadp.json`, validated against the registry entry.
    ///
    /// # Errors
    ///
    /// Unreachable, or the manifest breaks the contract.
    pub async fn manifest(&self, registry_type: &str) -> Result<PluginManifest, PluginError> {
        let resp = self.send(self.http.get(self.url(MANIFEST_PATH)?)).await?;
        let bytes = self.read_capped(resp, MANIFEST_MAX).await?;
        PluginManifest::parse(&bytes, &self.plugin, registry_type)
    }

    /// `POST /uadp/v1/pair`.
    ///
    /// # Errors
    ///
    /// `409 pairing_in_progress`, `403 pairing_disabled`, unreachable, or a
    /// malformed answer.
    pub async fn pair_begin(&self, scopes: &[String], client_version: &str) -> Result<PairBegin, PluginError> {
        let body = serde_json::json!({ "client": "astral", "client_version": client_version, "scopes": scopes });
        let resp = self.send(self.http.post(self.url(PAIR_ENDPOINT)?).json(&body)).await?;
        let bytes = self.read_capped(resp, SMALL_MAX).await?;
        let begin: PairBegin = serde_json::from_slice(&bytes)
            .map_err(|e| PluginError::Contract(format!("{}: pairing answer: {e}", self.plugin)))?;
        if !valid_pairing_id(&begin.pairing_id) {
            return Err(PluginError::Contract(format!("{}: invalid pairing_id", self.plugin)));
        }
        Ok(begin)
    }

    /// `POST /uadp/v1/pair/{pairing_id}`.
    ///
    /// # Errors
    ///
    /// `401 code_invalid` (with `attempts_left`), `410 pairing_expired`,
    /// unreachable, or a malformed answer (including an unusable token).
    pub async fn pair_complete(&self, pairing_id: &str, code: &str) -> Result<PairGranted, PluginError> {
        if !valid_pairing_id(pairing_id) {
            return Err(PluginError::Pairing("invalid pairing id".into()));
        }
        if !valid_code(code) {
            return Err(PluginError::Pairing("the code is six digits".into()));
        }
        let url = self.url(&format!("{PAIR_ENDPOINT}/{pairing_id}"))?;
        let resp = self
            .http
            .post(url)
            .json(&serde_json::json!({ "code": code }))
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await
            .map_err(|e| self.unreachable(&e))?;
        if !resp.status().is_success() {
            // A 401 here is `code_invalid`, never "token rejected".
            let status = resp.status().as_u16();
            let body = self.read_capped(resp, SMALL_MAX).await.unwrap_or_default();
            let wire: ErrorWire = serde_json::from_slice(&body).unwrap_or_default();
            let code = if wire.error.is_empty() { format!("http_{status}") } else { clean_message(&wire.error) };
            let message =
                wire.message.as_deref().map(clean_message).filter(|m| !m.is_empty()).unwrap_or_else(|| code.clone());
            return Err(PluginError::Remote {
                status,
                code,
                message,
                attempts_left: wire.attempts_left,
                needed: None,
                retry_after_ms: wire.retry_after_ms,
            });
        }
        let bytes = self.read_capped(resp, SMALL_MAX).await?;
        let wire: PairGrantedWire = serde_json::from_slice(&bytes)
            .map_err(|_| PluginError::Contract(format!("{}: malformed pairing answer", self.plugin)))?;
        let token = Token::parse(&wire.token)
            .ok_or_else(|| PluginError::Contract(format!("{}: the plugin issued an unusable token", self.plugin)))?;
        Ok(PairGranted { token, scopes: wire.scopes, plugin_instance_id: wire.plugin_instance_id })
    }

    /// `DELETE /uadp/v1/pair` with the token (best-effort revoke).
    ///
    /// # Errors
    ///
    /// Whatever the request returned.
    pub async fn unpair(&self, token: &Token) -> Result<(), PluginError> {
        let req = self.http.delete(self.url(PAIR_ENDPOINT)?).bearer_auth(token.expose());
        self.send(req).await.map(|_| ())
    }

    /// An authenticated action request. `path` is already filled.
    ///
    /// Returns the JSON body, `Value::Null` for an empty body or `204`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Unauthorized`] on `401`, [`PluginError::Remote`] for any
    /// other protocol error, unreachable, oversized or non-JSON bodies.
    pub async fn request(
        &self,
        method: Method,
        path: &str,
        query: &[(String, String)],
        body: Option<&Value>,
        token: &Token,
    ) -> Result<Value, PluginError> {
        let url = self.url(path)?;
        let mut req = match method {
            Method::Get => self.http.get(url),
            Method::Post => self.http.post(url).json(body.unwrap_or(&Value::Object(serde_json::Map::new()))),
        };
        if !query.is_empty() {
            req = req.query(query);
        }
        let resp = self.send(req.bearer_auth(token.expose())).await?;
        let bytes = self.read_capped(resp, RESPONSE_MAX).await?;
        if bytes.iter().all(u8::is_ascii_whitespace) {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes).map_err(|_| PluginError::Contract(format!("{}: response is not JSON", self.plugin)))
    }

    /// `GET` an image from the plugin (a cover), for inlining as a `data:`
    /// URL. Only `image/{png,jpeg,gif,webp,avif,svg+xml}`, at most `max`
    /// bytes.
    ///
    /// # Errors
    ///
    /// As [`PluginClient::request`], or a non-image / oversized answer.
    pub async fn image(&self, path: &str, token: &Token, max: usize) -> Result<(String, Vec<u8>), PluginError> {
        let resp = self.send(self.http.get(self.url(path)?).bearer_auth(token.expose())).await?;
        let mime = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
            .unwrap_or_default();
        if !IMAGE_TYPES.contains(&mime.as_str()) {
            return Err(PluginError::Contract(format!("{}: cover is not an image", self.plugin)));
        }
        let bytes = self.read_capped(resp, max).await?;
        Ok((mime, bytes))
    }

    /// Open the event stream. The caller reads it with `Response::chunk` and
    /// an idle timeout.
    ///
    /// # Errors
    ///
    /// As [`PluginClient::request`].
    pub async fn events(&self, path: &str, token: &Token) -> Result<reqwest::Response, PluginError> {
        let req = self
            .http
            .get(self.url(path)?)
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .header(reqwest::header::CACHE_CONTROL, "no-cache")
            .bearer_auth(token.expose());
        // Only the connection and the headers are bounded; the body is a
        // stream with its own idle timeout.
        let resp = tokio::time::timeout(REQUEST_TIMEOUT, req.send())
            .await
            .map_err(|_| PluginError::Unreachable { plugin: self.plugin.clone(), reason: "timed out".into() })?
            .map_err(|e| self.unreachable(&e))?;
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(self.error(resp).await)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_header_safe_and_never_printed() {
        let hex = "0123456789abcdef".repeat(4);
        let t = Token::parse(&hex).unwrap();
        assert_eq!(format!("{t:?}"), "Token(<redacted>)");
        for bad in ["short", "has space 0123456789", "line\r\nbreak0123456789", "ünïcode0123456789abc"] {
            assert!(Token::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn pairing_inputs_are_checked_before_they_reach_a_url() {
        assert!(valid_pairing_id("p_7f3a-9"));
        assert!(!valid_pairing_id("../x"));
        assert!(!valid_pairing_id(""));
        assert!(valid_code("482913"));
        for bad in ["48291", "4829133", "48a913", "４８２９１３"] {
            assert!(!valid_code(bad), "{bad}");
        }
    }

    #[test]
    fn urls_stay_on_loopback() {
        let c = PluginClient::new(reqwest::Client::new(), "x", 4000);
        assert_eq!(c.url("/uadp/v1/state").unwrap().as_str(), "http://127.0.0.1:4000/uadp/v1/state");
        assert!(c.url("@evil.example/x").is_err());
        assert!(c.url("//evil.example/x").is_err());
        assert!(c.url("/uadp/v1/../../x").is_err());
    }

    #[test]
    fn plugin_messages_are_cleaned() {
        assert_eq!(clean_message("  hi\u{1b}[31m\n there "), "hi[31m there");
        assert_eq!(clean_message(&"x".repeat(1000)).len(), MESSAGE_MAX);
    }
}
