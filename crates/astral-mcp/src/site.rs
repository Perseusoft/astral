//! "The same site": registrable-domain (eTLD+1) matching with the Public
//! Suffix List (#118).
//!
//! `evil-example.co.uk` is not `example.co.uk`, and `a.github.io` is not
//! `b.github.io`: the list says which suffixes are public (`co.uk`, and the
//! private-section `github.io`), so the registrable domain is the suffix plus
//! one label. The list comes from the `psl` crate (compiled in, no runtime
//! download; it is refreshed by bumping the crate). Licences: see
//! `docs/Astral_Tests.md`.
//!
//! Never use these to gate a credential. This is the *loose* notion (host level, any scheme or port). Anything that
//! gates a secret keeps matching exact origins ([`crate::project::origin_of`]).

use url::Host;

/// A host in its comparison form: IDNA (punycode) ASCII, lower case, no
/// brackets, no trailing dot. `None` for something that is not a host.
fn normalize(host: &str) -> Option<Host<String>> {
    let h = host.trim().trim_end_matches('.');
    if h.is_empty() {
        return None;
    }
    if let Ok(ip) = h.trim_start_matches('[').trim_end_matches(']').parse::<std::net::Ipv6Addr>() {
        return Some(Host::Ipv6(ip));
    }
    match Host::parse(h).ok()? {
        Host::Domain(d) => {
            let d = d.trim_end_matches('.');
            (!d.is_empty()).then(|| Host::Domain(d.to_owned()))
        }
        other => Some(other),
    }
}

fn host_string(h: &Host<String>) -> String {
    match h {
        Host::Domain(d) => d.clone(),
        Host::Ipv4(a) => a.to_string(),
        Host::Ipv6(a) => a.to_string(),
    }
}

/// The registrable domain of `host` (suffix plus one label).
///
/// - An IP address is its own site: returned as is.
/// - A single-label host (`localhost`, an intranet name) is its own site.
/// - A host that is itself a public suffix (`co.uk`, `github.io`) has no
///   registrable domain: `None`.
#[must_use]
pub(crate) fn registrable_domain(host: &str) -> Option<String> {
    let h = normalize(host)?;
    match &h {
        Host::Domain(d) if d.contains('.') => psl::domain(d.as_bytes()).and_then(|dom| std::str::from_utf8(dom.as_bytes()).ok()).map(str::to_owned),
        _ => Some(host_string(&h)),
    }
}

/// Is `host` itself a public suffix on the list (`com`, `co.uk`, `github.io`)?
/// An unknown single label (`localhost`) and IPs are not.
#[must_use]
pub fn is_public_suffix(host: &str) -> bool {
    match normalize(host) {
        Some(Host::Domain(d)) => psl::domain(d.as_bytes()).is_none() && psl::suffix(d.as_bytes()).is_some_and(|s| s.is_known()),
        _ => false,
    }
}

/// Do two hosts belong to the same site? Same registrable domain; hosts with
/// none (a bare public suffix, a malformed name) match only themselves.
#[must_use]
pub(crate) fn same_site(a: &str, b: &str) -> bool {
    let (Some(na), Some(nb)) = (normalize(a), normalize(b)) else {
        return false;
    };
    if na == nb {
        return true;
    }
    matches!((registrable_domain(a), registrable_domain(b)), (Some(x), Some(y)) if x == y)
}

/// Is it the same normalised host (lower case, trailing dots stripped, IDN as
/// punycode, IPv6 without brackets)? No registrable-domain logic: a sibling
/// subdomain is another host. Used by protected envs (#115 F3).
#[must_use]
pub fn same_host(a: &str, b: &str) -> bool {
    matches!((normalize(a), normalize(b)), (Some(x), Some(y)) if x == y)
}

/// [`same_host`] on two URLs: scheme, port, path and userinfo are ignored.
#[must_use]
pub fn same_host_url(a: &url::Url, b: &url::Url) -> bool {
    match (a.host_str(), b.host_str()) {
        (Some(x), Some(y)) => same_host(x, y),
        _ => false,
    }
}

/// [`same_site`] on two URLs: the scheme, port, path and userinfo are ignored.
/// `false` when either has no host.
#[must_use]
pub(crate) fn same_site_url(a: &url::Url, b: &url::Url) -> bool {
    match (a.host_str(), b.host_str()) {
        (Some(x), Some(y)) => same_site(x, y),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multi_label_public_suffixes_are_respected() {
        assert_eq!(registrable_domain("www.example.co.uk").as_deref(), Some("example.co.uk"));
        assert!(same_site("a.example.co.uk", "b.example.co.uk"));
        assert!(!same_site("evil-example.co.uk", "example.co.uk"));
        assert!(!same_site("example.co.uk", "other.co.uk"));
        assert_eq!(registrable_domain("co.uk"), None);
        assert!(!same_site("a.co.uk", "b.co.uk"));
    }

    #[test]
    fn the_private_section_splits_hosting_providers() {
        assert_eq!(registrable_domain("a.github.io").as_deref(), Some("a.github.io"));
        assert!(!same_site("a.github.io", "b.github.io"));
        assert!(same_site("www.a.github.io", "a.github.io"));
        assert_eq!(registrable_domain("github.io"), None);
        assert!(same_site("github.io", "GitHub.io."));
    }

    #[test]
    fn plain_com_hosts() {
        assert!(same_site("app.example.com", "example.com"));
        assert!(same_site("app.example.com", "api.example.com"));
        assert!(!same_site("evilexample.com", "example.com"));
        assert!(!same_site("example.com.evil.com", "example.com"));
    }

    #[test]
    fn ips_and_single_label_hosts_are_their_own_site() {
        assert!(same_site("127.0.0.1", "127.0.0.1"));
        assert!(!same_site("127.0.0.1", "127.0.0.2"));
        assert!(!same_site("93.184.216.34", "34.216.184.93"));
        assert!(same_site("[::1]", "::1"));
        assert_eq!(registrable_domain("10.0.0.1").as_deref(), Some("10.0.0.1"));
        assert!(same_site("localhost", "LOCALHOST."));
        assert!(!same_site("localhost", "example.localhost.evil"));
        assert!(!same_site("localhost", "127.0.0.1"));
    }

    #[test]
    fn trailing_dots_and_case_are_ignored() {
        assert!(same_site("App.Example.COM.", "example.com"));
        assert_eq!(registrable_domain("WWW.Example.Com.").as_deref(), Some("example.com"));
        assert!(same_site("example.com..", "example.com"));
    }

    #[test]
    fn idn_and_punycode_agree() {
        assert_eq!(registrable_domain("www.bücher.de").as_deref(), Some("xn--bcher-kva.de"));
        assert!(same_site("bücher.de", "XN--BCHER-KVA.DE"));
        assert!(!same_site("bücher.de", "bucher.de"));
    }

    #[test]
    fn public_suffixes_are_recognised() {
        for h in ["com", "co.uk", "github.io", "CO.UK."] {
            assert!(is_public_suffix(h), "{h}");
        }
        for h in ["example.com", "localhost", "127.0.0.1", "a.github.io", ""] {
            assert!(!is_public_suffix(h), "{h}");
        }
    }

    #[test]
    fn same_host_is_not_same_site() {
        assert!(same_host("App.Example.com.", "app.example.com"));
        assert!(same_host("bücher.de", "xn--bcher-kva.de"));
        assert!(same_host("[::1]", "::1"));
        assert!(!same_host("staging.example.com", "app.example.com"));
        assert!(!same_host("example.com", "app.example.com"));
        assert!(!same_host("", ""));
    }

    #[test]
    fn garbage_matches_nothing() {
        assert!(!same_site("", ""));
        assert!(!same_site(".", "."));
        assert!(!same_site("a b.com", "a b.com"));
        assert_eq!(registrable_domain(""), None);
    }

    #[test]
    fn urls_ignore_scheme_port_and_path() {
        let u = |s: &str| url::Url::parse(s).unwrap();
        assert!(same_site_url(&u("http://app.example.com:8080/x"), &u("https://example.com/")));
        assert!(!same_site_url(&u("https://a.github.io/"), &u("https://b.github.io/")));
        assert!(!same_site_url(&u("about:blank"), &u("https://example.com/")));
    }
}
