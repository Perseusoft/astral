//! HTTP: the platform carries the bytes, the core decides everything else.
//!
//! # Why the core does not own a TLS stack
//!
//! It could. `reqwest` cross-compiles, and the desktop uses it. Three reasons
//! not to on a phone:
//!
//!   1. **The system does it better.** URLSession and OkHttp honour the device
//!      proxy, the VPN, the enterprise trust store the user's employer
//!      installed, App Transport Security, Android's Network Security Config,
//!      and — on iOS — background transfer and Low Data Mode. A bundled Rust
//!      client honours none of those, and "the app cannot load pages on the
//!      corporate wifi" is not a bug anybody enjoys debugging.
//!   2. **Cross-compilation.** `reqwest`'s default TLS is OpenSSL on Android;
//!      `rustls`' default provider is `aws-lc-rs`, which wants `cmake` and a C
//!      toolchain. Either one makes the Android build depend on the NDK for
//!      reasons that have nothing to do with Astral. Without them this crate
//!      builds for both targets out of pure Rust.
//!   3. **Size.** A TLS stack and a root store, twice, in two app bundles that
//!      already ship one of each.
//!
//! What must **not** be on the platform is the policy. Every decision about
//! *where* a request may go, *what* it looks like, and *what* comes back is
//! here, so the SSRF guard that the desktop has is bit-for-bit the one the
//! phones have — see `uadp_client::browse`, which all three now share.
//!
//! # Redirects
//!
//! The implementation **must not follow them**. A public URL that `302`s to
//! `http://169.254.169.254/` is the attack, and a client that follows redirects
//! on your behalf has already made the request by the time you can inspect the
//! final URL. [`Fetcher`] loops, re-validating every hop.
//!
//! That is a rule the prose cannot enforce, so it is also checked: a response
//! whose `final_url` is not the URL we asked for, and not a destination the
//! policy allows, is refused. An implementation that quietly follows redirects
//! anyway gets caught the first time one lands somewhere private.

use std::sync::Arc;

use uadp_client::browse::{browser_headers, validate_public_url};
use uadp_client::Url;

use crate::error::CoreError;

/// Largest response body the core will accept.
///
/// 5 MB, matching the desktop's `fetch_url`, so a page that refracts on a
/// laptop refracts on a phone. Sent to the implementation on every request as
/// [`HttpRequest::max_response_bytes`] — the platform has to enforce it too,
/// because the platform is what buffers the bytes, and a cap checked only after
/// the body is in memory is not a cap.
pub const MAX_RESPONSE_BYTES: u64 = 5 * 1024 * 1024;

/// Redirect hops allowed before giving up.
pub const MAX_REDIRECTS: u32 = 5;

/// Default request timeout.
pub const TIMEOUT_MS: u32 = 15_000;

/// One header. Ordered pairs rather than a map, because the order *is* the
/// fingerprint: bot detection reads the sequence of header names, and a
/// `HashMap` would hand each platform a different one.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HttpHeader {
    pub name: String,
    pub value: String,
}

/// A request for the platform to perform, exactly as given.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HttpRequest {
    /// `GET` or `POST`.
    pub method: String,
    /// Absolute `http(s)` URL. Already checked against the destination policy —
    /// do not rewrite it, do not append to it, do not normalise it.
    pub url: String,
    /// Send these, in this order, and add nothing except `Accept-Encoding`,
    /// `Content-Length` and whatever the platform must add to make a valid
    /// request. In particular do **not** add an `Accept-Encoding` of your own:
    /// both URLSession and OkHttp decompress transparently only for the
    /// encodings they advertised themselves.
    pub headers: Vec<HttpHeader>,
    pub body: Option<Vec<u8>>,
    pub timeout_ms: u32,
    /// Stop reading and fail once the body passes this. Enforced here because
    /// this is the side holding the buffer.
    pub max_response_bytes: u64,
}

/// What came back.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<HttpHeader>,
    pub body: Vec<u8>,
    /// The URL this response came from. Equal to [`HttpRequest::url`] for an
    /// implementation that obeys the no-redirect rule.
    ///
    /// Required, and never empty. It is the only evidence the core has that the
    /// platform did not follow a redirect behind its back, and an
    /// implementation that leaves it blank would switch that check off — so a
    /// blank one is an error rather than a shrug. In Swift it is
    /// `response.url?.absoluteString`; in Kotlin, `response.request.url
    /// .toString()`.
    pub final_url: String,
}

impl HttpResponse {
    /// First value for `name`, case-insensitively.
    #[must_use]
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|h| h.name.eq_ignore_ascii_case(name))
            .map(|h| h.value.as_str())
    }
}

/// The platform's HTTP client, as the core sees it.
///
/// Implement in Swift with `URLSession` (set
/// `URLSessionConfiguration.requestCachePolicy` and return the response without
/// following redirects via `urlSession(_:task:willPerformHTTPRedirection:...)`
/// completing with `nil`), and in Kotlin with `OkHttpClient.Builder()
/// .followRedirects(false).followSslRedirects(false)`.
///
/// `async` on purpose: the method is awaited from Swift's structured
/// concurrency and from a Kotlin coroutine, which is where asynchrony belongs
/// on a phone. The core brings no runtime of its own — there is no tokio here
/// and no thread pool — so a cancelled `Task` or a cancelled `Job` cancels the
/// work for real instead of leaving a Rust executor holding a socket.
#[uniffi::export(with_foreign)]
#[async_trait::async_trait]
pub trait HttpTransport: Send + Sync {
    async fn send(&self, request: HttpRequest) -> Result<HttpResponse, CoreError>;
}

/// The policy, wrapped around whatever transport it was given.
pub(crate) struct Fetcher {
    transport: Arc<dyn HttpTransport>,
}

impl Fetcher {
    pub(crate) fn new(transport: Arc<dyn HttpTransport>) -> Self {
        Fetcher { transport }
    }

    /// Fetch a page the way a browser would, following redirects by hand.
    pub(crate) async fn get_page(
        &self,
        url: &str,
        accept_language: &str,
    ) -> Result<HttpResponse, CoreError> {
        let headers = browser_headers(accept_language)
            .into_iter()
            .map(|(name, value)| HttpHeader {
                name: name.to_string(),
                value,
            })
            .collect::<Vec<_>>();
        self.follow("GET", url, headers, None).await
    }

    /// Request a document that is a contract rather than content: no
    /// `Accept-Language`, because a manifest is never negotiated (§19.4).
    pub(crate) async fn get_document(
        &self,
        url: &str,
        extra: Vec<HttpHeader>,
    ) -> Result<HttpResponse, CoreError> {
        let mut headers = vec![HttpHeader {
            name: "Accept".to_string(),
            value: "application/json".to_string(),
        }];
        headers.extend(extra);
        self.follow("GET", url, headers, None).await
    }

    pub(crate) async fn post_json(
        &self,
        url: &str,
        body: Vec<u8>,
        extra: Vec<HttpHeader>,
    ) -> Result<HttpResponse, CoreError> {
        let mut headers = vec![
            HttpHeader {
                name: "Content-Type".to_string(),
                value: "application/json".to_string(),
            },
            HttpHeader {
                name: "Accept".to_string(),
                value: "application/json".to_string(),
            },
        ];
        headers.extend(extra);
        self.follow("POST", url, headers, Some(body)).await
    }

    /// The redirect loop. Every hop is re-validated; the policy is applied to
    /// the URL we are about to request, never to the one we just did.
    async fn follow(
        &self,
        method: &str,
        url: &str,
        headers: Vec<HttpHeader>,
        body: Option<Vec<u8>>,
    ) -> Result<HttpResponse, CoreError> {
        let mut target = parse_public(url)?;
        for hop in 0..=MAX_REDIRECTS {
            let request = HttpRequest {
                // A redirected POST becomes a GET, which is what every HTTP
                // client does for 301/302/303 and what the spec expects.
                method: if hop == 0 { method.to_string() } else { "GET".to_string() },
                url: target.to_string(),
                headers: headers.clone(),
                body: if hop == 0 { body.clone() } else { None },
                timeout_ms: TIMEOUT_MS,
                max_response_bytes: MAX_RESPONSE_BYTES,
            };
            let response = self.transport.send(request).await?;

            // The guard against an implementation that followed redirects
            // despite being told not to: wherever it ended up, that place has
            // to satisfy the same policy the starting point did.
            if response.final_url.is_empty() {
                return Err(CoreError::protocol(
                    "transport reported no final_url; it is what proves no \
                     redirect was followed behind our back",
                ));
            }
            if response.final_url != target.as_str() {
                parse_public(&response.final_url)?;
            }
            if response.body.len() as u64 > MAX_RESPONSE_BYTES {
                return Err(CoreError::refused(format!(
                    "response too large: over {} MB",
                    MAX_RESPONSE_BYTES / 1024 / 1024
                )));
            }

            if !is_redirect(response.status) {
                return finish(response);
            }
            let location = response
                .header("location")
                .ok_or_else(|| CoreError::protocol("redirect without a Location header"))?;
            // Resolved against the hop we are on, so a relative `Location` —
            // which is legal and common — cannot escape to another origin by
            // being parsed standalone.
            let next = target
                .join(location)
                .map_err(|e| CoreError::protocol(format!("unusable redirect target: {e}")))?;
            validate_public_url(&next).map_err(CoreError::refused)?;
            target = next;
        }
        Err(CoreError::refused(format!(
            "too many redirects (> {MAX_REDIRECTS})"
        )))
    }
}

fn parse_public(url: &str) -> Result<Url, CoreError> {
    if url.is_empty() {
        return Err(CoreError::invalid("URL is empty"));
    }
    let parsed = Url::parse(url).map_err(|e| CoreError::invalid(format!("invalid URL: {e}")))?;
    validate_public_url(&parsed).map_err(CoreError::refused)?;
    Ok(parsed)
}

fn is_redirect(status: u16) -> bool {
    matches!(status, 301 | 302 | 303 | 307 | 308)
}

fn finish(response: HttpResponse) -> Result<HttpResponse, CoreError> {
    if response.status < 200 || response.status >= 300 {
        return Err(CoreError::transport(format!("HTTP {}", response.status)));
    }
    Ok(response)
}

/// The body as text.
pub(crate) fn body_text(response: &HttpResponse) -> Result<String, CoreError> {
    String::from_utf8(response.body.clone())
        .map_err(|e| CoreError::protocol(format!("response is not UTF-8: {e}")))
}

#[cfg(test)]
#[path = "transport_tests.rs"]
mod tests;
