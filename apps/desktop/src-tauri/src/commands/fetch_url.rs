//! Tauri command: fetch a URL from the user's machine with Chrome-like headers.
//! This bypasses server-side bot detection because the request comes from a
//! residential IP with a real browser TLS fingerprint (reqwest, not a datacenter).
//!
//! The two policies that decide *where* this will go and *what it looks like*
//! are not here: they live in `uadp_client::browse`, because the mobile core
//! now makes the same fetch through URLSession and OkHttp, and an SSRF guard
//! that is subtly different on one of three platforms is worse than no guard at
//! all. This module is the reqwest half — the client, the redirect loop, the
//! streaming body cap.
//!
//! Note on compression: we deliberately do **not** send `Accept-Encoding`
//! ourselves. reqwest emits that header from its own enabled features
//! (`gzip`, `brotli`, `deflate` — see the workspace `Cargo.toml`) and only
//! decodes the encodings it advertised. Hand-writing the header suppresses
//! reqwest's automatic decompression, so the body arrives as raw compressed
//! bytes and `String::from_utf8` fails. Letting reqwest own the header keeps
//! the claim and the capability in sync — see `browser_headers`.

use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, RequestBuilder, Url};
use uadp_client::browse::{accept_language, browser_headers, is_public_ip, validate_public_url};

/// Hard cap on the response body, enforced while streaming so an oversized
/// body is never fully buffered.
const MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024;

/// Redirect hops allowed. Every hop is re-validated against the destination
/// policy, so a public URL cannot bounce us into the private network.
const MAX_REDIRECTS: usize = 5;

/// Keep only resolved addresses a public fetch may connect to, or say why not.
///
/// Every address must be public: an answer that mixes a public and a private
/// address is how DNS rebinding hands a victim's LAN to a public name, so one
/// private entry refuses the whole answer rather than being skipped.
fn vet_addrs(host: &str, addrs: &[SocketAddr]) -> Result<(), String> {
    if addrs.is_empty() {
        return Err(format!("Could not resolve host: {host}"));
    }
    if addrs.iter().any(|a| !is_public_ip(a.ip())) {
        return Err(format!("Refusing to fetch private address: {host}"));
    }
    Ok(())
}

/// A DNS resolver that resolves with `tokio::net::lookup_host`, vets the result
/// with [`vet_addrs`] and hands reqwest exactly the vetted addresses, so the
/// connection is made to the address that was checked and not to a second
/// lookup's answer (DNS rebinding). Installed on the shared client, it applies
/// to every connection, redirect hops included.
///
/// IP-literal hosts never reach a resolver; `validate_public_url` classifies
/// those. Not verified: a system proxy (`HTTP_PROXY`) resolves names itself, so
/// this does not apply behind one.
pub(crate) struct PublicOnlyResolver;

impl Resolve for PublicOnlyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let host = name.as_str().to_owned();
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|e| format!("Could not resolve host {host}: {e}"))?
                .collect();
            vet_addrs(&host, &addrs)?;
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// One client for every fetch, so the connection pool and TLS config are reused.
fn shared_client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .dns_resolver(Arc::new(PublicOnlyResolver))
                .build()
                .map_err(|e| format!("Failed to create HTTP client: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// Apply the shared browser fingerprint to a reqwest GET.
///
/// The header set and its order come from `uadp_client::browse` — do not add
/// one here, or the desktop and the phones stop looking alike.
fn build_request(client: &Client, url: &str, accept_language: &str) -> RequestBuilder {
    let mut request = client.get(url);
    for (name, value) in browser_headers(accept_language) {
        request = request.header(name, value);
    }
    request
}

/// Fetch a page from the user's machine.
///
/// `language` is the user's language code, as the frontend language store holds
/// it (`en`, `es`, or any BCP 47 tag). It decides the `Accept-Language` this
/// request carries, so a Spanish user reading a multilingual site gets the
/// Spanish copy. Optional: a caller that omits it gets the header this command
/// has always sent, so nothing breaks while the frontend catches up.
#[tauri::command]
pub async fn fetch_url(url: String, language: Option<String>) -> Result<String, String> {
    if url.is_empty() {
        return Err("URL is empty".into());
    }

    let mut current = Url::parse(&url).map_err(|e| format!("Invalid URL: {e}"))?;
    validate_public_url(&current)?;

    let client = shared_client()?;
    let language = accept_language(language.as_deref());

    // Redirects are followed here, not by reqwest, so that every hop is
    // re-validated against the destination policy before a request is made to
    // it. Name resolution for each hop is vetted and pinned by
    // `PublicOnlyResolver`, which is installed on the shared client.
    let mut hops = 0_usize;
    let mut resp = loop {
        let resp = build_request(client, current.as_str(), &language)
            .send()
            .await
            .map_err(|e| format!("Fetch failed: {e}"))?;
        if !resp.status().is_redirection() {
            break resp;
        }
        let Some(location) = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
        else {
            break resp;
        };
        hops += 1;
        if hops > MAX_REDIRECTS {
            return Err(format!("Too many redirects (> {MAX_REDIRECTS})"));
        }
        current = current
            .join(location)
            .map_err(|e| format!("Invalid redirect target: {e}"))?;
        validate_public_url(&current)?;
    };

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {status}"));
    }

    // Stream with a running counter: bail out (dropping the connection) as
    // soon as the cap is passed, instead of buffering the whole body first.
    // reqwest has already decompressed these chunks, so the cap applies to the
    // decoded size — which is what protects us from a decompression bomb.
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Read body failed: {e}"))?
    {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(format!(
                "Response too large: over {} MB",
                MAX_RESPONSE_BYTES / 1024 / 1024
            ));
        }
        body.extend_from_slice(&chunk);
    }

    String::from_utf8(body).map_err(|e| format!("Invalid UTF-8: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(language: Option<&str>) -> reqwest::Request {
        build_request(
            &Client::new(),
            "https://example.com/",
            &accept_language(language),
        )
        .build()
        .expect("request builds")
    }

    /// The shared fingerprint actually reaches the wire through reqwest. The
    /// set and the order are asserted in `uadp_client::browse`; what is checked
    /// here is that this module still applies them.
    #[test]
    fn the_browser_like_headers_are_preserved() {
        let req = request(None);
        let headers = req.headers();
        for name in [
            "user-agent",
            "accept",
            "accept-language",
            "sec-fetch-dest",
            "sec-fetch-mode",
            "sec-fetch-site",
            "sec-fetch-user",
            "upgrade-insecure-requests",
        ] {
            assert!(headers.get(name).is_some(), "missing header: {name}");
        }
        let ua = headers["user-agent"].to_str().expect("ascii user agent");
        assert!(ua.contains("Chrome/"), "user agent must look like a browser");
    }

    fn addr(s: &str) -> SocketAddr {
        SocketAddr::new(s.parse().expect("test ip parses"), 0)
    }

    #[test]
    fn resolved_addresses_must_all_be_public() {
        assert!(vet_addrs("h", &[addr("93.184.216.34"), addr("2606:2800:220:1:248:1893:25c8:1946")]).is_ok());
        for bad in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "::",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "::ffff:169.254.169.254",
        ] {
            assert!(vet_addrs("h", &[addr(bad)]).is_err(), "accepted {bad}");
        }
        // One private entry among public ones refuses the whole answer.
        assert!(vet_addrs("h", &[addr("93.184.216.34"), addr("10.0.0.1")]).is_err());
        assert!(vet_addrs("h", &[]).is_err());
    }

    #[tokio::test]
    async fn the_resolver_refuses_a_name_that_resolves_to_loopback() {
        let err = PublicOnlyResolver
            .resolve("localhost".parse().expect("name parses"))
            .await
            .err()
            .expect("localhost must be refused");
        assert!(err.to_string().contains("Refusing to fetch private address"), "{err}");
    }

    #[tokio::test]
    async fn fetch_url_refuses_a_loopback_target_without_connecting() {
        // Port 1 is never listening; the guard must reject before any I/O.
        let err = fetch_url("http://127.0.0.1:1/secret".to_string(), None)
            .await
            .expect_err("loopback must be refused");
        assert!(
            err.contains("Refusing to fetch private address"),
            "unexpected error: {err}"
        );
    }

    #[tokio::test]
    async fn fetch_url_rejects_empty_and_malformed_input() {
        assert!(fetch_url(String::new(), None).await.is_err());
        assert!(fetch_url("not a url".to_string(), Some("es".into())).await.is_err());
    }
}
