//! How long a shared derivation may be served.
//!
//! A flat number would be wrong in both directions: an hour is nothing for a
//! news story and far too long for a price. The object says what it is
//! (`uadp_type`), and the publisher may have said how long its page is good
//! for (`Cache-Control`), so the policy reads both and takes the shorter.

use std::time::Duration;

/// The longest a derivation of each type is served, with no word from the
/// publisher.
///
/// | type | TTL | why |
/// |---|---|---|
/// | `uadp:article` | 1 h | prose; corrections are rare and a reader can see the age |
/// | `uadp:media_item` | 1 h | title, creator, duration, thumbnail — stable |
/// | `uadp:post` | 10 min | likes, reposts and replies move |
/// | `uadp:product` | 5 min | price and stock are the fields a reader acts on |
/// | `uadp:web_page` | 5 min | the floor; often a bot wall or a thin page that a device fetch would read better |
pub fn ttl_for_type(uadp_type: &str) -> Duration {
    match uadp_type {
        "uadp:article" | "uadp:media_item" => Duration::from_secs(3600),
        "uadp:post" => Duration::from_secs(600),
        "uadp:product" | "uadp:web_page" => Duration::from_secs(300),
        _ => Duration::from_secs(300),
    }
}

/// What the publisher's `Cache-Control` allows a shared cache to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Upstream {
    /// No header, or nothing in it that bounds a shared copy.
    Silent,
    /// `no-store`: the publisher asked that nothing be kept. Honoured.
    NoStore,
    /// `s-maxage=N` (preferred, it is addressed to shared caches) or
    /// `max-age=N`, with N > 0. A bound on ours, never an extension of it.
    MaxAge(Duration),
}

/// Read `Cache-Control`.
///
/// `private` is deliberately not a refusal. It means "for one user", and the
/// response it describes was fetched with no cookies and no credentials: it is
/// the page any anonymous reader gets, which is exactly the thing a shared
/// derivation claims to be. `max-age=0` and `no-cache` are likewise ignored —
/// they say "revalidate before reuse", and a derivation that states its own
/// retrieval time (`derived.ts`) is revalidated by the reader, not the cache.
pub fn read_cache_control(header: Option<&str>) -> Upstream {
    let Some(header) = header else {
        return Upstream::Silent;
    };
    let mut max_age = None;
    let mut s_maxage = None;
    for directive in header.split(',') {
        let directive = directive.trim();
        let (name, value) = match directive.split_once('=') {
            Some((n, v)) => (n.trim().to_ascii_lowercase(), Some(v.trim().trim_matches('"'))),
            None => (directive.to_ascii_lowercase(), None),
        };
        match (name.as_str(), value) {
            ("no-store", _) => return Upstream::NoStore,
            ("s-maxage", Some(v)) => s_maxage = v.parse::<u64>().ok(),
            ("max-age", Some(v)) => max_age = v.parse::<u64>().ok(),
            _ => {}
        }
    }
    match s_maxage.or(max_age) {
        Some(secs) if secs > 0 => Upstream::MaxAge(Duration::from_secs(secs)),
        _ => Upstream::Silent,
    }
}

/// The TTL a derivation is stored with, or `None` when it is not stored.
pub fn ttl(uadp_type: &str, upstream: Upstream) -> Option<Duration> {
    let ours = ttl_for_type(uadp_type);
    match upstream {
        Upstream::NoStore => None,
        Upstream::Silent => Some(ours),
        Upstream::MaxAge(theirs) => Some(ours.min(theirs)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_type_decides_the_ceiling() {
        assert_eq!(ttl_for_type("uadp:article"), Duration::from_secs(3600));
        assert_eq!(ttl_for_type("uadp:product"), Duration::from_secs(300));
        assert_eq!(ttl_for_type("uadp:post"), Duration::from_secs(600));
        assert_eq!(ttl_for_type("uadp:web_page"), Duration::from_secs(300));
        assert_eq!(ttl_for_type("uadp:something_new"), Duration::from_secs(300), "unknown types get the shortest");
    }

    #[test]
    fn the_publisher_can_shorten_or_forbid_but_never_extend() {
        assert_eq!(ttl("uadp:article", Upstream::NoStore), None);
        assert_eq!(ttl("uadp:article", Upstream::MaxAge(Duration::from_secs(60))), Some(Duration::from_secs(60)));
        assert_eq!(ttl("uadp:product", Upstream::MaxAge(Duration::from_secs(86_400))), Some(Duration::from_secs(300)));
        assert_eq!(ttl("uadp:article", Upstream::Silent), Some(Duration::from_secs(3600)));
    }

    #[test]
    fn cache_control_is_read_the_way_a_shared_cache_reads_it() {
        assert_eq!(read_cache_control(None), Upstream::Silent);
        assert_eq!(read_cache_control(Some("no-store")), Upstream::NoStore);
        assert_eq!(read_cache_control(Some("private, no-store, max-age=0")), Upstream::NoStore);
        assert_eq!(read_cache_control(Some("public, max-age=120")), Upstream::MaxAge(Duration::from_secs(120)));
        assert_eq!(
            read_cache_control(Some("max-age=120, s-maxage=30")),
            Upstream::MaxAge(Duration::from_secs(30)),
            "s-maxage is addressed to us and wins"
        );
        assert_eq!(read_cache_control(Some("private, max-age=0, must-revalidate")), Upstream::Silent);
        assert_eq!(read_cache_control(Some("no-cache")), Upstream::Silent);
        assert_eq!(read_cache_control(Some("max-age=abc")), Upstream::Silent);
    }
}
