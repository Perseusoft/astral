//! What may become a shared derivation, and under which key.
//!
//! A derivation made on a server can be handed to the next client that asks
//! for the same page — that is the whole point of a shared cache, and it is
//! also the thing that must never happen to a page that was for one person.
//! Two rules decide it, and they live here, in the crate both sides link,
//! rather than once in the service and once in the desktop:
//!
//! 1. **Which URLs are shareable** — [`shareable_url`]. A URL that is itself a
//!    secret (credentials in the authority, a token, a signature or a one-time
//!    code in the query) is refused before anything is fetched. The desktop
//!    applies the same rule *before* calling the gateway, so such a URL never
//!    leaves the device at all; the service applies it again because the
//!    desktop is not the only caller it will ever have.
//! 2. **Which requests are the same request** — [`cache_key`]. A URL is not a
//!    key. The same page in two languages is two derivations; the same page
//!    with and without a tracking parameter is one.
//!
//! Both are pure functions of the URL and the language, so a test can state
//! them as a table.

use sha2::{Digest, Sha256};
use url::Url;

use crate::mark::Mark;

/// Why a URL will not become a shared object.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unshareable {
    /// Not an absolute `http(s)` URL with a host — the same bar [`crate::Capture`] sets.
    NotHttp,
    /// `user:pass@host`. A credential in the authority is a credential.
    Credentials,
    /// A query parameter whose *name* says it carries a secret: `token`,
    /// `signature`, `session`, `code`… The value is deliberately not reported.
    SecretParam(String),
    /// A query parameter whose *value* is shaped like a secret — long and
    /// token-like, or a JWT — under a name this crate has no opinion on. The
    /// name is reported, never the value.
    OpaqueValue(String),
}

impl std::fmt::Display for Unshareable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Unshareable::NotHttp => write!(f, "not an absolute http(s) URL"),
            Unshareable::Credentials => write!(f, "URL carries credentials"),
            Unshareable::SecretParam(name) => write!(f, "query parameter `{name}` names a secret"),
            Unshareable::OpaqueValue(name) => write!(f, "query parameter `{name}` carries a token-shaped value"),
        }
    }
}

/// Query parameters that exist only to track the click. Dropped before keying
/// and before fetching: the page is the same without them, and a gateway that
/// forwarded them would be reporting the user's click to the publisher's
/// analytics on the user's behalf.
const TRACKING_PARAMS: &[&str] = &[
    "fbclid", "gclid", "gclsrc", "dclid", "msclkid", "twclid", "ttclid", "igshid", "yclid", "srsltid",
    "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "oly_anon_id", "oly_enc_id",
    "vero_id", "wickedid", "ref_src", "ref_url",
];

/// Parameter names that say, by name, that the value is a secret or identifies
/// a person. Matched case-insensitively, exactly or as the last word after
/// `_`, `-` or nothing (`access_token`, `X-Amz-Signature`, `sessionid`,
/// `csrftoken`).
const SECRET_SUFFIXES: &[&str] = &[
    "token", "authorization", "apikey", "secret", "password", "passwd", "session", "sessionid",
    "signature", "credential", "nonce", "bearer", "ticket", "email", "phone",
];

/// Names that mean a secret only when they are the whole name. `code` is an
/// OAuth authorisation code; `country_code` is a country. `key` is an API key;
/// `monkey` is a monkey.
const SECRET_EXACT: &[&str] = &["auth", "key", "pwd", "pass", "sid", "sig", "code", "otp", "jwt"];

/// Shortest query value that is treated as a token by shape alone. YouTube's
/// playlist ids are 34 characters and public; a JWT or an S3 signature is far
/// longer. Anything in between that is refused costs one cache miss, not a
/// leak.
const OPAQUE_VALUE_MIN_LEN: usize = 40;

fn is_tracking(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("utm_") || TRACKING_PARAMS.contains(&lower.as_str())
}

fn names_a_secret(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    SECRET_EXACT.contains(&lower.as_str()) || SECRET_SUFFIXES.iter().any(|s| lower.ends_with(s))
}

fn looks_opaque(value: &str) -> bool {
    if value.starts_with("eyJ") && value.matches('.').count() >= 1 {
        return true; // a JWT: base64url("{"…) with at least one dot
    }
    if value.len() < OPAQUE_VALUE_MIN_LEN {
        return false;
    }
    let tokenish = value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'=' | b'%' | b'+' | b'/'));
    let digits = value.bytes().filter(u8::is_ascii_digit).count();
    let letters = value.bytes().filter(u8::is_ascii_alphabetic).count();
    tokenish && digits >= 4 && letters >= 4
}

/// The URL as a shared cache may know it, or why it may not.
///
/// What changes on the way through: the fragment is dropped (it never reaches
/// a server), tracking parameters are removed, and the `url` crate has already
/// lowercased the scheme and host and dropped a default port. Nothing else is
/// touched — a trailing slash and the order of parameters both stay, because a
/// wrong miss costs a fetch and a wrong hit costs a user the wrong page.
pub fn shareable_url(raw: &str) -> Result<Url, Unshareable> {
    let mut url = Url::parse(raw).map_err(|_| Unshareable::NotHttp)?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(Unshareable::NotHttp);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Unshareable::Credentials);
    }
    url.set_fragment(None);

    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(name, _)| !is_tracking(name))
        .map(|(n, v)| (n.into_owned(), v.into_owned()))
        .collect();
    for (name, value) in &kept {
        if names_a_secret(name) {
            return Err(Unshareable::SecretParam(name.clone()));
        }
        if looks_opaque(value) {
            return Err(Unshareable::OpaqueValue(name.clone()));
        }
    }
    if kept.is_empty() {
        url.set_query(None);
    } else if kept.len() != url.query_pairs().count() {
        let mut q = url.query_pairs_mut();
        q.clear();
        for (n, v) in &kept {
            q.append_pair(n, v);
        }
    }
    Ok(url)
}

/// The key under which a derivation of `url`, fetched with this
/// `Accept-Language`, is stored.
///
/// `prism:<engine>:<language>:<sha256 of the URL>`. The engine version is in
/// the key so a prism with a new table never reads an old prism's object; the
/// language is in the clear so an operator can see what a cache holds without
/// being able to see for whom.
pub fn cache_key(url: &Url, accept_language: &str) -> String {
    let digest = Sha256::digest(url.as_str().as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    let lang: String = accept_language
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | ',' | ';' | '=' | '.'))
        .collect();
    format!("prism:{}:{}:{}", Mark::ENGINE, lang, &hex[..32])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(raw: &str) -> String {
        shareable_url(raw).unwrap().to_string()
    }

    #[test]
    fn tracking_parameters_and_the_fragment_are_not_part_of_the_page() {
        assert_eq!(
            ok("https://news.example/story?utm_source=x&utm_medium=y&fbclid=abc#top"),
            "https://news.example/story"
        );
        assert_eq!(ok("https://e.com/a?id=5&utm_campaign=c&gclid=1"), "https://e.com/a?id=5");
        // Order and the trailing slash are kept: they may be the page.
        assert_eq!(ok("https://e.com/a/?b=2&a=1"), "https://e.com/a/?b=2&a=1");
        assert_eq!(ok("HTTPS://E.com:443/x"), "https://e.com/x");
    }

    #[test]
    fn a_url_that_is_itself_a_secret_is_refused_by_name() {
        for (raw, name) in [
            ("https://e.com/doc?token=abc", "token"),
            ("https://e.com/doc?access_token=abc", "access_token"),
            ("https://e.com/cb?code=4/0AX", "code"),
            ("https://s3.example/o?X-Amz-Signature=ab", "X-Amz-Signature"),
            ("https://e.com/x?sessionid=1", "sessionid"),
            ("https://e.com/x?apiKey=1", "apiKey"),
            ("https://e.com/x?email=a@b.c", "email"),
        ] {
            assert_eq!(shareable_url(raw), Err(Unshareable::SecretParam(name.into())), "{raw}");
        }
        // A word that merely contains a secret's name is not a secret.
        for raw in [
            "https://e.com/x?country_code=ES",
            "https://e.com/x?postcode=28001",
            "https://e.com/x?monkey=1",
            "https://e.com/x?compass=n",
        ] {
            assert!(shareable_url(raw).is_ok(), "{raw}");
        }
        assert_eq!(shareable_url("https://u:p@e.com/x"), Err(Unshareable::Credentials));
        assert_eq!(shareable_url("file:///etc/passwd"), Err(Unshareable::NotHttp));
        assert_eq!(shareable_url("/relative"), Err(Unshareable::NotHttp));
    }

    #[test]
    fn a_url_that_is_itself_a_secret_is_refused_by_shape() {
        let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc";
        assert_eq!(
            shareable_url(&format!("https://e.com/x?t={jwt}")),
            Err(Unshareable::OpaqueValue("t".into()))
        );
        let long = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
        assert_eq!(
            shareable_url(&format!("https://e.com/x?share={long}")),
            Err(Unshareable::OpaqueValue("share".into()))
        );
        // Public identifiers that happen to be long-ish are not secrets.
        assert!(shareable_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf").is_ok());
        assert!(shareable_url("https://e.com/search?q=the+quick+brown+fox+jumps+over+the+lazy+dog+again+and+again").is_ok());
    }

    #[test]
    fn the_key_separates_languages_engines_and_pages_and_never_shows_the_url() {
        let a = shareable_url("https://e.com/a").unwrap();
        let b = shareable_url("https://e.com/b").unwrap();
        let k_es = cache_key(&a, "es-ES,es;q=0.9");
        let k_en = cache_key(&a, "en-US,en;q=0.9");
        assert_ne!(k_es, k_en, "one page in two languages is two derivations");
        assert_ne!(cache_key(&a, "es"), cache_key(&b, "es"));
        assert_eq!(cache_key(&a, "es"), cache_key(&a, "es"));
        assert!(k_es.starts_with(&format!("prism:{}:es-ES,es;q=0.9:", Mark::ENGINE)));
        assert!(!k_es.contains("e.com"));
        // Only key-safe characters, whatever the caller put in the language.
        assert!(!cache_key(&a, "es\r\nX: 1 *").contains(['\r', '\n', ' ', '*']));
    }

    #[test]
    fn stripping_tracking_makes_the_same_click_one_key() {
        let with = shareable_url("https://e.com/a?utm_source=tw").unwrap();
        let without = shareable_url("https://e.com/a").unwrap();
        assert_eq!(cache_key(&with, "en"), cache_key(&without, "en"));
    }
}
