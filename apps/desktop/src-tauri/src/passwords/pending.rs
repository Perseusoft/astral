//! The login a form just submitted, held in memory until the user says
//! "Save", "Never" or "Not now".
//!
//! One per tab, overwritten by a newer capture, gone after [`TTL`], when the
//! tab closes and after it is resolved. It never touches disk. The password is
//! a `Zeroizing<String>`, wiped when dropped (the copies WebKit and the
//! message plumbing made on the way in are outside Rust's reach: best effort).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use zeroize::Zeroizing;

/// How long a captured login waits for an answer.
pub const TTL: Duration = Duration::from_secs(120);

/// A captured login.
pub struct Pending {
    pub origin: String,
    pub username: String,
    pub password: Zeroizing<String>,
    /// Same origin and username already saved, with a different password.
    pub is_update: bool,
}

// No derive: the password must never reach a log line.
impl std::fmt::Debug for Pending {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Pending").field("origin", &self.origin).field("is_update", &self.is_update).finish_non_exhaustive()
    }
}

#[derive(Default)]
pub struct PendingStore {
    map: Mutex<HashMap<String, (Instant, Pending)>>,
}

impl PendingStore {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, (Instant, Pending)>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Keep `p` for `tab_id`, replacing any earlier one. Expired entries of
    /// every tab are dropped on the way.
    pub fn put_at(&self, tab_id: &str, p: Pending, now: Instant) {
        let mut m = self.lock();
        m.retain(|_, (at, _)| now.saturating_duration_since(*at) < TTL);
        m.insert(tab_id.to_owned(), (now, p));
    }

    pub fn put(&self, tab_id: &str, p: Pending) {
        self.put_at(tab_id, p, Instant::now());
    }

    /// Take the tab's pending login, unless it expired (then it is dropped).
    pub fn take_at(&self, tab_id: &str, now: Instant) -> Option<Pending> {
        let (at, p) = self.lock().remove(tab_id)?;
        (now.saturating_duration_since(at) < TTL).then_some(p)
    }

    pub fn take(&self, tab_id: &str) -> Option<Pending> {
        self.take_at(tab_id, Instant::now())
    }

    /// Whether the tab has an unexpired pending login with this exact
    /// content (used to avoid offering the same capture twice).
    pub fn same_as_at(&self, tab_id: &str, origin: &str, username: &str, password: &str, now: Instant) -> bool {
        self.lock().get(tab_id).is_some_and(|(at, p)| {
            now.saturating_duration_since(*at) < TTL && p.origin == origin && p.username == username && *p.password == password
        })
    }

    pub fn clear(&self, tab_id: &str) {
        self.lock().remove(tab_id);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.lock().len()
    }
}

/// The app's pending logins.
pub fn global() -> &'static PendingStore {
    static G: OnceLock<PendingStore> = OnceLock::new();
    G.get_or_init(PendingStore::default)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(user: &str, pw: &str) -> Pending {
        Pending { origin: "https://example.com".into(), username: user.into(), password: Zeroizing::new(pw.into()), is_update: false }
    }

    #[test]
    fn a_pending_login_is_taken_once() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        let got = s.take_at("t1", t0 + Duration::from_secs(5)).unwrap();
        assert_eq!(got.username, "ana");
        assert!(s.take_at("t1", t0 + Duration::from_secs(6)).is_none());
    }

    #[test]
    fn it_expires_after_two_minutes() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        assert!(s.take_at("t1", t0 + TTL).is_none());
        s.put_at("t1", p("ana", "x"), t0);
        assert!(s.take_at("t1", t0 + TTL - Duration::from_secs(1)).is_some());
    }

    #[test]
    fn a_new_capture_overwrites_the_old_one() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "one"), t0);
        s.put_at("t1", p("bob", "two"), t0 + Duration::from_secs(10));
        let got = s.take_at("t1", t0 + Duration::from_secs(11)).unwrap();
        assert_eq!((got.username.as_str(), got.password.as_str()), ("bob", "two"));
        // The overwrite restarts the clock.
        s.put_at("t1", p("ana", "one"), t0);
        s.put_at("t1", p("bob", "two"), t0 + Duration::from_secs(100));
        assert!(s.take_at("t1", t0 + Duration::from_secs(200)).is_some());
    }

    #[test]
    fn tabs_are_independent_and_clear_forgets() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        s.put_at("t2", p("bob", "y"), t0);
        s.clear("t1");
        assert!(s.take_at("t1", t0).is_none());
        assert!(s.take_at("t2", t0).is_some());
    }

    #[test]
    fn putting_drops_other_tabs_expired_entries() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("old", p("ana", "x"), t0);
        s.put_at("new", p("bob", "y"), t0 + TTL + Duration::from_secs(1));
        assert_eq!(s.len(), 1);
    }

    #[test]
    fn same_as_detects_a_repeat() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        assert!(s.same_as_at("t1", "https://example.com", "ana", "x", t0));
        assert!(!s.same_as_at("t1", "https://example.com", "ana", "z", t0));
        assert!(!s.same_as_at("t1", "https://example.com", "ana", "x", t0 + TTL));
    }

    #[test]
    fn debug_never_prints_the_password() {
        let shown = format!("{:?}", p("ana", "very-secret-value"));
        assert!(!shown.contains("very-secret-value"));
        assert!(!shown.contains("ana"));
    }
}
