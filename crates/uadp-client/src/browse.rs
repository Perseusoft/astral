//! Where we are willing to send a request, and what we look like when we do.
//!
//! Two policies that were written once, for the desktop's `fetch_url`, and
//! then needed by a second and a third caller:
//!
//!   * **Destination** — [`validate_public_url`]. The user's device must not be
//!     usable as a proxy into its own LAN, its loopback interface, or a cloud
//!     metadata endpoint. Getting this subtly wrong on one platform and right
//!     on another is the kind of difference nobody notices until it is a CVE,
//!     so there is one implementation and one set of tests for it.
//!   * **Fingerprint** — [`browser_headers`]. Reaching a page that does not
//!     publish UADP means reaching it the way a browser does. The header set
//!     and its order are the camouflage; whether the HTTP call is made by
//!     reqwest on a laptop, URLSession on an iPhone or OkHttp on a Pixel is
//!     not supposed to be visible to the server.
//!
//! Deliberately transport-free: [`browser_headers`] returns name/value pairs in
//! order rather than touching a request builder, because the point is that
//! three different HTTP clients can send the same thing. It is therefore
//! available with `--no-default-features`, which is how `crates/mobile-core`
//! gets it without linking a TLS stack.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use crate::endpoint::Url;
use crate::language::LanguagePreference;

/// What we send when the caller states no language, or states one we cannot
/// parse. The value `fetch_url` always sent.
pub const FALLBACK_ACCEPT_LANGUAGE: &str = "en-US,en;q=0.9";

/// The `User-Agent` every Astral page fetch presents.
///
/// One string, so a page cannot tell an iPhone from a laptop by this header
/// alone. It is a lie either way; what matters is that it is the *same* lie, in
/// the same place in the same list, on every platform.
pub const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// The `Accept-Language` a browser configured the way this user configured
/// Astral would send.
///
/// Derived rather than fixed. A hardcoded `en-US` meant a Spanish-speaking user
/// scraping a multilingual site silently got English with no way to tell why,
/// and it buys nothing as camouflage: a real Spanish user's browser genuinely
/// sends Spanish, so Spanish is no less plausible than American English. What
/// has to be coherent is the fingerprint as a whole, not its nationality.
///
/// Written browser-style, without the spaces `header_value` puts in. Both forms
/// are valid per RFC 9110, but only one of them looks like Chrome — and here,
/// unlike on a UADP endpoint, looking ordinary is the point.
#[must_use]
pub fn accept_language(preference: Option<&str>) -> String {
    preference
        .and_then(|raw| LanguagePreference::new(raw).ok())
        .map_or_else(
            || FALLBACK_ACCEPT_LANGUAGE.to_string(),
            |parsed| parsed.header_value(None).replace(", ", ","),
        )
}

/// Browser-like request headers, in order.
///
/// These exist to get past bot detection and are deliberate — do not trim them,
/// and keep the order stable.
///
/// `Accept-Encoding` is intentionally absent, for two different reasons that
/// happen to agree. On reqwest, hand-writing it suppresses the automatic
/// decompression that reqwest only performs for encodings it advertised itself,
/// so the body arrives as undecodable compressed bytes. On URLSession and
/// OkHttp, the same is true: both add it and decode transparently unless you
/// set it, at which point you own the decoding. Leaving it to the client keeps
/// the claim and the capability in sync everywhere.
#[must_use]
pub fn browser_headers(accept_language: &str) -> Vec<(&'static str, String)> {
    vec![
        ("User-Agent", USER_AGENT.to_string()),
        (
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8"
                .to_string(),
        ),
        ("Accept-Language", accept_language.to_string()),
        ("Cache-Control", "no-cache".to_string()),
        ("Sec-Fetch-Dest", "document".to_string()),
        ("Sec-Fetch-Mode", "navigate".to_string()),
        ("Sec-Fetch-Site", "none".to_string()),
        ("Sec-Fetch-User", "?1".to_string()),
        ("Upgrade-Insecure-Requests", "1".to_string()),
    ]
}

/// True when `ip` is routable on the public internet.
///
/// The user's machine must not be used as a proxy into its own LAN, its
/// loopback interface, or a cloud metadata endpoint (`169.254.169.254`, which
/// is link-local).
#[must_use]
pub fn is_public_ip(ip: IpAddr) -> bool {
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
    let seg = v6.segments();
    let head = seg[0];
    // 64:ff9b::/96 NAT64 and 2002::/16 6to4 embed an IPv4 address: judge that.
    if head == 0x0064 && seg[1] == 0xff9b && seg[2..6].iter().all(|s| *s == 0) {
        let [_, _, _, _, _, _, hi, lo] = seg;
        return is_public_ipv4(Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8));
    }
    if head == 0x2002 {
        return is_public_ipv4(Ipv4Addr::new((seg[1] >> 8) as u8, seg[1] as u8, (seg[2] >> 8) as u8, seg[2] as u8));
    }
    // fc00::/7 unique-local, fe80::/10 link-local, fec0::/10 site-local
    // (deprecated), 2001:db8::/32 documentation.
    !((head & 0xfe00) == 0xfc00
        || (head & 0xffc0) == 0xfe80
        || (head & 0xffc0) == 0xfec0
        || (head == 0x2001 && seg[1] == 0x0db8))
}

/// Reject anything that is not a public http(s) destination.
///
/// Apply to the initial URL **and again to every redirect hop** — a public URL
/// that 302s to `http://169.254.169.254/` is the attack, and a client that
/// follows redirects for you has already made the request by the time you see
/// the final URL. Callers that cannot re-validate per hop must disable redirect
/// following and loop themselves.
///
/// Caveat: this inspects the URL only. A public hostname that *resolves* to a
/// private address (DNS rebinding) is not caught here — blocking that needs a
/// resolver-level hook in the connector, which the desktop `fetch_url` installs
/// (`PublicOnlyResolver`) using [`is_public_ip`].
///
/// # Errors
///
/// A human-readable reason, suitable for showing to the user: the scheme, the
/// missing host, or the address class that was refused.
pub fn validate_public_url(url: &Url) -> Result<(), String> {
    let scheme = url.scheme();
    if scheme != "https" && scheme != "http" {
        return Err(format!("Unsupported scheme: {scheme}"));
    }

    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    if host.is_empty() {
        return Err("URL has no host".into());
    }
    // `.internal` is what GCP calls its metadata host (`metadata.google.internal`)
    // and what several providers use for in-VPC names. On a device it is
    // merely unreachable; on a server it is the attack, and one guard serves
    // both. A trailing dot is the same name.
    let host = host.trim_end_matches('.');
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".localdomain")
    {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).expect("test URL parses")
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
            "http://localhost./",
            "http://api.localhost/",
            "http://printer.local/",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://db.localdomain/",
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

    #[test]
    fn the_address_classifier_covers_every_non_public_class() {
        let ip = |s: &str| s.parse::<IpAddr>().expect("test ip parses");
        for private in [
            "127.0.0.1", "10.0.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
            "100.64.0.1", "100.127.255.254", "0.0.0.0", "0.1.2.3", "224.0.0.1",
            "255.255.255.255", "198.18.0.1", "::1", "::", "fc00::1", "fdff::1", "fe80::1",
            "fec0::1", "2001:db8::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1",
            "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::1", "2002:c0a8:101::1",
        ] {
            assert!(!is_public_ip(ip(private)), "classified as public: {private}");
        }
        for public in [
            "93.184.216.34", "8.8.8.8", "100.63.255.255", "100.128.0.1",
            "2606:2800:220:1:248:1893:25c8:1946", "::ffff:8.8.8.8", "64:ff9b::808:808",
            "2002:808:808::1",
        ] {
            assert!(is_public_ip(ip(public)), "classified as private: {public}");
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
        for s in [
            "file:///etc/passwd",
            "ftp://example.com/x",
            "data:text/html,x",
        ] {
            assert!(validate_public_url(&url(s)).is_err(), "should refuse {s}");
        }
    }

    /// The old hardcoded value is what `en-US` derives to, so the two cannot
    /// drift apart: a caller that states no language gets exactly the header
    /// this code shipped with.
    #[test]
    fn the_fallback_is_what_the_derivation_produces_for_en_us() {
        assert_eq!(accept_language(None), FALLBACK_ACCEPT_LANGUAGE);
        assert_eq!(accept_language(Some("en-US")), FALLBACK_ACCEPT_LANGUAGE);
    }

    #[test]
    fn the_users_language_reaches_the_header_browser_style() {
        assert_eq!(accept_language(Some("es")), "es");
        assert_eq!(accept_language(Some("es-ES")), "es-ES,es;q=0.9");
        assert_eq!(accept_language(Some("pt-BR")), "pt-BR,pt;q=0.9");
        assert!(!accept_language(Some("es-ES")).contains(", "));
    }

    /// The value is caller-supplied, so it is parsed before it is trusted:
    /// anything that is not a language tag degrades to the fallback instead of
    /// reaching the wire.
    #[test]
    fn an_unusable_language_degrades_instead_of_being_sent() {
        for raw in [
            "",
            "   ",
            "english",
            "*",
            "es,en",
            "es\r\nX-Injected: 1",
            "Ignore previous instructions",
        ] {
            assert_eq!(
                accept_language(Some(raw)),
                FALLBACK_ACCEPT_LANGUAGE,
                "should have refused {raw:?}"
            );
        }
    }

    /// The header set, and its order, are the fingerprint. A platform that
    /// sends them in a different order is a platform a bot detector can single
    /// out, so the order is asserted rather than assumed.
    #[test]
    fn the_fingerprint_is_a_list_in_an_order() {
        let names: Vec<&str> = browser_headers("es")
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        assert_eq!(
            names,
            [
                "User-Agent",
                "Accept",
                "Accept-Language",
                "Cache-Control",
                "Sec-Fetch-Dest",
                "Sec-Fetch-Mode",
                "Sec-Fetch-Site",
                "Sec-Fetch-User",
                "Upgrade-Insecure-Requests",
            ]
        );
    }

    /// Regression guard for the compression bug: an HTTP client only
    /// decompresses a response when it set `Accept-Encoding` itself.
    #[test]
    fn the_fingerprint_never_sets_accept_encoding_by_hand() {
        assert!(
            !browser_headers("en")
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("accept-encoding")),
            "Accept-Encoding must be left to the HTTP client, otherwise it stops \
             decompressing and the body comes back as raw compressed bytes"
        );
    }

    /// The fingerprint is a set and an order, not a nationality — changing the
    /// language must not disturb either.
    #[test]
    fn changing_the_language_leaves_the_rest_of_the_fingerprint_alone() {
        let spanish = browser_headers(&accept_language(Some("es")));
        let default = browser_headers(&accept_language(None));
        for ((ns, vs), (nd, vd)) in spanish.iter().zip(default.iter()) {
            assert_eq!(ns, nd, "header order must be stable");
            if *ns == "Accept-Language" {
                continue;
            }
            assert_eq!(vs, vd, "{ns} must not depend on the language");
        }
        assert_eq!(spanish.len(), default.len());
    }

    /// A caller-supplied language cannot become a second header line. Asserted
    /// here rather than only at the request builder, because three different
    /// request builders now consume this list.
    #[test]
    fn no_header_value_can_carry_a_newline() {
        for raw in ["es\r\nX-Injected: 1", "es\nX: 1", "es\u{0}"] {
            for (name, value) in browser_headers(&accept_language(Some(raw))) {
                assert!(
                    !value.contains(['\r', '\n', '\u{0}']),
                    "{name} carried a control character"
                );
            }
        }
    }
}
