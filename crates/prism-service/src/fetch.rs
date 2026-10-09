//! The one way this service reaches a page.
//!
//! The destination policy is `uadp_client::browse::validate_public_url` and
//! `is_public_ip` — the same two functions the desktop's `fetch_url` and the
//! mobile transports use, not a port of them. What this module adds is what a
//! server reachable by strangers needs on top of what a device needs:
//!
//! - **Resolution is checked, and pinned.** The desktop guard inspects the URL
//!   and says so: a public name that resolves to `127.0.0.1` gets through it.
//!   Here the resolver is ours. Every address a name resolves to is held to
//!   `is_public_ip`, and the connection is then made to *those* addresses —
//!   there is no second lookup for a short-TTL record to answer differently.
//!   That closes the rebinding window the gateway's TypeScript guard documents
//!   as open.
//! - **Every redirect hop** goes through the same policy, by URL in the
//!   redirect callback and by address in the resolver.
//! - **No cookies, no credentials**, a fixed fingerprint from `browser_headers`
//!   and the caller's `Accept-Language`, because a shared derivation must be
//!   the page any anonymous reader gets.
//! - **Bounded**: a body cap enforced while streaming, a total timeout, and a
//!   ceiling on concurrent fetches.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, Url};
use tokio::sync::Semaphore;
use uadp_client::browse::{browser_headers, is_public_ip, validate_public_url};

/// Largest decoded body this service will read. Matches the desktop command.
pub const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;
/// Redirect hops before a chain is a loop. Matches the desktop command.
pub const MAX_REDIRECTS: usize = 5;
/// The whole fetch, connect to last byte. Shorter than the desktop's 15 s on
/// purpose: a page that is slow for a datacentre is handed back to the device
/// quickly so the user's own path can still run inside the same patience.
pub const TIMEOUT: Duration = Duration::from_secs(8);
/// Fetches in flight at once, across all callers.
pub const MAX_CONCURRENT: usize = 32;

#[derive(Debug, thiserror::Error)]
pub enum FetchError {
    /// A destination the policy refuses. Final: never retried, never escalated.
    #[error("{0}")]
    Blocked(String),
    #[error("HTTP {0}")]
    Status(u16),
    #[error("not HTML: {0}")]
    NotHtml(String),
    #[error("response too large: over {} MB", MAX_BODY_BYTES / 1024 / 1024)]
    TooLarge,
    #[error("fetch failed: {0}")]
    Network(String),
    #[error("too many fetches in flight")]
    Busy,
}

/// A page, as fetched.
#[derive(Debug)]
pub struct Fetched {
    pub html: String,
    pub cache_control: Option<String>,
}

/// A resolver that refuses to hand reqwest any address that is not public.
struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|e| format!("cannot resolve {host}: {e}"))?
                .collect();
            if addrs.is_empty() {
                return Err(format!("{host} resolves to nothing").into());
            }
            // ALL of them, not the first: a host is as safe as its worst record.
            if let Some(bad) = addrs.iter().find(|a| !is_public_ip(a.ip())) {
                return Err(format!("Refusing host that resolves to a private address: {host} -> {}", bad.ip()).into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

pub struct Fetcher {
    client: Client,
    permits: Arc<Semaphore>,
}

impl Fetcher {
    pub fn new() -> Result<Self, reqwest::Error> {
        let client = Client::builder()
            .dns_resolver(Arc::new(PublicOnly))
            .timeout(TIMEOUT)
            .connect_timeout(Duration::from_secs(4))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() > MAX_REDIRECTS {
                    return attempt.error(format!("Too many redirects (> {MAX_REDIRECTS})"));
                }
                match validate_public_url(attempt.url()) {
                    Ok(()) => attempt.follow(),
                    Err(e) => attempt.error(e),
                }
            }))
            // No cookie store: nothing a previous fetch set can reach the next.
            .build()?;
        Ok(Fetcher {
            client,
            permits: Arc::new(Semaphore::new(MAX_CONCURRENT)),
        })
    }

    /// Fetch `url` as an anonymous browser speaking `accept_language`.
    pub async fn fetch(&self, url: &Url, accept_language: &str) -> Result<Fetched, FetchError> {
        validate_public_url(url).map_err(FetchError::Blocked)?;
        let _permit = self.permits.clone().try_acquire_owned().map_err(|_| FetchError::Busy)?;

        let mut request = self.client.get(url.clone());
        for (name, value) in browser_headers(accept_language) {
            request = request.header(name, value);
        }
        let mut resp = request.send().await.map_err(classify)?;

        let status = resp.status();
        if !status.is_success() {
            return Err(FetchError::Status(status.as_u16()));
        }
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if !(content_type.contains("text/html") || content_type.contains("xhtml")) {
            return Err(FetchError::NotHtml(content_type));
        }
        let cache_control = resp
            .headers()
            .get(reqwest::header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(classify)? {
            if body.len() + chunk.len() > MAX_BODY_BYTES {
                return Err(FetchError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        let html = String::from_utf8_lossy(&body).into_owned();
        Ok(Fetched { html, cache_control })
    }
}

/// A refusal raised inside reqwest (the redirect callback, the resolver) comes
/// back as a generic error; its wording is ours, so it can be told apart and
/// reported as the refusal it is rather than as a network failure.
fn classify(e: reqwest::Error) -> FetchError {
    use std::error::Error as _;
    let text = e.to_string();
    let mut source: Option<&(dyn std::error::Error + 'static)> = e.source();
    let mut chain = text.clone();
    while let Some(s) = source {
        chain.push_str(" / ");
        chain.push_str(&s.to_string());
        source = s.source();
    }
    if chain.contains("Refusing") || chain.contains("Unsupported scheme") || chain.contains("Too many redirects") {
        FetchError::Blocked(chain)
    } else {
        FetchError::Network(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn every_address_class_inside_the_host_is_refused_before_any_io() {
        let f = Fetcher::new().unwrap();
        for raw in [
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:1/",
            "http://localhost:11434/api/tags",
            "http://[::1]:8080/",
            "http://[::ffff:127.0.0.1]/",
            "http://10.0.0.1/",
            "http://192.168.1.1/",
            "http://metadata.google.internal/computeMetadata/v1/",
        ] {
            let started = std::time::Instant::now();
            let err = f.fetch(&Url::parse(raw).unwrap(), "en").await.unwrap_err();
            assert!(matches!(err, FetchError::Blocked(_)), "{raw}: {err}");
            assert!(started.elapsed() < Duration::from_secs(3), "{raw} must be refused, not attempted");
        }
    }

    /// A name the shape check has no opinion on, resolving to loopback, is
    /// caught by the resolver — the second line of defence, exercised on its
    /// own by calling the resolver directly.
    #[tokio::test]
    async fn a_public_looking_name_that_resolves_inside_is_refused_by_the_resolver() {
        let name: Name = "localhost".parse().unwrap();
        let err = match PublicOnly.resolve(name).await {
            Ok(_) => panic!("localhost must not resolve to a usable address"),
            Err(e) => e.to_string(),
        };
        assert!(err.contains("private address"), "{err}");
    }
}
