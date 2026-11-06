//! URL identity and text folding for bookmarks.
//!
//! Two URLs are "the same bookmark" when their [`normalize`]d keys match:
//! scheme and host lowercased (IDN hosts in punycode), default port dropped,
//! fragment dropped, trailing slashes of the path dropped, empty query dropped.
//! The query string is kept as written — `?a=1&b=2` and `?b=2&a=1` are
//! different pages to most servers. `http` and `https` stay distinct. The
//! stored URL is the parsed URL as `url` serializes it (fragment and all); the
//! key is only for lookups and dedupe.

use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;
use url::{Position, Url};

/// Schemes a bookmark may point at. `javascript:` and `data:` are refused (a
/// bookmark opens in a panel), `place:`/`chrome:`/`about:` are browser-internal.
const SUPPORTED_SCHEMES: [&str; 4] = ["http", "https", "file", "ftp"];

/// Parse `raw` and check it is a URL a bookmark may hold.
#[must_use]
pub fn parse_supported(raw: &str) -> Option<Url> {
    let url = Url::parse(raw.trim()).ok()?;
    SUPPORTED_SCHEMES.contains(&url.scheme()).then_some(url)
}

/// The lookup key of `raw`, or `None` if it is not a supported URL.
#[must_use]
pub fn normalize(raw: &str) -> Option<String> {
    let url = parse_supported(raw)?;
    Some(key_of(&url))
}

/// The lookup key of an already-parsed URL.
#[must_use]
pub fn key_of(url: &Url) -> String {
    // `url` has already lowercased the scheme and a special scheme's host, and
    // dropped a default port. Everything before the path is therefore final.
    let mut key = url[..Position::BeforePath].to_owned();
    key.push_str(url.path().trim_end_matches('/'));
    if let Some(q) = url.query().filter(|q| !q.is_empty()) {
        key.push('?');
        key.push_str(q);
    }
    key
}

/// Lowercase and strip diacritics, for case- and accent-insensitive search:
/// "Café Ñandú" → "cafe nandu".
#[must_use]
pub fn fold(text: &str) -> String {
    text.nfd().filter(|c| !is_combining_mark(*c)).flat_map(char::to_lowercase).collect()
}

/// The text `bookmarks_search` matches against: folded title and URL.
#[must_use]
pub fn search_key(title: &str, url: Option<&str>) -> String {
    let mut key = fold(title);
    if let Some(url) = url {
        key.push('\n');
        key.push_str(&fold(url));
    }
    key
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_case_default_port_fragment_and_trailing_slash_do_not_matter() {
        let same = [
            "https://Example.COM/",
            "https://example.com",
            "https://example.com:443/",
            "https://example.com/#top",
            "HTTPS://example.com//",
            "  https://example.com/?  ",
        ];
        for raw in same {
            assert_eq!(normalize(raw).as_deref(), Some("https://example.com"), "{raw}");
        }
        assert_eq!(normalize("http://example.com:80/a/b/").as_deref(), Some("http://example.com/a/b"));
        assert_eq!(normalize("http://example.com:8080/a").as_deref(), Some("http://example.com:8080/a"));
    }

    #[test]
    fn path_case_query_and_scheme_do_matter() {
        assert_ne!(normalize("https://example.com/A"), normalize("https://example.com/a"));
        assert_ne!(normalize("https://example.com/?a=1"), normalize("https://example.com/?a=2"));
        assert_ne!(normalize("http://example.com"), normalize("https://example.com"));
        assert_eq!(normalize("https://example.com/p?q=1#x").as_deref(), Some("https://example.com/p?q=1"));
    }

    #[test]
    fn idn_hosts_compare_in_punycode() {
        assert_eq!(normalize("https://BÜCHER.de/"), normalize("https://xn--bcher-kva.de"));
    }

    #[test]
    fn unsupported_or_broken_urls_have_no_key() {
        for raw in ["javascript:alert(1)", "data:text/html,hi", "place:sort=8", "chrome://settings", "not a url", ""] {
            assert_eq!(normalize(raw), None, "{raw}");
        }
        assert!(normalize("file:///Users/x/notes.html").is_some());
        assert!(normalize("ftp://ftp.example.com/pub/").is_some());
    }

    #[test]
    fn folding_ignores_case_and_accents() {
        assert_eq!(fold("Café Ñandú ÅNGSTRÖM"), "cafe nandu angstrom");
        assert_eq!(search_key("Mañana", Some("https://EX.com/Ä")), "manana\nhttps://ex.com/a");
    }
}
