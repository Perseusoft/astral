//! Tauri command: fetch a URL from the user's machine with Chrome-like headers.
//! This bypasses server-side bot detection because the request comes from a
//! residential IP with a real browser TLS fingerprint (reqwest, not a datacenter).
//!
//! Note on compression: we deliberately do **not** send `Accept-Encoding`
//! ourselves. reqwest emits that header from its own enabled features
//! (`gzip`, `brotli`, `deflate` — see the workspace `Cargo.toml`) and only
//! decodes the encodings it advertised. Hand-writing the header suppresses
//! reqwest's automatic decompression, so the body arrives as raw compressed
//! bytes and `String::from_utf8` fails. Letting reqwest own the header keeps
//! the claim and the capability in sync.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use reqwest::{Client, RequestBuilder, Url};

/// Hard cap on the response body, enforced while streaming so an oversized
/// body is never fully buffered.
const MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024;

/// Redirect hops allowed. Every hop is re-validated against the destination
/// policy, so a public URL cannot bounce us into the private network.
const MAX_REDIRECTS: usize = 5;

/// Browser-like request headers.
///
/// These exist to get past bot detection and are deliberate — do not trim
/// them. `Accept-Encoding` is intentionally absent; see the module docs.
fn build_request(client: &Client, url: &str) -> RequestBuilder {
    client
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Cache-Control", "no-cache")
        .header("Sec-Fetch-Dest", "document")
        .header("Sec-Fetch-Mode", "navigate")
        .header("Sec-Fetch-Site", "none")
        .header("Sec-Fetch-User", "?1")
        .header("Upgrade-Insecure-Requests", "1")
}

/// True when `ip` is routable on the public internet.
///
/// Mirrors the intent of `validate_public_domain` in
/// `agent_runtime::commands`: the user's machine must not be used as a proxy
/// into its own LAN, its loopback interface, or a cloud metadata endpoint
/// (`169.254.169.254`, which is link-local).
fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => is_public_ipv6(v6),
    }
}

fn is_public_ipv4(v4: Ipv4Addr) -> bool {
    let [a, b, c, _] = v4.octets();
    let reserved = v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_documentation()
        || v4.is_unspecified()
        || v4.is_multicast()
        // 0.0.0.0/8 "this network"
        || a == 0
        // 100.64.0.0/10 carrier-grade NAT
        || (a == 100 && (b & 0xc0) == 64)
        // 192.0.0.0/24 IETF protocol assignments
        || (a == 192 && b == 0 && c == 0)
        // 198.18.0.0/15 benchmarking
        || (a == 198 && (b & 0xfe) == 18)
        // 240.0.0.0/4 reserved
        || a >= 240;
    !reserved
}

fn is_public_ipv6(v6: Ipv6Addr) -> bool {
    if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
        return false;
    }
    // Judge IPv4-mapped/compatible forms by the address they embed, otherwise
    // `::ffff:127.0.0.1` would slip through.
    if let Some(v4) = v6.to_ipv4_mapped() {
        return is_public_ipv4(v4);
    }
    if let Some(v4) = v6.to_ipv4() {
        return is_public_ipv4(v4);
    }
    let head = v6.segments()[0];
    // fc00::/7 unique-local, fe80::/10 link-local
    !((head & 0xfe00) == 0xfc00 || (head & 0xffc0) == 0xfe80)
}

/// Reject anything that is not a public http(s) destination.
///
/// Applied to the initial URL and again to every redirect hop.
///
/// Caveat: this inspects the URL only. A public hostname that *resolves* to a
/// private address (DNS rebinding) is not caught here — blocking that needs a
/// resolver-level hook in the connector.
fn validate_public_url(url: &Url) -> Result<(), String> {
    let scheme = url.scheme();
    if scheme != "https" && scheme != "http" {
        return Err(format!("Unsupported scheme: {scheme}"));
    }

    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    if host.is_empty() {
        return Err("URL has no host".into());
    }
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return Err(format!("Refusing to fetch local address: {host}"));
    }

    // `host_str` keeps IPv6 literals bracketed.
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        if !is_public_ip(ip) {
            return Err(format!("Refusing to fetch private address: {host}"));
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn fetch_url(url: String) -> Result<String, String> {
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

    let mut resp = build_request(&client, &url)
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

    fn url(s: &str) -> Url {
        Url::parse(s).expect("test URL parses")
    }

    /// Regression guard for the compression bug: reqwest only decompresses a
    /// response when it set `Accept-Encoding` itself. It adds that header at
    /// send time, so a freshly built request must not carry one.
    #[test]
    fn the_request_never_sets_accept_encoding_by_hand() {
        let client = Client::new();
        let req = build_request(&client, "https://example.com/")
            .build()
            .expect("request builds");
        assert!(
            req.headers().get(reqwest::header::ACCEPT_ENCODING).is_none(),
            "Accept-Encoding must be left to reqwest, otherwise it stops \
             decompressing and the body comes back as raw compressed bytes"
        );
    }

    /// The bot-detection headers are deliberate; this fails if they are trimmed.
    #[test]
    fn the_browser_like_headers_are_preserved() {
        let client = Client::new();
        let req = build_request(&client, "https://example.com/")
            .build()
            .expect("request builds");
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

    #[test]
    fn public_destinations_are_allowed() {
        for s in [
            "https://downloads.perseusoft.tech/astral-releases/latest.json",
            "https://example.com/article",
            "http://93.184.216.34/",
            "https://[2606:2800:220:1:248:1893:25c8:1946]/",
        ] {
            assert!(validate_public_url(&url(s)).is_ok(), "should allow {s}");
        }
    }

    #[test]
    fn loopback_and_private_destinations_are_refused() {
        for s in [
            "http://127.0.0.1:4030/",
            "http://127.1.2.3/",
            "http://localhost:1420/",
            "http://api.localhost/",
            "http://printer.local/",
            "http://10.0.0.5/",
            "http://192.168.1.1/admin",
            "http://172.16.4.2/",
            "http://0.0.0.0/",
            "http://[::1]/",
            "http://[fd00::1]/",
            "http://[fe80::1]/",
            "http://[::ffff:127.0.0.1]/",
        ] {
            assert!(validate_public_url(&url(s)).is_err(), "should refuse {s}");
        }
    }

    /// The cloud metadata endpoint is the classic SSRF target.
    #[test]
    fn the_cloud_metadata_endpoint_is_refused() {
        assert!(validate_public_url(&url("http://169.254.169.254/latest/meta-data/")).is_err());
        assert!(validate_public_url(&url("http://[fe80::a9fe:a9fe]/")).is_err());
    }

    #[test]
    fn non_http_schemes_are_refused() {
        for s in ["file:///etc/passwd", "ftp://example.com/x", "data:text/html,x"] {
            assert!(validate_public_url(&url(s)).is_err(), "should refuse {s}");
        }
    }

    #[tokio::test]
    async fn fetch_url_refuses_a_loopback_target_without_connecting() {
        // Port 1 is never listening; the guard must reject before any I/O.
        let err = fetch_url("http://127.0.0.1:1/secret".to_string())
            .await
            .expect_err("loopback must be refused");
        assert!(
            err.contains("Refusing to fetch private address"),
            "unexpected error: {err}"
        );
    }

    #[tokio::test]
    async fn fetch_url_rejects_empty_and_malformed_input() {
        assert!(fetch_url(String::new()).await.is_err());
        assert!(fetch_url("not a url".to_string()).await.is_err());
    }
}
