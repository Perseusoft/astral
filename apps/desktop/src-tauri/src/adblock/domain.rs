//! Which site a page belongs to, and which pages are never blocked.
//!
//! A site exception is keyed by the registrable domain (`example.co.uk`, not
//! `www.example.co.uk`), so one switch covers a site's subdomains.

use std::net::IpAddr;

/// The host of an `http(s)` URL, lowercase, without a trailing dot or the
/// brackets of an IPv6 literal. `None` for any other scheme or a URL with no host.
#[must_use]
pub fn host_of(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url.trim()).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    normalize_host(parsed.host_str()?)
}

fn normalize_host(host: &str) -> Option<String> {
    let h = host.trim().trim_start_matches('[').trim_end_matches(']').trim_end_matches('.').to_ascii_lowercase();
    if h.is_empty() || h.contains(|c: char| c.is_whitespace() || c == '/' || c == '@') {
        return None;
    }
    Some(h)
}

/// The key a site exception is stored under for `host`: the registrable domain.
///
/// An IP address and a single-label name (`localhost`, an intranet host) are
/// their own site. A host that is itself a public suffix (`github.io`) has no
/// registrable domain and keys as itself.
#[must_use]
pub fn site_key(host: &str) -> Option<String> {
    let h = normalize_host(host)?;
    if h.parse::<IpAddr>().is_ok() || !h.contains('.') {
        return Some(h);
    }
    let registrable = psl::domain(h.as_bytes()).and_then(|d| std::str::from_utf8(d.as_bytes()).ok()).map(str::to_owned);
    Some(registrable.unwrap_or(h))
}

#[cfg(debug_assertions)]
static LOOPBACK_BLOCKABLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Debug builds only, for the `examples/` apps: DevLab lives on `127.0.0.1`, which
/// is otherwise never blocked. Calling this lifts that exemption for the process.
#[cfg(debug_assertions)]
pub fn examples_block_loopback() {
    LOOPBACK_BLOCKABLE.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Hosts that are never blocked: this machine and the local network's own names.
#[must_use]
pub fn is_exempt(host: &str) -> bool {
    let Some(h) = normalize_host(host) else { return false };
    #[cfg(debug_assertions)]
    if LOOPBACK_BLOCKABLE.load(std::sync::atomic::Ordering::SeqCst) {
        return false;
    }
    if h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return true;
    }
    h.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_site_is_keyed_by_its_registrable_domain() {
        assert_eq!(site_key("www.example.com").as_deref(), Some("example.com"));
        assert_eq!(site_key("a.b.example.co.uk").as_deref(), Some("example.co.uk"));
        assert_eq!(site_key("EXAMPLE.com.").as_deref(), Some("example.com"));
        assert_eq!(site_key("user.github.io").as_deref(), Some("user.github.io"));
    }

    #[test]
    fn ips_and_single_label_hosts_are_their_own_site() {
        assert_eq!(site_key("192.168.1.5").as_deref(), Some("192.168.1.5"));
        assert_eq!(site_key("[::1]").as_deref(), Some("::1"));
        assert_eq!(site_key("intranet").as_deref(), Some("intranet"));
        assert_eq!(site_key("github.io").as_deref(), Some("github.io"));
        assert_eq!(site_key(""), None);
        assert_eq!(site_key("a b"), None);
    }

    #[test]
    fn only_web_urls_have_a_host() {
        assert_eq!(host_of("https://Sub.Example.com/x?y=1").as_deref(), Some("sub.example.com"));
        assert_eq!(host_of("http://[::1]:3000/").as_deref(), Some("::1"));
        assert_eq!(host_of("about:blank"), None);
        assert_eq!(host_of("file:///etc/hosts"), None);
        assert_eq!(host_of("not a url"), None);
    }

    #[test]
    fn this_machine_and_local_names_are_never_blocked() {
        for h in ["localhost", "127.0.0.1", "127.0.0.9", "::1", "[::1]", "printer.local", "app.localhost"] {
            assert!(is_exempt(h), "{h} must be exempt");
        }
        for h in ["example.com", "local.example.com", "192.168.1.5", "notlocal"] {
            assert!(!is_exempt(h), "{h} must not be exempt");
        }
    }
}
