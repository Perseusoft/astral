//! Resolving an error's top frame through a local dev server's source map.
//!
//! Only for scripts a developer is serving themselves: the script URL must be
//! on a local host ([`is_local_dev_url`]: `localhost`, `*.localhost`,
//! `127.0.0.0/8`, `::1`, `*.local`) **and** on the same origin as the page
//! the tab shows (the host's URL for the tab, not the page's claim — frames
//! come from page-controlled stack text, and this must not become a way for a
//! page to make Astral issue requests to arbitrary local services). The map
//! must be same-origin with the script, or an inline `data:` URL. Fetches are
//! GET only, capped at [`MAX_MAP_BYTES`] / [`MAX_SCRIPT_BYTES`], time out after
//! [`FETCH_TIMEOUT`], and do not follow redirects (the host enforces that).
//! Results — including failures, for [`FAILURE_TTL`] — are cached per script
//! URL.

use std::collections::HashMap;
use std::future::Future;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use sourcemap::DecodedMap;
use url::Url;

use crate::capture::clean_text;
use crate::errors::{ResolvedSource, SourceLoc};

pub const MAX_MAP_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_SCRIPT_BYTES: usize = 10 * 1024 * 1024;
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(2);
/// How long a script whose map could not be had is not retried.
pub const FAILURE_TTL: Duration = Duration::from_secs(60);
/// How long a map is trusted before it is fetched again (dev servers rebuild).
pub const SUCCESS_TTL: Duration = Duration::from_secs(30);
const MAX_CACHED: usize = 64;
const MAX_SNIPPET_LINE_CHARS: usize = 300;

/// Is this a URL on the developer's own machine/LAN dev host?
#[must_use]
pub fn is_local_dev_url(u: &Url) -> bool {
    if !matches!(u.scheme(), "http" | "https") {
        return false;
    }
    match u.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            // `d` is already lowercase.
            #[allow(clippy::case_sensitive_file_extension_comparisons)]
            let local = d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local");
            local
        }
        Some(url::Host::Ipv4(ip)) => IpAddr::V4(ip).is_loopback(),
        Some(url::Host::Ipv6(ip)) => IpAddr::V6(ip).is_loopback(),
        None => false,
    }
}

/// The `sourceMappingURL` a script declares (the last one wins), if any.
#[must_use]
pub fn source_mapping_url(script: &str) -> Option<&str> {
    // Only the tail can carry it; looking there keeps a 10 MB bundle cheap.
    let mut start = script.len().saturating_sub(64 * 1024);
    while !script.is_char_boundary(start) {
        start -= 1;
    }
    let tail = &script[start..];
    let mut found = None;
    for marker in ["//# sourceMappingURL=", "//@ sourceMappingURL=", "/*# sourceMappingURL="] {
        if let Some(i) = tail.rfind(marker) {
            if found.is_none_or(|(j, _)| i > j) {
                found = Some((i, marker.len()));
            }
        }
    }
    let (i, len) = found?;
    let rest = &tail[i + len..];
    let end = rest.find(|c: char| c.is_whitespace() || c == '*').unwrap_or(rest.len());
    Some(&rest[..end]).filter(|s| !s.is_empty())
}

/// The bytes of a `data:` URL (base64 or percent-encoded).
#[must_use]
pub fn decode_data_url(u: &str) -> Option<Vec<u8>> {
    let rest = u.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    if meta.ends_with(";base64") {
        base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()
    } else {
        Some(url::form_urlencoded::parse(format!("x={data}").as_bytes()).next()?.1.into_owned().into_bytes())
    }
}

/// Resolve a 1-based generated position. `None` when unmapped.
#[must_use]
pub fn resolve(map: &DecodedMap, line: u32, col: u32) -> Option<ResolvedSource> {
    let token = map.lookup_token(line.checked_sub(1)?, col.saturating_sub(1))?;
    let (src_line, src_col) = token.get_src();
    if src_line == u32::MAX || !token.has_source() {
        return None;
    }
    let file = clean_text(token.get_source()?, 300, false);
    let snippet = token.get_source_view().map(|view| {
        let first = src_line.saturating_sub(1);
        (first..=src_line + 1).filter_map(|i| view.get_line(i)).map(|l| clean_text(l, MAX_SNIPPET_LINE_CHARS, false)).collect::<Vec<_>>()
    });
    let snippet = snippet.filter(|s| !s.is_empty());
    let snippet_start = snippet.as_ref().map(|_| src_line.saturating_sub(1) + 1);
    Some(ResolvedSource { file, line: src_line + 1, col: src_col.saturating_add(1), snippet, snippet_start })
}

enum Cached {
    Map(Arc<DecodedMap>, Instant),
    Failed(Instant),
}

/// Per-script-URL cache of parsed maps.
#[derive(Default)]
pub struct SourceMapCache {
    inner: Mutex<HashMap<String, Cached>>,
}

impl std::fmt::Debug for SourceMapCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SourceMapCache").finish_non_exhaustive()
    }
}

fn cache_key(u: &Url) -> String {
    let mut u = u.clone();
    u.set_fragment(None);
    u.to_string()
}

impl SourceMapCache {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Cached>> {
        self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn put(&self, key: String, v: Cached) {
        let mut m = self.lock();
        if m.len() >= MAX_CACHED && !m.contains_key(&key) {
            let oldest = m
                .iter()
                .min_by_key(|(_, c)| match c {
                    Cached::Map(_, t) | Cached::Failed(t) => *t,
                })
                .map(|(k, _)| k.clone());
            if let Some(k) = oldest {
                m.remove(&k);
            }
        }
        m.insert(key, v);
    }

    pub fn clear(&self) {
        self.lock().clear();
    }

    /// Resolve `at` (a frame of a page at `page_url`) to original source.
    ///
    /// `fetch(url, max_bytes)` must GET `url` without following redirects; it
    /// is only ever called with local, same-origin URLs, and is bounded by
    /// [`FETCH_TIMEOUT`] here as well.
    pub async fn resolve_frame<F, Fut>(&self, page_url: &str, at: &SourceLoc, fetch: F) -> Option<ResolvedSource>
    where
        F: Fn(Url, usize) -> Fut,
        Fut: Future<Output = Result<Vec<u8>, String>>,
    {
        let page = Url::parse(page_url).ok()?;
        let script = Url::parse(&at.url).ok()?;
        if !is_local_dev_url(&page) || !is_local_dev_url(&script) || page.origin() != script.origin() {
            return None;
        }
        let key = cache_key(&script);
        let cached = match self.lock().get(&key) {
            Some(Cached::Map(m, t)) if t.elapsed() < SUCCESS_TTL => Some(Some(Arc::clone(m))),
            Some(Cached::Failed(t)) if t.elapsed() < FAILURE_TTL => Some(None),
            _ => None,
        };
        let map = match cached {
            Some(m) => m?,
            None => match load_map(&script, &fetch).await {
                Ok(m) => {
                    let m = Arc::new(m);
                    self.put(key, Cached::Map(Arc::clone(&m), Instant::now()));
                    m
                }
                Err(e) => {
                    tracing::debug!(script = %script, error = %e, "devmcp: no source map");
                    self.put(key, Cached::Failed(Instant::now()));
                    return None;
                }
            },
        };
        resolve(&map, at.line, at.col)
    }
}

async fn fetch_bounded<F, Fut>(fetch: &F, url: Url, max: usize) -> Result<Vec<u8>, String>
where
    F: Fn(Url, usize) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, String>>,
{
    let bytes = tokio::time::timeout(FETCH_TIMEOUT, fetch(url, max)).await.map_err(|_| "timed out".to_owned())??;
    if bytes.len() > max {
        return Err(format!("larger than {max} bytes"));
    }
    Ok(bytes)
}

async fn load_map<F, Fut>(script: &Url, fetch: &F) -> Result<DecodedMap, String>
where
    F: Fn(Url, usize) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, String>>,
{
    let body = fetch_bounded(fetch, script.clone(), MAX_SCRIPT_BYTES).await?;
    let text = String::from_utf8_lossy(&body);
    let reference = source_mapping_url(&text).ok_or("no sourceMappingURL")?;
    let raw = if reference.starts_with("data:") {
        let bytes = decode_data_url(reference).ok_or("undecodable inline map")?;
        if bytes.len() > MAX_MAP_BYTES {
            return Err("inline map too large".into());
        }
        bytes
    } else {
        let map_url = script.join(reference).map_err(|e| e.to_string())?;
        if map_url.origin() != script.origin() || !is_local_dev_url(&map_url) {
            return Err("source map on another origin".into());
        }
        fetch_bounded(fetch, map_url, MAX_MAP_BYTES).await?
    };
    sourcemap::decode_slice(&raw).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// `function pay(){\n  return order.id;\n}` compiled to one line, with a
    /// map back to `src/pay.ts` (lines 1–4, `order.id` at line 3, col 10).
    const MAP: &str = r#"{"version":3,"file":"app.js","sources":["src/pay.ts"],"sourcesContent":["// pay\nexport function pay(order: Order) {\n  return order.id;\n}\n"],"names":[],"mappings":"AAEE,SAAO"}"#;
    // Segment 1: gen col 0 → src line 2 (0-based), col 2. Segment 2: gen col 9 → src line 2, col 9.

    fn loc(url: &str, line: u32, col: u32) -> SourceLoc {
        SourceLoc { url: url.into(), line, col, resolved: None }
    }

    #[test]
    fn local_urls() {
        for ok in ["http://localhost:4555/a.js", "http://127.0.0.1/x", "http://[::1]:3000/", "https://app.localhost/", "http://mac.local:8080/"] {
            assert!(is_local_dev_url(&Url::parse(ok).unwrap()), "{ok}");
        }
        for no in ["https://example.com/a.js", "http://192.168.1.4/", "file:///etc/passwd", "http://localhost.evil.com/", "http://10.0.0.1/"] {
            assert!(!is_local_dev_url(&Url::parse(no).unwrap()), "{no}");
        }
    }

    #[test]
    fn mapping_url_comments() {
        assert_eq!(source_mapping_url("x()\n//# sourceMappingURL=app.js.map\n"), Some("app.js.map"));
        assert_eq!(source_mapping_url("a\n//# sourceMappingURL=old.map\nb\n//# sourceMappingURL=new.map"), Some("new.map"));
        assert_eq!(source_mapping_url("a {}\n/*# sourceMappingURL=s.css.map */"), Some("s.css.map"));
        assert_eq!(source_mapping_url("nothing"), None);
        assert_eq!(decode_data_url("data:application/json;base64,eyJhIjoxfQ==").unwrap(), br#"{"a":1}"#);
    }

    #[test]
    fn a_fixture_map_resolves_with_a_snippet() {
        let map = sourcemap::decode_slice(MAP.as_bytes()).unwrap();
        let r = resolve(&map, 1, 12).unwrap();
        assert_eq!(r.file, "src/pay.ts");
        assert_eq!((r.line, r.col), (3, 10));
        assert_eq!(r.snippet.unwrap(), vec!["export function pay(order: Order) {", "  return order.id;", "}"]);
        assert_eq!(r.snippet_start, Some(2));
        assert!(resolve(&map, 0, 1).is_none());
    }

    #[tokio::test]
    async fn the_cache_fetches_same_origin_maps_once_and_refuses_the_rest() {
        let cache = SourceMapCache::new();
        let calls = AtomicUsize::new(0);
        let fetch = |u: Url, _max: usize| {
            calls.fetch_add(1, Ordering::SeqCst);
            let body = match u.path() {
                "/app.js" => b"function pay(){return order.id}\n//# sourceMappingURL=app.js.map".to_vec(),
                "/app.js.map" => MAP.as_bytes().to_vec(),
                "/inline.js" => format!("x\n//# sourceMappingURL=data:application/json;base64,{}", base64::engine::general_purpose::STANDARD.encode(MAP)).into_bytes(),
                "/evil.js" => b"x\n//# sourceMappingURL=http://localhost:9999/steal.map".to_vec(),
                _ => return std::future::ready(Err("404".to_owned())),
            };
            std::future::ready(Ok(body))
        };
        let page = "http://localhost:4555/";
        let r = cache.resolve_frame(page, &loc("http://localhost:4555/app.js?t=1", 1, 12), &fetch).await.unwrap();
        assert_eq!((r.file.as_str(), r.line), ("src/pay.ts", 3));
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert!(cache.resolve_frame(page, &loc("http://localhost:4555/app.js?t=1", 1, 1), &fetch).await.is_some());
        assert_eq!(calls.load(Ordering::SeqCst), 2, "cached");

        assert!(cache.resolve_frame(page, &loc("http://localhost:4555/inline.js", 1, 12), &fetch).await.is_some());
        let before = calls.load(Ordering::SeqCst);
        assert!(cache.resolve_frame(page, &loc("http://localhost:4555/evil.js", 1, 1), &fetch).await.is_none());
        assert_eq!(calls.load(Ordering::SeqCst), before + 1, "the cross-origin map is never fetched");
        // Not local, or not the page's origin: nothing is fetched at all.
        let before = calls.load(Ordering::SeqCst);
        assert!(cache.resolve_frame("https://example.com/", &loc("https://example.com/app.js", 1, 1), &fetch).await.is_none());
        assert!(cache.resolve_frame("https://example.com/", &loc("http://localhost:4555/app.js", 1, 1), &fetch).await.is_none());
        assert!(cache.resolve_frame(page, &loc("http://localhost:8080/app.js", 1, 1), &fetch).await.is_none());
        assert_eq!(calls.load(Ordering::SeqCst), before);
    }
}
