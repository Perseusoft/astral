//! Covers as `data:` URLs.
//!
//! A plugin's `thumbnail_url` points at its own server (`/uadp/v1/cover/:id`,
//! behind the token) or is already a `data:` URL (SDK §6.3). The webview has
//! no token and must never get one, so before plugin data reaches the UI every
//! `thumbnail_url` is rewritten here:
//!
//! - `data:image/<png|jpeg|gif|webp|avif|svg+xml>…` within the size cap: kept;
//! - `http://127.0.0.1:<this plugin's port>/uadp/v1/…` (or `localhost`), no
//!   query: fetched with the token and inlined;
//! - anything else (the Internet, another port, a failed fetch): `null`. Astral
//!   does not follow a plugin's URLs anywhere else.
//!
//! Inlined covers are cached per plugin port and path, so the once-a-second
//! `playback_state` does not refetch. Fetches spend the same per-plugin
//! request budget as actions (the plugin counts every authenticated request,
//! SDK C1), through `budget`, which leaves headroom for the user's own
//! actions; a cover skipped for budget, or refused with `429`/`503` or a
//! network error, is `null` this time and **not** cached, so it is retried
//! when the data is next shown.

use crate::client::{PluginClient, Token, IMAGE_TYPES};
use base64::Engine as _;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

/// Largest cover fetched.
pub const COVER_MAX: usize = 512 * 1024;
/// Most distinct covers fetched for one value (a list page).
const PER_VALUE: usize = 64;
/// Cache entries before the cache is reset.
const CACHE_MAX: usize = 512;
/// How deep `thumbnail_url` is looked for (`items[].item.thumbnail_url`).
const DEPTH: usize = 5;

/// `url → data URL` (`None`: refused or failed).
pub type CoverCache = Mutex<HashMap<String, Option<String>>>;

/// The path of `url` if it is a cover on this plugin's own server.
fn local_path(url: &str, port: u16) -> Option<String> {
    let u = url::Url::parse(url).ok()?;
    let host_ok = matches!(u.host_str(), Some("127.0.0.1" | "localhost"));
    let ok = u.scheme() == "http"
        && host_ok
        && u.port() == Some(port)
        && u.username().is_empty()
        && u.password().is_none()
        && u.query().is_none()
        && u.fragment().is_none()
        && u.path().starts_with(crate::manifest::ROUTE_PREFIX);
    ok.then(|| u.path().to_owned())
}

fn data_url_ok(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("data:") else { return false };
    let mime = rest.split([';', ',']).next().unwrap_or("").to_ascii_lowercase();
    IMAGE_TYPES.contains(&mime.as_str()) && s.len() <= COVER_MAX * 4 / 3 + 64
}

fn collect(v: &Value, depth: usize, out: &mut Vec<String>) {
    if depth == 0 {
        return;
    }
    match v {
        Value::Object(o) => {
            for (k, x) in o {
                match (k.as_str(), x) {
                    ("thumbnail_url", Value::String(s)) => out.push(s.clone()),
                    _ => collect(x, depth - 1, out),
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect(x, depth - 1, out)),
        _ => {}
    }
}

fn replace(v: &mut Value, depth: usize, resolved: &HashMap<String, Option<String>>) {
    if depth == 0 {
        return;
    }
    match v {
        Value::Object(o) => {
            for (k, x) in o.iter_mut() {
                if k == "thumbnail_url" {
                    if let Value::String(s) = x {
                        *x = match resolved.get(s.as_str()) {
                            Some(Some(data)) => Value::String(data.clone()),
                            _ => Value::Null,
                        };
                    }
                } else {
                    replace(x, depth - 1, resolved);
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| replace(x, depth - 1, resolved)),
        _ => {}
    }
}

/// Rewrite every `thumbnail_url` in `v` (see the module docs).
pub async fn inline(client: &PluginClient, token: &Token, cache: &CoverCache, budget: &(dyn Fn() -> bool + Sync), v: &mut Value) {
    let mut urls = Vec::new();
    collect(v, DEPTH, &mut urls);
    if urls.is_empty() {
        return;
    }
    let port = client.port();
    let mut resolved: HashMap<String, Option<String>> = HashMap::new();
    let mut fetched = 0usize;
    let unique: HashSet<String> = urls.into_iter().collect();
    for url in unique {
        if data_url_ok(&url) {
            resolved.insert(url.clone(), Some(url));
            continue;
        }
        let Some(path) = local_path(&url, port) else {
            resolved.insert(url, None);
            continue;
        };
        let key = format!("{port}{path}");
        let cached = cache.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(&key).cloned();
        let data = if let Some(c) = cached {
            c
        } else if fetched < PER_VALUE && budget() {
            fetched += 1;
            let result = client.image(&path, token, COVER_MAX).await;
            let transient = matches!(
                &result,
                Err(crate::PluginError::Unreachable { .. } | crate::PluginError::Remote { status: 429 | 503, .. })
            );
            let data = result.ok().map(|(mime, bytes)| {
                format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
            });
            if !transient {
                let mut c = cache.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                if c.len() >= CACHE_MAX {
                    c.clear();
                }
                c.insert(key, data.clone());
            }
            data
        } else {
            None
        };
        resolved.insert(url, data);
    }
    replace(v, DEPTH, &resolved);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_plugins_own_routes_are_fetched() {
        assert_eq!(local_path("http://127.0.0.1:4000/uadp/v1/cover/x", 4000).as_deref(), Some("/uadp/v1/cover/x"));
        assert!(local_path("http://localhost:4000/uadp/v1/cover/x", 4000).is_some());
        for bad in [
            "http://127.0.0.1:4001/uadp/v1/cover/x",
            "https://127.0.0.1:4000/uadp/v1/cover/x",
            "http://example.com:4000/uadp/v1/cover/x",
            "http://127.0.0.1:4000/elsewhere",
            "http://127.0.0.1:4000/uadp/v1/cover/x?token=1",
            "http://u:p@127.0.0.1:4000/uadp/v1/cover/x",
            "file:///etc/passwd",
        ] {
            assert!(local_path(bad, 4000).is_none(), "{bad}");
        }
    }

    #[test]
    fn data_urls_are_kept_only_for_images() {
        assert!(data_url_ok("data:image/svg+xml;utf8,%3Csvg%3E"));
        assert!(data_url_ok("data:image/png;base64,AAAA"));
        assert!(!data_url_ok("data:text/html;base64,AAAA"));
        assert!(!data_url_ok("javascript:alert(1)"));
    }

    #[test]
    fn every_thumbnail_is_rewritten_and_unknown_ones_dropped() {
        let mut v = serde_json::json!({ "item": { "thumbnail_url": "https://evil.example/x.png" },
            "items": [ { "thumbnail_url": "data:image/png;base64,AAAA" }, { "item": { "thumbnail_url": "http://127.0.0.1:1/uadp/v1/cover/a" } } ] });
        let mut urls = Vec::new();
        collect(&v, DEPTH, &mut urls);
        assert_eq!(urls.len(), 3);
        let mut map = HashMap::new();
        map.insert("data:image/png;base64,AAAA".to_owned(), Some("data:image/png;base64,AAAA".to_owned()));
        map.insert("http://127.0.0.1:1/uadp/v1/cover/a".to_owned(), Some("data:image/svg+xml;base64,PHN2Zz4=".to_owned()));
        replace(&mut v, DEPTH, &map);
        assert!(v["item"]["thumbnail_url"].is_null());
        assert_eq!(v["items"][0]["thumbnail_url"], "data:image/png;base64,AAAA");
        assert_eq!(v["items"][1]["item"]["thumbnail_url"], "data:image/svg+xml;base64,PHN2Zz4=");
    }
}
