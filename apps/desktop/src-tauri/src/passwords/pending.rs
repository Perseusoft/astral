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
    /// A one-time random id sent with the offer. The answer must quote it, so
    /// a page that swaps the pending login (a newer capture overwrites the
    /// older one and gets a new id) cannot have the user's "Save" land on it.
    pub offer_id: String,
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
        self.take_entry_at(tab_id, now).map(|(_, p)| p)
    }

    pub fn take(&self, tab_id: &str) -> Option<Pending> {
        self.take_at(tab_id, Instant::now())
    }

    /// Like [`Self::take_at`], with the instant the login was captured so a
    /// failed save can [`Self::put_back_at`] it with its original clock.
    pub fn take_entry_at(&self, tab_id: &str, now: Instant) -> Option<(Instant, Pending)> {
        let (at, p) = self.lock().remove(tab_id)?;
        (now.saturating_duration_since(at) < TTL).then_some((at, p))
    }

    /// Take the pending login only when its offer id is `offer_id`.
    ///
    /// * `Ok(None)`: nothing (unexpired) pending.
    /// * `Ok(Some(..))`: taken.
    /// * `Err(())`: something is pending under another id; it is left alone.
    ///
    /// # Errors
    ///
    /// `Err(())` on an offer id mismatch.
    #[allow(clippy::result_unit_err)]
    pub fn take_offer_at(&self, tab_id: &str, offer_id: &str, now: Instant) -> Result<Option<(Instant, Pending)>, ()> {
        let mut m = self.lock();
        match m.get(tab_id) {
            None => Ok(None),
            Some((at, _)) if now.saturating_duration_since(*at) >= TTL => {
                m.remove(tab_id);
                Ok(None)
            }
            Some((_, p)) if p.offer_id != offer_id => Err(()),
            Some(_) => Ok(m.remove(tab_id)),
        }
    }

    /// Put a login back after a transient failure, with its original capture
    /// time. Does nothing when a newer capture arrived meanwhile or the login
    /// has expired.
    pub fn put_back_at(&self, tab_id: &str, at: Instant, p: Pending, now: Instant) {
        if now.saturating_duration_since(at) >= TTL {
            return;
        }
        self.lock().entry(tab_id.to_owned()).or_insert((at, p));
    }

    /// Drop the tab's login if it is still the one captured at `at` (the timer
    /// that enforces [`TTL`] without waiting for the next access).
    pub fn expire_if(&self, tab_id: &str, at: Instant) -> bool {
        let mut m = self.lock();
        if m.get(tab_id).is_some_and(|(t, _)| *t == at) {
            m.remove(tab_id);
            return true;
        }
        false
    }

    /// Keep `p` for `tab_id` and schedule its removal after [`TTL`], unless a
    /// newer capture replaced it by then.
    pub fn put_with_timer(&'static self, tab_id: &str, p: Pending) {
        let at = Instant::now();
        self.put_at(tab_id, p, at);
        let tab = tab_id.to_owned();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(TTL).await;
            if self.expire_if(&tab, at) {
                tracing::debug!(tab = %tab, "passwords: pending login expired");
            }
        });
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

    /// A page finished loading in the tab: a pending login belongs to the
    /// origin it was typed on, so one captured elsewhere is dropped. `origin`
    /// is the loaded page's origin, or `None` when it has none the manager
    /// serves. Returns whether something was dropped.
    pub fn clear_unless_origin(&self, tab_id: &str, origin: Option<&str>) -> bool {
        let mut m = self.lock();
        if m.get(tab_id).is_some_and(|(_, p)| Some(p.origin.as_str()) != origin) {
            m.remove(tab_id);
            return true;
        }
        false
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
        Pending {
            origin: "https://example.com".into(),
            username: user.into(),
            password: Zeroizing::new(pw.into()),
            is_update: false,
            offer_id: format!("offer-{user}"),
        }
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
    fn an_offer_id_mismatch_refuses_and_keeps_the_login() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        assert!(s.take_offer_at("t1", "offer-bob", t0).is_err());
        assert!(s.take_offer_at("t1", "", t0).is_err());
        assert!(matches!(s.take_offer_at("t2", "offer-ana", t0), Ok(None)));
        let (at, got) = s.take_offer_at("t1", "offer-ana", t0).unwrap().unwrap();
        assert_eq!((at, got.username.as_str()), (t0, "ana"));
        assert!(matches!(s.take_offer_at("t1", "offer-ana", t0), Ok(None)), "an offer answers once");
    }

    #[test]
    fn a_swapped_login_gets_a_new_offer_id() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        s.put_at("t1", p("evil", "y"), t0);
        assert!(s.take_offer_at("t1", "offer-ana", t0).is_err(), "the old offer no longer matches");
    }

    #[test]
    fn put_back_restores_the_original_clock_and_never_overwrites() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        let (at, got) = s.take_entry_at("t1", t0 + Duration::from_secs(10)).unwrap();
        s.put_back_at("t1", at, got, t0 + Duration::from_secs(11));
        // Original timestamp: it still expires TTL after the capture.
        assert!(s.take_at("t1", t0 + TTL).is_none());
        // A newer capture wins over a put-back.
        s.put_at("t1", p("new", "n"), t0);
        s.put_back_at("t1", t0, p("old", "o"), t0);
        assert_eq!(s.take_at("t1", t0).unwrap().username, "new");
        // An expired login is not put back.
        s.put_back_at("t1", t0, p("old", "o"), t0 + TTL);
        assert!(s.take_at("t1", t0 + TTL).is_none());
    }

    #[test]
    fn the_timer_removes_only_the_login_it_was_set_for() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        assert!(!s.expire_if("t1", t0 + Duration::from_secs(1)), "a different capture time is left alone");
        assert!(s.expire_if("t1", t0));
        assert_eq!(s.len(), 0);
        assert!(!s.expire_if("t1", t0));
    }

    #[test]
    fn a_page_load_at_another_origin_drops_the_pending_login() {
        let s = PendingStore::default();
        let t0 = Instant::now();
        s.put_at("t1", p("ana", "x"), t0);
        assert!(!s.clear_unless_origin("t1", Some("https://example.com")), "same origin: kept");
        assert!(s.clear_unless_origin("t1", Some("https://evil.example")));
        assert!(s.take_at("t1", t0).is_none());
        s.put_at("t1", p("ana", "x"), t0);
        assert!(s.clear_unless_origin("t1", None), "a page the manager does not serve drops it too");
        assert!(!s.clear_unless_origin("t2", None));
    }

    #[test]
    fn debug_never_prints_the_password() {
        let shown = format!("{:?}", p("ana", "very-secret-value"));
        assert!(!shown.contains("very-secret-value"));
        assert!(!shown.contains("ana"));
    }
}
