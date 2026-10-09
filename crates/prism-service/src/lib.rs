//! Prism as a service — one trusted deriver for every client.
//!
//! The desktop runs prism on the user's device, which is the right place for
//! it: the user's own address, the user's own language, the page never leaves
//! the machine. What a device cannot do is share the result. Two users
//! opening the same link each fetch it and each derive it, and a third client
//! that wanted to hand its reading to the others would have to be trusted not
//! to have changed it. So this service exists: it fetches, it derives, and it
//! keeps what it derived where the next client can read it. The desktop keeps
//! its local path as the fallback for everything this cannot or will not do.
//!
//! What this service will not do, in order, is in [`Service::refract`]:
//! a URL that is itself a secret is refused before any fetch; a destination
//! inside the host is refused by the shared guard; a page that will not come
//! back as HTML from here is handed back to the device. A cache that is down
//! is a stretch of misses, never an error. And everything it derives is
//! marked `by: "gateway"` (`UADP_Flexibility.md` §24.8), so a reader can tell
//! a copy made for someone else from a reading made for them.

#![forbid(unsafe_code)]

pub mod fetch;
pub mod policy;
pub mod store;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use prism::cache::{cache_key, shareable_url, Unshareable};
use prism::{Capture, Prism};
use serde::Serialize;
use serde_json::Value;
use uadp_client::browse::accept_language;

use crate::fetch::{FetchError, Fetcher};
use crate::policy::{read_cache_control, ttl};
use crate::store::Store;

/// Why the service did not answer with an object. Every one of these means
/// "do it on the device": the client's local path is the fallback for all of
/// them, and the word is there so the status line can say which it was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    /// Not a URL this service will share: a secret in the query, credentials,
    /// not http(s). Never fetched.
    Personal,
    /// A destination the guard refuses. Never fetched.
    Blocked,
    /// The site did not give this address an HTML page: a 403, a timeout, a
    /// bot wall that was not HTML, a body over the cap. The device may do better.
    FetchFailed,
    /// Too many fetches in flight. Transient.
    Busy,
}

/// The answer to one request. On the wire:
///
/// ```text
/// { "ok": true,  "cached": bool, "age_s": n, "object": { ...uadp... } }
/// { "ok": false, "reason": "personal" | "blocked" | "fetch_failed" | "busy", "detail": "..." }
/// ```
#[derive(Debug)]
pub enum Outcome {
    Object {
        /// Served from the shared cache rather than derived now.
        cached: bool,
        /// Seconds since the page was fetched, whoever it was fetched for.
        age_s: i64,
        object: Value,
    },
    Refused {
        reason: Refusal,
        detail: String,
    },
}

impl Serialize for Outcome {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let v = match self {
            Outcome::Object { cached, age_s, object } => {
                serde_json::json!({ "ok": true, "cached": cached, "age_s": age_s, "object": object })
            }
            Outcome::Refused { reason, detail } => serde_json::json!({ "ok": false, "reason": reason, "detail": detail }),
        };
        v.serialize(serializer)
    }
}

pub struct Service {
    prism: Prism,
    store: Store,
    fetcher: Fetcher,
    /// One fetch per key at a time. Two clients opening the same link in the
    /// same second share one derivation rather than racing to make two.
    inflight: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl Service {
    pub fn new(store: Store) -> Result<Self, reqwest::Error> {
        Ok(Service {
            prism: Prism::gateway(),
            store,
            fetcher: Fetcher::new()?,
            inflight: Mutex::new(HashMap::new()),
        })
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    /// The page at `raw_url`, for a reader who speaks `language`, as a marked
    /// UADP object — from the shared cache when one is there, derived and
    /// shared when it is not, or a reason why neither.
    pub async fn refract(&self, raw_url: &str, language: Option<&str>) -> Outcome {
        let url = match shareable_url(raw_url) {
            Ok(url) => url,
            Err(why) => {
                let reason = match why {
                    Unshareable::NotHttp => Refusal::Blocked,
                    _ => Refusal::Personal,
                };
                return Outcome::Refused { reason, detail: why.to_string() };
            }
        };
        let lang = accept_language(language);
        let key = cache_key(&url, &lang);

        if let Some(hit) = self.lookup(&key).await {
            return hit;
        }

        // Miss. Take the key's lock, then look again: whoever held it before
        // us may have just stored what we were about to fetch.
        let lock = self.lock_for(&key);
        let _held = lock.lock().await;
        if let Some(hit) = self.lookup(&key).await {
            self.release(&key, &lock);
            return hit;
        }

        let outcome = self.derive(&url, &lang, &key).await;
        self.release(&key, &lock);
        outcome
    }

    async fn lookup(&self, key: &str) -> Option<Outcome> {
        let raw = self.store.get(key).await?;
        let object: Value = serde_json::from_str(&raw).ok()?;
        let retrieved = object.get("derived")?.get("ts")?.as_i64()?;
        Some(Outcome::Object {
            cached: true,
            age_s: (now() - retrieved).max(0),
            object,
        })
    }

    async fn derive(&self, url: &url::Url, lang: &str, key: &str) -> Outcome {
        let fetched = match self.fetcher.fetch(url, lang).await {
            Ok(f) => f,
            Err(e) => {
                let reason = match e {
                    FetchError::Blocked(_) => Refusal::Blocked,
                    FetchError::Busy => Refusal::Busy,
                    _ => Refusal::FetchFailed,
                };
                return Outcome::Refused { reason, detail: e.to_string() };
            }
        };

        let retrieved_ts = now();
        let capture = match Capture::new(url.as_str(), fetched.html, retrieved_ts) {
            Ok(c) => c,
            Err(e) => return Outcome::Refused { reason: Refusal::Blocked, detail: e.to_string() },
        };

        // CPU work on prism's own pool, not the async runtime's threads. Under
        // load this is where many users' pages are parsed at once.
        let prism = self.prism;
        let (tx, rx) = tokio::sync::oneshot::channel();
        rayon::spawn(move || {
            let _ = tx.send(prism.refract(&capture).to_json());
        });
        let object = match rx.await {
            Ok(v) => v,
            Err(_) => {
                return Outcome::Refused { reason: Refusal::FetchFailed, detail: "refraction did not complete".into() }
            }
        };

        let uadp_type = object.get("uadp_type").and_then(Value::as_str).unwrap_or("");
        if let Some(ttl) = ttl(uadp_type, read_cache_control(fetched.cache_control.as_deref())) {
            if let Ok(raw) = serde_json::to_string(&object) {
                self.store.set(key, &raw, ttl).await;
            }
        }

        Outcome::Object { cached: false, age_s: 0, object }
    }

    fn lock_for(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.inflight.lock().unwrap_or_else(|p| p.into_inner());
        map.entry(key.to_string()).or_default().clone()
    }

    fn release(&self, key: &str, lock: &Arc<tokio::sync::Mutex<()>>) {
        let mut map = self.inflight.lock().unwrap_or_else(|p| p.into_inner());
        // Ours and the map's: nobody else is waiting on it.
        if Arc::strong_count(lock) <= 2 {
            map.remove(key);
        }
    }
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn service() -> Service {
        Service::new(Store::from_env(Some("memory")).await).unwrap()
    }

    #[tokio::test]
    async fn a_personal_url_is_refused_without_a_fetch() {
        let s = service().await;
        let started = std::time::Instant::now();
        match s.refract("https://example.com/doc?token=abc", None).await {
            Outcome::Refused { reason, detail } => {
                assert_eq!(reason, Refusal::Personal);
                assert!(detail.contains("token"));
                assert!(!detail.contains("abc"), "the value is never echoed");
            }
            other => panic!("{other:?}"),
        }
        assert!(started.elapsed().as_millis() < 500);
    }

    #[tokio::test]
    async fn a_destination_inside_the_host_is_refused_without_a_fetch() {
        let s = service().await;
        match s.refract("http://169.254.169.254/latest/meta-data/", None).await {
            Outcome::Refused { reason, .. } => assert_eq!(reason, Refusal::Blocked),
            other => panic!("{other:?}"),
        }
        match s.refract("file:///etc/passwd", None).await {
            Outcome::Refused { reason, .. } => assert_eq!(reason, Refusal::Blocked),
            other => panic!("{other:?}"),
        }
    }

    /// The wire shape the gateway forwards and the desktop reads.
    #[test]
    fn the_outcome_serializes_as_the_route_promises() {
        let v = serde_json::to_value(Outcome::Object { cached: true, age_s: 12, object: serde_json::json!({"x": 1}) }).unwrap();
        assert_eq!(v, serde_json::json!({"ok": true, "cached": true, "age_s": 12, "object": {"x": 1}}));
        let v = serde_json::to_value(Outcome::Refused { reason: Refusal::FetchFailed, detail: "HTTP 403".into() }).unwrap();
        assert_eq!(v, serde_json::json!({"ok": false, "reason": "fetch_failed", "detail": "HTTP 403"}));
    }

    /// With a fixture in the store, a lookup is a hit that reports its age
    /// from the mark, never a fetch.
    #[tokio::test]
    async fn a_stored_object_is_served_with_its_age() {
        let s = service().await;
        let url = shareable_url("https://news.example/story").unwrap();
        let key = cache_key(&url, &accept_language(Some("es")));
        let object = serde_json::json!({
            "uadp_type": "uadp:article", "id": "https://news.example/story", "ts": 1, "label": "x", "ext": {},
            "derived": { "by": "gateway", "from": "https://news.example/story", "ts": now() - 90 }
        });
        s.store().set(&key, &object.to_string(), std::time::Duration::from_secs(60)).await;
        match s.refract("https://news.example/story?utm_source=x", Some("es")).await {
            Outcome::Object { cached, age_s, object } => {
                assert!(cached);
                assert!((89..=92).contains(&age_s), "{age_s}");
                assert_eq!(object["derived"]["by"], "gateway");
            }
            other => panic!("{other:?}"),
        }
        // A different language is a different derivation and misses.
        match s.refract("https://news.example/story", Some("en")).await {
            Outcome::Refused { reason, .. } => assert_eq!(reason, Refusal::FetchFailed, "news.example does not resolve"),
            Outcome::Object { cached, .. } => assert!(!cached),
        }
    }
}
