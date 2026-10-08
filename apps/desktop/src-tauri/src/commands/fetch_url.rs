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

use reqwest::{Client, RequestBuilder, Url};
use uadp_client::browse::{accept_language, browser_headers, validate_public_url};

/// Hard cap on the response body, enforced while streaming so an oversized
/// body is never fully buffered.
const MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024;

/// Redirect hops allowed. Every hop is re-validated against the destination
/// policy, so a public URL cannot bounce us into the private network.
const MAX_REDIRECTS: usize = 5;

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

    let parsed = Url::parse(&url).map_err(|e| format!("Invalid URL: {e}"))?;
    validate_public_url(&parsed)?;

    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > MAX_REDIRECTS {
                return attempt.error(format!("Too many redirects (> {MAX_REDIRECTS})"));
            }
            match validate_public_url(attempt.url()) {
                Ok(()) => attempt.follow(),
                Err(e) => attempt.error(e),
            }
        }))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let mut resp = build_request(&client, &url, &accept_language(language.as_deref()))
        .send()
        .await
        .map_err(|e| format!("Fetch failed: {e}"))?;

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
