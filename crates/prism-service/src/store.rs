//! Where shared derivations live.
//!
//! Three backends behind one shape, chosen by `VALKEY_URL` at boot:
//!
//! - a Valkey (or Redis) server — production;
//! - `memory` — an in-process map with the same semantics, for development
//!   and tests, so the service can be run and measured with no infrastructure;
//! - nothing — every request derives afresh. The service still works; it just
//!   does not share. Logged at boot so nobody mistakes it for a cache.
//!
//! Every operation is bounded and fails soft. A cache that is slow or down
//! must cost a miss, never a request: `get` answers `None` and `set` is a
//! no-op after [`Store::TIMEOUT`], and the reason goes to the log, not to the
//! caller. And it must not cost that timeout on every call either — measured
//! with Valkey stopped, a request paid three of them (two lookups and a
//! store) and took 0.9 s, which is slower than the device path it is meant to
//! beat. So one failure opens a breaker for [`Store::BACKOFF`]: while it is
//! open, every operation is an immediate miss, and the next attempt after it
//! closes is what discovers the server is back.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use redis::aio::ConnectionManager;
use redis::AsyncCommands;

pub enum Store {
    Valkey {
        conn: ConnectionManager,
        /// When set, the server is presumed down until this instant.
        down_until: Mutex<Option<Instant>>,
    },
    Memory(Mutex<HashMap<String, (Instant, String)>>),
    None,
}

impl Store {
    /// The most a cache round-trip may take before it is treated as a miss.
    /// Valkey on the same host answers in well under a millisecond; anything
    /// near this number means it is not there.
    pub const TIMEOUT: Duration = Duration::from_millis(300);
    /// How long the store steps aside after a failure before trying again.
    pub const BACKOFF: Duration = Duration::from_secs(5);

    /// Build from `VALKEY_URL`. `redis://…` connects (and keeps reconnecting),
    /// `memory` is the in-process map, unset is no cache.
    pub async fn from_env(url: Option<&str>) -> Store {
        match url.map(str::trim) {
            None | Some("") => Store::None,
            Some("memory") => Store::Memory(Mutex::new(HashMap::new())),
            Some(url) => match redis::Client::open(url) {
                Ok(client) => match ConnectionManager::new(client).await {
                    Ok(conn) => Store::Valkey {
                        conn,
                        down_until: Mutex::new(None),
                    },
                    Err(e) => {
                        // Keep the configured backend: the manager would have
                        // reconnected later, but it refused to be built at
                        // all, which means the URL or the server is wrong now.
                        eprintln!("[store] valkey unreachable at boot ({e}); running without a cache");
                        Store::None
                    }
                },
                Err(e) => {
                    eprintln!("[store] VALKEY_URL is not usable ({e}); running without a cache");
                    Store::None
                }
            },
        }
    }

    /// One word for `/health`.
    pub async fn health(&self) -> &'static str {
        match self {
            Store::None => "off",
            Store::Memory(_) => "memory",
            Store::Valkey { conn, .. } => {
                let mut conn = conn.clone();
                let ping = tokio::time::timeout(Self::TIMEOUT, async move {
                    redis::cmd("PING").query_async::<String>(&mut conn).await
                })
                .await;
                match ping {
                    Ok(Ok(_)) => "ok",
                    _ => "down",
                }
            }
        }
    }

    /// Is the breaker open? Only meaningful for the Valkey backend.
    fn stepping_aside(down_until: &Mutex<Option<Instant>>) -> bool {
        let mut guard = down_until.lock().unwrap_or_else(|p| p.into_inner());
        match *guard {
            Some(until) if until > Instant::now() => true,
            Some(_) => {
                *guard = None;
                false
            }
            None => false,
        }
    }

    fn step_aside(down_until: &Mutex<Option<Instant>>, what: &str, why: &str) {
        eprintln!("[store] {what} {why}; treating as a miss for the next {:?}", Self::BACKOFF);
        let mut guard = down_until.lock().unwrap_or_else(|p| p.into_inner());
        *guard = Some(Instant::now() + Self::BACKOFF);
    }

    pub async fn get(&self, key: &str) -> Option<String> {
        match self {
            Store::None => None,
            Store::Memory(map) => {
                let mut map = map.lock().ok()?;
                match map.get(key) {
                    Some((expires, value)) if *expires > Instant::now() => Some(value.clone()),
                    Some(_) => {
                        map.remove(key);
                        None
                    }
                    None => None,
                }
            }
            Store::Valkey { conn, down_until } => {
                if Self::stepping_aside(down_until) {
                    return None;
                }
                let mut conn = conn.clone();
                let key = key.to_string();
                match tokio::time::timeout(Self::TIMEOUT, async move { conn.get::<_, Option<String>>(key).await }).await {
                    Ok(Ok(v)) => v,
                    Ok(Err(e)) => {
                        Self::step_aside(down_until, "get", &format!("failed ({e})"));
                        None
                    }
                    Err(_) => {
                        Self::step_aside(down_until, "get", &format!("timed out after {:?}", Self::TIMEOUT));
                        None
                    }
                }
            }
        }
    }

    /// Store with a TTL. A zero TTL stores nothing.
    pub async fn set(&self, key: &str, value: &str, ttl: Duration) -> bool {
        if ttl.is_zero() {
            return false;
        }
        match self {
            Store::None => false,
            Store::Memory(map) => match map.lock() {
                Ok(mut map) => {
                    map.insert(key.to_string(), (Instant::now() + ttl, value.to_string()));
                    true
                }
                Err(_) => false,
            },
            Store::Valkey { conn, down_until } => {
                if Self::stepping_aside(down_until) {
                    return false;
                }
                let mut conn = conn.clone();
                let key = key.to_string();
                let value = value.to_string();
                let secs = ttl.as_secs().max(1);
                match tokio::time::timeout(Self::TIMEOUT, async move { conn.set_ex::<_, _, ()>(key, value, secs).await })
                    .await
                {
                    Ok(Ok(())) => true,
                    Ok(Err(e)) => {
                        Self::step_aside(down_until, "set", &format!("failed ({e})"));
                        false
                    }
                    Err(_) => {
                        Self::step_aside(down_until, "set", &format!("timed out after {:?}", Self::TIMEOUT));
                        false
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn memory_store_expires_and_none_store_never_hits() {
        let mem = Store::from_env(Some("memory")).await;
        assert!(mem.set("k", "v", Duration::from_millis(30)).await);
        assert_eq!(mem.get("k").await.as_deref(), Some("v"));
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert_eq!(mem.get("k").await, None);
        assert!(!mem.set("k", "v", Duration::ZERO).await, "a zero TTL stores nothing");

        let none = Store::from_env(None).await;
        assert!(!none.set("k", "v", Duration::from_secs(60)).await);
        assert_eq!(none.get("k").await, None);
        assert_eq!(none.health().await, "off");
    }

    /// A Valkey URL nobody answers must not make the service unusable: it
    /// degrades to no cache at boot and says so.
    #[test]
    fn the_breaker_opens_on_a_failure_and_closes_by_itself() {
        let down = Mutex::new(None);
        assert!(!Store::stepping_aside(&down));
        Store::step_aside(&down, "get", "test");
        assert!(Store::stepping_aside(&down));
        *down.lock().unwrap() = Some(Instant::now() - Duration::from_millis(1));
        assert!(!Store::stepping_aside(&down), "an expired breaker closes on the next look");
        assert!(down.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn an_unreachable_valkey_degrades_to_no_cache() {
        let store = Store::from_env(Some("redis://127.0.0.1:1/")).await;
        assert!(matches!(store, Store::None));
    }
}
