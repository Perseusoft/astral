//! Where a declared endpoint is allowed to point, and how a request URL is
//! built from one.
//!
//! An endpoint path is published by the service, in a document this client
//! fetched over the network, and is then pasted onto a base URL and requested
//! **with the user's bearer token attached**. So the only thing that matters
//! about it is the thing a string cannot state: that the request it produces
//! still lands on the service we were talking to.
//!
//! Two guards, because either one alone has been enough to be wrong before:
//!
//! 1. [`EndpointPath`] refuses, at the moment the document is read, every
//!    spelling that names an origin. It is the shape `packages/uadp-core`'s
//!    `EndpointPathSchema` settled on — `^\/(?!\/)[^\s?#\\]*$` — so that the
//!    two sides of the protocol agree on what a declared endpoint is.
//! 2. [`resolve`] builds the URL with the URL parser rather than a format
//!    string, and then **asserts** that the scheme, host and port of the result
//!    are the base's. A constructor believed to be safe is not evidence; the
//!    comparison is.
//!
//! What made this urgent: `format!("{base}{endpoint}")` survives the
//! protocol-relative form but not userinfo. With a base that has no path of its
//! own — `http://localhost:4001`, the shape every developer runs locally — an
//! endpoint beginning `@evil.example/` produces
//! `http://localhost:4001@evil.example/...`, whose host is `evil.example` and
//! whose `Authorization` header is the user's. A production base
//! (`https://uadp.perseusoft.tech/nova`) happened to be immune only because it
//! has a path segment for the `@` to land in.

use serde::{Deserialize, Deserializer, Serialize};
use std::fmt;
use std::str::FromStr;

// The same type `reqwest::Url` re-exports, named at its source. An origin
// check is protocol, not transport: it has to hold on a platform whose HTTP
// client is URLSession or OkHttp just as it holds on reqwest.
pub use url::Url;

/// Longest endpoint path accepted, matching `NAVIGATION_FLOOR.href_chars_max`
/// in `packages/uadp-core`.
pub const ENDPOINT_PATH_MAX: usize = 2048;

/// Why an endpoint was refused.
///
/// A distinct error type, never folded into the transport error: "this service
/// declared an endpoint on another origin" and "this service did not answer"
/// are different events, and whoever reads the log has to be able to tell a
/// hostile manifest from a flaky network.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum EndpointError {
    /// The declared value is not an absolute path on the service.
    #[error("endpoint {raw:?} is not an absolute path on the service: {reason}")]
    NotAPath {
        /// The value as published.
        raw: String,
        /// Which rule it broke.
        reason: &'static str,
    },

    /// The base URL the path would be resolved against is unusable.
    #[error("service base URL {raw:?} is unusable: {reason}")]
    BadBase {
        /// The base as configured or discovered.
        raw: String,
        /// Which rule it broke.
        reason: &'static str,
    },

    /// The resolved URL does not sit on the base's origin. Refused — never
    /// downgraded to "request the base instead", which would turn an attack
    /// into a confusing success.
    #[error("endpoint {path:?} resolved to {resolved} — off the service origin {origin}")]
    OffOrigin {
        /// The declared path.
        path: String,
        /// What it resolved to.
        resolved: String,
        /// The origin it was required to stay on.
        origin: String,
    },
}

/// An endpoint path that has been checked to be a path, and nothing else.
///
/// Validated on construction and on deserialization, so a malformed manifest
/// fails where it is *read* rather than at the moment some later code decides
/// to make a request out of it.
///
/// Holding one is not permission to request it: a path has no origin, so no
/// amount of checking a string can make it same-origin. That question is
/// [`resolve`]'s, and it is answered against a specific base.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct EndpointPath(String);

impl EndpointPath {
    /// Check a published value and keep it if it is a path on the service.
    ///
    /// Refused, and why:
    ///
    /// - empty, or longer than [`ENDPOINT_PATH_MAX`];
    /// - not starting with `/` — `@evil.example/x` and `evil.example/x` are
    ///   relative references that a base without a path of its own turns into
    ///   another host;
    /// - starting with `//` — that is an origin wearing a leading slash;
    /// - containing `\` — a special-scheme URL parser reads it as a separator,
    ///   so `/\evil.example/x` is the same attack respelled;
    /// - containing `?` or `#` — an endpoint declares a location, not a query
    ///   or a fragment, and one that could smuggle a query could rewrite
    ///   parameters the caller believes it controls;
    /// - containing whitespace or a control character;
    /// - containing `@` — userinfo is the form that defeats concatenation, and
    ///   a rule about *where* the `@` sits is a rule that has to be re-derived
    ///   correctly at every call site;
    /// - containing a `.` or `..` segment, in any of the percent-encoded
    ///   spellings the URL parser also resolves. The base may carry a path
    ///   (`/nova`), and `..` is how a service walks out of its own prefix into
    ///   a sibling's.
    ///
    /// # Errors
    ///
    /// [`EndpointError::NotAPath`], naming the rule that was broken.
    pub fn parse(raw: &str) -> Result<Self, EndpointError> {
        let refuse = |reason: &'static str| {
            Err(EndpointError::NotAPath {
                raw: raw.to_string(),
                reason,
            })
        };

        if raw.is_empty() {
            return refuse("empty");
        }
        if raw.len() > ENDPOINT_PATH_MAX {
            return refuse("longer than 2048 characters");
        }
        if !raw.starts_with('/') {
            return refuse("does not start with '/', so it can name another host");
        }
        if raw.starts_with("//") {
            return refuse("starts with '//', which is an origin, not a path");
        }
        if raw.contains('\\') {
            return refuse("contains '\\', which the URL parser reads as a separator");
        }
        if raw.contains('?') || raw.contains('#') {
            return refuse("contains a query or a fragment");
        }
        if raw.contains('@') {
            return refuse("contains '@', which can become userinfo and retarget the host");
        }
        if raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return refuse("contains whitespace or a control character");
        }
        if raw.split('/').any(is_dot_segment) {
            return refuse("contains a '.' or '..' segment");
        }

        Ok(Self(raw.to_string()))
    }

    /// The path, as published.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Whether a path segment is one the URL parser would resolve away.
///
/// `%2e` is `.` to the URL parser, ASCII-case-insensitively, so looking for the
/// literal dots alone would let `/%2e%2e/` through — and `/%2e%2e/` walks up
/// exactly like `/../`.
fn is_dot_segment(segment: &str) -> bool {
    fn dots(segment: &str) -> Option<usize> {
        let mut rest = segment;
        let mut count = 0usize;
        while !rest.is_empty() {
            if let Some(tail) = rest.strip_prefix('.') {
                rest = tail;
            } else if rest.len() >= 3 && rest[..3].eq_ignore_ascii_case("%2e") {
                rest = &rest[3..];
            } else {
                return None;
            }
            count += 1;
        }
        Some(count)
    }

    matches!(dots(segment), Some(1 | 2))
}

impl fmt::Display for EndpointPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl AsRef<str> for EndpointPath {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl FromStr for EndpointPath {
    type Err = EndpointError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl<'de> Deserialize<'de> for EndpointPath {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).map_err(serde::de::Error::custom)
    }
}

/// Build the request URL for `path` on the service at `base_url`.
///
/// The base's own path is kept as a prefix — `https://host/nova` + `/feed` is
/// `https://host/nova/feed`, which is what the deployed layout means and what
/// `Url::join` would silently throw away, since a joined value starting with
/// `/` replaces the whole path.
///
/// The result is produced by the URL parser and then checked: scheme, host and
/// port must be the base's, and the result must carry no credentials. That
/// check is the contract. It is deliberately not an assumption about
/// [`Url::set_path`] being unable to move a host — the value being checked is
/// remote input, and comparing three fields costs nothing next to being wrong
/// about it.
///
/// # Errors
///
/// - [`EndpointError::BadBase`] if the base is unparseable, is not `http(s)`,
///   or carries userinfo of its own.
/// - [`EndpointError::OffOrigin`] if the resolved URL leaves the base's origin.
pub fn resolve(base_url: &str, path: &EndpointPath) -> Result<Url, EndpointError> {
    let bad_base = |reason: &'static str| EndpointError::BadBase {
        raw: base_url.to_string(),
        reason,
    };

    let base = Url::parse(base_url).map_err(|_| bad_base("not a URL"))?;
    if !matches!(base.scheme(), "http" | "https") {
        return Err(bad_base("scheme is not http or https"));
    }
    if !base.username().is_empty() || base.password().is_some() {
        return Err(bad_base(
            "carries userinfo, so its host is not what it reads as",
        ));
    }
    if base.host_str().is_none() {
        return Err(bad_base("has no host"));
    }

    let mut url = base.clone();
    // A base's query or fragment is not part of an endpoint's location; a
    // caller that needs a query adds one after this returns.
    url.set_query(None);
    url.set_fragment(None);

    let mut joined = base.path().trim_end_matches('/').to_string();
    joined.push_str(path.as_str());
    url.set_path(&joined);

    let same_origin = url.scheme() == base.scheme()
        && url.host_str() == base.host_str()
        && url.port_or_known_default() == base.port_or_known_default()
        && url.username().is_empty()
        && url.password().is_none();

    if !same_origin {
        return Err(EndpointError::OffOrigin {
            path: path.as_str().to_string(),
            resolved: url.to_string(),
            origin: base.origin().ascii_serialization(),
        });
    }

    Ok(url)
}

/// [`EndpointPath::parse`] then [`resolve`], for a caller holding a value that
/// was never validated — an endpoint read out of a raw JSON manifest, or a path
/// an LLM put in a plan.
///
/// # Errors
///
/// Whatever either step refuses.
pub fn resolve_raw(base_url: &str, raw: &str) -> Result<Url, EndpointError> {
    resolve(base_url, &EndpointPath::parse(raw)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The two base shapes that exist in this product. The one without a path
    /// is the vulnerable one: it is what `http://localhost:{port}` is in dev,
    /// and it is the shape where a stray `@` had nowhere safe to land.
    const BASE_NO_PATH: &str = "http://localhost:4001";
    const BASE_WITH_PATH: &str = "https://uadp.perseusoft.tech/nova";

    /// Every spelling that names another origin, refused at the boundary.
    #[test]
    fn a_path_that_can_name_another_origin_is_refused() {
        for hostile in [
            "@evil.example/x",
            "//evil.example/x",
            "///evil.example/x",
            "/\\evil.example/x",
            "\\\\evil.example/x",
            "https://evil.example/x",
            "http://evil.example/x",
            "//user@evil.example/x",
            "/feed@evil.example",
            "/../../pulse/uadp/v1/feed",
            "/nova/../../x",
            "/%2e%2e/%2e%2e/x",
            "/%2E%2e/x",
            "/.%2e/x",
            "/./x",
            "/feed?token=leak",
            "/feed#frag",
            "/ /x",
            "/fe\ned",
            "feed",
            "",
        ] {
            assert!(
                EndpointPath::parse(hostile).is_err(),
                "should have refused {hostile:?}"
            );
        }
    }

    #[test]
    fn a_path_on_the_service_is_kept_verbatim() {
        for good in [
            "/",
            "/feed",
            "/uadp/v1/feed",
            "/uadp/v1/posts/42",
            "/uadp/v1/a.b-c_d~e",
            "/uadp/v1/%C3%B1",
            "/uadp/v1/feed/",
        ] {
            let path = EndpointPath::parse(good).expect("a path on the service is accepted");
            assert_eq!(path.as_str(), good);
        }
    }

    /// The whole point of the type: it is checked when the document is read.
    #[test]
    fn a_manifest_declaring_an_origin_fails_to_deserialize() {
        let ok: EndpointPath =
            serde_json::from_value(serde_json::json!("/uadp/v1/feed")).expect("a path parses");
        assert_eq!(ok.as_str(), "/uadp/v1/feed");

        for hostile in [
            "@evil.example/x",
            "//evil.example/x",
            "https://evil.example/x",
        ] {
            assert!(
                serde_json::from_value::<EndpointPath>(serde_json::json!(hostile)).is_err(),
                "should have refused {hostile:?} at deserialization"
            );
        }
        // Round-trips as the bare string it was published as.
        assert_eq!(
            serde_json::to_value(&ok).expect("serializes"),
            serde_json::json!("/uadp/v1/feed")
        );
    }

    /// The URL that would actually be requested, for both base shapes.
    #[test]
    fn the_resolved_url_keeps_the_base_path_and_stays_on_the_host() {
        let path = EndpointPath::parse("/uadp/v1/feed").expect("valid path");

        assert_eq!(
            resolve(BASE_NO_PATH, &path).expect("resolves").as_str(),
            "http://localhost:4001/uadp/v1/feed"
        );
        assert_eq!(
            resolve(BASE_WITH_PATH, &path).expect("resolves").as_str(),
            "https://uadp.perseusoft.tech/nova/uadp/v1/feed"
        );
        // A trailing slash on the base must not double up.
        assert_eq!(
            resolve("https://uadp.perseusoft.tech/nova/", &path)
                .expect("resolves")
                .as_str(),
            "https://uadp.perseusoft.tech/nova/uadp/v1/feed"
        );
    }

    /// The regression, asserted as the constructed URL rather than as a rule
    /// about strings: whatever the manifest says, the host is the base's or
    /// there is no URL at all.
    #[test]
    fn no_declared_endpoint_can_move_the_host_off_the_base() {
        for base in [BASE_NO_PATH, BASE_WITH_PATH] {
            for hostile in [
                "@evil.example/x",
                "//evil.example/x",
                "/\\evil.example/x",
                "https://evil.example/x",
                "/../../evil",
                "/%2e%2e/evil",
            ] {
                match resolve_raw(base, hostile) {
                    Err(_) => {}
                    Ok(url) => panic!(
                        "{base} + {hostile:?} produced {url}, host {:?}",
                        url.host_str()
                    ),
                }
            }
        }
    }

    /// Belt and braces: if the path guard were ever loosened, the origin
    /// assertion inside `resolve` is what refuses. Fed straight past `parse`.
    #[test]
    fn resolve_refuses_an_off_origin_result_even_past_the_path_guard() {
        for smuggled in ["@evil.example/x", "//evil.example/x", "/\\evil.example/x"] {
            let path = EndpointPath(smuggled.to_string());
            match resolve(BASE_NO_PATH, &path) {
                // Today `set_path` keeps these inside the path component.
                Ok(url) => assert_eq!(url.host_str(), Some("localhost"), "{url}"),
                Err(EndpointError::OffOrigin { .. }) => {}
                Err(other) => panic!("unexpected refusal: {other}"),
            }
        }
    }

    #[test]
    fn a_base_that_is_not_ours_to_trust_is_refused() {
        let path = EndpointPath::parse("/feed").expect("valid path");
        for (base, why) in [
            ("http://localhost:4001@evil.example", "userinfo in the base"),
            ("file:///etc/passwd", "not http(s)"),
            ("javascript:alert(1)", "not http(s)"),
            ("not a url", "unparseable"),
        ] {
            assert!(
                matches!(resolve(base, &path), Err(EndpointError::BadBase { .. })),
                "should have refused base {base:?} ({why})"
            );
        }
    }

    /// A refusal must read as a refusal, not as a connection problem.
    #[test]
    fn the_refusal_names_the_endpoint_and_the_origin() {
        let error = resolve_raw(BASE_NO_PATH, "https://evil.example/x").expect_err("refused");
        let message = error.to_string();
        assert!(message.contains("evil.example"), "{message}");
        assert!(message.contains("not an absolute path"), "{message}");
    }

    #[test]
    fn a_query_is_added_after_resolution_and_is_encoded() {
        let path = EndpointPath::parse("/uadp/v1/search").expect("valid path");
        let mut url = resolve(BASE_WITH_PATH, &path).expect("resolves");
        url.query_pairs_mut().append_pair("q", "a&b=c#d");
        assert_eq!(url.host_str(), Some("uadp.perseusoft.tech"));
        assert_eq!(url.path(), "/nova/uadp/v1/search");
        assert_eq!(url.query(), Some("q=a%26b%3Dc%23d"));
    }
}
